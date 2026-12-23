// Camera positions found from the pack itself, so they hold for any world. Results are in pack metres.
import { random } from '../../src/noise.mjs';

export function findView(pack, spec) {
  const { world, half, at, masks, ground, sample } = pack, h = (x, z) => at(x, z), up = spec.up ?? 1.7, fov = spec.fov ?? 70;
  const look = (x, z, lift, tx, tz, tLift) => ({ eye: [x, Math.max(h(x, z), 0) + lift, z], target: [tx, Math.max(h(tx, tz), 0) + tLift, tz], fov });
  const slope = (x, z) => Math.atan(Math.hypot(h(x + 2, z) - h(x - 2, z), h(x, z + 2) - h(x, z - 2)) / 4) * 57.3;
  const weight = (names) => (x, z) => names.reduce((sum, name) => sum + (masks[name] ?? ground[name] ? sample(masks[name] ?? ground[name], x, z) / 255 : 0), 0);
  const clear = (x, z, r) => !world.placed.some(([, px, , pz, size]) => Math.abs(px - x) < 14 && Math.hypot(px - x, pz - z) < r + size) && !world.towns.some(t => t.plots.some(b => Math.hypot(b.x - x, b.z - z) < 14));
  const wet = (x, z) => h(x, z) < .6 || (masks.riverbank && sample(masks.riverbank, x, z) > 40);
  // Good pictures have something near, something far and an open middle. Score many spots and directions for that.
  const hunt = (test, distance, salt) => {
    const rand = random(world.seed ?? 1, 900 + salt); let best = null;
    for (let i = 0; i < 6000; i++) {
      const x = rand.range(-.9, .9) * half, z = rand.range(-.9, .9) * half; if (wet(x, z)) continue; const q = test(x, z); if (!(q > .3)) continue;
      for (let a = 0; a < 6.28; a += .5236) {
        const dx = Math.sin(a), dz = Math.cos(a), y = h(x, z) + up; let blocked = 0, sky = 0;
        for (const d of [4, 8, 16, 30]) if (h(x + dx * d, z + dz * d) > y - .3 + d * .02) blocked++;
        for (const d of [120, 260, 450, 700]) sky = Math.max(sky, (h(x + dx * d, z + dz * d) - y) / d);
        const score = q * (.2 + .4 * test(x + dx * 20, z + dz * 20) + .4 * test(x + dx * 50, z + dz * 50)) * (1 + Math.min(sky, .3) * 4) - blocked * .5; if ((!best || score > best.score) && clear(x, z, 2)) best = { score, x, z, dx, dz };
      }
    }
    if (!best) return null; const { x, z, dx, dz } = best, y = h(x, z) + up; return { eye: [x, y, z], target: [x + dx * distance, y * .6 + (h(x + dx * distance, z + dz * distance) + up) * .4, z + dz * distance], fov };
  };
  let peak = [0, 0, -Infinity]; for (let z = -half + 8; z < half; z += 8) for (let x = -half + 8; x < half; x += 8) if (h(x, z) > peak[2]) peak = [x, z, h(x, z)];
  switch (spec.kind) {
    case 'fixed': return { eye: spec.eye, target: spec.target, fov };
    case 'aerial': return { eye: [half * .62, 480, half * 1.2], target: [-40, 0, -60], fov: spec.fov ?? 50 };
    case 'mountain': { // the peak from a hill far enough away to show its whole flank
      let best = null; for (const r of [260, 340, 430]) for (let a = 0; a < 6.28; a += .1) { const x = peak[0] + Math.sin(a) * r, z = peak[1] + Math.cos(a) * r, y = h(x, z); if (y < 6 || slope(x, z) > 24 || !clear(x, z, 3)) continue; let hidden = 0; for (let t = .05; t < .8; t += .05) hidden = Math.max(hidden, h(x + (peak[0] - x) * t, z + (peak[1] - z) * t) - (y + 6 + (peak[2] * .6 - y) * t)); const score = -hidden * .1 + y / 60 - r / 900; if (!best || score > best.score) best = { score, x, z }; }
      return best && look(best.x, best.z, spec.up ?? 9, peak[0], peak[1], -(peak[2] - h(best.x, best.z)) * .45);
    }
    case 'coast': { // along a beach, with land on one side and sea on the other
      const rand = random(world.seed ?? 1, 77); let best = null;
      for (let i = 0; i < 9000; i++) { const x = rand.range(-.95, .95) * half, z = rand.range(-.95, .95) * half, y = h(x, z); if (y < .8 || y > 3 || slope(x, z) > 14) continue; for (let a = 0; a < 6.28; a += .4) { const dx = Math.sin(a), dz = Math.cos(a); let shore = 0, rise = 0; for (const d of [3, 6, 12, 24]) if (h(x + dx * d, z + dz * d) > y + 1.4 || h(x - dz * d, z + dx * d) > y + 2 + d * .3 || h(x + dz * d, z - dx * d) > y + 2 + d * .3) shore -= 3; for (const d of [15, 35, 60, 100, 160]) { const on = h(x + dx * d, z + dz * d); if (on > 0 && on < 6) shore++; else if (on > 12) shore -= 2; if (h(x + dx * d - dz * 40, z + dz * d + dx * 40) < -1 !== h(x + dx * d + dz * 40, z + dz * d - dx * 40) < -1) shore++; } for (const d of [200, 400, 600, 900]) rise = Math.max(rise, h(x + dx * d, z + dz * d) / d); const score = shore / 5 + Math.min(rise, .3) * 2.5; if ((!best || score > best.score) && clear(x, z, 2)) best = { score, x, z, dx, dz }; } }
      if (!best) return null; const y = h(best.x, best.z) + (spec.up ?? 2.2); return { eye: [best.x, y, best.z], target: [best.x + best.dx * 90, y + 6, best.z + best.dz * 90], fov };
    }
    case 'river': { // standing in the shallows, looking upstream
      const line = world.rivers[spec.index ?? 0]; if (!line) return null; let best = null;
      for (let i = Math.floor(line.length * .25); i < line.length * .85; i += 2) { const p = line[i], q = line[Math.max(0, i - 9)], rise = (h(line[0].x, line[0].z) - p.y) / 90, score = rise + (p.w > 3 ? .4 : 0) - (world.towns.some(t => t.plots.some(b => Math.hypot(b.x - p.x, b.z - p.z) < 30)) ? 1 : 0); if (!best || score > best.score) best = { score, p, q }; }
      const { p, q } = best; return { eye: [p.x, Math.max(p.y - .5, -.35) + (spec.up ?? 1.5), p.z], target: [q.x, q.y + .6, q.z], fov };
    }
    case 'eye': return hunt((x, z) => { const s = slope(x, z); return Math.min(1, weight(spec.of)(x, z)) * (s < (spec.maxSlope ?? 14) && s >= (spec.minSlope ?? 0) ? 1 : .2) * (world.towns.some(t => t.plots.some(b => Math.hypot(b.x - x, b.z - z) < 90)) ? .3 : 1); }, spec.distance ?? 60, spec.salt ?? 1);
    case 'place': { // a named place from outside, with the high ground behind it
      const p = world.places.find(q => q.id === spec.id); if (!p) return null; const r = spec.radius ?? (p.group === 'town' ? 170 : 42), rise = spec.up ?? (p.group === 'town' ? 26 : 4); let best = null;
      for (let a = 0; a < 6.28; a += .1) { const x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r, eye = Math.max(h(x, z), 0) + rise; let hidden = 0; for (let t = .06; t < .85; t += .06) hidden = Math.max(hidden, h(x + (p.x - x) * t, z + (p.z - z) * t) + 1.5 - (eye + (p.y + 3 - eye) * t)); const score = h(p.x - Math.sin(a) * 600, p.z - Math.cos(a) * 600) / 60 - hidden - Math.abs(eye - rise - p.y) / 25; if (!best || score > best.score) best = { score, x, z }; }
      return look(best.x, best.z, rise, p.x, p.z, 4);
    }
    case 'near': { // close to the ground where two layers meet, to judge blends and displacement
      const rand = random(world.seed ?? 1, 31 + (spec.salt ?? 0)); let best = null; const [a, b] = spec.of.map(name => weight([name].flat()));
      for (let i = 0; i < 20000; i++) { const x = rand.range(-.85, .85) * half, z = rand.range(-.85, .85) * half; if (wet(x, z)) continue; const q = Math.min(a(x, z), b(x, z)) - slope(x, z) / 200; if ((!best || q > best.q) && clear(x, z, 3)) best = { q, x, z }; }
      return best && look(best.x, best.z, spec.up ?? 1.2, best.x + 5, best.z + 3, 0);
    }
  }
  throw new Error(`unknown view kind ${spec.kind}`);
}

/** Unreal camera: X = pack x, Y = pack z, Z = pack y. */
export function camera({ eye, target, fov }) {
  const d = [target[0] - eye[0], target[2] - eye[2], target[1] - eye[1]]; return { loc: [eye[0] * 100, eye[2] * 100, eye[1] * 100], rot: [Math.atan2(d[2], Math.hypot(d[0], d[1])) * 57.29578, Math.atan2(d[1], d[0]) * 57.29578, 0], fov };
}
