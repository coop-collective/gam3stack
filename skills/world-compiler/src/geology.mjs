// Landforms that come from a process instead of a noise formula. Rivers cut an uplifted block from the sea upward, waves
// cut the coast, faces break along their beds and the rubble comes to rest below them. The work starts on a coarse
// grid, where the big shapes are decided, and moves to finer ones, so the result is quick and has every scale.
import { cast, Grid, lattice } from './fields.mjs';
import { clamp, hash, makeNoise, mix, random, smooth, textKey } from './noise.mjs';
import { rockOf } from './rock.mjs';

const layers = ['uplift', 'loose'];

// Resample a square field with Catmull-Rom (smooth) or linear weights.
export function resampleField(field, from, to, sharp = true) {
  if (from.n === to.n) return Float32Array.from(field);
  const n = from.n, m = to.n, at = new Int32Array(m * 4), w = new Float32Array(m * 4), scale = (n - 1) / (m - 1);
  for (let i = 0; i < m; i++) {
    const u = i * scale, b = Math.min(n - 2, Math.floor(u)), t = u - b, t2 = t * t, t3 = t2 * t;
    const v = sharp ? [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2] : [0, 1 - t, t, 0];
    for (let a = 0; a < 4; a++) { at[i * 4 + a] = clamp(b - 1 + a, 0, n - 1); w[i * 4 + a] = v[a]; }
  }
  const half = new Float32Array(n * m), out = new Float32Array(m * m);
  for (let j = 0; j < n; j++) for (let i = 0, o = j * n, q = 0; i < m; i++, q += 4) half[j * m + i] = field[o + at[q]] * w[q] + field[o + at[q + 1]] * w[q + 1] + field[o + at[q + 2]] * w[q + 2] + field[o + at[q + 3]] * w[q + 3];
  for (let j = 0, q = 0; j < m; j++, q += 4) {
    const a = at[q] * m, b = at[q + 1] * m, c = at[q + 2] * m, d = at[q + 3] * m, e = w[q], f = w[q + 1], g = w[q + 2], h = w[q + 3];
    for (let i = 0, o = j * m; i < m; i++) out[o + i] = half[a + i] * e + half[b + i] * f + half[c + i] * g + half[d + i] * h;
  }
  return out;
}
// Move the whole world to another grid spacing. Every layer follows the height.
export function refine(world, cell) {
  const from = world.grid, to = new Grid(from.size, cell);
  if (to.n === from.n) return world;
  world.fields.height = resampleField(world.fields.height, from, to);
  for (const name of layers) if (world.geology[name]) world.geology[name] = resampleField(world.geology[name], from, to, false);
  world.grid = to;
  return world;
}

// Where water goes. Cells are visited from the sea upward through a bucket queue, so hollows fill and spill as lakes do,
// and `order` lists every land cell after the one it drains to.
export function drainage(grid, height, { salt = 0, scratch = {} } = {}) {
  const { n, cell } = grid, total = n * n, quantum = 1 / 24; let top = 0;
  for (let k = 0; k < total; k++) if (height[k] > top) top = height[k];
  const make = (name, Type, size = total) => scratch[name]?.length === size ? scratch[name] : scratch[name] = new Type(size);
  const buckets = Math.ceil(top / quantum) + 2, head = new Int32Array(buckets).fill(-1), tail = new Int32Array(buckets).fill(-1);
  const next = make('next', Int32Array), order = make('order', Int32Array), down = make('down', Int32Array), fill = make('fill', Float32Array), run = make('run', Float32Array), state = make('state', Uint8Array).fill(0);
  const around = [1, -1, n, -n, n + 1, n - 1, -n + 1, -n - 1], far = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2].map(v => v * cell);
  const jitter = new Float32Array(4096), rand = random(4129, salt); for (let i = 0; i < 4096; i++) jitter[i] = Math.SQRT2 / (2 - rand());
  const push = (k, level) => { const b = Math.max(0, Math.floor(level / quantum)); next[k] = -1; if (head[b] < 0) head[b] = k; else next[tail[b]] = k; tail[b] = k; };
  // state: 0 untouched, 1 waiting, 2 done
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) if (height[k] < 0 || !i || !j || i === n - 1 || j === n - 1) { state[k] = 2; fill[k] = Math.min(0, height[k]); down[k] = -1; }
  for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) if (!state[k]) for (let a = 0; a < 8; a++) if (state[k + around[a]] === 2) { state[k] = 1; fill[k] = height[k]; push(k, height[k]); break; }
  let count = 0;
  for (let b = 0; b < buckets; b++) while (head[b] >= 0) {
    const k = head[b]; head[b] = next[k]; if (head[b] < 0) tail[b] = -1;
    const level = fill[k]; let best = -1e9, to = -1, length = cell;
    for (let a = 0; a < 8; a++) {
      const t = k + around[a];
      if (state[t] === 2) { const s = (level - fill[t]) / far[a], v = s > 0 ? s * (a < 4 ? 1 : jitter[Math.imul(k + a * 7919, 2654435761) >>> 20]) : s; if (v > best) { best = v; to = t; length = far[a]; } }
      else if (!state[t]) { state[t] = 1; const l = height[t] > level ? height[t] : level; fill[t] = l; push(t, l); }
    }
    state[k] = 2; down[k] = to; run[k] = length; order[count++] = k;
  }
  return { order, count, down, run, fill };
}
// Square metres of land above each cell.
export function catchment(grid, { order, count, down }, out = grid.make()) {
  out.fill(0); const unit = grid.cell * grid.cell;
  for (let q = count - 1; q >= 0; q--) { const k = order[q]; out[k] += unit; const t = down[k]; if (t >= 0) out[t] += out[k]; }
  return out;
}

