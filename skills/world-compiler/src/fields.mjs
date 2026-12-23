// Square fields in world metres and the `where` rules that every layer shares.
import { clamp, makeNoise, smooth, textKey } from './noise.mjs';

// A grid covers the whole world, centred on the origin, or a window of it that starts at x0, z0. Positions are worked out
// from the world origin, so two windows give bit-identical results wherever they overlap.
export class Grid {
  constructor(size, cell, x0 = -size / 2, z0 = x0) {
    this.size = size; this.cell = cell; this.n = Math.round(size / cell) + 1; this.half = size / 2; this.x0 = x0; this.z0 = z0;
    this.i0 = Math.floor(x0 / cell); this.j0 = Math.floor(z0 / cell); this.fx = x0 / cell - this.i0; this.fz = z0 / cell - this.j0;
  }
  make(Type = Float32Array) { return new Type(this.n * this.n); }
  x(i) { return (i + this.i0 + this.fx) * this.cell; }
  z(j) { return (j + this.j0 + this.fz) * this.cell; }
  column(x) { return x / this.cell - this.fx - this.i0; }
  row(z) { return z / this.cell - this.fz - this.j0; }
  index(x, z) {
    const i = clamp(Math.round(x / this.cell - this.fx) - this.i0, 0, this.n - 1), j = clamp(Math.round(z / this.cell - this.fz) - this.j0, 0, this.n - 1);
    return j * this.n + i;
  }
  sample(field, x, z) {
    const n = this.n, u = x / this.cell - this.fx, v = z / this.cell - this.fz; let i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j; i -= this.i0; j -= this.j0;
    if (i < 0) { i = 0; a = 0; } else if (i > n - 2) { i = n - 2; a = 1; } if (j < 0) { j = 0; b = 0; } else if (j > n - 2) { j = n - 2; b = 1; }
    const k = j * n + i;
    return (field[k] * (1 - a) + field[k + 1] * a) * (1 - b) + (field[k + n] * (1 - a) + field[k + n + 1] * a) * b;
  }
  slope(height, out = this.make()) {
    const { n, cell } = this;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const dx = (height[j * n + Math.min(n - 1, i + 1)] - height[j * n + Math.max(0, i - 1)]) / (cell * 2);
      const dz = (height[Math.min(n - 1, j + 1) * n + i] - height[Math.max(0, j - 1) * n + i]) / (cell * 2);
      out[k] = Math.atan(Math.hypot(dx, dz)) * 57.29578;
    }
    return out;
  }
  blur(field, radius) {
    // Three box passes are close to a Gaussian. The sums are exact (steps of 1/65536), so they do not depend on where a
    // row starts.
    const { n } = this, r = Math.max(1, Math.round(radius / this.cell / 1.7));
    let a = new Float64Array(field.length), b = new Float64Array(a.length); const share = 1 / (2 * r + 1); for (let k = 0; k < a.length; k++) a[k] = Math.round(field[k] * 65536);
    for (let pass = 0; pass < 6; pass++) {
      const step = pass % 2 ? n : 1, line = pass % 2 ? 1 : n;
      for (let l = 0; l < n; l++) {
        const o = l * line; let sum = 0;
        for (let i = -r; i <= r; i++) sum += a[o + clamp(i, 0, n - 1) * step];
        for (let i = 0; i < n; i++) { b[o + i * step] = Math.round(sum * share); sum += a[o + Math.min(n - 1, i + r + 1) * step] - a[o + Math.max(0, i - r) * step]; }
      }
      [a, b] = [b, a];
    }
    const out = new Float32Array(a.length); for (let k = 0; k < out.length; k++) out[k] = a[k] / 65536; return out;
  }
  // Metres to the nearest cell where inside(k) is true.
  distance(inside, limit = 1e4) {
    const { n, cell } = this, d = this.make().fill(limit), diag = Math.round(cell * Math.SQRT2 * 256) / 256;
    for (let k = 0; k < d.length; k++) if (inside(k)) d[k] = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i; let v = d[k];
      if (i) v = Math.min(v, d[k - 1] + cell);
      if (j) { v = Math.min(v, d[k - n] + cell); if (i) v = Math.min(v, d[k - n - 1] + diag); if (i < n - 1) v = Math.min(v, d[k - n + 1] + diag); }
      d[k] = v;
    }
    for (let j = n - 1; j >= 0; j--) for (let i = n - 1; i >= 0; i--) {
      const k = j * n + i; let v = d[k];
      if (i < n - 1) v = Math.min(v, d[k + 1] + cell);
      if (j < n - 1) { v = Math.min(v, d[k + n] + cell); if (i) v = Math.min(v, d[k + n - 1] + diag); if (i < n - 1) v = Math.min(v, d[k + n + 1] + diag); }
      d[k] = v;
    }
    return d;
  }
}

