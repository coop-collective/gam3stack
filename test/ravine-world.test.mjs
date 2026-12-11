import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { adaptiveTerrain, supportsAdaptiveTerrain } from '../skills/vast-world-generation/adapters/threejs/adaptive-terrain.mjs';
import { readFinePlacements, readGroundCover, readHeight, readHorizonPage, readManifest, readMediumPlacements, readPlacements, readSkyline, splitBankShrubs } from '../skills/vast-world-generation/adapters/threejs/format.mjs';
import { keepCardMatrices, pickCloseTrees } from '../skills/vast-world-generation/adapters/threejs/close-foliage.mjs';
import { updateHorizonMask } from '../skills/vast-world-generation/adapters/threejs/horizon-visibility.mjs';
import { horizonWaterVertices, waterVertices } from '../skills/vast-world-generation/adapters/threejs/water.mjs';
import { buildWorldPlan } from '../skills/vast-world-generation/scripts/world-plan.mjs';
import { checkTrails } from '../evals/ravine-density/check-trails.mjs';

const exporter = fileURLToPath(new URL('../skills/vast-world-generation/scripts/build-ravine.mjs', import.meta.url));
const exactBuffer = buffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

test('baked saddle trail grades its full tread and clears stock footprints through every streamed tier', t => {
  if (!ravineCompiler(t)) return;
  const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'gam3-saddle-trail-'));
  t.after(()=>fs.rmSync(scratch,{recursive:true,force:true}));
  const recipe=JSON.parse(fs.readFileSync(new URL('../skills/vast-world-generation/assets/temperate-valley.json',import.meta.url)));
  const planFile=path.join(scratch,'world-plan.json');
  fs.writeFileSync(planFile,JSON.stringify(buildWorldPlan(recipe)));
  const flags=['--skyline-canopy','--canopy-strata','--slope-ground','--woodland-succession',
    '--inset-shelves','--branch-valleys','--highland-benches','--regional-strata'];
  const pack=buildPack(t,1024,'--world-plan',planFile,...flags);
  const stock=buildPack(t,1024,...flags);
  const report=checkTrails(pack.directory,stock.directory);
  assert.deepEqual(pack.manifest.trails.paths[0].waypointsM,[[-432,39],[-384,9],[-358,-19]]);
  assert.equal(report.sharedEdges,112);
  assert.ok(report.cutFill['saddle-trail'].cutM<=4 && report.cutFill['saddle-trail'].fillM<=3.5);
  assert.ok(report.changedHeightVertices>0 && report.coverTexels>0);
  assert.equal(report.changesNearWater,0);
  for (const tier of ['fine','medium','horizon']) {
    assert.ok(report.triangles[tier]>0);
    assert.ok(report.maxGrade[tier]>0 && report.maxGrade[tier]<=.12);
  }
  for (const count of Object.values(report.placements)) assert.ok(count>0);
});

test('baked saddle trail rejects the old creek crossing before publishing any cells', t => {
  if (!ravineCompiler(t)) return;
  const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'gam3-wet-trail-'));
  t.after(()=>fs.rmSync(scratch,{recursive:true,force:true}));
  const recipe=JSON.parse(fs.readFileSync(new URL('../skills/vast-world-generation/assets/temperate-valley.json',import.meta.url)));
  recipe.terrainIntent.places[0].xzM=[-180,-64];
  recipe.terrainIntent.places[1].xzM=[-76,42];
  recipe.terrainIntent.places[2].xzM=[96,100];
  const plan=path.join(scratch,'plan.json'),pack=path.join(scratch,'pack');
  fs.writeFileSync(plan,JSON.stringify(buildWorldPlan(recipe)));
  const run=spawnSync(process.execPath,[exporter,pack,'--world-plan',plan,'--size-m','768'],{cwd:scratch,encoding:'utf8'});
  assert.equal(run.status,1);
  assert.match(run.stderr,/trail earthwork reaches water: saddle-trail/);
  assert.equal(fs.existsSync(pack),false);
});

test('baked saddle trail enforces the earthwork budget before writing terrain', t => {
  if (!ravineCompiler(t)) return;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-trail-budget-'));
  t.after(() => fs.rmSync(scratch, {recursive:true, force:true}));
  const recipe = JSON.parse(fs.readFileSync(new URL('../skills/vast-world-generation/assets/temperate-valley.json', import.meta.url)));
  recipe.terrainIntent.paths[0].maxCutM = 0;
  recipe.terrainIntent.paths[0].maxFillM = 0;
  const plan = path.join(scratch, 'plan.json'), pack = path.join(scratch, 'pack');
  fs.writeFileSync(plan, JSON.stringify(buildWorldPlan(recipe)));
  const run = spawnSync(process.execPath, [exporter, pack, '--world-plan', plan, '--size-m', '1024',
    '--skyline-canopy', '--canopy-strata', '--slope-ground', '--woodland-succession', '--inset-shelves',
    '--branch-valleys', '--highland-benches', '--regional-strata'], {cwd:scratch, encoding:'utf8'});
  assert.equal(run.status, 1);
  assert.match(run.stderr, /trail exceeds maxCutM: saddle-trail requires/);
  assert.equal(fs.existsSync(pack), false);
});

test('turning culls horizon submissions while preserving child ownership', () => {
  const children = [
    { key: '-1,0', crownCount: 3 }, { key: '0,0', crownCount: 4 }, { key: '1,0', crownCount: 5 },
  ];
  const boxes = ['west', 'centre', 'east'];
  const covered = new Set(['0,0']);
  const counts = {};
  assert.equal(updateHorizonMask(children, covered, boxes, { intersectsBox: b => b !== 'east' }, counts), 1);
  assert.deepEqual(counts, { visibleCells: 2, visibleCrowns: 8, drawnCells: 1 });
  assert.equal(updateHorizonMask(children, covered, boxes, { intersectsBox: b => b === 'east' }, counts), 4);
  assert.deepEqual(counts, { visibleCells: 2, visibleCrowns: 8, drawnCells: 1 });
  assert.equal(updateHorizonMask(children, covered, undefined, undefined, counts), 5);
  assert.deepEqual(counts, { visibleCells: 2, visibleCrowns: 8, drawnCells: 2 });

  const checks = [];
  const rejectPage = { intersectsBox(box) { checks.push(box); return false; } };
  assert.equal(updateHorizonMask(children, covered, boxes, rejectPage, counts, 'page'), 0);
  assert.deepEqual(checks, ['page']);
  assert.deepEqual(counts, { visibleCells: 2, visibleCrowns: 8, drawnCells: 0 });
  const seeEast = { intersectsBox: box => box === 'page' || box === 'east' };
  assert.equal(updateHorizonMask(children, covered, boxes, seeEast, counts, 'page'), 4);
  assert.deepEqual(counts, { visibleCells: 2, visibleCrowns: 8, drawnCells: 1 });
});

test('Metal grass workload keeps terrain fixed while selecting complete visible subcell batches', (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-metal-grass-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const directory = path.join(scratch, 'pack');
  const output = path.join(scratch, 'fixture');
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, 'height.r16'), Buffer.alloc(8));
  const placements = [
    [4, 3, 3], [66, 16, 3], [4, 97, 3], [5, 16, 3], [70, 20, 0x0102], [71, 20, 0x0105],
  ];
  const bytes = Buffer.alloc(placements.length * 24);
  for (const [i, [x, z, kind]] of placements.entries()) {
    bytes.writeFloatLE(x, i * 24);
    bytes.writeFloatLE(z, i * 24 + 8);
    bytes.writeFloatLE(1, i * 24 + 16);
    bytes.writeUInt32LE(kind, i * 24 + 20);
  }
  fs.writeFileSync(path.join(directory, 'fine.instances'), bytes);
  const name = 'Creek and understory';
  fs.writeFileSync(path.join(directory, 'world.json'), JSON.stringify({
    format: 'gam3-ravine-v1', cellSizeM: 128, heightGridSize: 2, terrainMinM: 0, terrainMaxM: 100,
    shrubVariants: 'bank-v1', vineVariants: 'ivy-v1',
    cells: [{ x: 0, z: 0, height: 'height.r16', objects: 'fine.instances', proxy: 'unused.proxy' }],
    views: [{ name, eye: [65, 1, -14], target: [65, 1, 30] }],
  }));
  const prepare = fileURLToPath(new URL('../evals/render-workloads/prepare-metal-ravine.mjs', import.meta.url));
  execFileSync(process.execPath, [prepare, '--ground-subcells', directory, output], {
    env: { ...process.env, GAM3_METAL_VIEW: name },
  });
  const { scenes: [{ all, culled, subcells }] } = JSON.parse(fs.readFileSync(path.join(output, 'workload.json')));
  assert.equal(all.instanceCount, 4);
  assert.deepEqual(culled.drawCounts, [4]);
  assert.deepEqual(subcells.drawCounts, [1, 1]);
  assert.equal(subcells.indices, culled.indices);
  const instances = fs.readFileSync(path.join(output, subcells.instances));
  assert.deepEqual([0, 20].map(i => `${instances.readFloatLE(i)},${instances.readFloatLE(i + 8)}`).sort(), ['4,97', '66,16']);
});

test('close foliage respects planted height, the retained range and a stable cap', () => {
  const layer = (trees, shown = []) => ({ poses: new Float32Array(trees.flat()), shown: new Set(shown) });
  const west = { x: -1, z: 0, layers: new Map([[0, layer([[127, 0, 0, 0, 1]])]]) };
  const east = { x: 0, z: 0, layers: new Map([
    [0, layer([[1, 0, 0, 0, 1], [0, 50, 0, 0, 1]])],
    [1, layer([[0, 0, 21, 0, 1]], [0])],
  ]) };
  const near = { cellSizeM: 128, enterM: 18, exitM: 23, limit: 3 };
  const at = { x: 0, y: 8, z: 0 };
  const picked = pickCloseTrees(at, [east, west], near);
  assert.deepEqual(picked.map(({ tile, slot, index }) => [tile.x, slot, index]), [[-1, 0, 0], [0, 0, 0], [0, 1, 0]]);
  assert.deepEqual(pickCloseTrees(at, [west, east], { ...near, limit: 1 }), picked.slice(0, 1));
  east.layers.get(1).shown.clear();
  assert.equal(pickCloseTrees(at, [east, west], near).length, 2);
  assert.equal(pickCloseTrees({ ...at, y: 100 }, [west, east], near).length, 0);
});

test('compacting card matrices leaves one representation for each selected tree', () => {
  const original = Float32Array.from({ length: 64 }, (_, i) => i);
  const active = original.slice();
  const count = keepCardMatrices(original, active, [0, 2]);
  assert.equal(count, 2);
  assert.deepEqual([...active.subarray(0, count * 16)], [...original.subarray(16, 32), ...original.subarray(48)]);
  assert.equal(keepCardMatrices(original, active, []), 4);
  assert.deepEqual(active, original);
});

function ravineCompiler(t) {
  const candidates = process.env.CXX ? [process.env.CXX] : ['clang++', 'g++', 'c++'];
  const compiler = candidates.find(name => spawnSync(name, ['--version']).status === 0);
  if (compiler) return compiler;
  if (process.env.CXX) assert.fail(`CXX could not be run: ${process.env.CXX}`);
  t.skip('requires a C++17 compiler; set CXX to its executable');
}

