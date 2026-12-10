import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { applyPlan, planInstall } from '../core/kits.mjs';

const kitsDir = path.resolve(import.meta.dirname, '../plugins/unreal/kits');

function installed(t) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-movement-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  for (const name of ['ue-driver', 'ready-gate', 'game-tests', 'movement-fixtures']) {
    const plan = planInstall({ kitsDir, name, project, params: { MODULE: 'MovementTest', MODULE_API: 'MOVEMENTTEST_API' } });
    assert.deepEqual(plan.requires_missing, []);
    applyPlan(plan);
  }
  const tools = path.join(project, 'Tools/gam3');
  return { project, tools, entry: path.join(tools, 'ue_movement.mjs') };
}

test('installed movement CLI plans the same ramp and wall cases with private logs', async (t) => {
  const { project, entry } = installed(t);
  const { movementRuns } = await import(pathToFileURL(entry));
  const logDir = path.join(project, 'my run logs');
  const runs = movementRuns(['--map', 'L_Movement', '--slope-limit', '46.5', '--key', 'Up', '--log-dir', logDir]);
  assert.deepEqual(runs.map(({ name }) => name), ['slope-low', 'slope-high', 'thin-wall']);
  for (const { name, args } of runs) {
    assert.deepEqual(args.slice(1, 7), ['--tests', 'Gam3MovementFixture', '--map', '/Game/Maps/L_Movement', '--profile', 'blind']);
    assert.equal(args[8], path.join(logDir, `movement-${name}.log`));
    assert.ok(args.includes(`-Gam3MovementCase=${name}`));
    assert.ok(args.includes('-Gam3MovementMap=/Game/Maps/L_Movement'));
    assert.ok(args.includes('-Gam3MovementKey=Up'));
    assert.equal(args.includes('-Gam3MovementSlope=46.5'), name !== 'thin-wall');
  }
  assert.throws(() => movementRuns(['--slope-limit', '88']), /angles between/);
  assert.throws(() => movementRuns(['--case', 'slope-high', '--require-tunnel-speed']), /thin-wall case/);
  assert.throws(() => movementRuns(['--map', '../RealLevel']), /invalid map/);
  assert.throws(() => movementRuns(['--warmup-frames', '3.5']), /fractional/);
  assert.throws(() => movementRuns(['--', '-fps=60']), /Usage/);
  assert.throws(() => movementRuns(['--key', 'W', '--boost-key', 'w']), /keys must differ/);
});

test('installed entrypoint launches a separate control and wall case and forwards failure', (t) => {
  const { project, tools, entry } = installed(t);
  const native = fs.readFileSync(path.join(project, 'Source/MovementTest/Gam3MovementFixture.cpp'), 'utf8');
  assert.match(native, /SweepSingleByChannel/);
  assert.match(native, /unobstructed_full_crossing_in_one_frame/);
  fs.writeFileSync(path.join(tools, 'ue_test.mjs'), `
const args = process.argv.slice(2);
const scenario = args.find((arg) => arg.startsWith('-Gam3MovementCase=')).split('=')[1];
console.log(JSON.stringify({ scenario, args }));
process.exit(scenario === process.env.FAIL_CASE ? 1 : 0);
`);

  function run(failCase) {
    return spawnSync(process.execPath, [entry, '--case', 'thin-wall', '--require-tunnel-speed',
      '--boost-key', 'LeftShift', '--warmup-frames', '12', '--wall-thickness', '2.5'], {
      cwd: project,
      env: { ...process.env, FAIL_CASE: failCase, GAM3_LOG_DIR: path.join(project, 'logs') },
      encoding: 'utf8',
    });
  }

  const passed = run('');
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, /GAM3MOVEMENT: ok cases=2 failed=0/);
  const failed = run('thin-wall-control');
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stdout, /GAM3MOVEMENT: FAILED cases=2 failed=1/);
  const invocations = failed.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  assert.deepEqual(invocations.map(({ scenario }) => scenario), ['thin-wall-control', 'thin-wall']);
  for (const { scenario, args } of invocations) {
    assert.equal(args[7], path.join(project, 'logs', `movement-${scenario}.log`));
    for (const option of ['-Gam3MovementBoost=LeftShift', '-Gam3MovementWarmup=12',
      '-Gam3MovementThickness=2.5', '-Gam3MovementRequireTunnelSpeed']) assert.ok(args.includes(option));
  }
});

