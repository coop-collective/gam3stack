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
