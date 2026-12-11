export const WORLD_SIZE = 8192;
export const CELL_SIZE = 128;
export const VERTICAL_FOV = 58;
export const FAR_DISTANCE = 9800;

const HALF_WORLD = WORLD_SIZE / 2;
const TREE_MESH_DISTANCE = 220;
const BOUNDS = Object.freeze({
  minX: -HALF_WORLD, maxX: HALF_WORLD, minZ: -HALF_WORLD, maxZ: HALF_WORLD, minY: -8, maxY: 480,
});
const NO_TREES = new Float32Array(0);
const INV_UINT32 = 1 / 0x100000000;

const clamp01 = (value) => Math.max(0, Math.min(1, value));
const mix = (a, b, weight) => a + (b - a) * weight;
const fade = (value) => value * value * (3 - 2 * value);

function sample(seed, x, z, channel = 0) {
  let hash = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77) ^ Math.imul(channel, 0xc2b2ae3d);
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
  return ((hash ^ (hash >>> 16)) >>> 0) * INV_UINT32;
}

function noise(seed, x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const xWeight = fade(x - ix);
  const zWeight = fade(z - iz);
  return mix(
    mix(sample(seed, ix, iz), sample(seed, ix + 1, iz), xWeight),
    mix(sample(seed, ix, iz + 1), sample(seed, ix + 1, iz + 1), xWeight),
    zWeight,
  );
}

// Terrain and vegetation are fixed across candidates. The requested seed varies the placements.
export function heightAt(x, z) {
  const ridgeCenter = -1630 + 350 * Math.sin(x / 1110);
  const ridgeDistance = (z - ridgeCenter) / 1090;
  const ridge = Math.exp(-(ridgeDistance * ridgeDistance)) * (100 + 220 * noise(3, x / 1200, z / 1000));
  const hills = 94 * noise(17, x / 1230, z / 1470) ** 2;
  const slopes = 38 * noise(31, x / 460, z / 505);
  const details = 5 * noise(71, x / 105, z / 113);
  return -8 + ridge + hills + slopes + details;
}

export function vegetationAt(x, z) {
  const district = noise(37, x / 680, z / 710);
  const groves = noise(61, x / 245, z / 280);
  const mosaic = 0.74 * district + 0.26 * groves;
  return fade(clamp01((mosaic - 0.26) / 0.55));
}

function makeTreeCell(seed, ix, iz, density) {
  const x = ix * CELL_SIZE - HALF_WORLD;
  const z = iz * CELL_SIZE - HALF_WORLD;
  const trees = [];
  // Keep the original candidates when density increases, so a denser run contains the same original trees.
  for (let index = 0; index < Math.floor(70 * density); index++) {
    const channel = index * 4;
    const px = x + (0.5 + (CELL_SIZE - 1) * sample(seed, ix, iz, channel));
    const pz = z + (0.5 + (CELL_SIZE - 1) * sample(seed, ix, iz, channel + 1));
    const forest = vegetationAt(px, pz);
    if (sample(seed, ix, iz, channel + 2) >= 0.02 + 0.66 * forest ** 2) continue;
    const scale = mix(0.65, 1.45, sample(seed, ix, iz, channel + 3));
    trees.push(px, heightAt(px, pz), pz, scale);
  }
  return { x, z, trees: Float32Array.from(trees) };
}

function normalize(x, y, z) {
  const length = Math.hypot(x, y, z);
  if (length === 0 || !Number.isFinite(length)) throw new RangeError('camera direction must have a finite nonzero length');
  return [x / length, y / length, z / length];
}

function frustumPlanes(eye, target, aspect) {
  const forward = normalize(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]);
  const right = forward[0] === 0 && forward[2] === 0 ? [1, 0, 0] : normalize(-forward[2], 0, forward[0]);
  const up = [-right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1]];
  const halfHeight = Math.tan(VERTICAL_FOV * Math.PI / 360);
  const halfWidth = halfHeight * aspect;
  const planes = [
    [forward, 80], // Keep some cells behind the eye when their bounds span the camera plane.
    [forward.map((component) => -component), FAR_DISTANCE],
  ];
  for (const [direction, extent] of [[right, halfWidth], [up, halfHeight]]) {
    for (const sign of [-1, 1]) {
      planes.push([direction.map((component, index) => extent * forward[index] + component * sign), 0]);
    }
  }
  return planes;
}

function inFrustum(cell, eye, planes) {
  // Use one conservative terrain height interval and pad x/z for the canopy extending past its cell.
  const canopyPadding = 18;
  return planes.every(([[nx, ny, nz], padding]) => {
    const x = cell.x + (nx > 0 ? CELL_SIZE + canopyPadding : -canopyPadding);
    const z = cell.z + (nz > 0 ? CELL_SIZE + canopyPadding : -canopyPadding);
    const y = ny > 0 ? BOUNDS.maxY : BOUNDS.minY;
    return nx * (x - eye[0]) + ny * (y - eye[1]) + nz * (z - eye[2]) + padding >= 0;
  });
}

function cellDistances(cell, x, z) {
  const dx = Math.max(cell.x - x, x - cell.x - CELL_SIZE, 0);
  const dz = Math.max(cell.z - z, z - cell.z - CELL_SIZE, 0);
  const farX = Math.max(Math.abs(x - cell.x), Math.abs(x - cell.x - CELL_SIZE));
  const farZ = Math.max(Math.abs(z - cell.z), Math.abs(z - cell.z - CELL_SIZE));
  return [dx * dx + dz * dz, farX * farX + farZ * farZ];
}

