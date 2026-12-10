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
  write('mesh');
  return { compare, write, route };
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
