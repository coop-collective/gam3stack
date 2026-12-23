#!/usr/bin/env node
// Static server for the viewer: /viewer, /src, /worlds and /presets from this skill, /art and /three from the given folders.
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary' };

export async function serve({ art, three, port = 0, extra = {} }) {
  const roots = new Map([['art', await realpath(art)], ['three', await realpath(three)]]);
  for (const name of ['viewer', 'src', 'worlds', 'presets']) roots.set(name, path.join(skill, name));
  for (const [name, dir] of Object.entries(extra)) roots.set(name, await realpath(dir));
  const server = createServer(async (request, reply) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
      const parts = (pathname === '/' ? '/viewer/index.html' : pathname).slice(1).split('/');
      const root = roots.get(parts.shift());
      const file = await realpath(path.resolve(root, ...parts));
      if (!root || !file.startsWith(root + path.sep)) throw new Error('outside');
      const meta = await stat(file);
      if (!meta.isFile()) throw new Error('not a file');
      reply.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': meta.size,
        'Cache-Control': root === roots.get('art') ? 'max-age=3600' : 'no-store' });
      createReadStream(file).on('error', () => reply.destroy()).pipe(reply);
    } catch { reply.writeHead(404); reply.end('not found'); }
  });
  await new Promise(done => server.listen(port, '127.0.0.1', done));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [art, three, port] = process.argv.slice(2);
  if (!art || !three) { console.log('usage: node serve.mjs ART_DIR NODE_MODULES/three [PORT]'); process.exit(1); }
  console.log((await serve({ art, three, port: Number(port) || 0 })).url);
}
