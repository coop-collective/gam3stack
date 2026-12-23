import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compile, detail, growTown } from '../skills/world-compiler/src/compile.mjs';
import { check } from '../skills/world-compiler/src/check.mjs';
import { merge, parse, resolveConfig } from '../skills/world-compiler/src/config.mjs';
import { plantRules, scatter } from '../skills/world-compiler/src/biomes.mjs';
import { buildTown } from '../skills/world-compiler/src/building.mjs';
import { loadWorld } from '../skills/world-compiler/scripts/world.mjs';

const skill = fileURLToPath(new URL('../skills/world-compiler/', import.meta.url)), file = (name) => path.join(skill, 'worlds', `${name}.json`);
const make = async (name, ...changes) => { const { config, ops } = await loadWorld(file(name), changes); return compile(config, { ops }); };
const failures = (world) => check(world).results.filter(r => !r.ok).map(r => `${r.name}: ${r.detail}`);
const island = await make('island');

test('the example worlds pass every check', async () => {
  assert.deepEqual(failures(island), []);
  assert.deepEqual(failures(await make('autumn')), []);
});
test('the same file gives the same world', async () => {
  const again = await make('island');
  assert.deepEqual(again.fields.height, island.fields.height);
  assert.deepEqual(again.ground.layers, island.ground.layers);
  assert.deepEqual(again.placed.map(p => [p.model, p.x, p.z, p.id]), island.placed.map(p => [p.model, p.x, p.z, p.id]));
});
test('mountains have rock, rubble, varied coasts and calm lowlands', () => {
  const { grid, fields: { height, slope, rock, talus, coast } } = island; let land = 0, bare = 0, scree = 0, steepScree = 0, low = 0, calm = 0, shore = 0, cliff = 0;
  for (let k = 0; k < height.length; k++) {
    if (height[k] < .5) continue; land++; if (rock[k] > .5) bare++; if (talus[k] > .6) { scree++; if (slope[k] > 45) steepScree++; }
    if (height[k] < 30 && coast[k] > 60) { low++; if (slope[k] < 18) calm++; } if (coast[k] > 10 && coast[k] < 16) { shore++; if (height[k] > 8) cliff++; }
  }
  assert.ok(bare / land > .08 && bare / land < .5, `rock ${bare / land}`); assert.ok(scree / land > .005, `talus ${scree / land}`); assert.ok(steepScree / scree < .1, `steep talus ${steepScree / scree}`);
  assert.ok(calm / low > .75, `calm lowland ${calm / low}`); assert.ok(cliff / shore > .08 && cliff / shore < .8, `cliff coast ${cliff / shore}`);
});
test('every cell has ground paint', () => {
  const { layers } = island.ground; let bare = 0; for (let k = 0; k < layers[0].length; k++) { let sum = 0; for (const layer of layers) sum += layer[k]; if (sum < 250) bare++; }
  assert.equal(bare, 0);
});
const layersOf = (w) => ({ ...w.fields, water: w.water, wetness: w.wetness, beds: w.beds, ...Object.fromEntries(w.biomes.map(b => [`biome ${b.name}`, b.weight])), ...Object.fromEntries(w.ground.names.map((name, i) => [`ground ${name}`, w.ground.layers[i]])) });
const differing = (tile, whole) => {
  const all = layersOf(whole), g = tile.grid, a = g.i0 - whole.grid.i0, b = g.j0 - whole.grid.j0, out = [];
  for (const [name, field] of Object.entries(layersOf(tile))) { let bad = 0; for (let j = 0; j < g.n; j++) for (let i = 0; i < g.n; i++) if (field[j * g.n + i] !== all[name][(j + b) * whole.grid.n + i + a]) bad++; if (bad) out.push(`${name}: ${bad}`); }
  return out;
};
test('a tile built alone equals the same part of the whole world', () => {
  const plants = (list) => list.map(p => [p.model, p.x, p.y, p.z, p.size, p.turn, p.id].join());
  for (const [x0, z0] of [[-512, -512], [512, 0]]) {
    const tile = detail(island.plan, { x0, z0, size: 512 }), inside = island.placed.filter(p => p.x >= x0 && p.z >= z0 && p.x < x0 + 512 && p.z < z0 + 512);
    assert.deepEqual(differing(tile, island), []); assert.ok(inside.length > 100); assert.deepEqual(plants(tile.placed), plants(inside));
  }
});
test('finer tiles share their edges', () => {
  const a = detail(island.plan, { x0: -256, z0: -384, size: 128, cell: .5 }), b = detail(island.plan, { x0: -128, z0: -384, size: 128, cell: .5 }), A = layersOf(a), B = layersOf(b), { n } = a.grid;
  for (const name of Object.keys(A)) for (let j = 0; j < n; j++) assert.equal(A[name][j * n + n - 1], B[name][j * n], name);
});
test('each kind of rock keeps to its own region', () => {
  const { grid, beds, fields: { rock } } = island, share = (inside) => { let bare = 0, banded = 0; for (let k = 0; k < rock.length; k++) if (rock[k] > .5 && inside(grid.x(k % grid.n), grid.z(k / grid.n | 0))) { bare++; if (beds[k] > .3) banded++; } return banded / bare; };
  const { regions } = island.config.rock, near = (type) => { const r = regions.find(q => q.type === type), half = island.config.size / 2; return share((x, z) => Math.hypot(x / half - r.at[0], z / half - r.at[1]) < r.radius * .6); };
  assert.ok(near('mesa') > near('alpine') * 2, `banded rock: mesa ${near('mesa')}, alpine ${near('alpine')}`);
});
test('plants do not depend on how the ground is split into tiles', () => {
  const rules = plantRules(island, ['shrubs', 'cover']), collect = (size, step) => {
    const out = []; for (const rule of rules) for (let z = 0; z < size; z += step) for (let x = 0; x < size; x += step) scatter(island, rule, -320 + x, 200 + z, step, (px, y, pz, s, turn, id) => out.push(`${rule.label} ${px} ${pz} ${s} ${id}`));
    return out.sort();
  };
  const whole = collect(64, 64); assert.ok(whole.length > 500, `${whole.length} plants`); assert.deepEqual(collect(64, 16), whole);
});
test('a rule change moves the climate, and a moved town keeps its road', async () => {
  const wet = await make('island', 'climate.rain=0.85', 'towns.harbour.at=[-560,250]'), dry = (w) => check(w).facts.biomes.dry_scrub;
  assert.ok(dry(wet) < dry(island) / 3); assert.equal(wet.places.harbour.x, -560);
  assert.deepEqual(failures(wet).filter(f => !f.startsWith('biome dry_scrub')), []);
});
test('a growing town never moves a building, and shrinking leaves ruins', async () => {
  const world = await make('island'), town = world.towns.find(t => t.id === 'frontier'), key = (b) => `${b.x},${b.z},${b.angle},${b.seed}`;
  const before = town.standing.filter(b => b.state === 'whole').map(key); growTown(world, 'frontier', 400);
  const after = town.standing.filter(b => b.state === 'whole').map(key); assert.ok(after.length > before.length * 2); assert.deepEqual(after.slice(0, before.length), before);
  growTown(world, 'frontier', 100); assert.ok(town.standing.some(b => b.state === 'ruin')); assert.throws(() => growTown(world, 'nowhere', 5), /No town/);
  for (const { position, index } of buildTown(town, town.standing, () => 0).parts.values()) { assert.ok(position.every(Number.isFinite)); assert.ok(Math.max(...index.slice(0, 5000)) < position.length / 3); }
});
test('config mistakes name the setting', async () => {
  const load = (name) => readFile(path.join(skill, name), 'utf8'), base = parse(await readFile(file('island'), 'utf8'));
  await assert.rejects(resolveConfig({ ...base, seed: -1 }, load), /seed/);
  await assert.rejects(make('island', 'terrain=[{"op":"volcano"}]'), /unknown op "volcano"/);
  await assert.rejects(make('island', 'biomes.dry_scrub.where={"wetness":[0,1]}'), /unknown field "wetness"/);
  assert.throws(() => parse('{ "a": }', 'mine'), /^Error: mine/);
});
test('presets merge, append and remove', () => {
  assert.deepEqual(merge({ a: 1, list: [1], gone: 2, deep: { x: 1, y: 2 } }, { '+list': [2], gone: null, deep: { y: 3 } }), { a: 1, list: [1, 2], deep: { x: 1, y: 3 } });
});
test('every preset names art that exists', async () => {
  const art = JSON.parse(await readFile(path.join(skill, 'art/art.json'), 'utf8'));
  for (const name of await readdir(path.join(skill, 'presets/biomes'))) {
    const biome = parse(await readFile(path.join(skill, 'presets/biomes', name), 'utf8'), name);
    for (const layer of ['trees', 'rocks', 'shrubs', 'cover']) for (const rule of biome[layer] ?? []) assert.ok(art.models[rule.model], `${name}: ${rule.model}`);
    for (const surface of [biome.ground.base, ...biome.ground.rules.map(r => r.surface)]) assert.ok(art.surfaces[surface], `${name}: ${surface}`);
  }
});
