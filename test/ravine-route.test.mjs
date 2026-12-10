import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readRoute, readRouteResult } from '../skills/vast-world-generation/adapters/threejs/route-format.mjs';

const routeCommand = fileURLToPath(new URL('../skills/vast-world-generation/scripts/ravine-route.mjs', import.meta.url));
const checkCommand = fileURLToPath(new URL('../skills/vast-world-generation/scripts/check-ravine-route.mjs', import.meta.url));

test('shared route includes the measured karst viewpoint when the pack provides it', t => {
  const folder = mkdtempSync(join(tmpdir(), 'gam3-ravine-karst-route-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const manifest = { format: 'gam3-ravine-v1', cellSizeM: 128, heightGridSize: 2, terrainMinM: -20, terrainMaxM: 320,
    cells: [{ x: -1, z: 0, height: 'height.r16', objects: 'fine.instances', proxy: 'medium.proxy' }],
    karstProfile: 'outcrops-v1', views: [] };
  writeFileSync(join(folder, 'height.r16'), Buffer.alloc(8));
  writeFileSync(join(folder, 'fine.instances'), Buffer.alloc(0));
  writeFileSync(join(folder, 'medium.proxy'), Buffer.alloc(0));
  const route = () => {
    writeFileSync(join(folder, 'world.json'), JSON.stringify(manifest));
    return readRoute(JSON.parse(execFileSync(process.execPath, [routeCommand, folder], { encoding: 'utf8' })));
  };
  assert.ok(!route().stops.some(stop => stop.id === 'karst'));
  const eye = [-64, 20, 24], target = [-91, 84, 67];
  manifest.views.push({ name: 'Karst pillars and planted shelves', eye, target });
  assert.deepEqual(route().stops.find(stop => stop.id === 'karst'), { id: 'karst', eye, target });
  delete manifest.karstProfile;
  assert.ok(!route().stops.some(stop => stop.id === 'karst'));
});

test('shared route identifies binary changes even when the manifest is identical', t => {
  const folder = mkdtempSync(join(tmpdir(), 'gam3-ravine-route-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, 'world.json'), JSON.stringify({
    format: 'gam3-ravine-v1', cellSizeM: 128, heightGridSize: 2, terrainMinM: -20, terrainMaxM: 200,
    cells: [{ x: -1, z: 0, height: 'height.r16', objects: 'fine.instances', proxy: 'medium.proxy' }],
    groundCover: { file: 'ground-cover.r8', size: 2, originM: [-128, 0], texelM: 64 },
    mossCover: { file: 'moss-cover.r8', size: 4, originM: [-128, 0], texelM: 32 },
    views: [{ name: 'Creek and understory', eye: [-64, 2, 64], target: [-63, 2, 90] }],
  }));
  writeFileSync(join(folder, 'height.r16'), Buffer.alloc(8));
  writeFileSync(join(folder, 'fine.instances'), Buffer.alloc(0));
  writeFileSync(join(folder, 'medium.proxy'), Buffer.alloc(0));
  const atlasFile = join(folder, 'ground-cover.r8');
  const mossFile = join(folder, 'moss-cover.r8');
  writeFileSync(atlasFile, Buffer.alloc(4));
  writeFileSync(mossFile, Buffer.alloc(16));
  const generate = (...args) => readRoute(JSON.parse(execFileSync(process.execPath, [
    routeCommand, folder, '--samples=2', ...args,
  ], { encoding: 'utf8' })));
  const first = generate();
  assert.equal(first.sampleFrames, 2);
  assert.deepEqual(first.stops.map(({ id }) => id), ['creek', 'overlook', 'opposite', 'outside', 'return']);
  assert.deepEqual(first.stops.at(-1).eye, first.stops[0].eye);
  assert.deepEqual(generate(), first);
  const flight = generate('--flight');
  assert.equal(flight.packSha256, first.packSha256);
  assert.deepEqual(flight.stops.slice(-4).map(({ id, travelFrames }) => [id, travelFrames ?? 0]),
    [['flight-start', 0], ['flight-end', 12], ['outside', 0], ['return', 0]]);
  const { target: [aimX, aimY, aimZ] } = flight.stops.find(stop => stop.id === 'flight-end');
  assert.ok(aimX > -128 && aimX < 0 && aimZ > 0 && aimZ < 128 && aimY === -20,
    'the final aerial pose should point down to the terrain inside the pack');

  const routeFile = join(folder, 'route.json');
  const reportFile = join(folder, 'run.log');
  writeFileSync(routeFile, JSON.stringify(first));
  const report = {
    format: 'gam3-ravine-route-result-v1', engine: 'fixture', renderer: 'headless', rendered: false,
    packSha256: first.packSha256,
    stops: first.stops.map(({ id }) => ({
      id, fine: id === 'outside' ? 0 : 1, medium: 0, horizon: 0, close: 0, settleMs: 3, frameMs: [1, 2],
    })),
  };
  const event = `[route] GAM3_RAVINE_ROUTE ${JSON.stringify(report)}\n`;
  writeFileSync(reportFile, event);
  const runCheck = () => spawnSync(process.execPath, [checkCommand, routeFile, reportFile], { encoding: 'utf8' });
  const checked = runCheck();
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(JSON.parse(checked.stdout).results[0].stops[0].frame,
    { samples: 2, medianMs: 1.5, p95Ms: 2, maxMs: 2 });
  assert.equal(JSON.parse(checked.stdout).results[0].stops[0].gpu, null);
  const rendered = { ...report, rendered: true, renderer: 'fixture renderer',
    stops: report.stops.map(stop => ({ ...stop, triangles: stop.fine * 8 })) };
  writeFileSync(reportFile, JSON.stringify(rendered));
  const checkedRendered = runCheck();
  assert.equal(checkedRendered.status, 0, checkedRendered.stderr);
  assert.equal(JSON.parse(checkedRendered.stdout).results[0].stops[0].triangles, 8);
  rendered.stops[0].triangles = -1;
  assert.throws(() => readRouteResult(rendered, first), /Invalid ravine route result/);
  writeFileSync(reportFile, event + event);
  assert.match(runCheck().stderr, /Expected one completed run/);

  writeFileSync(join(folder, 'medium.proxy'), Buffer.alloc(24, 1));
  const next = generate();
  assert.equal(next.manifestSha256, first.manifestSha256);
  assert.notEqual(next.packSha256, first.packSha256);
  assert.throws(() => readRouteResult(report, next), /supplied ravine route/);
  writeFileSync(atlasFile, Buffer.from([0, 0, 1, 0]));
  const coverChanged = generate();
  assert.equal(coverChanged.manifestSha256, next.manifestSha256);
  assert.notEqual(coverChanged.packSha256, next.packSha256);
  writeFileSync(mossFile, Buffer.alloc(16, 4));
  const mossChanged = generate();
  assert.equal(mossChanged.manifestSha256, coverChanged.manifestSha256);
  assert.notEqual(mossChanged.packSha256, coverChanged.packSha256);
  writeFileSync(mossFile, Buffer.alloc(15));
  const truncatedMoss = spawnSync(process.execPath, [routeCommand, folder], { encoding: 'utf8' });
  assert.notEqual(truncatedMoss.status, 0);
  assert.match(truncatedMoss.stderr, /atlas size does not match/);
  writeFileSync(mossFile, Buffer.alloc(16, 4));
  writeFileSync(atlasFile, Buffer.alloc(3));
  const truncated = spawnSync(process.execPath, [routeCommand, folder], { encoding: 'utf8' });
  assert.notEqual(truncated.status, 0);
  assert.match(truncated.stderr, /atlas size does not match/);
  report.stops.find(({ id }) => id === 'outside').horizon = 1;
  assert.throws(() => readRouteResult(report, first), /evict/);
});

