// Turns an exported world pack into what the Unreal build reads: a landscape at a valid size, masks that fill the
// gaps a pack leaves, water meshes, and one pack.json in Unreal space (X = pack x, Y = pack z, Z = pack y, cm).
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { standing } from '../../src/town.mjs';
import { findFocus, focusSun, focusViews, towerSpots } from './focus.mjs';
import { waterMeshes, writeMesh } from './water.mjs';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const cm = (v) => +(v * 100).toFixed(2), degrees = (a) => +(-a * 180 / Math.PI).toFixed(3);

export async function readPack(dir) {
  const world = JSON.parse(await readFile(path.join(dir, 'world.json'), 'utf8')), n = world.samples, raw = await readFile(path.join(dir, 'height.r16'));
  if (raw.length !== n * n * 2) throw new Error(`height.r16 has ${raw.length} bytes, but world.json says ${n} x ${n} samples`);
  const stored = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), { min, max } = world.height, height = Float32Array.from(stored, v => min + v / 65535 * (max - min));
  const grids = { ground: {}, masks: {} };
  for (const name of world.ground) grids.ground[name] = await readFile(path.join(dir, 'ground', `${name}.r8`));
  if (existsSync(path.join(dir, 'masks'))) for (const file of (await readdir(path.join(dir, 'masks'))).sort()) if (file.endsWith('.r8')) { const data = await readFile(path.join(dir, 'masks', file)); if (data.length === n * n) grids.masks[file.slice(0, -3)] = data; else console.warn(`skipped masks/${file}: ${data.length} bytes is not ${n} x ${n}`); }
  const cell = world.size / (n - 1), half = world.size / 2;
  const sample = (grid, x, z) => { const u = clamp((x + half) / cell, 0, n - 1.001), v = clamp((z + half) / cell, 0, n - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * n + i; return (grid[k] * (1 - a) + grid[k + 1] * a) * (1 - b) + (grid[k + n] * (1 - a) + grid[k + n + 1] * a) * b; };
  return { dir, world, n, cell, half, stored, height, ...grids, sample, at: (x, z) => sample(height, x, z) };
}

function blur(source, n, r) { // three box passes, close to a Gaussian
  let a = Float32Array.from(source), b = new Float32Array(n * n);
  for (let pass = 0; pass < 3; pass++) for (const [step, line] of [[1, n], [n, 1]]) {
    for (let l = 0; l < n; l++) { const at = (i) => l * line + clamp(i, 0, n - 1) * step; let sum = 0; for (let i = -r; i <= r; i++) sum += a[at(i)]; for (let i = 0; i < n; i++) { b[at(i)] = sum / (2 * r + 1); sum += a[at(i + r + 1)] - a[at(i - r)]; } }
    [a, b] = [b, a];
  }
  return a;
}