function splitTrees(trees, x, z, nearest, furthest) {
  const threshold = TREE_MESH_DISTANCE ** 2;
  if (nearest > threshold) return [NO_TREES, trees];
  if (furthest <= threshold) return [trees, NO_TREES];
  const near = [];
  const far = [];
  for (let offset = 0; offset < trees.length; offset += 4) {
    const distance = (trees[offset] - x) ** 2 + (trees[offset + 2] - z) ** 2;
    const output = distance <= threshold ? near : far;
    output.push(trees[offset], trees[offset + 1], trees[offset + 2], trees[offset + 3]);
  }
  return [Float32Array.from(near), Float32Array.from(far)];
}

function grassStrideAt(distanceSquared, grass) {
  if (grass === 'dense') return distanceSquared <= 480 ** 2 ? 1 : 0;
  if (distanceSquared <= 130 ** 2) return 1;
  if (distanceSquared <= 270 ** 2) return 2;
  if (distanceSquared <= 350 ** 2) return 4;
  return 0;
}

export function makeWorld(seed = 42, density = 1) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('seed must be an unsigned 32-bit integer');
  if (!Number.isFinite(density) || density < 0 || density > 4) throw new RangeError('tree density must be between 0 and 4');
  const source = [];
  let totalTrees = 0;
  const side = WORLD_SIZE / CELL_SIZE;
  for (let iz = 0; iz < side; iz++) {
    for (let ix = 0; ix < side; ix++) {
      const cell = makeTreeCell(seed, ix, iz, density);
      totalTrees += cell.trees.length / 4;
      source.push(cell);
    }
  }

  // Treat returned instance buffers as read-only. Cells wholly inside a tier reuse their source buffers.
  function plan(eye, target, aspect, { trees = 'fitted', grass = 'tiered' } = {}) {
    if (!Number.isFinite(aspect) || aspect <= 0) throw new RangeError('aspect must be positive and finite');
    if (!['fitted', 'card'].includes(trees)) throw new RangeError('trees must use fitted or card geometry');
    if (!['tiered', 'dense'].includes(grass)) throw new RangeError('grass must use tiered or dense coverage');
    const planes = frustumPlanes(eye, target, aspect);
    const cells = [];
    const counts = { visibleCells: 0, treeMeshes: 0, treeCards: 0, treeCardTriangles: 0,
      grassBlades: 0, grassNear: 0, grassMid: 0, grassFar: 0 };
    for (const cell of source) {
      if (!inFrustum(cell, eye, planes)) continue;
      const [nearest, furthest] = cellDistances(cell, eye[0], eye[2]);
      const [nearTrees, farTrees] = splitTrees(cell.trees, eye[0], eye[2], nearest, furthest);
      const grassStride = grassStrideAt(nearest, grass);
      const blades = grassStride > 0 ? (CELL_SIZE / grassStride) ** 2 : 0;
      counts.treeMeshes += nearTrees.length / 4;
      counts.treeCards += farTrees.length / 4;
      counts.grassBlades += blades;
      if (grassStride === 1) counts.grassNear += blades;
      if (grassStride === 2) counts.grassMid += blades;
      if (grassStride === 4) counts.grassFar += blades;
      cells.push({ x: cell.x, z: cell.z, nearTrees, farTrees, grassStride });
    }
    counts.visibleCells = cells.length;
    counts.treeCardTriangles = counts.treeCards * (trees === 'fitted' ? 16 : 2);
    return { cells, counts };
  }

  return { bounds: BOUNDS, counts: { cells: source.length, trees: totalTrees }, plan };
}

const ROUTE = [
  { name: 'Meadow', progress: 0, x: -710, z: 1250, height: 4, lookX: -460, lookZ: 350, lookHeight: 18 },
  { name: 'Forest edge', progress: 0.29, x: -180, z: 720, height: 17, lookX: 130, lookZ: -540, lookHeight: 26 },
  { name: 'Valley reveal', progress: 0.64, x: 530, z: 310, height: 115, lookX: 130, lookZ: -1480, lookHeight: 22 },
  { name: 'Ridge overlook', progress: 1, x: 1290, z: -560, height: 130, lookX: -150, lookZ: -2150, lookHeight: 20 },
];

export const ROUTE_STOPS = Object.freeze(ROUTE.map(({ name, progress }) => Object.freeze({ name, progress })));

function routeValue(key, end, t) {
  const start = ROUTE[end - 1];
  const stop = ROUTE[end];
  const before = ROUTE[Math.max(0, end - 2)];
  const after = ROUTE[Math.min(ROUTE.length - 1, end + 1)];
  const duration = stop.progress - start.progress;
  const fromTangent = duration * (stop[key] - before[key]) / (stop.progress - before.progress);
  const toTangent = duration * (after[key] - start[key]) / (after.progress - start.progress);
  return mix(start[key], stop[key], fade(t)) + t * (1 - t) * ((1 - t) * fromTangent - t * toTangent);
}

export function routePose(progress) {
  if (!Number.isFinite(progress)) throw new RangeError('route progress must be finite');
  const time = clamp01(progress);
  const end = ROUTE.findIndex((stop, index) => index > 0 && stop.progress >= time);
  const start = ROUTE[end - 1];
  const stop = ROUTE[end];
  const blend = (time - start.progress) / (stop.progress - start.progress);
  const x = routeValue('x', end, blend);
  const z = routeValue('z', end, blend);
  const lookX = routeValue('lookX', end, blend);
  const lookZ = routeValue('lookZ', end, blend);
  return {
    eye: [x, heightAt(x, z) + routeValue('height', end, blend), z],
    target: [lookX, heightAt(lookX, lookZ) + routeValue('lookHeight', end, blend), lookZ],
  };
}
