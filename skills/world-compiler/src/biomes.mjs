// Biomes, ground paint and plants. All three read the same `where` rules.
import { clamp, hash, makeNoise, mix, random, smooth, textKey } from './noise.mjs';
import { lattice, patches, where } from './fields.mjs';

export function assignBiomes(world) {
  const { grid, fields, config } = world, { n } = grid, names = Object.keys(config.biomes);
  const fits = names.map(name => where(config.biomes[name].where, world, name)), ragged = names.map((name, b) => { const noise = makeNoise(world.seed, textKey(name) + b); return lattice(grid, 4, (x, z) => noise.fbm(x / 55, z / 55, 4)); });
  world.biomes = names.map(name => ({ name, weight: new Uint8Array(n * n) }));
  const w = new Float32Array(names.length);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    if (fields.height[k] < -3) continue;
    const x = grid.x(i), z = grid.z(j); let sum = 0;
    for (let b = 0; b < names.length; b++) {
      const s = (fits[b](x, z) + .015) * (config.biomes[names[b]].weight ?? 1) * (1 + ragged[b][k] * .9);
      sum += w[b] = Math.max(0, s) ** 5;
    }
    for (let b = 0; b < names.length; b++) world.biomes[b].weight[k] = Math.round(w[b] / sum * 255);
  }
}

// Plants. A rule gives density per hectare, size, where it grows and how it clumps.
export const kinds = { tree: { road: 3.2, built: 3.5, water: 1.5, street: 2.4 }, shrub: { road: .9, built: .5, water: .4, street: .6 }, rock: { road: 1.2, built: 1, water: -4, street: 1 }, ground: { road: .15, built: .1, water: .25, street: .1 } };
export function plantRules(world, layers) {
  const { config } = world, rules = [];
  world.biomes.forEach((biome) => {
    for (const layer of layers) for (const [i, rule] of (config.biomes[biome.name][layer] ?? []).entries()) {
      const label = `${biome.name}.${layer}.${i}`;
      rules.push({ ...rule, label, key: textKey(label), layer, biome, fits: where(rule.where, world, label), clump: rule.clump && patches(rule.clump, world.seed, label + 'clump'), room: { ...kinds[layer === 'trees' ? 'tree' : layer === 'shrubs' ? 'shrub' : layer === 'rocks' ? 'rock' : 'ground'], ...rule.keepOff } });
    }
  });
  return rules;
}
// Candidates come from a jittered grid keyed by world position, so a tile gives the same plants whenever it is built.
export function scatter(world, rule, x0, z0, size, emit) {
  const { grid, fields, seed } = world, step = Math.sqrt(10000 / rule.perHa), weight = rule.biome.weight;
  const clear = (k) => fields.road[k] > rule.room.road && fields.built[k] > rule.room.built && fields.street[k] > rule.room.street && fields.river[k] > rule.room.water;
  for (let j = Math.floor(z0 / step) - 1; j * step < z0 + size + step; j++) for (let i = Math.floor(x0 / step) - 1; i * step < x0 + size + step; i++) {
    const h = hash(seed, rule.key, i, j), x = (i + .5 + ((h & 1023) / 1023 - .5) * .95) * step, z = (j + .5 + ((h >>> 10 & 1023) / 1023 - .5) * .95) * step;
    if (x < x0 || z < z0 || x >= x0 + size || z >= z0 + size) continue;
    const k = grid.index(x, z), share = weight[k] / 255;
    if (share < .04 || !clear(k)) continue;
    const y = grid.sample(fields.height, x, z);
    if (y < (rule.minHeight ?? .6) || world.sections?.some(s => x > s.box.lo.x - 1 && x < s.box.hi.x + 1 && z > s.box.lo.z - 1 && z < s.box.hi.z + 1 && Math.hypot(x - s.entrance.x, z - s.entrance.z) < 9)) continue;
    let chance = share * rule.fits(x, z); if (chance < .02) continue;
    if (rule.clump) chance *= rule.clump(x, z);
    const h2 = hash(h, 0x9e37, rule.key), roll = (h2 & 0xffff) / 65535;
    if (roll > chance) continue;
    const u = (h2 >>> 16) / 65535, [lo, hi] = rule.size ?? [.8, 1.2];
    emit(x, y, z, lo + (hi - lo) * u * (.4 + .6 * Math.min(1, chance * 1.4)), (h >>> 20) / 4096 * 6.2832, hash(h2, 1));
  }
}