/** Masks every material and stage may count on. A mask that the pack brings always wins. */
export function deriveMasks(pack) {
  const { n, cell, half, height, world, masks } = pack, out = {}, make = (f) => Uint8Array.from({ length: n * n }, (_, k) => Math.round(clamp(f(k)) * 255));
  const near = Math.max(1, Math.round(5 / cell)), wide = Math.max(2, Math.round(26 / cell)), a = blur(height, n, near), b = blur(height, n, wide);
  out.cavity = make(k => .5 + (a[k] - height[k]) / 3 * .5 + (b[k] - height[k]) / 24 * .5); // above .5 is a hollow, below is a crest
  // Water: how damp the ground is beside a river, and how near the nearest river is.
  const damp = new Float32Array(n * n), river = new Float32Array(n * n), reach = 40;
  for (const line of world.rivers) for (let s = 0; s + 1 < line.length; s++) {
    const p = line[s], q = line[s + 1], ex = q.x - p.x, ez = q.z - p.z, len = ex * ex + ez * ez || 1e-9, i0 = Math.max(0, Math.floor((Math.min(p.x, q.x) - reach + half) / cell)), i1 = Math.min(n - 1, Math.ceil((Math.max(p.x, q.x) + reach + half) / cell)), j0 = Math.max(0, Math.floor((Math.min(p.z, q.z) - reach + half) / cell)), j1 = Math.min(n - 1, Math.ceil((Math.max(p.z, q.z) + reach + half) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = i * cell - half - p.x, pz = j * cell - half - p.z, t = clamp((px * ex + pz * ez) / len), w = p.w + (q.w - p.w) * t, d = Math.hypot(px - ex * t, pz - ez * t) - w; if (d > reach) continue;
      const k = j * n + i, level = Math.max(p.y + (q.y - p.y) * t - .5, -.35); river[k] = Math.max(river[k], 1 - Math.max(0, d) / reach); damp[k] = Math.max(damp[k], (1 - smooth(.15, 1.1, height[k] - level)) * (1 - smooth(3, 9, d)));
    }
  }
  out.riverbank = make(k => damp[k]); out.river = make(k => river[k]);
  if (!masks.flow) { // where rain collects, by walking the cells from high to low
    const order = Uint32Array.from({ length: n * n }, (_, k) => k).sort((p, q) => height[q] - height[p]), flow = new Float32Array(n * n).fill(1);
    for (const k of order) { const i = k % n, j = k / n | 0; if (!i || !j || i === n - 1 || j === n - 1 || height[k] < 0) continue; let best = 0, to = -1; for (const [o, d] of [[1, 1], [-1, 1], [n, 1], [-n, 1], [n + 1, 1.414], [n - 1, 1.414], [1 - n, 1.414], [-n - 1, 1.414]]) { const s = (height[k] - height[k + o]) / d; if (s > best) { best = s; to = k + o; } } if (to >= 0) flow[to] += flow[k]; }
    const soft = blur(Float32Array.from(flow, v => Math.log2(v * cell * cell / 16 + 1) / 11), n, 1); out.flow = make(k => soft[k]);
  }
  if (!masks.wetness) out.wetness = make(k => damp[k] + ((out.flow ?? masks.flow)[k] / 255) ** 2 * .5);
  return { ...out, ...masks };
}

const cubic = (a, b, c, d, t) => b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
/** Resamples to factor times finer and pads with the edge value. Every pack sample stays exactly on a vertex. */
function layout(source, n, factor, side, pad, smoothCurve, Type, limit) {
  const m = (n - 1) * factor + 1, get = (i, j) => source[clamp(j, 0, n - 1) * n + clamp(i, 0, n - 1)], wide = new Float32Array(m * n), full = new Type(side * side);
  for (let j = 0; j < n; j++) for (let i = 0; i < m; i++) { const u = Math.floor(i / factor), t = i / factor - u; wide[j * m + i] = !t ? get(u, j) : smoothCurve ? cubic(get(u - 1, j), get(u, j), get(u + 1, j), get(u + 2, j), t) : get(u, j) * (1 - t) + get(u + 1, j) * t; }
  const row = (i, j) => wide[clamp(j, 0, n - 1) * m + i];
  for (let y = 0; y < side; y++) { const jj = clamp(y - pad, 0, m - 1), v = Math.floor(jj / factor), t = jj / factor - v; for (let x = 0; x < side; x++) { const i = clamp(x - pad, 0, m - 1); full[y * side + x] = clamp(Math.round(!t ? row(i, v) : smoothCurve ? cubic(row(i, v - 1), row(i, v), row(i, v + 1), row(i, v + 2), t) : row(i, v) * (1 - t) + row(i, v + 1) * t), 0, limit); } }
  return full;
}

export async function prepare(packDir, outDir, config) {
  // The project keeps its own copy, so that later shots still match this build when the pack is exported again.
  const copy = path.join(outDir, 'source'); await rm(copy, { recursive: true, force: true }); await cp(packDir, copy, { recursive: true });
  const pack = await readPack(copy), { world, n, cell, half } = pack, { min, max } = world.height; pack.masks = deriveMasks(pack);
  // Things stand on the ground. When they do not, the pack was read while an export was rewriting it.
  const off = world.placed.filter(([, x, y, z]) => Math.abs(y - pack.at(x, z)) > 1.5).length; if (off > world.placed.length * .02) throw new Error(`${off} of ${world.placed.length} placed things are not on the ground: world.json and height.r16 come from different exports. Export the pack again, or wait until its export has finished.`);
  const focus = findFocus(pack, config.focus);
  // Open water itself. The river mask is a wide band around it that wets the ground.
  const water = pack.masks.water = new Uint8Array(n * n); for (let k = 0; k < n * n; k++) if (pack.height[k] < .05) water[k] = 255;
  for (const line of world.rivers) for (let s = 0; s + 1 < line.length; s++) { const a = line[s], b = line[s + 1], steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / cell)); for (let t = 0; t < steps; t++) { const f = t / steps, x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f, r = a.w + (b.w - a.w) * f + .6;
    for (let j = Math.floor((z - r + half) / cell); j <= (z + r + half) / cell; j++) for (let i = Math.floor((x - r + half) / cell); i <= (x + r + half) / cell; i++) if (i >= 0 && j >= 0 && i < n && j < n && Math.hypot(i * cell - half - x, j * cell - half - z) <= r) water[j * n + i] = 255; } }
  // Where to dress: the focus area with a ragged edge that thins out, or everything.
  const dress = pack.masks.dress = new Uint8Array(n * n).fill(config.focus.area === 'world' || !focus ? 255 : 0); if (focus && config.focus.area !== 'world') { const r = focus.size / 2; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = i * cell - half - focus.x, z = j * cell - half - focus.z; if (Math.max(Math.abs(x), Math.abs(z)) > r) continue;
    const a = Math.atan2(z, x), ragged = 7 * Math.sin(a * 3 + world.seed % 7) + 6 * Math.sin(a * 7 + 1.3) + 5 * Math.sin(a * 13 + 4), d = (Math.abs(x) ** 4 + Math.abs(z) ** 4) ** .25; dress[j * n + i] = Math.round(255 * clamp((r - 14 + ragged - d) / 22 + .5)); } }
  // Which tree belongs where: high and dry ground near rock against valley floor, and the strip along the water.
  const { upland, lowland, waterside } = Object.fromEntries(['upland', 'lowland', 'waterside'].map(name => [name, pack.masks[name] ??= new Uint8Array(n * n)])); if (focus) { const r = focus.size / 2, hs = []; for (let z = focus.z - r; z < focus.z + r; z += 6) for (let x = focus.x - r; x < focus.x + r; x += 6) hs.push(pack.at(x, z)); hs.sort((a, b) => a - b); const low = hs[hs.length * .15 | 0], span = Math.max(20, hs[hs.length * .85 | 0] - low);
    for (let k = 0; k < n * n; k++) if (dress[k]) { const wave = Math.sin((k % n) * .07 + Math.sin((k / n | 0) * .05) * 2) * .12, high = smooth(.12, .42, (pack.height[k] - low) / span + wave), near = smooth(.62, .8, pack.masks.river[k] / 255) * (1 - high), d = dress[k]; upland[k] = d * high; waterside[k] = d * near; lowland[k] = d * (1 - high) * (1 - near * .6); } }
  // Nothing tall may grow where a camera stands or just in front of it.
  const towers = focus ? towerSpots(pack, focus, config.focus) : [], views = focus ? focusViews(pack, focus, config.focus, towers) : {}, sun = Object.keys(views).length ? focusSun(pack, views, config.focus) : null, open = pack.masks.clearing = new Uint8Array(n * n);
  for (const [v, far, wide] of [[views.focus_eye, 60, .24], [views.focus_cliff, 34, .3], [views.focus_raised, 80, .34]].filter(([v]) => v)) { const l = Math.hypot(v.target[0] - v.eye[0], v.target[2] - v.eye[2]), dx = (v.target[0] - v.eye[0]) / l, dz = (v.target[2] - v.eye[2]) / l;
    for (let t = -4; t < far; t += 1) { const r = 6 + Math.max(0, t) * wide, x = v.eye[0] + dx * t, z = v.eye[2] + dz * t; for (let j = Math.floor((z - r + half) / cell); j <= (z + r + half) / cell; j++) for (let i = Math.floor((x - r + half) / cell); i <= (x + r + half) / cell; i++) if (i >= 0 && j >= 0 && i < n && j < n && Math.hypot(i * cell - half - x, j * cell - half - z) < r && !towers.some(([a, b]) => Math.hypot(i * cell - half - a, j * cell - half - b) < 14)) open[j * n + i] = 255; } }
  // A forest floor under what the stages plant: litter, moss and grass take the place of open soil. Road, river bed and rock stay.
  const floor = config.focus.floor, soils = floor?.from.filter(name => pack.ground[name]) ?? [], onto = Object.entries(floor?.onto ?? {}).filter(([name]) => pack.ground[name]);
  if (soils.length && onto.length) { const total = onto.reduce((s, [, share]) => s + share, 0), wave = (x, z, k) => Math.sin(x * .11 + k * 2.1 + 1.7 * Math.sin(z * .07 + k)) * Math.sin(z * .13 + k * 4.7 + 1.3 * Math.sin(x * .09 - k)) + .5 * Math.sin(x * .31 + z * .23 + k * 9);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * n + i; const part = Math.max(floor.amount * dress[k] / 255, (floor.elsewhere ?? 0) * smooth(5, 12, pack.height[k])) * (1 - water[k] / 255) * (1 - smooth(.3, .95, pack.masks.riverbank[k] / 255)); let moved = 0; for (const name of soils) { const v = pack.ground[name][k], m = Math.round(v * part); pack.ground[name][k] = v - m; moved += m; } if (!moved) continue;
      const share = onto.map(([, s], q) => s / total * Math.max(.02, 1 + 1.5 * wave(i * cell, j * cell, q + world.seed % 5))), sum = share.reduce((a, b) => a + b, 0); onto.forEach(([name], q) => { pack.ground[name][k] = Math.min(255, pack.ground[name][k] + Math.round(moved * share[q] / sum)); }); } }
  for (const d of ['ground', 'masks', 'landscape', 'meshes']) { await rm(path.join(outDir, d), { recursive: true, force: true }); await mkdir(path.join(outDir, d), { recursive: true }); }

  const { sections, quads, gridSize, cellTarget } = config.landscape, factor = Math.max(1, Math.round(cell / cellTarget)), step = cell / factor, need = (n - 1) * factor, per = sections * quads, components = Math.ceil(need / per);
  if (components > 16) throw new Error(`${components} components a side is more than one landscape region holds (16). Raise landscape.cellTarget or landscape.quads in config/world.json.`);
  const side = components * per + 1, pad = (side - 1 - need) >> 1;
  // A landscape stores (v - 32768) * scale / 128 cm, so this scale keeps the pack's own 16-bit values untouched.
  const scaleZ = (max - min) * 100 / 65535 * 128, origin = [-(half + pad * step) * 100, -(half + pad * step) * 100, min * 100 + 32768 * scaleZ / 128];
  await writeFile(path.join(outDir, 'landscape/height.r16'), Buffer.from(layout(pack.stored, n, factor, side, pad, true, Uint16Array, 65535).buffer));
  await writeFile(path.join(outDir, 'height.r16'), Buffer.from(pack.stored.buffer));
  await writeFile(path.join(outDir, 'height.f32'), Buffer.from(pack.height.buffer));
  for (const name of world.ground) { await writeFile(path.join(outDir, 'ground', `${name}.r8`), pack.ground[name]); await writeFile(path.join(outDir, 'landscape', `${name}.r8`), Buffer.from(layout(pack.ground[name], n, factor, side, pad, false, Uint8Array, 255).buffer)); }
  for (const [name, data] of Object.entries(pack.masks)) await writeFile(path.join(outDir, 'masks', `${name}.r8`), data);

  const point = (p, w) => [cm(p.x), cm(p.z), cm(p.y ?? pack.at(p.x, p.z)), cm(w)], lines = [];
  world.rivers.forEach((line, i) => lines.push({ kind: 'river', name: `river_${i}`, width: cm(Math.max(...line.map(p => p.w)) * 2), points: line.map(p => point({ ...p, y: Math.max(p.y - .5, -.35) }, p.w * 2)) }));
  for (const road of world.roads) { lines.push({ kind: 'road', name: road.name, width: cm(road.width), points: road.line.map(p => point(p, road.width)) }); for (const [i, b] of (road.bridges ?? []).entries()) lines.push({ kind: 'bridge', name: `${road.name}_${i}`, width: cm(b.width), points: b.line.map(p => point(p, b.width)) }); }
  const plots = [];
  for (const town of world.towns) {
    for (const s of town.streets) lines.push({ kind: 'street', name: town.id, width: cm(s.width), points: s.line.map(p => point(p, s.width)) });
    const up = new Map(standing({ ...town, perHouse: town.capacity / town.plots.length, peak: town.peak ?? town.population }).map(b => [b.order, b.state]));
    for (const b of town.plots) plots.push({ kind: b.kind, town: town.id, at: [cm(b.x), cm(b.z), cm(b.y)], yaw: degrees(b.angle), half: [cm(b.w / 2), cm(b.d / 2), cm(b.storeys * 1.5)], storeys: b.storeys, order: b.order, seed: b.seed | 0, built: up.get(b.order) === 'whole' });
  }
  const meshes = waterMeshes(pack, config.water); for (const [name, mesh] of Object.entries(meshes)) await writeFile(path.join(outDir, 'meshes', `${name}.mesh`), writeMesh(mesh));

  const out = {
    source: copy, exported: path.resolve(packDir), size: cm(world.size), samples: n, heightMin: min * 100, heightMax: max * 100, layers: world.ground, masks: Object.keys(pack.masks), meshes: Object.keys(meshes),
    landscape: { components, sections, quads, gridSize, side, factor, step, pad, location: origin, scale: [step * 100, step * 100, scaleZ] },
    focus: focus && { at: [cm(focus.x), cm(focus.z)], size: cm(focus.size), found: focus, heading: views.focus_eye ? +(Math.atan2(views.focus_eye.target[2] - views.focus_eye.eye[2], views.focus_eye.target[0] - views.focus_eye.eye[0]) * 180 / Math.PI).toFixed(1) : 0 }, views, towers: towers.map(([x, z]) => [cm(x), cm(z)]), sun,
    places: world.places.map(p => ({ id: p.id, group: p.group, at: [cm(p.x), cm(p.z), cm(p.y)] })), lines, plots, placed: world.placed.map(([model, x, y, z, size, turn, id]) => [model, cm(x), cm(z), cm(y), size, degrees(turn), id | 0]),
  };
  await writeFile(path.join(outDir, 'pack.json'), JSON.stringify(out)); return { pack, out };
}
