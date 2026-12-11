import * as THREE from 'three';
import { paletteHeights, readFinePlacements, readGroundCover, readHeight, readManifest, readMediumPlacements, readSkyline, splitBankShrubs } from './format.mjs';
import { indexedWaterVertices, waterVertices } from './water.mjs';
import { adaptiveTerrain, supportsAdaptiveTerrain } from './adaptive-terrain.mjs';
import { createHorizon } from './horizon.mjs';
import { createCloseFoliage } from './close-foliage.mjs';
import { createSkyline } from './skyline.mjs';

function terrainMesh({ positions, uvs, normals, faces }, material) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(faces, 1));
  if (normals) geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  else geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function fullTerrain(heights, world) {
  const size = world.heightGridSize;
  const step = world.cellSizeM / (size - 1);
  const positions = new Float32Array(size * size * 3);
  const uvs = new Float32Array(size * size * 2);
  const faces = new Uint32Array((size - 1) ** 2 * 6);
  let edge = 0;
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const i = z * size + x;
      positions.set([x * step, heights[i], z * step], i * 3);
      uvs.set([x * step / 16, z * step / 16], i * 2);
      if (z + 1 < size && x + 1 < size) {
        faces.set([i, i + size, i + 1, i + size, i + size + 1, i + 1], edge);
        edge += 6;
      }
    }
  }
  return { positions, uvs, faces };
}

function waterMesh(water, material) {
  if (!water) return undefined;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(water.positions, 3));
  geometry.setAttribute('depth', new THREE.BufferAttribute(water.depths, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Ravine water';
  return mesh;
}

const bankBatch = paletteHeights.length;
const highBankBatch = bankBatch + 1;
const ivyBatch = highBankBatch + 1;

function* shrubLayers(groups, { sizeM, columns }) {
  for (const [slot, placements] of groups.entries()) {
    if (slot !== 2) {
      yield [slot, placements];
      continue;
    }
    const patches = new Map();
    for (let i = 0; i < placements.length; i += 5) {
      const column = Math.min(columns - 1, Math.floor(placements[i] / sizeM));
      const row = Math.min(columns - 1, Math.floor(placements[i + 2] / sizeM));
      const key = row * columns + column;
      if (!patches.has(key)) patches.set(key, []);
      patches.get(key).push(placements[i], placements[i + 1], placements[i + 2], placements[i + 3], placements[i + 4]);
    }
    for (const patch of patches.values()) yield [slot, patch];
  }
}

function batches(groups, palette, changingSlots, groundPitch, shrubGrid) {
  const result = new THREE.Group();
  const transform = new THREE.Matrix4();
  const leafTransform = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const pitch = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const crossSlope = new THREE.Vector3(1, 0, 0);
  // Small shrub groups cost little to submit and gain extra draws when split.
  const layers = shrubGrid && groups[2]?.length >= 64 * 5 ? shrubLayers(groups, shrubGrid) : groups.entries();
  for (const [paletteId, placements] of layers) {
    if (!placements?.length) continue;
    for (const { geometry, material, basis, shadow } of palette[paletteId]) {
      const instances = new THREE.InstancedMesh(geometry, material, placements.length / 5);
      instances.castShadow = shadow === true;
      instances.receiveShadow = true;
      const bankShrub = paletteId === bankBatch || paletteId === highBankBatch;
      instances.userData.paletteIndex = bankShrub ? 2 : paletteId === ivyBatch ? 5 : paletteId;
      if (bankShrub) instances.userData.bankShrub = true;
      if (paletteId === highBankBatch) instances.userData.bankShrubHigh = true;
      if (paletteId === ivyBatch) instances.userData.wallIvy = true;
      if (changingSlots?.[paletteId]) instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < placements.length; i += 5) {
        rotation.setFromAxisAngle(up, placements[i + 3]);
        const tilt = paletteId === 3 ? groundPitch?.[i / 5] : 0;
        if (tilt) rotation.multiply(pitch.setFromAxisAngle(crossSlope, -tilt / 128));
        transform.compose(position.fromArray(placements, i), rotation, scale.setScalar(placements[i + 4]));
        instances.setMatrixAt(i / 5, basis ? leafTransform.multiplyMatrices(transform, basis) : transform);
      }
      instances.instanceMatrix.needsUpdate = true;
      instances.computeBoundingSphere();
      result.add(instances);
    }
  }
  return result;
}

