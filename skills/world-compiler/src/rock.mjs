// What the land is made of. A world names a base rock and paints regions of other rocks over it. Each rock has its own
// beds (or none), strength, joints, gullies and soil, and these also vary inside a region.
import { lattice } from './fields.mjs';
import { clamp, makeNoise, mix, random, smooth, textKey } from './noise.mjs';

// show: how much of the bare rock shows its beds. strength: how well rock without beds stands. cliff, scree: steepest
// strong and weak slope. joints, gullies: how deep they cut. soil: 0 is bare, 1 is a deep cover. heads: how much land it
// takes to start a gully. thickness, dip, facing, fold, contrast: the beds.
export const rocks = {
  granite: { show: 0, strength: .66, cliff: 66, scree: 41, joints: 1.3, block: 12, gullies: .7, soil: .55, heads: 1 },
  alpine: { show: .12, strength: .74, cliff: 62, scree: 40, joints: 1, block: 8, gullies: 1.2, soil: .3, heads: .5, thickness: 18, dip: 52, facing: 70, fold: 50, contrast: .5 },
  folded: { show: .5, strength: .5, cliff: 62, scree: 38, joints: .7, block: 9, gullies: .8, soil: .5, heads: 1, thickness: 22, dip: 34, facing: 130, fold: 70, contrast: .7 },
  mesa: { show: .9, strength: .35, cliff: 66, scree: 36, joints: .9, block: 10, gullies: .45, soil: .25, heads: 1.3, thickness: 15, dip: 2, facing: 20, fold: 9, contrast: .95 },
  hills: { show: 0, strength: .08, cliff: 45, scree: 29, joints: .2, block: 9, gullies: .15, soil: 1, heads: 4 },
};
const scalars = ['strength', 'cliff', 'scree', 'joints', 'gullies', 'soil', 'heads', 'block'];
const step = .25, count = 8192;

// The rock column: uneven pairs of a hard bed that stands as a cliff and a soft one that wears back to a ledge. `hard` is
// the strength up the column and `moved` how far a weathered face shifts the ground, summed so that it can be averaged.
function column(seed, name, { thickness = 16, contrast = .8 }) {
  const rand = random(seed, textKey(`beds ${name}`)), hard = new Float32Array(count), bench = new Float64Array(count), moved = new Float64Array(count + 1);
  for (let i = 0; i < count;) {
    const pair = thickness * (.3 + rand() ** 2.2 * 2.9), share = .3 + rand() * .4, strong = .15 + .85 * rand() ** .8, start = i, length = Math.min(count - i, Math.max(4, Math.round(pair / step)));
    const flat = 1 - contrast * strong * .82, steep = (1 - (1 - share) * flat) / share; let sum = 0;
    for (let q = 0; q < length; q++, i++) { const cap = smooth(1 - share - .05, 1 - share + .05, (q + .5) / length); hard[i] = mix(.12, strong, cap); bench[i] = sum - q * step; sum += mix(flat, steep, cap) * step; }
    const slip = (sum - length * step) / length; for (let q = 0; q < length; q++) bench[start + q] -= slip * q;
  }
  for (let i = 0; i < count; i++) moved[i + 1] = moved[i] + bench[i] * step;
  const upTo = (s) => { const u = s / step, i = Math.floor(u), q = i & count - 1; return Math.floor(i / count) * moved[count] + moved[q] + bench[q] * (u - i) * step; };
  // The shift averaged over `reach` metres of rock either way, so a ledge thinner than a grid cell fades instead of
  // breaking into teeth. The column repeats every 2 km, so tilted beds never run out.
  return { hard: (s) => hard[Math.floor(s / step) & count - 1], ledge: (s, reach) => { const r = reach < step ? step : reach; return (upTo(s + r) - upTo(s - r)) / (2 * r); } };
}

