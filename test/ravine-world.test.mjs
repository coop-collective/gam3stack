import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readHeight, readManifest, readPlacements } from '../skills/vast-world-generation/adapters/threejs/format.mjs';
import { waterVertices } from '../skills/vast-world-generation/adapters/threejs/water.mjs';

const exporter = fileURLToPath(new URL('../skills/vast-world-generation/scripts/build-ravine.mjs', import.meta.url));
const exactBuffer = buffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

function surfaceHeight(tile, manifest, x, z) {
  const n = manifest.heightGridSize;
  const scale = (n - 1) / manifest.cellSizeM;
  const col = Math.min(Math.floor(x * scale), n - 2);
  const row = Math.min(Math.floor(z * scale), n - 2);
  const u = x * scale - col;
  const v = z * scale - row;
  const a = tile[row * n + col];
  const b = tile[row * n + col + 1];
  const c = tile[(row + 1) * n + col];
  const d = tile[(row + 1) * n + col + 1];
  return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}

test('portable ravine produces seam-safe terrain and the shared vegetation and proxy layers', (t) => {
  const candidates = process.env.CXX ? [process.env.CXX] : ['clang++', 'g++', 'c++'];
  if (!candidates.some(name => spawnSync(name, ['--version']).status === 0)) {
    if (process.env.CXX) assert.fail(`CXX could not be run: ${process.env.CXX}`);
    return t.skip('requires a C++17 compiler; set CXX to its executable');
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-verify-ravine-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const directory = path.join(scratch, 'StreamingAssets', 'pack');
  execFileSync(process.execPath, [exporter, directory, '--seed', '42'], { cwd: scratch, encoding: 'utf8' });
  const manifest = readManifest(JSON.parse(fs.readFileSync(path.join(directory, 'world.json'), 'utf8')));
  assert.equal(manifest.views.length, 3);
  assert.equal(manifest.cells.length, 16);
  const counts = Array(7).fill(0);
  const shorelinePlants = [0, 0];
  const shapes = new Map();
  let low = Infinity;
  let high = -Infinity;
  for (const cell of manifest.cells) {
    const tile = readHeight(exactBuffer(fs.readFileSync(path.join(directory, cell.height))), manifest);
    shapes.set(`${cell.x},${cell.z}`, tile);
    for (const height of tile) {
      low = Math.min(low, height);
      high = Math.max(high, height);
    }
    const fine = readPlacements(exactBuffer(fs.readFileSync(path.join(directory, cell.objects))), manifest.cellSizeM);
    const coarse = readPlacements(exactBuffer(fs.readFileSync(path.join(directory, cell.proxy))), manifest.cellSizeM);
    assert.equal(fine[6].length, 0, `${cell.x},${cell.z}: coarse in fine layer`);
    assert.ok(coarse.slice(0, 6).every(group => group.length === 0), `${cell.x},${cell.z}: fine in coarse layer`);
    for (const [layer, placements] of fine.slice(2, 4).entries()) {
      for (let i = 1; i < placements.length; i += 5) {
        assert.ok(placements[i] > manifest.waterM, `seed 42 at ${cell.x},${cell.z}: ground plant underwater`);
        if (placements[i] < manifest.waterM + 4) shorelinePlants[layer]++;
      }
    }
    const rocks = fine[4];
    for (let i = 0; i < rocks.length; i += 5) {
      const base = rocks[i + 1];
      const ground = surfaceHeight(tile, manifest, rocks[i], rocks[i + 2]);
      const buriedFraction = (ground - base) / (6 * rocks[i + 4]);
      assert.ok(buriedFraction >= 0.18 && buriedFraction <= 0.41,
        `seed 42 at ${cell.x},${cell.z}: rock center should be embedded, got ${buriedFraction}`);
    }
    const layers = fine.map((group, i) => (group.length + coarse[i].length) / 5);
    assert.deepEqual(layers, cell.counts);
    for (const [i, count] of layers.entries()) counts[i] += count;
  }
  const n = manifest.heightGridSize;
  let sharedEdges = 0;
  for (const { x, z } of manifest.cells) {
    const tile = shapes.get(`${x},${z}`);
    const east = shapes.get(`${x + 1},${z}`);
    const north = shapes.get(`${x},${z + 1}`);
    for (let i = 0; i < n; i++) {
      if (east) assert.equal(tile[i * n + n - 1], east[i * n], `east edge of ${x},${z}`);
      if (north) assert.equal(tile[(n - 1) * n + i], north[i], `north edge of ${x},${z}`);
    }
    sharedEdges += Number(Boolean(east)) + Number(Boolean(north));
  }
  assert.equal(sharedEdges, 24);
  assert.ok(high - low > 80, 'ravine has significant vertical relief');
  assert.deepEqual(counts, manifest.counts);
  assert.ok(counts[0] > 3000 && counts[3] > 100_000 && counts.every(count => count > 0));
  assert.ok(counts[6] < counts[0]);
  assert.ok(shorelinePlants[0] >= 250 && shorelinePlants[1] >= 2000,
    `seed 42: preserve a mix of low shrubs and ground cover along the creek, got ${shorelinePlants}`);
});

test('Three.js decoder rejects escaping paths, truncated records and invalid positions', () => {
  const manifest = { format: 'gam3-ravine-v1', cellSizeM: 128, heightGridSize: 2, terrainMinM: -24, terrainMaxM: 192,
    cells: [{ x: -1, z: 0, height: '../secret', objects: 'good.instances', proxy: 'good.proxy' }] };
  assert.throws(() => readManifest(manifest), /Invalid or repeated ravine cell/);
  assert.throws(() => readHeight(new ArrayBuffer(4), manifest), /Height tile size/);
  assert.throws(() => readPlacements(new ArrayBuffer(23), 128), /Truncated/);
  const record = new ArrayBuffer(24);
  const view = new DataView(record);
  view.setFloat32(16, 1, true);
  view.setFloat32(0, 128, true);
  assert.throws(() => readPlacements(record, 128), /Invalid ravine placement/);
});

test('Three.js water follows the shared terrain edge and clips dry ground', () => {
  const world = { heightGridSize: 2, cellSizeM: 2, waterM: 1 };
  assert.equal(waterVertices([2, 4, 6, 8], world), null);
  assert.equal(waterVertices([1, 1, 1, 1], world), null);
  const left = waterVertices([-1, -2, 2, 2], world);
  const right = waterVertices([-2, 3, 2, 6], world);
  const edge = (mesh, x) => {
    const points = new Set();
    for (const [i, depth] of mesh.depths.entries()) {
      if (mesh.positions[i * 3] === x) points.add(`${mesh.positions[i * 3 + 2]},${depth}`);
    }
    return [...points].sort();
  };
  assert.deepEqual(edge(left, 2), ['0,3', '1.5,0']);
  assert.deepEqual(edge(left, 2), edge(right, 0));
  for (const mesh of [left, right, waterVertices([1, 0, 2, 1], world)]) {
    assert.ok(mesh.depths.every(depth => depth >= 0));
    for (let i = 0; i < mesh.positions.length; i += 9) {
      const [x0, , z0, x1, , z1, x2, , z2] = mesh.positions.subarray(i, i + 9);
      assert.ok((z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0) > 0);
    }
  }
});
