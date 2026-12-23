#!/usr/bin/env node
// Download the CC0 sources named in art/art.json. Resumable: finished files are verified by checksum and skipped.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
if (!args[0] || args[0] === '--help') {
  console.log('usage: node fetch-art.mjs SOURCE_DIR [--only name,name]\nNames are the keys in art/art.json, plus "sky".');
  process.exit(args[0] ? 0 : 1);
}
const out = path.resolve(args[0]);
const only = args[1] === '--only' ? new Set(args[2].split(',')) : null;
const wanted = (name) => !only || only.has(name);
const art = JSON.parse(await readFile(path.join(root, 'art/art.json'), 'utf8'));
const headers = { 'User-Agent': 'world-art-fetch/1.0' };
const hosts = new Set(['dl.polyhaven.org', 'cdn.polyhaven.com']);
let bytes = 0, files = 0;

async function md5(file) {
  const hash = createHash('md5');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function save(folder, name, { url, md5: expected, size }) {
  if (!hosts.has(new URL(url).hostname) || !/^[\w./-]+$/.test(name) || name.includes('..')) throw new Error(`Unexpected file entry: ${name}`);
  const file = path.join(folder, name);
  const found = await stat(file).catch(() => null);
  if (found?.size === size && await md5(file) === expected) return;
  await mkdir(path.dirname(file), { recursive: true });
  const part = `${file}.part`;
  for (let attempt = 1; ; attempt++) {
    try {
      const reply = await fetch(url, { headers, signal: AbortSignal.timeout(900_000) });
      if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
      await pipeline(Readable.fromWeb(reply.body), createWriteStream(part));
      if (await md5(part) !== expected) throw new Error('checksum mismatch');
      await rename(part, file);
      break;
    } catch (error) {
      await rm(part, { force: true });
      if (attempt === 3) throw new Error(`${name}: ${error.message}`);
    }
  }
  bytes += size; files++;
}
const listing = async (id) => {
  const reply = await fetch(`https://api.polyhaven.com/files/${id}`, { headers, signal: AbortSignal.timeout(60_000) });
  if (!reply.ok) throw new Error(`${id}: HTTP ${reply.status}`);
  return reply.json();
};

const jobs = [];
for (const [name, { id }] of Object.entries(art.models)) if (wanted(name)) jobs.push([name, async () => {
  const info = await listing(id);
  const model = info.gltf['1k'].gltf;
  const folder = path.join(out, 'models', id);
  await save(folder, `${id}.gltf`, model);
  for (const [file, meta] of Object.entries(model.include)) await save(folder, file, meta);
  // Opacity ships as separate maps: one for the whole plant ("Alpha") or one per part ("twig_alpha").
  for (const [key, maps] of Object.entries(info)) {
    const png = /alpha$/i.test(key) && maps['1k']?.png;
    if (png) await save(folder, `textures/${id}_${key.toLowerCase()}.png`, png);
  }
}]);
const channels = { color: 'Diffuse', normal: 'nor_gl', arm: 'arm', height: 'Displacement' };
for (const [group, size] of [['surfaces', '2k'], ['building', '2k']]) {
  for (const [name, { id }] of Object.entries(art[group])) if (wanted(name)) jobs.push([name, async () => {
    const info = await listing(id);
    for (const [role, key] of Object.entries(channels)) {
      const map = info[key]?.[size]?.jpg;
      if (map) await save(path.join(out, 'surfaces', id), `${role}.jpg`, map);
      else if (role !== 'height') throw new Error(`${id} has no ${key} map`);
    }
  }]);
}
if (wanted('sky')) jobs.push(['sky', async () => save(path.join(out, 'sky'), 'sky.hdr', (await listing(art.sky.id)).hdri[art.sky.size].hdr)]);

const failures = [];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let job; (job = jobs.shift());) {
    try { await job[1](); console.log(`ok ${job[0]}`); } catch (error) { failures.push(`${job[0]}: ${error.message}`); }
  }
}));
console.log(`${files} files downloaded, ${(bytes / 1e6).toFixed(0)} MB`);
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
