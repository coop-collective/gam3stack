#!/usr/bin/env node
// Run the project's player across a World Partition boundary and verify its streamed collision.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  absLogPath, gameArgs, grepLines, logProblems, normalizeMap, parseArgs, profile, readiness, readLog, runMain, runUnreal, ueConfig,
} from './ue_env.mjs';
import { parseDone as parseWalkDone } from './ue_walk.mjs';

const WALK_INCIDENTS = ['stuck', 'fell', 'slide', 'speed', 'nan', 'camera_inside', 'other'];
const COUNTERS = ['samples', 'streamable_cells', 'baseline_loaded', 'peak_loaded', 'loads', 'unloads',
  'streamed_floors', 'pending_arrivals', 'ready_frames'];
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;

export function readWaypoints(text) {
  const points = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const value = line.split('#', 1)[0].trim();
    if (!value) continue;
    const fields = value.split(',').map((field) => field.trim());
    const point = fields.map(Number);
    if (fields.length !== 3 || !fields.every((field) => NUMBER.test(field)) || !point.every(Number.isFinite)) {
      throw new Error(`route line ${index + 1} must contain finite x,y,floor_z values`);
    }
    const previous = points.at(-1);
    if (previous && point[0] === previous[0] && point[1] === previous[1]) {
      throw new Error(`route line ${index + 1} repeats the prior waypoint's XY position`);
    }
    points.push(point);
  }
  if (points.length < 2) throw new Error('route requires at least two waypoints');
  return points;
}

function positive(value, label, whole = false) {
  const number = Number(value);
  if (!Number.isFinite(number) || !Number.isFinite(Math.fround(number)) || Math.fround(number) <= 0
    || (whole && (!Number.isInteger(number) || number > 0x7fffffff))) {
    throw new Error(`${label} must be a positive ${whole ? '32-bit integer' : 'number'}`);
  }
  return number;
}

function readOptions(argv) {
  const a = parseArgs(argv, {
    options: ['map', 'route', 'profile', 'seconds', 'timeout', 'ready-timeout', 'log',
      'settle-frames', 'floor-tolerance', 'min-loads', 'min-unloads', 'input', 'move-action'],
  });
  if (a._.length || a.rest.length) throw new Error('unexpected arguments after the streaming QA options');
  if (!a.map || !a.route) throw new Error('usage: ue_streaming.mjs --map MAP --route FILE [--profile human|agent|blind]');
  if (a.input && a.input !== 'movement') throw new Error('--input takes only "movement" (skip Enhanced Input)');
  if (a['move-action'] && !/^[A-Za-z0-9_]+$/.test(a['move-action'])) throw new Error('invalid --move-action');
  if (a.input && a['move-action']) throw new Error('use either --input or --move-action');
  return {
    map: normalizeMap(a.map),
    route: path.resolve(a.route),
    profile: profile(a.profile || 'human'),
    log: a.log && path.resolve(a.log),
    input: a.input,
    moveAction: a['move-action'],
    seconds: positive(a.seconds ?? 120, '--seconds'),
    timeout: positive(a.timeout ?? 900, '--timeout'),
    readyTimeout: positive(a['ready-timeout'] ?? 600, '--ready-timeout'),
    settleFrames: positive(a['settle-frames'] ?? 10, '--settle-frames', true),
    floorTolerance: positive(a['floor-tolerance'] ?? 35, '--floor-tolerance'),
    minLoads: positive(a['min-loads'] ?? 1, '--min-loads', true),
    minUnloads: positive(a['min-unloads'] ?? 1, '--min-unloads', true),
  };
}

function parseStreamDone(text) {
  const line = grepLines(text, /GAM3STREAMQA: done /).at(-1);
  if (!line) return null;
  return Object.fromEntries([...line.replace(/^.*GAM3STREAMQA: done /, '')
    .matchAll(/([a-z_]+)=(\S+)/g)].map(([, key, value]) => [key, value]));
}

