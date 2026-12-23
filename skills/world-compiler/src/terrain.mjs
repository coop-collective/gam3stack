// Height operations. Each takes (world, settings) and edits world.fields.height. A world file lists them in order, and
// `scripts` can register more with the same shape.
import { cast, Grid } from './fields.mjs';
import { coastRock, geologyOps } from './geology.mjs';
import { clamp, makeNoise, mix, random, smooth, textKey } from './noise.mjs';

const each = (world, edit) => {
  const { grid, fields: { height } } = world;
  for (let j = 0, k = 0; j < grid.n; j++) { const z = grid.x(j); for (let i = 0; i < grid.n; i++, k++) height[k] = edit(grid.x(i), z, height[k], k); }
};
// { at: [x, z], radius, edge } in fractions of the world, or metres when above 1.
const region = (world, mask, noise) => {
  if (!mask) return () => 1;
  const unit = (v) => Math.abs(v) <= 1 ? v * world.grid.half : v;
  const [cx, cz] = mask.at.map(unit), r = unit(mask.radius), edge = unit(mask.edge ?? mask.radius * .6);
  return (x, z) => {
    const wobble = noise.fbm(x / 420, z / 420, 3) * r * .5;
    return 1 - smooth(r - edge / 2, r + edge / 2, Math.hypot(x - cx, z - cz) + wobble);
  };
};
const warped = (noise, scale, amount) => (x, z) => {
  const wx = noise.fbm(x / scale + 31.7, z / scale - 4.1, 3) * amount * scale, wz = noise.fbm(x / scale - 12.9, z / scale + 47.3, 3) * amount * scale;
  return [(x + wx) / scale, (z + wz) / scale];
};

