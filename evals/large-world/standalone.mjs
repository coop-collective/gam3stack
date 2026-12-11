#!/usr/bin/env node
import { readFileSync } from 'node:fs';

// A single HTML file lets the same scene open locally without a server or network imports.
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const dataURL = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const world = dataURL(read('world.mjs'));
const trees = dataURL(read('trees.mjs'));
const render = dataURL(read('render.mjs').replaceAll('./world.mjs', world).replaceAll('./trees.mjs', trees));
const viewer = read('viewer.mjs').replaceAll('./world.mjs', world).replaceAll('./render.mjs', render);
const html = read('index.html')
  .replace('<link rel="stylesheet" href="viewer.css">', `<style>\n${read('viewer.css')}\n</style>`)
  .replace('<script type="module" src="viewer.mjs"></script>', `<script type="module">\n${viewer}\n</script>`);
process.stdout.write(html);
