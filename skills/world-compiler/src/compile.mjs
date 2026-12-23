// World file in, world out. The same code runs in Node and in the browser. `plan` solves what needs the whole map at once
// (rivers, climate, places, roads, towns) on a coarse grid. `detail` then builds the finished ground for any window of it.
// It only reads the plan and ground close by, so a tile built alone equals the same part of a full build, bit for bit.
import { cast, Grid } from './fields.mjs';
import { carveRivers, climate, heightOps, rivers, corridor } from './terrain.mjs';
import { closeSea, readGround, refine, weather } from './geology.mjs';
import { findSite, gradeRoad, layPad, layRoad, levelGround, route, steepest } from './sites.mjs';
import { planTown, seat, standing } from './town.mjs';
import { assignBiomes, paintGround, plantTrees } from './biomes.mjs';
import { random } from './noise.mjs';
import { build, search } from './voxels.mjs';

const distances = ['road', 'street', 'built', 'paved', 'lived', 'river', 'town', 'open'];
// How far a window looks past its edge, in metres: 96 for heights, 224 when the plants are needed too.
const reach = { heights: 96, all: 224 }, near = 48;

const clock = (world, onStage) => (name, run) => { const t = performance.now(); run(); world.timings[name] = Math.round(performance.now() - t); onStage(name, world.timings[name]); };
const seas = (world) => (k) => world.fields.height[k] < 0 && world.water[k] < -500;

