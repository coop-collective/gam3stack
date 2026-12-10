#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { readFinePlacements, readHeight, readHorizonPage, readManifest } from '../../skills/vast-world-generation/adapters/threejs/format.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true,
  options: { ground: { type: 'boolean' }, 'ground-subcells': { type: 'boolean' } } });
const subcells = values['ground-subcells'];
const ground = values.ground || subcells;
const [pack, output, ...models] = positionals;
if (!pack || !output) throw new Error('Usage: node prepare-metal-ravine.mjs [--ground | --ground-subcells] PACK NEW_DIRECTORY [GLB_OR_ATLAS_JSON ...]');
const manifestBytes = await readFile(path.join(pack, 'world.json'));
const world = readManifest(JSON.parse(manifestBytes));
const { horizon, cellSizeM } = world;
if (!ground && !horizon) throw new Error('The horizon benchmark needs a pack with horizon pages');
if (subcells && cellSizeM !== 128) throw new Error('The subcell comparison requires 128 m terrain cells');

// Conservative art envelopes include yaw and leave room above and below the planted pivot.
const meshBounds = ground ? { radiusM: .5, minimumY: -.05, maximumY: .5 } : { radiusM: 9, minimumY: -1, maximumY: 11 };
const atlases = models.filter(file => file.endsWith('.json'));
if (ground && atlases.length) throw new Error('Impostors require horizon pages');
for (const file of atlases) {
  const { frameWidthM, center } = JSON.parse(await readFile(file, 'utf8'));
  if (!Number.isFinite(frameWidthM) || frameWidthM <= 0 || frameWidthM > 32 ||
      !Array.isArray(center) || center.length !== 3 || !center.every(Number.isFinite)) {
    throw new Error('Invalid impostor dimensions');
  }
  const half = frameWidthM / 2;
  meshBounds.radiusM = Math.max(meshBounds.radiusM, Math.hypot(center[0], center[2]) + half * Math.SQRT2 + .001);
  meshBounds.minimumY = Math.min(meshBounds.minimumY, center[1] - half - .001);
  meshBounds.maximumY = Math.max(meshBounds.maximumY, center[1] + half + .001);
}
const width = 960, height = 540, fovY = 55, near = 0.12, far = 4300;
const selectedView = process.env.GAM3_METAL_VIEW;
const shots = world.views?.filter(({ name }) => selectedView ? name === selectedView : ground ?
  name === 'Creek and understory' || name === 'Ravine overlook' : name.startsWith('Horizon '));
