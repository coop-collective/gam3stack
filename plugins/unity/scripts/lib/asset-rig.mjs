// Three.js chain rig for flexible props. Run in an reusable Node worker
// because GLTFExporter uses the browser FileReader API for binary output.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker, workerData, parentPort } from 'node:worker_threads';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readBob } from './asset-motion.mjs';

const version = '0.186.1';
const cache = join(homedir(), process.platform === 'darwin' ? 'Library/Caches' : '.cache', 'gam3stack', 'rig', version);
const exec = promisify(execFile);
export async function setupRig() {
  await mkdir(cache, { recursive: true });
  await exec('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', cache, 'three@' + version], { cwd: cache });
  await checkRig();
  return 'Three.js ' + version + ' ready.';
}

async function modules() {
  // Resolve only the tool's own dependencies or its pinned cache. Never
  // import JavaScript from the game, including its local node_modules.
  const cached = pathToFileURL(join(cache, 'node_modules', 'three') + '/');
  const installed = await readFile(new URL('package.json', cached), 'utf8').catch(() => null);
  if (installed && JSON.parse(installed).version === version) return cached;
  // The development desktop runner lives at apps/desktop/runner/src/assets.
  if (import.meta.url.endsWith('/runner/src/assets/asset-rig.mjs')) {
    const dir = new URL('../../../node_modules/three/', import.meta.url);
    const manifest = await readFile(new URL('package.json', dir), 'utf8').catch(() => null);
    if (manifest && JSON.parse(manifest).version === version) return dir;
  }
  throw Error('Install Three.js once with gam3 assets setup-rig.');
}
export const checkRig = () => modules().then(() => true);

// A long-running desktop runner pays the module loading cost only once.
let worker;
let serial = Promise.resolve();
export function rigBob(source, settings, output) {
  const job = serial.then(() => new Promise((resolve, reject) => {
    const thread = worker ??= new Worker(new URL(import.meta.url), { workerData: 'gam3-rig', execArgv: [] });
    thread.ref();
    function finish() {
      clearTimeout(timer);
      thread.off('exit', exit);
      thread.off('error', failed);
      thread.off('message', done);
      thread.unref();
    }
    function failed(error) {
      finish();
      worker = null;
      thread.terminate();
      reject(error);
    }
    function exit(code) { failed(Error(`Rig worker exited (${code}).`)); }
    function done({ report, error }) {
      finish();
      if (error) reject(Error('Three.js rig failed. ' + error));
      else resolve(report);
    }
    const timer = setTimeout(() => failed(Error('Rig export timed out.')), 60000);
    thread.once('error', failed);
    thread.once('exit', exit);
    thread.once('message', done);
    thread.postMessage({ source, settings, output });
  }));
  serial = job.catch(() => {});
  return job;
}

export function validateRig(config) {
  const { root, step, joints, fixed, bend, angle, seconds, phase } = config;
  const vector = v => Array.isArray(v) && v.length === 3 && v.every(x => Number.isFinite(x) && Math.abs(x) < 10000);
  if (!vector(root) || !vector(step) || Math.hypot(...step) < 0.0001 ||
      !Number.isInteger(joints) || joints < 2 || joints > 32 ||
      !Array.isArray(fixed) || !fixed.every(n => typeof n === 'string') ||
      !['x','y','z'].includes(bend) || Math.abs(step['xyz'.indexOf(bend)]) > 0.99 * Math.hypot(...step) ||
      ![angle, phase, seconds].every(Number.isFinite) || angle <= 0 || angle > 60 || Math.abs(phase) > 6.29 ||
      seconds < 0.25 || seconds > 30)
    throw Error('Check rig.json. Use 2–32 joints, a nonzero step, a perpendicular bend axis, 0–60 degrees and a 0.25–30 second loop.');
  return config;
}

