#!/usr/bin/env node
// Capture a fly-over of a generated ravine pack in the Three.js preview, one settled frame per camera stop.
//
//   node docs/anim/flight.mjs --pack PACK_DIR --url PREVIEW_URL --out FRAME_DIR [--frames 120] [--size 1200x600]
//        [--keys KEYS.json] [--ease 0..1] [--chrome PATH]
//
// PREVIEW_URL is the address serve.mjs prints for the same pack (with ?art=... if an art palette is served).
// The script writes PACK_DIR/world-flight.json: a copy of world.json whose saved views are the flight stops,
// then opens PREVIEW_URL&pack=/pack/world-flight.json&still in headless Chrome, selects each stop in turn,
// waits for body.dataset.ready === 'true' (every streaming job settled) and saves the canvas as FRAME_DIR/fNNNN.png.
// KEYS.json is a list of {eye:[x,y,z], target:[x,y,z]} keyframes in pack metres; a Catmull-Rom spline through
// them gives the stops. Without --keys the built-in creek-valley path below is used.
// Assemble the frames into a GIF with ffmpeg's palettegen/paletteuse.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { parseArgs } from 'node:util';

const { values: a } = parseArgs({ options: {
  pack: { type: 'string' }, url: { type: 'string' }, out: { type: 'string' }, keys: { type: 'string' },
  frames: { type: 'string', default: '120' }, size: { type: 'string', default: '1200x600' },
  chrome: { type: 'string', default: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
  first: { type: 'string', default: '0' }, ease: { type: 'string', default: '0' },
} });
if (!a.pack || !a.url || !a.out) {
  console.error('usage: node flight.mjs --pack PACK_DIR --url PREVIEW_URL --out FRAME_DIR [--frames N] [--size WxH] [--keys KEYS.json]');
  process.exit(1);
}

// Seed-42 16 km ravine: a straight, level glide up the creek at about 500 m, framed like the pack's
// "Horizon vista up the creek, framed" view, with forest and creek below and the far ridges on the horizon.
const defaultKeys = [
  { eye: [140, 540, -7700], target: [0, -1050, -300] },
  { eye: [60, 520, -5500], target: [0, -1070, 1900] },
];
const keys = a.keys ? JSON.parse(await readFile(a.keys, 'utf8')) : defaultKeys;
const n = Number(a.frames);
const ease = Number(a.ease);

// Uniform Catmull-Rom through the keyframes, with the ends clamped.
function spline(points, u) {
  const m = points.length - 1, s = Math.min(m - 1e-9, Math.max(0, u * m)), i = Math.floor(s), t = s - i;
  const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(m, i + 2)];
  return p1.map((_, k) => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t +
    (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t * t * t));
}
const stops = Array.from({ length: n }, (_, i) => {
  const v = n === 1 ? 0 : i / (n - 1);
  const u = (1 - ease) * v + ease * (0.5 - 0.5 * Math.cos(Math.PI * v)); // 0: constant speed
  // ids starting with "flight-" get the preview's long-range fog.
  return { id: `flight-${i}`, name: `Flight ${i}`, eye: spline(keys.map(k => k.eye), u), target: spline(keys.map(k => k.target), u) };
});

const world = JSON.parse(await readFile(join(a.pack, 'world.json'), 'utf8'));
world.views = stops;
await writeFile(join(a.pack, 'world-flight.json'), JSON.stringify(world));
await mkdir(a.out, { recursive: true });

const url = new URL(a.url);
url.searchParams.set('pack', '/pack/world-flight.json');
url.searchParams.set('size', a.size);
url.searchParams.set('still', '');

const profile = await mkdtemp(join(tmpdir(), 'gam3-flight-'));
const child = spawn(a.chrome, ['--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-default-browser-check',
  '--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--enable-gpu', '--use-angle=metal', '--window-size=1920,1080',
  'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
let socket;
try {
  let buf = '';
  const endpoint = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', c => reject(new Error(`Chrome exited ${c}`)));
    child.stderr.on('data', x => { buf += x; const m = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/); if (m) resolve(`http://127.0.0.1:${m[1]}`); });
  });
  const [page] = await (await fetch(`${endpoint}/json/list`)).json();
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, 'open');
  const calls = new Map();
  socket.addEventListener('message', e => {
    const r = JSON.parse(e.data), c = calls.get(r.id);
    if (!c) return;
    calls.delete(r.id);
    r.error ? c.reject(new Error(JSON.stringify(r.error))) : c.resolve(r.result);
  });
  let id = 0;
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const k = ++id; calls.set(k, { resolve, reject }); socket.send(JSON.stringify({ id: k, method, params }));
  });
  const evaluate = async expression => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const ready = `new Promise((resolve, reject) => { const end = performance.now() + 600000; const f = () => {
    const s = document.getElementById('status')?.textContent, r = document.body.dataset.ready;
    if (r === 'true') resolve(s); else if (r === 'false') reject(Error(s));
    else if (performance.now() > end) reject(Error('timeout ' + s)); else requestAnimationFrame(f); };
    requestAnimationFrame(f); })`;
  await call('Page.enable');
  await call('Runtime.enable');
  await call('Page.navigate', { url: url.href });
  for (let i = Number(a.first); i < n; i++) {
    // Wait for the camera selector to be filled, then pick the stop (stop 0 is the page's initial view).
    await evaluate(`new Promise(r => { const f = () => document.getElementById('view')?.options.length ? r() : setTimeout(f, 100); f(); })`);
    if (i > 0) {
      await evaluate(`new Promise(r => { const v = document.getElementById('view'); v.value = '${i}';
        v.dispatchEvent(new Event('change')); requestAnimationFrame(() => r()); })`);
    }
    const status = await evaluate(ready);
    const data = await evaluate("document.getElementById('scene').toDataURL('image/png')");
    await writeFile(join(a.out, `f${String(i).padStart(4, '0')}.png`), Buffer.from(data.split(',')[1], 'base64'));
    console.log(`frame ${i + 1}/${n} ${status}`);
  }
} finally {
  socket?.close();
  if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await once(child, 'exit'); }
  await rm(profile, { recursive: true, force: true });
}
