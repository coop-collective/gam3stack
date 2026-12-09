import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const unreal = fileURLToPath(new URL('../plugins/unreal/', import.meta.url));
const cli = path.join(unreal, 'scripts', 'gam3.mjs');
const probe = path.join(unreal, 'kits', 'crowd-steering', 'tests', 'crowd-steering.test.cpp');
const source = path.join('Source', 'CrowdProbe', 'Gam3CrowdSteering');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-crowd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'CrowdProbe.uproject'), JSON.stringify({
    FileVersion: 3, Modules: [{ Name: 'CrowdProbe', Type: 'Runtime' }],
  }));
  return dir;
}

function install(project, kit, ...extra) {
  return JSON.parse(execFileSync(process.execPath,
    [cli, 'install', kit, '--project', project, '--json', ...extra], { encoding: 'utf8' }));
}

test('crowd steering extends the installed Mass Swarm without updating its files', (t) => {
  const project = fixture(t);
  const initial = install(project, 'crowd-steering');
  assert.deepEqual(initial.requires_missing, ['mass-swarm']);
  assert.equal(install(project, 'mass-swarm', '--apply').applied, true);
  const plan = install(project, 'crowd-steering', '--apply');
  assert.equal(plan.applied, true);
  assert.deepEqual(plan.requires_missing, []);
  assert.deepEqual(plan.params, { MODULE: 'CrowdProbe', MODULE_API: 'CROWDPROBE_API' });
  assert.deepEqual(plan.writes.map(({ action }) => action), ['create', 'create', 'create']);
  assert.ok(install(project, 'mass-swarm').writes.every(({ action }) => action === 'identical'));
  const header = fs.readFileSync(path.join(project, source, 'Gam3CrowdSteeringProcessor.h'), 'utf8');
  assert.match(header, /CROWDPROBE_API FGam3CrowdSteeringFragment/);
});

test('the installed steering math matches brute force and bounds crowd velocity', (t) => {
  const candidates = process.env.CXX ? [process.env.CXX] : ['clang++', 'g++', 'c++'];
  const compiler = candidates.find((name) => spawnSync(name, ['--version']).status === 0);
  if (!compiler) {
    if (process.env.CXX) assert.fail(`CXX could not be run: ${process.env.CXX}`);
    return t.skip('requires a C++17 compiler; set CXX to its executable');
  }

  const project = fixture(t);
  install(project, 'mass-swarm', '--apply');
  install(project, 'crowd-steering', '--apply');
  const exe = path.join(project, process.platform === 'win32' ? 'crowd-probe.exe' : 'crowd-probe');
  execFileSync(compiler, ['-std=c++17', '-O2', '-Wall', '-Wextra', '-Werror', '-pedantic',
    '-I', path.join(project, source), probe, '-o', exe], { stdio: 'pipe' });
  execFileSync(exe, [], { stdio: 'pipe' });
});
