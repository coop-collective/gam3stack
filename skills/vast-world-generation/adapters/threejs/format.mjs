export const paletteHeights = Object.freeze([12, 4, 1.2, 0.35, 6, 2, 10]);

export function readManifest(manifest) {
  const { format, cellSizeM, heightGridSize, terrainMinM, terrainMaxM, cells } = manifest ?? {};
  if (format !== 'gam3-ravine-v1' || !Number.isFinite(cellSizeM) || cellSizeM <= 0 ||
      !Number.isInteger(heightGridSize) || heightGridSize < 2 || heightGridSize > 1025 ||
      !Number.isFinite(terrainMinM) || !Number.isFinite(terrainMaxM) || terrainMaxM <= terrainMinM ||
      !Array.isArray(cells) || !cells.length) throw new Error('Invalid ravine manifest');
  const keys = new Set();
  for (const cell of cells) {
    const { x, z, height, objects, proxy } = cell ?? {};
    const key = `${x},${z}`;
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z) || keys.has(key) || ![height, objects, proxy].every(safePath)) {
      throw new Error(`Invalid or repeated ravine cell ${key}`);
    }
    if (Object.hasOwn(cell, 'mediumRefinement')) {
      const codes = cell.mediumRefinement;
      if (heightGridSize !== 65 || cellSizeM !== 128 || manifest.mediumTerrain !== 'adaptive-v1' ||
          !Array.isArray(codes) || codes.length > 256 ||
          codes.some((code, i) => !Number.isInteger(code) || code < 0 || code >= 512 ||
            (i > 0 && (code >> 1) <= (codes[i - 1] >> 1)))) {
        throw new Error(`Invalid medium terrain refinement for cell ${key}`);
      }
    }
    keys.add(key);
  }
  if (manifest.horizon != null) checkHorizon(manifest.horizon, cellSizeM, heightGridSize);
  if (Object.hasOwn(manifest, 'skyline') && (!manifest.horizon || !safePath(manifest.skyline?.data))) {
    throw new Error('Invalid ravine skyline descriptor');
  }
  if (Object.hasOwn(manifest, 'groundCover')) checkTerrainCover(manifest.groundCover, 'ground-cover');
  if (Object.hasOwn(manifest, 'mossCover')) checkTerrainCover(manifest.mossCover, 'moss-cover');
  return manifest;
}

const safePath = (value) => typeof value === 'string' && value.split('/').every(segment => /^[-a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*$/.test(segment));

function checkTerrainCover(cover, name) {
  const { file, size, originM, texelM } = cover ?? {};
  const span = size * texelM;
  if (!safePath(file) || !Number.isInteger(size) || size < 1 || size > 2048 ||
      !Number.isFinite(texelM) || texelM <= 0 || !Number.isFinite(span) ||
      !Array.isArray(originM) || originM.length !== 2 ||
      !originM.every(v => Number.isFinite(v) && Number.isFinite(v + span))) {
    throw new Error(`Invalid ravine ${name} atlas`);
  }
}

function checkHorizon(horizon, cellSizeM, heightGridSize) {
  const { pageCells, vertices, indices, pages } = horizon ?? {};
  if (pageCells !== 4 || cellSizeM !== 128 || heightGridSize !== 65 ||
      !Array.isArray(vertices) || vertices.length < 3 || vertices.length > heightGridSize ** 2 ||
      vertices.some(point => !Array.isArray(point) || point.length !== 2 ||
        point.some(value => !Number.isInteger(value) || value < 0 || value > cellSizeM || value % 2 !== 0)) ||
      !Array.isArray(indices) || !indices.length || indices.length % 3 !== 0 ||
      indices.length > 6 * heightGridSize ** 2 ||
      indices.some(value => !Number.isInteger(value) || value < 0 || value >= vertices.length) ||
      !Array.isArray(pages) || !pages.length) throw new Error('Invalid ravine horizon topology');
  const seen = new Set();
  for (const page of pages) {
    const { x, z, data } = page ?? {};
    const key = `${x},${z}`;
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z) || !safePath(data) || seen.has(key)) {
      throw new Error(`Invalid or repeated ravine horizon page ${key}`);
    }
    seen.add(key);
  }
}

