// Where things go and how they connect: site search, road routing and grading.
import { clamp, hash, mix, random, smooth, textKey } from './noise.mjs';
import { Grid, where } from './fields.mjs';
import { chaikin, corridor, Heap, resample } from './terrain.mjs';

export function findSite(world, id, rule, taken) {
  const { grid, fields } = world;
  if (rule.at) return { id, x: rule.at[0], z: rule.at[1], score: 1 };
  const fits = where(rule.where, world, id), radius = rule.radius ?? 40, step = 16, apart = rule.apart ?? 260, rand = random(world.seed, textKey(id));
  const near = rule.near && taken.find(t => t.id === rule.near.id);
  if (rule.near && !near) throw new Error(`${id}: near.id "${rule.near.id}" must name a place listed earlier`);
  let best = null;
  for (let z = -grid.half + 60; z < grid.half - 60; z += step) for (let x = -grid.half + 60; x < grid.half - 60; x += step) {
    let score = fits(x, z);
    if (score < .05) continue;
    if (taken.some(t => Math.hypot(t.x - x, t.z - z) < Math.max(apart, 0) && t !== near)) continue;
    if (near) { const d = Math.hypot(near.x - x, near.z - z), [lo, hi] = rule.near.metres; if (d < lo || d > hi) continue; }
    // Average the ground over the footprint, so a town does not straddle a gorge.
    let flat = 0, land = 0;
    for (let a = 0; a < 12; a++) {
      const r = radius * (a % 2 ? .85 : .45), px = x + Math.cos(a * .5236) * r, pz = z + Math.sin(a * .5236) * r;
      flat += smooth(24, 3, grid.sample(fields.slope, px, pz)); land += grid.sample(fields.height, px, pz) > 1.5 && grid.sample(fields.river, px, pz) > 3 ? 1 : 0;
    }
    if (rule.prefer === 'high') score *= (.2 + clamp(grid.sample(fields.height, x, z) / 160)) * (.1 + flat / 12);
    else score *= (flat / 12) ** 2 * (land / 12) ** 2;
    score *= .85 + .3 * rand();
    if (!best || score > best.score) best = { id, x, z, score };
  }
  return best;
}

export function levelGround(world, site, radius, amount = .72) {
  const { grid, fields } = world, { height } = fields;
  // Only the ground around the site is smoothed.
  const reach = Math.ceil(radius * 2.4 / grid.cell), across = reach * 2 + 1, centre = grid.index(site.x, site.z), i0 = centre % grid.n - reach, j0 = (centre / grid.n | 0) - reach, near = new Grid(reach * 2 * grid.cell, grid.cell), patch = near.make();
  for (let j = 0; j < across; j++) for (let i = 0; i < across; i++) patch[j * across + i] = height[clamp(j0 + j, 0, grid.n - 1) * grid.n + clamp(i0 + i, 0, grid.n - 1)];
  const smoothed = near.blur(patch, radius * .3), soft = (k) => smoothed[((k / grid.n | 0) - j0) * across + k % grid.n - i0];
  let sum = 0, count = 0;
  corridor(grid, [site, site], radius * .5, k => { if (height[k] > 0) { sum += soft(k); count++; } });
  const mean = Math.max(3, sum / Math.max(1, count));
  site.pad = { grid: new Grid(near.size, near.cell, grid.x(i0), grid.z(j0)), soft: smoothed, mean, amount, radius };
  layPad(world, site); site.y = grid.sample(height, site.x, site.z);
}
// Level the ground of a world or of a window for a site.
export function layPad(world, site) {
  const { grid, fields } = world, { height } = fields, { grid: near, soft, mean, amount, radius } = site.pad;
  corridor(grid, [site, site], radius * 1.45, (k, d) => {
    if (height[k] < .8 || world.water[k] > -500) return;
    const f = (1 - smooth(radius * .75, radius * 1.45, d)) * smooth(.8, 3.5, height[k]) * smooth(2, 26, fields.river[k]);
    height[k] = mix(height[k], Math.max(2.2, mix(near.sample(soft, grid.x(k % grid.n), grid.z(k / grid.n | 0)), mean, amount)), f);
  });
}

