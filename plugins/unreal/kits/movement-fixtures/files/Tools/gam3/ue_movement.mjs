#!/usr/bin/env node
// Run each fixture case in a fresh game process. The installed game-tests runner provides the verdict.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeMap, parseArgs, PROJ, runMain, start } from './ue_env.mjs';

const cases = ['slope-low', 'slope-high', 'thin-wall'];
const feelCases = ['ground-feel', 'air-control'];
const runner = fileURLToPath(new URL('./ue_test.mjs', import.meta.url));
const usage = `Usage: node Tools/gam3/ue_movement.mjs [--case all|slope-low|slope-high|thin-wall|feel|ground-feel|air-control]
  [--map L_Gam3Movement] [--key W] [--frames 180] [--timeout 600] [--log-dir DIR]
  [--slope-limit DEG] [--angle-margin DEG] [--wall-thickness CM] [--warmup-frames 45]
  [--boost-key KEY] [--require-tunnel-speed] [--feel-config FILE]`;

function number(a, name, range, { integer = false } = {}) {
  if (a[name] === undefined) return undefined;
  const value = Number(a[name]);
  if (!/^\d+(?:\.\d+)?$/.test(a[name]) || value < range[0] || value > range[1] || (integer && !Number.isInteger(value))) {
    throw new Error(`--${name} must be a number from ${range[0]} to ${range[1]}${integer ? ' without a fractional part' : ''}`);
  }
  return value;
}

function key(a, name, fallback) {
  const value = a[name] ?? fallback;
  if (value !== undefined && !/^[A-Za-z0-9_]+$/.test(value)) throw new Error(`--${name} must be an Unreal key name`);
  return value;
}

function feelArgs(config, name, forward) {
  const ground = name === 'ground-feel';
  const profile = ground ? config?.ground : config?.air;
  const keys = ground ? { ReverseKey: profile?.reverseKey } : { JumpKey: profile?.jumpKey, RightKey: profile?.rightKey };
  const usedKeys = [forward, ...Object.values(keys)];
  if (!usedKeys.every((v) => typeof v === 'string' && /^[A-Za-z0-9_]+$/.test(v))
      || new Set(usedKeys.map((v) => v.toLowerCase())).size !== usedKeys.length) {
    throw new Error(`${name} needs distinct mapped keys in --feel-config`);
  }
  const frames = ground
    ? { AccelerateFrames: profile.acceleration?.frame, CruiseFrames: profile.cruise?.frame,
        BrakeFrames: profile.braking?.frames, ReverseFrames: profile.reversal?.frames }
    : { ApproachFrames: profile.approach?.frames, TakeoffFrames: profile.takeoffFrames, SteerFrames: profile.steering?.frames };
  const bounds = ground
    ? { AccelerateMin: profile.acceleration?.minSpeed, AccelerateMax: profile.acceleration?.maxSpeed,
        CruiseMin: profile.cruise?.minSpeed, CruiseMax: profile.cruise?.maxSpeed,
        BrakeMax: profile.braking?.maxSpeed, DistanceMax: profile.braking?.maxDistance,
        ReverseMin: profile.reversal?.minSpeed, ReverseMax: profile.reversal?.maxSpeed }
    : { ApproachMin: profile.approach?.minSpeed, ApproachMax: profile.approach?.maxSpeed,
        SteerMin: profile.steering?.minSpeedChange, SteerMax: profile.steering?.maxSpeedChange };
  if (!Object.values(frames).every((v) => Number.isInteger(v) && v >= 1 && v <= 600)
      || !Object.values(bounds).every((v) => Number.isFinite(v) && v >= 0 && v <= 100000)) {
    throw new Error(`${name} needs finite speed and distance bounds and whole frame counts from 1 to 600`);
  }
  const ordered = ground
    ? frames.AccelerateFrames < frames.CruiseFrames && bounds.AccelerateMin > 0
      && bounds.AccelerateMin <= bounds.AccelerateMax && bounds.AccelerateMax < bounds.CruiseMin
      && bounds.CruiseMin <= bounds.CruiseMax && bounds.BrakeMax < bounds.CruiseMin
      && bounds.ReverseMin > 0 && bounds.ReverseMin <= bounds.ReverseMax
    : bounds.ApproachMin > 0 && bounds.ApproachMin <= bounds.ApproachMax
      && bounds.SteerMin > 2 && bounds.SteerMin <= bounds.SteerMax;
  if (!ordered) throw new Error(`${name} has inconsistent speed or frame bounds`);
  return Object.entries({ ...keys, ...frames, ...bounds }).map(([k, v]) => `-Gam3Feel${k}=${v}`);
}