function dropBatches(batch) {
  if (!batch) return;
  batch.removeFromParent();
  batch.traverse(mesh => { if (mesh.isInstancedMesh) mesh.dispose(); });
}

// A whole-cell bounding sphere can cross the view while every planted tuft lies below it.
function fineGroundBounds(mesh, cellSizeM) {
  const boxes = [];
  const transform = new THREE.Matrix4();
  const center = new THREE.Vector3();
  const corner = new THREE.Vector3();
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const source = mesh.geometry.boundingBox;
  if (!source || source.isEmpty()) return boxes;
  const origin = source.getCenter(new THREE.Vector3());
  const half = source.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  if (!Number.isFinite(half.lengthSq())) return boxes;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, transform);
    center.copy(origin).applyMatrix4(transform);
    const column = THREE.MathUtils.clamp(Math.floor(center.x * 4 / cellSizeM), 0, 3);
    const row = THREE.MathUtils.clamp(Math.floor(center.z * 4 / cellSizeM), 0, 3);
    const slot = row * 4 + column;
    const box = boxes[slot] ??= new THREE.Box3();
    // Absolute row sums give the transformed half extents, including nonuniform scale and shear.
    const e = transform.elements;
    const x = Math.abs(e[0]) * half.x + Math.abs(e[4]) * half.y + Math.abs(e[8]) * half.z;
    const y = Math.abs(e[1]) * half.x + Math.abs(e[5]) * half.y + Math.abs(e[9]) * half.z;
    const z = Math.abs(e[2]) * half.x + Math.abs(e[6]) * half.y + Math.abs(e[10]) * half.z;
    box.expandByPoint(corner.set(center.x - x, center.y - y, center.z - z));
    box.expandByPoint(corner.set(center.x + x, center.y + y, center.z + z));
  }
  return boxes.filter(Boolean);
}