export const heightOps = {
  ...geologyOps,
  // A coastline: land rises from the sea floor, with bays and headlands.
  // `bluff` is how high the hard parts of the coast stand.
  island(world, { radius = .74, rise = 26, floor = -30, coast = .34, scale = 700, bluff = 0, cliffs = .5 }) {
    const noise = makeNoise(world.seed, textKey('island')), rock = makeNoise(world.seed, textKey('coast')), half = world.grid.half;
    each(world, (x, z, h) => {
      const angle = noise.fbm(x / scale, z / scale, 5) * coast * 1.9;
      const d = Math.hypot(x, z) / half + angle, inland = radius - d;
      const shore = inland > 0 ? rise * (1 - Math.exp(-inland * 5.2)) + (bluff ? bluff * smooth(.35, .75, coastRock(rock, x, z, 300, cliffs)) * (1 - Math.exp(-inland * half / 45)) * Math.exp(-inland * half / 420) : 0) : floor * (1 - Math.exp(inland * 5.5));
      // Never let land touch the border of the map.
      const edge = smooth(.99, .86, Math.max(Math.abs(x), Math.abs(z)) / half);
      return h + mix(floor, shore, edge);
    });
  },
  noise(world, { type = 'fbm', scale = 300, amp = 20, octaves = 5, gain = .5, warp = 0, power = 1, mask, steep, land = true, channel = '' }) {
    const noise = makeNoise(world.seed, textKey(`${type}${scale}${channel}`)), inside = region(world, mask, noise), bend = warped(noise, scale, warp), slope = steep && world.grid.blur(world.grid.slope(world.fields.height), world.grid.cell * 2);
    each(world, (x, z, h) => {
      const m = inside(x, z) * (land ? smooth(-1, 14, h) : 1) * (steep ? smooth(steep[0], steep[1], world.grid.sample(slope, x, z)) : 1);
      if (m < .001) return h;
      const [u, v] = warp ? bend(x, z) : [x / scale, z / scale];
      const n = type === 'ridged' ? noise.ridged(u, v, octaves, gain) : type === 'billow' ? Math.abs(noise.fbm(u, v, octaves, gain)) * 2 : noise.fbm(u, v, octaves, gain);
      return h + m * amp * (power === 1 ? n : Math.sign(n) * Math.abs(n) ** power);
    });
  },
  // Flat treads and steep risers: mesas, sea stacks, stepped cliffs.
  terrace(world, { step = 18, sharp = .75, amount = 1, mask, from = 8 }) {
    const noise = makeNoise(world.seed, textKey('terrace')), inside = region(world, mask, noise);
    each(world, (x, z, h) => {
      const m = inside(x, z) * amount * smooth(from, from + step * .6, h);
      if (m < .001) return h;
      const s = (h + noise.fbm(x / 130, z / 130, 3) * step * .9) / step, base = Math.floor(s), f = s - base;
      return mix(h, h + (base + smooth(sharp * .5, 1 - (1 - sharp) * .35, f) - s) * step, m);
    });
  },
  // Droplets carry soil downhill, cutting gullies and laying fans.
  erode(world, { drops = 1, strength = .3, inertia = .06, steps = 56 }) {
    const { grid, fields: { height } } = world, { n, cell } = grid, rand = random(world.seed, 77);
    const count = Math.round(drops * n * n * .22);
    const brush = []; let total = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const w = Math.max(0, 2.6 - Math.hypot(i, j)); if (w) { brush.push([j * n + i, w]); total += w; } }
    for (const b of brush) b[1] /= total;
    for (let d = 0; d < count; d++) {
      let x = 4 + rand() * (n - 9), z = 4 + rand() * (n - 9), dx = 0, dz = 0, speed = 1, water = 1, soil = 0;
      if (height[Math.floor(z) * n + Math.floor(x)] < 1) continue;
      for (let s = 0; s < steps; s++) {
        const i = Math.floor(x), j = Math.floor(z), k = j * n + i, u = x - i, v = z - j;
        const a = height[k], b = height[k + 1], c = height[k + n], e = height[k + n + 1];
        const gx = ((b - a) * (1 - v) + (e - c) * v) / cell, gz = ((c - a) * (1 - u) + (e - b) * u) / cell;
        dx = dx * inertia - gx * (1 - inertia); dz = dz * inertia - gz * (1 - inertia);
        const l = Math.hypot(dx, dz); if (l < 1e-6) break;
        dx /= l; dz /= l;
        const h0 = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + e * u) * v;
        x += dx; z += dz;
        if (x < 3 || z < 3 || x > n - 5 || z > n - 5) break;
        const i2 = Math.floor(x), j2 = Math.floor(z), k2 = j2 * n + i2, u2 = x - i2, v2 = z - j2;
        const h1 = (height[k2] * (1 - u2) + height[k2 + 1] * u2) * (1 - v2) + (height[k2 + n] * (1 - u2) + height[k2 + n + 1] * u2) * v2;
        if (h1 < -1.5) break;
        const fall = h1 - h0, carry = Math.max(-fall / cell, .012) * speed * water * 3.2;
        if (soil > carry || fall > 0) {
          const drop = fall > 0 ? Math.min(fall, soil) : (soil - carry) * .3;
          soil -= drop;
          height[k] += drop * (1 - u) * (1 - v); height[k + 1] += drop * u * (1 - v); height[k + n] += drop * (1 - u) * v; height[k + n + 1] += drop * u * v;
        } else {
          const cut = Math.min((carry - soil) * strength, -fall);
          for (const [o, w] of brush) height[k + o] -= cut * w;
          soil += cut;
        }
        speed = Math.sqrt(Math.max(.05, speed * speed - fall * .9)); if (speed > 5) speed = 5;
        water *= .982;
      }
    }
  },
  // Loose ground slides until it rests at the talus angle.
  settle(world, { angle = 44, rounds = 10 }) {
    const { grid, fields: { height } } = world, { n, cell } = grid;
    for (let r = 0; r < rounds; r++) for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const k = j * n + i, limit = Math.tan(angle / 57.29578) * cell;
      let low = k, drop = limit;
      for (const o of [1, -1, n, -n]) if (height[k] - height[k + o] > drop) { drop = height[k] - height[k + o]; low = k + o; }
      if (low !== k) { const move = (drop - limit) * .22; height[k] -= move; height[low] += move; }
    }
  },
  smooth(world, { radius = 6, amount = .5 }) {
    const { grid, fields } = world, soft = grid.blur(fields.height, radius);
    for (let k = 0; k < soft.length; k++) fields.height[k] = mix(fields.height[k], soft[k], amount);
  },
};

