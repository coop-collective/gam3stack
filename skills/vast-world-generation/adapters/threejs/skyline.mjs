import * as THREE from 'three';

export function createSkyline(root, world, pages, material, horizon) {
  const pageSize = world.horizon.pageCells * world.cellSizeM;
  const vertexValues = pages.reduce((sum, page) => sum + page.positions.length, 0);
  const indexCount = pages.reduce((sum, page) => sum + page.indices.length, 0);
  const positions = new Float32Array(vertexValues);
  const uvs = new Float32Array(vertexValues / 3 * 2);
  const allIndices = new Uint32Array(indexCount);
  let vertexOffset = 0, indexOffset = 0;
  const ranges = pages.map(({ x, z, positions: local, indices }) => {
    for (let i = 0; i < local.length; i += 3) {
      const at = vertexOffset + i;
      positions[at] = local[i] + x * pageSize;
      positions[at + 1] = local[i + 1];
      positions[at + 2] = local[i + 2] + z * pageSize;
      uvs[at / 3 * 2] = positions[at] / 16;
      uvs[at / 3 * 2 + 1] = positions[at + 2] / 16;
    }
    const source = allIndices.subarray(indexOffset, indexOffset + indices.length);
    for (let i = 0; i < indices.length; i++) source[i] = indices[i] + vertexOffset / 3;
    vertexOffset += local.length;
    indexOffset += indices.length;
    return { x, z, source, show: false };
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
  let previousX, previousZ, previousInside, previousVersion, selected = 0;
  return {
    update(x, z, inside) {
      const px = Math.floor(x / world.horizon.pageCells), pz = Math.floor(z / world.horizon.pageCells);
      const version = horizon.ownershipVersion;
      if (px === previousX && pz === previousZ && inside === previousInside && version === previousVersion) return selected;
      previousX = px;
      previousZ = pz;
      previousInside = inside;
      previousVersion = version;
      let changed = false;
      for (const page of ranges) {
        const show = inside && Math.max(Math.abs(px - page.x), Math.abs(pz - page.z)) >= 2 &&
          !horizon.pageHasTerrain(page.x, page.z);
        if (page.show !== show) changed = true;
        page.show = show;
      }
      if (!changed) return selected;
      selected = 0;
      let count = 0;
      for (const { show, source } of ranges) {
        if (!show) continue;
        index.array.set(source, count);
        count += source.length;
        selected++;
      }
      geometry.setDrawRange(0, count);
      if (count) index.needsUpdate = true;
      mesh.visible = count > 0;
      return selected;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
    },
  };
}