const get = async (url, signal) => {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Could not load ${url.pathname} (${res.status})`);
  return res;
};

export async function openRavine(scene, manifestUrl, {
  palette, terrainMaterial, waterMaterial, nearRadius = 1, farRadius = 4, maxLoads = 3, commitsPerFrame = 1,
  horizonRadius = 6, horizonMaterial = terrainMaterial, horizonCrownParts, skylineCrownParts, cullSkylineTerrain = true,
  mediumGroundParts, slopeGroundParts, bankShrubParts, mediumBankShrubParts, ivyParts,
  closePalette, closeFoliageLimit = 24, closeEnterM = 18, closeExitM = 23, fineShrubBatchM = 0,
  manifestSha256,
} = {}) {
  if (!Array.isArray(palette) || palette.length !== paletteHeights.length || palette.some(parts => !Array.isArray(parts) || !parts.length)) {
    throw new Error('Pass seven ordered palette entries, each containing one or more mesh parts');
  }
  if ([mediumGroundParts, slopeGroundParts, bankShrubParts, mediumBankShrubParts, ivyParts, skylineCrownParts]
    .some(parts => parts != null && (!Array.isArray(parts) || !parts.length))) {
    throw new Error('Pass mesh parts for optional palette overrides');
  }
  if (!terrainMaterial || ![nearRadius, farRadius, maxLoads, commitsPerFrame].every(Number.isSafeInteger) ||
      nearRadius < 0 || farRadius < nearRadius || maxLoads < 1 || commitsPerFrame < 1) throw new Error('Invalid ravine stream settings');
  if (!Number.isSafeInteger(horizonRadius) || horizonRadius < 0 || horizonRadius > 16) throw new Error('Invalid horizon range');
  if (![0, 32, 64].includes(fineShrubBatchM)) throw new Error('Fine shrub batch size must be 0, 32 or 64 metres');
  if (closePalette && (!Array.isArray(closePalette) || closePalette.length !== paletteHeights.length ||
      closePalette.some((parts, slot) => parts != null && (slot > 1 || !Array.isArray(parts) || !parts.length)))) {
    throw new Error('Pass seven close palette slots with optional canopy and subcanopy parts');
  }
  if (closePalette && (!Number.isSafeInteger(closeFoliageLimit) || closeFoliageLimit < 0 ||
      !Number.isFinite(closeEnterM) || !Number.isFinite(closeExitM) || closeEnterM <= 0 || closeExitM < closeEnterM)) {
    throw new Error('Invalid close foliage settings');
  }
  const file = new URL(manifestUrl, location.href);
  const response = await get(file);
  let document;
  if (manifestSha256) {
    const bytes = await response.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    if (hex !== manifestSha256) throw new Error('The ravine route belongs to a different manifest');
    document = JSON.parse(new TextDecoder().decode(bytes));
  } else {
    document = await response.json();
  }
  const world = readManifest(document);
  const adaptive = supportsAdaptiveTerrain(world);
  if (horizonCrownParts && (!world.horizon || !Array.isArray(horizonCrownParts) || !horizonCrownParts.length)) {
    throw new Error('Horizon crown parts require a ravine pack with horizon pages');
  }
  const [groundCover, mossCover, skylinePages] = await Promise.all([
    ...[world.groundCover, world.mossCover].map(async cover => {
      if (!cover) return null;
      const bytes = await (await get(new URL(cover.file, file))).arrayBuffer();
      return { data: readGroundCover(bytes, cover), size: cover.size };
    }),
    world.skyline && get(new URL(world.skyline.data, file)).then(res => res.arrayBuffer()).then(bytes => readSkyline(bytes, world)),
  ]);
  const [groundCoverTexture, mossCoverTexture] = [groundCover, mossCover].map(cover => {
    if (!cover) return undefined;
    const texture = new THREE.DataTexture(cover.data, cover.size, cover.size, THREE.RedFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
  });
  const crownPalette = horizonCrownParts ? palette.map((parts, slot) => slot === 6 ? horizonCrownParts : parts) : palette;
  const groundParts = world.mediumGround === 'slope-v2' ? slopeGroundParts ?? mediumGroundParts : mediumGroundParts;
  const shrubSplit = world.shrubVariants === 'bank-v1' ? world.bankShrubSplitM : undefined;
  const finePalette = [...palette];
  // Blended or depth-disabled custom art can depend on the original instance order.
  const depthOpaque = material => material == null || (!material.transparent && material.depthTest && material.depthWrite &&
    (material.blending === THREE.NormalBlending || material.blending === THREE.NoBlending));
  const opaqueShrubs = finePalette[2].every(({ material }) =>
    Array.isArray(material) ? material.every(depthOpaque) : depthOpaque(material));
  const shrubGrid = fineShrubBatchM > 0 && world.cellSizeM > fineShrubBatchM && opaqueShrubs
    ? { sizeM: fineShrubBatchM, columns: Math.ceil(world.cellSizeM / fineShrubBatchM) } : null;
  if (world.shrubVariants === 'bank-v1') finePalette[bankBatch] = bankShrubParts ?? palette[2];
  if (Number.isFinite(shrubSplit)) finePalette[highBankBatch] = finePalette[bankBatch];
  if (world.vineVariants === 'ivy-v1') finePalette[ivyBatch] = ivyParts ?? palette[5];
  const mediumPalette = finePalette.map((parts, slot) => {
    if (slot === 3) return groundParts ?? parts;
    if (slot === bankBatch || slot === highBankBatch) return mediumBankShrubParts ?? parts;
    return parts;
  });
  const tiles = new Map(world.cells.map(cell => [`${cell.x},${cell.z}`, { cell, distance: Infinity }]));
  const active = new Set();
  const sceneRoot = new THREE.Group();
  sceneRoot.name = 'gam3 ravine';
  const close = closeFoliageLimit && closePalette?.some(Boolean) ? createCloseFoliage(closePalette, {
    cellSizeM: world.cellSizeM, enterM: closeEnterM, exitM: closeExitM, limit: closeFoliageLimit,
  }, { buildBatches: batches, dropBatches }) : null;
  const horizon = world.horizon && createHorizon(sceneRoot, world, {
    radius: horizonRadius,
    material: horizonMaterial ?? terrainMaterial,
    waterMaterial,
    read: async (name, signal) => (await get(new URL(name, file), signal)).arrayBuffer(),
    buildCrowns(poses) {
      const groups = palette.map(() => []);
      groups[6] = poses;
      return batches(groups, crownPalette);
    },
  });
  const skyline = skylinePages && createSkyline(
    sceneRoot, world, skylinePages, horizonMaterial ?? terrainMaterial, horizon, skylineCrownParts ?? palette[6], cullSkylineTerrain,
  );
  scene.add(sceneRoot);
  const prepared = [];
  const worldBounds = new THREE.Box3();
  let pending = 0;

  function cancel(tile) {
    if (!tile.job) return;
    tile.job.abort.abort();
    tile.job = undefined;
  }

  function dropFine(tile) {
    if (!tile.fine) return;
    tile.proxy.visible = true;
    if (tile.fineSurface) {
      for (const mesh of tile.fineSurface) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
      }
      tile.fineSurface = undefined;
      tile.terrain.visible = true;
      if (tile.water) tile.water.visible = true;
    }
    close?.detach(tile);
    dropBatches(tile.fine);
    tile.fine = undefined;
    tile.fineGround = undefined;
  }

  function updateFineGround(tile, frustum) {
    if (!tile.fineGround) {
      if (!frustum) return;
      tile.fineGround = tile.fine.children.filter(mesh => mesh.userData.paletteIndex === 3 && !mesh.castShadow)
        .map(mesh => {
          const gate = new THREE.Group();
          tile.fine.add(gate);
          gate.add(mesh);
          return { mesh, gate, boxes: fineGroundBounds(mesh, world.cellSizeM) };
        });
    }
    for (const { mesh, gate, boxes } of tile.fineGround) {
      gate.visible = true;
      if (!frustum || mesh.castShadow || !mesh.frustumCulled || !boxes.length) continue;
      mesh.updateWorldMatrix(true, false);
      gate.visible = boxes.some(box => frustum.intersectsBox(worldBounds.copy(box).applyMatrix4(mesh.matrixWorld)));
    }
  }

  function evict(tile) {
    cancel(tile);
    dropFine(tile);
    dropBatches(tile.proxy);
    if (tile.root) {
      horizon?.cover(tile.cell.x, tile.cell.z, false);
      tile.root.removeFromParent();
      tile.terrain.geometry.dispose();
      tile.water?.geometry.dispose();
    }
    tile.root = tile.terrain = tile.water = tile.proxy = tile.heights = undefined;
    tile.error = undefined;
    active.delete(tile);
  }

  async function prepare(tile, mode) {
    const job = { mode, abort: new AbortController() };
    tile.job = job;
    active.add(tile);
    pending++;
    try {
      const read = async (name) => (await get(new URL(tile.cell[name], file), job.abort.signal)).arrayBuffer();
      const [placements, heights] = await Promise.all([
        read(mode === 'fine' ? 'objects' : 'proxy'), mode === 'proxy' ? read('height') : undefined,
      ]);
      if (tile.job === job) {
        const decoded = mode === 'proxy' ? readMediumPlacements(placements, world) : readFinePlacements(placements, world);
        const groups = splitBankShrubs(decoded.groups, shrubSplit);
        if (decoded.ivy?.length) groups[ivyBatch] = decoded.ivy;
        prepared.push({ tile, job, groups, groundPitch: decoded.groundPitch, heights: heights && readHeight(heights, world) });
      }
    } catch (error) {
      if (tile.job === job) {
        tile.error = error.message;
        tile.job = undefined;
      }
    } finally {
      pending--;
    }
  }

  function commit(item) {
    const { tile, job, groups, groundPitch, heights } = item;
    if (tile.job !== job) return false;
    const group = job.mode === 'proxy' ? batches(groups, mediumPalette, undefined, groundPitch) :
      batches(groups, finePalette, close ? closePalette : null, undefined, shrubGrid);
    if (job.mode === 'proxy') {
      const topology = adaptive ? adaptiveTerrain(heights, world, groups, tile.cell.mediumRefinement) :
        fullTerrain(heights, world);
      if (adaptive) tile.heights = heights;
      tile.terrain = terrainMesh(topology, terrainMaterial);
      tile.root = new THREE.Group();
      tile.root.position.set(tile.cell.x * world.cellSizeM, 0, tile.cell.z * world.cellSizeM);
      tile.proxy = group;
      tile.root.add(tile.terrain, tile.proxy);
      const water = waterMaterial && (adaptive ? indexedWaterVertices(topology.positions, topology.faces, world.waterM) :
        waterVertices(heights, world));
      tile.water = waterMesh(water, waterMaterial);
      if (tile.water) tile.root.add(tile.water);
      sceneRoot.add(tile.root);
      horizon?.cover(tile.cell.x, tile.cell.z, true);
    } else {
      if (adaptive) {
        const terrain = terrainMesh(fullTerrain(tile.heights, world), terrainMaterial);
        const water = waterMesh(waterMaterial && waterVertices(tile.heights, world), waterMaterial);
        tile.fineSurface = water ? [terrain, water] : [terrain];
        tile.root.add(...tile.fineSurface);
        tile.terrain.visible = false;
        if (tile.water) tile.water.visible = false;
      }
      tile.fine = group;
      tile.root.add(tile.fine);
      close?.attach(tile, groups, group);
      tile.proxy.visible = false;
    }
    tile.job = undefined;
    return true;
  }

  return {
    world, groundCoverTexture, mossCoverTexture,
    observerTerrain(position) {
      const x = Math.floor(position.x / world.cellSizeM);
      const z = Math.floor(position.z / world.cellSizeM);
      let checked = 0, missing = 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const tile = tiles.get(`${x + dx},${z + dz}`);
          if (!tile) continue;
          checked++;
          if (!tile.proxy && !horizon?.owns(x + dx, z + dz)) missing++;
        }
      }
      return { checked, missing };
    },
    update(position, frustum) {
      const x = Math.floor(position.x / world.cellSizeM);
      const z = Math.floor(position.z / world.cellSizeM);
      const needed = [];
      const distance = tile => Math.max(Math.abs(tile.cell.x - x), Math.abs(tile.cell.z - z));
      for (const tile of active) {
        tile.distance = distance(tile);
        if (tile.distance > farRadius + 1) evict(tile);
        else if (tile.distance > nearRadius + 1) {
          if (tile.job?.mode === 'fine') cancel(tile);
          dropFine(tile);
        }
      }
      const addNeeded = tile => {
        if (!tile) return;
        tile.distance = distance(tile);
        if (tile.distance <= farRadius) needed.push(tile);
      };
      if ((farRadius * 2 + 1) ** 2 >= tiles.size) {
        for (const tile of tiles.values()) addNeeded(tile);
      } else {
        for (let dz = -farRadius; dz <= farRadius; dz++) {
          for (let dx = -farRadius; dx <= farRadius; dx++) addNeeded(tiles.get(`${x + dx},${z + dz}`));
        }
      }

      for (let i = 0; prepared.length && i < commitsPerFrame;) {
        if (commit(prepared.shift())) i++;
      }
      needed.sort((a, b) => a.distance - b.distance);
      // Provision the coarse view before fine uploads can fill the queue.
      for (const mode of ['proxy', 'fine']) {
        for (const tile of needed) {
          if (pending + prepared.length >= maxLoads) break;
          if (tile.job || tile.error) continue;
          if (mode === 'proxy' ? !tile.root : tile.proxy && !tile.fine && tile.distance <= nearRadius) void prepare(tile, mode);
        }
      }

      let fine = 0;
      let coarse = 0;
      const problems = [];
      for (const tile of active) {
        if (tile.fine) {
          fine++;
          updateFineGround(tile, frustum);
        } else if (tile.proxy) coarse++;
        if (tile.error) problems.push(`${tile.cell.x},${tile.cell.z}: ${tile.error}`);
      }
      const far = horizon?.update(x, z, frustum);
      const state = far ? {
        ...far, fine, coarse, pending: pending + far.pending, prepared: prepared.length + far.prepared,
        problems: [...problems, ...far.problems],
      } : { fine, coarse, pending, prepared: prepared.length, problems };
      if (skyline) {
        state.skylinePages = skyline.update(x, z, tiles.has(`${x},${z}`), frustum);
        state.skylineDrawPages = skyline.drawPages;
        if (skyline.stands !== undefined) {
          state.skylineStands = skyline.stands;
          state.skylineDrawStands = skyline.drawStands;
        }
      }
      if (close) state.closeFoliage = close.update(position);
      return state;
    },
    dispose() {
      for (const tile of active) evict(tile);
      horizon?.dispose();
      skyline?.dispose();
      groundCoverTexture?.dispose();
      mossCoverTexture?.dispose();
      sceneRoot.removeFromParent();
      prepared.length = 0;
    },
  };
}
