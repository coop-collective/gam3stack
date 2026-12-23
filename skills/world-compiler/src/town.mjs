// Towns grow from the roads that reach them: streets, then plots along the streets, then buildings by rank. A dynamic
// town uses the same plan at any population, so growth and ruin never move what already stands.
import { clamp, makeNoise, mix, random, smooth, textKey } from './noise.mjs';

const overlap = (a, b, gap = .6) => {
  for (const r of [a, b]) for (const [ax, az] of [[Math.cos(r.angle), -Math.sin(r.angle)], [Math.sin(r.angle), Math.cos(r.angle)]]) {
    const reach = (q) => (q.w / 2 + gap / 2) * Math.abs(Math.cos(q.angle) * ax - Math.sin(q.angle) * az) + (q.d / 2 + gap / 2) * Math.abs(Math.sin(q.angle) * ax + Math.cos(q.angle) * az);
    if (Math.abs((b.x - a.x) * ax + (b.z - a.z) * az) > reach(a) + reach(b)) return false;
  }
  return true;
};
const near = (line, x, z) => {
  let best = 1e9;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1], ex = b.x - a.x, ez = b.z - a.z, t = clamp(((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez || 1));
    best = Math.min(best, Math.hypot(x - a.x - ex * t, z - a.z - ez * t));
  }
  return best;
};

