#!/usr/bin/env node
// Compile a world in the viewer and photograph named views. Prints the check report and the frame cost of each view.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { openBrowser } from './browser.mjs';
import { serve } from './serve.mjs';

const args = process.argv.slice(2), flags = { set: [] };
for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) { const k = args[i].slice(2); if (k === 'bench') flags.bench = true; else if (k === 'set') flags.set.push(args[++i]); else flags[k] = args[++i]; }
if (!flags.art || !flags.three || !flags.out) { console.log('usage: node shoot.mjs --art ART_DIR --three NODE_MODULES/three --out DIR [--world island | --file WORLD.json] [--views forest,cave] [--set path=value]... [--grow town=people] [--size 1600x900] [--bench]'); process.exit(1); }
const [width, height] = (flags.size ?? '1600x900').split('x').map(Number);
const extra = flags.file ? { user: path.dirname(path.resolve(flags.file)) } : {};
const { server, url } = await serve({ art: flags.art, three: flags.three, extra }), browser = await openBrowser({ width, height }); await mkdir(flags.out, { recursive: true });
try {
  const params = new URLSearchParams({ bare: 1, world: flags.world ?? 'island', set: flags.set.join(';') }); if (flags.file) params.set('file', `user/${path.basename(flags.file)}`);
  await browser.goto(`${url}/viewer/index.html?${params}`); await browser.until('window.ready || window.failed', 180_000);
  const failed = await browser.evaluate('window.failed'); if (failed) throw new Error(failed);
  const report = await browser.evaluate('studio.report'); for (const r of report.results) if (!r.ok) console.log(`FAIL ${r.name}: ${r.detail}`);
  if (flags.grow) { const [id, people] = flags.grow.split('='); console.log(id, JSON.stringify(await browser.evaluate(`studio.grow(${JSON.stringify(id)}, ${Number(people)})`))); }
  const views = flags.views?.split(',') ?? await browser.evaluate('studio.world.config.views');
  for (const view of views) {
    if (!await browser.evaluate(`studio.shot(${JSON.stringify(view)})`)) { console.log(`${view}: nothing on this map matches`); continue; }
    const file = path.join(flags.out, `${view.replace(/\W+/g, '-')}.jpg`); await writeFile(file, await browser.screenshot());
    const f = await browser.evaluate('studio.facts()'); console.log(`${view}: ${file} (${(f.triangles / 1e6).toFixed(1)}M triangles, ${f.calls} draws)${flags.bench ? ' ' + JSON.stringify(await browser.evaluate(`studio.bench(${JSON.stringify(view)})`)) : ''}`);
  }
  if (browser.problems.length) console.log(`browser messages:\n${[...new Set(browser.problems)].slice(0, 8).join('\n').slice(0, 3000)}`);
} finally { await browser.close(); server.close(); }
