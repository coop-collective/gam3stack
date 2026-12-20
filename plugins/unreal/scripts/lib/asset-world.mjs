// A world is one editable scene. Only unique static sources are sent to Bob.
// Builds never order media. The level and its playtest stay in the game's own workflow.
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildBob, runBob } from './asset-bob.mjs';
import { compileScene } from './asset-scene.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const idPattern = /^[a-z][a-z0-9_-]{0,47}$/;
const MiB = 1024 * 1024;
function check(ok, message) { if (!ok) throw Error(message); }

async function bytes(file, max) {
  const info = await lstat(file);
  check(info.isFile() && info.size > 0 && info.size <= max, 'Invalid or oversized file ' + file);
  return readFile(file);
}

async function directory(path) {
  const info = await lstat(path);
  check(info.isDirectory(), 'Use a local directory, no links: ' + path);
}

async function write(dir, name, data) {
  // Write through a private directory so a checked-in symlink is never followed.
  const temp = await mkdtemp(join(dir, '.publish-'));
  try {
    await writeFile(join(temp, name), data, { flag: 'wx' });
    await rename(join(temp, name), join(dir, name));
  } finally { await rm(temp, { recursive: true, force: true }); }
}

export function validateWorld(plan) {
  const { assets, placements, route, clearance = 0.55, maxTriangles = 500000 } = plan ?? {};
  const vector = (v, n) => Array.isArray(v) && v.length === n &&
    v.every(x => Number.isFinite(x) && Math.abs(x) <= 100000);
  check(Array.isArray(assets) && assets.length && assets.length <= 128 &&
    assets.every(x => typeof x === 'string' && idPattern.test(x)) && new Set(assets).size === assets.length,
    'world.json needs 1–128 unique lowercase asset IDs, starting with a letter.');
  check(Array.isArray(placements) && placements.length && placements.length <= 4096, 'Use 1–4096 placements per world section.');
  check(Number.isInteger(maxTriangles) && maxTriangles > 0 && maxTriangles <= 2000000, 'Set maxTriangles between 1 and 2000000.');
  const used = new Set(), transforms = new Set();
  for (const [i, p] of placements.entries()) {
    check(p && assets.includes(p.asset) && vector(p.at, 3) &&
      (p.scale === undefined || Number.isFinite(p.scale) && p.scale > 0 && p.scale <= 1000) &&
      (p.yaw === undefined || Number.isFinite(p.yaw)), 'Invalid asset or transform at placement ' + i);
    const key = JSON.stringify([p.asset, p.at, (((p.yaw ?? 0) % 360) + 360) % 360, p.scale ?? 1]);
    check(!transforms.has(key), 'Duplicate placement ' + i + ' of ' + p.asset + '. Remove the overlapping copy.');
    used.add(p.asset);
    transforms.add(key);
  }
  check(used.size === assets.length, 'Remove unused models: ' + assets.filter(id => !used.has(id)).join(', '));
  check(Number.isFinite(clearance) && clearance >= 0.1 && clearance <= 10, 'Use 0.1–10 m of route clearance.');
  check(Array.isArray(route) && route.length >= 2 && route.length <= 256 && route.every(p => vector(p, 2)) &&
    route.some(p => Math.hypot(p[0] - route[0][0], p[1] - route[0][1]) >= 1),
    'Provide a playable route with 2–256 [x,z] points from spawn to a goal at least one metre away.');
  return { assets, placements, route, clearance, maxTriangles };
}

// Clip each entire path segment against the expanded horizontal bounds.
// A clear waypoint on either side of a wall is insufficient.
function blocked(a, b, bounds, margin) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 2; i++) {
    const min = bounds.min[2 * i] - margin;
    const max = bounds.max[2 * i] + margin;
    const d = b[i] - a[i];
    if (!d) {
      if (a[i] < min || a[i] > max) return false;
    } else {
      const t1 = (min - a[i]) / d, t2 = (max - a[i]) / d;
      lo = Math.max(lo, Math.min(t1, t2));
      hi = Math.min(hi, Math.max(t1, t2));
      if (lo > hi) return false;
    }
  }
  return true;
}

async function part(dir, source, key, bob) {
  const file = key + '.glb';
  // A corrupted cache entry is a miss. The scene compiler validates geometry again.
  const cached = await bytes(join(dir, file), 16 * MiB).catch(() => null);
  if (cached && hash(cached) === await readFileDigest(dir, file)) return { data: cached, built: false };
  const temp = await mkdtemp(join(tmpdir(), 'gam3-world-'));
  try {
    await writeFile(join(temp, 'model.pipe'), source);
    const result = await buildBob(temp, false, bob, { quick: true });
    const open = Object.entries(result.parts).filter(([, p]) => p.watertight !== true);
    check(!open.length, 'Close the open solids: ' + open.slice(0, 8).map(([name]) => name).join(', '));
    const data = await bytes(join(temp, 'asset.glb'), 16 * MiB);
    await write(dir, file, data);
    await write(dir, file + '.sha256', hash(data));
    return { data, built: true };
  } finally { await rm(temp, { recursive: true, force: true }); }
}

async function readFileDigest(dir, file) {
  return bytes(join(dir, file + '.sha256'), 64).then(buf => buf.toString(), () => null);
}

