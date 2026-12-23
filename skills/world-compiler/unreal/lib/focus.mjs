// Finds the area to dress first: a cliff, a river and ground for a forest, close together. Works on any pack.
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

export function findFocus(pack, spec) {
  const { at, sample, half, masks, ground, world } = pack, step = 8, n = Math.floor(half * 2 / step), want = spec.want, size = spec.size;
  const weight = (names, x, z) => names.reduce((s, name) => { const g = masks[name] ?? ground[name]; return s + (g ? sample(g, x, z) / 255 : 0); }, 0);
  const cliff = new Float64Array((n + 1) ** 2), green = cliff.slice(), river = cliff.slice(), avoid = cliff.slice(), sum = (a) => { for (let j = 1; j <= n; j++) for (let i = 1; i <= n; i++) a[j * (n + 1) + i] += a[(j - 1) * (n + 1) + i] + a[j * (n + 1) + i - 1] - a[(j - 1) * (n + 1) + i - 1]; };
  const cells = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i + .5) * step - half, z = (j + .5) * step - half, y = at(x, z), slope = Math.atan(Math.hypot(at(x + 4, z) - at(x - 4, z), at(x, z + 4) - at(x, z - 4)) / 8) * 57.3, k = (j + 1) * (n + 1) + i + 1; cells.push(y);
    if (slope > want.cliffSlope && y > 2) cliff[k] = step * step; if (slope < want.greenSlope && y > 1.5) green[k] = clamp(weight(spec.forest, x, z)); avoid[k] = clamp(weight(spec.avoid, x, z));
  }
  for (const line of world.rivers) for (let s = 0; s + 1 < line.length; s++) { const p = line[s], i = Math.floor((p.x + half) / step), j = Math.floor((p.z + half) / step); if (i >= 0 && j >= 0 && i < n && j < n) river[(j + 1) * (n + 1) + i + 1] += Math.hypot(line[s + 1].x - p.x, line[s + 1].z - p.z) * clamp(p.w / 3); }
  [cliff, green, river, avoid].forEach(sum); const w = Math.round(size / step), take = (a, i, j) => a[(j + w) * (n + 1) + i + w] - a[j * (n + 1) + i + w] - a[(j + w) * (n + 1) + i] + a[j * (n + 1) + i]; let best = null;
  for (let j = 2; j + w < n - 2; j += 2) for (let i = 2; i + w < n - 2; i += 2) {
    let low = Infinity, high = -Infinity; for (let b = 0; b < w; b += 3) for (let a = 0; a < w; a += 3) { const y = cells[(j + b) * n + i + a]; if (y < low) low = y; if (y > high) high = y; }
    const parts = { cliffM2: take(cliff, i, j), riverM: take(river, i, j), greenShare: take(green, i, j) / (w * w), relief: high - low }, built = take(avoid, i, j) / (w * w);
    const score = Object.entries(parts).reduce((s, [k, v]) => s * Math.sqrt(clamp(v / want[k], .02)), 1) * (1 + .15 * clamp(parts.cliffM2 / want.cliffM2 / 3)) * (1 - clamp(built * 8, 0, .8)); if (!best || score > best.score) best = { score, x: (i + w / 2) * step - half, z: (j + w / 2) * step - half, ...parts };
  }
  return best && { ...best, size };
}

const DEG = 57.29578;

/** What all the choices below need to know about the ground: slope, water, the faces of the cliffs and what a line of sight meets. */
function land(pack, focus, spec) {
  const { at, sample, masks, half } = pack, r = focus.size / 2, inside = (x, z) => Math.abs(x) < half - 6 && Math.abs(z) < half - 6;
  const slope = (x, z, d = 4) => Math.atan(Math.hypot(at(x + d, z) - at(x - d, z), at(x, z + d) - at(x, z - d)) / d / 2) * DEG, water = (x, z) => masks.water ? sample(masks.water, x, z) / 255 : 0;
  // How far the ground stays below the line from one point to another: negative where it is hidden.
  const clear = (a, b, near = .03, far = .94) => { let room = Infinity; const d = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.min(80, Math.ceil(d / 4)); for (let i = 1; i < n; i++) { const t = i / n; if (t < near || t > far) continue; room = Math.min(room, a[1] + (b[1] - a[1]) * t - at(a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t)); } return room; };
  const faces = []; for (let z = focus.z - r + 10; z < focus.z + r - 10; z += 7) for (let x = focus.x - r + 10; x < focus.x + r - 10; x += 7) if (slope(x, z) > spec.want.cliffSlope) { const gx = at(x - 4, z) - at(x + 4, z), gz = at(x, z - 4) - at(x, z + 4), l = Math.hypot(gx, gz); faces.push([x, at(x, z), z, gx / l, gz / l]); }
  const stream = []; for (let z = focus.z - r * 1.3; z < focus.z + r * 1.3; z += 6) for (let x = focus.x - r * 1.3; x < focus.x + r * 1.3; x += 6) if (inside(x, z) && water(x, z) > .5) stream.push([x, Math.max(0, at(x, z)) + .3, z]);
  return { slope, water, clear, faces, stream, r, inside };
}

