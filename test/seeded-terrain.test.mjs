import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readHeightmap } from '../core/glsl-studies/heightmap.mjs';
import { applyPlan, planInstall } from '../core/kits.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function projectWithTerrain(t, engine, kit) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), `gam3-seeded-${engine}-`));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const plan = planInstall({ kitsDir: path.join(root, 'plugins', engine, 'kits'), name: kit, project });
  applyPlan(plan);
  return project;
}

function runCli(project, ...args) {
  const cli = path.join(project, 'Tools/gam3/glsl-studies/cli.mjs');
  return spawnSync(process.execPath, [cli, ...args], { cwd: project, encoding: 'utf8' });
}

function generate(project, name, ...args) {
  const result = runCli(project, 'generate', '--out', name, ...args);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /GAM3GLSL: generate generator=seeded-v1/);
  const { meta, metres } = readHeightmap(path.join(project, `${name}.json`));
  return { meta, metres, raw: fs.readFileSync(path.join(project, meta.raw)) };
}

test('installed Unity and Unreal tools regenerate seeded tiles in any order and share the R16 borders', (t) => {
  const unity = projectWithTerrain(t, 'unity', 'terrain-from-data');
  const unreal = projectWithTerrain(t, 'unreal', 'world-landscape');
  const res = 17, extent = 252.375, seed = 42;
  const tile = (project, name, x, z, mapSeed = seed) => generate(project, name,
    '--res', String(res), '--extent', String(extent), '--seed', String(mapSeed),
    '--tile-x', String(x), '--tile-z', String(z));
  const unityWest = tile(unity, 'west', -1, 0);
  const unityCenter = tile(unity, 'center', 0, 0);
  const unrealCenter = tile(unreal, 'center', 0, 0);
  const unrealWest = tile(unreal, 'west', -1, 0);
  const unrealSouth = tile(unreal, 'south', 0, -1);
  const differentSeed = tile(unreal, 'different', 0, 0, seed + 1);

  assert.deepEqual(unityWest, unrealWest);
  assert.deepEqual(unityCenter, unrealCenter);
  assert.notDeepEqual(differentSeed.raw, unrealCenter.raw);
  assert.notEqual(Math.min(...unrealCenter.metres), Math.max(...unrealCenter.metres));
  assert.equal(createHash('sha256').update(unityWest.raw).digest('hex'),
    'a9a57cb02ad0025d3bcc6266916fa05a91237f1766968049f0099af2d87abc0a',
    'seeded-v1 R16 output must stay stable for seed 42');

  const center = unityCenter.meta;
  assert.equal(center.generator, 'seeded-v1');
  assert.equal(center.seed, seed);
  assert.equal(center.originX, -extent / 2);
  assert.equal(center.originZ, -extent / 2);
  assert.equal(unrealWest.meta.tileX, -1);
  assert.equal(unrealSouth.meta.tileZ, -1);
  assert.equal(unrealWest.meta.originX + extent, center.originX);
  assert.equal(unrealSouth.meta.originZ + extent, center.originZ);
  assert.deepEqual([center.min, center.max], [0, 64]);
  for (let i = 0; i < res; i++) {
    const centerWest = i * res, westEast = centerWest + res - 1;
    const centerSouth = i, southNorth = (res - 1) * res + i;
    assert.equal(unrealWest.raw.readUInt16LE(westEast * 2), unityCenter.raw.readUInt16LE(centerWest * 2));
    assert.equal(unrealSouth.raw.readUInt16LE(southNorth * 2), unityCenter.raw.readUInt16LE(centerSouth * 2));
    assert.equal(unrealWest.metres[westEast], unityCenter.metres[centerWest]);
    assert.equal(unrealSouth.metres[southNorth], unityCenter.metres[centerSouth]);
  }
});

test('installed Unreal layout samples a seeded tile in centimetres', (t) => {
  if (spawnSync('python3', ['--version']).status !== 0) return t.skip('python3 not available');
  const project = projectWithTerrain(t, 'unreal', 'world-landscape');
  const layout = 'Tools/gam3/world/layout.py';
  const center = generate(project, 'center', '--seed', '0', '--res', '253', '--extent', '252');
  const east = generate(project, 'east', '--seed', '0', '--res', '253', '--extent', '252', '--tile-x', '1');
  assert.equal(center.meta.seed, 0);
  assert.equal(center.meta.tileX, 0);
  const script = [
    'import importlib.util, math, os, sys',
    'spec = importlib.util.spec_from_file_location("layout", sys.argv[1])',
    'layout = importlib.util.module_from_spec(spec); spec.loader.exec_module(layout)',
    'for name, expected in (("center", sys.argv[2]), ("east", sys.argv[3])):',
    '    layout.HEIGHTMAP = os.path.abspath(name + ".json")',
    '    layout._hm = None',
    '    expected_cm = float(expected) * 100 - 25 * layout.road_w(0, 0)',
    '    assert math.isclose(layout.height(0, 0), expected_cm, rel_tol=0, abs_tol=1e-9)',
  ].join('\n');
  const mid = 126 * 253 + 126;
  assert.notEqual(center.metres[mid], east.metres[mid]);
  const run = spawnSync('python3', ['-B', '-c', script, layout, String(center.metres[mid]), String(east.metres[mid])],
    { cwd: project, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr + run.stdout);
});

test('seeded CLI rejects choices that would change the shared-edge sampling', (t) => {
  const project = projectWithTerrain(t, 'unity', 'terrain-from-data');
  const invalid = [
    [['--seed'], /--seed requires a number/],
    [['--seed', '4294967296'], /seed must be an integer/],
    [['--tile-x', '1'], /require --seed/],
    [['--seed', '7', '--tile-z', '-1.5'], /tile-x and tile-z must be integers/],
    [['--seed', '7', '--extent', '0'], /extent must be positive/],
    [['--seed', '7', '--study', 'dune-sea'], /alternative terrain sources/],
    [['--seed', '7', '--originX', '100'], /uses --tile-x and --tile-z/],
    [['--seed', '7', '--sharpen', '0.35'], /does not support --sharpen/],
  ];
  for (const [flags, message] of invalid) {
    const run = runCli(project, 'generate', ...flags);
    assert.equal(run.status, 1, flags.join(' '));
    assert.match(run.stdout, message);
  }
  generate(project, 'plain', '--seed', '7', '--res', '17');
  const sharpened = runCli(project, 'sharpen', '--height', 'plain.json');
  assert.equal(sharpened.status, 1);
  assert.match(sharpened.stdout, /does not support heightmap sharpening/);
});