// ---------- corridors: rivers and roads both regrade the land along a line ----------
export function corridor(grid, line, reach, visit) {
  // line: [{ x, z, ... }]. Calls visit(cell, distance, segment, t) once per cell with its nearest point.
  const best = new Map();
  for (let s = 0; s + 1 < line.length; s++) {
    const a = line[s], b = line[s + 1], ex = b.x - a.x, ez = b.z - a.z, len = ex * ex + ez * ez || 1e-9;
    const i0 = Math.max(0, Math.floor(grid.column(Math.min(a.x, b.x) - reach))), i1 = Math.min(grid.n - 1, Math.ceil(grid.column(Math.max(a.x, b.x) + reach))); if (i0 > i1) continue;
    const j0 = Math.max(0, Math.floor(grid.row(Math.min(a.z, b.z) - reach))), j1 = Math.min(grid.n - 1, Math.ceil(grid.row(Math.max(a.z, b.z) + reach)));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = grid.x(i) - a.x, pz = grid.z(j) - a.z, t = clamp((px * ex + pz * ez) / len), d = Math.hypot(px - ex * t, pz - ez * t);
      if (d > reach) continue;
      const k = j * grid.n + i, old = best.get(k);
      if (!old || d < old[0]) best.set(k, [d, s, t]);
    }
  }
  for (const [k, [d, s, t]] of best) visit(k, d, s, t);
}
export function chaikin(line, rounds = 2) {
  for (let r = 0; r < rounds; r++) {
    const out = [line[0]];
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i], b = line[i + 1], q = {}, w = {};
      for (const key of Object.keys(a)) if (typeof a[key] === 'number') { q[key] = a[key] * .75 + b[key] * .25; w[key] = a[key] * .25 + b[key] * .75; }
      out.push(q, w);
    }
    out.push(line.at(-1)); line = out;
  }
  return line;
}
export function resample(line, step) {
  const out = [{ ...line[0] }]; let left = step;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1], l = Math.hypot(b.x - a.x, b.z - a.z); let at = 0;
    while (l - at >= left) { at += left; const t = at / l, p = {}; for (const key of Object.keys(a)) if (typeof a[key] === 'number') p[key] = mix(a[key], b[key], t); out.push(p); left = step; }
    left -= l - at;
  }
  const last = line.at(-1), tail = out.at(-1);
  if (Math.hypot(last.x - tail.x, last.z - tail.z) > step * .3) out.push({ ...last });
  return out;
}

class Heap {
  constructor() { this.key = []; this.value = []; }
  get size() { return this.key.length; }
  push(key, value) {
    const K = this.key, V = this.value; let i = K.length; K.push(key); V.push(value);
    while (i) { const p = i - 1 >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = value;
  }
  pop() {
    const K = this.key, V = this.value, top = V[0], key = K.pop(), value = V.pop(), n = K.length; this.top = n ? K[0] : key;
    if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= key) break; K[i] = K[c]; V[i] = V[c]; i = c; } K[i] = key; V[i] = value; }
    return top;
  }
}
export { Heap };