test('replay keeps camera and timing settings while identifying a new pack', t => {
  const folder = mkdtempSync(join(tmpdir(), 'gam3-ravine-replay-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const world = {
    format: 'gam3-ravine-v1', cellSizeM: 128, heightGridSize: 2, terrainMinM: -20, terrainMaxM: 320,
    cells: [{ x: -1, z: 0, height: 'height.r16', objects: 'fine.instances', proxy: 'medium.proxy' }],
    views: [{ name: 'Creek and understory', eye: [-64, 2, 24], target: [-71, 12, 64] }],
  };
  const manifest = join(folder, 'world.json');
  const baselineFile = join(folder, 'baseline.json');
  const height = join(folder, 'height.r16');
  writeFileSync(height, Buffer.alloc(8));
  writeFileSync(join(folder, 'fine.instances'), Buffer.alloc(0));
  writeFileSync(join(folder, 'medium.proxy'), Buffer.alloc(0));
  const generate = (...options) => readRoute(JSON.parse(execFileSync(process.execPath,
    [routeCommand, folder, ...options], { encoding: 'utf8' })));

  writeFileSync(manifest, JSON.stringify(world));
  const baseline = generate('--flight', '--samples=3');
  writeFileSync(baselineFile, JSON.stringify(baseline));
  writeFileSync(height, Buffer.alloc(8, 1));
  world.terrainMaxM = 540;
  world.views[0].eye[1] = 8;
  writeFileSync(manifest, JSON.stringify(world));

  const candidate = generate('--flight', '--samples=3');
  const matched = generate('--replay-from', baselineFile);
  assert.notDeepEqual(candidate.stops, baseline.stops);
  assert.deepEqual(matched, {
    ...candidate,
    stops: baseline.stops,
    sampleFrames: baseline.sampleFrames,
  });
  assert.notEqual(matched.packSha256, baseline.packSha256);
  assert.notEqual(matched.manifestSha256, baseline.manifestSha256);
  for (const option of ['--flight', '--samples=2']) {
    const conflicting = spawnSync(process.execPath,
      [routeCommand, folder, '--replay-from', baselineFile, option], { encoding: 'utf8' });
    assert.notEqual(conflicting.status, 0);
    assert.match(conflicting.stderr, /uses the original sample count and flight settings/);
  }
});

test('continuous travel requires one ready start and complete metrics for each moving frame', () => {
  const format = 'gam3-ravine-route-v1';
  const packSha256 = '02'.repeat(32);
  const start = { id: 'flight-start', eye: [-8, 4, 3], target: [0, 3, 3] };
  const end = { id: 'flight-end', eye: [8, 4, 3], target: [16, 3, 3], travelFrames: 2 };
  const route = readRoute({ format, packSha256, sampleFrames: 1, stops: [start, end] });
  assert.throws(() => readRoute({ ...route, stops: [{ ...start, travelFrames: 1 }, end] }), /Invalid travelFrames/);
  for (const travelFrames of [-1, 1.5, 4097, null]) {
    assert.throws(() => readRoute({ ...route, stops: [start, { ...end, travelFrames }] }), /Invalid travelFrames/);
  }

  const metrics = { fine: 1, medium: 0, horizon: 0, close: 0, settleMs: 1, frameMs: [2] };
  const travel = { frameMs: [16, 18], minTerrain: 1, maxTerrain: 3, pendingFrames: 1, viewerCellCollisionFrames: 1,
    observerTerrain: { checked: 15, missing: 1 } };
  const result = {
    format: 'gam3-ravine-route-result-v1', engine: 'fixture', renderer: 'headless', rendered: false, packSha256,
    stops: [{ id: start.id, ...metrics, observerTerrain: { checked: 8, missing: 0 }, viewerCellCollision: true },
      { id: end.id, ...metrics, travel }],
  };
  assert.equal(readRouteResult(result, route), result);
  for (const bad of [null, { ...travel, frameMs: [16] }, { ...travel, minTerrain: 4 }, { ...travel, pendingFrames: 3 },
    { ...travel, observerTerrain: { checked: 19, missing: 0 } },
    { ...travel, observerTerrain: { checked: 8, missing: 9 } }, { ...travel, viewerCellCollisionFrames: 3 }]) {
    assert.throws(() => readRouteResult({ ...result, stops: [result.stops[0], { ...result.stops[1], travel: bad }] }, route),
      /Invalid ravine travel metrics/);
  }
  for (const observerTerrain of [null, { checked: 10, missing: 0 }, { checked: 3, missing: 4 }]) {
    assert.throws(() => readRouteResult({ ...result, stops: [{ ...result.stops[0], observerTerrain }, result.stops[1]] }, route),
      /Invalid ravine route result/);
  }
  assert.throws(() => readRouteResult({ ...result, stops: [{ ...result.stops[0], viewerCellCollision: 1 }, result.stops[1]] }, route),
    /Invalid ravine route result/);
});

test('route validation rejects a repeated view, invalid samples, and bogus GPU data', () => {
  const packSha256 = '01'.repeat(32);
  const route = readRoute({
    format: 'gam3-ravine-route-v1', packSha256, sampleFrames: 1,
    stops: [{ id: 'creek', eye: [0, 1, 0], target: [0, 1, 1] }],
  });
  assert.throws(() => readRoute({ ...route, sampleFrames: 0 }), /Invalid ravine route/);
  assert.throws(() => readRoute({ ...route, stops: [...route.stops, route.stops[0]] }), /Invalid ravine route stop/);
  const result = {
    format: 'gam3-ravine-route-result-v1', engine: 'fixture', renderer: 'headless', rendered: false, packSha256,
    stops: [{ id: 'creek', fine: 1, medium: 0, horizon: 0, close: 0, settleMs: 1, frameMs: [2],
      skylinePages: 2, skylineDrawPages: 1, skylineStands: 65, skylineDrawStands: 37 }],
  };
  assert.equal(readRouteResult(result, route), result);
  for (const invalid of [
    { gpuMs: [0] }, { skylineDrawPages: 3 }, { skylineStands: 129 }, { skylinePages: undefined }, { skylineDrawStands: 66 },
  ]) {
    assert.throws(() => readRouteResult({ ...result, stops: [{ ...result.stops[0], ...invalid }] }, route),
      /Invalid ravine route result/);
  }
});