// The highest a cell can stand beside its lowest neighbours on two crossing lines, if no slope may pass `rise`.
function stand(west, east, north, south, rise) {
  const u = west < east ? west : east, v = north < south ? north : south, gap = u - v;
  return gap > rise ? v + rise : gap < -rise ? u + rise : (u + v + Math.sqrt(2 * rise * rise - gap * gap)) / 2;
}
// Take out single-cell teeth, which only show the grid.
function soften(grid, height, inside) {
  const { n } = grid, from = Float32Array.from(height);
  for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) if (from[k] > 0 && inside(k)) height[k] = Math.max(.02, from[k] * .4 + (from[k + 1] + from[k - 1] + from[k + n] + from[k - n]) * .1 + (from[k + n + 1] + from[k + n - 1] + from[k - n + 1] + from[k - n - 1]) * .05);
}
// Bend the ground a little, sideways. It hides the direction of the coarser grid that the shapes were decided on.
function bend(grid, height, noise, amount) {
  const { n } = grid, from = Float32Array.from(height), push = [0, 1].map(q => lattice(grid, 16, (x, z) => (noise.fbm(x / 120 + q * 40 + amount, z / 120 - q * 9, 2) * 10 + noise.fbm(x / 46 + q * 21, z / 46 + amount, 2) * 5) * amount));
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) if (height[k] > 0) { const h = grid.sample(from, grid.x(i) + push[0][k], grid.z(j) + push[1][k]); height[k] = h > 0 ? h : height[k]; }
}
// Low ground that the sea cannot reach becomes land again: a shallow swell where the pit was.
export function closeSea(grid, height) {
  const { n } = grid, sea = grid.make(Uint8Array), stack = new Int32Array(n * n); let top = 0; const visit = (k) => { if (height[k] < 0 && !sea[k]) { sea[k] = 1; stack[top++] = k; } };
  for (let i = 0; i < n; i++) { visit(i); visit((n - 1) * n + i); visit(i * n); visit(i * n + n - 1); }
  while (top) { const k = stack[--top], i = k % n; if (i) visit(k - 1); if (i < n - 1) visit(k + 1); if (k >= n) visit(k - n); if (k < n * (n - 1)) visit(k + n); }
  for (let k = 0; k < height.length; k++) if (height[k] < 0 && !sea[k]) height[k] = .1 + Math.min(4, -height[k] * .3);
}

// Upright joints: a random offset for each block, and the distance to the crack beside it.
const makeCracks = (seed) => (x, z, size, salt) => {
  const u = x / size, v = z / size, a = Math.floor(u), b = Math.floor(v); let d1 = 9, d2 = 9, id = 0;
  for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) { const g = hash(seed + salt, a + p, b + q), dx = a + p + (g & 1023) / 1023 - u, dz = b + q + (g >>> 10 & 1023) / 1023 - v, d = dx * dx + dz * dz; if (d < d1) { d2 = d1; d1 = d; id = g; } else if (d < d2) d2 = d; }
  return [(id >>> 20) / 4095 - .5, Math.sqrt(d2) - Math.sqrt(d1)];
};