test('adaptive medium terrain keeps one stitched surface and samples its rendered triangles', (t) => {
  const compiler = ravineCompiler(t);
  if (!compiler) return;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-medium-terrain-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const probe = fileURLToPath(new URL('../evals/ravine-density/medium-terrain-probe.cpp', import.meta.url));
  const binary = path.join(scratch, process.platform === 'win32' ? 'probe.exe' : 'probe');
  execFileSync(compiler, ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', '-pedantic', probe, '-o', binary], { cwd: scratch });
  const heightGridSize = 65;
  const manifest = { heightGridSize, cellSizeM: 128, waterM: 44.5, mediumTerrain: 'adaptive-v1' };
  assert.ok(supportsAdaptiveTerrain(manifest));
  assert.ok(!supportsAdaptiveTerrain({ ...manifest, mediumTerrain: 'Adaptive-v1' }));
  assert.ok(!supportsAdaptiveTerrain({ ...manifest, heightGridSize: 64 }));
  const heights = Float32Array.from({ length: heightGridSize ** 2 }, (_, index) =>
    index % heightGridSize + 2 * Math.floor(index / heightGridSize));
  const groups = Array.from({ length: 7 }, () => new Float32Array(0));
  groups[4] = new Float32Array([67, 0, 76, 0, 2]);
  groups[5] = new Float32Array([120, 0, 23, 0, 2.5]);
  for (const refinement of [undefined, [304, 400, 403]]) {
    const args = refinement ? ['refine'] : [];
    const canonical = execFileSync(binary, args, { cwd: scratch, encoding: 'utf8' }).trim().split(/\r?\n/).sort();
    const { positions, faces } = adaptiveTerrain(heights, manifest, groups, refinement);
    const source = index => positions[index * 3 + 2] / 2 * heightGridSize + positions[index * 3] / 2;
    const actual = [];
    for (let i = 0; i < faces.length; i += 3) {
      actual.push(`${source(faces[i])} ${source(faces[i + 1])} ${source(faces[i + 2])}`);
    }
    assert.deepEqual(actual.sort(), canonical);
  }
});

test('medium refinement validates the adaptive cell grid and patch order', () => {
  const cell = { x: 0, z: 0, height: 'cell.r16', objects: 'cell.fine', proxy: 'cell.medium' };
  const manifest = {
    format: 'gam3-ravine-v1', cellSizeM: 128, heightGridSize: 65, terrainMinM: -10, terrainMaxM: 90,
    mediumTerrain: 'adaptive-v1',
  };
  for (const codes of [[], [0, 3, 510], [511]]) {
    const valid = { ...manifest, cells: [{ ...cell, mediumRefinement: codes }] };
    assert.equal(readManifest(valid), valid);
  }
  for (const codes of [null, '0', [true], ['1'], [-1], [512], [1.5], [2, 0], [1, 1], [0, 1]]) {
    assert.throws(() => readManifest({ ...manifest, cells: [{ ...cell, mediumRefinement: codes }] }),
      /Invalid medium terrain refinement for cell 0,0/);
  }
  for (const grid of [{ heightGridSize: 33 }, { cellSizeM: 256 }, { mediumTerrain: undefined }]) {
    const incompatible = { ...manifest, ...grid, cells: [{ ...cell, mediumRefinement: [0] }] };
    assert.throws(() => readManifest(incompatible), /Invalid medium terrain refinement for cell 0,0/);
    assert.equal(readManifest({ ...incompatible, cells: [cell] }).cells[0], cell);
  }
});

function buildPack(t, sizeM, ...features) {
  if (!ravineCompiler(t)) return;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-verify-ravine-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const directory = path.join(scratch, 'StreamingAssets', 'pack');
  const seed = features.includes('--seed') ? [] : ['--seed', '42'];
  execFileSync(process.execPath, [exporter, directory, ...seed, '--size-m', String(sizeM), ...features], {
    cwd: scratch, encoding: 'utf8',
  });
  return { directory, manifest: readManifest(JSON.parse(fs.readFileSync(path.join(directory, 'world.json'), 'utf8'))) };
}

test('skyline pack seed 42 preserves fine heights and stitches partial page boundaries', (t) => {
  const pack = buildPack(t, 768, '--skyline');
  if (!pack) return;
  const { directory, manifest } = pack;
  const bytes = exactBuffer(fs.readFileSync(path.join(directory, manifest.skyline.data)));
  const pages = readSkyline(bytes, manifest);
  const { cellSizeM, heightGridSize, horizon } = manifest;
  const pageSize = cellSizeM * horizon.pageCells;
  const vertices = new Map();
  const fine = new Map(manifest.cells.map(({ x, z, height }) => [
    `${x},${z}`, readHeight(exactBuffer(fs.readFileSync(path.join(directory, height))), manifest),
  ]));
  assert.equal(pages.length, 4);
  for (const { x, z, positions, indices } of pages) {
    const xs = [], zs = [], pageVertices = new Set();
    for (let i = 0; i < positions.length; i += 3) {
      const [lx, h, lz] = positions.subarray(i, i + 3);
      const fineX = lx + x * pageSize, fineZ = lz + z * pageSize;
      const cellX = Math.min(Math.floor(fineX / cellSizeM), 2);
      const cellZ = Math.min(Math.floor(fineZ / cellSizeM), 2);
      const col = (fineX - cellX * cellSizeM) / 2, row = (fineZ - cellZ * cellSizeM) / 2;
      assert.equal(h, fine.get(`${cellX},${cellZ}`)[row * heightGridSize + col]);
      const key = `${fineX},${fineZ}`;
      if (vertices.has(key)) assert.equal(h, vertices.get(key));
      vertices.set(key, h);
      pageVertices.add(`${lx},${lz}`);
      xs.push(lx);
      zs.push(lz);
    }
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    assert.deepEqual([maxX - minX, maxZ - minZ], [384, 384]);
    for (let lx = minX; lx <= maxX; lx += 2) {
      for (const lz of [minZ, maxZ]) assert.ok(pageVertices.has(`${lx},${lz}`));
    }
    for (let lz = minZ; lz <= maxZ; lz += 2) {
      for (const lx of [minX, maxX]) assert.ok(pageVertices.has(`${lx},${lz}`));
    }
    let twiceArea = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.subarray(i, i + 3);
      twiceArea += (zs[b] - zs[a]) * (xs[c] - xs[a]) - (xs[b] - xs[a]) * (zs[c] - zs[a]);
    }
    assert.equal(twiceArea, 2 * 384 ** 2);
  }
  assert.throws(() => readSkyline(bytes.slice(0, -1), manifest), /Invalid skyline page/);
  const corrupt = bytes.slice();
  const wire = new DataView(corrupt);
  const firstIndex = 20 + 6 * wire.getUint16(16, true);
  wire.setUint16(firstIndex, 0xffff, true);
  assert.throws(() => readSkyline(corrupt, manifest), /Invalid skyline index/);
});

test('skyline canopy stands retain parent tops on sparse terrain and validate their page records', (t) => {
  const legacy = buildPack(t, 768, '--skyline');
  if (!legacy) return;
  const result = buildPack(t, 768, '--skyline-canopy');
  const { directory, manifest } = result;
  const load = (folder, file) => exactBuffer(fs.readFileSync(path.join(folder, file)));
  const data = load(directory, manifest.skyline.data);
  const oldData = load(legacy.directory, legacy.manifest.skyline.data);
  const pages = readSkyline(data, manifest);
  assert.deepEqual(manifest, legacy.manifest);
  assert.deepEqual(pages.map(({ stands, ...terrain }) => terrain), readSkyline(oldData, manifest));
  let total = 0;
  for (const page of pages) {
    const { x, z, positions, indices, stands } = page;
    const source = manifest.horizon.pages.find(p => p.x === x && p.z === z);
    const payload = load(directory, source.data);
    assert.deepEqual(payload, load(legacy.directory, source.data));
    const parents = [];
    for (const child of readHorizonPage(payload, manifest, source)) {
      const dx = (child.x - x * 4) * 128, dz = (child.z - z * 4) * 128;
      for (let i = 0; i < child.crowns.length; i += 5) {
        const [px, py, pz, yaw, scale] = child.crowns.subarray(i, i + 5);
        parents.push({ x: dx + px, z: dz + pz, top: py + 10 * scale, yaw });
      }
    }
    for (let i = 0; i < stands.length; i += 6) {
      const [sx, y, sz, yaw, , height] = stands.subarray(i, i + 6);
      const parent = parents.find(p => Math.abs(p.x - sx) < .0001 && Math.abs(p.z - sz) < .0001 && p.yaw === yaw);
      assert.ok(parent, `stand ${x},${z}/${sx},${sz} must have a source crown`);
      assert.ok(Math.abs(y + 10 * height - parent.top) < .0001);
      let ground;
      for (let j = 0; j < indices.length; j += 3) {
        const [a, b, c] = Array.from(indices.subarray(j, j + 3), index => positions.subarray(index * 3, index * 3 + 3));
        const abX = b[0] - a[0], abZ = b[2] - a[2], acX = c[0] - a[0], acZ = c[2] - a[2];
        const area = abX * acZ - abZ * acX;
        const u = ((sx - a[0]) * acZ - (sz - a[2]) * acX) / area;
        const v = (abX * (sz - a[2]) - abZ * (sx - a[0])) / area;
        if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) continue;
        ground = (1 - u - v) * a[1] + u * b[1] + v * c[1];
        break;
      }
      assert.ok(Math.abs(y - ground) < .0001 && y > manifest.waterM + .2);
      total++;
    }
  }
  assert.ok(total > 100 && total <= 144, `seed 42 produced ${total} stands`);

  const wire = new DataView(data);
  const firstCount = 20 + 6 * wire.getUint16(16, true) + 2 * wire.getUint16(18, true);
  assert.ok(wire.getUint32(firstCount, true) >= 2);
  const first = firstCount + 4;
  const invalid = [
    view => view.setUint32(firstCount, 65, true),
    view => view.setFloat32(first, 512, true),
    view => view.setFloat32(first + 4, manifest.terrainMaxM + 1, true),
    view => view.setFloat32(first + 8, -1, true),
    view => view.setFloat32(first + 12, NaN, true),
    view => view.setFloat32(first + 16, 0, true),
    view => view.setFloat32(first + 20, 17, true),
    view => {
      view.setFloat32(first + 24, view.getFloat32(first, true), true);
      view.setFloat32(first + 32, view.getFloat32(first + 8, true), true);
    },
  ];
  for (const corrupt of invalid) {
    const copy = data.slice();
    corrupt(new DataView(copy));
    assert.throws(() => readSkyline(copy, manifest), /Invalid skyline (canopy count|stand)/);
  }
  assert.throws(() => readSkyline(data.slice(0, -1), manifest), /skyline canopy/);
});

test('escarpments at seed 42 add broad relief while preserving creek and terrain seams', (t) => {
  const base = buildPack(t, 768, '--skyline');
  if (!base) return;
  const changed = buildPack(t, 768, '--skyline', '--escarpments');
  const { manifest } = changed;
  assert.equal(manifest.relief, 'escarpments-v2');
  assert.deepEqual(manifest.horizon, base.manifest.horizon);
  const size = manifest.heightGridSize;
  const readTiles = ({ directory, manifest: world }) => new Map(world.cells.map(({ x, z, height }) => [
    `${x},${z}`, readHeight(exactBuffer(fs.readFileSync(path.join(directory, height))), world),
  ]));
  const before = readTiles(base), after = readTiles(changed);
  let raised = 0, lowered = 0, wet = 0;
  for (const { x, z } of manifest.cells) {
    const key = `${x},${z}`;
    const heights = after.get(key), previous = before.get(key);
    for (const [i, y] of heights.entries()) {
      assert.ok(y < manifest.terrainMaxM, `height ceiling at seed 42 cell ${key}`);
      if (y <= manifest.waterM || previous[i] <= manifest.waterM) {
        assert.equal(y, previous[i], `water elevation at seed 42 cell ${key}`);
        wet++;
      }
      if (y - previous[i] > 40) raised++;
      if (previous[i] - y > 25) lowered++;
    }
    const east = after.get(`${x + 1},${z}`);
    const south = after.get(`${x},${z + 1}`);
    for (let i = 0; i < size; i++) {
      if (east) assert.equal(heights[i * size + size - 1], east[i * size]);
      if (south) assert.equal(heights[(size - 1) * size + i], south[i]);
    }
  }
  const samples = after.size * size ** 2;
  assert.ok(wet > 0);
  assert.ok(raised > .12 * samples, `seed 42 raised ${raised}/${samples}`);
  assert.ok(lowered > .02 * samples, `seed 42 lowered ${lowered}/${samples}`);
  const canopyRatio = manifest.counts[0] / base.manifest.counts[0];
  assert.ok(canopyRatio >= .9 && canopyRatio <= 1.2, `seed 42 canopy ratio ${canopyRatio}`);
});