// Rivers need the whole catchment, so they run once on a coarse map and are then carved into the fine one.
export function rivers(world, { count = 2, minLength = 350, width = [2.5, 9], depth = 1.6, valley = 22, spacing = 220 } = {}) {
  const { grid, fields } = world, { height } = fields, step = Math.max(1, Math.round(Math.max(4, grid.size / 1024) / grid.cell)), m = (grid.n - 1) / step + 1 | 0;
  const h = new Float32Array(m * m), fill = new Float32Array(m * m).fill(Infinity), down = new Int32Array(m * m).fill(-1), flow = new Float32Array(m * m);
  const wander = makeNoise(world.seed, textKey('meander'));
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const y = height[j * step * grid.n + i * step]; h[j * m + i] = y < 0 ? y : Math.max(.02, y + wander.fbm(i / 14, j / 14, 2) * 1.6); }
  const heap = new Heap(), order = [];
  for (let k = 0; k < m * m; k++) if (h[k] < 0) { const i = k % m, j = k / m | 0; if (i === 0 || j === 0 || i === m - 1 || j === m - 1 || h[k + 1] >= 0 || h[k - 1] >= 0 || h[k + m] >= 0 || h[k - m] >= 0) { fill[k] = h[k]; heap.push(h[k], k); } else fill[k] = h[k]; }
  const around = [1, -1, m, -m, m + 1, m - 1, -m + 1, -m - 1];
  while (heap.size) {
    const k = heap.pop(), i = k % m; order.push(k);
    for (const o of around) {
      const t = k + o; if (t < 0 || t >= m * m || Math.abs(t % m - i) > 1 || fill[t] !== Infinity) continue;
      fill[t] = Math.max(h[t], fill[k] + .003); down[t] = k; heap.push(fill[t], t);
    }
  }
  for (let q = order.length - 1; q >= 0; q--) { const k = order[q]; if (h[k] >= 0) flow[k] += 1; if (down[k] >= 0) flow[down[k]] += flow[k]; }
  const feeders = new Map();
  for (const k of order) if (down[k] >= 0) { const list = feeders.get(down[k]); list ? list.push(k) : feeders.set(down[k], [k]); }
  const mouths = order.filter(k => down[k] >= 0 && h[k] >= 0 && h[down[k]] < 0).sort((a, b) => flow[b] - flow[a]);
  const cell = grid.cell * step, at = (k) => ({ x: (k % m) * cell - grid.half, z: (k / m | 0) * cell - grid.half });
  const chosen = [];
  for (const mouth of mouths.slice(0, 200)) {
    if (chosen.length >= count) break;
    const p = at(mouth);
    if (chosen.some(r => Math.hypot(r.mouth.x - p.x, r.mouth.z - p.z) < spacing)) continue;
    const path = [mouth];
    for (let k = mouth; ;) {
      const next = (feeders.get(k) ?? []).reduce((a, b) => a === undefined || flow[b] > flow[a] ? b : a, undefined);
      if (next === undefined || flow[next] * cell * cell < 9000) break;
      path.push(k = next);
    }
    if (path.length * cell < minLength) continue;
    // Source to sea. Ground level can only fall along the way.
    const big = Math.sqrt(flow[mouth]);
    let level = Infinity;
    let line = path.reverse().map(k => ({ ...at(k), y: (level = Math.min(level, fill[k])), w: mix(width[0], width[1], Math.sqrt(flow[k]) / big) / 2 }));
    const end = down[mouth]; let out = at(end); const dx = out.x - p.x, dz = out.z - p.z;
    line.push({ ...out, y: Math.min(0, level), w: width[1] / 2 }, { x: out.x + dx * 6, z: out.z + dz * 6, y: -.4, w: width[1] * .75 });
    line = resample(chaikin(line.filter((_, i) => i % Math.max(1, Math.round(12 / cell)) === 0 || i > line.length - 4), 3), 4);
    for (let i = 1; i < line.length; i++) line[i].y = Math.min(line[i].y, line[i - 1].y);
    // The channel starts below the steepest gullies.
    let first = 0; while ((line.length - first) * 4 > minLength * .7 && line[first].y - line[first + 10].y > 12) first += 2; line = line.slice(first);
    chosen.push({ mouth: p, line });
  }
  world.rivers = chosen.map(({ line }) => line); carveRivers(world, { valley, depth });
  // How much rain collects here: useful for damp hollows and gully plants.
  const rain = new Grid((m - 1) * cell, cell); for (let k = 0; k < flow.length; k++) flow[k] = clamp(Math.log2(1 + flow[k] * cell * cell / 16) / 12);
  fields.flow = cast(flow, rain, grid);
}
// Cut the finished river lines into the ground of a world or of a window.
export function carveRivers(world, { valley = 22, depth = 1.6 } = {}) {
  const { grid, fields, water } = world, { height, river: distance } = fields;
  for (const line of world.rivers) {
    corridor(grid, line, valley + 12, (k, d, s, t) => {
      const a = line[s], b = line[s + 1], w = mix(a.w, b.w, t), level = Math.max(mix(a.y, b.y, t) - .5, -.35), dep = depth * (.55 + w / 9);
      const begun = smooth(0, 60, (s + t) * 4);
      if (d < w + 5) water[k] = Math.max(water[k], level);
      distance[k] = Math.min(distance[k], Math.max(0, d - w));
      const bed = level - dep * (1 - Math.min(1, d / w) ** 2);
      if (d <= w) { height[k] = mix(height[k], Math.min(height[k] < level ? height[k] : bed, bed), begun); return; }
      if (height[k] < 0) return; // A river raises no banks out at sea.
      const bank = level + .35 + (d - w) * .1, f = smooth(w, w + valley, d);
      height[k] = mix(height[k], mix(bank, height[k], f * f * .7 + f * .3), begun);
    });
  }
}

export function climate(world, { wind = [1, .25], rain = .55, shadow = .5, warmth = .55, lapse = .0035, northSouth = .16, scale = 620 } = {}) {
  // Weather is smooth, so it is worked out on a coarser grid.
  const full = world.grid, grid = new Grid(full.size, Math.max(4, full.cell, full.size / 1024)), { n } = grid, fields = {}, noise = makeNoise(world.seed, textKey('climate'));
  for (const name of ['height', 'river', 'flow']) fields[name] = cast(world.fields[name], full, grid);
  const { height } = fields;
  const wet = grid.make(), warm = grid.make(), l = Math.hypot(...wind), wx = wind[0] / l, wz = wind[1] / l;
  const soft = grid.blur(height, 40);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    const x = grid.x(i), z = grid.x(j);
    // Rain falls where air climbs. Hills upwind leave the far side dry.
    let block = 0;
    for (let d = 60; d <= 560; d += 100) block = Math.max(block, grid.sample(soft, x - wx * d, z - wz * d) - soft[k]);
    const across = (x * wx + z * wz) / grid.half;
    wet[k] = clamp(rain - across * shadow * .55 - clamp(block / 110) * shadow * .5 + noise.fbm(x / scale, z / scale, 4) * .42 + smooth(60, 0, fields.river[k]) * .22 + fields.flow[k] * .1);
    warm[k] = clamp(warmth - Math.max(0, height[k]) * lapse + (z / grid.half) * northSouth + noise.fbm(x / scale + 90, z / scale, 3) * .16);
  }
  world.fields.moisture = cast(wet, grid, full); world.fields.temperature = cast(warm, grid, full);
}
