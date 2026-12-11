#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { readGroundCover, readManifest, readSkyline } from '../adapters/threejs/format.mjs';
import { readRoute, routeFormat } from '../adapters/threejs/route-format.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  samples: { type: 'string' },
  flight: { type: 'boolean' },
  'replay-from': { type: 'string' },
} });
if (positionals.length !== 1) {
  console.error('usage: node scripts/ravine-route.mjs PACK_DIRECTORY [--samples=8] [--flight] | PACK_DIRECTORY --replay-from ROUTE.json');
  process.exit(1);
}
const [directory] = positionals;
const replayFile = values['replay-from'];
if (replayFile !== undefined && (values.samples !== undefined || values.flight)) {
  console.error('--replay-from uses the original sample count and flight settings');
  process.exit(1);
}
const samples = values.samples ?? '8';
const sampleFrames = Number(samples);
if (!/^\d+$/.test(samples) || sampleFrames < 1 || sampleFrames > 120) {
  throw new Error('Route samples must be between 1 and 120');
}

const replay = replayFile === undefined ? null : readRoute(JSON.parse(await readFile(replayFile, 'utf8')));
const manifest = await readFile(path.join(directory, 'world.json'));
const world = readManifest(JSON.parse(manifest));
const { cellSizeM, terrainMinM, terrainMaxM, cells } = world;
const files = new Set(['world.json']);
let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
for (const { x, z, height, objects, proxy } of cells) {
  minX = Math.min(minX, x * cellSizeM);
  minZ = Math.min(minZ, z * cellSizeM);
  maxX = Math.max(maxX, (x + 1) * cellSizeM);
  maxZ = Math.max(maxZ, (z + 1) * cellSizeM);
  for (const file of [height, objects, proxy]) files.add(file);
}
for (const page of world.horizon?.pages ?? []) files.add(page.data);
if (world.skyline) files.add(world.skyline.data);
const terrainCovers = [world.groundCover, world.mossCover].filter(Boolean);
for (const cover of terrainCovers) files.add(cover.file);

// Hash the complete pack outside the timed engine run. Binary data can change with the same manifest.
const digest = createHash('sha256');
for (const file of [...files].sort()) {
  const bytes = file === 'world.json' ? manifest : await readFile(path.join(directory, file));
  for (const cover of terrainCovers) if (file === cover.file) readGroundCover(bytes, cover);
  if (file === world.skyline?.data) readSkyline(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), world);
  digest.update(`${file}\0${bytes.length}\0`).update(bytes);
}

function defaultStops() {
  const views = world.views ?? [];
  const centre = [(minX + maxX) / 2, terrainMaxM / 4, (minZ + maxZ) / 2];
  const camera = (id, name, fallback) => {
    const { eye, target } = views.find(view => view.name === name) ?? fallback;
    return { id, eye, target };
  };
  const creek = camera('creek', 'Creek and understory', {
    eye: [centre[0], terrainMaxM + 20, centre[2] - cellSizeM / 4], target: centre,
  });
  const opposite = {
    id: 'opposite',
    eye: [maxX - cellSizeM / 2, terrainMaxM + 30, maxZ - cellSizeM / 2], target: centre,
  };
  const stops = [creek, camera('overlook', 'Ravine overlook', opposite)];
  if (world.horizon) stops.push(camera('ridge', 'Horizon ridge', opposite));
  const karst = views.find(view => view.name === 'Karst pillars and planted shelves');
  if (world.karstProfile === 'outcrops-v1' && karst) {
    stops.push({ id: 'karst', eye: karst.eye, target: karst.target });
  }
  stops.push(opposite);
  if (values.flight) {
    const margin = cellSizeM / 4;
    const start = [minX + margin, terrainMaxM + 30, minZ + margin];
    const end = [maxX - margin, start[1], maxZ - margin];
    const dx = end[0] - start[0], dz = end[2] - start[2];
    const distance = Math.hypot(dx, dz);
    // Keep the aim inside the pack even in the destination corner.
    const forward = Math.min(margin * 0.8, 32);
    const direction = [forward * dx / distance, terrainMinM - start[1], forward * dz / distance];
    const aim = eye => eye.map((value, axis) => value + direction[axis]);
    stops.push({ id: 'flight-start', eye: start, target: aim(start) }, {
      id: 'flight-end', eye: end, target: aim(end), travelFrames: Math.ceil(distance / 8),
    });
  }
  stops.push({
    id: 'outside', eye: [maxX + 8192, terrainMaxM + 30, maxZ + 8192], target: centre,
  }, { ...creek, id: 'return' });
  return stops;
}

console.log(JSON.stringify(readRoute({
  format: routeFormat,
  packSha256: digest.digest('hex'),
  manifestSha256: createHash('sha256').update(manifest).digest('hex'),
  sampleFrames: replay?.sampleFrames ?? sampleFrames,
  stops: replay?.stops ?? defaultStops(),
}), null, 2));