test('karst outcrops keep dry summits in a stitched far skyline', (t) => {
  const flags = ['--skyline', '--ridge-vegetation', '--canopy-strata', '--woodland-succession'];
  const control = buildPack(t, 768, ...flags);
  if (!control) return;
  const candidate = buildPack(t, 768, ...flags, '--karst-outcrops');
  const { manifest } = candidate;
  assert.equal(manifest.karstProfile, 'outcrops-v1');
  const { cellSizeM, heightGridSize: grid, horizon } = manifest;
  const readTiles = ({ directory, manifest }) => new Map(manifest.cells.map(({ x, z, height }) => [
    `${x},${z}`, readHeight(exactBuffer(fs.readFileSync(path.join(directory, height))), manifest),
  ]));
  const before = readTiles(control), after = readTiles(candidate);
  let raised = 0, wet = 0;
  for (const { x, z } of manifest.cells) {
    const key = `${x},${z}`;
    const old = before.get(key), next = after.get(key);
    const east = after.get(`${x + 1},${z}`), north = after.get(`${x},${z + 1}`);
    for (let i = 0; i < grid; i++) {
      if (east) assert.equal(next[i * grid + grid - 1], east[i * grid], `${key} east edge`);
      if (north) assert.equal(next[(grid - 1) * grid + i], north[i], `${key} north edge`);
    }
    for (let i = 0; i < next.length; i++) {
      assert.ok(next[i] < manifest.terrainMaxM, `${key} exceeds the height encoding`);
      if (old[i] <= manifest.waterM || next[i] <= manifest.waterM) {
        assert.equal(next[i], old[i], `${key} wet sample ${i}`);
        wet++;
      }
      if (next[i] - old[i] >= 40) raised++;
    }
  }
  assert.ok(raised >= 200 && wet > 0, `seed 42: ${raised} prominent raised samples and ${wet} wet samples`);

  const readPages = ({ directory, manifest }) => readSkyline(exactBuffer(fs.readFileSync(
    path.join(directory, manifest.skyline.data))), manifest);
  const oldFaces = readPages(control).reduce((total, page) => total + page.indices.length / 3, 0);
  let faces = 0, raisedInteriorVertices = 0;
  const pageM = cellSizeM * horizon.pageCells;
  for (const { x, z, positions, indices } of readPages(candidate)) {
    const vertices = Array.from({ length: positions.length / 3 }, (_, i) => positions.subarray(i * 3, i * 3 + 3));
    const minX = Math.min(...vertices.map(([vx]) => vx)), maxX = Math.max(...vertices.map(([vx]) => vx));
    const minZ = Math.min(...vertices.map(([, , vz]) => vz)), maxZ = Math.max(...vertices.map(([, , vz]) => vz));
    for (const [vx, y, vz] of vertices) {
      const wx = x * pageM + vx, wz = z * pageM + vz;
      const cx = Math.min(2, Math.floor(wx / cellSizeM)), cz = Math.min(2, Math.floor(wz / cellSizeM));
      const key = `${cx},${cz}`, sample = (wz - cz * cellSizeM) / 2 * grid + (wx - cx * cellSizeM) / 2;
      assert.equal(y, after.get(key)[sample], `skyline vertex ${wx},${wz}`);
      if (vx > minX && vx < maxX && vz > minZ && vz < maxZ && (vx % 64 || vz % 64) && y - before.get(key)[sample] > 40)
        raisedInteriorVertices++;
    }
    let twiceArea = 0, borderEdges = 0;
    const edges = new Map();
    for (let i = 0; i < indices.length; i += 3) {
      const triangle = indices.subarray(i, i + 3);
      const [a, b, c] = Array.from(triangle, index => vertices[index]);
      twiceArea += (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      for (let j = 0; j < 3; j++) {
        const p = triangle[j], q = triangle[(j + 1) % 3];
        const low = Math.min(p, q), high = Math.max(p, q);
        const key = low * vertices.length + high;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    for (const [key, uses] of edges) {
      const [ax, , az] = vertices[Math.floor(key / vertices.length)], [bx, , bz] = vertices[key % vertices.length];
      const border = (ax === bx && (ax === minX || ax === maxX)) || (az === bz && (az === minZ || az === maxZ));
      assert.equal(uses, border ? 1 : 2, `skyline edge ${x},${z} ${ax},${az} to ${bx},${bz}`);
      if (border) {
        assert.equal(Math.abs(ax - bx) + Math.abs(az - bz), 2);
        borderEdges++;
      }
    }
    assert.equal(twiceArea, 2 * (maxX - minX) * (maxZ - minZ));
    assert.equal(borderEdges, maxX - minX + maxZ - minZ);
    faces += indices.length / 3;
  }
  assert.ok(faces > oldFaces && raisedInteriorVertices >= 8, `seed 42: ${faces} skyline faces and ${raisedInteriorVertices} retained raised vertices`);
});

test('inset shelves shape dry cliff faces and retain the existing summits', (t) => {
  const flags = ['--skyline-canopy', '--canopy-strata', '--woodland-succession'];
  const control = buildPack(t, 768, ...flags, '--fractured-outcrops');
  if (!control) return;
  const candidate = buildPack(t, 768, ...flags, '--inset-shelves');
  assert.equal(candidate.manifest.karstFractures, control.manifest.karstFractures);
  assert.equal(candidate.manifest.karstShelves, 'inset-v1');
  assert.equal(control.manifest.karstShelves, undefined);

  const { cellSizeM, heightGridSize: grid, waterM } = candidate.manifest;
  const spacing = cellSizeM / (grid - 1);
  let wet = 0, changed = 0, greatestChange = 0;
  let oldSummit = -Infinity, newSummit = -Infinity;
  for (const { x, z, height } of candidate.manifest.cells) {
    const before = readHeight(exactBuffer(fs.readFileSync(path.join(control.directory, height))), control.manifest);
    const after = readHeight(exactBuffer(fs.readFileSync(path.join(candidate.directory, height))), candidate.manifest);
    for (let i = 0; i < after.length; i++) {
      if (Math.min(before[i], after[i]) <= waterM) {
        assert.equal(after[i], before[i], `seed 42: wet terrain changed in cell ${x},${z} at sample ${i}`);
        wet++;
      }
      const wx = x * cellSizeM + (i % grid) * spacing;
      const wz = z * cellSizeM + Math.floor(i / grid) * spacing;
      if (wx < -334 || wx > -125 || wz < -240 || wz > -92) continue;
      oldSummit = Math.max(oldSummit, before[i]);
      newSummit = Math.max(newSummit, after[i]);
      greatestChange = Math.max(greatestChange, Math.abs(after[i] - before[i]));
      if (after[i] !== before[i]) changed++;
    }
  }
  assert.ok(wet > 0, 'seed 42: the fixture must exercise the creek');
  assert.ok(changed > 100 && greatestChange <= 13, `seed 42: ${changed} western changes up to ${greatestChange} m`);
  assert.equal(newSummit, oldSummit, 'seed 42: western summit altitude changed');
});

test('branch valleys cut dry uplands and preserve the creek corridor across terrain tiers', (t) => {
  const flags = ['--skyline-canopy', '--canopy-strata', '--woodland-succession', '--inset-shelves'];
  const control = buildPack(t, 1536, ...flags);
  if (!control) return;
  const candidate = buildPack(t, 1536, ...flags, '--branch-valleys');
  const { cellSizeM, heightGridSize: grid, waterM, cells, horizon } = candidate.manifest;
  assert.equal(candidate.manifest.branchValleys, 'incised-v1');
  assert.equal(control.manifest.branchValleys, undefined);

  const bytes = (pack, file) => fs.readFileSync(path.join(pack.directory, file));
  const heights = new Map();
  const spacing = cellSizeM / (grid - 1);
  let greatestCut = 0;
  for (const { x, z, height, objects, proxy } of cells) {
    const before = readHeight(exactBuffer(bytes(control, height)), control.manifest);
    const after = readHeight(exactBuffer(bytes(candidate, height)), candidate.manifest);
    heights.set(`${x},${z}`, after);
    for (let i = 0; i < after.length; i++) {
      const wx = x * cellSizeM + (i % grid) * spacing;
      if (Math.abs(wx) <= 580 || Math.min(before[i], after[i]) <= waterM) {
        assert.equal(after[i], before[i], `seed 42: protected ground changed at ${x},${z}/${i}`);
      }
      assert.ok(after[i] <= before[i], `seed 42: cut raised terrain at ${x},${z}/${i}`);
      greatestCut = Math.max(greatestCut, before[i] - after[i]);
    }
    if (Math.max(Math.abs(x), Math.abs(x + 1)) * cellSizeM <= 512) {
      for (const file of [height, objects, proxy]) {
        assert.deepEqual(bytes(candidate, file), bytes(control, file), file);
      }
    }
  }
  assert.ok(greatestCut >= 8, `seed 42: expected an upland cut, got ${greatestCut} m`);
  for (const { x, z } of cells) {
    const tile = heights.get(`${x},${z}`);
    const east = heights.get(`${x + 1},${z}`);
    const north = heights.get(`${x},${z + 1}`);
    if (east) for (let row = 0; row < grid; row++) assert.equal(tile[row * grid + grid - 1], east[row * grid]);
    if (north) assert.deepEqual(tile.subarray(-grid), north.subarray(0, grid));
  }
  for (const page of horizon.pages.filter(({ x }) => x === -1 || x === 0)) {
    assert.deepEqual(bytes(candidate, page.data), bytes(control, page.data), page.data);
  }
});

test('inset shelves keep a supported crest crown visible on both terrain tiers', (t) => {
  const compiler = ravineCompiler(t);
  if (!compiler) return;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-inset-crown-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const probe = fileURLToPath(new URL('../evals/ravine-density/inset-crown-probe.cpp', import.meta.url));
  const binary = path.join(scratch, process.platform === 'win32' ? 'probe.exe' : 'probe');
  execFileSync(compiler, ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', '-pedantic', probe, '-o', binary], { cwd: scratch });
  execFileSync(binary, [], { cwd: scratch, stdio: 'pipe' });
});

test('widening terrain height encoding preserves medium crown seating on an unchanged ledge', (t) => {
  const compiler = ravineCompiler(t);
  if (!compiler) return;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-crown-contact-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const source = fileURLToPath(new URL('../evals/ravine-density/medium-crown-contact-probe.cpp', import.meta.url));
  const program = path.join(scratch, process.platform === 'win32' ? 'probe.exe' : 'probe');
  execFileSync(compiler, ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', '-pedantic', source, '-o', program], { cwd: scratch });
  execFileSync(program, [], { cwd: scratch, stdio: 'pipe' });
});

test('medium canopy cards turn to reach the soil on a planted highland bench', (t) => {
  const compiler = ravineCompiler(t);
  if (!compiler) return;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-bench-contact-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const source = fileURLToPath(new URL('../evals/ravine-density/medium-bench-card-probe.cpp', import.meta.url));
  const program = path.join(scratch, process.platform === 'win32' ? 'probe.exe' : 'probe');
  execFileSync(compiler, ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', '-pedantic', source, '-o', program], { cwd: scratch });
  execFileSync(program, [], { cwd: scratch, stdio: 'pipe' });
});

test('highland ridges extend every terrain tier and keep the creek wet or dry at the same points', (t) => {
  const flags = ['--skyline-canopy', '--canopy-strata', '--woodland-succession', '--inset-shelves', '--branch-valleys'];
  const stock = buildPack(t, 512, ...flags);
  if (!stock) return;
  const candidate = buildPack(t, 3072, ...flags, '--highland-ridges');
  const { manifest, directory } = candidate;
  const { waterM, cellSizeM, heightGridSize: grid, horizon } = manifest;
  const wetBoundary = ({ terrainMinM: low, terrainMaxM: high }) => {
    const step = (high - low) / 65535;
    return low + (Math.floor((waterM - low) / step) + .5) * step;
  };
  assert.equal(manifest.highlandRidges, 'supported-v1');
  assert.ok(Math.abs(wetBoundary(stock.manifest) - wetBoundary(manifest)) < 1e-10);

  const heightFile = (folder, file) => exactBuffer(fs.readFileSync(path.join(folder, file)));
  const heights = new Map(manifest.cells.map(({ x, z, height }) => [
    `${x},${z}`, readHeight(heightFile(directory, height), manifest),
  ]));
  let wet = 0;
  for (const { x, z, height } of stock.manifest.cells) {
    const before = readHeight(heightFile(stock.directory, height), stock.manifest);
    const after = heights.get(`${x},${z}`);
    for (let i = 0; i < before.length; i++) {
      assert.ok(Math.abs(before[i] - after[i]) < .0075, `seed 42: creek height at ${x},${z}/${i}`);
      assert.equal(after[i] <= waterM, before[i] <= waterM, `seed 42: wet classification at ${x},${z}/${i}`);
      if (before[i] <= waterM) wet++;
    }
  }
  assert.ok(wet > 0, 'seed 42: expected wet creek terrain in the fixture');

  let highestHorizon = -Infinity, highestSkyline = -Infinity;
  const step = cellSizeM / (grid - 1);
  for (const page of horizon.pages) {
    for (const child of readHorizonPage(heightFile(directory, page.data), manifest, page)) {
      const fine = heights.get(`${child.x},${child.z}`);
      for (const [i, [x, z]] of horizon.vertices.entries()) {
        assert.equal(child.heights[i], fine[z / step * grid + x / step]);
        highestHorizon = Math.max(highestHorizon, child.heights[i]);
      }
    }
  }
  for (const { positions } of readSkyline(heightFile(directory, manifest.skyline.data), manifest)) {
    for (let i = 1; i < positions.length; i += 3) highestSkyline = Math.max(highestSkyline, positions[i]);
  }
  assert.ok(highestHorizon > 360, `seed 42: expected a highland crest in horizon terrain, got ${highestHorizon} m`);
  assert.ok(highestSkyline > 360, `seed 42: expected a highland crest in skyline terrain, got ${highestSkyline} m`);
});

test('highland benches establish more rooted canopy on a steep slope', (t) => {
  const seed = '75';
  const flags = ['--seed', seed, '--skyline-canopy', '--canopy-strata', '--woodland-succession',
    '--inset-shelves', '--branch-valleys'];
  const baseline = buildPack(t, 1792, ...flags, '--highland-ridges');
  if (!baseline) return;
  const shelves = buildPack(t, 1792, ...flags, '--highland-benches');
  const { manifest } = shelves;
  const { cellSizeM, heightGridSize: grid, waterM } = manifest;
  const step = cellSizeM / (grid - 1);
  assert.equal(baseline.manifest.highlandBenches, undefined);
  assert.equal(manifest.highlandBenches, 'shelves-v1');
  assert.equal(manifest.highlandRidges, 'supported-v1');
  assert.equal(waterM, baseline.manifest.waterM);

  const read = (pack, file) => exactBuffer(fs.readFileSync(path.join(pack.directory, file)));
  const key = ({ x, z }) => `${x},${z}`;
  const stock = new Map(baseline.manifest.cells.map(cell => [key(cell), cell]));
  const modified = [];
  let highestBefore = -Infinity, highestAfter = -Infinity;
  for (const cell of manifest.cells) {
    const original = stock.get(key(cell));
    const before = readHeight(read(baseline, original.height), baseline.manifest);
    const after = readHeight(read(shelves, cell.height), manifest);
    highestBefore = Math.max(highestBefore, ...before);
    highestAfter = Math.max(highestAfter, ...after);
    if (before.every((height, i) => height === after[i])) continue;

    const location = `seed ${seed}, cell ${key(cell)}`;
    modified.push(key(cell));
    assert.ok(before.every((height, i) => (height <= waterM) === (after[i] <= waterM)), `${location}: creek wetness`);
    const plantedOnShelves = (pack, tile, height) => {
      const [trees] = readFinePlacements(read(pack, tile.objects), pack.manifest).groups;
      let roots = 0;
      const groups = new Set();
      for (let i = 0; i < trees.length; i += 5) {
        const [x, plantedY, z] = trees.subarray(i, i + 3);
        const col = Math.floor(x / step), row = Math.floor(z / step);
        const corner = row * grid + col;
        if (Math.abs(before[corner] - after[corner]) <= 1) continue;
        const u = x / step - col, v = z / step - row;
        const a = height[corner], b = height[corner + 1];
        const c = height[corner + grid], d = height[corner + grid + 1];
        const ground = u + v <= 1 ? a + u * (b - a) + v * (c - a) : d + (1 - u) * (c - d) + (1 - v) * (b - d);
        assert.ok(Math.abs(plantedY - (ground - .15)) < .001, `${location}: rooted canopy at ${x},${z}`);
        groups.add(`${Math.floor(x / 16)},${Math.floor(z / 16)}`);
        roots++;
      }
      return { roots, groups: groups.size };
    };
    const originalCanopy = plantedOnShelves(baseline, original, before);
    const plantedCanopy = plantedOnShelves(shelves, cell, after);
    assert.ok(originalCanopy.roots > 0, `${location}: existing trees in the comparison area`);
    assert.ok(plantedCanopy.roots > originalCanopy.roots, `${location}: more roots on the treated slope`);
    assert.ok(plantedCanopy.groups > originalCanopy.groups, `${location}: canopy grows into more parts of the slope`);
  }
  assert.deepEqual(modified, ['6,5'], `seed ${seed}: only the hillside changes`);
  assert.equal(highestAfter, highestBefore, `seed ${seed}: regional crest elevation`);
});

test('regional strata soften inland ridges and preserve the same cropped terrain and creek', (t) => {
  const compiler = ravineCompiler(t);
  if (!compiler) return;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-regional-strata-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const source = fileURLToPath(new URL('../evals/ravine-density/regional-strata-probe.cpp', import.meta.url));
  const program = path.join(scratch, process.platform === 'win32' ? 'probe.exe' : 'probe');
  execFileSync(compiler, ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', '-pedantic', source, '-o', program], { cwd: scratch });
  execFileSync(program, [], { cwd: scratch, stdio: 'pipe' });
});

function visitKarstCrowns({ directory, manifest }, visit) {
  const { vertices, indices, pages } = manifest.horizon;
  const tileHeights = new Map(manifest.cells.map(({ x, z, height }) => [
    `${x},${z}`, readHeight(exactBuffer(fs.readFileSync(path.join(directory, height))), manifest),
  ]));
  const triangles = [];
  for (let i = 0; i < indices.length; i += 3) triangles.push(indices.slice(i, i + 3));
  const horizonHeight = (heights, x, z) => {
    for (const [a, b, c] of triangles) {
      const [ax, az] = vertices[a], [bx, bz] = vertices[b], [cx, cz] = vertices[c];
      const area = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / area;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / area;
      const w = 1 - u - v;
      if (Math.min(u, v, w) >= -1e-8) return u * heights[a] + v * heights[b] + w * heights[c];
    }
    assert.fail(`no horizon triangle at ${x},${z}`);
  };
  const fineHeight = (native, x, z) => {
    const col = Math.floor(x / 2), row = Math.floor(z / 2);
    const u = x / 2 - col, v = z / 2 - row;
    const j = row * manifest.heightGridSize + col;
    const a = native[j], b = native[j + 1], c = native[j + manifest.heightGridSize], d = native[j + manifest.heightGridSize + 1];
    return u + v <= 1 ? a + u * (b - a) + v * (c - a) : d + (1 - u) * (c - d) + (1 - v) * (b - d);
  };
  for (const page of pages) {
    const data = exactBuffer(fs.readFileSync(path.join(directory, page.data)));
    for (const { key, crowns, heights } of readHorizonPage(data, manifest, page)) {
      const native = tileHeights.get(key);
      const horizonAt = (x, z) => horizonHeight(heights, x, z);
      const fineAt = (x, z) => fineHeight(native, x, z);
      for (let i = 0; i < crowns.length; i += 5) {
        visit(key, crowns.subarray(i, i + 5), horizonAt, fineAt);
      }
    }
  }
}

test('karst crowns clear both terrain tiers and seat the exposed starter stem at seed 17', (t) => {
  const pack = buildPack(t, 768, '--seed', '17', '--skyline', '--canopy-strata', '--woodland-succession', '--karst-outcrops');
  if (!pack) return;
  let checked = 0;
  let checkedStem = false;
  visitKarstCrowns(pack, (key, [x, y, z, yaw, scale], horizonAt, fineAt) => {
    const top = y + 10 * scale;
    assert.ok(top - Math.max(horizonAt(x, z), fineAt(x, z)) > 2,
      `seed 17: buried crown at cell ${key}, local position ${x},${z}`);
    if (key === '1,0' && x < 32 && z >= 96) {
      // This opaque texel on the starter stem was 15.5 m above the horizon surface.
      const dx = -.72373, dz = -1.49368;
      const footX = x + scale * (dx * Math.cos(yaw) + dz * Math.sin(yaw));
      const footZ = z + scale * (dz * Math.cos(yaw) - dx * Math.sin(yaw));
      const footY = y + .03906 * scale;
      assert.ok(footY <= horizonAt(footX, footZ) - .25, 'seed 17: the stem reaches the horizon terrain');
      assert.ok(footY <= fineAt(footX, footZ) - .1, 'seed 17: the stem reaches the fine terrain');
      assert.ok(Math.abs(top - 212.16753) < .002, 'seed 17: the stem correction preserves the treetop elevation');
      checkedStem = true;
    }
    checked++;
  });
  assert.ok(checkedStem);
  assert.ok(checked >= 500);
});

test('fractured outcrops keep previously buried crown groups visible', (t) => {
  for (const { seed, cell, col, row } of [
    { seed: '19', cell: '2,-2', col: 0, row: 2 },
    { seed: '24', cell: '-2,-2', col: 2, row: 0 },
  ]) {
    const pack = buildPack(t, 768, '--seed', seed, '--skyline-canopy', '--canopy-strata',
      '--woodland-succession', '--fractured-outcrops');
    if (!pack) return;
    const { manifest } = pack;
    assert.equal(manifest.karstFractures, 'joints-v1', `seed ${seed}`);
    assert.equal(manifest.karstProfile, 'outcrops-v1', `seed ${seed}`);
    let found = false;
    visitKarstCrowns(pack, (key, [x, y, z, , scale], horizonAt, fineAt) => {
      const clearance = y + 10 * scale - Math.max(horizonAt(x, z), fineAt(x, z));
      assert.ok(clearance > 0, `seed ${seed}: buried crown at cell ${key}, local position ${x},${z}`);
      if (key === cell && Math.floor(x / 32) === col && Math.floor(z / 32) === row) found = true;
    });
    assert.ok(found, `seed ${seed}: expected a crown in cell ${cell}, group (${col},${row})`);
  }
});

test('fractured outcrops keep or improve canopy exposure when a crown pivot is buried', (t) => {
  for (const { seed, cell, col, row, moved } of [
    { seed: '126', cell: '1,-3', col: 2, row: 0, moved: false },
    { seed: '158', cell: '-1,-1', col: 3, row: 2, moved: true },
  ]) {
    const pack = buildPack(t, 768, '--seed', seed, '--skyline-canopy', '--canopy-strata',
      '--woodland-succession', '--fractured-outcrops');
    if (!pack) return;
    const { cellSizeM } = pack.manifest;
    const fixture = `seed ${seed}, cell ${cell}, group (${col},${row})`;
    let found = false;
    visitKarstCrowns(pack, (key, [x, y, z, , scale], horizonAt, fineAt) => {
      if (key !== cell || Math.floor(x / 32) !== col || Math.floor(z / 32) !== row) return;
      found = true;
      // The first original crown exposes five sides, and its proposed move
      // exposes only three. The second move improves exposure from two to five.
      let exposed = 0;
      for (const dz of [-1, 0, 1]) {
        for (const dx of [-1, 0, 1]) {
          if (dx === 0 && dz === 0) continue;
          const reach = 3.6 * scale / Math.hypot(dx, dz);
          const px = x + dx * reach, pz = z + dz * reach;
          if (px < 0 || px > cellSizeM || pz < 0 || pz > cellSizeM) continue;
          if (y + 7.5 * scale > Math.max(horizonAt(px, pz), fineAt(px, pz))) exposed++;
        }
      }
      assert.ok(exposed >= 5, `${fixture}: only ${exposed} exposed sides`);
      if (moved) assert.ok(y + 10 * scale > Math.max(horizonAt(x, z), fineAt(x, z)), `${fixture}: crown is buried`);
    });
    assert.ok(found, `${fixture}: expected a crown`);
  }
});

test('canopy strata retain rooted tops through both proxy tiers at seed 42', (t) => {
  const base = buildPack(t, 768, '--skyline', '--escarpments');
  if (!base) return;
  const variant = buildPack(t, 768, '--skyline', '--escarpments', '--canopy-strata');
  const { directory, manifest } = variant;
  assert.equal(manifest.canopyProfile, 'strata-v1');
  assert.deepEqual(manifest.counts, base.manifest.counts);
  const cellCrowns = new Map();
  let fineEmergents = 0, mediumEmergents = 0, horizonEmergents = 0;
  const poses = (packed, height) => Array.from({ length: packed.length / 5 }, (_, index) => {
    const [x, y, z, , scale] = packed.subarray(5 * index, 5 * index + 5);
    return { x, y, z, scale, top: y + scale * height };
  });
  const group = (pose, metres) => `${Math.floor(pose.x / metres)},${Math.floor(pose.z / metres)}`;
  const tallest = (values, metres) => {
    const result = new Map();
    for (const pose of values) {
      const key = group(pose, metres);
      if (!result.has(key) || result.get(key).top < pose.top) result.set(key, pose);
    }
    return result;
  };
  for (const cell of manifest.cells) {
    const id = `seed 42 cell ${cell.x},${cell.z}`;
    const original = fs.readFileSync(path.join(base.directory, cell.objects));
    const updated = fs.readFileSync(path.join(directory, cell.objects));
    assert.equal(original.length, updated.length, id);
    const fine = poses(readFinePlacements(exactBuffer(updated), manifest).groups[0], 12);
    for (let offset = 0; offset < updated.length; offset += 24) {
      if (updated.readUInt32LE(offset + 20) === 0) updated.writeUInt32LE(original.readUInt32LE(offset + 16), offset + 16);
    }
    assert.ok(updated.equals(original), `${id}: fine anchors and auxiliary layers moved`);
    const emergents = fine.filter(pose => pose.scale >= 2.18);
    assert.equal(new Set(emergents.map(pose => group(pose, 32))).size, emergents.length, id);
    fineEmergents += emergents.length;
    const fineTops = tallest(fine, 16);
    const medium = poses(readMediumPlacements(
      exactBuffer(fs.readFileSync(path.join(directory, cell.proxy))), manifest,
    ).groups[6], 10);
    assert.equal(medium.length, fineTops.size, id);
    for (const crown of medium) {
      const source = fineTops.get(group(crown, 16));
      assert.ok(crown.top <= Math.max(source.top, crown.y + 4.5) + .001, id);
      if (source.scale < 2.18) continue;
      mediumEmergents++;
      assert.deepEqual([crown.x, crown.y, crown.z], [source.x, source.y, source.z], id);
      assert.ok(Math.abs(crown.top - source.top) < .001, id);
    }
    cellCrowns.set(`${cell.x},${cell.z}`, tallest(medium, 32));
  }
  for (const page of manifest.horizon.pages) {
    const children = readHorizonPage(exactBuffer(fs.readFileSync(path.join(directory, page.data))), manifest, page);
    for (const child of children) {
      const source = cellCrowns.get(child.key);
      const crowns = poses(child.crowns, 10);
      assert.equal(crowns.length, source.size);
      for (const crown of crowns) {
        const parent = source.get(group(crown, 32));
        assert.ok(crown.top <= parent.top + .001);
        if (parent.scale <= 2.6) continue;
        horizonEmergents++;
        assert.deepEqual([crown.x, crown.z], [parent.x, parent.z]);
        assert.ok(Math.abs(crown.top - parent.top) < .001);
      }
    }
  }
  assert.ok(fineEmergents > 0 && fineEmergents < manifest.counts[0] * .05);
  assert.ok(mediumEmergents > 0 && horizonEmergents > 0);
});

test('medium foliage retains planted lower layers, cliff colonies and bounded canopy height', (t) => {
  const result = buildPack(t, 512, '--medium-foliage');
  if (!result) return;
  const { directory, manifest } = result;
  assert.equal(manifest.mediumTerrain, 'adaptive-v1');
  const totals = { 1:0, 2:0, 4:0, 5:0 };
  let ledgeFerns = 0;
  let bankCoverageM2 = 0;
  const placementKeys = group => {
    const keys = new Set();
    for (let i = 0; i < group.length; i += 5) keys.add(group.subarray(i, i + 5).join(','));
    return keys;
  };
  const groupKey = (x, z) => `${Math.floor(x / 16)},${Math.floor(z / 16)}`;

  for (const cell of manifest.cells) {
    const fine = readPlacements(exactBuffer(fs.readFileSync(path.join(directory, cell.objects))), manifest.cellSizeM);
    const medium = readPlacements(exactBuffer(fs.readFileSync(path.join(directory, cell.proxy))), manifest.cellSizeM);
    const label = `seed 42 at ${cell.x},${cell.z}`;
    assert.ok([0, 3].every(slot => medium[slot].length === 0), `${label}: unexpected medium layer`);
    assert.deepEqual(cell.counts, fine.map((group, slot) => (slot === 6 ? medium[6] : group).length / 5));

    const rockCount = medium[4].length / 5;
    const limits = { 1:32, 2:8 + 8 * rockCount, 4:6, 5:5 * rockCount };
    for (const slot of [1, 2, 4, 5]) {
      const lower = placementKeys(medium[slot]);
      const originals = placementKeys(fine[slot]);
      const count = medium[slot].length / 5;
      assert.ok(lower.size === count && count <= limits[slot], `${label}: duplicate or excessive placement`);
      for (const placement of lower) assert.ok(originals.has(placement), `${label}: moved medium instance`);
      totals[slot] += count;
    }
    for (let i = 0; i < medium[5].length; i += 5) {
      const [x, y, z, yaw, scale] = medium[5].subarray(i, i + 5);
      const east = Math.sin(yaw), north = Math.cos(yaw);
      const rootX = x + scale * (.015 * north - .744 * east);
      const rootY = y + 1.782 * scale;
      const rootZ = z - scale * (.015 * east + .744 * north);
      assert.ok(supportingRockScale(medium[4], rootX, rootY + .028 * scale, rootZ),
        `${label}: medium vine must retain its supporting rock`);
    }

    const tile = readHeight(exactBuffer(fs.readFileSync(path.join(directory, cell.height))), manifest);
    const raisedFerns = (plants) => {
      const rooted = new Set();
      for (let i = 0; i < plants.length; i += 5) {
        const [x, y, z, , scale] = plants.subarray(i, i + 5);
        if (y <= surfaceHeight(tile, manifest, x, z)) continue;
        assert.ok(supportingRockScale(medium[4], x, y + .04 * scale, z, rockTop),
          `${label}: a raised fern needs a socket on a retained rock`);
        rooted.add(plants.subarray(i, i + 5).join(','));
      }
      return rooted;
    };
    const mediumFerns = raisedFerns(medium[2]);
    assert.deepEqual(mediumFerns, raisedFerns(fine[2]), `${label}: rock plants change through the tier handoff`);
    assert.ok(medium[2].length / 5 - mediumFerns.size <= 8, `${label}: terrain shrubs exceed their medium cap`);
    ledgeFerns += mediumFerns.size;
    const groundFerns = [];
    for (let i = 0; i < medium[2].length; i += 5) {
      const pose = medium[2].subarray(i, i + 5);
      if (!mediumFerns.has(pose.join(','))) groundFerns.push(pose);
    }
    for (let z = 1; z < manifest.cellSizeM; z += 2) {
      for (let x = 1; x < manifest.cellSizeM; x += 2) {
        const aboveWater = surfaceHeight(tile, manifest, x, z) - manifest.waterM;
        if (aboveWater <= 0 || aboveWater > 4) continue;
        if (groundFerns.some(([px, , pz, , scale]) => (x - px) ** 2 + (z - pz) ** 2 <= (1.22 * scale) ** 2)) {
          bankCoverageM2 += 4;
        }
      }
    }

    const crowns = new Map();
    for (let i = 0; i < fine[0].length; i += 5) {
      const [x, y, z, , scale] = fine[0].subarray(i, i + 5);
      const key = groupKey(x, z);
      crowns.set(key, Math.max(crowns.get(key) ?? -Infinity, y + 12 * scale));
    }
    for (let i = 0; i < medium[6].length; i += 5) {
      const [x, y, z, , scale] = medium[6].subarray(i, i + 5);
      const sourceTop = crowns.get(groupKey(x, z));
      // A minimum-sized proxy is 4.5 m tall. Allow float rounding of the
      // planted position and scale when comparing against the source top.
      assert.ok(Number.isFinite(sourceTop) && y + 10 * scale <= Math.max(sourceTop, y + 4.5) + .002,
        `${label}: medium canopy rises above its source group`);
    }
  }

  assert.ok(Object.values(totals).every(total => total > 0), 'seed 42: the medium tier should retain understory and cliff colonies');
  assert.ok(ledgeFerns > 0, 'seed 42: projecting ledges should carry fern crowns');
  assert.ok(bankCoverageM2 >= 850, `seed 42: expected medium fern cover on the low bank, got ${bankCoverageM2} m²`);
  const measure = fileURLToPath(new URL('../skills/vast-world-generation/scripts/measure-ravine.mjs', import.meta.url));
  const { reports: [density] } = JSON.parse(execFileSync(process.execPath, [measure, directory], { encoding:'utf8' }));
  assert.deepEqual(['subcanopy', 'shrub'].map(layer => density.regions.all.mediumUnderstory[layer].placements), [totals[1], totals[2]]);
  assert.deepEqual(density.mediumCliff, { rock:totals[4], vine:totals[5] });
});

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

test('cliff moss atlas maps to high sloping terrain independently of the meadow atlas', (t) => {
  const result = buildPack(t, 512, '--moss-cliffs');
  if (!result) return;
  const { manifest, directory } = result;
  const moss = manifest.mossCover;
  assert.deepEqual(moss, { file: 'moss-cover.r8', size: 256, originM: [-256,-256], texelM: 2 });
  assert.equal(manifest.groundCover.texelM, 4);
  const bytes = file => exactBuffer(fs.readFileSync(path.join(directory, file)));
  const cover = readGroundCover(bytes(moss.file), moss);
  let occupied = 0, dense = 0;
  for (const cell of manifest.cells) {
    const grid = readHeight(bytes(cell.height), manifest);
    const tileX = (cell.x * manifest.cellSizeM - moss.originM[0]) / moss.texelM;
    const tileZ = (cell.z * manifest.cellSizeM - moss.originM[1]) / moss.texelM;
    const steps = manifest.heightGridSize - 1;
    for (let row = 0; row < steps; row++) {
      for (let col = 0; col < steps; col++) {
        const value = cover[(tileZ + row) * moss.size + tileX + col];
        if (!value) continue;
        const label = `seed 42, cell ${cell.x},${cell.z}, texel ${col},${row}`;
        const k = row * manifest.heightGridSize + col;
        const slope = Math.hypot(grid[k+1] - grid[k], grid[k+manifest.heightGridSize] - grid[k]) / 2;
        const height = surfaceHeight(grid, manifest, 2*col + 1, 2*row + 1);
        assert.ok(slope >= .819 && height > manifest.waterM + 3.999, label);
        occupied++;
        if (value >= 128) dense++;
      }
    }
  }
  assert.ok(occupied >= 300 && dense >= 120, `seed 42: found ${occupied} populated and ${dense} dense moss texels`);
  assert.ok(cover.includes(0) && cover.includes(255));
  for (const invalid of [null, { ...moss, file: '../moss-cover.r8' }, { ...moss, size: 2049 }]) {
    assert.throws(() => readManifest({ ...manifest, mossCover: invalid }), /Invalid ravine moss-cover atlas/);
  }
});

test('ridge vegetation reaches dry upland faces without changing terrain', (t) => {
  const base = buildPack(t, 768, '--skyline', '--escarpments', '--canopy-strata');
  if (!base) return;
  const candidate = buildPack(t, 768, '--skyline', '--ridge-vegetation', '--canopy-strata');
  const { directory, manifest } = candidate;
  assert.equal(manifest.ridgeVegetation, 'strata-v1');
  assert.deepEqual(manifest.mossCover, base.manifest.mossCover);
  assert.deepEqual(manifest.horizon, base.manifest.horizon);
  const file = (pack, name) => fs.readFileSync(path.join(pack.directory, name));
  assert.ok(file(base, manifest.skyline.data).equals(file(candidate, manifest.skyline.data)));
  const moss = manifest.mossCover;
  const oldMask = file(base, moss.file), mask = file(candidate, moss.file);
  const steps = manifest.heightGridSize - 1;
  let newMoss = 0, newIvy = 0;
  for (const cell of manifest.cells) {
    const label = `seed 42 cell ${cell.x},${cell.z}`;
    const heights = file(candidate, cell.height);
    assert.ok(heights.equals(file(base, cell.height)), `${label}: terrain changed`);
    const grid = readHeight(exactBuffer(heights), manifest);
    const x0 = cell.x * manifest.cellSizeM, z0 = cell.z * manifest.cellSizeM;
    const tileX = (x0 - moss.originM[0]) / moss.texelM, tileZ = (z0 - moss.originM[1]) / moss.texelM;
    for (let z = 0; z < steps; z++) {
      for (let x = 0; x < steps; x++) {
        const i = (tileZ + z) * moss.size + tileX + x;
        if (mask[i] <= oldMask[i]) continue;
        const k = z * manifest.heightGridSize + x;
        const slope = Math.hypot(grid[k + 1] - grid[k], grid[k + manifest.heightGridSize] - grid[k]) / 2;
        assert.ok(slope >= .819 && surfaceHeight(grid, manifest, 2*x + 1, 2*z + 1) > manifest.waterM + 3.999, label);
        if (Math.abs(x0 + 2*x + 1) >= 128) newMoss++;
      }
    }
    const { ivy: original } = readFinePlacements(exactBuffer(file(base, cell.objects)), base.manifest);
    const { ivy } = readFinePlacements(exactBuffer(file(candidate, cell.objects)), manifest);
    const anchors = new Set();
    for (let i = 0; i < original.length; i += 5) anchors.add(original.subarray(i, i + 5).join(','));
    for (let i = 0; i < ivy.length; i += 5) {
      const pose = ivy.subarray(i, i + 5);
      const [x, y, z, , scale] = pose;
      if (Math.abs(x0 + x) < 128 || anchors.has(pose.join(','))) continue;
      assert.ok(y - surfaceHeight(grid, manifest, x, z) >= .199 * scale, `${label}: ivy toe intersects ground`);
      newIvy++;
    }
  }
  assert.ok(newMoss >= 200 && newIvy >= 20, `seed 42: ${newMoss} new upland moss texels and ${newIvy} rooted ivy shoots`);
});

test('woodland succession redistributes upland understory and retains it in medium cells', (t) => {
  const flags = ['--skyline', '--ridge-vegetation', '--canopy-strata'];
  const base = buildPack(t, 768, ...flags);
  if (!base) return;
  const candidate = buildPack(t, 768, ...flags, '--woodland-succession');
  const { manifest } = candidate;
  assert.equal(manifest.woodlandSuccession, 'woodland-v1');
  const bytes = (pack, name) => fs.readFileSync(path.join(pack.directory, name));
  const compareBytes = name => assert.ok(bytes(base, name).equals(bytes(candidate, name)), `seed 42: ${name} changed`);
  compareBytes(manifest.skyline.data);
  compareBytes(manifest.mossCover.file);
  for (const page of manifest.horizon.pages) compareBytes(page.data);
  const patches = poses => new Set(Array.from({ length: poses.length / 5 }, (_, i) =>
    Math.floor(poses[5 * i] / 32) + 4 * Math.floor(poses[5 * i + 2] / 32)));
  let changedUplandGrass = 0, oldRepresentedShrubPatches = 0, representedShrubPatches = 0;
  for (const cell of manifest.cells) {
    compareBytes(cell.height);
    if (cell.x === -1 || cell.x === 0) {
      compareBytes(cell.objects);
      compareBytes(cell.proxy);
      continue;
    }
    const label = `seed 42 cell ${cell.x},${cell.z}`;
    const read = (pack, file, decoder) => decoder(exactBuffer(bytes(pack, file)), pack.manifest);
    const oldFine = read(base, cell.objects, readFinePlacements), fine = read(candidate, cell.objects, readFinePlacements);
    const oldMid = read(base, cell.proxy, readMediumPlacements), mid = read(candidate, cell.proxy, readMediumPlacements);
    for (const [oldTier, tier, canopy] of [[oldFine, fine, 0], [oldMid, mid, 6]]) {
      for (const slot of [canopy, 4, 5, 7]) assert.deepEqual(tier.groups[slot], oldTier.groups[slot], `${label} slot ${slot}`);
      assert.deepEqual(tier.ivy, oldTier.ivy, `${label} ivy`);
    }
    if (oldFine.groups[3].length !== fine.groups[3].length) changedUplandGrass++;
    const oldShrubPatches = patches(oldFine.groups[2]), shrubPatches = patches(fine.groups[2]);
    oldRepresentedShrubPatches += [...patches(oldMid.groups[2])].filter(patch => oldShrubPatches.has(patch)).length;
    representedShrubPatches += [...patches(mid.groups[2])].filter(patch => shrubPatches.has(patch)).length;
    const grid = readHeight(exactBuffer(bytes(candidate, cell.height)), manifest);
    let ordinaryWoody = 0;
    for (const slot of [1, 2]) {
      const poses = mid.groups[slot];
      for (let i = 0; i < poses.length; i += 5) {
        const [x, y, z] = poses.subarray(i, i + 3);
        if (y <= surfaceHeight(grid, manifest, x, z)) ordinaryWoody++;
      }
    }
    assert.ok(ordinaryWoody <= 40, `${label}: ${ordinaryWoody} ordinary medium woody placements`);
  }
  assert.ok(changedUplandGrass >= 8, `seed 42: only ${changedUplandGrass} upland cells changed grass counts`);
  assert.ok(representedShrubPatches > oldRepresentedShrubPatches,
    `seed 42: ${oldRepresentedShrubPatches} baseline and ${representedShrubPatches} candidate shrub patches represented in medium`);
});

test('medium ground clumps reuse dry fine anchors and enforce the per-patch budget', (t) => {
  const result = buildPack(t, 512, '--ground-cover');
  if (!result) return;
  const { directory, manifest } = result;
  assert.equal(manifest.mediumTerrain, 'adaptive-v1');
  assert.equal(manifest.mediumGround, 'clumps-v1');
  const cover = manifest.groundCover;
  assert.deepEqual(cover, { file: 'ground-cover.r8', size: 128, originM: [-256,-256], texelM: 4 });
  const mask = readGroundCover(exactBuffer(fs.readFileSync(path.join(directory, cover.file))), cover);
  const footprint = new Float64Array(mask.length);
  let clumps = 0;
  for (const cell of manifest.cells) {
    const fine = readPlacements(exactBuffer(fs.readFileSync(path.join(directory, cell.objects))), manifest.cellSizeM);
    const medium = readPlacements(exactBuffer(fs.readFileSync(path.join(directory, cell.proxy))), manifest.cellSizeM);
    for (const [slot, weight] of [[2, .48], [3, .13]]) {
      for (let i = 0; i < fine[slot].length; i += 5) {
        const [x,,z,,scale] = fine[slot].subarray(i, i + 5);
        const ix = Math.floor((cell.x * manifest.cellSizeM + x - cover.originM[0]) / cover.texelM);
        const iz = Math.floor((cell.z * manifest.cellSizeM + z - cover.originM[1]) / cover.texelM);
        footprint[iz * cover.size + ix] += weight * scale ** 2;
      }
    }
    const grass = new Set();
    for (let i = 0; i < fine[3].length; i += 5) grass.add(`${fine[3][i]},${fine[3][i+2]}`);
    const parents = new Map(), children = new Set();
    const patch = (x,z,width) => `${Math.floor(x/width)},${Math.floor(z/width)}`;
    for (let i = 0; i < medium[3].length; i += 5) {
      const [x,y,z,,scale] = medium[3].subarray(i, i + 5);
      const label = `seed 42 at ${cell.x},${cell.z} anchor ${x},${z}`;
      assert.ok(grass.has(`${x},${z}`), `${label}: clump needs an original fine grass anchor`);
      assert.ok(y >= manifest.waterM + .079, `${label}: clump needs a dry root`);
      const reach = Math.hypot(1.95, .38) * scale;
      assert.ok(Math.min(x,z) >= reach - .001 && Math.max(x,z) <= manifest.cellSizeM - reach + .001,
        `${label}: clump leaves its owning tile`);
      const child = patch(x,z,4), parent = patch(x,z,8);
      assert.ok(!children.has(child) && (parents.get(parent) ?? 0) < 2, `${label}: clump budget exceeded`);
      children.add(child);
      parents.set(parent, (parents.get(parent) ?? 0) + 1);
      clumps++;
    }
    assert.equal(cell.counts[3], fine[3].length / 5);
  }
  assert.ok(clumps >= 850, `seed 42: expected distributed medium ground cover, got ${clumps} clumps`);
  for (let i = 0; i < mask.length; i++) {
    const density = footprint[i] / cover.texelM ** 2;
    const blend = Math.max(0, Math.min(1, (density - .025) / .2));
    const expected = Math.round(255 * blend ** 2 * (3 - 2 * blend));
    assert.ok(Math.abs(mask[i] - expected) <= 1, `Cover texel ${i} is out of register with fine vegetation`);
  }
  assert.ok(mask.includes(0) && mask.includes(255));
  const measure = fileURLToPath(new URL('../skills/vast-world-generation/scripts/measure-ravine.mjs', import.meta.url));
  const { reports: [density] } = JSON.parse(execFileSync(process.execPath, [measure, directory], { encoding:'utf8' }));
  assert.equal(density.regions.all.mediumGround.placements, clumps);
  assert.ok(density.regions.creekBank.mediumGround.placements > 0);
});

test('slope ground fits more of the ravine with bounded, signed pitch records', (t) => {
  const result = buildPack(t, 512, '--slope-ground');
  if (!result) return;
  const { directory, manifest } = result;
  assert.equal(manifest.mediumGround, 'slope-v2');
  assert.ok(manifest.groundCover);
  let clumps = 0, steepClumps = 0, reversed = 0;
  for (const cell of manifest.cells) {
    const buffer = exactBuffer(fs.readFileSync(path.join(directory, cell.proxy)));
    const { groups, groundPitch } = readMediumPlacements(buffer, manifest);
    assert.equal(groundPitch.length, groups[3].length / 5);
    const patches = new Map();
    for (let i = 0; i < groundPitch.length; i++) {
      const [x,,z,,scale] = groups[3].subarray(i * 5, i * 5 + 5);
      const edge = (Math.hypot(1.95, 1.40) + .35) * scale;
      assert.ok(Math.min(x,z) >= edge - .001 && Math.max(x,z) <= manifest.cellSizeM - edge + .001);
      const key = `${Math.floor(x/8)},${Math.floor(z/8)}`;
      const count = (patches.get(key) ?? 0) + 1;
      assert.ok(count <= 2);
      patches.set(key, count);
      if (Math.abs(groundPitch[i]) >= 48) steepClumps++;
      if (groundPitch[i] < 0) reversed++;
    }
    clumps += groundPitch.length;
  }
  assert.ok(clumps >= 2400, `seed 42: expected at least 2,400 seated slope clumps, got ${clumps}`);
  assert.ok(steepClumps > 500, `seed 42: expected pitched grass on the ravine slopes, got ${steepClumps}`);
  assert.ok(reversed > 0 && reversed < clumps, 'seed 42: the clumps should use both slope directions');

  const record = new ArrayBuffer(24);
  const data = new DataView(record);
  data.setFloat32(16, 1, true);
  data.setUint8(20, 3);
  data.setInt8(21, -96);
  assert.deepEqual(Array.from(readMediumPlacements(record, manifest).groundPitch), [-96]);
  assert.throws(() => readPlacements(record, 128), /Unknown ravine palette/);
  assert.throws(() => readMediumPlacements(record, { ...manifest, mediumGround:'clumps-v1' }), /Unknown ravine palette/);
  data.setUint8(22, 1);
  assert.throws(() => readMediumPlacements(record, manifest), /Unknown ravine palette/);
});

test('bank shrub variants preserve canonical counts and extend the rooted shoreline into medium', (t) => {
  const result = buildPack(t, 512, '--bank-thickets');
  if (!result) return;
  const { directory, manifest } = result;
  assert.equal(manifest.shrubVariants, 'bank-v1');
  assert.equal(manifest.mediumGround, 'slope-v2');
  const bytes = file => exactBuffer(fs.readFileSync(path.join(directory, file)));
  let taggedFine = 0, taggedMedium = 0, ordinaryMedium = 0;
  for (const cell of manifest.cells) {
    const height = readHeight(bytes(cell.height), manifest);
    const { groups: fine } = readFinePlacements(bytes(cell.objects), manifest);
    const { groups: medium, groundPitch } = readMediumPlacements(bytes(cell.proxy), manifest);
    assert.equal(cell.counts[2], (fine[2].length + fine[7].length) / 5);
    assert.equal(groundPitch.length * 5, medium[3].length);
    const original = new Map();
    for (let i = 0; i < fine[7].length; i += 5) {
      const [x, y, z, yaw, scale] = fine[7].subarray(i, i + 5);
      assert.ok(Math.abs(y + .025 - surfaceHeight(height, manifest, x, z)) < .001);
      assert.ok(y > manifest.waterM + .21 && y < manifest.waterM + 8.5);
      original.set(`${x},${z}`, { y, yaw, scale });
    }
    const pockets = new Map();
    for (let i = 0; i < medium[7].length; i += 5) {
      const [x, y, z, yaw, scale] = medium[7].subarray(i, i + 5);
      const source = original.get(`${x},${z}`);
      assert.ok(source, `seed 42: cell ${cell.x},${cell.z} missing source shrub at ${x},${z}`);
      assert.equal(yaw, source.yaw);
      assert.equal(scale, source.scale);
      assert.ok(Math.abs(y - source.y) < .426 && y > manifest.waterM + .20);
      const pocket = `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
      const count = (pockets.get(pocket) ?? 0) + 1;
      assert.ok(count <= 2, `seed 42: cell ${cell.x},${cell.z} exceeded shrub budget in ${pocket}`);
      pockets.set(pocket, count);
    }
    taggedFine += fine[7].length / 5;
    taggedMedium += medium[7].length / 5;
    ordinaryMedium += medium[2].length / 5;
  }
  assert.ok(taggedFine > 1000 && taggedMedium > 350, `seed 42: found ${taggedFine} fine and ${taggedMedium} medium bank shrubs`);
  const measure = fileURLToPath(new URL('../skills/vast-world-generation/scripts/measure-ravine.mjs', import.meta.url));
  const { reports: [density] } = JSON.parse(execFileSync(process.execPath, [measure, directory], { encoding: 'utf8' }));
  assert.equal(density.regions.all.mediumUnderstory.shrub.placements, taggedMedium + ordinaryMedium);

  const record = new ArrayBuffer(24);
  const data = new DataView(record);
  data.setFloat32(16, 1, true);
  data.setUint32(20, 0x0102, true);
  assert.equal(readFinePlacements(record, manifest).groups[7].length, 5);
  assert.equal(readMediumPlacements(record, manifest).groups[7].length, 5);
  for (const marker of [undefined, true, 'Bank-v1']) {
    const unsupported = { ...manifest, shrubVariants: marker };
    assert.throws(() => readFinePlacements(record, unsupported), /Unknown ravine palette/);
    assert.throws(() => readMediumPlacements(record, unsupported), /Unknown ravine palette/);
  }
  for (const word of [7, 0x0202, 0x010102, 0x0101]) {
    data.setUint32(20, word, true);
    assert.throws(() => readFinePlacements(record, manifest), /Unknown ravine palette/);
    assert.throws(() => readMediumPlacements(record, manifest), /Unknown ravine palette/);
  }
});

// Measured rim points on the six-metre Rock Face 01 stock asset.
const rockRim = [[-2.45, 1.40, 2.83], [-1.75, 1.22, 2.65], [-1.11, 1.07, 2.76], [-.52, .99, 2.67],
  [.12, .76, 2.77], [.78, .95, 2.73], [1.42, .99, 2.82]];
const rockTop = [[-2.25, 1.984, 1.25], [-1.25, 1.901, 1.50], [-.25, 1.464, 1.75], [.75, 2.221, 1.25],
  [-1.75, 1.209, 2.70], [-.75, .970, 2.80], [.25, .793, 2.70], [1.25, 1.019, 2.70]];

test('cliff thickets retain supported shelf and rock shrubs through the medium tier', (t) => {
  const result = buildPack(t, 512, '--cliff-thickets');
  if (!result) return;
  const { directory, manifest } = result;
  assert.equal(manifest.shrubVariants, 'bank-v1');
  assert.ok(Math.abs(manifest.bankShrubSplitM - manifest.waterM - 12) < .001);
  const rockSeats = [[-2.50, 1.659, 2.00], [-1.00, 1.444, 2.00], [.25, 1.349, 2.00],
    [1.75, 1.721, 2.00], [-1.25, 3.446, .25], [1.25, 2.687, .50]];
  const bytes = file => exactBuffer(fs.readFileSync(path.join(directory, file)));
  let shelfFine = 0, rockFine = 0, shelfMedium = 0, rockMedium = 0;
  for (const cell of manifest.cells) {
    const tile = readHeight(bytes(cell.height), manifest);
    const { groups: fine } = readFinePlacements(bytes(cell.objects), manifest);
    const { groups: medium } = readMediumPlacements(bytes(cell.proxy), manifest);
    const onRock = new Set(), sources = new Map(), pockets = new Map();
    const rocks = medium[4];
    for (let i = 0; i < fine[7].length; i += 5) {
      const [x, y, z, yaw, scale] = fine[7].subarray(i, i + 5);
      if (y < manifest.waterM + 13.8) continue;
      const height = surfaceHeight(tile, manifest, x, z);
      const key = `${x},${z}`;
      const label = `seed 42, cell ${cell.x},${cell.z}, shrub ${key}`;
      sources.set(key, { y, yaw, scale });
      if (y <= height) {
        assert.ok(Math.abs(y + .025 - height) < .001, `${label}: shelf root must be on terrain`);
        shelfFine++;
        continue;
      }
      let found = false;
      for (let r = 0; r < rocks.length; r += 5) {
        const [rx, ry, rz, angle, rockScale] = rocks.subarray(r, r + 5);
        const c = Math.cos(angle), s = Math.sin(angle);
        for (const [sx, sy, sz] of rockSeats) {
          if (Math.abs(x - rx - (sx*c + sz*s)*rockScale) < .001 &&
              Math.abs(z - rz - (sz*c - sx*s)*rockScale) < .001 &&
              Math.abs(y + .025*scale - ry - sy*rockScale) < .001) found = true;
        }
      }
      assert.ok(found, `${label}: rock root must have a supporting medium ledge`);
      onRock.add(key);
      rockFine++;
    }
    for (let i = 0; i < medium[7].length; i += 5) {
      const [x, y, z, yaw, scale] = medium[7].subarray(i, i + 5);
      const key = `${x},${z}`;
      const source = sources.get(key);
      if (y < manifest.waterM + 13.4 && !source) continue;
      assert.ok(source, `seed 42: medium cliff shrub without a fine source in ${cell.x},${cell.z}`);
      assert.equal(yaw, source.yaw);
      assert.equal(scale, source.scale);
      if (onRock.delete(key)) {
        assert.equal(y, source.y);
        rockMedium++;
      } else {
        assert.ok(Math.abs(y - source.y) < .426);
        const pocket = `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
        const count = (pockets.get(pocket) ?? 0) + 1;
        assert.ok(count <= 2);
        pockets.set(pocket, count);
        shelfMedium++;
      }
    }
    assert.equal(onRock.size, 0, 'all retained rock ledges carry their rooted shrubs');
  }
  assert.ok(shelfFine >= 100 && shelfMedium >= 60 && rockFine >= 25,
    `seed 42: found ${shelfFine} fine shelf, ${shelfMedium} medium shelf, and ${rockFine} rock shrubs`);
  assert.equal(rockMedium, rockFine);
});

test('bank shrub batches split at the same absolute elevation in both tiers', () => {
  const buffer = new ArrayBuffer(24 * 4);
  const view = new DataView(buffer);
  for (const [i, [height, word]] of [[9, 258], [11, 258], [12, 258], [11, 2]].entries()) {
    view.setFloat32(i * 24 + 4, height, true);
    view.setFloat32(i * 24 + 16, 1, true);
    view.setUint32(i * 24 + 20, word, true);
  }
  for (const read of [readFinePlacements, readMediumPlacements]) {
    const { groups } = read(buffer, { cellSizeM: 128, shrubVariants: 'bank-v1' });
    assert.equal(splitBankShrubs(groups, '11'), groups);
    assert.equal(splitBankShrubs(groups, undefined), groups);
    assert.equal(splitBankShrubs(groups, 13), groups);
    const split = splitBankShrubs(groups, 11);
    assert.equal(split[2], groups[2]);
    assert.deepEqual([...split[7]], [0, 9, 0, 0, 1]);
    assert.deepEqual([...split[8]], [0, 11, 0, 0, 1, 0, 12, 0, 0, 1]);
    const highOnly = splitBankShrubs(groups, 9);
    assert.equal(highOnly[7].length, 0);
    assert.equal(highOnly[8], groups[7]);
  }
});

test('wall ivy keeps planted fine anchors and its bounded medium subset', (t) => {
  const result = buildPack(t, 512, '--wall-ivy');
  if (!result) return;
  const { directory, manifest } = result;
  assert.equal(manifest.vineVariants, 'ivy-v1');
  const bytes = file => exactBuffer(fs.readFileSync(path.join(directory, file)));
  const roots = (x, y, z, yaw, scale) => [
    x + scale * (.015*Math.cos(yaw) - .744*Math.sin(yaw)),
    y + 1.81*scale,
    z - scale * (.015*Math.sin(yaw) + .744*Math.cos(yaw)),
  ];
  let fineCount = 0, mediumCount = 0, mediumVines = 0;
  for (const cell of manifest.cells) {
    const { groups: fine, ivy } = readFinePlacements(bytes(cell.objects), manifest);
    const { groups: medium, ivy: proxies } = readMediumPlacements(bytes(cell.proxy), manifest);
    const tile = readHeight(bytes(cell.height), manifest);
    assert.equal(cell.counts[5], (fine[5].length + ivy.length) / 5);
    const anchors = new Set(), pockets = new Set();
    for (let i = 0; i < ivy.length; i += 5) {
      const record = ivy.subarray(i, i + 5);
      const [x, y, z] = roots(...record);
      const label = `seed 42 in cell ${cell.x},${cell.z}, root ${x},${y},${z}`;
      anchors.add(record.join(','));
      assert.ok(y >= manifest.waterM + 10 - .001, label);
      const height = surfaceHeight(tile, manifest, x, z);
      if (Math.abs(y - height) < .002) continue;
      let seated = false;
      for (let j = 0; j < medium[4].length; j += 5) {
        const [rx, ry, rz, yaw, s] = medium[4].subarray(j, j + 5);
        for (const [sx, sy, sz] of rockRim) {
          if (Math.abs(x - rx - s*(sx*Math.cos(yaw) + sz*Math.sin(yaw))) < .002 &&
              Math.abs(z - rz - s*(sz*Math.cos(yaw) - sx*Math.sin(yaw))) < .002 &&
              Math.abs(y - ry - s*sy) < .002) seated = true;
        }
      }
      assert.ok(seated, `${label}: expected terrain or a retained rock socket`);
    }
    for (let i = 0; i < proxies.length; i += 5) {
      const record = proxies.subarray(i, i + 5);
      const [x,,z] = roots(...record);
      const pocket = `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
      assert.ok(anchors.has(record.join(',')), 'medium ivy lost the fine placement');
      assert.ok(!pockets.has(pocket), 'medium ivy exceeds the 8 m patch budget');
      pockets.add(pocket);
    }
    fineCount += ivy.length / 5;
    mediumCount += proxies.length / 5;
    mediumVines += (medium[5].length + proxies.length) / 5;
  }
  assert.ok(fineCount >= 60 && mediumCount >= 35, `seed 42: found ${fineCount} fine and ${mediumCount} medium ivy`);
  const measure = fileURLToPath(new URL('../skills/vast-world-generation/scripts/measure-ravine.mjs', import.meta.url));
  const { reports: [density] } = JSON.parse(execFileSync(process.execPath, [measure, directory], { encoding: 'utf8' }));
  assert.equal(density.mediumCliff.vine, mediumVines);

  const record = new ArrayBuffer(24);
  const view = new DataView(record);
  view.setFloat32(16, 1, true);
  view.setUint32(20, 0x0105, true);
  for (const read of [readFinePlacements, readMediumPlacements]) {
    assert.equal(read(record, manifest).ivy.length, 5);
    assert.throws(() => read(record, { ...manifest, vineVariants: 'Ivy-v1' }), /Unknown ravine palette/);
    assert.throws(() => read(record, { ...manifest, vineVariants: undefined }), /Unknown ravine palette/);
  }
  for (const word of [0x0205, 0x010105, 0x0104]) {
    view.setUint32(20, word, true);
    assert.throws(() => readFinePlacements(record, manifest), /Unknown ravine palette/);
    assert.throws(() => readMediumPlacements(record, manifest), /Unknown ravine palette/);
  }
});

function supportingRockScale(rocks, rootX, rootY, rootZ, sockets = rockRim) {
  for (let i = 0; i < rocks.length; i += 5) {
    const [x, y, z, yaw, scale] = rocks.subarray(i, i + 5);
    if (Math.hypot(rootX - x, rootZ - z) > 4 * scale) continue;
    const east = Math.sin(yaw), north = Math.cos(yaw);
    for (const [across, up, along] of sockets) {
      const socketX = x + scale * (across * north + along * east);
      const socketY = y + scale * up;
      const socketZ = z + scale * (along * north - across * east);
      if (Math.hypot(rootX - socketX, rootY - socketY, rootZ - socketZ) < .003) return scale;
    }
  }
  return 0;
}

test('portable ravine produces seam-safe terrain and the shared vegetation and proxy layers', (t) => {
  const result = buildPack(t, 512);
  if (!result) return;
  const { directory, manifest } = result;
  assert.equal(manifest.views.length, 5);
  assert.equal(manifest.views[3].name, 'Creek trunk and crown');
  assert.equal(manifest.views[4].name, 'Cliff face and shelves');
  assert.equal(manifest.cells.length, 16);
  assert.equal(manifest.horizon, undefined);
  const counts = Array(7).fill(0);
  const shorelinePlants = [0, 0];
  const shapes = new Map();
  let cragGrass;
  let shiftedMediumCrowns = 0;
  let largeLedges = 0;
  let hangingVines = 0;
  let shortRockVines = 0;
  let longRimVines = 0;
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
    if (cell.x === -1 && cell.z === 0) cragGrass = fine[3];
    const coarse = readPlacements(exactBuffer(fs.readFileSync(path.join(directory, cell.proxy))), manifest.cellSizeM);
    assert.equal(fine[6].length, 0, `${cell.x},${cell.z}: coarse in fine layer`);
    assert.ok(coarse.slice(0, 6).every(group => group.length === 0), `${cell.x},${cell.z}: fine in coarse layer`);
    const fineGroups = new Map();
    const mediumGroup = (x, z) => `${Math.floor(x / 16)},${Math.floor(z / 16)}`;
    for (let i = 0; i < fine[0].length; i += 5) {
      const record = fine[0].subarray(i, i + 5);
      const key = mediumGroup(record[0], record[2]);
      if (!fineGroups.has(key)) fineGroups.set(key, []);
      fineGroups.get(key).push(record);
    }
    const usedMediumGroups = new Set();
    for (let i = 0; i < coarse[6].length; i += 5) {
      const [x, y, z, yaw, scale] = coarse[6].subarray(i, i + 5);
      const key = mediumGroup(x, z);
      const trees = fineGroups.get(key);
      assert.ok(trees && !usedMediumGroups.has(key), `seed 42: each medium crown has one owning fine group in ${cell.x},${cell.z}`);
      usedMediumGroups.add(key);
      const originalX = trees.reduce((sum, tree) => sum + tree[0], 0) / trees.length;
      const originalZ = trees.reduce((sum, tree) => sum + tree[2], 0) / trees.length;
      const peak = trees.reduce((a, b) => b[1] + 12 * b[4] > a[1] + 12 * a[4] ? b : a);
      const expectedScale = Math.max(.45, Math.min(2.6, peak[4] * Math.sqrt(trees.length)));
      assert.ok(Math.abs(y - surfaceHeight(tile, manifest, originalX, originalZ)) < .002,
        `seed 42: a medium crown moved vertically in ${cell.x},${cell.z}`);
      assert.equal(yaw, peak[3]);
      assert.ok(Math.abs(scale - expectedScale) < .001);
      const shift = Math.hypot(x - originalX, z - originalZ);
      assert.ok(shift <= Math.SQRT2 * 2 + .001, `seed 42: medium crown moved outside its local fit in ${cell.x},${cell.z}`);
      if (shift > .001) {
        shiftedMediumCrowns++;
        const burial = surfaceHeight(tile, manifest, x, z) - y;
        assert.ok(trees.length > 1 && burial >= -.016 && burial <= 2.001,
          `seed 42: fitted medium crown needs multiple source trees and a supported pivot in ${cell.x},${cell.z}`);
      }
    }
    assert.equal(usedMediumGroups.size, fineGroups.size);
    for (const [layer, placements] of fine.slice(2, 4).entries()) {
      for (let i = 1; i < placements.length; i += 5) {
        assert.ok(placements[i] > manifest.waterM, `seed 42 at ${cell.x},${cell.z}: ground plant underwater`);
        if (placements[i] < manifest.waterM + 4) shorelinePlants[layer]++;
      }
    }
    const rocks = fine[4];
    for (let i = 0; i < rocks.length; i += 5) {
      const [x, base, z, yaw, scale] = rocks.subarray(i, i + 5);
      const ground = surfaceHeight(tile, manifest, x, z);
      const buriedFraction = (ground - base) / (6 * scale);
      assert.ok(buriedFraction >= 0.18 && buriedFraction <= 0.41,
        `seed 42 at ${cell.x},${cell.z}: rock center should be embedded, got ${buriedFraction}`);
      if (scale <= 2.16) continue; // Ordinary scatter rocks use scales up to 2.15.
      const east = Math.sin(yaw), north = Math.cos(yaw);
      const probe = (across, along) => {
        const sx = x + scale * (along * east + across * north);
        const sz = z + scale * (along * north - across * east);
        return surfaceHeight(tile, manifest, sx, sz);
      };
      assert.ok(probe(0, 2.3) < base - .95 * scale &&
        Math.min(probe(-1.6, -1.5), probe(1.6, -1.5)) > base + 3.55 * scale,
        `seed 42 at ${cell.x},${cell.z}: a ledge needs open air below its tip and rock behind both sides`);
      largeLedges++;
    }
    const vines = fine[5];
    for (let i = 0; i < vines.length; i += 5) {
      const [x, y, z, yaw, scale] = vines.subarray(i, i + 5);
      const east = Math.sin(yaw), north = Math.cos(yaw);
      // Slot 5 uses the lowest tip as the origin and has an uphill root.
      const rootX = x + scale * (.015 * north - .744 * east);
      const rootZ = z - scale * (.015 * east + .744 * north);
      const rootY = y + 1.782 * scale;
      assert.ok(Math.min(rootX, rootZ) >= 0 && Math.max(rootX, rootZ) <= manifest.cellSizeM,
        `seed 42 at ${cell.x},${cell.z}: vine root must stay in its owning cell`);
      const rockScale = supportingRockScale(rocks, rootX, rootY + .028 * scale, rootZ);
      assert.ok(rockScale || Math.abs(rootY - surfaceHeight(tile, manifest, rootX, rootZ)) <= .06 * scale,
        `seed 42 at ${cell.x},${cell.z}: vine root must sit on terrain or a rock rim`);
      if (rockScale && scale <= 2) shortRockVines++;
      if (!rockScale && scale >= 2.25 && y - surfaceHeight(tile, manifest, x, z) >= .19 * scale) hangingVines++;
      // Original ledge clusters use at most 1.95 times the rock scale. The
      // small margin allows for rounding in the exported placement floats.
      if (rockScale > 2.16 && scale > 1.951 * rockScale) {
        assert.ok(y - surfaceHeight(tile, manifest, x, z) >= .19 * scale,
          `seed 42 at ${cell.x},${cell.z}: a long rim vine needs open air below its tip`);
        longRimVines++;
      }
    }
    const layers = fine.map((group, i) => (group.length + coarse[i].length) / 5);
    assert.deepEqual(layers, cell.counts);
    for (const [i, count] of layers.entries()) counts[i] += count;
  }
  const n = manifest.heightGridSize;
  const wetSamplesByRow = new Map();
  for (const { x, z } of manifest.cells) {
    const tile = shapes.get(`${x},${z}`);
    for (let row = 0; row < n - 1; row++) {
      const worldRow = z * (n - 1) + row;
      let wet = wetSamplesByRow.get(worldRow) ?? 0;
      for (let col = 0; col < n - 1; col++) {
        if (tile[row * n + col] < manifest.waterM) wet++;
      }
      wetSamplesByRow.set(worldRow, wet);
    }
  }
  assert.ok([...wetSamplesByRow.values()].every(wet => wet > 0), 'seed 42: retain a wet channel throughout the ravine');
  assert.ok(new Set(wetSamplesByRow.values()).size >= 3, 'seed 42: creek width varies around the bars');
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
  assert.ok(shiftedMediumCrowns > 0, 'seed 42: the pilot should exercise medium canopy fitting');
  assert.ok(largeLedges > 0, 'seed 42: the pilot should have projecting cliff rocks');
  assert.ok(hangingVines > 0, 'seed 42: long terrain vines should have clearance below their tips');
  assert.ok(shortRockVines > 0, 'seed 42: roots buried by boulders should use available rock rim sockets');
  assert.ok(longRimVines > 0, 'seed 42: projecting ledges should support long free-hanging runners');
  assert.ok(shorelinePlants[0] >= 250 && shorelinePlants[1] >= 2000,
    `seed 42: preserve a mix of low shrubs and ground cover along the creek, got ${shorelinePlants}`);

  // The west-bank crag has a continuous face, with room for plants at the foot and on its shelf.
  const crag = shapes.get('-1,0');
  for (let z = 64; z <= 92; z += 2) {
    const rise = surfaceHeight(crag, manifest, 128 - 44, z) - surfaceHeight(crag, manifest, 128 - 32, z);
    assert.ok(rise > 35, `seed 42: expected at least 35 m of face rise at z=${z}, got ${rise}`);
  }
  for (let z = 74; z <= 82; z += 2) {
    const shelf = surfaceHeight(crag, manifest, 128 - 38, z) - surfaceHeight(crag, manifest, 128 - 36, z);
    const bed = surfaceHeight(crag, manifest, 128 - 42, z) - surfaceHeight(crag, manifest, 128 - 40, z);
    assert.ok(Math.abs(shelf) < 3 && bed > 8, `seed 42: expected a shelf below the steep west rock bed at z=${z}`);
  }
  const groundCover = (minX, maxX) => {
    let total = 0;
    for (let i = 0; i < cragGrass.length; i += 5) {
      const x = cragGrass[i] - 128;
      const z = cragGrass[i + 2];
      if (x >= minX && x < maxX && z >= 60 && z < 92) total++;
    }
    return total / ((maxX - minX) * 32);
  };
  const face = groundCover(-44, -33);
  assert.ok(groundCover(-33, -24) > 2 * face && groundCover(-55, -44) > 2 * face,
    'seed 42: the crag foot and shelf should have twice the ground-cover density of the rock face');
});

test('horizon pages cover signed children and retain every medium border sample', (t) => {
  const result = buildPack(t, 768);
  if (!result) return;
  const { directory, manifest } = result;
  const { vertices, indices, pages, pageCells } = manifest.horizon;
  assert.equal(pageCells, 4);
  assert.equal(pages.length, 4);
  assert.equal(manifest.views[3].name, 'Horizon ridge');
  assert.equal(manifest.views[4].name, 'Horizon along the creek');
  assert.equal(manifest.views[5].name, 'Creek trunk and crown');
  assert.equal(manifest.views[6].name, 'Cliff face and shelves');
  const n = manifest.heightGridSize;
  const size = manifest.cellSizeM;
  assert.ok(vertices.length < n ** 2 / 6);
  assert.ok(indices.length / 3 < 2 * (n - 1) ** 2 / 8);
  const edges = new Map();
  let twiceArea = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.slice(i, i + 3);
    const [ax, az] = vertices[a];
    const [bx, bz] = vertices[b];
    const [cx, cz] = vertices[c];
    const area = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    assert.ok(area > 0, `seed 42: invalid horizon triangle ${i / 3}`);
    twiceArea += area;
    for (const [first, second] of [[a, b], [b, c], [c, a]]) {
      const key = first < second ? `${first},${second}` : `${second},${first}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  assert.equal(twiceArea, 2 * size ** 2);
  let outerEdges = 0;
  for (const [key, useCount] of edges) {
    if (useCount === 2) continue;
    assert.equal(useCount, 1);
    const [[ax, az], [bx, bz]] = key.split(',').map(index => vertices[Number(index)]);
    const horizontal = az === bz && (az === 0 || az === size) && Math.abs(bx - ax) === 2;
    const vertical = ax === bx && (ax === 0 || ax === size) && Math.abs(bz - az) === 2;
    assert.ok(horizontal || vertical, `seed 42: missing triangle at edge ${key}`);
    outerEdges++;
  }
  assert.equal(outerEdges, 4 * (n - 1));

  const records = new Map(manifest.cells.map(cell => [`${cell.x},${cell.z}`, cell]));
  const seen = new Set();
  let expandedCrowns = 0;
  const groupKey = (x, z) => `${Math.floor(x / 32)},${Math.floor(z / 32)}`;
  const buckets = instances => {
    const result = new Set();
    for (let i = 0; i < instances.length; i += 5) {
      result.add(groupKey(instances[i], instances[i + 2]));
    }
    return result;
  };
  for (const page of pages) {
    const bytes = exactBuffer(fs.readFileSync(path.join(directory, page.data)));
    const children = readHorizonPage(bytes, manifest, page);
    assert.equal(children.length, 9);
    for (const child of children) {
      assert.ok(!seen.has(child.key));
      seen.add(child.key);
      const cell = records.get(child.key);
      const terrain = readHeight(exactBuffer(fs.readFileSync(path.join(directory, cell.height))), manifest);
      for (const [i, [x, z]] of vertices.entries()) assert.equal(child.heights[i], terrain[z / 2 * n + x / 2]);
      const medium = readPlacements(exactBuffer(fs.readFileSync(path.join(directory, cell.proxy))), size)[6];
      const horizonBuckets = buckets(child.crowns);
      assert.equal(horizonBuckets.size, child.crowns.length / 5);
      assert.deepEqual(horizonBuckets, buckets(medium));
      const parents = new Map();
      for (let i = 0; i < medium.length; i += 5) {
        const key = groupKey(medium[i], medium[i + 2]);
        if (!parents.has(key)) parents.set(key, []);
        parents.get(key).push(medium.subarray(i, i + 5));
      }
      for (let i = 0; i < child.crowns.length; i += 5) {
        const [x, y, z, , scale] = child.crowns.subarray(i, i + 5);
        assert.ok(scale < 4.701, `seed 42: horizon crown in ${child.key} exceeded its fitted scale limit`);
        if (scale <= 4.201) continue;
        expandedCrowns++;
        const group = parents.get(groupKey(x, z));
        assert.equal(group.length, 4, `seed 42: only crowded groups may expand in ${child.key}`);
        const parentTop = Math.max(...group.map(([, parentY, , , s]) => parentY + 10 * s));
        const peak = group.find(([, parentY, , , s]) => parentY + 10 * s === parentTop);
        const area = group.reduce((sum, [, , , , s]) => sum + s * s, 0);
        const oldX = group.reduce((sum, [px, , , , s]) => sum + px * s * s, 0) / area * .75 + peak[0] * .25;
        const oldZ = group.reduce((sum, [, , pz, , s]) => sum + pz * s * s, 0) / area * .75 + peak[2] * .25;
        const oldCrest = Math.min(surfaceHeight(terrain, manifest, oldX, oldZ) + 10 * Math.min(4.2, Math.sqrt(area)), parentTop);
        // The fitter allows up to 1 cm of crest loss. The packed float coordinates add rounding.
        assert.ok(y + 10 * scale >= oldCrest - .012 && y + 10 * scale <= parentTop + .002,
          `seed 42: expanding the crown changed its crest in ${child.key}`);
        assert.ok(y <= surfaceHeight(terrain, manifest, x, z) + .002,
          `seed 42: fitted crown floated in ${child.key}`);
      }
    }
    assert.throws(() => readHorizonPage(bytes.slice(0, -1), manifest, page), /horizon/i);
    assert.throws(() => readHorizonPage(bytes, manifest, { ...page, x: page.x + 1 }), /Invalid horizon child/);
  }
  assert.deepEqual(seen, new Set(records.keys()));
  assert.ok(expandedCrowns > 0, 'seed 42: partial horizon pack should exercise fitted crowns');
});

test('Three.js decoder rejects escaping paths, truncated records and invalid positions', () => {
  const manifest = { format: 'gam3-ravine-v1', cellSizeM: 128, heightGridSize: 2, terrainMinM: -24, terrainMaxM: 192,
    cells: [{ x: -1, z: 0, height: '../secret', objects: 'good.instances', proxy: 'good.proxy' }] };
  assert.throws(() => readManifest(manifest), /Invalid or repeated ravine cell/);
  manifest.cells[0].height = 'good.r16';
  const atlas = { file: 'cover.r8', size: 32, originM: [-128, 0], texelM: 4 };
  assert.equal(readManifest({ ...manifest, groundCover: atlas }).groundCover, atlas);
  for (const invalid of [null, { ...atlas, file: '../cover.r8' }, { ...atlas, size: 2049 },
    { ...atlas, originM: [0] }, { ...atlas, texelM: 0 }]) {
    assert.throws(() => readManifest({ ...manifest, groundCover: invalid }), /Invalid ravine ground-cover atlas/);
  }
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
  const horizon = { vertices: [[0, 0], [2, 0], [0, 2], [2, 2]], indices: [0, 2, 1, 2, 3, 1] };
  assert.deepEqual(left, horizonWaterVertices([-1, -2, 2, 2], { ...world, horizon }, 0, 0));
  for (const mesh of [left, right, waterVertices([1, 0, 2, 1], world)]) {
    assert.ok(mesh.depths.every(depth => depth >= 0));
    for (let i = 0; i < mesh.positions.length; i += 9) {
      const [x0, , z0, x1, , z1, x2, , z2] = mesh.positions.subarray(i, i + 9);
      assert.ok((z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0) > 0);
    }
  }
});
