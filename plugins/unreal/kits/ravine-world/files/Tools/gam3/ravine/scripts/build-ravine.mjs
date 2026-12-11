#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planTerrainIntent } from './world-plan.mjs';

const [output, ...args] = process.argv.slice(2);
if (!output || output === '--help') {
  console.error('usage: node build-ravine.mjs NEW_DIRECTORY [--world-plan FILE] [--seed N] [--size-m N] [--medium-foliage] [--medium-ground] [--ground-cover] [--slope-ground] [--bank-thickets] [--cliff-thickets] [--wall-ivy] [--moss-cliffs] [--skyline] [--skyline-canopy] [--escarpments] [--canopy-strata] [--ridge-vegetation] [--woodland-succession] [--karst-outcrops] [--fractured-outcrops] [--inset-shelves] [--branch-valleys] [--highland-ridges] [--highland-benches] [--regional-strata] [--meadows]');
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
  const planIndex = args.indexOf('--world-plan');
  if (planIndex >= 0) {
    const [, planFile] = args.splice(planIndex,2);
    const plan = JSON.parse(readFileSync(planFile,'utf8'));
    if (plan.version !== 1 || !plan.tileGrid || !plan.world || !Number.isInteger(plan.seed) ||
        plan.seed < 0 || plan.seed > 0xffffffff)
      throw new Error('--world-plan expects JSON emitted by world-plan.mjs');
    if (args.includes('--seed') && Number(args[args.indexOf('--seed')+1]) !== plan.seed)
      throw new Error('--seed differs from the world plan seed');
    if (!args.includes('--seed')) args.push('--seed',String(plan.seed));
    if (!args.includes('--size-m')) {
      const [x,z] = plan.world.extentM;
      if (x !== z) throw new Error('choose a square dense pack size with --size-m');
      args.push('--size-m',String(x));
    }
    if (plan.terrainIntent !== undefined) {
      const intent = planTerrainIntent(plan.terrainIntent,{
        minTile: plan.tileGrid.minTile, tileSizeM: plan.tileGrid.sizeM, extent: plan.world.extentM,
      });
      if (intent.landform !== 'ravine')
        throw new Error(`${intent.landform} is planning-only; the dense exporter supports ravine terrain`);
      if (intent.paths.length) {
        const rows = intent.paths.map(({ id, widthM, maxGrade, maxCutM, maxFillM, waypointsM }, index) => {
          if (JSON.stringify(waypointsM) !== JSON.stringify(plan.terrainIntent.paths[index].waypointsM))
            throw new Error(`stale planned waypoints for ${id}; rebuild world-plan.json`);
          return [id,widthM,maxGrade,maxCutM ?? -1,maxFillM ?? -1,waypointsM.length,...waypointsM.flat()].join(' ');
        });
        const trailFile = path.join(scratch,'trails.txt');
        writeFileSync(trailFile,rows.join('\n')+'\n');
        args.push('--trail-file',trailFile);
      }
    }
  }
  const source = fileURLToPath(new URL('../source/ravine.cpp', import.meta.url));
  const program = path.join(scratch, process.platform === 'win32' ? 'ravine.exe' : 'ravine');
  const build = spawnSync(compiler, ['-std=c++17', '-O2', source, '-o', program], { stdio: 'inherit', cwd: scratch });
  if (build.status !== 0) process.exitCode = build.status ?? 1;
  else {
    const result = spawnSync(program, [path.resolve(output), ...args], { stdio: 'inherit', cwd: scratch });
    process.exitCode = result.status ?? 1;
  }
} catch (error) {
  console.error(`build-ravine: ${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
