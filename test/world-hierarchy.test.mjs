import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const probe = fileURLToPath(new URL('../evals/world-hierarchy/probe.cpp', import.meta.url));

test('C++ hierarchy keeps placement IDs, density and stand coverage through cell regeneration', (t) => {
  const candidates = process.env.CXX ? [process.env.CXX] : ['clang++', 'g++', 'c++'];
  const compiler = candidates.find(name => spawnSync(name, ['--version']).status === 0);
  if (!compiler) {
    if (process.env.CXX) assert.fail(`CXX could not be run: ${process.env.CXX}`);
    return t.skip('requires a C++17 compiler; set CXX to its executable');
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-world-hierarchy-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const binary = path.join(directory, process.platform === 'win32' ? 'probe.exe' : 'probe');
  execFileSync(compiler, ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', '-pedantic', probe, '-o', binary], { cwd: directory });
  const run = (...args) => execFileSync(binary, args, { cwd: directory, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const report = JSON.parse(run('--seed', '42'));
  assert.deepEqual(JSON.parse(run('--seed', '42', '--reverse')), report, 'seed 42');
  assert.notEqual(JSON.parse(run('--seed', '43')).placementDigest, report.placementDigest);
  assert.equal(report.sizeM, 1024);
  assert.equal(report.fineCells, 64);
  assert.equal(report.proxyPages, 4);
  assert.equal(report.placements, Object.values(report.habitats).reduce((sum, { trees }) => sum + trees, 0));
  const density = ({ trees, areaM2 }) => trees / areaM2 * 10_000;
  assert.ok(density(report.habitats.forest) > 280, 'seed 42 closed stand');
  assert.ok(density(report.habitats.open) < 25, 'seed 42 open patch');

  assert.equal(report.route.maxBuildsPerTick, 2);
  assert.ok(report.route.maxResidentFineCells < report.fineCells);
  assert.ok(report.route.fallbackCellTicks > 0);
  assert.ok(report.route.restoredProxySlots > 0);
  assert.ok(report.route.rebuiltFineCells > 0);

  const placements = run('--seed', '42', '--placements');
  assert.equal(placements, run('--seed', '42', '--placements', '--reverse'), 'seed 42 rows');
  const [header, ...rows] = placements.trim().split('\n');
  assert.equal(header.trimEnd(), 'cellX,cellZ,anchorX,anchorZ,xCm,zCm,species,heightCm');
  assert.equal(rows.length, report.placements);
  const ids = new Set();
  for (const row of rows) {
    const [cellX, cellZ, anchorX, anchorZ, xCm, zCm] = row.split(',').map(Number);
    assert.equal(Math.floor(xCm / 12800), cellX);
    assert.equal(Math.floor(zCm / 12800), cellZ);
    ids.add(`${anchorX},${anchorZ}`);
  }
  assert.equal(ids.size, report.placements);

  const large = JSON.parse(run('--seed', '42', '--size-m', '8192'));
  assert.deepEqual(JSON.parse(run('--seed', '42', '--size-m', '8192', '--reverse')), large);
  assert.equal(large.sizeM, 8192);
  assert.equal(large.fineCells, 4096);
  assert.equal(large.proxyPages, 256);
  assert.ok(large.placements > 1_000_000 && large.route.maxResidentFineCells <= 25);
  assert.equal(large.route.maxBuildsPerTick, 2);
  assert.ok(large.route.maxResidentFineTrees < large.placements);
  const incompatible = spawnSync(binary, ['--size-m', '8191'], { cwd: directory, encoding: 'utf8' });
  assert.equal(incompatible.status, 1);
  assert.match(incompatible.stderr, /positive multiple of 1024/);
});
