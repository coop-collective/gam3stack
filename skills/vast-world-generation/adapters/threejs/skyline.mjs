import * as THREE from 'three';

export function createSkyline(root, world, pages, material, horizon, canopyParts, cullTerrain) {
  const pageSize = world.horizon.pageCells * world.cellSizeM;
  const vertexValues = pages.reduce((sum, page) => sum + page.positions.length, 0);
  const indexCount = pages.reduce((sum, page) => sum + page.indices.length, 0);
  const positions = new Float32Array(vertexValues);
  const uvs = new Float32Array(vertexValues / 3 * 2);
  const allIndices = new Uint32Array(indexCount);
  let vertexOffset = 0, indexOffset = 0;
  const point = new THREE.Vector3();
  const ranges = pages.map(({ x, z, positions: local, indices, stands }) => {
    const bounds = new THREE.Box3();
    for (let i = 0; i < local.length; i += 3) {
      const at = vertexOffset + i;
      positions[at] = local[i] + x * pageSize;
      positions[at + 1] = local[i + 1];
      positions[at + 2] = local[i + 2] + z * pageSize;
      uvs[at / 3 * 2] = positions[at] / 16;
      uvs[at / 3 * 2 + 1] = positions[at + 2] / 16;
      bounds.expandByPoint(point.fromArray(positions, at));
    }
    const source = allIndices.subarray(indexOffset, indexOffset + indices.length);
    for (let i = 0; i < indices.length; i++) source[i] = indices[i] + vertexOffset / 3;
    vertexOffset += local.length;
    indexOffset += indices.length;
    return { x, z, source, bounds, show: false, stands };
  });
  const geometry = new THREE.BufferGeometry();
  const index = new THREE.BufferAttribute(allIndices.slice(), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.setDrawRange(0, 0);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Ravine skyline terrain';
  mesh.visible = false;
  root.add(mesh);
  const hasCanopy = ranges.some(page => page.stands !== undefined);
  const crownBatches = hasCanopy && createStandBatches(root, ranges, canopyParts, pageSize);
  let selectedStands = 0, drawnStands = 0;
  let previousX, previousZ, previousInside, previousVersion;
  let selected = [], drawn = [];
  let hadFrustum = false;
  const lastFrustum = new THREE.Frustum();
  const lastMatrix = new THREE.Matrix4();
  const identity = new THREE.Matrix4();
  const worldBox = new THREE.Box3();

  function selectOwners(px, pz, inside, version) {
    if (px === previousX && pz === previousZ && inside === previousInside && version === previousVersion) return false;
    previousX = px;
    previousZ = pz;
    previousInside = inside;
    previousVersion = version;
    let changed = false;
    const next = [];
    let stands = 0;
    for (const page of ranges) {
      const show = inside && Math.max(Math.abs(px - page.x), Math.abs(pz - page.z)) >= 2 &&
        !horizon.pageHasTerrain(page.x, page.z);
      if (page.show !== show) changed = true;
      page.show = show;
      if (!show) continue;
      next.push(page);
      stands += (page.stands?.length ?? 0) / 6;
    }
    if (changed) {
      selected = next;
      selectedStands = stands;
    }
    return changed;
  }

  function updateView(frustum) {
    let changed = Boolean(frustum) !== hadFrustum;
    hadFrustum = Boolean(frustum);
    if (frustum) {
      root.updateWorldMatrix(true, false);
      if (!root.matrixWorld.equals(lastMatrix)) {
        lastMatrix.copy(root.matrixWorld);
        changed = true;
      }
      if (frustum.planes.some((plane, i) => !plane.equals(lastFrustum.planes[i]))) {
        lastFrustum.copy(frustum);
        changed = true;
      }
    }
    return changed;
  }

  function publishTerrain(next) {
    if (next.length === drawn.length && next.every((page, i) => page === drawn[i])) return;
    drawn = next;
    let count = 0;
    for (const { source } of drawn) {
      index.array.set(source, count);
      count += source.length;
    }
    geometry.setDrawRange(0, count);
    if (count) {
      index.clearUpdateRanges();
      index.addUpdateRange(0, count);
      index.needsUpdate = true;
    }
    mesh.visible = count > 0;
  }

  return {
    get drawPages() { return drawn.length; },
    get stands() { return hasCanopy ? selectedStands : undefined; },
    get drawStands() { return hasCanopy ? drawnStands : undefined; },
    update(x, z, inside, frustum) {
      const px = Math.floor(x / world.horizon.pageCells), pz = Math.floor(z / world.horizon.pageCells);
      const ownersChanged = selectOwners(px, pz, inside, horizon.ownershipVersion);
      const viewChanged = updateView(frustum);
      if (ownersChanged || viewChanged) {
        const transformed = !lastMatrix.equals(identity);
        const visible = box => !frustum ||
          frustum.intersectsBox(transformed ? worldBox.copy(box).applyMatrix4(lastMatrix) : box);
        publishTerrain(frustum && cullTerrain ? selected.filter(page => visible(page.bounds)) : selected);
        if (crownBatches) drawnStands = crownBatches.update(visible);
      }
      return selected.length;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      if (crownBatches) crownBatches.dispose();
    },
  };
}

function createStandBatches(root, pages, parts, pageSize) {
  const owned = pages.filter(page => page.stands.length);
  const capacity = owned.reduce((sum, page) => sum + page.stands.length / 6, 0);
  if (!capacity) return null;
  const batches = parts.map(({ geometry, material }) => {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = 'Ravine skyline stands';
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false; // The packed prefix has already been culled by page.
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);
    return mesh;
  });
  const transform = new THREE.Object3D();
  const placed = new THREE.Matrix4();
  const bounds = new THREE.Box3();
  const ranges = owned.map(page => {
    const count = page.stands.length / 6;
    const matrices = parts.map(() => new Float32Array(count * 16));
    const box = new THREE.Box3();
    for (let i = 0; i < count; i++) {
      const [x, y, z, yaw, width, height] = page.stands.subarray(i * 6, i * 6 + 6);
      transform.position.set(page.x * pageSize + x, y, page.z * pageSize + z);
      transform.rotation.y = yaw;
      transform.scale.set(width, height, width);
      transform.updateMatrix();
      for (const [partIndex, { geometry, basis }] of parts.entries()) {
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        placed.copy(transform.matrix);
        if (basis) placed.multiply(basis);
        matrices[partIndex].set(placed.elements, i * 16);
        box.union(bounds.copy(geometry.boundingBox).applyMatrix4(placed));
      }
    }
    return { page, count, matrices, box };
  });
  let drawn = [], size = 0;
  return {
    update(visible) {
      const next = ranges.filter(({ page, box }) => page.show && visible(box));
      if (next.length === drawn.length && next.every((range, i) => range === drawn[i])) return size;
      drawn = next;
      size = 0;
      for (const { count, matrices } of next) {
        for (const [i, batch] of batches.entries()) batch.instanceMatrix.array.set(matrices[i], size * 16);
        size += count;
      }
      for (const batch of batches) {
        batch.count = size;
        batch.visible = size > 0;
        if (size) {
          batch.instanceMatrix.clearUpdateRanges();
          batch.instanceMatrix.addUpdateRange(0, size * 16);
          batch.instanceMatrix.needsUpdate = true;
        }
      }
      return size;
    },
    dispose() {
      for (const batch of batches) {
        batch.removeFromParent();
        batch.dispose();
      }
    },
  };
}