if (shots?.length !== (selectedView ? 1 : 2)) {
  throw new Error(selectedView ? `Expected one authored view named "${selectedView}"` :
    'Expected the two authored views for the selected workload');
}
const dot = (a, b) => a.reduce((sum, component, i) => sum + component * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = v => v.map(value => value / Math.hypot(...v));

function frustum({ eye, target }) {
  const forward = normalize(target.map((value, i) => value - eye[i]));
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const ty = Math.tan(fovY * Math.PI / 360), tx = ty * width / height;
  const side = (axis, sign, tangent) => forward.map((value, i) => value * tangent + sign * axis[i]);
  const planes = [[forward, near], [forward.map(value => -value), -far],
    [side(right, 1, tx), 0], [side(right, -1, tx), 0], [side(up, 1, ty), 0], [side(up, -1, ty), 0]];
  return ({ minimum, maximum }) => planes.every(([normal, offset]) => {
    const farthest = normal.map((value, i) => (value < 0 ? minimum[i] : maximum[i]) - eye[i]);
    return dot(normal, farthest) >= offset;
  });
}

const digest = createHash('sha256').update(manifestBytes);
async function payload(file) {
  const bytes = await readFile(path.join(pack, file));
  digest.update(bytes);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function fineTopology() {
  const size = world.heightGridSize, step = cellSizeM / (size - 1);
  const vertices = [], indices = [];
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    vertices.push([x * step, z * step]);
    if (x + 1 < size && z + 1 < size) {
      const a = z * size + x;
      indices.push(a, a + size, a + 1, a + size, a + size + 1, a + 1);
    }
  }
  return { vertices, indices };
}

// Two fine-cell rings reproduce the Unity pilot's selected ground-cover region.
const focusCells = shots.map(({ eye }) => [Math.floor(eye[0] / cellSizeM), Math.floor(eye[2] / cellSizeM)]);
const insideFineWindow = ([x, z], child) => Math.max(Math.abs(child.x - x), Math.abs(child.z - z)) <= 2;
const topology = ground ? fineTopology() : horizon;
const children = [];
if (ground) {
  for (const cell of world.cells) {
    if (!focusCells.some(focus => insideFineWindow(focus, cell))) continue;
    const heights = readHeight(await payload(cell.height), world);
    const instances = readFinePlacements(await payload(cell.objects), world).groups[3];
    children.push({ ...cell, heights, instances });
  }
} else {
  for (const page of horizon.pages) {
    for (const { crowns, ...cell } of readHorizonPage(await payload(page.data), world, page)) {
      children.push({ ...cell, instances: crowns });
    }
  }
}

const emptyBounds = () => ({ minimum: [Infinity, Infinity, Infinity], maximum: [-Infinity, -Infinity, -Infinity] });
function growPlantBounds({ minimum, maximum }, x, y, z, scale) {
  const radius = scale * meshBounds.radiusM;
  minimum[0] = Math.min(minimum[0], x - radius);
  minimum[1] = Math.min(minimum[1], y + meshBounds.minimumY * scale);
  minimum[2] = Math.min(minimum[2], z - radius);
  maximum[0] = Math.max(maximum[0], x + radius);
  maximum[1] = Math.max(maximum[1], y + meshBounds.maximumY * scale);
  maximum[2] = Math.max(maximum[2], z + radius);
}

const vertices = new Float32Array(children.length * topology.vertices.length * 3);
for (const [index, child] of children.entries()) {
  const x = child.x * cellSizeM, z = child.z * cellSizeM;
  child.bounds = {
    minimum: [x, Math.min(...child.heights), z],
    maximum: [x + cellSizeM, Math.max(...child.heights), z + cellSizeM],
  };
  if (subcells) {
    child.grassBounds = emptyBounds();
    child.grassSubcells = new Array(16);
  }
  child.vertexBase = index * topology.vertices.length;
  for (const [i, [dx, dz]] of topology.vertices.entries()) {
    vertices.set([x + dx, child.heights[i], z + dz], (child.vertexBase + i) * 3);
  }
  for (let i = 0; i < child.instances.length; i += 5) {
    const slot = subcells ? Math.floor(child.instances[i + 2] / 32) * 4 + Math.floor(child.instances[i] / 32) : null;
    child.instances[i] += x;
    child.instances[i + 2] += z;
    const px = child.instances[i], py = child.instances[i + 1], pz = child.instances[i + 2], scale = child.instances[i + 4];
    growPlantBounds(child.bounds, px, py, pz, scale);
    if (subcells) {
      const group = child.grassSubcells[slot] ??= { bounds: emptyBounds(), offsets: [] };
      group.offsets.push(i);
      growPlantBounds(child.grassBounds, px, py, pz, scale);
      growPlantBounds(group.bounds, px, py, pz, scale);
    }
  }
}

await mkdir(output);
async function save(name, array) {
  await writeFile(path.join(output, name), Buffer.from(array.buffer, array.byteOffset, array.byteLength));
  return name;
}

async function terrainBatch(name, visible) {
  const indices = new Uint32Array(visible.length * topology.indices.length);
  for (const [index, child] of visible.entries()) {
    const start = index * topology.indices.length;
    for (const [local, value] of topology.indices.entries()) indices[start + local] = child.vertexBase + value;
  }
  return { children: visible.length, indices: await save(`${name}-indices.u32`, indices) };
}

async function batches(name, visible) {
  const instanceCount = visible.reduce((sum, child) => sum + child.instances.length / 5, 0);
  const instances = new Float32Array(instanceCount * 5);
  let instanceOffset = 0;
  for (const child of visible) {
    instances.set(child.instances, instanceOffset);
    instanceOffset += child.instances.length;
  }
  const terrain = await terrainBatch(name, visible);
  return { ...terrain, instanceCount, instances: await save(`${name}-instances.f32`, instances) };
}

async function grassBatches(name, visible, terrain, inside, split) {
  const draws = [];
  for (const child of visible) {
    const data = child.instances;
    if (split) {
      for (const group of child.grassSubcells) {
        if (group && inside(group.bounds)) draws.push({ data, offsets: group.offsets, count: group.offsets.length });
      }
    } else if (data.length && inside(child.grassBounds)) {
      draws.push({ data, count: data.length / 5 });
    }
  }
  const drawCounts = draws.map(({ count }) => count);
  const instanceCount = drawCounts.reduce((sum, count) => sum + count, 0);
  const instances = new Float32Array(instanceCount * 5);
  let at = 0;
  for (const { data, offsets } of draws) {
    if (offsets) {
      for (const offset of offsets) {
        instances.set(data.subarray(offset, offset + 5), at);
        at += 5;
      }
    } else {
      instances.set(data, at);
      at += data.length;
    }
  }
  return { ...terrain, drawCounts, instanceCount, instances: await save(`${name}-instances.f32`, instances) };
}

const scenes = [];
const horizonBatches = ground ? null : await batches('all', children);
for (const [i, shot] of shots.entries()) {
  const selected = ground ? children.filter(child => insideFineWindow(focusCells[i], child)) : children;
  const inside = frustum(shot);
  const all = horizonBatches ?? await batches(`view-${i}-all`, selected);
  const visible = selected.filter(child => inside(child.bounds));
  if (subcells) {
    const terrain = await terrainBatch(`view-${i}`, visible);
    scenes.push({ ...shot, all, culled: await grassBatches(`view-${i}-cells`, visible, terrain, inside, false),
      subcells: await grassBatches(`view-${i}-subcells`, visible, terrain, inside, true) });
  } else {
    scenes.push({ ...shot, all, culled: await batches(`view-${i}`, visible) });
  }
}
const inputSha256 = digest.digest('hex');
const workload = { width, height, fovY, near, far, meshBounds, inputSha256,
  workload: ground ? 'ground' : 'horizon', vertices: await save('terrain.f32', vertices), scenes };
await writeFile(path.join(output, 'workload.json'), JSON.stringify(workload, null, 2) + '\n');
