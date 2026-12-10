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
  return manifest;
}

const safePath = (value) => typeof value === 'string' && value.split('/').every(segment => /^[-a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)*$/.test(segment));

export function readHeight(buffer, { heightGridSize, terrainMinM, terrainMaxM }) {
  const count = heightGridSize ** 2;
  if (buffer.byteLength !== count * 2) throw new Error('Height tile size does not match its manifest');
  const data = new DataView(buffer);
  const result = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    result[i] = terrainMinM + data.getUint16(i * 2, true) * (terrainMaxM - terrainMinM) / 65535;
  }
  return result;
}

export function readPlacements(buffer, cellSizeM) {
  const stride = 24;
  if (buffer.byteLength % stride !== 0) throw new Error('Truncated ravine placement file');
  const data = new DataView(buffer);
  const counts = paletteHeights.map(() => 0);
  for (let offset = 0; offset < data.byteLength; offset += stride) {
    const palette = data.getUint32(offset + 20, true);
    if (palette >= counts.length) throw new Error(`Unknown ravine palette ${palette}`);
    counts[palette]++;
  }
  const groups = counts.map(count => new Float32Array(count * 5));
  const offsets = counts.map(() => 0);
  for (let offset = 0; offset < data.byteLength; offset += stride) {
    const x = data.getFloat32(offset, true);
    const y = data.getFloat32(offset + 4, true);
    const z = data.getFloat32(offset + 8, true);
    const yaw = data.getFloat32(offset + 12, true);
    const scale = data.getFloat32(offset + 16, true);
    const palette = data.getUint32(offset + 20, true);
    if (![x, y, z, yaw, scale].every(Number.isFinite) || x < 0 || x >= cellSizeM || z < 0 || z >= cellSizeM || scale <= 0) {
      throw new Error(`Invalid ravine placement at byte ${offset}`);
    }
    groups[palette].set([x, y, z, yaw, scale], offsets[palette]);
    offsets[palette] += 5;
  }
  return groups;
}