export const geologyOps = {
  // A block of high ground: a mountain range with a crest line, or a tableland when `flat` is high.
  range(world, { at = [0, 0], length = .5, angle = 0, width = .3, height = 240, lean = .3, flat = 0, rough = .35, scale = 420, channel = '' }) {
    const { grid, fields } = world, noise = makeNoise(world.seed, textKey(`range${at}${channel}`)), unit = (v) => Math.abs(v) <= 1 ? v * grid.half : v;
    const [cx, cz] = at.map(unit), reach = unit(length) / 2, w = unit(width), a = angle / 57.29578, ux = Math.cos(a), uz = Math.sin(a);
    for (let j = 0, k = 0; j < grid.n; j++) for (let i = 0; i < grid.n; i++, k++) {
      if (fields.height[k] <= 0) continue;
      const x = grid.x(i) - cx, z = grid.x(j) - cz, along = x * ux + z * uz;
      const side = -x * uz + z * ux + noise.fbm(along / scale + 9, z / scale * .4, 3) * w * .9;
      const past = Math.max(0, Math.abs(along) - reach), wide = w * (side > 0 ? 1 + lean : 1 - lean) * (1 + noise.fbm(x / scale, z / scale, 3) * .7);
      const d = Math.hypot(past, side) / Math.max(20, wide); if (d >= 1.25) continue;
      // A crest that rises to peaks and drops to passes.
      const crest = 1 + noise.fbm(x / (scale * .7) + 40, z / (scale * .7), 4) * rough * 2.4;
      const rise = flat > 0 ? mix(1 - smooth(0, 1.2, d), 1 - smooth(.72, 1, d), flat) : (1 - smooth(0, 1.25, d)) ** 1.15;
      fields.height[k] += height * rise * Math.max(.1, mix(crest, 1 + (crest - 1) * .25, flat)) * smooth(0, 9, fields.height[k]);
    }
  },

  // Running water. The height so far is how high the land was pushed; this decides what is left of it.
  drainage(world, { cells = [world.cell * 4, world.cell * 2, world.cell], steps = [70, 16, 8], cut = 9, fans = .8, creep = .35, heads = 400, soil = 13 }) {
    const rock = rockOf(world), noise = makeNoise(world.seed, textKey('drainage')), target = cells.map(c => Math.max(c, world.cell));
    refine(world, target[0]); closeSea(world.grid, world.fields.height);
    { const { grid, fields, geology } = world; geology.uplift = Float32Array.from(fields.height, v => Math.max(0, v));
      // Start from low, slightly uneven ground, so that the rivers choose their own courses.
      for (let k = 0; k < fields.height.length; k++) if (fields.height[k] > 0) fields.height[k] = Math.min(fields.height[k], .4 + fields.height[k] * .3) * (1 + 1.5 * noise.fbm((k % grid.n) / 13, (k / grid.n | 0) / 13, 4, .7)); }
    for (const [pass, cell] of target.entries()) {
      if (pass) refine(world, cell);
      const { grid, fields: { height }, geology } = world, { n } = grid, { uplift } = geology, scratch = {}, area = grid.make(), load = grid.make(), rounds = steps[pass] ?? 4, dt = pass ? .012 : 2.6 / rounds;
      const { list, kind, offset, thin, show, tough, strength, cliff, scree, heads: taken } = rock.on(grid, ['offset', 'show', 'tough', 'strength', 'cliff', 'scree', 'heads']), hardest = Float32Array.from(cliff, v => Math.tan(v / 57.29578)), softest = Float32Array.from(scree, v => Math.tan(v / 57.29578));
      const grain = Float32Array.from({ length: 1024 }, (_, i) => .45 + 1.1 * hash(world.seed, i, pass) / 4294967296), before = grid.make();
      if (pass) bend(grid, height, noise, cell);
      if (pass) for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) if (height[k] > 1) {
        // New ground at this scale is uneven where it is steep, which starts the smaller gullies.
        const s = Math.min(1.2, Math.hypot(height[k + 1] - height[k - 1], height[k + n] - height[k - n]) / (2 * cell)); before[k] = noise.fbm(i / 5.3 + pass * 50, j / 5.3, 2) * s * cell * (cell <= 2 ? .12 : .3);
      }
      if (pass) for (let k = 0; k < height.length; k++) height[k] += before[k];
      for (let r = 0; r < rounds; r++) {
        const net = drainage(grid, height, { salt: pass * 1000 + r, scratch }); catchment(grid, net, area);
        const { order, count, down, run, fill } = net;
        for (let q = 0; q < count; q++) {
          const k = order[q], t = down[k], h0 = height[k], base = height[t] > 0 ? height[t] : 0, up = uplift[k] * dt, high = smooth(30, 85, uplift[k]), sound = tough[k];
          const bed = show[k] > .02 ? list[kind[k]].column.hard(offset[k] + h0 * thin[k]) : 0, strong = mix(strength[k], bed, show[k]) * high * (.25 + sound * .9), head = heads * taken[k] * (pass ? 5 : 1) * (1 + (1 - high) * 40);
          const F = cut * (1.35 - strong) * grain[Math.imul(k, 40503) >>> 20 & 1023] * dt * Math.sqrt(area[k]) * area[k] / (area[k] + head) / run[k], raised = h0 + up + Math.min(up + 1, fans * load[k] / area[k]);
          let h = raised > base ? (raised + F * base) / (1 + F) : Math.min(base + .002, raised + 2);
          if (h < fill[k] && h0 < fill[k] - .05) h = Math.min(fill[k], h + .5 + up);
          // No face stands steeper than its rock allows. This solves for the true slope, so faces do not follow the grid.
          // Two stencils, one turned by 45 degrees, tie each row to the next.
          const rise = cell * mix(softest[k] * (.72 + .56 * sound) * (.4 + .6 * high), hardest[k], Math.min(1, strong * strong * 1.3));
          const most = .5 * (stand(height[k - 1], height[k + 1], height[k - n], height[k + n], rise) + stand(height[k - n - 1], height[k + n + 1], height[k - n + 1], height[k + n - 1], rise * Math.SQRT2)); if (h > most) h = Math.max(most, base);
          before[k] = h0 + up - h; height[k] = h;
        }
        load.fill(0); const unit = cell * cell; for (let q = count - 1; q >= 0; q--) { const k = order[q], t = down[k]; load[k] = Math.max(0, load[k] + before[k] * unit); if (t >= 0) load[t] += load[k]; }
        // Soil creeps, most of all on low ground.
        const a = creep * Math.min(1, 8 / cell * .5); if (a) for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) if (height[k] > .5 && uplift[k] < 90) before[k] = (height[k + 1] + height[k - 1] + height[k + n] + height[k - n] - 4 * height[k]) * .25 * a * (1 - uplift[k] / 90); else before[k] = 0;
        if (a) for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) if (height[k] > .5) height[k] = Math.max(.3, height[k] + before[k]);
      }
      if (!pass) {
        // Bring the summits back to the height that was asked for.
        const got = [], want = []; for (let k = 0; k < height.length; k += 3) if (uplift[k] > 0) { got.push(height[k]); want.push(uplift[k]); }
        got.sort((a, b) => a - b); want.sort((a, b) => a - b); const p = Math.floor(got.length * .995), scale = clamp((want[p] ?? 1) / Math.max(1, got[p] ?? 1), .3, 3);
        for (let k = 0; k < height.length; k++) if (height[k] > 0) {
          // Nothing rises above the block it was cut from, so tablelands keep flat tops.
          const h = height[k] * mix(1, scale, smooth(0, 60, uplift[k])), top = uplift[k] * (1.12 + .5 * smooth(90, 170, uplift[k])) + 2, near = smooth(top * .8, top * 1.5, h); height[k] = mix(h, Math.min(h, top), near);
        }
      }
    }
    // Soil lies smooth wherever it can stay. Bare rock keeps its edges.
    soften(world.grid, world.fields.height, () => true);
    const { grid, fields: { height } } = world, soft = grid.blur(height, soil), slope = grid.blur(grid.slope(height), 6), deep = rock.on(grid, ['soil']).soil;
    for (let k = 0; k < height.length; k++) if (height[k] > 0) { const lie = 1 - smooth(mix(18, 26, deep[k]), mix(30, 44, deep[k]), slope[k]); height[k] = Math.max(.05, mix(height[k], soft[k], .95 * lie)); }
  },
  // Waves. Hard coasts stand as cliffs behind a rock platform, low valleys drown into coves, and soft coasts lie back as
  // beaches. `cliffs` is the share of hard coast and `reach` how far the sea has eaten in.
  shore(world, { cliffs = .5, reach = 34, beach = 4.2, scale = 300, face = 64 }) {
    const { grid, fields: { height } } = world, noise = makeNoise(world.seed, textKey('coast')), land = grid.distance(k => height[k] < 0, 400), out = grid.distance(k => height[k] >= 0, 400);
    const near = grid.blur(Float32Array.from(height, v => Math.max(0, v)), 26), wall = Math.tan(face / 57.29578), sand = Math.tan(beach / 57.29578), wide = Math.max(130, reach * 4);
    for (let j = 0, k = 0; j < grid.n; j++) for (let i = 0; i < grid.n; i++, k++) {
      if (land[k] > wide || out[k] > 160) continue;
      const x = grid.x(i), z = grid.x(j), hard = coastRock(noise, x, z, scale, cliffs), c = smooth(.3, .6, hard + (near[k] - 10) / 45), ragged = noise.fbm(x / 58, z / 58, 3), chip = noise.at(x / 11, z / 11) + noise.at(x / 27 + 5, z / 27) * 1.8;
      if (height[k] < 0) {
        const d = out[k], shelf = mix(-.35 - d * sand * .8, -.8 - d * .09 + ragged * 1.2, c); height[k] = mix(Math.min(-.2, shelf), height[k], smooth(30, 160, d)); continue;
      }
      // The sea eats low ground fastest, so valleys become coves and ridges become headlands.
      const cut = Math.max(0, reach * (.55 + ragged * 1.5 + chip * .2) * mix(1.25, .45, smooth(8, 45, near[k])));
      const d = land[k], platform = d < cut ? -.5 - 1.3 * (1 - d / cut) + ragged * 1.1 : (d - cut) * wall * (1 + ragged * .5 + chip * .25) + Math.max(0, d - cut - 45) ** 2 * .12;
      const bar = d * sand + smooth(16, 34, d) * 1.2 + Math.max(0, d - 34) * mix(.16, .5, smooth(34, 90, d));
      height[k] = mix(Math.min(height[k], bar), Math.min(height[k], platform), c);
    }
    soften(grid, height, k => land[k] < wide && out[k] < 3); closeSea(grid, height);
  },

  // Rubble falls from the faces and stops at the angle of repose, in sheets and in fans below the gullies.
  talus(world, { angle = 35, amount = 1, from = 43, rounds = 26 }) {
    const { grid, fields: { height } } = world, { n, cell } = grid, slope = grid.slope(height), loose = world.geology.loose = grid.make(), noise = makeNoise(world.seed, textKey('talus'));
    const list = new Int32Array(n * n), top = height.reduce((a, b) => b > a ? b : a, 0), slots = new Int32Array(Math.ceil(top) + 2); let count = 0;
    for (let k = 0; k < height.length; k++) { if (height[k] <= 0) continue; count++; slots[Math.floor(top - height[k]) + 1]++; }
    for (let i = 1; i < slots.length; i++) slots[i] += slots[i - 1]; for (let k = 0; k < height.length; k++) if (height[k] > 0) list[slots[Math.floor(top - height[k])]++] = k;
    for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) if (height[k] > 1 && slope[k] > from) { const v = .7 * amount * smooth(from, from + 12, slope[k]) * Math.max(0, .5 + noise.fbm(i * cell / 60, j * cell / 60, 2) * 2.4); loose[k] = v; }
    for (let k = 0; k < height.length; k++) height[k] += loose[k];
    const around = [1, -1, n, -n, n + 1, n - 1, -n + 1, -n - 1], rest = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2].map(v => v * cell * Math.tan(angle / 57.29578)), over = new Float32Array(8);
    // From the top down, so one pass carries rubble all the way to the foot.
    for (let r = 0; r < rounds; r++) for (let q = 0; q < count; q++) {
      const k = list[q], have = loose[k]; if (have < .01) continue;
      const h = height[k]; let sum = 0, most = 0;
      for (let a = 0; a < 8; a++) { const e = h - height[k + around[a]] - rest[a]; over[a] = e > 0 ? e : 0; if (e > 0) { sum += e; if (e > most) most = e; } }
      if (!sum) continue; const move = Math.min(have, most * .55);
      loose[k] -= move; height[k] -= move; for (let a = 0; a < 8; a++) if (over[a]) { const t = k + around[a], v = move * over[a] / sum; loose[t] += v; height[t] += v; }
    }
    const even = grid.blur(loose, cell * 2); for (let k = 0; k < loose.length; k++) { const w = smooth(.2, 1, Math.min(loose[k], even[k])); height[k] += (even[k] - loose[k]) * w; loose[k] = mix(loose[k], even[k], w); }
  },

  // The last scale is made for each window of the finished world, by `weather` below. This step only sets how.
  strata(world, settings) { world.weathering = settings; },
};