export function planTown(world, site, rule, style) {
  const { grid, fields, seed } = world, key = textKey(site.id), rand = random(seed, key, 5), noise = makeNoise(seed, key), R = rule.radius;
  const buildable = (x, z, need = 1.8) => {
    const h = grid.sample(fields.height, x, z);
    return h > need && grid.sample(fields.slope, x, z) < (rule.maxSlope ?? 17) && grid.sample(fields.river, x, z) > 5 && Math.hypot(x - site.x, z - site.z) < R * 1.08;
  };
  // Roads that already arrive become the main streets.
  const streets = [];
  for (const road of world.roads) {
    const inside = road.line.filter(p => Math.hypot(p.x - site.x, p.z - site.z) < R);
    if (inside.length > 3) streets.push({ line: inside, width: 6, main: true });
  }
  const heading = streets.length ? Math.atan2(streets[0].line.at(-1).x - streets[0].line[0].x, streets[0].line.at(-1).z - streets[0].line[0].z) : rand() * 6.28;
  const grow = (x, z, angle, length, width, main) => {
    const line = [{ x, z }]; let a = angle;
    for (let s = 0; s < length; s += 6) {
      a += noise.at(x / 40, z / 40) * .16;
      const nx = x + Math.sin(a) * 6, nz = z + Math.cos(a) * 6;
      if (!buildable(nx, nz)) break;
      if (s > 24 && streets.some(o => near(o.line, nx, nz) < 13)) { break; }
      line.push({ x: x = nx, z: z = nz });
    }
    if (line.length > 3) { streets.push({ line, width, main }); return true; }
    return false;
  };
  const open = (angle) => { let d = 0; while (d < R && buildable(site.x + Math.sin(angle) * d, site.z + Math.cos(angle) * d)) d += 8; return d; };
  // Make sure there is a street in every open direction.
  for (const turn of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const a = heading + turn;
    if (streets.some(s => s.main && s.line.some(p => { const d = Math.hypot(p.x - site.x, p.z - site.z); return d > R * .4 && Math.cos(Math.atan2(p.x - site.x, p.z - site.z) - a) > .75; }))) continue;
    if (open(a) > 40) grow(site.x + Math.sin(a) * 2, site.z + Math.cos(a) * 2, a, R, 6, true);
  }
  const block = rule.block ?? 38;
  for (let depth = 0; depth < 2; depth++) for (const s of streets.slice()) {
    if (s.done) continue; s.done = true;
    for (let i = Math.round(block / 7); i < s.line.length - 2; i += Math.max(4, Math.round(block / (Math.hypot(s.line[1].x - s.line[0].x, s.line[1].z - s.line[0].z) || 5)))) {
      const p = s.line[i], q = s.line[i + 1], a = Math.atan2(q.x - p.x, q.z - p.z);
      if (Math.hypot(p.x - site.x, p.z - site.z) < 24) continue;
      for (const side of [1, -1]) if (rand() < .86) grow(p.x + Math.sin(a + side * 1.57) * 4, p.z + Math.cos(a + side * 1.57) * 4, a + side * (1.57 + rand.range(-.14, .14)), R * rand.range(.45, .85), 4.2, false);
    }
  }
  const square = { x: site.x, z: site.z, radius: rule.square ?? 13 };
  const plots = [], blocked = (b, own) => {
    for (const s of streets) {
      const need = s.width / 2 + .4;
      for (const [u, v] of [[-.5, -.5], [.5, -.5], [-.5, .5], [.5, .5], [0, 0], [0, .5], [0, -.5], [.5, 0], [-.5, 0]]) {
        const x = b.x + Math.cos(b.angle) * u * b.w + Math.sin(b.angle) * v * b.d, z = b.z - Math.sin(b.angle) * u * b.w + Math.cos(b.angle) * v * b.d;
        if (near(s.line, x, z) < need) return true;
        if (s === streets[0]) { if (!buildable(x, z, 1.6)) return true; if (Math.hypot(x - square.x, z - square.z) < square.radius) return true; }
      }
    }
    return plots.some(p => Math.hypot(p.x - b.x, p.z - b.z) < 32 && overlap(p, b));
  };
  // A landmark faces the square.
  if (style.landmark) for (let i = 0; i < 24 && !plots.length; i++) {
    const a = heading + .5 + i * .2618, b = { w: 9.5, d: 19, x: site.x + Math.sin(a) * (square.radius + 10.5), z: site.z + Math.cos(a) * (square.radius + 10.5), angle: a + Math.PI, kind: style.landmark, storeys: 2, rank: 5, seed: 1 };
    if (!blocked(b)) plots.push(b);
  }
  for (const s of streets) for (const side of [1, -1]) {
    let next = 2;
    for (let i = 0, run = 0; i + 1 < s.line.length; i++) {
      const p = s.line[i], q = s.line[i + 1], l = Math.hypot(q.x - p.x, q.z - p.z), a = Math.atan2(q.x - p.x, q.z - p.z);
      while (next < run + l) {
        const t = (next - run) / l, core = 1 - clamp(Math.hypot(mix(p.x, q.x, t) - site.x, mix(p.z, q.z, t) - site.z) / R);
        const w = rand.range(6.2, 9.4) + (1 - core) * rand.range(0, 2.4), d = rand.range(7.5, 11.5), back = s.width / 2 + d / 2 + .5 + (1 - core) * rand.range(0, 3);
        const out = a + side * Math.PI / 2, b = { w, d, x: mix(p.x, q.x, t) + Math.sin(out) * back, z: mix(p.z, q.z, t) + Math.cos(out) * back, angle: out + Math.PI, kind: 'house', core };
        if (!blocked(b)) {
          b.storeys = rand() < .25 + core * .6 ? (rand() < core * .5 ? 3 : 2) : 1;
          b.seed = Math.floor(rand() * 1e9); b.rank = (1 - core) * 100 + rand() * 22 + (s.main ? 0 : 8);
          plots.push(b); next += w + rand.range(.3, 1) + (rand() < .25 + (1 - core) * .5 ? rand.range(2, 7) : 0);
        } else next += 2.5;
      }
      run += l;
    }
  }
  plots.sort((a, b) => a.rank - b.rank).forEach((b, i) => {
    b.order = i; });
  seat(world, plots);
  const people = rule.perHouse ?? 5;
  return { id: site.id, site, radius: R, mode: rule.mode ?? 'static', style, streets, square, plots, perHouse: people, capacity: plots.length * people,
    population: Math.min(rule.population ?? plots.length * people, plots.length * people), peak: rule.peak ?? rule.population ?? 0 };
}
// Set each building on the ground below it.
export function seat({ grid, fields }, plots) {
  for (const b of plots) {
    let low = 1e9, sum = 0;
    for (const [u, v] of [[-.5, -.5], [.5, -.5], [-.5, .5], [.5, .5]]) { const h = grid.sample(fields.height, b.x + Math.cos(b.angle) * u * b.w + Math.sin(b.angle) * v * b.d, b.z - Math.sin(b.angle) * u * b.w + Math.cos(b.angle) * v * b.d); low = Math.min(low, h); sum += h / 4; }
    const front = grid.sample(fields.height, b.x + Math.sin(b.angle) * (b.d / 2 + .6), b.z + Math.cos(b.angle) * (b.d / 2 + .6));
    b.low = low - .6; b.y = Math.max(sum, front) + .12;
  }
}

// What stands at a given population. `peak` is the largest population ever reached: beyond today's people it leaves ruins.
export function standing(town, population = town.population, peak = Math.max(town.peak, population)) {
  const filled = population / town.perHouse, ever = peak / town.perHouse, out = [];
  for (const plot of town.plots) {
    if (plot.order < Math.floor(filled)) out.push({ ...plot, state: 'whole', progress: 1 });
    else if (plot.order < ever - 1) out.push({ ...plot, state: 'ruin', progress: 1 });
    else if (town.mode === 'dynamic' && plot.order < filled + 4 && peak <= population) out.push({ ...plot, state: 'building', progress: clamp((filled + 4 - plot.order) / 5, .12, .9) });
  }
  return out;
}
