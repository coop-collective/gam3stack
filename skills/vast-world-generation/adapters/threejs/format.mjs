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
    keys.add(key);
  }
  if (manifest.horizon != null) checkHorizon(manifest.horizon, cellSizeM, heightGridSize);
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