/** Feet of the rock towers: gentle ground below steep rock, clear of water and roads, spread over the area. */
export function towerSpots(pack, focus, spec) {
  const { at } = pack, { slope, water, r } = land(pack, focus, spec), weight = (x, z) => spec.avoid.reduce((s, n) => s + (pack.ground[n] ? pack.sample(pack.ground[n], x, z) / 255 : 0), 0), all = [];
  for (let z = focus.z - r + 16; z < focus.z + r - 16; z += 5) for (let x = focus.x - r + 16; x < focus.x + r - 16; x += 5) {
    if (at(x, z) < 1.5 || slope(x, z, 3) > spec.towers.slope) continue; let steep = 0, wet = 0; for (let a = 0; a < 12; a++) { const d = a % 2 ? 30 : 16, c = Math.cos(a / 12 * 6.2832), e = Math.sin(a / 12 * 6.2832); steep += slope(x + c * d, z + e * d) > spec.want.cliffSlope - 4; wet = Math.max(wet, water(x + c * 8, z + e * 8), weight(x + c * 8, z + e * 8)); }
    if (steep && wet < .3) all.push({ x, z, score: Math.min(steep, 5) / 5 + .35 * Math.sin(x * .071 + pack.world.seed % 17) * Math.sin(z * .083 + 2) }); }
  const out = []; for (const s of all.sort((a, b) => b.score - a.score)) if (out.length < spec.towers.groups && out.every(o => Math.hypot(o.x - s.x, o.z - s.z) > spec.towers.apart)) out.push(s); return out.map(s => [Math.round(s.x * 10) / 10, Math.round(s.z * 10) / 10]);
}

/** Three cameras, each the best of thousands of places. eye: on a river bank or in a clearing, with an open line to towers and cliff. cliff: closer, from the
 *  foot of the rock. raised: from outside the area, low enough that the horizon and the river are in the picture. */
