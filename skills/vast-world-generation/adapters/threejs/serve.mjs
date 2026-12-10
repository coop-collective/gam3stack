#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [packDirectory, threeDirectory, artDirectory] = process.argv.slice(2);
if (!packDirectory || !threeDirectory || process.argv.length > 5) {
  console.error('usage: node serve.mjs RAVINE_PACK NODE_MODULES_THREE [ART_DIRECTORY]');
  process.exit(1);
}
const roots = new Map([
  ['pack', await realpath(packDirectory)],
  ['three', await realpath(threeDirectory)],
  ['preview', path.dirname(fileURLToPath(import.meta.url))],
]);
if (artDirectory) roots.set('art', await realpath(artDirectory));
const content = new Map([['.html', 'text/html'], ['.mjs', 'text/javascript'], ['.js', 'text/javascript'],
  ['.json', 'application/json'], ['.jpg', 'image/jpeg'], ['.png', 'image/png'],
  ['.glb', 'model/gltf-binary'], ['.gltf', 'model/gltf+json']]);

const server = createServer(async (request, reply) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    const prefixes = pathname === '/' ? ['preview', 'preview.html'] : pathname.slice(1).split('/');
    const root = roots.get(prefixes.shift());
    if (!root || !prefixes.length) throw new Error('Unknown path');
    const file = await realpath(path.resolve(root, ...prefixes));
    const relative = path.relative(root, file);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Outside root');
    const meta = await stat(file);
    if (!meta.isFile()) throw new Error('Not a file');
    reply.writeHead(200, { 'Content-Type': content.get(path.extname(file)) ?? 'application/octet-stream', 'Content-Length': meta.size });
    const stream = createReadStream(file);
    stream.on('error', () => reply.destroy());
    stream.pipe(reply);
  } catch {
    reply.writeHead(404);
    reply.end('File unavailable');
  }
});
server.listen(0, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${server.address().port}/preview/preview.html`;
  console.log(artDirectory ? `${url}?art=/art/palette.json` : url);
});
