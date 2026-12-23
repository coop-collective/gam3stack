import test from 'node:test';
import assert from 'node:assert/strict';
import { compileScene } from '../core/asset-scene.mjs';

import { model } from './fixtures/world-model.mjs';

const placement = { asset: 'gate', at: [0,0,0] };
function compile(glb, placements = [placement]) {
  return compileScene(new Map([['gate', glb]]), placements);
}
function decode(data) {
  assert.equal(data.toString('ascii', 0, 4), 'glTF');
  assert.equal(data.readUInt32LE(8), data.length);
  const end = 20 + data.readUInt32LE(12);
  const doc = JSON.parse(data.toString('utf8', 20, end));
  assert.equal(data.readUInt32LE(end), doc.buffers[0].byteLength);
  assert.equal(data.length, end + 8 + doc.buffers[0].byteLength);
  function read(id) {
    const a = doc.accessors[id], v = doc.bufferViews[a.bufferView];
    return Array.from({ length: a.count }, (_, i) =>
      [0, 1, 2].map(k => data.readFloatLE(end + 8 + v.byteOffset + (i*3 + k)*4)));
  }
  return { doc, read };
}

test('placements keep the authored origin and reuse one mesh with accurate Y-up bounds', () => {
  const source = model(), original = Buffer.from(source);
  const placements = [placement, { ...placement, at: [10, 1, -5], yaw: 90, scale: 2 }];
  const result = compile(source, placements);
  assert.deepEqual(source, original);
  assert.deepEqual(compile(source, placements), result);
  assert.deepEqual(result.bounds, [
    { min: [1,0,0], max: [4,3,2] },
    { min: [10,1,-13], max: [14,7,-7] },
  ]);
  assert.equal(result.triangles, 4);
  assert.equal(result.uniqueTriangles, 2);
  const { doc, read } = decode(result.data);
  assert.deepEqual(doc.scenes[0].nodes, [0,1]);
  assert.equal(doc.cameras, undefined);
  assert.equal(doc.meshes.length, 1);
  assert.deepEqual(doc.nodes.map(n => n.mesh), [0,0]);
  assert.deepEqual(doc.nodes[1].translation, [10,1,-5]);
  assert.deepEqual(doc.nodes[1].scale, [2,2,2]);
  assert.deepEqual(doc.nodes[1].rotation, [0, Math.sin(Math.PI/4), 0, Math.cos(Math.PI/4)]);
  assert.equal(doc.meshes[0].primitives.length, 1);
  const { attributes } = doc.meshes[0].primitives[0];
  assert.deepEqual(read(attributes.POSITION), [[4,0,0], [1,2,0], [1,0,0], [4,1,2], [1,3,2], [1,1,2]]);
  assert.deepEqual(read(attributes.COLOR_0), [[1,0,0], [1,0,0], [1,0,0], [0,1,0], [0,1,0], [0,1,0]]);
  assert.deepEqual(read(attributes.NORMAL), Array(6).fill([0,0,1]));
});

test('PBR, including emissive strength, stays distinct and shared across multiple assets', () => {
  const source = model(doc => {
    doc.materials[1].emissiveFactor = [0,1,0];
    doc.materials[1].extensions = { KHR_materials_emissive_strength: { emissiveStrength: 2 } };
  });
  const scene = compileScene(new Map([['gate', source], ['fort', source]]), [placement, { ...placement, asset: 'fort' }]);
  const { doc } = decode(scene.data);
  assert.equal(scene.uniqueTriangles, 4);
  assert.equal(doc.materials.length, 2);
  assert.deepEqual(doc.meshes.map(m => m.primitives.map(p => p.material)), [[0,1], [0,1]]);
  assert.deepEqual(doc.extensionsUsed, ['KHR_materials_emissive_strength']);
  assert.equal(doc.materials[1].extensions.KHR_materials_emissive_strength.emissiveStrength, 2);
  assert.deepEqual(doc.materials[1].pbrMetallicRoughness.baseColorFactor, [0,1,0,1]);
});

test('hierarchical transforms preserve normals and correct winding for mirrored parts', () => {
  const source = model(doc => {
    doc.scenes[0].nodes = [0];
    doc.nodes[0] = { matrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 1,2,3,1], children: [1] };
    doc.nodes[1] = { mesh: 0, scale: [-2,1,1], rotation: [0,1,0,0], translation: [0,1,0] };
  });
  const { data, bounds } = compile(source);
  const { doc, read } = decode(data);
  const { attributes } = doc.meshes[0].primitives[0];
  assert.deepEqual(bounds, [{ min: [3,3,3], max: [9,5,3] }]);
  assert.deepEqual(read(attributes.POSITION), [[3,3,3],[3,5,3],[9,3,3]]);
  assert.deepEqual(read(attributes.NORMAL), [[0,0,-1],[0,0,-1],[0,0,-1]]);
});

test('malformed, animated and externally dependent inputs fail with the source ID', () => {
  for (const edit of [
    doc => { doc.animations = [{}]; },
    doc => { doc.skins = [{}]; },
    doc => { doc.buffers[0].uri = 'file:///external'; },
    doc => { doc.images = [{ uri: 'https://example.org/image' }]; },
    doc => { doc.accessors[0].count = 2**32; },
    doc => { doc.accessors[2].byteOffset = -4; },
    doc => { doc.bufferViews[0].byteLength = 32; },
    doc => { doc.meshes[0].primitives[0].mode = 5; },
    doc => { doc.nodes[0].children = [0]; },
    doc => { doc.nodes[0].rotation = [1,0,1,0]; },
    doc => { doc.materials[0].pbrMetallicRoughness.metallicFactor = 2; },
    (_, bin) => { bin.writeFloatLE(NaN); },
    (_, bin) => { bin.writeUInt32LE(3, 72); },
  ]) assert.throws(() => compile(model(edit)), /Invalid Bob asset gate/);
  assert.throws(() => compile(model().subarray(0, 10)), /GLB/);
});

test('invalid placements and rendered scene budget overruns are rejected', () => {
  for (const change of [{ asset: 'missing' }, { at: [0,0] }, { at: [0,NaN,0] }, { scale: 0 }, { yaw: Infinity }])
    assert.throws(() => compile(model(), [{ ...placement, ...change }]), /asset|placement/);
  assert.throws(() => compile(model(), Array(50001).fill(placement)), /50000/);
  const dense = model(doc => { doc.meshes[0].primitives = Array(40).fill(doc.meshes[0].primitives[0]); });
  assert.throws(() => compile(dense, Array(50000).fill(placement)), /2000000 rendered triangles/);
});