async function exportRig(source, settings, output) {
  const dir = await modules();
  const load = file => import(new URL(file, dir));
  const [T, { GLTFLoader }, { GLTFExporter }, { mergeGeometries }] = await Promise.all([
    load('build/three.module.js'), load('examples/jsm/loaders/GLTFLoader.js'),
    load('examples/jsm/exporters/GLTFExporter.js'), load('examples/jsm/utils/BufferGeometryUtils.js'),
  ]);
  globalThis.FileReader ??= class {
    async readAsArrayBuffer(blob) { this.result = await blob.arrayBuffer(); this.onloadend?.(); }
  };
  const { root, step, joints, fixed, bend, angle, seconds, phase } = validateRig(JSON.parse(await readFile(settings, 'utf8')));
  const bytes = await readFile(source);
  const { doc } = readBob(bytes);
  if (doc.images?.length || doc.animations?.length || doc.skins?.length) throw Error('Use the unrigged, untextured Bob bind mesh.');
  const manager = new T.LoadingManager();
  manager.setURLModifier(() => { throw Error('External files are not allowed.'); });
  const { scene } = await new GLTFLoader(manager).parseAsync(Uint8Array.from(bytes).buffer, '');
  scene.updateMatrixWorld(true);
  const anchor = new T.Bone();
  anchor.name = 'Anchor';
  const bones = [anchor];
  for (let i = 0; i < joints; i++) {
    const bone = new T.Bone();
    bone.name = 'Wind' + i;
    bone.position.fromArray(i ? step : root);
    bones.at(-1).add(bone);
    bones.push(bone);
  }
  const axis = new T.Vector3(...step), origin = new T.Vector3(...root), v = new T.Vector3();
  const parts = [], materials = [], seen = new Set();
  let reach = 0;
  scene.traverse(part => {
    if (!part.isMesh) return;
    seen.add(part.name);
    const g = (part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone()).applyMatrix4(part.matrixWorld);
    const pos = g.attributes.position, indices = [], weights = [];
    const movable = !fixed.includes(part.name);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).sub(origin);
      const f = T.MathUtils.clamp(v.dot(axis) / axis.lengthSq(), 0, joints - 1);
      const a = Math.floor(f);
      indices.push(movable ? a + 1 : 0, movable && f > a ? a + 2 : 0, 0, 0);
      weights.push(movable ? 1 - (f - a) : 1, movable ? f - a : 0, 0, 0);
      if (movable) reach = Math.max(reach, f);
    }
    g.setAttribute('skinIndex', new T.Uint16BufferAttribute(indices, 4));
    g.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4));
    parts.push(g);
    materials.push(part.material);
  });
  if (fixed.some(n => !seen.has(n))) throw Error('Unknown fixed part. Match the names in model.pipe.');
  if (reach < joints - 1.5) throw Error('The moving geometry does not reach the last joint. Check step and root in glTF coordinates.');
  const merged = mergeGeometries(parts, true);
  merged.setIndex(Array.from({ length: merged.attributes.position.count }, (_, i) => i));
  const mesh = new T.SkinnedMesh(merged, materials);
  mesh.name = 'Prop';
  mesh.add(anchor);
  mesh.bind(new T.Skeleton(bones));
  const out = new T.Scene();
  out.add(mesh);
  out.updateMatrixWorld(true);
  const samples = Math.ceil(seconds * 24);
  const times = Array.from({ length: samples + 1 }, (_, i) => seconds * i / samples);
  const clip = new T.AnimationClip('Breeze', seconds, bones.slice(1).map((bone, i) => {
    const values = times.flatMap((_, k) => {
      const p = (k % samples) * 2 * Math.PI / samples - i * phase;
      const tilt = T.MathUtils.degToRad(angle) * .23 * Math.cos(p);
      const e = new T.Euler(tilt * .4, tilt, tilt);
      e[bend] = T.MathUtils.degToRad(angle) * (i === 0 ? .55 : 1) * Math.sin(p);
      return new T.Quaternion().setFromEuler(e).toArray();
    });
    return new T.QuaternionKeyframeTrack(bone.name + '.quaternion', times, values);
  }));
  const glb = await new GLTFExporter().parseAsync(out, { binary: true, animations: [clip], trs: true });
  await writeFile(output, new Uint8Array(glb), { flag: 'wx' });
  return { bones: bones.length, seconds, tracks: joints, bytes: glb.byteLength };
}

if (workerData === 'gam3-rig') {
  parentPort.on('message', async ({ source, settings, output }) => {
    try { parentPort.postMessage({ report: await exportRig(source, settings, output) }); }
    catch (error) { parentPort.postMessage({ error: String(error.message).slice(0, 500) }); }
  });
}