function decodeR16(data, offset, count, min, max) {
  const result = new Float32Array(count);
  for (let i = 0; i < count; i++) result[i] = min + data.getUint16(offset + i * 2, true) * (max - min) / 65535;
  return result;
}

export function readHeight(buffer, { heightGridSize, terrainMinM, terrainMaxM }) {
  const count = heightGridSize ** 2;
  if (buffer.byteLength !== count * 2) throw new Error('Height tile size does not match its manifest');
  return decodeR16(new DataView(buffer), 0, count, terrainMinM, terrainMaxM);
}

export function readGroundCover(buffer, { size }) {
  if (buffer.byteLength !== size ** 2) throw new Error('Ground-cover atlas size does not match its manifest');
  return new Uint8Array(buffer);
}

export function readPlacements(buffer, cellSizeM) {
  return decodePlacements(buffer, cellSizeM, false).groups;
}

export function readMediumPlacements(buffer, world) {
  return decodePlacements(buffer, world.cellSizeM, world.mediumGround === 'slope-v2',
    world.shrubVariants === 'bank-v1', world.vineVariants === 'ivy-v1');
}

export function readFinePlacements(buffer, world) {
  return decodePlacements(buffer, world.cellSizeM, false, world.shrubVariants === 'bank-v1', world.vineVariants === 'ivy-v1');
}

export function splitBankShrubs(groups, cutoff) {
  const bank = paletteHeights.length;
  const shrubs = groups[bank];
  if (!Number.isFinite(cutoff) || !shrubs?.length) return groups;
  let high = 0;
  for (let i = 1; i < shrubs.length; i += 5) if (shrubs[i] >= cutoff) high += 5;
  if (!high) return groups;
  const low = new Float32Array(shrubs.length - high);
  const upper = low.length ? new Float32Array(high) : shrubs;
  if (low.length) {
    let lowerOffset = 0, upperOffset = 0;
    for (let i = 0; i < shrubs.length; i += 5) {
      const pose = shrubs.subarray(i, i + 5);
      if (pose[1] >= cutoff) { upper.set(pose, upperOffset); upperOffset += 5; }
      else { low.set(pose, lowerOffset); lowerOffset += 5; }
    }
  }
  return [...groups.slice(0, bank), low, upper];
}

function decodePlacements(buffer, cellSizeM, sloped, bankThickets, wallIvy) {
  const stride = 24;
  if (buffer.byteLength % stride !== 0) throw new Error('Truncated ravine placement file');
  const data = new DataView(buffer);
  const counts = paletteHeights.map(() => 0);
  const bankBatch = counts.length;
  if (bankThickets) counts.push(0);
  const ivyBatch = counts.length;
  if (wallIvy) counts.push(0);
  const slot = offset => {
    const word = data.getUint32(offset + 20, true);
    if (bankThickets && word === 0x0102) return bankBatch;
    if (wallIvy && word === 0x0105) return ivyBatch;
    if (sloped && (word & 0xffff00ff) === 3) return 3;
    if (word >= bankBatch) throw new Error(`Unknown ravine palette ${word}`);
    return word;
  };
  for (let offset = 0; offset < data.byteLength; offset += stride) {
    const palette = slot(offset);
    counts[palette]++;
  }
  const groups = counts.map(count => new Float32Array(count * 5));
  const offsets = counts.map(() => 0);
  const groundPitch = sloped ? new Int8Array(counts[3]) : undefined;
  for (let offset = 0; offset < data.byteLength; offset += stride) {
    const x = data.getFloat32(offset, true);
    const y = data.getFloat32(offset + 4, true);
    const z = data.getFloat32(offset + 8, true);
    const yaw = data.getFloat32(offset + 12, true);
    const scale = data.getFloat32(offset + 16, true);
    const palette = slot(offset);
    if (![x, y, z, yaw, scale].every(Number.isFinite) || x < 0 || x >= cellSizeM || z < 0 || z >= cellSizeM || scale <= 0) {
      throw new Error(`Invalid ravine placement at byte ${offset}`);
    }
    if (groundPitch && palette === 3) groundPitch[offsets[3] / 5] = data.getInt8(offset + 21);
    groups[palette].set([x, y, z, yaw, scale], offsets[palette]);
    offsets[palette] += 5;
  }
  const ivy = wallIvy ? groups.pop() : undefined;
  return { groups, groundPitch, ivy };
}