export function focusViews(pack, focus, spec, spots) {
  const { at } = pack, { slope, water, clear, faces, stream, r, inside } = land(pack, focus, spec); if (!faces.length) return {};
  const seenFaces = (eye, dx, dz, cos, near, far) => { let seen = 0, top = 0, px = 0, pz = 0; for (const [fx, fy, fz, nx, nz] of faces) { const a = fx - eye[0], b = fz - eye[2], d = Math.hypot(a, b); if (d < near || d > far || (a * dx + b * dz) / d < cos) continue; const facing = -(a * nx + b * nz) / d; if (facing < .15 || clear(eye, [fx, fy + 3, fz]) < 0) continue; seen += facing; top = Math.max(top, (fy - eye[1]) / d); px += fx * facing; pz += fz * facing; } return { seen, top, x: px / (seen || 1), z: pz / (seen || 1) }; };
  const seenTowers = (eye, dx, dz, cos, near, far) => spots.filter(([x, z]) => { const a = x - eye[0], b = z - eye[2], d = Math.hypot(a, b); return d > near && d < far && (a * dx + b * dz) / d > cos && clear(eye, [x, at(x, z) + 14, z]) > 0; });
  const stand = (o, taken) => { const spotsHere = [];
    for (let z = focus.z - r * .92; z < focus.z + r * .92; z += 5) for (let x = focus.x - r * .92; x < focus.x + r * .92; x += 5) {
      const y = at(x, z); if (y < .8 || slope(x, z, 3) > o.slope || water(x, z) > .1 || spots.some(([a, b]) => Math.hypot(a - x, b - z) < 20) || taken.some(t => Math.hypot(t[0] - x, t[2] - z) < 45)) continue;
      let bank = 0; for (let a = 0; a < 8; a++) for (const d of [5, 9, 13]) if (water(x + Math.cos(a * .785) * d, z + Math.sin(a * .785) * d) > .5) bank = Math.max(bank, 1.2 - d / 13); spotsHere.push([x, y + 1.75, z, bank]); }
    let best = null; for (const eye of spotsHere) for (let a = 0; a < 6.28; a += .2618) {
      const dx = Math.sin(a), dz = Math.cos(a); let wet = 0, block = 0, tilt = Math.abs(at(eye[0] + dz * 9, eye[2] - dx * 9) - at(eye[0] - dz * 9, eye[2] + dx * 9)) / 18;
      for (const t of [4, 8, 14, 22, 32, 45]) { const x = eye[0] + dx * t, z = eye[2] + dz * t; block = Math.max(block, (at(x, z) - eye[1] + .5) / t); wet += (water(x, z) + water(x + dz * t * .3, z - dx * t * .3) + water(x - dz * t * .3, z + dx * t * .3)) / 3; } if (block > .12) continue;
      const quick = eye[3] * o.water + Math.min(wet, 2) * .35 * o.water - tilt * 1.6; if (best && quick + 2.6 < best.score) continue;
      const f = seenFaces(eye, dx, dz, .86, o.near, o.far); if (f.seen < 2) continue; const t = seenTowers(eye, dx, dz, .84, o.near, o.far), score = quick + Math.min(f.seen, o.full) / o.full + Math.min(t.length, 3) * .3 - Math.abs(f.top - o.top) * 1.2 - block; if (!best || score > best.score) best = { score, eye, dx, dz, top: f.top, towers: t.length, bank: eye[3], seen: f.seen }; }
    return best; };
  const out = {}, put = (name, b, fov, share) => { if (b) out[name] = { eye: b.eye.slice(0, 3), target: [b.eye[0] + b.dx * 60, b.eye[1] + 60 * clamp(b.top * share, .02, .3), b.eye[2] + b.dz * 60], fov, why: { score: +b.score.toFixed(2), towers: b.towers, cliff: Math.round(b.seen), bank: +(b.bank ?? 0).toFixed(1) } }; };
  const eye = stand({ slope: 13, water: 1, near: 45, far: 190, full: 40, top: .42 }, []), cliff = stand({ slope: 22, water: .35, near: 22, far: 95, full: 22, top: .7 }, eye ? [eye.eye] : []); put('focus_eye', eye, 72, .42); put('focus_cliff', cliff, 70, .4);
  let best = null; const middle = spots.length ? spots : [[focus.x, focus.z]], cx = (middle.reduce((s, p) => s + p[0], 0) / middle.length + focus.x) / 2, cz = (middle.reduce((s, p) => s + p[1], 0) / middle.length + focus.z) / 2, cy = middle.reduce((s, p) => s + at(...p), 0) / middle.length + 12;
  for (let a = 0; a < 6.28; a += .1309) for (const back of [1.25, 1.55, 1.9, 2.3, 2.8]) for (const lift of [.13, .19, .26, .32]) {
    const dx = Math.sin(a), dz = Math.cos(a), d = r * back, x = cx - dx * d, z = cz - dz * d; if (!inside(x, z)) continue; const e = [x, Math.max(at(x, z), 0) + 14, z]; e[1] = Math.max(e[1], cy + lift * d); const down = (e[1] - cy) / d; if (down > .34) continue;
    const t = seenTowers(e, dx, dz, .9, 40, 700), f = seenFaces(e, dx, dz, .9, 40, 700); let river = 0; for (const p of stream) { const u = p[0] - x, v = p[2] - z, l = Math.hypot(u, v); if ((u * dx + v * dz) / l > .91 && l < 450 && (e[1] - p[1]) / l < down + .26 && clear(e, p) > -.5) river++; }
    // The skyline belongs inside the frame.
    const lookDown = clamp(down * .62, .07, .16), edge = Math.tan(17.3 / DEG) - lookDown; let crest = -1; for (const s of [-.36, -.24, -.12, 0, .12, .24, .36]) for (let l = 40; l < 1300; l *= 1.09) { const u = x + (dx * Math.cos(s) + dz * Math.sin(s)) * l, v = z + (dz * Math.cos(s) - dx * Math.sin(s)) * l; if (inside(u, v)) crest = Math.max(crest, (at(u, v) + (l < 520 ? 24 : 0) - e[1]) / l); }
    if (crest > edge * .86) continue; let far = -Math.max(0, crest - edge * .72) * 6; for (const s of [-.3, 0, .3]) { let h = 0; for (const l of [600, 850, 1100, 1400]) { const u = x + (dx * Math.cos(s) + dz * Math.sin(s)) * l, v = z + (dz * Math.cos(s) - dx * Math.sin(s)) * l; if (inside(u, v)) h = Math.max(h, (Math.max(at(u, v), 0) - e[1]) / l); } far += h > .14 ? -.2 : h > .01 ? .3 : .15; }
    const score = Math.min(t.length, 7) * .28 + Math.min(f.seen, 90) / 60 + Math.min(river / stream.length, .5) * 3.4 + far - down * 1.5; if (!best || score > best.score) best = { score, eye: e, dx, dz, towers: t.length, seen: f.seen, river, down }; }
  if (best) out.focus_raised = { eye: best.eye, target: [best.eye[0] + best.dx * 100, best.eye[1] - 100 * clamp(best.down * .62, .07, .16), best.eye[2] + best.dz * 100], fov: 58, why: { score: +best.score.toFixed(2), towers: best.towers, cliff: Math.round(best.seen), river: best.river, down: +best.down.toFixed(2) } };
  return out;
}

