#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [output, ...args] = process.argv.slice(2);
if (!output || output === '--help') {
  console.error('usage: node build-ravine.mjs NEW_DIRECTORY [--seed N] [--size-m N] [--medium-foliage] [--medium-ground] [--ground-cover] [--slope-ground] [--bank-thickets] [--cliff-thickets] [--wall-ivy] [--moss-cliffs] [--skyline] [--skyline-canopy] [--escarpments] [--canopy-strata] [--ridge-vegetation] [--woodland-succession] [--karst-outcrops] [--fractured-outcrops] [--inset-shelves] [--branch-valleys] [--highland-ridges] [--highland-benches] [--regional-strata]');
  process.exit(output === '--help' ? 0 : 1);
}
const candidates = process.env.CXX ? [process.env.CXX] : ['clang++', 'g++', 'c++'];
const compiler = candidates.find(name => spawnSync(name, ['--version'], { stdio: 'ignore' }).status === 0);
if (!compiler) {
  console.error('A C++17 compiler is required. Set CXX to its executable.');
  process.exit(1);
}

const scratch = mkdtempSync(path.join(os.tmpdir(), 'gam3-ravine-'));
try {
  const source = fileURLToPath(new URL('../source/ravine.cpp', import.meta.url));
  const program = path.join(scratch, process.platform === 'win32' ? 'ravine.exe' : 'ravine');
  const build = spawnSync(compiler, ['-std=c++17', '-O2', source, '-o', program], { stdio: 'inherit', cwd: scratch });
  if (build.status !== 0) process.exitCode = build.status ?? 1;
  else {
    const result = spawnSync(program, [path.resolve(output), ...args], { stdio: 'inherit', cwd: scratch });
    process.exitCode = result.status ?? 1;
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