export function readHorizonPage(buffer, world, page) {
  const { horizon, terrainMinM, terrainMaxM, cellSizeM } = world;
  const data = new DataView(buffer);
  if (buffer.byteLength < 8 || data.getUint32(0, true) !== 0x31483347) throw new Error('Invalid G3H1 header');
  const count = data.getUint32(4, true);
  if (!count || count > horizon.pageCells ** 2 || (page.expected && count !== page.expected.size)) {
    throw new Error('Invalid horizon page child count');
  }
  const children = [];
  const seen = new Set();
  let at = 8;
  for (let i = 0; i < count; i++) {
    const heightCount = horizon.vertices.length;
    if (at + 12 + heightCount * 2 > buffer.byteLength) throw new Error('Truncated horizon terrain');
    const x = data.getInt32(at, true);
    const z = data.getInt32(at + 4, true);
    const crowns = data.getUint32(at + 8, true);
    const key = `${x},${z}`;
    if (Math.floor(x / horizon.pageCells) !== page.x || Math.floor(z / horizon.pageCells) !== page.z ||
        seen.has(key) || (page.expected && !page.expected.has(key))) throw new Error(`Invalid horizon child ${key}`);
    seen.add(key);
    at += 12;
    const heights = decodeR16(data, at, heightCount, terrainMinM, terrainMaxM);
    at += heightCount * 2;
    if (crowns > (cellSizeM / 32) ** 2 || at + 24 * crowns > buffer.byteLength) throw new Error('Invalid horizon crowns');
    const groups = readPlacements(buffer.slice(at, at + 24 * crowns), cellSizeM);
    if (groups[6].length !== crowns * 5) throw new Error('Horizon uses palette slot 6');
    children.push({ key, x, z, heights, crowns: groups[6] });
    at += 24 * crowns;
  }
  if (at !== buffer.byteLength) throw new Error('Trailing bytes in horizon page');
  return children;
}