/** The sun that lights these views best: most of what they show in light, some of it in shade, from the side rather than from behind the camera or into it. */
export function focusSun(pack, views, spec) {
  const { at, half } = pack, seen = Object.values(views).map(v => { const f = [v.target[0] - v.eye[0], v.target[1] - v.eye[1], v.target[2] - v.eye[2]], l = Math.hypot(...f), F = f.map(q => q / l), w = Math.hypot(F[0], F[2]), R = [-F[2] / w, 0, F[0] / w], U = [-F[1] * R[2], F[0] * R[2] - F[2] * R[0], F[1] * R[0]].map(q => q * (Math.sign(F[0] * R[2] - F[2] * R[0]) || 1)), t = Math.tan(v.fov / DEG / 2), out = [];
    for (let j = 0; j < 14; j++) for (let i = 0; i < 24; i++) { const a = ((i + .5) / 12 - 1) * t, b = (1 - (j + .5) / 7) * t * .5625, D = F.map((q, k) => q + R[k] * a + U[k] * b); for (let d = 3; d < 700; d *= 1.05) { const x = v.eye[0] + D[0] * d, y = v.eye[1] + D[1] * d, z = v.eye[2] + D[2] * d; if (Math.abs(x) > half - 6 || Math.abs(z) > half - 6) break; if (y < at(x, z)) { const n = [at(x - 3, z) - at(x + 3, z), 6, at(x, z - 3) - at(x, z + 3)], m = Math.hypot(...n); out.push([x, at(x, z) + .6, z, ...n.map(q => q / m)]); break; } } }
    return { points: out, a: Math.atan2(F[2], F[0]) }; });
  let best = null; for (const pitch of spec.sun.pitch) for (let a = 0; a < 6.28; a += .1309) { // a: where the sun stands
    const c = Math.cos(pitch / DEG), S = [Math.cos(a) * c, Math.sin(pitch / DEG), Math.sin(a) * c]; let score = 0, low = 1; const share = [];
    for (const { points, a: view } of seen) { let lit = 0; for (const [x, y, z, nx, ny, nz] of points) { if (nx * S[0] + ny * S[1] + nz * S[2] < .08) continue; let free = true; for (let d = 4; d < 420 && free; d *= 1.35) if (at(x + S[0] * d, z + S[2] * d) > y + S[1] * d) free = false; lit += free; }
      const part = lit / Math.max(1, points.length), off = Math.abs(Math.atan2(Math.sin(a - view), Math.cos(a - view))) * DEG; share.push(+part.toFixed(2)); low = Math.min(low, part); score += 1 - Math.abs(part - .72) * 1.8 + (off < 62 ? -1.2 * (1 - off / 62) - .3 : off < 135 ? .25 : 0); }
    score += low * 1.5; if (!best || score > best.score) best = { score, pitch: -pitch, yaw: Math.round(Math.atan2(-Math.sin(a), -Math.cos(a)) * DEG), lit: share }; }
  return best;
}
