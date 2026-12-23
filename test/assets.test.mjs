import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assetCommand, parseAsset, suggestAsset, mediaRequests, workflows } from '../core/asset-plan.mjs';
import { authorBrief, prepareAsset, quoteAsset, worldBrief } from '../core/asset-workflow.mjs';
import { animateBob, readBob } from '../core/asset-motion.mjs';
import { validateRig } from '../core/asset-rig.mjs';
import { buildBob, rekeyBob } from '../core/asset-bob.mjs';

const temp = async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gam3-art-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
const catalog = [
  { id: '@cf/black-forest-labs/flux-1-schnell', type: 'image', estimate: 0.0006336 },
  { id: 'google/nano-banana', type: 'image', estimate: null },
  { id: 'bytedance/seedream-5.5', type: 'image', estimate: 0.016 },
  { id: 'bytedance/seedance-1-pro-fast', type: 'video', resolution: '480p', estimate: 0.0486 },
  { id: 'bytedance/seedance-1-pro-fast', type: 'video', resolution: '720p', estimate: 0.10296 },
];

test('slash commands round-trip, validate and leave ordinary agent requests alone', () => {
  for (const { id } of workflows) {
    const plan = parseAsset(`/unity:${id} -- a "blue" fox\n#2`);
    assert.equal(plan.brief, 'a "blue" fox\n#2');
    assert.deepEqual(parseAsset(assetCommand(plan)), plan);
  }
  assert.equal(suggestAsset('Generate a 3D model of a lighthouse'), 'model');
  assert.equal(suggestAsset('create a model picker'), null);
  assert.equal(suggestAsset('Please generate models'), 'model');
  assert.equal(suggestAsset('Build a 3D model viewer'), null);
  assert.equal(parseAsset('/unknown'), null);
  assert.throws(() => parseAsset('/model --from ../1 box'), /earlier/);
  assert.throws(() => parseAsset('/concept --tier nope box'), /cheapest/);
  assert.throws(() => parseAsset('/motion --resolution 4k box'), /480p/);
});

test('both installed plugins expose the catalog and persist per-project preferences', async t => {
  for (const engine of ['unity', 'unreal']) {
    const cwd = await temp(t);
    const file = fileURLToPath(new URL(`../plugins/${engine}/scripts/gam3.mjs`, import.meta.url));
    const cli = (...args) => execFileSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8' });
    assert.match(cli('assets', 'list'), /default · cheapest/);
    cli('assets', 'default', 'nano-banana');
    const listing = cli('assets', 'list');
    assert.match(listing, /default · nano-banana/);
    for (const { id } of workflows) assert.ok(listing.includes('/' + id));
    assert.deepEqual(JSON.parse(cli('/model', 'a fox')).requests, []);
  }
});

test('cheapest uses the draft tier, explicit tiers win, no silent substitution', () => {
  const requests = mediaRequests(parseAsset('/styles --tier cheapest fox', 'nano-banana'), catalog);
  assert.equal(requests.length, 3);
  assert.equal(new Set(requests.map(r => r.body.prompt)).size, 3);
  assert.ok(requests.every(r => r.estimate === 0.0006336 && r.body.model === catalog[0].id));
  assert.throws(() => mediaRequests(parseAsset('/concept fox'), catalog.slice(1)), /No compatible/);
  const [seed] = mediaRequests(parseAsset('/concept-to-3d fox', 'seedream'), catalog);
  assert.equal(seed.body.model, 'bytedance/seedream-5.5');
  assert.equal(seed.estimate, 0.016);
  const [banana] = mediaRequests(parseAsset('/concept --tier nano-banana fox'), catalog);
  assert.equal(banana.body.model, 'google/nano-banana');
  assert.equal(banana.estimate, null);
});

function provider(post, mime = 'image/webp') {
  return async body => {
    if (!body) return catalog;
    post(body);
    return { mime, bytes: Buffer.from(body.resolution ? 'clip' : 'image') };
  };
}

test('style generation persists references and receipts without credentials, URLs or duplicate billing', async t => {
  const dir = join(await temp(t), 'set'), posts = [];
  const options = { media: provider(body => posts.push(body)) };
  const plan = parseAsset('/styles red fox');
  const files = await prepareAsset(plan, dir, options);
  assert.equal(files.length, 3);
  assert.equal(files[0].estimate, 0.0006336);
  assert.equal(await readFile(join(dir, files[2].name), 'utf8'), 'image');
  assert.doesNotMatch(await readFile(join(dir, 'workflow.json'), 'utf8'), /private|\/media/);
  await assert.rejects(prepareAsset(plan, dir, options), { code: 'EEXIST' });
  assert.equal(posts.length, 3);
});

