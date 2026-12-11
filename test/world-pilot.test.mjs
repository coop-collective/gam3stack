import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildWorldPlan } from '../skills/vast-world-generation/scripts/world-plan.mjs';

const exporter = fileURLToPath(new URL('../scripts/build-world-pilot.mjs', import.meta.url));
const recipeFile = fileURLToPath(new URL('../skills/vast-world-generation/assets/temperate-valley.json', import.meta.url));
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('world plan uses local densities and estimates camera bands independently from total population', () => {
  const { world, biomeTargets, cameraBandEstimates } = buildWorldPlan(readJson(recipeFile));
  assert.equal(world.areaHa, 6710.8864);
  assert.equal(world.nominalTrees, 1196752);
  assert.equal(biomeTargets.find(row => row.biome === 'closed-conifer').treesPerHa, 320);
  const [nearGrass, thinnedGrass, groundCover] = cameraBandEstimates.grass;
  assert.equal(nearGrass.candidatesByBiome.meadow, Math.ceil(Math.PI * 45 ** 2 * 10));
  assert.equal(thinnedGrass.candidatesByBiome.meadow, Math.ceil(Math.PI * (130 ** 2 - 45 ** 2) * 2.5));
  assert.equal(groundCover.candidatesByBiome.meadow, 0);
});

test('world plan rejects a pilot outside the grid and a nonmonotonic distance band', () => {
  const recipe = readJson(recipeFile);
  assert.throws(() => buildWorldPlan({ ...recipe, pilotSouthwestTile: [15, 15] }), /pilotSouthwestTile/);
  recipe.tiers.grass[1].untilM = 44;
  assert.throws(() => buildWorldPlan(recipe), /band radii must increase/);
});

test('terrain intent is optional and each landform can stand alone', () => {
  const { terrainIntent, ...recipe } = readJson(recipeFile);
  const legacy = buildWorldPlan(recipe);
  assert.equal(Object.hasOwn(legacy, 'terrainIntent'), false);
  for (const landform of ['ravine', 'plains', 'mountains']) {
    const { terrainIntent: planned, ...rest } = buildWorldPlan({ ...recipe, terrainIntent: { version: 1, landform } });
    assert.deepEqual(planned, { version: 1, landform, places: [], paths: [] });
    assert.equal(JSON.stringify(rest), JSON.stringify(legacy));
  }
  assert.deepEqual(buildWorldPlan({ ...recipe, terrainIntent }).terrainIntent.paths[0].waypointsM,
    [[-432, 39], [-384, 9], [-358, -19]]);
});

test('terrain intent resolves travel order and loops in world metres on an offset grid', () => {
  const recipe = readJson(recipeFile);
  recipe.grid = { ...recipe.grid, minTile: [-1, 2], tilesPerAxis: [4, 3] };
  recipe.pilotSouthwestTile = [-1, 2];
  const places = [{ id: 'summit', xzM: [-20.5, 620.25] }, { id: 'start', xzM: [-384, 384] }, { id: 'east', xzM: [640, 1152] }];
  const path = { id: 'ridge-loop', via: ['start', 'summit', 'east', 'start'], widthM: 6.5, maxGrade: 0 };
  const plan = buildWorldPlan({ ...recipe, terrainIntent: { version: 1, landform: 'mountains', places, paths: [path] } });
  assert.deepEqual(plan.terrainIntent.places, places);
  assert.deepEqual(plan.terrainIntent.paths, [{ ...path, waypointsM: [[-384, 384], [-20.5, 620.25], [640, 1152], [-384, 384]] }]);
});

test('terrain intent rejects invalid landmarks, paths and measurements', () => {
  const recipe = readJson(recipeFile);
  const valid = recipe.terrainIntent;
  const place = valid.places[0];
  const path = valid.paths[0];
  const cases = [
    [null, /terrainIntent.version/],
    [{ ...valid, version: 2 }, /terrainIntent.version/],
    [{ ...valid, landform: 'desert' }, /terrainIntent.landform/],
    [{ ...valid, places: null }, /terrainIntent.places/],
    [{ ...valid, places: [place, place] }, /unique lowercase place ID/],
    [{ ...valid, places: [{ ...place, id: 'Not an ID' }] }, /unique lowercase place ID/],
    ...[[10], [0, Infinity], [-4224.01, 0], [0, 3968.01]].map(xzM =>
      [{ ...valid, places: [{ ...place, xzM }] }, /xzM/]),
    [{ ...valid, paths: {} }, /terrainIntent.paths/],
    [{ ...valid, paths: [path, path] }, /unique lowercase path ID/],
    [{ ...valid, paths: [{ ...path, id: '' }] }, /unique lowercase path ID/],
    [{ ...valid, paths: [{ ...path, via: ['saddle'] }] }, /at least two/],
    [{ ...valid, paths: [{ ...path, via: ['saddle', 'unknown'] }] }, /unknown place/],
    [{ ...valid, places: [{ ...place, xzM: valid.places[1].xzM }, ...valid.places.slice(1)] }, /distinct positions/],
    ...[0, -1, '6', Infinity].map(widthM => [{ ...valid, paths: [{ ...path, widthM }] }, /widthM/]),
    ...[-1, '0.12', NaN].map(maxGrade => [{ ...valid, paths: [{ ...path, maxGrade }] }, /maxGrade/]),
    [{ ...valid, paths: [{ ...path, maxCutM: -1 }] }, /maxCutM/],
    [{ ...valid, paths: [{ ...path, maxFillM: Infinity }] }, /maxFillM/],
  ];
  for (const [terrainIntent, expected] of cases) {
    assert.throws(() => buildWorldPlan({ ...recipe, terrainIntent }), expected);
  }
});

test('world pilot exports adjacent negative and positive tile metadata and refuses reusing its output', (t) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-world-pilot-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const directory = path.join(project, 'first');
  const result = spawnSync(process.execPath, [exporter, recipeFile, directory], { cwd: project, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const manifest = path.join(directory, 'world-plan.json');
  const { pilot, terrainPilot } = readJson(manifest);
  assert.equal(terrainPilot.verifiedEdges, 4);
  assert.deepEqual(terrainPilot.encodingRangeM, [0, 64]);
  assert.equal(terrainPilot.tiles.length, 4);
  for (const { tileX, tileZ, heightmap } of terrainPilot.tiles) {
    const meta = readJson(path.join(directory, heightmap));
    assert.equal(meta.min, 0);
    assert.equal(meta.max, 64);
    assert.equal(meta.res, 129);
    const expected = pilot.find(tile => tile.tileX === tileX && tile.tileZ === tileZ);
    assert.deepEqual([meta.originX, meta.originZ], expected.lowerCornerM);
    assert.equal(fs.statSync(path.join(directory, meta.raw)).size, meta.res ** 2 * 2);
  }
  const before = fs.readFileSync(manifest, 'utf8');
  const repeated = spawnSync(process.execPath, [exporter, recipeFile, directory], { cwd: project, encoding: 'utf8' });
  assert.equal(repeated.status, 1, repeated.stderr);
  assert.match(repeated.stderr, /EEXIST/);
  assert.equal(fs.readFileSync(manifest, 'utf8'), before);
});