// Trees and rocks keep their distance. Where two would crowd each other the one with the higher rank stays, decided in a
// fixed number of rounds, so a plant only ever depends on others within a few dozen metres.
export function plantTrees(world) {
  const { grid, fields } = world, cell = 8, bins = new Map(), all = [];
  for (const rule of plantRules(world, ['rocks', 'trees'])) scatter(world, rule, grid.x0, grid.z0, grid.size, (x, y, z, size, turn, id) => {
    const p = { rule, model: rule.model, x, y, z, size, turn, id }; all.push(p); const key = Math.floor(z / cell) * 65536 + Math.floor(x / cell), list = bins.get(key); list ? list.push(all.length - 1) : bins.set(key, [all.length - 1]);
  });
  const rank = Float64Array.from(all, p => (p.rule.layer === 'rocks' ? 1 : 0) + p.id / 4294967296), near = all.map((p, a) => {
    const list = [], i = Math.floor(p.x / cell), j = Math.floor(p.z / cell), r = p.rule.spacing ?? 3;
    for (let q = -1; q <= 1; q++) for (let o = -1; o <= 1; o++) for (const b of bins.get((j + q) * 65536 + i + o) ?? []) { const t = all[b]; if (b !== a && Math.hypot(t.x - p.x, t.z - p.z) < Math.min(cell, (r + (t.rule.spacing ?? 3)) * .5)) list.push(b); }
    return list;
  });
  let state = new Uint8Array(all.length); // 0 waiting, 1 stays, 2 gone
  for (let round = 0; round < 4; round++) {
    const next = Uint8Array.from(state);
    for (let a = 0; a < all.length; a++) if (!state[a]) next[a] = near[a].some(b => state[b] === 1) ? 2 : near[a].some(b => !state[b] && rank[b] > rank[a]) ? 0 : 1;
    state = next;
  }
  const out = all.filter((_, a) => state[a] === 1);
  // Crowns darken the ground below and dampen it.
  const shade = grid.make();
  for (const t of out) {
    if (t.rule.layer !== 'trees') continue;
    const r = (t.rule.crown ?? 3.5) * t.size, k0 = Math.ceil(r / grid.cell), at = grid.index(t.x, t.z), ci = at % grid.n, cj = at / grid.n | 0;
    for (let j = -k0; j <= k0; j++) for (let i = -k0; i <= k0; i++) { const a = ci + i, b = cj + j; if (a < 0 || b < 0 || a >= grid.n || b >= grid.n) continue; const v = 1 - smooth(r * .35, r * 1.15, Math.hypot(i, j) * grid.cell); shade[b * grid.n + a] = 1 - (1 - shade[b * grid.n + a]) * (1 - v * .8); }
  }
  fields.shade = grid.blur(shade, 2.5);
  world.placed = out;
}

// Ground paint: each biome lays a base, then its rules paint over it in order. World rules go last.
export function paintGround(world, area) {
  const { grid, fields, config } = world, { n } = grid, names = [];
  const slot = (s) => { let i = names.indexOf(s); if (i < 0) i = names.push(s) - 1; return i; };
  const compile = (rules = [], label) => rules.map((r, i) => ({ slot: slot(r.surface), amount: r.amount ?? 1, fits: where(r.where, world, `${label}.${i}`), patch: r.noise && patches(r.noise, world.seed, `${label}.${i}`) }));
  const biomes = world.biomes.map(b => ({ weight: b.weight, base: slot(config.biomes[b.name].ground.base), rules: compile(config.biomes[b.name].ground.rules, b.name + '.ground') }));
  const global = compile(config.ground, 'ground');
  if (names.length > 16) throw new Error(`A world can use at most 16 ground surfaces, this one names ${names.length}`);
  const layers = area ? world.ground.layers : names.map(() => new Uint8Array(n * n)), sum = new Float32Array(names.length), part = new Float32Array(names.length);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    const x = grid.x(i), z = grid.z(j); if (area && Math.max(Math.abs(x - area.x), Math.abs(z - area.z)) > area.radius) continue; sum.fill(0);
    if (fields.height[k] < -6) { sum[global[0]?.slot ?? 0] = 1; } else {
      for (const b of biomes) {
        const w = b.weight[k] / 255; if (w < .03) continue;
        part.fill(0); part[b.base] = 1;
        for (const r of b.rules) paint(part, r, x, z);
        for (let q = 0; q < part.length; q++) sum[q] += part[q] * w;
      }
      // Shallow sea floor can lie outside every biome.
      if (!sum.some(v => v > 0)) sum[global[0]?.slot ?? 0] = 1;
    }
    for (const r of global) paint(sum, r, x, z);
    let total = 0; for (const v of sum) total += v;
    for (let q = 0; q < names.length; q++) layers[q][k] = Math.round(sum[q] / (total || 1) * 255);
  }
  world.ground = { names, layers };
}
function paint(w, rule, x, z) {
  let a = rule.amount * rule.fits(x, z); if (a < .01) return;
  if (rule.patch) a *= rule.patch(x, z); if (a < .01) return;
  for (let q = 0; q < w.length; q++) w[q] *= 1 - a;
  w[rule.slot] += a;
}