export function rockOf(world) {
  if (world.rock) return world.rock;
  const { base = 'alpine', regions = [], types = {} } = world.config.rock ?? {}, half = world.config.size / 2 || world.grid.half, { seed } = world, unit = (v) => Math.abs(v) <= 1 ? v * half : v;
  const list = [...new Set([base, ...regions.map(r => r.type)])].map(name => {
    const set = { ...rocks[types[name]?.like ?? name], ...types[name] }; if (set.strength === undefined) throw new Error(`rock: unknown type "${name}". Use one of: ${Object.keys(rocks).join(', ')}, or describe it under rock.types with "like"`);
    const { dip = 0, facing = 0, fold = 0 } = set, rise = Math.tan(dip / 57.29578), a = facing / 57.29578, noise = makeNoise(seed, textKey(`fold ${name}`));
    return { name, ...set, column: column(seed, name, set), offset: (x, z) => 1000 - x * Math.cos(a) * rise - z * Math.sin(a) * rise + noise.fbm(x / 620, z / 620, 3) * fold * 2, thick: noise };
  });
  const paint = regions.map((r, i) => {
    const noise = makeNoise(seed, textKey(`rock ${r.type} ${i}`)), type = list.findIndex(t => t.name === r.type);
    if (!r.at) { const { scale = 900, cover = .3 } = r; return [type, (x, z) => smooth(-.1, .1, noise.fbm(x / scale, z / scale, 3) * 1.45 - (.5 - cover) * .95)]; }
    const [cx, cz] = r.at.map(unit), radius = unit(r.radius ?? .3), rough = r.rough ?? .5;
    return [type, (x, z) => smooth(-.12, .12, 1 - Math.hypot(x - cx, z - cz) / radius + noise.fbm(x / radius * 1.6, z / radius * 1.6, 4) * rough)];
  });
  const weights = (x, z, w) => { w.fill(0); w[0] = 1; for (const [type, inside] of paint) { const a = inside(x, z); if (a <= 0) continue; for (let i = 0; i < w.length; i++) w[i] *= 1 - a; w[type] += a; } return w; };
  const varied = makeNoise(seed, textKey('rock varied')), w = new Float64Array(list.length);
  // Every property as a field on a grid. Beds come from the leading rock and fade out where two rocks meet.
  const on = (grid, names = ['offset', 'show', 'tough', ...scalars]) => {
    const out = { list, kind: grid.make(Uint8Array) }, parts = list.map((_, t) => lattice(grid, 32, (x, z) => weights(x, z, w)[t])), n = grid.n * grid.n;
    if (list.length > 1) for (let k = 0; k < n; k++) for (let t = 1; t < list.length; t++) if (parts[t][k] > parts[out.kind[k]][k]) out.kind[k] = t;
    const { kind } = out, blend = (name) => { const f = grid.make(); for (let k = 0; k < n; k++) { let v = 0; let sum = 0; for (let t = 0; t < list.length; t++) { const a = parts[t][k]; if (a > 0) { v += a * list[t][name]; sum += a; } } f[k] = v / sum; } return f; };
    for (const name of names) if (scalars.includes(name)) out[name] = blend(name);
    if (names.includes('tough')) { out.tough = lattice(grid, 16, (x, z) => .5 + varied.fbm(x / 260 + 70, z / 260, 5, .62) * 1.9); for (let k = 0; k < n; k++) out.tough[k] = clamp(out.tough[k]); }
    if (names.includes('show')) { const patch = lattice(grid, 16, (x, z) => varied.fbm(x / 210 - 31, z / 210 + 8, 4) * 1.5 + .5); out.show = grid.make(); for (let k = 0; k < n; k++) { const { show } = list[kind[k]]; out.show[k] = show <= 0 ? 0 : smooth(1 - show - .16, 1 - show + .16, patch[k]) * smooth(.55, .8, parts[kind[k]][k]); } }
    // Position in the column at sea level, and how fast it is crossed: beds thin and thicken across a region.
    if (names.includes('offset')) {
      const at = list.map(t => t.show > 0 ? lattice(grid, 32, t.offset) : null), thin = lattice(grid, 64, (x, z) => 1 + varied.fbm(x / 1300 + 11, z / 1300 - 40, 2) * 1.1); out.offset = grid.make(); out.thin = thin;
      for (let k = 0; k < n; k++) out.offset[k] = at[kind[k]]?.[k] ?? 0;
    }
    return out;
  };
  return world.rock = { list, on, weights };
}
