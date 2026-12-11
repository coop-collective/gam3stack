import * as THREE from 'three';
import { readHorizonPage } from './format.mjs';
import { updateHorizonMask } from './horizon-visibility.mjs';
import { horizonWaterVertices } from './water.mjs';

const keyOf = (x, z) => `${x},${z}`;

function renderPage(world, page, children, material, waterMaterial, buildCrowns) {
  const { vertices, indices, pageCells } = world.horizon;
  const positions = new Float32Array(children.length * vertices.length * 3);
  const allIndices = new Uint32Array(children.length * indices.length);
  const allCrowns = new Float32Array(children.reduce((sum, child) => sum + child.crowns.length, 0));
  const waterParts = [];
  let waterCount = 0;
  let crownOffset = 0;
  for (const [i, child] of children.entries()) {
    const x = (child.x - page.x * pageCells) * world.cellSizeM;
    const z = (child.z - page.z * pageCells) * world.cellSizeM;
    const base = i * vertices.length;
    for (const [j, [dx, dz]] of vertices.entries()) {
      positions.set([x + dx, child.heights[j], z + dz], (base + j) * 3);
    }
    for (const [j, index] of indices.entries()) allIndices[i * indices.length + j] = base + index;
    const water = waterMaterial && horizonWaterVertices(child.heights, world, x, z);
    child.waterStart = waterCount;
    child.waterCount = water ? water.depths.length : 0;
    if (water) waterParts.push(water);
    waterCount += child.waterCount;
    child.crownStart = crownOffset / 5;
    child.crownCount = child.crowns.length / 5;
    for (let j = 0; j < child.crowns.length; j += 5) {
      allCrowns.set(child.crowns.subarray(j, j + 5), crownOffset + j);
      allCrowns[crownOffset + j] += x;
      allCrowns[crownOffset + j + 2] += z;
    }
    crownOffset += child.crowns.length;
  }
  const terrain = new THREE.BufferGeometry();
  terrain.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const streamIndices = new Uint32Array(allIndices);
  terrain.setIndex(new THREE.BufferAttribute(streamIndices, 1).setUsage(THREE.DynamicDrawUsage));
  terrain.computeVertexNormals();
  terrain.computeBoundingSphere();

  const crowns = buildCrowns(allCrowns);
  const crownBuffers = crowns.children.map(batch => {
    batch.castShadow = batch.receiveShadow = false;
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return { batch, all: batch.instanceMatrix.array.slice() };
  });
  const root = new THREE.Group();
  root.name = `Ravine horizon ${page.x},${page.z}`;
  root.position.set(page.x * pageCells * world.cellSizeM, 0, page.z * pageCells * world.cellSizeM);
  root.add(new THREE.Mesh(terrain, material), crowns);
  const water = waterCount ? new THREE.BufferGeometry() : undefined;
  if (water) {
    const waterPositions = new Float32Array(waterCount * 3);
    const depths = new Float32Array(waterCount);
    let at = 0;
    for (const part of waterParts) {
      waterPositions.set(part.positions, at * 3);
      depths.set(part.depths, at);
      at += part.depths.length;
    }
    water.setAttribute('position', new THREE.BufferAttribute(waterPositions, 3));
    water.setAttribute('depth', new THREE.BufferAttribute(depths, 1));
    const indices = Uint32Array.from({ length: waterCount }, (_, index) => index);
    water.setIndex(new THREE.BufferAttribute(indices, 1).setUsage(THREE.DynamicDrawUsage));
    const mesh = new THREE.Mesh(water, waterMaterial);
    mesh.name = 'Ravine horizon water';
    root.add(mesh);
  }

  let bounds, worldBounds;
  const worldPageBounds = new THREE.Box3();
  const lastTransform = new THREE.Matrix4();
  let lastMask = -1;
  function getWorldBounds() {
    if (!bounds) {
      const point = new THREE.Vector3();
      const crownBox = new THREE.Box3();
      const matrix = new THREE.Matrix4();
      for (const { batch } of crownBuffers) if (!batch.geometry.boundingBox) batch.geometry.computeBoundingBox();
      bounds = children.map((child, i) => {
        const box = new THREE.Box3();
        const start = i * vertices.length * 3;
        for (let j = start; j < start + vertices.length * 3; j += 3) {
          box.expandByPoint(point.fromArray(positions, j));
        }
        if (child.waterCount) box.max.y = Math.max(box.max.y, world.waterM);
        for (const { batch, all } of crownBuffers) {
          for (let j = 0; j < child.crownCount; j++) {
            matrix.fromArray(all, 16 * (child.crownStart + j));
            box.union(crownBox.copy(batch.geometry.boundingBox).applyMatrix4(matrix));
          }
        }
        return box;
      });
    }
    root.updateWorldMatrix(false, false);
    if (!worldBounds || !lastTransform.equals(root.matrixWorld)) {
      lastTransform.copy(root.matrixWorld);
      worldBounds = bounds.map(box => box.clone().applyMatrix4(lastTransform));
      worldPageBounds.makeEmpty();
      for (const box of worldBounds) worldPageBounds.union(box);
    }
    return worldBounds;
  }

  return {
    root,
    visibleCells: 0,
    visibleCrowns: 0,
    drawnCells: 0,
    drawnCrowns: 0,
    show(covered, frustum) {
      const childBounds = frustum && getWorldBounds();
      const mask = updateHorizonMask(children, covered, childBounds, frustum, this, worldPageBounds);
      if (mask === lastMask) return;
      lastMask = mask;
      let drawIndices = 0;
      let drawCrowns = 0;
      let drawWater = 0;
      for (const [i, child] of children.entries()) {
        if (!(mask & (1 << i))) continue;
        const start = i * indices.length;
        streamIndices.set(allIndices.subarray(start, start + indices.length), drawIndices);
        drawIndices += indices.length;
        for (let j = 0; j < child.waterCount; j++) water.index.array[drawWater++] = child.waterStart + j;
        const from = child.crownStart * 16;
        const to = from + child.crownCount * 16;
        for (const { batch, all } of crownBuffers) batch.instanceMatrix.array.set(all.subarray(from, to), drawCrowns * 16);
        drawCrowns += child.crownCount;
      }
      this.drawnCrowns = drawCrowns;
      terrain.setDrawRange(0, drawIndices);
      terrain.index.clearUpdateRanges();
      if (drawIndices) terrain.index.addUpdateRange(0, drawIndices);
      terrain.index.needsUpdate = drawIndices > 0;
      if (water) {
        water.setDrawRange(0, drawWater);
        water.index.clearUpdateRanges();
        if (drawWater) water.index.addUpdateRange(0, drawWater);
        water.index.needsUpdate = drawWater > 0;
      }
      for (const { batch } of crownBuffers) {
        batch.count = drawCrowns;
        batch.instanceMatrix.clearUpdateRanges();
        if (drawCrowns) batch.instanceMatrix.addUpdateRange(0, drawCrowns * 16);
        batch.instanceMatrix.needsUpdate = drawCrowns > 0;
      }
    },
    dispose() {
      root.removeFromParent();
      terrain.dispose();
      water?.dispose();
      for (const { batch } of crownBuffers) batch.dispose();
    },
  };
}

