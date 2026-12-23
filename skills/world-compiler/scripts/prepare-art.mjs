#!/usr/bin/env node
// Build game-ready art from the downloaded scans: levels of detail, atlases, surfaces and one index file.
import { spawn } from 'node:child_process';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [source, output, flag, list] = process.argv.slice(2);
if (!source || !output) { console.log('usage: node prepare-art.mjs SOURCE_DIR ART_DIR [--only name,name]   (needs Blender on PATH or $BLENDER)'); process.exit(1); }
const art = JSON.parse(await readFile(path.join(here, '../art/art.json'), 'utf8'));
const names = flag === '--only' ? list.split(',').filter(n => art.models[n]) : Object.keys(art.models);
await mkdir(output, { recursive: true });
const failed = [];
const queue = [...names];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let name; (name = queue.shift());) {
    const text = [];
    const code = await new Promise(done => {
      const child = spawn(process.env.BLENDER ?? 'blender', ['-b', '--factory-startup', '--python-exit-code', '1', '--python',
        path.join(here, 'prepare-art.py'), '--', path.resolve(source), path.resolve(output), name]);
      child.stdout.on('data', d => text.push(d)); child.stderr.on('data', d => text.push(d));
      child.on('error', error => { text.push(String(error)); done(1); }); child.on('close', done);
    });
    const log = Buffer.concat(text.map(t => Buffer.from(t))).toString();
    if (code) { failed.push(name); console.error(`FAILED ${name}\n${log.split('\n').slice(-14).join('\n')}`); }
    else console.log(log.split('\n').filter(l => /^(READY|  \w+ v\d)/.test(l)).join('\n'));
  }
}));
const surfaces = {};
for (const group of ['surfaces', 'building']) {
  surfaces[group] = {};
  for (const [name, { id, tileM }] of Object.entries(art[group])) {
    await cp(path.join(source, 'surfaces', id), path.join(output, 'surfaces', name), { recursive: true });
    surfaces[group][name] = { path: `surfaces/${name}`, tileM };
  }
}
await cp(path.join(source, 'sky/sky.hdr'), path.join(output, 'sky.hdr'));
const models = {};
for (const file of (await readdir(output)).filter(f => f.endsWith('.json') && f !== 'index.json').sort()) {
  const entry = JSON.parse(await readFile(path.join(output, file), 'utf8'));
  if (art.models[entry.name]) models[entry.name] = entry;
}
await writeFile(path.join(output, 'index.json'), JSON.stringify({ license: art.license, models, ...surfaces, sky: 'sky.hdr' }, null, 1));
console.log(`${Object.keys(models).length}/${Object.keys(art.models).length} models ready in ${output}`);
if (failed.length) process.exit(1);
