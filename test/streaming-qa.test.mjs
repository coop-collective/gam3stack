import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../plugins/unreal/scripts/gam3.mjs', import.meta.url));
const dependencies = ['ue-driver', 'ready-gate', 'walk-bot'];
const kitName = 'streaming-qa';
const routeText = '# x,y,floor_z\n0,0,15\n18000,0,20 # slope ends\n';
const gate = 'LogTemp: Display: GAM3READY: ok frames=35 waited=1.2s';
const arrival = 'LogTemp: Display: GAM3STREAMQA: arrival waypoint=2/2 ready=0 collision=1 streamed_floor=1 pawn=(17995,0,95) floor_z=20';
const stream = 'LogTemp: Display: GAM3STREAMQA: done result=ok route=2/2 samples=810 streamable_cells=42 baseline_loaded=4 peak_loaded=9 loads=6 unloads=3 streamed_floors=1 pending_arrivals=1 ready_frames=10 game_s=25.1 wall_s=25.8';
const walk = 'LogTemp: Display: GAM3WALK: done mode=route seed=1 route=2/2 stuck=0 fell=0 slide=0 speed=0 nan=0 camera_inside=0 other=0';
const complete = [gate, arrival, stream, walk].join('\n');

function fixture(t) {
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-streaming-')));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const uproject = path.join(project, 'Boundary.uproject');
  fs.writeFileSync(uproject, JSON.stringify({ Modules: [{ Name: 'Boundary', Type: 'Runtime' }] }));
  const route = path.join(project, 'boundary route.csv');
  fs.writeFileSync(route, routeText);
  const tools = path.join(project, 'Tools', 'gam3');
  return { project, tools, uproject, route, entry: path.join(tools, 'ue_streaming.mjs') };
}

