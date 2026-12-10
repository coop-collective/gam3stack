#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Poly Haven CC0 assets. The API's live-use credit appears in the Three.js preview.
const ids = ['island_tree_02', 'tree_small_02', 'fern_02', 'grass_medium_01', 'rock_face_01', 'periwinkle_plant'];
const [output, ...rest] = process.argv.slice(2);
if (!output || rest.length) {
  console.error('usage: node fetch-ravine-art.mjs OUTPUT_DIRECTORY');
  process.exit(1);
}
const agent = 'gam3stack-ravine/1.0';

async function fetchSource(url) {
  const reply = await fetch(url, { headers: { 'User-Agent': agent }, signal: AbortSignal.timeout(60_000) });
  if (!reply.ok) throw new Error(`${new URL(url).pathname}: HTTP ${reply.status}`);
  return reply;
}

async function save(folder, filename, { url, md5 }) {
  const source = new URL(url);
  if (source.protocol !== 'https:' || !['dl.polyhaven.org', 'cdn.polyhaven.com'].includes(source.hostname) ||
      !/^[a-f0-9]{32}$/.test(md5) || !filename.split('/').every(segment => /^[-a-zA-Z0-9_]+(?:\.[-a-zA-Z0-9_]+)*$/.test(segment))) {
    throw new Error(`Unexpected file entry for ${filename}`);
  }
  const file = path.join(folder, filename);
  const digest = bytes => createHash('md5').update(bytes).digest('hex');
  const exists = await readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (exists) {
    if (digest(exists) === md5) return;
    throw new Error(`Existing file does not match Poly Haven's checksum: ${file}`);
  }
  const data = Buffer.from(await (await fetchSource(url)).arrayBuffer());
  if (digest(data) !== md5) throw new Error(`Checksum mismatch for ${filename}`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data, { flag: 'wx' });
}

for (const id of ids) {
  const data = await (await fetchSource(`https://api.polyhaven.com/files/${id}`)).json();
  const asset = data.gltf['1k'].gltf;
  const folder = path.join(output, id);
  await save(folder, `${id}.gltf`, asset);
  for (const [file, meta] of Object.entries(asset.include)) await save(folder, file, meta);
  console.log(`${id}: ${folder}`);
}