// Bring a field from one grid to another at the same world positions, with Catmull-Rom (smooth) or linear weights.
export function cast(field, from, to, sharp = false) {
  const n = from.n, m = to.n, plan = (at) => { const o = new Int32Array(m * 4), w = new Float64Array(m * 4); for (let i = 0; i < m; i++) {
    const u = at(i), b = clamp(Math.floor(u), 0, n - 2), t = clamp(u - b), t2 = t * t, t3 = t2 * t, v = sharp ? [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2] : [0, 1 - t, t, 0];
    for (let a = 0; a < 4; a++) { o[i * 4 + a] = clamp(b - 1 + a, 0, n - 1); w[i * 4 + a] = v[a]; } } return [o, w]; };
  const [ax, wx] = plan(i => from.column(to.x(i))), [az, wz] = plan(j => from.row(to.z(j))), first = az[0], rows = az[m * 4 - 1] - first + 1, half = new Float32Array(rows * m), out = new Float32Array(m * m);
  for (let j = 0; j < rows; j++) for (let i = 0, o = (j + first) * n, q = 0; i < m; i++, q += 4) half[j * m + i] = field[o + ax[q]] * wx[q] + field[o + ax[q + 1]] * wx[q + 1] + field[o + ax[q + 2]] * wx[q + 2] + field[o + ax[q + 3]] * wx[q + 3];
  for (let j = 0, q = 0; j < m; j++, q += 4) {
    const a = (az[q] - first) * m, b = (az[q + 1] - first) * m, c = (az[q + 2] - first) * m, d = (az[q + 3] - first) * m, e = wz[q], f = wz[q + 1], g = wz[q + 2], h = wz[q + 3];
    for (let i = 0, o = j * m; i < m; i++) out[o + i] = half[a + i] * e + half[b + i] * f + half[c + i] * g + half[d + i] * h;
  }
  return out;
}
// Work out a slow function on a wide lattice tied to the world origin and fill the grid from it.
export function lattice(grid, step, value) {
  if (step <= grid.cell) { const f = grid.make(); for (let j = 0, k = 0; j < grid.n; j++) for (let i = 0; i < grid.n; i++, k++) f[k] = value(grid.x(i), grid.z(j)); return f; }
  const x0 = (Math.floor(grid.x0 / step) - 1) * step, z0 = (Math.floor(grid.z0 / step) - 1) * step, size = Math.ceil((grid.size + Math.max(grid.x0 - x0, grid.z0 - z0)) / step + 2) * step, wide = new Grid(size, step, x0, z0);
  return cast(lattice(wide, step, value), wide, grid, true);
}

// How gradually a rule fades outside its range, in the field's own unit.
export const softness = { height: 10, slope: 5, moisture: .08, temperature: .08, coast: 8, river: 3, road: 1.2, street: 1.2, town: 10, shade: .15, flow: .1, rock: .15, soil: .2, talus: .15, wear: .15, deposit: .15 };

// { slope: [0, 30], coast: [20, null], noise: { scale: 60, cover: 0.4 } } -> (x, z) => 0..1
export function where(rule, world, label = 'rule') {
  if (!rule) return () => 1;
  const tests = [];
  for (const [name, value] of Object.entries(rule)) {
    if (name === 'noise') { tests.push(patches(value, world.seed, label)); continue; }
    const field = world.fields[name];
    if (!field) throw new Error(`${label}: unknown field "${name}". Use one of: ${Object.keys(world.fields).join(', ')}, noise`);
    const [lo, hi, soft = softness[name] ?? .1] = value;
    tests.push((x, z) => {
      const v = world.grid.sample(field, x, z);
      return (lo == null ? 1 : smooth(lo - soft, lo + soft * .0001, v)) * (hi == null ? 1 : 1 - smooth(hi, hi + soft, v));
    });
  }
  return (x, z) => { let w = 1; for (const test of tests) { w *= test(x, z); if (w < .002) return 0; } return w; };
}
// Organic patches. `cover` is roughly the share of ground inside them.
export function patches({ scale = 60, cover = .5, edge = .12, octaves = 3 }, seed, label = '') {
  const noise = makeNoise(seed, textKey(label) ^ 0x51ed), level = (.5 - cover) * .95;
  return (x, z) => smooth(level - edge, level + edge, noise.fbm(x / scale, z / scale, octaves) * 1.45);
}