export function plan(config, { ops = {}, onStage = () => {} } = {}) {
  // Worlds with a `drainage` step are planned at 2 m or more, with at most about 2000 cells across.
  const fine = config.cell ?? Math.max(1, config.size / 4096), staged = config.terrain.some(t => t.op === 'drainage'); let cell = fine; if (staged) while (cell < 2 || config.size / cell > 2048) cell *= 2;
  const fields = {}, world = { config, seed: config.seed, cell, fine, grid: new Grid(config.size, staged ? cell * 4 : cell), fields, geology: {}, rivers: [], roads: [], places: {}, towns: [], sections: [], notes: [], timings: {} };
  const table = { ...heightOps, ...ops }, stage = clock(world, onStage);
  fields.height = world.grid.make();
  stage('terrain', () => { for (const [i, { op, ...settings }] of config.terrain.entries()) { if (!table[op]) throw new Error(`terrain[${i}]: unknown op "${op}". Use one of: ${Object.keys(table).join(', ')}`); table[op](world, settings); } refine(world, cell); });
  const { grid } = world; closeSea(grid, fields.height); world.loose = world.geology.loose; world.geology = {}; world.water = grid.make().fill(-1e3);
  // The ground before anything is built on it. Every window starts from this.
  world.base = Float32Array.from(fields.height);
  for (const name of distances) fields[name] = grid.make().fill(1e4);
  stage('rivers', () => { fields.flow = grid.make(); if (config.rivers) rivers(world, config.rivers); });
  const sea = () => { fields.coast = grid.distance(seas(world)); };
  stage('climate', () => { sea(); fields.slope = grid.slope(fields.height); climate(world, config.climate); });
  stage('places', () => {
    const taken = [];
    for (const [group, list] of [['town', config.towns], ['landmark', config.landmarks]]) for (const [id, rule] of Object.entries(list ?? {})) {
      const site = findSite(world, id, rule, taken);
      if (!site) { world.notes.push(`${id}: no place on this map fits its rules`); continue; }
      taken.push(site); world.places[id] = { ...site, group, rule };
      levelGround(world, world.places[id], rule.radius ?? 12, group === 'town' ? .72 : .9);
    }
    fields.slope = grid.slope(fields.height);
  });
  stage('roads', () => {
    for (const [name, ends] of Object.entries(config.roads?.links ?? {})) {
      const [a, b] = ends.map(id => world.places[id]);
      if (!a || !b) { world.notes.push(`road ${name}: ${ends.join(' or ')} is missing`); continue; }
      const settings = { ...config.roads, ...(config.roads.overrides?.[name] ?? {}) }, line = route(world, a, b, settings);
      if (!line) { world.notes.push(`road ${name}: no route`); continue; }
      const road = { name, ends, ...gradeRoad(world, line, settings) }; road.grade = steepest(road.line); world.roads.push(road);
    }
    fields.slope = grid.slope(fields.height);
  });
  stage('towns', () => {
    for (const [id, rule] of Object.entries(config.towns ?? {})) {
      const site = world.places[id]; if (!site) continue;
      const town = planTown(world, site, rule, rule.style); world.towns.push(town); layTown(world, town);
      // Buildings stand on the finished ground, not on the plan.
      seat(groundAt(world, site.x, site.z, rule.radius * 1.2 + 20), town.plots); stand(town);
    }
    for (const p of Object.values(world.places)) { const w = groundAt(world, p.x, p.z, 8); p.y = w.grid.sample(w.fields.height, p.x, p.z); }
    sea(); fields.slope = grid.slope(fields.height); openGround(world);
  });
  stage('voxels', () => {
    if (!config.voxels) return; readGround(world);
    for (const [id, rule] of Object.entries(config.voxels)) for (let i = 0; i < (rule.count ?? 1); i++) {
      const name = rule.count > 1 ? `${id}${i + 1}` : id, found = search(world, name, rule); if (!found) { world.notes.push(`${id}: no slope on this map fits its rules`); continue; }
      world.sections.push(build(groundAt(world, found.x, found.z, (rule.length ?? 60) + 60), name, rule, found));
    }
  });
  // Windows need only these.
  for (const name of Object.keys(fields)) if (!['height', 'flow', 'moisture', 'temperature', 'coast'].includes(name)) delete fields[name];
  delete world.wetness; delete world.beds; delete world.water; return world;
}
// The finished heights of a window, with rivers, places and roads cut in at its own detail.
function ground(plan, grid) {
  const world = { config: plan.config, seed: plan.seed, grid, fields: {}, rivers: plan.rivers, roads: plan.roads, places: plan.places, towns: plan.towns, sections: plan.sections }, { fields } = world;
  fields.height = grid.cell === plan.grid.cell && grid.n === plan.grid.n && grid.x0 === plan.grid.x0 ? Float32Array.from(plan.base) : cast(plan.base, plan.grid, grid, true);
  if (grid.cell < plan.grid.cell) { const land = cast(plan.base, plan.grid, grid), { height } = fields; for (let k = 0; k < land.length; k++) if (land[k] >= 0 && height[k] < .03) height[k] = .03; }
  if (plan.weathering) weather(world, plan, fields.height);
  for (const name of distances) fields[name] = grid.make().fill(1e4);
  world.water = grid.make().fill(-1e3); carveRivers(world, plan.config.rivers);
  for (const site of Object.values(plan.places)) layPad(world, site);
  for (const road of plan.roads) layRoad(world, road);
  return world;
}
// Heights around a point, on the world's own fine grid.
function groundAt(plan, x, z, radius) {
  const { fine } = plan, step = Math.max(16, fine), snap = (v) => Math.floor((v - radius - reach.heights) / step) * step;
  return ground(plan, new Grid(Math.ceil((2 * (radius + reach.heights) + step) / step) * step, fine, snap(x), snap(z)));
}
export function detail(plan, { x0 = -plan.config.size / 2, z0 = x0, size = plan.config.size, cell = plan.fine, onStage = () => {} } = {}) {
  const whole = x0 === -plan.config.size / 2 && z0 === x0 && size === plan.config.size, apron = whole ? 0 : reach.all, grid = new Grid(size + apron * 2, cell, x0 - apron, z0 - apron), timings = {}, stage = clock({ timings }, onStage);
  let world; stage('ground', () => { world = ground(plan, grid); });
  const { config } = plan, { fields } = world; world.timings = timings; world.notes = plan.notes;
  stage('fields', () => {
    for (const name of ['flow', 'moisture', 'temperature']) fields[name] = cast(plan.fields[name], plan.grid, grid);
    for (const town of plan.towns) { layTown(world, town); layLived(world, town); } openGround(world);
    fields.slope = grid.slope(fields.height);
    // Close to the sea the distance is exact. Further in the plan knows it.
    const far = cast(plan.fields.coast, plan.grid, grid), exact = grid.distance(seas(world), near); fields.coast = far; for (let k = 0; k < far.length; k++) { const t = Math.min(1, Math.max(0, (far[k] - 40) / 8)); far[k] = exact[k] + (far[k] - exact[k]) * t; }
    readGround(world, plan);
  });
  stage('biomes', () => assignBiomes(world));
  stage('plants', () => { fields.shade = grid.make(); plantTrees(world);
    // Fallen rock beside each cave mouth.
    for (const s of plan.sections) {
      const frame = Object.entries(config.voxels).find(([id]) => s.id.startsWith(id))[1].frame, rand = random(plan.seed, 991); if (!frame) continue;
      for (let i = 0; i < frame.count; i++) { const side = i % 2 ? 1 : -1, a = s.entrance.angle, d = rand.range(-3, s.entrance.face + 2), o = side * (s.path[0].r * 1.5 + rand.range(.6, 3.4)), x = s.entrance.x + Math.sin(a) * d + Math.cos(a) * o, z = s.entrance.z + Math.cos(a) * d - Math.sin(a) * o, size = rand.range(.9, 2.6), turn = rand() * 6.28, id = Math.floor(rand() * 2 ** 31);
        world.placed.push({ rule: { layer: 'rocks' }, model: frame.model, x, y: Math.min(grid.sample(fields.height, x, z), s.entrance.y + 5), z, size, turn, id }); }
    } });
  stage('paint', () => paintGround(world));
  return whole ? world : trim(world, x0, z0, size, cell);
}
// Cut the apron off a window. The last row and column repeat in the next tile; a plant belongs to one tile only.
function trim(world, x0, z0, size, cell) {
  const from = world.grid, grid = new Grid(size, cell, x0, z0), a = grid.i0 - from.i0, b = grid.j0 - from.j0, cut = (f) => { const out = new f.constructor(grid.n * grid.n); for (let j = 0; j < grid.n; j++) out.set(f.subarray((j + b) * from.n + a, (j + b) * from.n + a + grid.n), j * grid.n); return out; };
  for (const name of Object.keys(world.fields)) world.fields[name] = cut(world.fields[name]);
  for (const name of ['water', 'wetness', 'beds']) world[name] = cut(world[name]);
  for (const b of world.biomes) b.weight = cut(b.weight); world.ground.layers = world.ground.layers.map(cut);
  world.placed = world.placed.filter(p => p.x >= x0 && p.z >= z0 && p.x < x0 + size && p.z < z0 + size); world.grid = grid; return world;
}
export function compile(config, { ops = {}, onStage = () => {} } = {}) {
  const planned = plan(config, { ops, onStage }), world = detail(planned, { onStage });
  world.timings = { ...planned.timings, ...world.timings }; world.plan = planned; return world;
}