function install(project, name, apply) {
  const result = spawnSync(process.execPath, [cli, 'install', name, '--project', project, '--json',
    ...(apply ? ['--apply'] : [])], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function installed(t) {
  const f = fixture(t);
  for (const name of [...dependencies, kitName]) install(f.project, name, true);
  return f;
}

test('Unreal install plans the dependencies, detects the game module and installs the launcher and example', (t) => {
  const { project, entry } = fixture(t);
  const plan = install(project, kitName, false);
  assert.deepEqual(plan.requires_missing, dependencies);
  assert.deepEqual(plan.params, { MODULE: 'Boundary' });
  assert.deepEqual(plan.writes.map(({ path: file }) => file), [
    'Source/Boundary/Gam3StreamingQA.cpp', 'Source/Boundary/Gam3StreamingQA.h',
    'Tools/gam3/streaming-route.example.csv', 'Tools/gam3/ue_streaming.mjs',
  ]);
  assert.equal(fs.existsSync(entry), false);

  for (const name of dependencies) install(project, name, true);
  assert.equal(install(project, kitName, true).applied, true);
  assert.deepEqual(install(project, kitName, false).writes.map(({ action }) => action),
    ['identical', 'identical', 'identical', 'identical']);
  assert.equal(fs.existsSync(entry), true);
});

test('installed parser accepts documented waypoints and rejects ambiguous or non-finite coordinates', async (t) => {
  const { entry, tools } = installed(t);
  const { readWaypoints } = await import(pathToFileURL(entry));
  assert.deepEqual(readWaypoints(routeText), [[0, 0, 15], [18000, 0, 20]]);
  assert.deepEqual(readWaypoints('-.25, .5, 4.\r\n 1e4, -25, +6.2e1'), [[-0.25, 0.5, 4], [10000, -25, 62]]);
  const roundTrip = readWaypoints(fs.readFileSync(path.join(tools, 'streaming-route.example.csv'), 'utf8'));
  assert.deepEqual(roundTrip.slice(3), roundTrip.slice(0, 2).reverse());

  for (const invalid of ['0,2', '1,,3', '1,2,3,4', '1,NaN,3', '0x10,2,3', '1,2,1e400']) {
    assert.throws(() => readWaypoints(`0,0,0\n${invalid}`), /route line 2 must contain finite x,y,floor_z/);
  }
  assert.throws(() => readWaypoints('250,250,0\n250,250,20'), /repeats the prior waypoint/);
  assert.throws(() => readWaypoints('# Nothing yet\n0,0,0'), /at least two waypoints/);
});

test('installed verdict requires successful startup, verified route and floor, churn, settling, and a clean exit', async (t) => {
  const { entry } = installed(t);
  const { evaluateRun } = await import(pathToFileURL(entry));
  const options = { pointCount: 2, minLoads: 5, minUnloads: 3, settleFrames: 10 };
  const engine = { code: 0, signal: null };
  assert.deepEqual(evaluateRun(complete, engine, options).reasons, []);

  const cases = [
    [complete.replace(gate, ''), 'ready_none'],
    [complete.replace(gate, 'GAM3READY: TIMEOUT waiting=stream'), 'ready_timeout'],
    [complete.replace(stream, ''), 'no_stream_verdict'],
    [complete.replace('result=ok', 'result=world_partition_required'), 'world_partition_required'],
    [complete.replace('result=ok', 'result=streaming_disabled'), 'streaming_disabled'],
    [complete.replace('result=ok', 'result=arrival_collision'), 'arrival_collision'],
    [complete.replace('streamed_floors=1', 'streamed_floors=0'), 'invalid_stream_measurements'],
    [complete.replace('unloads=3', 'unloads=2'), 'invalid_stream_measurements'],
    [complete.replace('ready_frames=10', 'ready_frames=9'), 'invalid_stream_measurements'],
    [complete.replace('peak_loaded=9', 'peak_loaded=43'), 'invalid_stream_measurements'],
    [complete.replace('loads=6', 'loads=?'), 'invalid_stream_measurements'],
    [complete.replace(walk, ''), 'no_walk_verdict'],
    [complete.replace('route=2/2 stuck=0', 'route=1/2 stuck=0'), 'walk_failed'],
    [complete.replace('camera_inside=0', 'camera_inside=1'), 'walk_failed'],
    [`${complete}\nLogOutputDevice: Error: unexpected native failure`, 'fatal_engine_log'],
  ];
  for (const [log, expected] of cases) assert.ok(evaluateRun(log, engine, options).reasons.includes(expected), expected);
  for (const [failed, expected] of [[{ code: 1 }, 'engine_exit'], [{ ...engine, killedBy: 'timeout' }, 'timeout']]) {
    assert.ok(evaluateRun(complete, failed, options).reasons.includes(expected), expected);
  }
});

test('installed entry point passes the whole route path and limits to Unreal and exits on the verdict', (t) => {
  const { project, tools, entry, route, uproject } = installed(t);
  const log = path.join(project, 'this run.log');
  const fakeLog = path.join(project, 'simulated output.txt');
  const invocation = path.join(project, 'invocation.json');
  fs.renameSync(path.join(tools, 'ue_env.mjs'), path.join(tools, 'ue_env.real.mjs'));
  fs.writeFileSync(path.join(tools, 'ue_env.mjs'), `
    import fs from 'node:fs';
    export * from './ue_env.real.mjs';
    export async function runUnreal(cfg, editor, args, options) {
      fs.writeFileSync(process.env.GAM3_STREAM_QA_INVOCATION, JSON.stringify({ editor, args, options }));
      fs.copyFileSync(process.env.GAM3_STREAM_QA_LOG, options.logFile);
      return { code: 0, signal: null };
    }
  `);

  function run(fakeText, extras = []) {
    fs.writeFileSync(fakeLog, fakeText);
    return spawnSync(process.execPath, [entry, '--map', 'L_Boundary', '--route', route, '--profile', 'blind',
      '--seconds', '70', '--timeout', '100', '--ready-timeout', '30', '--log', log,
      '--settle-frames', '4', '--floor-tolerance', '20', '--min-loads', '4', '--min-unloads', '2',
      '--input', 'movement', ...extras], {
      cwd: project,
      env: { ...process.env, UE_ROOT: project, GAM3_STREAM_QA_INVOCATION: invocation, GAM3_STREAM_QA_LOG: fakeLog },
      encoding: 'utf8',
    });
  }

  const passed = run(complete);
  assert.equal(passed.status, 0, passed.stderr || passed.stdout);
  assert.match(passed.stdout, /waypoint=2\/2 ready=0 collision=1 streamed_floor=1/);
  assert.match(passed.stdout, /GAM3STREAMQA: ok route=2\/2 .* peak_loaded=9 loads=6 unloads=3 .* ready=ok profile=blind/);
  const launched = JSON.parse(fs.readFileSync(invocation, 'utf8'));
  assert.deepEqual(launched.args.slice(0, 2), [uproject, '/Game/Maps/L_Boundary']);
  for (const arg of ['-nullrhi', '-Gam3StreamingQA', '-Gam3Bot=route', '-Gam3BotSeconds=0', `-Gam3BotRouteFile=${route}`,
    '-Gam3StreamingQASeconds=70', '-Gam3StreamingQAFloorTolerance=20', '-Gam3StreamingQAMinLoads=4',
    '-Gam3StreamingQAMinUnloads=2', '-Gam3StreamingQASettleFrames=4', '-Gam3ReadyTimeout=30', '-Gam3BotInput=movement']) {
    assert.ok(launched.args.includes(arg), arg);
  }
  assert.equal(launched.options.logFile, log);
  assert.equal(launched.options.timeoutSec, 100);

  const failed = run(complete.replace('result=ok', 'result=no_streamed_floor'));
  assert.equal(failed.status, 1, failed.stderr || failed.stdout);
  assert.match(failed.stdout, /GAM3STREAMQA: FAILED .* reasons=no_streamed_floor/);

  fs.writeFileSync(path.join(project, 'this run.ue.log'), complete);
  const stale = run('');
  assert.equal(stale.status, 1, stale.stderr || stale.stdout);
  assert.match(stale.stdout, /reasons=ready_none,no_stream_verdict,no_walk_verdict/);

  fs.rmSync(invocation);
  const invalid = run(complete, ['--min-unloads', '0']);
  assert.equal(invalid.status, 2, invalid.stderr || invalid.stdout);
  assert.match(invalid.stderr, /--min-unloads must be a positive 32-bit integer/);
  assert.equal(fs.existsSync(invocation), false);

  const sameFile = run(complete, ['--log', route]);
  assert.equal(sameFile.status, 2, sameFile.stderr || sameFile.stdout);
  assert.match(sameFile.stderr, /log path must differ from the route/);
  assert.equal(fs.readFileSync(route, 'utf8'), routeText);
});