// Everything smaller than the plan's own grid: gullies down the faces, ledges where the rock shows its beds, and upright
// joints. A cell only reads ground a few metres away, so any window gives the same result as the whole world.
export function weather(world, plan, height) {
  const { grid } = world, { n, cell } = grid, { amount = 1, fine = .8, joints = 1, gullies = 1, from = 30 } = plan.weathering, { seed } = world, noise = makeNoise(seed, textKey('joints')), first = Float32Array.from(height);
  if (plan.grid.cell > cell) bend(grid, height, makeNoise(seed, textKey('bend')), .7);
  const rock = rockOf(plan).on(grid, ['offset', 'show', 'tough', 'joints', 'gullies', 'soil', 'block']), cover = plan.loose && cast(plan.loose, plan.grid, grid), lie = grid.make(), cracks = makeCracks(hash(seed, 515));
  { const slope = grid.blur(grid.slope(height), 4); for (let k = 0; k < lie.length; k++) lie[k] = first[k] > 1 ? smooth(from - 5 + rock.soil[k] * 6, from + 9 + rock.soil[k] * 6, slope[k]) * (cover ? 1 - smooth(.1, 1, cover[k]) : 1) : 0; }
  // Creases that run straight down the slope between rounded ribs, from the plan's scale to this grid's.
  for (let w = plan.grid.cell * 7; w >= cell * 5; w /= 2) {
    const old = Float32Array.from(height), s = Math.max(1, Math.round(w / 5 / cell)), reach = 1.25, worn = lattice(grid, 8, (x, z) => smooth(-.12, .3, noise.fbm(x / (w * 7) + w, z / (w * 7), 3)));
    for (let j = s; j < n - s; j++) for (let i = s, k = j * n + s; i < n - s; i++, k++) {
      if (lie[k] < .03) continue; const gx = (old[k + s] - old[k - s]) / (2 * s * cell), gz = (old[k + s * n] - old[k - s * n]) / (2 * s * cell), m = Math.hypot(gx, gz); if (m < .4) continue;
      const x = grid.x(i) / w, z = grid.z(j) / w, a = Math.floor(x), b = Math.floor(z), dx = -gz / m, dz = gx / m; let sum = 0, total = 0;
      for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
        const g = hash(seed + 77, a + p, b + q, w * 4), ex = x - a - p - .2 - (g & 1023) / 1705, ez = z - b - q - .2 - (g >>> 10 & 1023) / 1705, d = ex * ex + ez * ez; if (d >= reach * reach) continue;
        const v = (1 - d / (reach * reach)) ** 2; total += v; sum += v * Math.cos((ex * dx + ez * dz) * (2.6 + (g >>> 24) / 80) + (g >>> 20) / 652);
      }
      const crease = 1 - Math.min(1, Math.abs(total ? sum / total : 1) * 1.5); height[k] -= w * .17 * worn[k] * amount * gullies * rock.gullies[k] * lie[k] * smooth(.45, 1.05, m) * (crease * crease - .2);
    }
  }
  const slope = grid.blur(grid.slope(height), 3);
  for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) {
    const bare = lie[k] * amount; if (bare < .02) continue;
    const x = grid.x(i), z = grid.z(j), size = rock.block[k], wide = cell * .9, bx = noise.at(x / 17, z / 17) * 5, bz = noise.at(x / 17 + 9, z / 17 - 4) * 5, big = cracks(x + bx, z + bz, 34, 1), small = cracks(x + bx * .4, z - bz * .4, 9, 2);
    // Blocks step back from each other. The step takes about a cell, so its edge stays clean.
    const shift = joints * rock.joints[k] * (big[0] * 5 * smooth(0, wide / 17, big[1]) + small[0] * 2.6 * smooth(0, wide / 4.5, small[1]) * clamp(size / 9)), wall = smooth(44, 62, slope[k]), split = joints * rock.joints[k] * (smooth(.06 + wide / 22, 0, big[1]) * mix(.5, 2.4, wall) + smooth(.06 + wide / 7, 0, small[1]) * mix(.2, .9, wall));
    let move = shift * mix(.4, .7, wall) * (.5 + rock.tough[k]) - split;
    if (rock.show[k] > .02) {
      const { column } = rock.list[rock.kind[k]], s = rock.offset[k] + height[k] * rock.thin[k] + shift, rise = Math.min(3, Math.tan(Math.min(74, slope[k]) / 57.29578)) * cell * rock.thin[k] * .75, keep = .35 + .65 * smooth(-.25, .2, noise.at(x / 75 + 3, z / 75 + s * .021));
      move += rock.show[k] * (column.ledge(s, rise) * keep * mix(.95, 1.3, smooth(48, 66, slope[k])) + column.ledge(s * 4.1, rise * 4.1) / 4.1 * fine * 1.4 * (1 - smooth(58, 72, slope[k])));
    }
    height[k] += bare * move;
  }
  // Take single spikes off, and leave every edge.
  const old = Float32Array.from(height); for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++) if (lie[k] > .02) { const mean = (old[k + 1] + old[k - 1] + old[k + n] + old[k - n]) / 4; height[k] = Math.max(mean - .5 * cell, Math.min(mean + .5 * cell, old[k])); }
  // Weather never moves the shoreline.
  for (let k = 0; k < height.length; k++) height[k] = first[k] > 0 ? Math.max(height[k], Math.min(first[k], .15)) : first[k];
}