export function readSkyline(buffer, { cells, cellSizeM, horizon, terrainMinM, terrainMaxM }) {
  const data = new DataView(buffer);
  const magic = data.byteLength >= 8 ? data.getUint32(0, true) : 0;
  const canopy = magic === 0x32533347; // G3S2
  if (!canopy && magic !== 0x31533347) throw new Error('Invalid G3S1 or G3S2 header');
  const count = data.getUint32(4, true);
  if (!horizon || count !== horizon.pages.length) throw new Error('Invalid skyline page count');

  const pageSize = horizon.pageCells * cellSizeM;
  const expected = new Map(horizon.pages.map(({ x, z }) => [
    `${x},${z}`, { minX: pageSize, minZ: pageSize, maxX: 0, maxZ: 0 },
  ]));
  for (const { x, z } of cells) {
    const px = Math.floor(x / horizon.pageCells), pz = Math.floor(z / horizon.pageCells);
    const bounds = expected.get(`${px},${pz}`);
    if (!bounds) throw new Error(`Missing skyline page for ${x},${z}`);
    const localX = x * cellSizeM - px * pageSize, localZ = z * cellSizeM - pz * pageSize;
    bounds.minX = Math.min(bounds.minX, localX);
    bounds.minZ = Math.min(bounds.minZ, localZ);
    bounds.maxX = Math.max(bounds.maxX, localX + cellSizeM);
    bounds.maxZ = Math.max(bounds.maxZ, localZ + cellSizeM);
  }

  const pages = [];
  const heightStep = (terrainMaxM - terrainMinM) / 65535;
  let offset = 8;
  for (let page = 0; page < count; page++) {
    if (offset + 12 > data.byteLength) throw new Error('Truncated skyline page header');
    const x = data.getInt32(offset, true), z = data.getInt32(offset + 4, true);
    const vertexCount = data.getUint16(offset + 8, true);
    const indexCount = data.getUint16(offset + 10, true);
    offset += 12;
    const key = `${x},${z}`;
    const bounds = expected.get(key);
    if (!bounds || bounds.maxX <= bounds.minX || bounds.maxZ <= bounds.minZ ||
        vertexCount < 3 || vertexCount > 2048 || !indexCount || indexCount > 8192 ||
        indexCount % 3 || offset + vertexCount * 6 + indexCount * 2 > data.byteLength) {
      throw new Error(`Invalid skyline page ${key}`);
    }
    expected.delete(key);
    const positions = new Float32Array(vertexCount * 3);
    const seen = new Set();
    for (let i = 0; i < vertexCount; i++, offset += 6) {
      const lx = data.getUint16(offset, true), lz = data.getUint16(offset + 2, true);
      const point = lz * (pageSize + 1) + lx;
      if (lx % 2 || lz % 2 || lx < bounds.minX || lx > bounds.maxX ||
          lz < bounds.minZ || lz > bounds.maxZ || seen.has(point)) throw new Error(`Invalid skyline vertex in ${key}`);
      seen.add(point);
      positions[i * 3] = lx;
      positions[i * 3 + 1] = terrainMinM + data.getUint16(offset + 4, true) * heightStep;
      positions[i * 3 + 2] = lz;
    }
    const indices = new Uint16Array(indexCount);
    for (let i = 0; i < indexCount; i++, offset += 2) {
      const index = data.getUint16(offset, true);
      if (index >= vertexCount) throw new Error(`Invalid skyline index in ${key}`);
      indices[i] = index;
    }
    for (let i = 0; i < indexCount; i += 3) {
      const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
      const abX = positions[b] - positions[a], abZ = positions[b + 2] - positions[a + 2];
      const acX = positions[c] - positions[a], acZ = positions[c + 2] - positions[a + 2];
      if (abZ * acX - abX * acZ <= 0) throw new Error(`Invalid skyline face in ${key}`);
    }
    let stands;
    if (canopy) {
      if (offset + 4 > data.byteLength) throw new Error(`Truncated skyline canopy in ${key}`);
      const count = data.getUint32(offset, true);
      offset += 4;
      if (count > 64 || offset + count * 24 > data.byteLength) throw new Error(`Invalid skyline canopy count in ${key}`);
      stands = new Float32Array(count * 6);
      const bins = new Set();
      for (let i = 0; i < stands.length; i += 6, offset += 24) {
        const pose = stands.subarray(i, i + 6);
        for (let field = 0; field < 6; field++) pose[field] = data.getFloat32(offset + field * 4, true);
        const [lx, y, lz, , width, height] = pose;
        const bin = Math.floor(lz / 64) * 8 + Math.floor(lx / 64);
        if (!pose.every(Number.isFinite) || lx < bounds.minX || lx >= bounds.maxX ||
            lz < bounds.minZ || lz >= bounds.maxZ || y < terrainMinM || y > terrainMaxM ||
            width <= 0 || width > 16 || height <= 0 || height > 16 || bins.has(bin)) {
          throw new Error(`Invalid skyline stand in ${key}`);
        }
        bins.add(bin);
      }
    }
    pages.push({ x, z, positions, indices, ...(stands && { stands }) });
  }
  if (offset !== data.byteLength) throw new Error('Trailing bytes in skyline data');
  return pages;
}
