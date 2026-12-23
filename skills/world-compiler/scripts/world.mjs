#!/usr/bin/env node
// compile, check, sweep and map worlds from the command line. See SKILL.md.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse, resolveConfig, setPath } from '../src/config.mjs';
import { compile, detail, plan } from '../src/compile.mjs';
import { check } from '../src/check.mjs';

const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const load = (name) => readFile(path.join(skill, name), 'utf8');
export async function loadWorld(file, changes = []) {
  const raw = parse(await readFile(file, 'utf8'), path.basename(file));
  for (const change of changes) { const at = change.indexOf('='), value = change.slice(at + 1); let v; try { v = JSON.parse(value); } catch { v = value; } setPath(raw, change.slice(0, at), v); }
  const ops = {};
  for (const script of raw.scripts ?? []) Object.assign(ops, (await import(pathToFileURL(path.resolve(path.dirname(file), script)))).ops);
  return { config: await resolveConfig(raw, load), ops };
}
export function png(width, height, rgb) {
  const crc = (b) => { let c = ~0; for (const v of b) { c ^= v; for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length); out.write(type, 4); data.copy(out, 8); out.writeUInt32BE(crc(out.subarray(4, -4)), data.length + 8); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height); for (let y = 0; y < height; y++) Buffer.from(rgb.buffer, y * width * 3, width * 3).copy(rows, y * (width * 3 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const palette = [[74, 98, 62], [128, 156, 74], [196, 150, 98], [222, 206, 160], [150, 120, 170], [110, 160, 170]];
export function drawMap(world) {
  const { grid, fields: f } = world, { n } = grid, out = new Uint8Array(n * n * 3);
  for (let k = 0; k < n * n; k++) {
    const h = f.height[k], i = k % n, j = k / n | 0; let c;
    if (h < 0) { const d = Math.max(0, 1 + h / 30); c = [38 + 60 * d, 78 + 80 * d, 108 + 70 * d]; } else {
      c = [0, 0, 0]; world.biomes.forEach((b, q) => { for (let a = 0; a < 3; a++) c[a] += palette[q % palette.length][a] * b.weight[k] / 255; });
      for (const [field, tone] of [[f.talus, [168, 160, 150]], [f.rock, [150, 142, 132]]]) for (let a = 0; a < 3; a++) c[a] += (tone[a] - c[a]) * field[k] * .8;
      const shade = 1 - .45 * f.shade[k] * .6, light = .86 + ((h - f.height[Math.max(0, j - 1) * n + Math.max(0, i - 1)]) / grid.cell) * .42; c = c.map(v => v * shade * Math.min(1.5, Math.max(.35, light)));
      if (world.water[k] > h) c = [70, 130, 160]; if (f.road[k] < 1.5) c = [235, 215, 170]; else if (f.street[k] < 1) c = [210, 195, 170]; if (f.built[k] <= 0) c = [150, 60, 45];
    }
    out.set(c.map(v => Math.max(0, Math.min(255, v))), k * 3);
  }
  for (const s of world.sections) for (let a = 0; a < 100; a++) { const k = grid.index(s.entrance.x + Math.cos(a) * 14, s.entrance.z + Math.sin(a) * 14); out.set([255, 40, 200], k * 3); }
  return png(n, n, out);
}
// Engine-neutral packs. See references/pack.md. Heights are 16-bit, masks and ground weights 8-bit, distances in metres.
const deep = (v, lo, hi) => Buffer.from(Uint16Array.from(v, h => Math.round((Math.max(lo, Math.min(hi, h)) - lo) / (hi - lo) * 65535)).buffer), byte = (field) => Uint8Array.from(field, v => Math.max(0, Math.min(255, Math.round(v * 255))));
const maskLayers = (w) => { const f = w.fields; return { rock: byte(f.rock), beds: byte(w.beds), soil: byte(f.soil), talus: byte(f.talus), flow: byte(f.flow), wear: byte(f.wear), deposit: byte(f.deposit), wetness: byte(w.wetness), ...Object.fromEntries(w.biomes.map(b => [`biome_${b.name}`, b.weight])) }; };
const placedRows = (w) => w.placed.map(p => [p.model, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.size.toFixed(3), +p.turn.toFixed(3), p.id]);
const lists = (w) => ({ places: Object.values(w.places).map(({ id, group, x, y, z }) => ({ id, group, x, y, z })), rivers: w.rivers, roads: w.roads, towns: w.towns.map(({ id, mode, streets, plots, population, capacity }) => ({ id, mode, population, capacity, streets, plots })), voxels: w.sections.map(({ id, mesh, box, entrance }) => ({ id, mesh, box, entrance })) });
async function writeLayers(dir, layers) { await mkdir(dir, { recursive: true }); for (const [name, data] of Object.entries(layers)) await writeFile(path.join(dir, `${name}.r8`), data); }
export async function exportWhole(world, dir) {
  await mkdir(dir, { recursive: true }); let min = Infinity, max = -Infinity; for (const v of world.fields.height) { min = Math.min(min, v); max = Math.max(max, v); }
  const masks = maskLayers(world); await writeFile(path.join(dir, 'height.r16'), deep(world.fields.height, min, max));
  await writeLayers(path.join(dir, 'ground'), Object.fromEntries(world.ground.names.map((name, i) => [name, world.ground.layers[i]]))); await writeLayers(path.join(dir, 'masks'), masks);
  await writeFile(path.join(dir, 'world.json'), JSON.stringify({ version: 2, seed: world.seed, cell: world.grid.cell, masks: Object.keys(masks), size: world.config.size, samples: world.grid.n, height: { min, max }, ground: world.ground.names, ...lists(world), placed: placedRows(world) }));
}
// One folder per tile. Layers that are empty in a tile are left out and listed nowhere in its tile.json.
export async function exportTiles(world, { out, tiles, 'tile-cell': step, only }) {
  const size = Number(tiles), whole = world.config.size, cell = Number(step ?? Math.min(1, world.fine)), across = whole / size;
  if (!Number.isInteger(across) || !Number.isInteger(size / cell) || !Number.isInteger(Math.log2(cell)) || size % 32) throw new Error('--tiles must divide the world size and be a multiple of 32, and --tile-cell must be 0.5, 1, 2 or 4');
  // The plan gives the height range, with room for the ledges and gullies that each tile adds.
  let min = Infinity, max = -Infinity; for (const v of world.base) { min = Math.min(min, v); max = Math.max(max, v); } min = Math.floor(min - 20); max = Math.ceil(max + 40);
  const list = only ? only.split(',').map(t => t.split('_').map(Number)) : Array.from({ length: across * across }, (_, k) => [k % across, k / across | 0]); let ground = [], masks = [];
  if (list.some(t => t.length !== 2 || t.some(v => !(v >= 0 && v < across)))) throw new Error(`--only: name tiles as I_J, from 0_0 to ${across - 1}_${across - 1}`);
  console.log(`plan ${JSON.stringify(world.timings)}`);
  for (const [i, j] of list) {
    const before = process.cpuUsage().user, began = performance.now(), x = i * size - whole / 2, z = j * size - whole / 2, t = detail(world, { x0: x, z0: z, size, cell }), dir = path.join(out, 'tiles', `${i}_${j}`); await mkdir(dir, { recursive: true });
    const used = (layers) => Object.fromEntries(Object.entries(layers).filter(([, data]) => data.some(v => v))), all = maskLayers(t), paint = used(Object.fromEntries(t.ground.names.map((name, q) => [name, t.ground.layers[q]]))), kept = used(all); ground = t.ground.names; masks = Object.keys(all);
    await writeFile(path.join(dir, 'height.r16'), deep(t.fields.height, min, max)); await writeLayers(path.join(dir, 'ground'), paint); await writeLayers(path.join(dir, 'masks'), kept);
    await writeFile(path.join(dir, 'tile.json'), JSON.stringify({ i, j, x, z, ground: Object.keys(paint), masks: Object.keys(kept), placed: placedRows(t) }));
    console.log(`tile ${i}_${j}: ${t.placed.length} placed, ${((process.cpuUsage().user - before) / 1e6).toFixed(1)} s processor time, ${((performance.now() - began) / 1e3).toFixed(1)} s elapsed, ${Math.round(process.memoryUsage().rss / 1048576)} MB`);
  }
  await writeFile(path.join(out, 'world.json'), JSON.stringify({ version: 3, seed: world.seed, size: whole, height: { min, max }, tiles: { size, cell, samples: size / cell + 1, across, path: 'tiles/{i}_{j}' }, masks, ground, ...lists(world) }));
}
const show = (r) => { for (const { name, ok, detail } of r.results) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${detail ?? ''}`); };

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, file, ...rest] = process.argv.slice(2), changes = [], flags = {};
  for (let i = 0; i < rest.length; i++) if (rest[i] === '--set') changes.push(rest[++i]); else if (rest[i].startsWith('--')) flags[rest[i].slice(2)] = rest[++i];
  if (!file || !['check', 'map', 'sweep', 'export'].includes(command)) {
    console.log('usage: node world.mjs check  WORLD.json [--set path=value]...\n       node world.mjs map    WORLD.json --out map.png [--set ...]\n       node world.mjs sweep  WORLD.json [--seeds 20] [--jobs 4] [--set ...]\n       node world.mjs export WORLD.json --out DIR [--set ...] [--tiles 1024 [--tile-cell 1] [--only 3_4,3_5]]');
    process.exit(command ? 1 : 0);
  }
  if (command === 'sweep') {
    // Each seed runs in its own process, a few at a time.
    const seeds = Number(flags.seeds ?? 20), lines = [], self = fileURLToPath(import.meta.url); let next = 1, good = 0;
    await Promise.all(Array.from({ length: Math.min(seeds, Number(flags.jobs ?? 4), Math.max(1, availableParallelism() >> 1)) }, async () => {
      while (next <= seeds) {
        const seed = next++, args = [self, 'check', file, ...changes.flatMap(c => ['--set', c]), '--set', `seed=${seed}`];
        const text = await new Promise(resolve => execFile(process.execPath, args, { maxBuffer: 1e7 }, (error, out, err) => resolve(out || err)));
        const rows = text.trim().split('\n'), bad = rows.filter(r => r.startsWith('FAIL')), last = rows.at(-1); let facts; try { facts = JSON.parse(last); } catch { bad.push(text.slice(0, 400)); }
        if (!bad.length) good++;
        lines[seed] = `seed ${String(seed).padStart(3)} ${bad.length ? 'FAIL' : 'ok  '} ${Object.entries(facts?.biomes ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')}${bad.length ? ' | ' + bad.map(r => r.replace(/^FAIL /, '')).join('; ') : ''}`;
      }
    }));
    console.log(lines.slice(1).join('\n'));
    console.log(`${good}/${seeds} seeds pass`); process.exit(good === seeds ? 0 : 1);
  }
  const { config, ops } = await loadWorld(file, changes);
  if (command === 'export' && flags.tiles) { await exportTiles(plan(config, { ops }), flags); process.exit(0); }
  const world = compile(config, { ops }), report = check(world);
  show(report); console.log(JSON.stringify(report.facts));
  if (command === 'map') { await writeFile(flags.out ?? 'map.png', drawMap(world)); console.log(`map: ${flags.out ?? 'map.png'}`); }
  if (command === 'export') { await exportWhole(world, flags.out); console.log(`exported to ${flags.out}`); }
  process.exit(report.ok ? 0 : 1);
}
