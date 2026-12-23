import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildWorld, readReview, recordReview, validateWorld } from '../core/asset-world.mjs';
import { parseAsset, wantsWorld } from '../core/asset-plan.mjs';
import { authorBrief, prepareAsset } from '../core/asset-workflow.mjs';
import { model } from './fixtures/world-model.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'world-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'generated');
  const plan = parseAsset('/world Build a new island');
  const files = await prepareAsset(plan, dir, { media: () => assert.fail('No generation'), bob: () => assert.fail('Not staged yet') });
  assert.deepEqual(files, []);
  assert.match(authorBrief(plan, dir, files, 'gam3 assets'), /world-build[\s\S]+world-review/);
  let calls = 0;
  const bob = async (args, cwd) => {
    assert.equal(args[0], 'eval');
    assert.ok(!args.includes('--render'));
    calls++;
    const source = await readFile(join(cwd, 'model.pipe'), 'utf8');
    await writeFile(join(cwd, args[args.indexOf('--out') + 1]), model());
    return JSON.stringify({ ok: true, parts: { Test: { watertight: source !== 'open' } } });
  };
  const save = plan => writeFile(join(dir, 'world.json'), JSON.stringify(plan));
  async function prop(id, source) {
    const part = join(dir, 'parts', id);
    await mkdir(part, { recursive: true });
    await writeFile(join(part, 'model.pipe'), source);
  }
  await prop('tree', 'tree');
  const layout = { assets: ['tree'], placements: [{ asset: 'tree', at: [0,0,0] }], route: [[0,-4],[0,4]] };
  await save(layout);
  return { root, dir, save, prop, layout, calls: () => calls, build: () => buildWorld(dir, { bob }) };
}

test('world intent accepts a playable space, leaving feedback and unrelated features alone', () => {
  for (const text of ['Build a new 3D open world', 'make a coastal town map', 'Create a new level without concepts', 'Build me an arena'])
    assert.equal(wantsWorld(text), true, text);
  for (const text of ['Add a chest to the world', 'fix a map', 'Build a map editor', 'build a UI for the world',
    'Create a concept for a new world', 'Do not build a level', 'build a world map UI', 'Build a 2D level', 'How do I create a map?', '/model world'])
    assert.equal(wantsWorld(text), false, text);
});

test('1000 placements reuse one prop, then a source edit only rebuilds that model', async t => {
  const f = await fixture(t);
  await f.prop('pine', 'tree');
  const layout = { ...f.layout, assets: ['tree','pine'], placements: Array.from({ length: 1000 },
    (_, i) => ({ asset: i % 2 ? 'tree' : 'pine', at: [i * 6,0,0] })) };
  await f.save(layout);
  const first = await f.build();
  assert.equal(first.placements, 1000);
  assert.equal(first.triangles, 2000);
  assert.equal(first.built, 1);
  assert.equal(first.unique, 1);
  const second = await f.build();
  assert.equal(second.sha256, first.sha256);
  assert.equal(second.built, 0);
  assert.equal(f.calls(), 1);
  await f.prop('pine', 'pine');
  const third = await f.build();
  assert.equal(third.built, 1);
  assert.equal(third.reused, 1);
  assert.equal(f.calls(), 2);
  const cache = join(f.dir, '.world-cache');
  const file = (await readdir(cache)).find(f => f.endsWith('.glb'));
  await writeFile(join(cache, file), 'damaged');
  assert.equal((await f.build()).built, 1);
});

test('a blocked segment, open mesh or over-budget scene never replaces the last passing world', async t => {
  const f = await fixture(t);
  await f.build();
  const path = join(f.dir, 'world.glb');
  const original = await readFile(path);
  await f.save({ ...f.layout, route: [[2,-4],[2,4]] });
  await assert.rejects(f.build, /segment 0–1 blocked by placement 0/);
  await f.save({ ...f.layout, maxTriangles: 1 });
  await assert.rejects(f.build, /over 1/);
  await f.prop('tree','open');
  await assert.rejects(f.build, /open solids/);
  assert.deepEqual(await readFile(path), original);
  assert.equal(f.calls(), 2);
});

test('review expires on route, scene or source changes and cannot escape the project', async t => {
  const f = await fixture(t);
  const result = await f.build();
  const review = { scene: 'game.tscn', visual: 'Spawn clear, crown visible', playtest: 'Walked to the exit and opened it' };
  const path = join(f.root, review.scene);
  await writeFile(path, 'Forest');
  await recordReview(f.dir, review, f.root);
  assert.equal((await readReview(f.dir, f.root, result)).scene, review.scene);
  await writeFile(path, 'Changed');
  await assert.rejects(readReview(f.dir, f.root, result), /changed since review/);
  await f.save({ ...f.layout, route: [[-1,-2],[-1,0]] });
  await assert.rejects(readReview(f.dir, f.root, await f.build()), /world changed/);
  await assert.rejects(recordReview(f.dir, { ...review, scene: '../escape' }, f.root), /relative/);
  await assert.rejects(recordReview(f.dir, { ...review, visual: '' }, f.root), /visual/);
  await rm(join(f.dir, 'parts/tree'), { recursive: true });
  await symlink(f.root, join(f.dir, 'parts/tree'), 'junction');
  await assert.rejects(f.build, /no links/);
});

test('rejects duplicate transforms, unsafe IDs, invalid routes and excessive counts', () => {
  const plan = { assets: ['rock'], placements: [{ asset: 'rock', at: [0,0,0] }], route: [[0,0],[5,5]] };
  for (const change of [{ assets: ['../escape'] }, { placements: [...plan.placements,...plan.placements] },
    { placements: Array(4097).fill(plan.placements[0]) }, { route: [[0,0],[0,0]] }, { clearance: -1 },
    { placements: [{ asset: 'rock', at: [Infinity,0,0] }] }]) assert.throws(() => validateWorld({ ...plan, ...change }));
});

test('world review requires an exact gameplay test for Unity and Unreal', async t => {
  const f = await fixture(t);
  const result = await f.build();
  for (const scene of ['Coast.umap', 'Coast.unity']) {
    await writeFile(join(f.root, scene), 'Coast');
    const review = { scene, visual: 'Beach and lighthouse', playtest: 'Lantern lit' };
    for (const objective of [undefined, '*', 'All', 'Game.A|Game.B', 'Game.A; Quit', 'Game.' + 'X'.repeat(256)]) {
      await assert.rejects(recordReview(f.dir, { ...review, objective }, f.root), /--objective/);
    }
    const objective = 'Game.Trial.Light_Beacon';
    await recordReview(f.dir, { ...review, objective }, f.root);
    assert.equal((await readReview(f.dir, f.root, result)).objective, objective);
  }
});
