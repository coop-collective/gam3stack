#!/usr/bin/env node
// Sample a vendored gokayfem/glsl-studies terrain `height(vec2)` onto a grid, optionally
// sharpen it, and write a Unity/Unreal-readable heightmap. Also sharpens game-capture PNGs.
//
//   node Tools/gam3/glsl-studies/cli.mjs list
//   node Tools/gam3/glsl-studies/cli.mjs generate --study dune-sea --res 65 --out Tools/gam3/world/glsl-height
//   node Tools/gam3/glsl-studies/cli.mjs generate --study dune-sea --res 65 --sharpen 0.35 --out /tmp/dune
//   node Tools/gam3/glsl-studies/cli.mjs sample --study prairie-potholes --x 0 --z 0
//   node Tools/gam3/glsl-studies/cli.mjs sharpen --in Shots/world.png --out Shots/world-sharp.png --amount 0.4
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { heightFn, loadCatalog, readHeightmap, resolveStudy, sampleGrid, writeHeightmap } from './heightmap.mjs';
import { readPng, writePng } from './png.mjs';
import { meanAbsGradient, unsharp } from './sharpen.mjs';

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a.startsWith('--') && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) out[a.slice(2)] = argv[++i];
    else if (a.startsWith('--')) out[a.slice(2)] = true;
    else out._.push(a);
  }
  return out;
}

function num(v, fallback) {
  if (v === undefined || v === true) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`not a number: ${v}`);
  return n;
}

function list(opt) {
  const cat = loadCatalog();
  const rows = cat.studies.map((s) => ({ id: s.id, file: s.file, title: s.title, extent: s.extent, notes: s.notes }));
  if (opt.json) return rows;
  console.log(`glsl-studies terrain (upstream ${cat.upstream} @ ${cat.commit.slice(0, 7)}, ${cat.license})`);
  for (const s of cat.studies) console.log(`  ${s.id.padEnd(18)} ${String(s.extent).padStart(4)} m   ${s.title}`);
  console.log('generate: node Tools/gam3/glsl-studies/cli.mjs generate --study dune-sea --res 65 --out Tools/gam3/world/glsl-height');
  return 0;
}

function generate(opt) {
  const study = resolveStudy(opt.study || opt._[0] || 'dune-sea');
  const res = Math.trunc(num(opt.res, 65));
  const extent = num(opt.extent, study.extent);
  const sharpen = num(opt.sharpen, 0);
  const originX = opt.originX !== undefined ? num(opt.originX) : -extent / 2;
  const originZ = opt.originZ !== undefined ? num(opt.originZ) : -extent / 2;
  const out = path.resolve(opt.out || `glsl-height-${study.id}`);
  const t0 = Date.now();
  const grid = sampleGrid({ study, res, extent, originX, originZ, sharpen });
  const written = writeHeightmap(grid, out);
  const line = `GAM3GLSL: generate study=${study.id} res=${res}x${res} extent=${extent} m y ${grid.min.toFixed(2)}..${grid.max.toFixed(2)} m sharpen=${sharpen} out=${written.jsonPath} ${Date.now() - t0}ms`;
  if (opt.json) return { ...written.meta, jsonPath: written.jsonPath, rawPath: written.rawPath, pgmPath: written.pgmPath, ms: Date.now() - t0 };
  console.log(line);
  return 0;
}

function sample(opt) {
  const study = resolveStudy(opt.study || 'dune-sea');
  const x = num(opt.x, 0), z = num(opt.z, 0);
  const y = heightFn(study)(x, z);
  const line = `GAM3GLSL: sample study=${study.id} x=${x} z=${z} y=${y}`;
  if (opt.json) return { study: study.id, x, z, y };
  console.log(line);
  return 0;
}

function sharpenCmd(opt) {
  const amount = num(opt.amount, 0.4);
  if (opt.height || (opt.in && String(opt.in).endsWith('.json'))) {
    const jsonPath = path.resolve(opt.height || opt.in);
    const hm = readHeightmap(jsonPath);
    const n = hm.meta.res;
    const before = meanAbsGradient(hm.metres, n, n);
    const out = unsharp(hm.metres, n, n, amount, 1);
    const after = meanAbsGradient(out, n, n);
    let lo = Infinity, hi = -Infinity;
    for (const y of out) { if (y < lo) lo = y; if (y > hi) hi = y; }
    const grid = { study: { id: hm.meta.study, file: hm.meta.file, title: hm.meta.title, catalog: { upstream: hm.meta.source, commit: hm.meta.commit, license: hm.meta.license, copyright: hm.meta.copyright } }, res: n, extent: hm.meta.extent, originX: hm.meta.originX, originZ: hm.meta.originZ, metres: out, min: lo, max: hi, sharpen: (hm.meta.sharpen || 0) + amount };
    const dest = path.resolve(opt.out || jsonPath.replace(/\.json$/, '-sharp'));
    const written = writeHeightmap(grid, dest.replace(/\.json$/, ''));
    const line = `GAM3GLSL: sharpen height ${path.basename(jsonPath)} amount=${amount} grad ${before.toFixed(4)}->${after.toFixed(4)} out=${written.jsonPath}`;
    if (opt.json) return { before, after, amount, jsonPath: written.jsonPath };
    console.log(line);
    return 0;
  }
  const inp = path.resolve(opt.in || '');
  if (!inp || !fs.existsSync(inp)) throw new Error('sharpen --in <png> (or a height JSON from generate)');
  const png = readPng(fs.readFileSync(inp));
  const src = Float64Array.from(png.data);
  const dst = unsharp(src, png.width, png.height, amount, png.channels);
  const bytes = Uint8Array.from(dst, (v) => Math.min(255, Math.max(0, Math.round(v))));
  const outPath = path.resolve(opt.out || inp.replace(/(\.png)?$/i, '-sharp.png'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, writePng({ width: png.width, height: png.height, channels: png.channels, data: bytes }));
  const line = `GAM3GLSL: sharpen png ${path.basename(inp)} ${png.width}x${png.height} amount=${amount} out=${outPath}`;
  if (opt.json) return { in: inp, out: outPath, width: png.width, height: png.height, channels: png.channels, amount };
  console.log(line);
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  const opt = args(argv);
  const cmd = opt._.shift() || 'list';
  const fn = { list, generate, sample, sharpen: sharpenCmd }[cmd];
  if (!fn) throw new Error(`unknown command ${cmd}. Commands: list, generate, sample, sharpen`);
  const result = fn(opt);
  if (opt.json && result && typeof result === 'object') console.log(JSON.stringify(result, null, 2));
  return typeof result === 'number' ? result : 0;
}

function sameFile(a, b) {
  try { return fs.realpathSync(a) === fs.realpathSync(b); } catch { return path.resolve(a) === path.resolve(b); }
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && sameFile(process.argv[1], self)) {
  main().then((code) => process.exit(code), (e) => {
    console.log(`GAM3GLSL: FAILED ${String(e?.message || e).trim()}`);
    process.exit(1);
  });
}
