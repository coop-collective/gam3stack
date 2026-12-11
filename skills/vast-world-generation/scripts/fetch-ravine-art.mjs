#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Poly Haven CC0 assets. The API's live-use credit appears in the Three.js preview.
const ids = ['island_tree_02', 'tree_small_02', 'fern_02', 'grass_medium_01', 'rock_face_01', 'periwinkle_plant'];
const surfaceAssets = [
  ['forestFloor', 'forest_leaves_02', 3],
  ['cliff', 'lichen_rock', 3],
  ['riverbed', 'river_small_rocks', 2],
];
const surfaceChannels = [['color', 'Diffuse'], ['normal', 'nor_gl'], ['orm', 'arm']];
const [output, ...rest] = process.argv.slice(2);
const usage = 'usage: node fetch-ravine-art.mjs OUTPUT_DIRECTORY [--cliff-scan]';
if (output === '--help' && !rest.length) {
  console.log(usage);
  process.exit(0);
}
if (!output || rest.length > 1 || (rest.length === 1 && rest[0] !== '--cliff-scan')) {
  console.error(usage);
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
  if (id === 'fern_02') {
    await save(folder, 'textures/fern_02_alpha_1k.png', data.Alpha['1k'].png);
  }
  console.log(`${id}: ${folder}`);
}

const surfaces = {};
for (const [layer, id, tileM] of surfaceAssets) {
  const data = await (await fetchSource(`https://api.polyhaven.com/files/${id}`)).json();
  const material = { tileM };
  for (const [role, channel] of surfaceChannels) {
    const relative = `surfaces/${id}_${role}.jpg`;
    await save(output, relative, data[channel]['1k'].jpg);
    material[role] = relative;
  }
  surfaces[layer] = material;
  console.log(`${id}: ${path.join(output, 'surfaces')}`);
}
if (rest.length) {
  const cliff = await (await fetchSource('https://api.polyhaven.com/files/cliff_side')).json();
  for (const [role, channel] of surfaceChannels) {
    await save(output, `cliff-scan/${role}.jpg`, cliff[channel]['2k'].jpg);
  }
  console.log(`cliff_side: ${path.join(output, 'cliff-scan')}`);
}
const surfaceIndex = path.join(output, 'surfaces.json');
const indexText = JSON.stringify(surfaces, null, 2) + '\n';
try {
  await writeFile(surfaceIndex, indexText, { flag: 'wx' });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  const stored = await readFile(surfaceIndex, 'utf8');
  if (stored !== indexText) {
    const oldIndex = JSON.stringify({ ...surfaces, cliff: {
      tileM: 4,
      color: 'surfaces/rock_face_03_color.jpg',
      normal: 'surfaces/rock_face_03_normal.jpg',
      orm: 'surfaces/rock_face_03_orm.jpg',
    } }, null, 2) + '\n';
    if (stored !== oldIndex) throw new Error(`Existing surface index has custom settings: ${surfaceIndex}`);
    const staging = await mkdtemp(path.join(output, '.gam3-surface-index-'));
    try {
      const next = path.join(staging, 'surfaces.json');
      await writeFile(next, indexText, { flag: 'wx' });
      await rename(next, surfaceIndex);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
}
