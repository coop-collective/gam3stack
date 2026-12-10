#!/usr/bin/env node
// Calibrate the ledge with no jump, then give each boundary probe its own game process.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeMap, parseArgs, PROJ, readLog, runMain, start } from './ue_env.mjs';

const runner = fileURLToPath(new URL('./ue_test.mjs', import.meta.url));
const boundaries = ['coyote-last', 'coyote-expired', 'buffer-last', 'buffer-expired', 'buffer-held'];
const usage = `Usage: node Tools/gam3/ue_jump.mjs --coyote-last-tick N --buffer-last-tick N
  [--case all|control|${boundaries.join('|')}]
  [--map L_Gam3Jump] [--forward-key W] [--jump-key SpaceBar] [--commit-latency 1]
  [--max-ticks 300] [--timeout 600] [--log-dir DIR]`;

function integer(args, name, min, max, fallback) {
  const value = args[name] ?? fallback;
  if (!/^\d+$/.test(String(value)) || Number(value) < min || Number(value) > max) {
    throw new Error(`--${name} requires an integer from ${min} to ${max}`);
  }
  return Number(value);
}

export function jumpConfig(argv) {
  const a = parseArgs(argv, {
    flags: ['help'],
    options: ['case', 'map', 'forward-key', 'jump-key', 'coyote-last-tick', 'buffer-last-tick',
      'commit-latency', 'max-ticks', 'timeout', 'log-dir'],
  });
  if (a._.length || a.rest.length) throw new Error(usage);
  if (a.help) return null;
  const which = a.case ?? 'all';
  if (which !== 'all' && which !== 'control' && !boundaries.includes(which)) throw new Error(`unknown jump case: ${which}`);
  const forward = a['forward-key'] ?? 'W';
  const jump = a['jump-key'] ?? 'SpaceBar';
  if (![forward, jump].every((key) => /^[A-Za-z0-9_]+$/.test(key)) || forward.toLowerCase() === jump.toLowerCase()) {
    throw new Error('set distinct Unreal forward and jump key names');
  }
  return {
    cases: which === 'all' ? boundaries : which === 'control' ? [] : [which],
    map: normalizeMap(a.map ?? 'L_Gam3Jump'),
    logDir: path.resolve(a['log-dir'] ?? process.env.GAM3_LOG_DIR ?? path.join(PROJ, 'Saved', 'Logs', 'gam3')),
    forward, jump,
    coyote: integer(a, 'coyote-last-tick', 0, 120),
    buffer: integer(a, 'buffer-last-tick', 1, 120),
    latency: integer(a, 'commit-latency', 0, 8, 1),
    maxTicks: integer(a, 'max-ticks', 1, 1800, 300),
    timeout: integer(a, 'timeout', 1, 3600, 600),
  };
}

export function controlTicks(log, config) {
  const rows = [...log.matchAll(/GAM3JUMP: ticks left=(\d+) landed=(\d+) second=0 pressed=0 released=0 first_commit=0 commits=0\b/g)];
  const timings = new Set(rows.map((row) => `${row[1]} ${row[2]}`));
  if (timings.size !== 1) throw new Error('the control log needs one unambiguous drop with no jump input or commits');
  const [left, landed] = [...timings][0].split(' ').map(Number);
  if (left < 2 || landed <= left || landed >= config.maxTicks - config.latency
      || left + config.coyote + 1 + config.latency >= landed || landed - config.buffer - 1 <= left + config.coyote) {
    throw new Error(`control dropped at ${left} and landed at ${landed}; increase drop time or tick budget to isolate both windows`);
  }
  return { left, landed };
}

async function run(config, name, drop) {
  const log = path.join(config.logDir, `jump-${name}.log`);
  const args = [runner, '--tests', 'Gam3JumpFixture', '--map', config.map,
    '--profile', 'blind', '--log', log, '--timeout', String(config.timeout), '--',
    `-Gam3JumpCase=${name}`, `-Gam3JumpMap=${config.map}`, `-Gam3JumpForward=${config.forward}`,
    `-Gam3JumpKey=${config.jump}`, `-Gam3JumpLastCoyote=${config.coyote}`, `-Gam3JumpLastBuffer=${config.buffer}`,
    `-Gam3JumpCommitLatency=${config.latency}`, `-Gam3JumpMaxTicks=${config.maxTicks}`];
  if (drop) args.push(`-Gam3JumpLeft=${drop.left}`, `-Gam3JumpLanded=${drop.landed}`);
  console.log(`GAM3JUMP: case=${name}`);
  const result = await start(process.execPath, args, { cwd: process.cwd() }).done;
  return { ok: result.code === 0, log };
}

async function main(argv) {
  const cfg = jumpConfig(argv);
  if (!cfg) {
    console.log(usage);
    return 0;
  }
  fs.mkdirSync(cfg.logDir, { recursive: true });
  cfg.logDir = fs.mkdtempSync(path.join(cfg.logDir, 'jump-'));
  console.log(`GAM3JUMP: logs=${cfg.logDir}`);
  const control = await run(cfg, 'control');
  if (!control.ok) {
    console.log('GAM3JUMP: FAILED cases=1 failed=1');
    return 1;
  }
  let drop;
  try {
    drop = controlTicks(readLog(control.log), cfg);
  } catch (err) {
    console.error(err.message);
    console.log('GAM3JUMP: FAILED cases=1 failed=1');
    return 1;
  }
  let failed = 0;
  for (const name of cfg.cases) {
    if (!(await run(cfg, name, drop)).ok) failed++;
  }
  console.log(`GAM3JUMP: ${failed ? 'FAILED' : 'ok'} cases=${cfg.cases.length + 1} failed=${failed}`);
  return failed ? 1 : 0;
}

runMain(import.meta.url, main);