export function evaluateRun(text, engine, { pointCount, minLoads, minUnloads, settleFrames }) {
  const stream = parseStreamDone(text);
  const walk = parseWalkDone(text);
  const ready = readiness(text);
  const { fatal } = logProblems(text);
  const fullRoute = `${pointCount}/${pointCount}`;
  const reasons = [];
  if (engine.killedBy) reasons.push(engine.killedBy);
  if (engine.code !== 0 || engine.signal) reasons.push('engine_exit');
  if (fatal.length) reasons.push('fatal_engine_log');
  if (ready.ready !== 'ok') reasons.push(`ready_${ready.ready}`);

  if (!stream) {
    reasons.push('no_stream_verdict');
  } else if (stream.result !== 'ok') {
    reasons.push(stream.result || 'invalid_stream_verdict');
  } else {
    const metrics = Object.fromEntries(COUNTERS.map((key) => [key, Number(stream[key])]));
    if (COUNTERS.some((key) => !/^\d+$/.test(stream[key] || '') || !Number.isSafeInteger(metrics[key]))
      || stream.route !== fullRoute || metrics.samples < 1 || metrics.streamable_cells < 1
      || metrics.peak_loaded < 1 || metrics.peak_loaded < metrics.baseline_loaded
      || metrics.peak_loaded > metrics.streamable_cells || metrics.loads < minLoads || metrics.unloads < minUnloads
      || metrics.streamed_floors < 1 || metrics.streamed_floors > pointCount || metrics.pending_arrivals > pointCount
      || metrics.ready_frames < settleFrames) reasons.push('invalid_stream_measurements');
  }

  if (!walk) reasons.push('no_walk_verdict');
  else if (walk.mode !== 'route' || walk.route !== fullRoute || WALK_INCIDENTS.some((key) => walk[key] !== '0')) {
    reasons.push('walk_failed');
  }
  return { stream, ready, fatal, reasons };
}

async function runStreamingQA(argv) {
  const options = readOptions(argv);
  const pointCount = readWaypoints(fs.readFileSync(options.route, 'utf8')).length;
  const cfg = ueConfig();
  const prof = options.profile;
  const log = options.log || path.join(cfg.logDir, `streaming_${options.map.split('/').pop()}_${randomUUID()}.log`);
  const engineLog = absLogPath(log);
  if (log === options.route || engineLog === options.route) throw new Error('the log path must differ from the route file');
  // ue-driver truncates the primary log. Clear its companion log too when reusing an explicit path.
  if (options.log) fs.rmSync(engineLog, { force: true });
  const args = [
    ...prof.args, '-Gam3Bot=route', '-Gam3BotSeconds=0', `-Gam3BotRouteFile=${options.route}`, '-Gam3StreamingQA',
    `-Gam3StreamingQASeconds=${options.seconds}`, `-Gam3StreamingQAFloorTolerance=${options.floorTolerance}`,
    `-Gam3StreamingQAMinLoads=${options.minLoads}`, `-Gam3StreamingQAMinUnloads=${options.minUnloads}`,
    `-Gam3StreamingQASettleFrames=${options.settleFrames}`, `-Gam3ReadyTimeout=${options.readyTimeout}`,
  ];
  if (options.input) args.push('-Gam3BotInput=movement');
  if (options.moveAction) args.push(`-Gam3BotMoveAction=${options.moveAction}`);

  const [resx, resy] = prof.res;
  const engine = await runUnreal(cfg, cfg.editor, gameArgs(cfg, {
    map: options.map, resx, resy, args, execCmds: prof.cmds, logFile: log,
  }), { logFile: log, timeoutSec: options.timeout, exitGraceSec: 30, label: 'ue_streaming' });

  const text = readLog(log);
  const { stream, ready, fatal, reasons } = evaluateRun(text, engine, { ...options, pointCount });
  if (ready.line) console.log(ready.line);
  for (const line of new Set(grepLines(text, /GAM3STREAMQA: arrival /).map((line) => line.replace(/^.*GAM3STREAMQA: /, '')))) {
    console.log(line);
  }
  for (const line of fatal) console.log(`fatal: ${line}`);

  const stats = stream ? ['route', ...COUNTERS, 'game_s', 'wall_s'].map((key) => `${key}=${stream[key] ?? '?'}`).join(' ') : 'route=?';
  console.log(`GAM3STREAMQA: ${reasons.length ? 'FAILED' : 'ok'} ${stats} ready=${ready.ready} profile=${prof.name}`
    + (reasons.length ? ` reasons=${reasons.join(',')}` : '') + ` log=${log}`);
  return reasons.length ? 1 : 0;
}

runMain(import.meta.url, runStreamingQA);