function layTown({ grid, fields }, town) {
  const box = [town.site, town.site];
  for (const s of town.streets) corridor(grid, s.line, 16, (k, d) => { fields.street[k] = Math.min(fields.street[k], Math.max(0, d - s.width / 2)); });
  corridor(grid, box, town.radius * 2, (k, d) => { fields.town[k] = Math.min(fields.town[k], Math.max(0, d - town.radius)); });
  corridor(grid, box, town.square.radius + 6, (k, d) => { fields.street[k] = Math.min(fields.street[k], Math.max(0, d - town.square.radius)); });
  for (const b of town.plots) footprint(grid, b, (k, d) => { fields.built[k] = Math.min(fields.built[k], d); });
}
const openGround = ({ fields }) => { for (let k = 0; k < fields.open.length; k++) fields.open[k] = Math.min(fields.road[k], fields.street[k], fields.built[k]); };
const footprint = (grid, b, visit) => corridor(grid, [b, b], 14, (k) => {
  const x = grid.x(k % grid.n) - b.x, z = grid.z(k / grid.n | 0) - b.z, u = Math.abs(x * Math.cos(b.angle) - z * Math.sin(b.angle)) - b.w / 2, v = Math.abs(x * Math.sin(b.angle) + z * Math.cos(b.angle)) - b.d / 2;
  visit(k, Math.max(0, Math.hypot(Math.max(u, 0), Math.max(v, 0))));
});

// Set how many people a town has. `street` and `built` hold the whole plan, so nothing grows where the town will
// go. `paved` and `lived` hold only what stands today, and drive the ground paint.
export function settle(world, town, population) { stand(town, population); layLived(world, town); }
function stand(town, population = town.population) {
  town.population = Math.max(0, Math.min(town.capacity, Math.round(population))); town.peak = Math.max(town.peak, town.population);
  town.standing = standing(town);
}
function layLived({ grid, fields }, town) {
  const reach = town.standing.reduce((m, b) => Math.max(m, Math.hypot(b.x - town.site.x, b.z - town.site.z)), 0) + 9;
  const box = [town.site, town.site]; corridor(grid, box, town.radius + 24, (k) => { fields.paved[k] = fields.lived[k] = 1e4; });
  for (const s of town.streets) { const line = s.line.filter(p => Math.hypot(p.x - town.site.x, p.z - town.site.z) < reach); if (line.length > 1) corridor(grid, line, 12, (k, d) => { fields.paved[k] = Math.min(fields.paved[k], Math.max(0, d - s.width / 2)); }); }
  corridor(grid, box, town.square.radius + 6, (k, d) => { fields.paved[k] = Math.min(fields.paved[k], Math.max(0, d - town.square.radius)); });
  for (const b of town.standing) footprint(grid, b, (k, d) => { fields.lived[k] = Math.min(fields.lived[k], d); });
}
// Change a town's population in a finished world: rebuilds its buildings and repaints only its ground.
export function growTown(world, id, population) {
  const town = world.towns.find(t => t.id === id); if (!town) throw new Error(`No town called "${id}"`);
  settle(world, town, population); paintGround(world, { x: town.site.x, z: town.site.z, radius: town.radius + 24 }); return town;
}