export function createHorizon(root, world, { radius, material, waterMaterial, read, buildCrowns }) {
  const { pageCells } = world.horizon;
  const pages = new Map(world.horizon.pages.map(page => [keyOf(page.x, page.z), { ...page, expected: new Set() }]));
  for (const { x, z } of world.cells) {
    const page = pages.get(keyOf(Math.floor(x / pageCells), Math.floor(z / pageCells)));
    if (!page) throw new Error(`Missing horizon page for ${x},${z}`);
    page.expected.add(keyOf(x, z));
  }
  if ([...pages.values()].some(page => !page.expected.size)) throw new Error('Unexpected ravine horizon page');

  const active = new Set();
  const covered = new Set();
  const dirty = new Set();
  const prepared = [];
  let pending = 0;
  let ownershipVersion = 0;
  let needed = [];
  let focus;
  let hadFrustum = false;
  const lastPlanes = new Float64Array(24);
  const lastWorldMatrix = new THREE.Matrix4();
  function evict(page) {
    page.job?.abort();
    page.job = undefined;
    if (page.render && !page.coveredChildren) ownershipVersion++;
    page.render?.dispose();
    page.render = page.error = undefined;
    active.delete(page);
    dirty.delete(page);
  }

  async function load(page) {
    const job = new AbortController();
    page.job = job;
    active.add(page);
    pending++;
    try {
      const bytes = await read(page.data, job.signal);
      if (page.job === job) prepared.push({ page, job, children: readHorizonPage(bytes, world, page) });
    } catch (error) {
      if (page.job === job) {
        page.error = error.message;
        page.job = undefined;
      }
    } finally {
      pending--;
    }
  }

  return {
    get ownershipVersion() { return ownershipVersion; },
    pageHasTerrain(x, z) {
      const page = pages.get(keyOf(x, z));
      return Boolean(page?.render || page?.coveredChildren);
    },
    owns(x, z) {
      const key = keyOf(x, z);
      const page = pages.get(keyOf(Math.floor(x / pageCells), Math.floor(z / pageCells)));
      return Boolean(page?.render && page.expected.has(key) && !covered.has(key));
    },
    cover(x, z, value) {
      const key = keyOf(x, z);
      if (value === covered.has(key)) return;
      if (value) covered.add(key);
      else covered.delete(key);
      const page = pages.get(keyOf(Math.floor(x / pageCells), Math.floor(z / pageCells)));
      if (page) {
        const previous = page.coveredChildren ?? 0;
        page.coveredChildren = previous + (value ? 1 : -1);
        if (!page.render && Boolean(previous) !== Boolean(page.coveredChildren)) ownershipVersion++;
      }
      if (page?.render) dirty.add(page);
    },
    update(x, z, frustum) {
      const px = Math.floor(x / pageCells);
      const pz = Math.floor(z / pageCells);
      const key = keyOf(px, pz);
      if (focus !== key) {
        focus = key;
        const distance = page => Math.max(Math.abs(page.x - px), Math.abs(page.z - pz));
        for (const page of active) if (distance(page) > radius + 1) evict(page);
        needed = [];
        for (let iz = -radius; iz <= radius; iz++) {
          for (let ix = -radius; ix <= radius; ix++) {
            const page = pages.get(keyOf(px + ix, pz + iz));
            if (page) needed.push(page);
          }
        }
        needed.sort((a, b) => distance(a) - distance(b));
      }

      // Publish at most one page per update, independently of detailed tile uploads.
      while (prepared.length) {
        const { page, job, children } = prepared.shift();
        if (page.job !== job) continue;
        page.render = renderPage(world, page, children, material, waterMaterial, buildCrowns);
        if (!page.coveredChildren) ownershipVersion++;
        root.add(page.render.root);
        dirty.add(page);
        page.job = undefined;
        break;
      }
      for (const page of needed) {
        if (pending + prepared.length >= 2) break;
        if (!page.job && !page.render && !page.error) void load(page);
      }
      let viewChanged = Boolean(frustum) !== hadFrustum;
      if (frustum) {
        root.updateWorldMatrix(true, false);
        if (!root.matrixWorld.equals(lastWorldMatrix)) {
          lastWorldMatrix.copy(root.matrixWorld);
          viewChanged = true;
        }
        // Recheck clean pages only when the view or world transform changes.
        for (const [i, plane] of frustum.planes.entries()) {
          for (let j = 0; j < 4; j++) {
            const k = i * 4 + j;
            const value = j === 3 ? plane.constant : plane.normal.getComponent(j);
            if (value !== lastPlanes[k]) {
              lastPlanes[k] = value;
              viewChanged = true;
            }
          }
        }
      }
      const changes = viewChanged ? active : dirty;
      for (const page of changes) page.render?.show(covered, frustum);
      hadFrustum = Boolean(frustum);
      dirty.clear();
      let horizonPages = 0;
      let horizonCells = 0;
      let horizonCrowns = 0;
      let horizonDrawCells = 0;
      let horizonDrawCrowns = 0;
      const problems = [];
      for (const page of active) {
        if (page.error) problems.push(`Horizon ${page.x},${page.z}: ${page.error}`);
        if (!page.render) continue;
        horizonPages++;
        horizonCells += page.render.visibleCells;
        horizonCrowns += page.render.visibleCrowns;
        horizonDrawCells += page.render.drawnCells;
        horizonDrawCrowns += page.render.drawnCrowns;
      }
      return { horizonPages, horizonCells, horizonCrowns, horizonDrawCells, horizonDrawCrowns,
        pending, prepared: prepared.length, problems };
    },
    dispose() {
      for (const page of active) evict(page);
      prepared.length = 0;
      covered.clear();
      dirty.clear();
    },
  };
}