export async function buildWorld(folder, { bob = runBob, cancelled = () => false } = {}) {
  const dir = resolve(folder);
  await directory(dir);
  const input = await bytes(join(dir, 'world.json'), 2 * MiB);
  const plan = validateWorld(JSON.parse(input));
  await directory(join(dir, 'parts'));
  const ids = new Map(), sources = new Map();
  let size = 0;
  for (const id of plan.assets) {
    const sub = join(dir, 'parts', id);
    await directory(sub);
    const source = await bytes(join(sub, 'model.pipe'), MiB);
    check((size += source.length) <= 16 * MiB, 'Split this world section into smaller source sets.');
    const key = hash(source);
    ids.set(id, key);
    if (!sources.has(key)) sources.set(key, { id, source });
  }
  // Aliases for identical sources share geometry and cannot double-place it.
  const placements = plan.placements.map(p => ({ ...p, asset: sources.get(ids.get(p.asset)).id }));
  if (sources.size !== ids.size) validateWorld({ ...plan, assets: [...sources.values()].map(s => s.id), placements });
  const cache = join(dir, '.world-cache');
  await mkdir(cache, { recursive: true });
  await directory(cache);
  await write(cache, '.gitignore', '*\n');
  const queue = [...sources], results = new Map();
  let built = 0, total = 0, failure;
  const worker = async () => {
    while (queue.length && !failure) {
      const [key, { id, source }] = queue.shift();
      try {
        check(!cancelled(), 'Build cancelled.');
        const result = await part(cache, source, key, bob);
        check((total += result.data.length) <= 64 * MiB, 'Reduce source geometry below 64 MiB.');
        results.set(key, result.data);
        if (result.built) built++;
      } catch (error) { failure ??= Error('parts/' + id + '/model.pipe: ' + error.message); }
    }
  };
  await Promise.all([worker(), worker()]);
  if (failure) throw failure;
  check(!cancelled(), 'Build cancelled.');
  const models = new Map([...sources].map(([key, { id }]) => [id, results.get(key)]));
  const scene = compileScene(models, placements);
  check(scene.data.length <= 32 * MiB, 'World GLB exceeds 32 MiB. Split this section or reduce geometry.');
  check(scene.triangles <= plan.maxTriangles, `World has ${scene.triangles} triangles, over ${plan.maxTriangles}. Simplify repeated parts or reduce the count.`);
  for (let i = 1; i < plan.route.length; i++) {
    const j = scene.bounds.findIndex(box => blocked(plan.route[i - 1], plan.route[i], box, plan.clearance));
    check(j < 0, `Route segment ${i - 1}–${i} blocked by placement ${j} (${placements[j]?.asset}). Move it or reroute with ${plan.clearance} m clearance.`);
  }
  const sha256 = hash(scene.data);
  const report = {
    sha256, revision: hash(JSON.stringify([hash(input), [...ids], sha256])),
    placements: placements.length, unique: models.size, built, reused: models.size - built,
    triangles: scene.triangles, uniqueTriangles: scene.uniqueTriangles, routeSegments: plan.route.length - 1,
  };
  // A check of unchanged files should not trigger another editor reimport.
  if (await bytes(join(dir, 'world.glb'), 32 * MiB).then(hash, () => null) !== sha256)
    await write(dir, 'world.glb', scene.data);
  // Keep per-run cache statistics out of the committed world and its identity.
  const { built: _built, reused: _reused, ...stable } = report;
  const summary = JSON.stringify(stable, null, 2) + '\n';
  if (await bytes(join(dir, 'world-report.json'), MiB).then(b => b.toString(), () => null) !== summary)
    await write(dir, 'world-report.json', summary);
  return report;
}

// A review belongs to one layout, its inputs and an actual engine scene, never
// to the whole project or an unbounded stream of future changes.
export async function gameScene(root, scene) {
  check(typeof scene === 'string' && scene.length <= 512 && !/[\\:\x00-\x1f]/.test(scene) &&
    scene.split('/').every(part => part && part !== '.' && part !== '..' && !part.startsWith('.')),
    'Use a game scene path relative to the project root.');
  const file = join(root, scene);
  check(await realpath(file) === resolve(await realpath(root), scene), 'Use a local scene, no links.');
  return hash(await bytes(file, 128 * MiB));
}

export async function recordReview(folder, { scene, visual, playtest, objective }, root = process.cwd()) {
  const dir = resolve(folder);
  await directory(dir);
  const report = JSON.parse(await bytes(join(dir, 'world-report.json'), MiB));
  check(report.sha256 === hash(await bytes(join(dir, 'world.glb'), 32 * MiB)), 'Rebuild the world before reviewing it.');
  const review = { revision: report.revision, scene, sceneHash: await gameScene(root, scene), visual, playtest, ...(objective ? { objective } : {}) };
  validateReview(review, report);
  await write(dir, 'world-review.json', JSON.stringify(review, null, 2) + '\n');
  return review;
}

export function validateReview(review, report) {
  check(review?.revision && report.revision === review.revision, 'The world changed. Review the rebuilt version in game and record a fresh world-review.');
  if (/\.(?:unity|umap)$/i.test(review.scene) || review.objective !== undefined) {
    check(typeof review.objective === 'string' && review.objective.length <= 256 &&
      /^[A-Za-z_]\w*(?:\.\w+)+$/.test(review.objective),
      'Provide --objective with one exact dotted gameplay test name. A level smoke test alone cannot verify the goal.');
  }
  check([review.visual, review.playtest].every(s => typeof s === 'string' && s.trim().length >= 8 && s.length <= 1500),
    'Describe the visual check and the playtest result in world-review.');
}

export async function readReview(dir, root, report) {
  const review = JSON.parse(await bytes(join(dir, 'world-review.json'), 8192));
  validateReview(review, report);
  check(review.sceneHash === await gameScene(root, review.scene), 'Game scene changed since review. Check it in game and repeat world-review.');
  return review;
}