test('preflight checks before spending, no retry on unexpected format', async t => {
  const dir = join(await temp(t), 'art');
  let count = 0;
  const options = { media: provider(() => count++, 'text/html') };
  await assert.rejects(prepareAsset(parseAsset('/concept-to-3d hat'), dir, { ...options, bob: () => { throw Error('no bob'); } }), /no bob/);
  await assert.rejects(prepareAsset(parseAsset('/concept hat'), dir + '-none'), /GAM3_ASSET_ADAPTER/);
  await assert.rejects(readFile(join(dir + '-none', 'workflow.json')), { code: 'ENOENT' });
  assert.equal(count, 0);
  await assert.rejects(prepareAsset(parseAsset('/styles hat'), dir, options), /Unexpected format/);
  assert.equal(count, 1);
});

test('video study quotes the Seedance clip, reusing a clip drives poses and Bob without a provider', async t => {
  const root = await temp(t);
  const [request] = mediaRequests(parseAsset('/motion leap'), catalog);
  assert.deepEqual([request.body.resolution, request.estimate], ['480p', 0.0486]);
  const plan = parseAsset('/animate --from 1.1 leap');
  const path = join(root, 'clip.mp4');
  await writeFile(path, 'fixture');
  const files = await prepareAsset(plan, join(root, 'anim'), { reference: { path, name: 'clip.mp4' },
    media: assert.fail, bob: args => assert.deepEqual(args, ['version']),
    video: async (args, cwd) => {
      if (args[0] === '-version') return;
      assert.equal(await readFile(join(cwd, args[args.indexOf('-i') + 1]), 'utf8'), 'fixture');
      await writeFile(join(cwd, args.at(-1)), 'poses');
    } });
  assert.deepEqual(files.map(f => f.name), ['reference-1.mp4', 'poses.png']);
  assert.match(authorBrief(plan, 'anim', files, 'gam3 assets'), /motion.json[\s\S]*--animated/);
});

function fixtureGlb() {
  const data = JSON.stringify({ asset: { version: '2.0', generator: 'bob' }, nodes: [{ name: 'lid', mesh: 0 }],
    meshes: [{}], accessors: [], bufferViews: [], buffers: [{ byteLength: 4 }] });
  const size = Math.ceil(data.length / 4) * 4;
  const b = Buffer.alloc(size + 32);
  b.write('glTF');
  for (const [i, n] of [[4, 2], [8, b.length], [12, size], [16, 0x4e4f534a], [size + 20, 4], [size + 24, 0x004e4942]]) b.writeUInt32LE(n, i);
  b.write(data.padEnd(size), 20);
  return b;
}

test('Bob build retains mesh data and encodes an animated target, rejects bad poses', async t => {
  const dir = await temp(t);
  const track = { node: 'lid', path: 'translation', times: [0, 1], values: [[0, 0, 0], [0, 2, 0]] };
  await writeFile(join(dir, 'motion.json'), JSON.stringify({ tracks: [track] }));
  await buildBob(dir, true, async (args, cwd) => {
    assert.ok(args.includes('--scene'));
    await writeFile(join(cwd, args[args.indexOf('--out') + 1]), fixtureGlb());
    await writeFile(join(cwd, args[args.indexOf('--render') + 1]), 'png');
    return JSON.stringify({ ok: true, parts: { lid: {} } });
  });
  const { doc, bin } = readBob(await readFile(join(dir, 'asset.glb')));
  assert.deepEqual(doc.animations[0].channels[0].target, { node: 0, path: 'translation' });
  assert.equal(bin.readFloatLE(doc.bufferViews[1].byteOffset + 16), 2);
  for (const patch of [{ times: [0, 0] }, { node: 'missing' }, { path: 'rotation' }, { values: [track.values[0], track.values[0]] }])
    assert.throws(() => animateBob(fixtureGlb(), { tracks: [{ ...track, ...patch }] }));
});

