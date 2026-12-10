#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const usage = 'usage: node build-ravine-art.mjs SOURCE NEW_ART [--python PATH] [--blender PATH] [--cliff-scan DIRECTORY] [--compact-grass] [--compact-fern] [--fine-vines]';
const script = name => fileURLToPath(new URL(name, import.meta.url));

function run(executable, args) {
  const result = spawnSync(executable, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${executable} failed (${result.signal ?? result.status})`);
}

function requireNewDirectory(output) {
  if (lstatSync(output, { throwIfNoEntry: false })) {
    throw new Error(`Output already exists: ${output}`);
  }
}

function build(source, output, { python, blender, 'cliff-scan': cliffScan, 'compact-grass': compactGrass, 'compact-fern': compactFern, 'fine-vines': fineVines }) {
  requireNewDirectory(output);
  if (!statSync(source, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Source directory is missing: ${source}`);
  }
  if (cliffScan && !statSync(cliffScan, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Cliff scan directory is missing: ${cliffScan}`);
  }
  run(python, ['-c', 'import numpy, PIL']);
  run(blender, ['--version']);
  const parent = path.dirname(output);
  mkdirSync(parent, { recursive: true });
  const scratch = mkdtempSync(path.join(parent, '.gam3-ravine-art-'));
  try {
    const base = path.join(scratch, 'base');
    const cards = path.join(scratch, 'cards');
    const close = path.join(scratch, 'close');
    const ready = path.join(scratch, 'ready');
    run(blender, ['-b', '--factory-startup', '--python-exit-code', '1',
      '--python', script('prepare-ravine-art.py'), '--', source, base, '--for-card-bake', ...(fineVines ? ['--fine-vines'] : [])]);
    if (compactGrass) run(python, [script('ravine_grass.py'), path.join(base, 'ground.glb')]);
    if (compactFern) run(python, [script('ravine_fern.py'), path.join(base, 'shrub.glb')]);
    run(python, [script('bake-ravine-cards.py'), source, cards, '--base-art', base]);
    run(python, [script('bake-ravine-close-trees.py'), source, cards, close, '--blender', blender]);
    const cliffArgs = cliffScan ? ['--cliff-scan', path.resolve(cliffScan)] : [];
    run(python, [script('bake-ravine-cliff.py'), close, ready, ...cliffArgs]);
    run(blender, ['-b', '--factory-startup', '--python-exit-code', '1',
      '--python', script('ravine_rock.py'), '--', ready]);
    requireNewDirectory(output);
    renameSync(ready, output);
    console.log(`Ravine palette ready at ${path.join(output, 'palette.json')}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      python: { type: 'string', default: 'python3' },
      blender: { type: 'string', default: 'blender' },
      'cliff-scan': { type: 'string' },
      'compact-grass': { type: 'boolean' },
      'compact-fern': { type: 'boolean' },
      'fine-vines': { type: 'boolean' },
    },
  });
  if (values.help) console.log(usage);
  else {
    if (positionals.length !== 2) throw new Error(usage);
    const [source, output] = positionals.map(value => path.resolve(value));
    build(source, output, values);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
