#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readHorizonPage, readManifest } from '../../skills/vast-world-generation/adapters/threejs/format.mjs';

const [pack, output] = process.argv.slice(2);
if (process.argv.length !== 4) throw new Error('Usage: node prepare-metal-ravine.mjs PACK NEW_DIRECTORY');
const manifestBytes = await readFile(path.join(pack, 'world.json'));
const world = readManifest(JSON.parse(manifestBytes));
const { horizon, cellSizeM } = world;
if (!horizon) throw new Error('The benchmark needs a ravine pack with horizon pages');

// The two reference proxies are 10 m tall and fit inside a 9 m horizontal radius,
// including yaw. The extra margin above the canopy and below the pivot is conservative.
const crownRadiusM = 9;
const width = 960, height = 540, fovY = 55, near = 0.12, far = 4300;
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

const children = [];
const digest = createHash('sha256').update(manifestBytes);
for (const page of horizon.pages) {
  const bytes = await readFile(path.join(pack, page.data));
  digest.update(bytes);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  children.push(...readHorizonPage(buffer, world, page));
}

const vertices = new Float32Array(children.length * horizon.vertices.length * 3);
for (const [index, child] of children.entries()) {
  const x = child.x * cellSizeM, z = child.z * cellSizeM;
  const minimum = [x, Math.min(...child.heights), z];
  const maximum = [x + cellSizeM, Math.max(...child.heights), z + cellSizeM];
  child.vertexBase = index * horizon.vertices.length;
  for (const [i, [dx, dz]] of horizon.vertices.entries()) {
    vertices.set([x + dx, child.heights[i], z + dz], (child.vertexBase + i) * 3);
  }
  for (let i = 0; i < child.crowns.length; i += 5) {
    child.crowns[i] += x;
    child.crowns[i + 2] += z;
    const [px, py, pz, , scale] = child.crowns.subarray(i, i + 5);
    const radius = scale * crownRadiusM;
    minimum[0] = Math.min(minimum[0], px - radius);
    minimum[1] = Math.min(minimum[1], py - scale);
    minimum[2] = Math.min(minimum[2], pz - radius);
    maximum[0] = Math.max(maximum[0], px + radius);
    maximum[1] = Math.max(maximum[1], py + 11 * scale);
    maximum[2] = Math.max(maximum[2], pz + radius);
  }
  child.bounds = { minimum, maximum };
}

const shots = world.views?.filter(({ name }) => name.startsWith('Horizon '));
if (shots?.length !== 2) throw new Error('Expected the two authored ravine horizon views');
await mkdir(output);
async function save(name, array) {
  await writeFile(path.join(output, name), Buffer.from(array.buffer, array.byteOffset, array.byteLength));
  return name;
}

async function batches(name, visible) {
  const indices = new Uint32Array(visible.length * horizon.indices.length);
  const instanceCount = visible.reduce((sum, child) => sum + child.crowns.length / 5, 0);
  const instances = new Float32Array(instanceCount * 5);
  let instanceOffset = 0;
  for (const [index, child] of visible.entries()) {
    const start = index * horizon.indices.length;
    for (const [local, value] of horizon.indices.entries()) indices[start + local] = child.vertexBase + value;
    instances.set(child.crowns, instanceOffset);
    instanceOffset += child.crowns.length;
  }
  return { children: visible.length, instanceCount,
    indices: await save(`${name}-indices.u32`, indices), instances: await save(`${name}-crowns.f32`, instances) };
}

const scenes = [];
const all = await batches('all', children);
for (const [i, shot] of shots.entries()) {
  const inside = frustum(shot);
  const visible = children.filter(child => inside(child.bounds));
  scenes.push({ ...shot, all, culled: await batches(`view-${i}`, visible) });
}
const workload = { width, height, fovY, near, far, crownRadiusM,
  horizonInputSha256: digest.digest('hex'), vertices: await save('terrain.f32', vertices), scenes };
await writeFile(path.join(output, 'workload.json'), JSON.stringify(workload, null, 2) + '\n');