test('a generated video is downloaded once and handed to the animation agent as a clip and pose sheet', async t => {
  const dir = join(await temp(t), 'video');
  const requests = [];
  const plan = parseAsset('/animate a skipping robot');
  const files = await prepareAsset(plan, dir, {
    bob: () => 'bob 0.1.9', media: provider(body => requests.push(body), 'video/mp4'),
    video: async (args, cwd) => {
      if (args[0] === '-version') return;
      assert.equal(await readFile(join(cwd, args[args.indexOf('-i') + 1]), 'utf8'), 'clip');
      assert.match(args[args.indexOf('-vf') + 1], /tile=5x2/);
      await writeFile(join(cwd, args.at(-1)), 'poses');
    },
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, 'bytedance/seedance-1-pro-fast');
  assert.equal(requests[0].resolution, '480p');
  assert.equal(files[0].type, 'video');
  const prompt = authorBrief(plan, 'video', files, null);
  assert.match(prompt, /reference-1.mp4, poses.png/);
  assert.match(prompt, /motion.json/);
  assert.doesNotMatch(prompt, /null spec|private|\/media\//);
});
test('quick geometry skips the renderer, rekey checks loop seams and preserves the last good GLB', async t => {
  const dir = await temp(t);
  const track = { node: 'lid', path: 'translation', times: [0, .5, 1], values: [[0,0,0], [0,1,0], [0,0,0]] };
  const save = () => writeFile(join(dir, 'motion.json'), JSON.stringify({ loop: true, tracks: [track] }));
  await save();
  await buildBob(dir, true, async (args, cwd) => {
    assert.ok(!args.includes('--render'));
    await writeFile(join(cwd, args[args.indexOf('--out') + 1]), fixtureGlb());
    return JSON.stringify({ ok: true, parts: { lid: {} } });
  }, { quick: true });
  const original = await readFile(join(dir, 'asset.glb'));
  assert.deepEqual(await readFile(join(dir, 'bind.glb')), fixtureGlb());
  track.values[2][1] = 0.08;
  await save();
  await assert.rejects(rekeyBob(dir), /Loop seam on lid.translation/);
  assert.deepEqual(await readFile(join(dir, 'asset.glb')), original);
  track.values[2][1] = 0;
  track.values[1][1] = 2;
  await save();
  for (let i = 0; i < 3; i++) assert.equal((await rekeyBob(dir)).bytes, original.length);
  assert.notDeepEqual(await readFile(join(dir, 'asset.glb')), original);
});
test('rig is local and requires a valid chain and a usable bend axis', () => {
  const plan = parseAsset('/rig a long pennant');
  assert.equal(suggestAsset('Rig a flag'), 'rig');
  assert.deepEqual(mediaRequests(plan, []), []);
  assert.match(authorBrief(plan, 'prop', [], 'gam3 assets'), /rig.json[\s\S]*--rig/);
  const rig = { root: [0,2,0], step: [.23,0,0], joints: 7, fixed: ['Pole'], bend: 'y', angle: 12, phase: .94, seconds: 2 };
  assert.equal(validateRig(rig).joints, 7);
  for (const patch of [{step: [0,0,0]}, {bend:'x'}, {seconds:0}, {fixed:{}}, {phase:Infinity}, {angle:91}, {joints:0}])
    assert.throws(() => validateRig({ ...rig, ...patch }), /rig.json/);
});

test('without a media service only paid requests are refused', async () => {
  for (const command of ['/concept hat', '/styles hat', '/motion leap'])
    await assert.rejects(quoteAsset(parseAsset(command)), /GAM3_ASSET_ADAPTER/);
  assert.deepEqual(await quoteAsset(parseAsset('/model hat')), []);
});

test('an adapter supplies media, world commands and notes to both installed plugins', async t => {
  const root = await temp(t);
  const adapter = join(root, 'my adapter.mjs');
  await writeFile(adapter, `
    export const worldNotes = 'Use the host editor.';
    export const media = async body => body ? { mime: 'image/png', bytes: Buffer.from('pixels') } :
      [{ id: '@cf/black-forest-labs/flux-1-schnell', type: 'image', estimate: 0.5 }];
    export const world = (action, args) => console.log(JSON.stringify([action, ...args]));`);
  for (const engine of ['unity', 'unreal']) {
    const file = fileURLToPath(new URL(`../plugins/${engine}/scripts/gam3.mjs`, import.meta.url));
    const cwd = await temp(t);
    const cli = (path, ...args) => execFileSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8', stdio: 'pipe',
      env: { ...process.env, GAM3_ASSET_ADAPTER: path } });
    assert.equal(JSON.parse(cli(adapter, '/concept', 'hat')).requests[0].estimateUSD, 0.5);
    cli(adapter, '/concept', 'hat', '--out', 'Art/Hat', '--apply');
    assert.equal(await readFile(join(cwd, 'Art/Hat/reference-1.png'), 'utf8'), 'pixels');
    assert.match(cli(adapter, '/world', 'an island', '--out', 'Art/Isle', '--apply'), /Use the host editor\./);
    assert.deepEqual(JSON.parse(cli(adapter, 'assets', 'world-edit', '-c', 'print(1)')), ['world-edit', '-c', 'print(1)']);
    assert.throws(() => cli('', 'assets', 'world-test', 'A.umap', 'Game.A'), /world-test needs a host adapter/);
    assert.throws(() => cli(join(root, 'missing.mjs'), '/concept', 'hat'), /Could not load the asset adapter/);
  }
  assert.doesNotMatch(worldBrief('Art/Isle', 'gam3 assets'), /undefined|Use the host/);
});