export function movementRuns(argv) {
  const a = parseArgs(argv, {
    flags: ['help', 'require-tunnel-speed'],
    options: ['case', 'map', 'key', 'frames', 'timeout', 'log-dir', 'slope-limit', 'angle-margin', 'wall-thickness', 'warmup-frames', 'boost-key', 'feel-config'],
  });
  if (a._.length || a.rest.length) throw new Error(usage);
  if (a.help) return [];
  const which = a.case ?? 'all';
  if (which !== 'all' && which !== 'feel' && !cases.includes(which) && !feelCases.includes(which)) {
    throw new Error(`unknown movement case: ${which}`);
  }
  const chosen = which === 'all' ? cases : which === 'feel' ? feelCases : [which];
  const wantsFeel = chosen.some((name) => feelCases.includes(name));
  if (wantsFeel && !a['feel-config']) throw new Error('movement feel cases require --feel-config FILE');
  if (!wantsFeel && a['feel-config']) throw new Error('--feel-config requires a movement feel case');
  const config = wantsFeel ? JSON.parse(fs.readFileSync(a['feel-config'], 'utf8')) : null;
  const map = normalizeMap(a.map ?? 'L_Gam3Movement');
  const forward = key(a, 'key', 'W');
  const boost = key(a, 'boost-key');
  if (forward.toLowerCase() === boost?.toLowerCase()) throw new Error('forward and boost keys must differ');
  if ((a['require-tunnel-speed'] || boost) && !chosen.includes('thin-wall')) {
    throw new Error('boost and tunnel-speed options require the thin-wall case');
  }
  const limit = number(a, 'slope-limit', [.25, 88.75]);
  const margin = number(a, 'angle-margin', [.25, 44.49]);
  if (limit !== undefined && (limit - (margin ?? 2) <= 0 || limit + (margin ?? 2) >= 89)) {
    throw new Error('the slope limit and margin must give angles between 0 and 89 degrees');
  }
  const frames = number(a, 'frames', [1, 1800], { integer: true });
  const warmup = number(a, 'warmup-frames', [1, 600], { integer: true });
  const thickness = number(a, 'wall-thickness', [1, 20]);
  const timeout = number(a, 'timeout', [1, 3600], { integer: true });
  const add = (option, value) => value === undefined ? [] : [`-Gam3Movement${option}=${value}`];
  const logDir = path.resolve(a['log-dir'] ?? process.env.GAM3_LOG_DIR ?? path.join(PROJ, 'Saved', 'Logs', 'gam3'));
  const names = chosen.flatMap((name) => name === 'thin-wall' && a['require-tunnel-speed'] ? ['thin-wall-control', name] : [name]);

  return names.map((name) => {
    const wall = name.startsWith('thin-wall');
    let extra;
    if (wall) extra = [...add('Boost', boost), ...add('Warmup', warmup), ...add('Thickness', thickness)];
    else if (wantsFeel) extra = feelArgs(config, name, forward);
    else extra = [...add('Slope', limit), ...add('AngleMargin', margin)];
    if (wall && a['require-tunnel-speed']) extra.push('-Gam3MovementRequireTunnelSpeed');
    return {
      name, args: [runner, '--tests', 'Gam3MovementFixture', '--map', map, '--profile', 'blind',
        '--log', path.join(logDir, `movement-${name}.log`),
        ...(timeout === undefined ? [] : ['--timeout', String(timeout)]),
        '--', ...add('Case', name), ...add('Map', map), ...add('Key', forward), ...add('Frames', frames), ...extra],
    };
  });
}

async function main(argv) {
  const runs = movementRuns(argv);
  if (!runs.length) {
    console.log(usage);
    return 0;
  }
  if (feelCases.includes(runs[0].name)) {
    const logArg = runs[0].args.indexOf('--log') + 1;
    const parent = path.dirname(runs[0].args[logArg]);
    fs.mkdirSync(parent, { recursive: true });
    const logDir = fs.mkdtempSync(path.join(parent, 'feel-'));
    console.log(`GAM3MOVEMENT: logs=${logDir}`);
    for (const { args } of runs) args[logArg] = path.join(logDir, path.basename(args[logArg]));
  }
  let failed = 0;
  for (const { name, args } of runs) {
    console.log(`GAM3MOVEMENT: case=${name}`);
    const result = await start(process.execPath, args, { cwd: process.cwd() }).done;
    if (result.code !== 0) failed++;
  }
  console.log(`GAM3MOVEMENT: ${failed ? 'FAILED' : 'ok'} cases=${runs.length} failed=${failed}`);
  return failed ? 1 : 0;
}

runMain(import.meta.url, main);
