import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const unreal = fileURLToPath(new URL('../plugins/unreal/', import.meta.url));
const cli = path.join(unreal, 'scripts', 'gam3.mjs');
const probe = path.join(unreal, 'kits', 'camera-motion', 'tests', 'camera-motion.test.cpp');
const source = 'Source/CameraProbe/Gam3CameraMotion';
const projectFile = 'CameraProbe.uproject';

function fixture(t) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-camera-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  fs.writeFileSync(path.join(project, projectFile), JSON.stringify({
    FileVersion: 3, Modules: [{ Name: 'CameraProbe', Type: 'Runtime' }],
  }));
  return project;
}

function install(project, ...extra) {
  return JSON.parse(execFileSync(process.execPath,
    [cli, 'install', 'camera-motion', '--project', project, '--json', ...extra], { encoding: 'utf8' }));
}

test('camera-motion installs through the Unreal CLI and plans an identical reinstall', (t) => {
  const project = fixture(t);
  const plan = install(project);
  assert.deepEqual(plan.params, { MODULE: 'CameraProbe' });
  assert.deepEqual(plan.requires_missing, []);
  assert.deepEqual(plan.writes.map(({ path: file, action }) => [file, action]), [
    [`${source}/Gam3CameraMotionMath.h`, 'create'],
    [`${source}/Gam3FollowCamera.cpp`, 'create'],
    [`${source}/Gam3FollowCamera.h`, 'create'],
  ]);
  assert.deepEqual(fs.readdirSync(project), [projectFile]);

  const applied = install(project, '--apply');
  assert.equal(applied.applied, true);
  assert.deepEqual(install(project).writes.map(({ action }) => action), ['identical', 'identical', 'identical']);
  const lock = JSON.parse(fs.readFileSync(path.join(project, '.gam3', 'lock.json'), 'utf8'));
  assert.equal(lock.kits['camera-motion'].params.MODULE, 'CameraProbe');
});

test('the installed camera math passes standalone C++ regressions', (t) => {
  const candidates = process.env.CXX ? [process.env.CXX] : ['clang++', 'g++', 'c++'];
  const compiler = candidates.find((candidate) => {
    const result = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    return result.status === 0;
  });
  if (!compiler) {
    if (process.env.CXX) assert.fail(`CXX could not be run: ${process.env.CXX}`);
    t.skip('requires a C++17 compiler; set CXX to its executable');
    return;
  }

  const project = fixture(t);
  install(project, '--apply');
  const exe = path.join(project, process.platform === 'win32' ? 'camera-probe.exe' : 'camera-probe');
  execFileSync(compiler, ['-std=c++17', '-Wall', '-Wextra', '-Werror', '-pedantic',
    '-I', path.join(project, source), probe, '-o', exe], { stdio: 'pipe' });
  execFileSync(exe, [], { stdio: 'pipe' });
});