// Cheapest route on a coarse map: distance, climbing, water crossings and existing roads all have a price.
export function route(world, from, to, { maxGrade = .12, bridge = 14, step = Math.max(8, world.grid.size / 1024) } = {}) {
  const { grid, fields, water } = world, n = Math.floor(grid.size / step) + 1, X = (i) => i * step - grid.half;
  const H = new Float32Array(n * n), C = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = X(i), z = X(j), k = j * n + i, h = grid.sample(fields.height, x, z), wet = water[grid.index(x, z)] > -500 && fields.river[grid.index(x, z)] <= 0;
    H[k] = wet ? water[grid.index(x, z)] + 2 : h;
    C[k] = h < .7 && !wet ? 60 : wet ? bridge : 1 + smooth(16, 40, grid.sample(fields.slope, x, z)) * 2.5 + smooth(24, 4, grid.sample(fields.river, x, z)) * 1.2;
    if (fields.road[grid.index(x, z)] < 3) C[k] = .35;
  }
  const node = (p) => Math.round((p.z + grid.half) / step) * n + Math.round((p.x + grid.half) / step);
  const start = node(from), goal = node(to), cost = new Float32Array(n * n).fill(Infinity), back = new Int32Array(n * n).fill(-1), seen = new Float32Array(n * n).fill(-1), heap = new Heap();
  const moves = []; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if ((i || j) && !(i % 2 === 0 && j % 2 === 0)) moves.push([i, j, Math.hypot(i, j) * step]);
  cost[start] = 0; heap.push(0, start);
  while (heap.size) {
    const k = heap.pop(); if (k === goal) break; if (seen[k] === cost[k]) continue; seen[k] = cost[k];
    const i = k % n, j = k / n | 0;
    for (const [di, dj, d] of moves) {
      const a = i + di, b = j + dj; if (a < 1 || b < 1 || a >= n - 1 || b >= n - 1) continue;
      const t = b * n + a, grade = Math.abs(H[t] - H[k]) / d, over = grade / maxGrade;
      const c = Math.fround(cost[k] + d * (C[k] + C[t]) * .5 * (1 + over * over * 1.6 + Math.max(0, over - 1) * 45));
      if (c < cost[t]) { cost[t] = c; back[t] = k; heap.push(c + Math.hypot(goal % n - a, (goal / n | 0) - b) * step * .35, t); }
    }
  }
  if (back[goal] < 0) return null;
  const path = []; for (let k = goal; k >= 0; k = back[k]) path.push({ x: X(k % n), z: X(k / n | 0) });
  path.reverse(); path[0] = { x: from.x, z: from.z }; path[path.length - 1] = { x: to.x, z: to.z };
  return resample(chaikin(path.filter((_, i) => i % 2 === 0 || i === path.length - 1), 3), 4);
}

// Fit a gentle profile to the route, then cut and fill the ground to meet it.
export function gradeRoad(world, line, { width = 5, maxGrade = .12, shoulder = 9 } = {}) {
  const { grid, fields, water } = world, { height } = fields, half = width / 2;
  for (const p of line) {
    const k = grid.index(p.x, p.z);
    p.wet = fields.river[k] <= 1.5 && water[k] > -500 ? 1 : 0;
    p.y = p.wet ? water[k] + 2.3 : Math.max(1.6, grid.sample(height, p.x, p.z));
  }
  const fixed = [line[0].y, line.at(-1).y];
  for (let r = 0; r < 60; r++) {
    for (let i = 1; i + 1 < line.length; i++) { const target = (line[i - 1].y + line[i + 1].y) / 2; line[i].y = line[i].wet ? Math.max(line[i].y, target) : mix(line[i].y, target, r < 30 ? .5 : .25); }
  }
  // Hold the grade everywhere: halfway between the highest and the lowest profile that never climbs faster than allowed.
  const along = [0]; for (let i = 1; i < line.length; i++) along.push(along[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z));
  const g = maxGrade * .96, last = line.length - 1, sweep = (values, side) => {
    for (let i = 1; i <= last; i++) values[i] = side > 0 ? Math.min(values[i], values[i - 1] + g * (along[i] - along[i - 1])) : Math.max(values[i], values[i - 1] - g * (along[i] - along[i - 1]));
    for (let i = last - 1; i >= 0; i--) values[i] = side > 0 ? Math.min(values[i], values[i + 1] + g * (along[i + 1] - along[i])) : Math.max(values[i], values[i + 1] - g * (along[i + 1] - along[i]));
    return values;
  };
  const cut = sweep(line.map(p => p.y), 1), raised = sweep(line.map(p => p.y), -1), deck = sweep(line.map(p => p.wet ? p.y : -1e4), -1);
  line.forEach((p, i) => {
    const down = Math.max(fixed[0] - g * along[i], fixed[1] - g * (along[last] - along[i])), up = Math.min(fixed[0] + g * along[i], fixed[1] + g * (along[last] - along[i]));
    p.y = Math.max(deck[i], down <= up ? clamp((cut[i] + raised[i]) / 2, down, up) : mix(fixed[0], fixed[1], along[i] / along[last]));
  });
  const road = { line, width, shoulder }; layRoad(world, road);
  let bridge = null; const bridges = [];
  line.forEach((p, i) => { if (p.wet) { if (!bridge) bridges.push(bridge = { from: Math.max(0, i - 1), to: i }); bridge.to = Math.min(line.length - 1, i + 1); } else if (bridge && i > bridge.to + 1) bridge = null; });
  return { ...road, bridges: bridges.map(b => ({ width: width + .6, line: line.slice(b.from, b.to + 1).map(({ x, z, y }) => ({ x, z, y })) })) };
}
// Cut and fill the ground of a world or of a window to meet a road.
export function layRoad(world, { line, width, shoulder }) {
  const { grid, fields } = world, { height } = fields, half = width / 2;
  // Deep cuts and high banks get longer slopes.
  corridor(grid, line, half + shoulder * 3, (k, d, s, t) => {
    const a = line[s], b = line[s + 1], y = mix(a.y, b.y, t);
    if (d <= half) fields.road[k] = 0; else fields.road[k] = Math.min(fields.road[k], d - half);
    if ((a.wet || b.wet) || fields.river[k] < 1.5) return;
    const f = 1 - smooth(half + .6, half + clamp(Math.abs(height[k] - y) * 1.6, shoulder, shoulder * 3), d);
    height[k] = mix(height[k], y - .06 * smooth(0, half, half - d), f);
  });
}
export const steepest = (line) => line.reduce((m, p, i) => i ? Math.max(m, Math.abs(p.y - line[i - 1].y) / Math.max(.5, Math.hypot(p.x - line[i - 1].x, p.z - line[i - 1].z))) : 0, 0);
