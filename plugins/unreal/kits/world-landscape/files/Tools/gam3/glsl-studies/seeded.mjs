// Keep the hash, octave sizes and weights fixed for seeded-v1.
export const SEEDED_GENERATOR = 'seeded-v1';

function hash(seed, x, z) {
  let h = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function noise(seed, x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = mix(hash(seed, ix, iz), hash(seed, ix + 1, iz), u);
  const b = mix(hash(seed, ix, iz + 1), hash(seed, ix + 1, iz + 1), u);
  return mix(a, b, v);
}

function height(seed, x, z) {
  let metres = 0;
  for (let octave = 0; octave < 5; octave++) {
    const period = 128 >> octave;
    metres += (32 >> octave) * noise(seed ^ Math.imul(octave, 0x27d4eb2d), x / period, z / period);
  }
  return metres;
}

export function sampleSeededGrid({ seed, res, extent, tileX = 0, tileZ = 0 }) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('seed must be an integer 0..4294967295');
  }
  if (!Number.isInteger(res) || res < 2 || res > 4097) {
    throw new Error(`res must be an integer 2..4097, got ${res}`);
  }
  const stride = res - 1;
  const farTile = Math.max(Math.abs(tileX), Math.abs(tileZ)) + 1;
  if (!Number.isSafeInteger(tileX) || !Number.isSafeInteger(tileZ) || !Number.isSafeInteger(farTile * stride)) {
    throw new Error('tile-x and tile-z must be integers with safe grid coordinates');
  }
  if (!(extent / stride > 0) || farTile * extent > Number.MAX_SAFE_INTEGER) {
    throw new Error('extent must be positive and keep world coordinates in range');
  }

  // Neighbors share the same integer index on their common edge, even for fractional extents.
  const world = (index) => (index / stride - 0.5) * extent;
  const firstX = tileX * stride, firstZ = tileZ * stride;
  const metres = new Float64Array(res * res);
  for (let iz = 0; iz < res; iz++) {
    const z = world(firstZ + iz);
    for (let ix = 0; ix < res; ix++) {
      metres[iz * res + ix] = height(seed, world(firstX + ix), z);
    }
  }
  return {
    generator: SEEDED_GENERATOR, seed, tileX, tileZ, res, extent,
    originX: world(firstX), originZ: world(firstZ), metres,
    // This range contains every possible sum of the octave weights and is shared by every tile.
    min: 0, max: 64, sharpen: 0,
  };
}