// How hard the coast is, 0 to 1. The island shape and the waves must agree on it.
export const coastRock = (noise, x, z, scale, share) => clamp(share + noise.fbm(x / scale, z / scale, 3) * 1.7);

// What the ground is made of once everything has been built. These are fields for `where` rules and masks for engines.
export function readGround(world, plan = world) {
  const { grid, fields } = world, { height, slope, flow, river, open, moisture } = fields, loose = plan.loose && cast(plan.loose, plan.grid, grid), near = grid.blur(height, 7), wide = grid.blur(height, 28), broad = grid.slope(near), rock = rockOf(plan).on(grid, ['soil', 'show']);
  for (const name of ['rock', 'soil', 'talus', 'wear', 'deposit']) fields[name] = grid.make();
  const wet = world.wetness = grid.make(), beds = world.beds = grid.make();
  for (let k = 0; k < height.length; k++) {
    const h = height[k]; if (h < -6) continue;
    const s = slope[k], b = broad[k], built = smooth(.5, 4, open[k]), bump = h - near[k], hollow = wide[k] - h, rubble = loose ? smooth(.12, .8, loose[k]) * (1 - smooth(41, 50, s)) * built : 0;
    // Soil holds on until the whole slope is too steep for it, not on every ledge. Damp ground and deep-soiled rock hold it longer.
    const hold = mix(30, 41, rock.soil[k]) + clamp((moisture[k] - .45) * 22, -4, 7) + clamp(hollow, -5, 5) * .6, lean = b * .72 + s * .28;
    const bare = Math.max(smooth(hold, hold + 9, lean), smooth(1.2, 3, bump) * smooth(24, 38, s) * (1 - .6 * rock.soil[k]));
    fields.talus[k] = rubble; fields.rock[k] = bare * (1 - rubble) * built; beds[k] = rock.show[k] * fields.rock[k];
    fields.soil[k] = h < .6 ? 0 : (1 - bare) * (1 - .85 * rubble) * clamp(1.15 - b / 62 + hollow * .035) * (1 - .97 * smooth(3.5, 7.5, -hollow) * (1 - .15 * rock.soil[k]));
    fields.wear[k] = clamp(smooth(.25, 2, bump) * smooth(12, 30, s) + smooth(.42, .7, flow[k]) * smooth(14, 32, s)) * built;
    fields.deposit[k] = clamp(Math.max(rubble, smooth(.3, 4, hollow) * smooth(26, 10, s), smooth(26, 6, river[k]) * smooth(16, 6, s)));
    wet[k] = h < 0 ? 1 : clamp(Math.max(smooth(.35, .8, flow[k]) * smooth(30, 8, s), smooth(16, 0, river[k]), smooth(1.6, .2, h)) * .75 + (moisture[k] - .35) * .6);
  }
}
