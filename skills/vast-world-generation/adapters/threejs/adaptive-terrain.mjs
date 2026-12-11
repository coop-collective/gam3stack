export function supportsAdaptiveTerrain({ mediumTerrain, heightGridSize }) {
  const last = heightGridSize - 1;
  return mediumTerrain === 'adaptive-v1' && last >= 32 && last <= 4096 && (last & (last - 1)) === 0;
}

function fineNormal(heights, size, step, x, z) {
  // Accumulate the incident fine triangles' area normals with their common grid step factored out.
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let row = Math.max(0, z - 1); row <= Math.min(z, size - 2); row++) {
    for (let col = Math.max(0, x - 1); col <= Math.min(x, size - 2); col++) {
      const i = row * size + col;
      const a = heights[i];
      const e = heights[i + 1];
      const n = heights[i + size];
      const ne = heights[i + size + 1];
      if (col === x || row === z) {
        nx += a - e;
        ny += step;
        nz += a - n;
      }
      if (col !== x || row !== z) {
        nx += n - ne;
        ny += step;
        nz += e - ne;
      }
    }
  }
  const length = Math.hypot(nx, ny, nz);
  return [nx / length, ny / length, nz / length];
}

function blockStrides(heights, size, waterM, groups, step, stride, count, refinement) {
  const strides = new Uint16Array(count * count).fill(stride);
  for (const code of refinement ?? []) strides[code >> 1] = (code & 1) ? 1 : stride / 2;
  const width = step * stride;
  const block = value => Math.max(0, Math.min(count - 1, Math.floor(value / width)));
  for (const [slot, radius] of [[4, 3.25], [5, 0.85]]) {
    const poses = groups[slot];
    for (let i = 0; i < poses.length; i += 5) {
      const x = poses[i];
      const z = poses[i + 2];
      const reach = poses[i + 4] * radius;
      const firstX = block(x - reach);
      const lastX = block(x + reach);
      const lastZ = block(z + reach);
      for (let bz = block(z - reach); bz <= lastZ; bz++) {
        strides.fill(1, bz * count + firstX, bz * count + lastX + 1);
      }
    }
  }
  if (!Number.isFinite(waterM)) return strides;
  for (let bz = 0; bz < count; bz++) {
    for (let bx = 0; bx < count; bx++) {
      const index = bz * count + bx;
      if (strides[index] === 1) continue;
      let wet = false;
      let dry = false;
      for (let z = bz * stride; z <= (bz + 1) * stride && !(wet && dry); z++) {
        for (let x = bx * stride; x <= (bx + 1) * stride; x++) {
          if (heights[z * size + x] <= waterM) wet = true;
          else dry = true;
        }
      }
      if (wet && dry) strides[index] = stride / 2;
    }
  }
  return strides;
}

// Each block owns its interior. Shared edges use the denser neighbor's samples,
// and tile perimeters keep the original fine vertices for all three terrain tiers.
export function adaptiveTerrain(heights, { heightGridSize: size, cellSizeM, waterM }, groups, refinement) {
  const last = size - 1;
  const step = cellSizeM / last;
  const stride = Math.max(2, last / 16);
  const count = last / stride;
  const strides = blockStrides(heights, size, waterM, groups, step, stride, count, refinement);
  const compact = new Uint32Array(size * size);
  const positions = [];
  const normals = [];
  const uvs = [];
  const faces = [];

  function vertex(x, z) {
    const i = z * size + x;
    if (compact[i]) return compact[i] - 1;
    compact[i] = positions.length / 3 + 1;
    positions.push(x * step, heights[i], z * step);
    normals.push(...fineNormal(heights, size, step, x, z));
    uvs.push(x * step / 16, z * step / 16);
    return compact[i] - 1;
  }

  for (let bz = 0; bz < count; bz++) {
    for (let bx = 0; bx < count; bx++) {
      const i = bz * count + bx;
      const span = strides[i];
      const left = bx ? Math.min(span, strides[i - 1]) : 1;
      const right = bx + 1 < count ? Math.min(span, strides[i + 1]) : 1;
      const front = bz + 1 < count ? Math.min(span, strides[i + count]) : 1;
      const back = bz ? Math.min(span, strides[i - count]) : 1;
      const x0 = bx * stride;
      const z0 = bz * stride;
      for (let z = z0; z < z0 + stride; z += span) {
        for (let x = x0; x < x0 + stride; x += span) {
          const west = x === x0 ? left : span;
          const east = x + span === x0 + stride ? right : span;
          const north = z + span === z0 + stride ? front : span;
          const south = z === z0 ? back : span;
          if (west === span && east === span && north === span && south === span) {
            const a = vertex(x, z);
            const n = vertex(x, z + span);
            const e = vertex(x + span, z);
            const ne = vertex(x + span, z + span);
            faces.push(a, n, e, n, ne, e);
            continue;
          }
          const center = vertex(x + span / 2, z + span / 2);
          for (let d = 0; d < span; d += west) faces.push(center, vertex(x, z + d), vertex(x, z + d + west));
          for (let d = 0; d < span; d += north) faces.push(center, vertex(x + d, z + span), vertex(x + d + north, z + span));
          for (let d = span; d > 0; d -= east) faces.push(center, vertex(x + span, z + d), vertex(x + span, z + d - east));
          for (let d = span; d > 0; d -= south) faces.push(center, vertex(x + d, z), vertex(x + d - south, z));
        }
      }
    }
  }

  const IndexArray = positions.length / 3 <= 65536 ? Uint16Array : Uint32Array;
  return {
    positions: new Float32Array(positions), normals: new Float32Array(normals),
    uvs: new Float32Array(uvs), faces: new IndexArray(faces),
  };
}
