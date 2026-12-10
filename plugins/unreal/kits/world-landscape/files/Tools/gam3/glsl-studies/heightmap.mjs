import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileHeight } from './glsl.mjs';
import { meanAbsGradient, unsharp } from './sharpen.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

export function loadCatalog() {
  return JSON.parse(fs.readFileSync(path.join(here, 'catalog.json'), 'utf8'));
}

export function resolveStudy(name) {
  const cat = loadCatalog();
  const key = String(name || '').trim().toLowerCase().replace(/_/g, '-');
  const hit = cat.studies.find((s) => s.id === key || s.aliases.some((a) => a.toLowerCase().replace(/_/g, '-') === key || a.toLowerCase() === String(name).toLowerCase()));
  if (!hit) throw new Error(`unknown study "${name}". Try: ${cat.studies.map((s) => s.id).join(', ')}`);
  const file = path.join(here, 'studies', hit.file);
  if (!fs.existsSync(file)) throw new Error(`missing ${hit.file}`);
  return { ...hit, sourcePath: file, source: fs.readFileSync(file, 'utf8'), catalog: cat };
}

const cache = new Map();
export function heightFn(name) {
  const s = typeof name === 'string' ? resolveStudy(name) : name;
  const key = s.id || s.file;
  if (!cache.has(key)) cache.set(key, compileHeight(s.source));
  return cache.get(key);
}

export function sampleGrid({ study, res, extent, originX, originZ, sharpen = 0 }) {
  const s = typeof study === 'string' ? resolveStudy(study) : study;
  const h = heightFn(s);
  const n = res;
  if (!Number.isInteger(n) || n < 2 || n > 4097) throw new Error(`res must be an integer 2..4097, got ${res}`);
  const ext = extent ?? s.extent;
  const ox = originX ?? -ext / 2;
  const oz = originZ ?? -ext / 2;
  const metres = new Float64Array(n * n);
  let lo = Infinity, hi = -Infinity;
  for (let iz = 0; iz < n; iz++) {
    const z = oz + ext * iz / (n - 1);
    for (let ix = 0; ix < n; ix++) {
      const x = ox + ext * ix / (n - 1);
      const y = h(x, z);
      metres[iz * n + ix] = y;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
  }
  const sharp = unsharp(metres, n, n, sharpen, 1);
  let slo = Infinity, shi = -Infinity;
  for (const y of sharp) {
    if (y < slo) slo = y;
    if (y > shi) shi = y;
  }
  return {
    study: s,
    res: n,
    extent: ext,
    originX: ox,
    originZ: oz,
    metres: sharp,
    min: slo,
    max: shi,
    minBefore: lo,
    maxBefore: hi,
    sharpen,
    gradient: meanAbsGradient(sharp, n, n),
    gradientBefore: meanAbsGradient(metres, n, n),
  };
}

export function encodeR16(grid) {
  const { metres, res, min, max } = grid;
  const range = Math.max(1e-6, max - min);
  const buf = Buffer.alloc(res * res * 2);
  for (let i = 0; i < metres.length; i++) {
    const t = Math.min(1, Math.max(0, (metres[i] - min) / range));
    buf.writeUInt16LE(Math.round(t * 65535), i * 2);
  }
  return buf;
}

export function decodeR16(buf, res, min, max) {
  const range = Math.max(1e-6, max - min);
  const metres = new Float64Array(res * res);
  for (let i = 0; i < metres.length; i++) metres[i] = min + (buf.readUInt16LE(i * 2) / 65535) * range;
  return metres;
}

export function writePgm(grid) {
  const { metres, res, min, max } = grid;
  const range = Math.max(1e-6, max - min);
  const lines = [`P2`, `${res} ${res}`, `255`];
  for (let iz = 0; iz < res; iz++) {
    const row = [];
    for (let ix = 0; ix < res; ix++) {
      row.push(String(Math.round(255 * (metres[iz * res + ix] - min) / range)));
    }
    lines.push(row.join(' '));
  }
  return lines.join('\n') + '\n';
}

export function writeHeightmap(grid, outBase) {
  const dir = path.dirname(outBase);
  fs.mkdirSync(dir, { recursive: true });
  const stem = path.basename(outBase);
  const rawName = `${stem}.r16`;
  const jsonPath = `${outBase}.json`;
  const pgmPath = `${outBase}.pgm`;
  const rawPath = path.join(dir, rawName);
  fs.writeFileSync(rawPath, encodeR16(grid));
  fs.writeFileSync(pgmPath, writePgm(grid));
  const source = grid.study ? {
    study: grid.study.id,
    file: grid.study.file,
    title: grid.study.title,
    source: grid.study.catalog.upstream,
    commit: grid.study.catalog.commit,
    license: grid.study.catalog.license,
    copyright: grid.study.catalog.copyright,
  } : {
    generator: grid.generator,
    seed: grid.seed,
    tileX: grid.tileX,
    tileZ: grid.tileZ,
  };
  const meta = {
    ...source,
    res: grid.res,
    originX: grid.originX,
    originZ: grid.originZ,
    extent: grid.extent,
    min: grid.min,
    max: grid.max,
    units: 'metres',
    sharpen: grid.sharpen,
    raw: rawName,
    pgm: path.basename(pgmPath),
    format: 'uint16-le row-major z,x (Unity [z,x] / Unreal y,x)',
  };
  fs.writeFileSync(jsonPath, JSON.stringify(meta, null, 2) + '\n');
  return { jsonPath, rawPath, pgmPath, meta };
}

export function readHeightmap(jsonPath) {
  const meta = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const rawPath = path.join(path.dirname(jsonPath), meta.raw);
  const buf = fs.readFileSync(rawPath);
  const metres = decodeR16(buf, meta.res, meta.min, meta.max);
  return { meta, metres };
}

/** Bilinear sample in world metres. Outside the rectangle, the edge is clamped. */
export function sampleAt(hm, x, z) {
  const { meta, metres } = hm;
  const n = meta.res;
  const u = (x - meta.originX) / meta.extent * (n - 1);
  const v = (z - meta.originZ) / meta.extent * (n - 1);
  const x0 = Math.min(n - 1, Math.max(0, Math.floor(u)));
  const z0 = Math.min(n - 1, Math.max(0, Math.floor(v)));
  const x1 = Math.min(n - 1, x0 + 1);
  const z1 = Math.min(n - 1, z0 + 1);
  const tx = Math.min(1, Math.max(0, u - x0));
  const tz = Math.min(1, Math.max(0, v - z0));
  const a = metres[z0 * n + x0], b = metres[z0 * n + x1];
  const c = metres[z1 * n + x0], d = metres[z1 * n + x1];
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
}
