import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyPlan, planInstall } from '../core/kits.mjs';

const kitsDir = fileURLToPath(new URL('../plugins/unreal/kits/', import.meta.url));
const script = path.join('Tools', 'gam3', 'compare_flybys.mjs');

function fixture(t) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-flybys-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const reports = path.join(project, 'Saved', 'gam3-perf');
  fs.mkdirSync(reports, { recursive: true });
  const params = { MODULE: 'Game', MODULE_API: 'GAME_API' };
  for (const name of ['world-landscape', 'perf-pass']) applyPlan(planInstall({ kitsDir, name, project, params }));
  const example = path.join(project, 'Tools', 'gam3', 'world', 'foliage-flyby.example.json');
  const route = JSON.parse(fs.readFileSync(example, 'utf8'));

  const write = (name, report = {}, data = route) => {
    const segments = route.flyby.points.slice(1).map((_, index) => ({
      label: `leg ${index + 1}`, frames: 480, p99_ms: 18, gpu_ms: 10,
    }));
    fs.writeFileSync(path.join(reports, `${name}.json`), JSON.stringify({
      name, scenario: 'flyby', map: route.flyby.map, resolution: '1920x1080', segments, ...report,
    }));
    fs.writeFileSync(path.join(reports, `_data_${name}.json`), JSON.stringify(data));
  };
  const compare = () => spawnSync(process.execPath, [path.join(project, script), 'mesh.json', 'impostor.json'], {
    cwd: reports, encoding: 'utf8',
  });
  const compareSuite = (suite) => {
    const config = path.join(reports, 'suite.json');
    fs.writeFileSync(config, JSON.stringify(suite));
    return spawnSync(process.execPath, [path.join(project, script), '--suite', config], {
      cwd: project, encoding: 'utf8',
    });
  };
  write('mesh');
  return { compare, compareSuite, write, route };
}

test('the installed fly-by comparison pairs all legs and shows unsupported GPU timing', (t) => {
  const { compare, write, route } = fixture(t);
  const segments = route.flyby.points.slice(1).map((_, index) => ({
    label: `leg ${index + 1}`, frames: 500, p99_ms: 17.5 + index, gpu_ms: index === 1 ? 0 : 8,
  }));
  write('impostor', { segments: segments.reverse() });
  const result = compare();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\| leg 1 \| 480 → 500 \| 18\.00 → 17\.50 \(-0\.50\) \| 10\.00 → 8\.00 \(-2\.00\) \|/);
  assert.match(result.stdout, /\| leg 2 \| 480 → 500 \| 18\.00 → 18\.50 \(\+0\.50\) \| unavailable \|/);
  assert.equal(result.stdout.split('\n').filter((line) => line.startsWith('| leg ')).length, segments.length);
});

test('fly-by comparison refuses a different map, resolution, camera or leg duration', (t) => {
  const { compare, write, route } = fixture(t);
  for (const [report, field] of [[{ map: '/Game/Maps/Other' }, 'maps'], [{ resolution: '1280x720' }, 'resolutions']]) {
    write('impostor', report);
    const result = compare();
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes(`fly-by ${field} differ`), result.stderr);
  }
  const moved = structuredClone(route);
  moved.flyby.points[0][0] += 100;
  write('impostor', {}, moved);
  let result = compare();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /camera paths or leg durations differ/);

  const retimed = structuredClone(route);
  retimed.flyby.points[1].push(4);
  write('impostor', {}, retimed);
  result = compare();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /camera paths or leg durations differ/);
});

test('fly-by comparison refuses a partial report', (t) => {
  const { compare, write } = fixture(t);
  write('impostor', { segments: [{ label: 'leg 1', frames: 4, p99_ms: 20, gpu_ms: 10 }] });
  const result = compare();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /reported legs do not cover the camera route/);
});

test('the installed fly-by suite compares paired trials for each variant and leg', (t) => {
  const { compareSuite, write, route } = fixture(t);
  const writeTrials = (name, p99, gpu, frames) => ({
    name,
    reports: p99.map((value, trial) => {
      const report = `${name}-${trial + 1}`;
      const segments = route.flyby.points.slice(1).map((_, leg) => ({
        label: `leg ${leg + 1}`, frames: frames[trial], p99_ms: value + leg, gpu_ms: gpu[trial],
      }));
      write(report, { segments: segments.reverse() });
      return `${report}.json`;
    }),
  });
  const baseline = writeTrials('mesh', [10, 20, 40], [8, 10, 12], [480, 480, 480]);
  const impostor = writeTrials('impostor', [20, 43, 24], [7, 0, 9], [490, 500, 510]);
  const splat = writeTrials('splat', [9, 17, 44], [9, 11, 15], [475, 481, 485]);
  const result = compareSuite({ baseline, variants: [impostor, splat] });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /baseline mesh · 3 trial\(s\) per group/);
  assert.ok(result.stdout.includes('| impostor | leg 1 | 480 → 490–510 | 20.00 → 24.00 (Δ +10.00, -16.00 to +23.00) | unavailable (2/3 pairs) |'), result.stdout);
  assert.ok(result.stdout.includes('| splat | leg 2 | 480 → 475–485 | 21.00 → 18.00 (Δ -1.00, -3.00 to +4.00) | 10.00 → 11.00 (Δ +1.00, +1.00 to +3.00) |'), result.stdout);
  assert.equal(result.stdout.split('\n').filter((line) => line.startsWith('| impostor ') || line.startsWith('| splat ')).length,
    2 * (route.flyby.points.length - 1));
});

test('fly-by suites reject unpaired, mismatched or reused reports', (t) => {
  const { compareSuite, write, route } = fixture(t);
  write('mesh-2');
  write('impostor');
  const moved = structuredClone(route);
  moved.flyby.points[0][0] += 100;
  write('impostor-2', {}, moved);
  const baseline = { name: 'mesh', reports: ['mesh.json', 'mesh-2.json'] };
  const impostor = { name: 'impostor', reports: ['impostor.json', 'impostor-2.json'] };
  for (const [variant, error] of [
    [{ ...impostor, reports: ['impostor.json'] }, /impostor has 1 trials, expected 2/],
    [impostor, /camera paths or leg durations differ between mesh and impostor-2/],
    [{ ...impostor, reports: ['impostor.json', './mesh.json'] }, /report is listed twice: \.\/mesh\.json/],
    [{ ...impostor, name: 'mesh' }, /expected a unique group name/],
    [null, /expected a unique group name/],
  ]) {
    const result = compareSuite({ baseline, variants: [variant] });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, error);
    assert.equal(result.stdout, '');
  }
});
