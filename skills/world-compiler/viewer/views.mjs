// Camera positions worth looking at, found from the world itself, so they survive any change of seed or rules.
import { random } from '../src/noise.mjs';

export function findView(world, name) {
  const { grid, fields } = world, h = (x, z) => grid.sample(fields.height, x, z), s = (f, x, z) => grid.sample(fields[f], x, z);
  const look = (x, z, up, tx, tz, tUp) => ({ eye: [x, Math.max(h(x, z), 0) + up, z], target: [tx, Math.max(h(tx, tz), 0) + tUp, tz] });
  const free = (x, z, r) => !world.placed.some(p => p.rule.layer !== 'cover' && Math.hypot(p.x - x, p.z - z) < r) && s('built', x, z) > 2.5;
  // Score many spots and directions. Good pictures have something near, something far and an open middle.
  const hunt = (test, up, dist, seedName = 1) => {
    const rand = random(world.seed, 4242 + seedName); let best = null;
    for (let i = 0; i < 9000; i++) {
      const x = rand.range(-.9, .9) * grid.half, z = rand.range(-.9, .9) * grid.half; if (h(x, z) < 1) continue; const q = test(x, z); if (!(q > .1)) continue;
      for (let a = 0; a < 6.28; a += .785) {
        const dx = Math.sin(a), dz = Math.cos(a), y = h(x, z) + up; let sky = 0, blocked = 0;
        for (const d of [6, 12, 25]) if (h(x + dx * d, z + dz * d) > y - .2 + d * .03) blocked++;
        for (const d of [120, 260, 450, 700]) sky = Math.max(sky, (h(x + dx * d, z + dz * d) - y) / d);
        const score = q * (.2 + .4 * test(x + dx * 25, z + dz * 25) + .4 * test(x + dx * 60, z + dz * 60)) * (1 + Math.min(sky, .3) * 3) - blocked * .6; if (!best || score > best.score) { if (!free(x, z, 2.6)) continue; best = { score, x, z, dx, dz }; }
      }
    }
    if (!best) return null; const { x, z, dx, dz } = best; return { eye: [x, h(x, z) + up, z], target: [x + dx * dist, (h(x, z) + up) * .55 + (h(x + dx * dist, z + dz * dist) + up) * .45, z + dz * dist] };
  };
  const biome = (id) => { const b = world.biomes.find(q => q.name.includes(id)); return b ? (x, z) => b.weight[grid.index(x, z)] / 255 : () => 0; };
  const town = (id) => world.towns.find(t => t.id === id), shadeBand = (x, z, lo, hi) => { const v = s('shade', x, z); return v > lo && v < hi ? 1 : .2; };
  const [what, id] = name.split(':');
  if (what === 'aerial') return { eye: [grid.half * .55, 520, grid.half * 1.25], target: [-60, 10, -40] };
  if (what === 'low') return { eye: [grid.half * .2, 210, grid.half * .95], target: [-90, 60, -160] };
  if (what === 'harbour' || what === 'frontier' || what === 'town') {
    const t = town(id ?? what) ?? world.towns[0]; if (!t) return null; let best = null;
    for (let a = 0; a < 6.28; a += .1) { const r = t.radius * 1.35, x = t.site.x + Math.sin(a) * r, z = t.site.z + Math.cos(a) * r, bx = t.site.x - Math.sin(a) * 700, bz = t.site.z - Math.cos(a) * 700, score = h(bx, bz) / 60 + Math.min(20, h(x, z)) / 20 - (h(x, z) > 45 ? 3 : 0); if (!best || score > best.score) best = { score, x, z }; }
    return { eye: [best.x, Math.max(h(best.x, best.z), 0) + 34, best.z], target: [t.site.x, h(t.site.x, t.site.z) + 6, t.site.z] };
  }
  if (what === 'square' || what === 'street') {
    const t = town(id ?? 'harbour') ?? world.towns[0]; if (!t) return null; const main = t.streets[0].line; let best = null;
    for (const st of t.streets.filter(q => q.main)) for (const p of st.line) { const d = Math.hypot(p.x - t.site.x, p.z - t.site.z); if (d > 22 && d < 46 && (!best || Math.abs(d - 32) < best.d)) best = { d: Math.abs(d - 32), p }; }
    const p = best?.p ?? main[0]; return look(p.x, p.z, 1.9, t.site.x, t.site.z, 4.2);
  }
  if (what === 'forest') return hunt((x, z) => biome('pine')(x, z) * shadeBand(x, z, .2, .55) * (s('slope', x, z) < 16 ? 1 : .2) * (s('road', x, z) < 14 ? 1.3 : 1), 1.7, 60, 1);
  if (what === 'meadow') return hunt((x, z) => biome('lowland')(x, z) * shadeBand(x, z, .02, .2) * (s('slope', x, z) < 12 ? 1 : .2), 1.7, 90, 2);
  if (what === 'scrub') return hunt((x, z) => biome('scrub')(x, z) * (s('slope', x, z) < 14 ? 1 : .2) * (s('built', x, z) > 100 ? 1 : .3), 1.8, 90, 3);
  if (what === 'biome') return hunt((x, z) => biome(id)(x, z) * (s('slope', x, z) < 14 ? 1 : .2) * (s('built', x, z) > 80 ? 1 : .3), 1.8, 80, 4);
  if (what === 'shore') return hunt((x, z) => biome('shore')(x, z) * (s('slope', x, z) < 14 ? 1 : .3), 2, 80, 5);
  if (what === 'river') { const line = world.rivers[0]; if (!line) return null; let best = null; for (let i = Math.floor(line.length * .35); i < line.length * .85; i += 2) { const p = line[i], q = line[Math.max(0, i - 14)], up = (h(line[0].x, line[0].z) - p.y) / 90 + s('shade', p.x, p.z) * .3 - (s('built', p.x, p.z) < 30 ? 1 : 0); if (!best || up > best.up) best = { up, p, q }; } return { eye: [best.p.x, best.p.y + 1.7, best.p.z], target: [best.q.x, best.q.y + 2.4, best.q.z] }; }
  if (what === 'cave') { const c = world.sections[0]; if (!c) return null; const { x, y, z, angle, face } = c.entrance, ex = x - Math.sin(angle) * (21 - face) + Math.cos(angle) * 5, ez = z - Math.cos(angle) * (21 - face) - Math.sin(angle) * 5; return { eye: [ex, Math.max(h(ex, ez) + 1.8, y + 1.6), ez], target: [x + Math.sin(angle) * (face + 4), y + 3.2, z + Math.cos(angle) * (face + 4)] }; }
  if (what === 'inside') { const c = world.sections[0]; if (!c) return null; const a = c.path[Math.floor(c.path.length * .6)], b = c.path[0]; return { eye: [a.x, a.y, a.z], target: [b.x, b.y, b.z] }; }
  const place = world.places[what];
  if (place) {
    const top = h(place.x, place.z), aim = top + 5; let best = null;
    for (const r of [24, 34, 46, 60]) for (let a = 0; a < 6.28; a += .2) {
      const x = place.x + Math.sin(a) * r, z = place.z + Math.cos(a) * r, eye = h(x, z) + 3; let hidden = 0;
      for (let t = .06; t < .85; t += .06) hidden = Math.max(hidden, h(x + (place.x - x) * t, z + (place.z - z) * t) + 1.5 - (eye + (aim - eye) * t));
      const score = -hidden * 8 - Math.abs(eye - top) * .5 - Math.abs(r - 34) * .1 - Math.max(0, h(place.x - Math.sin(a) * 500, place.z - Math.cos(a) * 500) - eye) / 30 - (free(x, z, 3) ? 0 : 6); if (!best || score > best.score) best = { score, x, z };
    }
    return look(best.x, best.z, 3, place.x, place.z, 5);
  }
  return null;
}