test('movement feel requires explicit valid speed, distance and frame bounds', async (t) => {
  const { project, tools, entry } = installed(t);
  const { movementRuns } = await import(pathToFileURL(entry));
  const configFile = path.join(project, 'movement feel.json');
  const profile = {
    ground: {
      reverseKey: 'S',
      acceleration: { frame: 6, minSpeed: 180, maxSpeed: 270 },
      cruise: { frame: 24, minSpeed: 570, maxSpeed: 610 },
      braking: { frames: 12, maxSpeed: 20, maxDistance: 90 },
      reversal: { frames: 12, minSpeed: 200, maxSpeed: 610 },
    },
    air: {
      jumpKey: 'SpaceBar', rightKey: 'D',
      approach: { frames: 24, minSpeed: 570, maxSpeed: 610 },
      takeoffFrames: 2, steering: { frames: 5, minSpeedChange: 20, maxSpeedChange: 160 },
    },
  };
  fs.writeFileSync(configFile, JSON.stringify(profile));
  const args = ['--case', 'feel', '--feel-config', configFile];
  const [ground, air] = movementRuns(args);
  assert.equal(ground.name, 'ground-feel');
  assert.equal(air.name, 'air-control');
  assert.ok(ground.args.includes('-Gam3FeelBrakeFrames=12'));
  assert.ok(ground.args.includes('-Gam3FeelDistanceMax=90'));
  assert.ok(ground.args.includes('-Gam3FeelReverseKey=S'));
  assert.ok(air.args.includes('-Gam3FeelTakeoffFrames=2'));
  assert.ok(air.args.includes('-Gam3FeelSteerMax=160'));
  assert.ok(air.args.includes('-Gam3FeelJumpKey=SpaceBar'));
  assert.ok(!air.args.some((option) => option.startsWith('-Gam3FeelBrake')));
  assert.throws(() => movementRuns(['--case', 'air-control']), /require --feel-config/);
  assert.throws(() => movementRuns([...args, '--key', 'D']), /distinct mapped keys/);
  fs.writeFileSync(path.join(tools, 'ue_test.mjs'), `
const args = process.argv.slice(2);
console.log(JSON.stringify(args[args.indexOf('--log') + 1]));
`);
  const logParent = path.join(project, 'feel logs');
  const run = () => spawnSync(process.execPath, [entry, ...args, '--log-dir', logParent], { cwd: project, encoding: 'utf8' });
  const first = run();
  const second = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(second.status, 0, second.stderr);
  const logs = (r) => r.stdout.split('\n').filter((row) => row.startsWith('"')).map((row) => JSON.parse(row));
  assert.deepEqual(logs(first).map((file) => path.basename(file)), ['movement-ground-feel.log', 'movement-air-control.log']);
  assert.equal(path.dirname(path.dirname(logs(first)[0])), logParent);
  assert.notEqual(path.dirname(logs(first)[0]), path.dirname(logs(second)[0]));
  profile.ground.acceleration.maxSpeed = profile.ground.cruise.minSpeed;
  fs.writeFileSync(configFile, JSON.stringify(profile));
  assert.throws(() => movementRuns(args), /inconsistent speed or frame bounds/);
});

test('jump entrypoint uses a fresh successful control and propagates boundary failures', async (t) => {
  const { project, tools } = installed(t);
  const entry = path.join(tools, 'ue_jump.mjs');
  const { jumpConfig, controlTicks } = await import(pathToFileURL(entry));
  const args = ['--coyote-last-tick', '1', '--buffer-last-tick', '3', '--jump-key', 'SpaceBar',
    '--case', 'buffer-held', '--log-dir', path.join(project, 'jump logs')];
  const valid = 'GAM3JUMP: ticks left=8 landed=21 second=0 pressed=0 released=0 first_commit=0 commits=0';
  assert.deepEqual(controlTicks(`${valid}\n${valid}`, jumpConfig(args)), { left: 8, landed: 21 });
  assert.throws(() => controlTicks(valid.replace('landed=21', 'landed=11'), jumpConfig(args)), /isolate both windows/);
  assert.throws(() => controlTicks(valid.replace('commits=0', 'commits=1'), jumpConfig(args)), /unambiguous drop/);
  assert.throws(() => jumpConfig(['--coyote-last-tick', '1']), /buffer-last-tick/);
  fs.writeFileSync(path.join(tools, 'ue_test.mjs'), `
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const scenario = args.find((arg) => arg.startsWith('-Gam3JumpCase=')).split('=')[1];
const log = args[args.indexOf('--log') + 1];
fs.mkdirSync(path.dirname(log), { recursive: true });
fs.writeFileSync(log, scenario === 'control' && process.env.GAM3_MOCK_CONTROL !== 'invalid' ? ${JSON.stringify(valid)} : '');
console.log(JSON.stringify({ scenario, args }));
process.exit(scenario === process.env.GAM3_MOCK_FAILED_CASE ? 1 : 0);
`);
  function run(failCase = '', control = '') {
    return spawnSync(process.execPath, [entry, ...args], {
      cwd: project, encoding: 'utf8',
      env: { ...process.env, GAM3_MOCK_FAILED_CASE: failCase, GAM3_MOCK_CONTROL: control },
    });
  }
  const green = run();
  assert.equal(green.status, 0, green.stderr);
  assert.match(green.stdout, /GAM3JUMP: ok cases=2 failed=0/);
  const invocations = green.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  assert.deepEqual(invocations.map(({ scenario }) => scenario), ['control', 'buffer-held']);
  assert.ok(!invocations[0].args.some((arg) => arg.startsWith('-Gam3JumpLeft=')));
  assert.ok(invocations[1].args.includes('-Gam3JumpLeft=8'));
  assert.ok(invocations[1].args.includes('-Gam3JumpLanded=21'));
  const onlyLog = (run) => run.stdout.match(/^GAM3JUMP: logs=(.+)$/m)?.[1];
  const invocationLog = ({ args: launch }) => launch[launch.indexOf('--log') + 1];
  assert.equal(path.dirname(onlyLog(green)), path.join(project, 'jump logs'));
  assert.deepEqual(invocations.map((launch) => path.dirname(invocationLog(launch))), [onlyLog(green), onlyLog(green)]);
  const red = run('buffer-held');
  assert.equal(red.status, 1, red.stderr);
  assert.match(red.stdout, /GAM3JUMP: FAILED cases=2 failed=1/);
  assert.notEqual(onlyLog(red), onlyLog(green));
  const noControl = run('', 'invalid');
  assert.equal(noControl.status, 1);
  assert.match(noControl.stderr, /unambiguous drop/);
  assert.doesNotMatch(noControl.stdout, /case=buffer-held/);
});
