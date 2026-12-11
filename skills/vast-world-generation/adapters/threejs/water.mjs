function clipWater(waterM, visit) {
  const positions = [];
  const depths = [];

  function triangle(a, b, c) {
    if (Math.min(a[1], b[1], c[1]) >= waterM) return;
    const submerged = [];
    const points = [a, b, c];
    for (let i = 0; i < points.length; i++) {
      const start = points[i];
      const end = points[(i + 1) % points.length];
      const startWet = start[1] <= waterM;
      const endWet = end[1] <= waterM;
      if (startWet) submerged.push(start);
      if (startWet === endWet) continue;
      // Canonicalize edge order so both tiles interpolate a shared shore the same way.
      const low = startWet ? start : end;
      const high = startWet ? end : start;
      if (low[1] === waterM) continue;
      const t = (waterM - low[1]) / (high[1] - low[1]);
      submerged.push([low[0] + (high[0] - low[0]) * t, waterM, low[2] + (high[2] - low[2]) * t]);
    }
    for (let i = 1; i + 1 < submerged.length; i++) {
      for (const [x, ground, z] of [submerged[0], submerged[i], submerged[i + 1]]) {
        positions.push(x, waterM + 0.015, z);
        depths.push(waterM - ground);
      }
    }
  }

  visit(triangle);
  return { positions: new Float32Array(positions), depths: new Float32Array(depths) };
}

// Clip the same triangles as the rendered terrain so shorelines meet the ground at tile borders.
export function waterVertices(heights, { waterM, cellSizeM, heightGridSize: size }) {
  if (!Number.isFinite(waterM) || !heights.some(height => height < waterM)) return null;
  const step = cellSizeM / (size - 1);
  return clipWater(waterM, triangle => {
    for (let z = 0; z + 1 < size; z++) {
      for (let x = 0; x + 1 < size; x++) {
        const i = z * size + x;
        const a = [x * step, heights[i], z * step];
        const b = [(x + 1) * step, heights[i + 1], z * step];
        const c = [x * step, heights[i + size], (z + 1) * step];
        const d = [(x + 1) * step, heights[i + size + 1], (z + 1) * step];
        triangle(a, c, b);
        triangle(c, d, b);
      }
    }
  });
}

export function indexedWaterVertices(positions, indices, waterM) {
  if (!Number.isFinite(waterM) || !positions.some((value, i) => i % 3 === 1 && value < waterM)) return null;
  return clipWater(waterM, triangle => {
    const a = [], b = [], c = [];
    function point(out, index) {
      const i = index * 3;
      out[0] = positions[i];
      out[1] = positions[i + 1];
      out[2] = positions[i + 2];
    }
    for (let i = 0; i < indices.length; i += 3) {
      point(a, indices[i]);
      point(b, indices[i + 1]);
      point(c, indices[i + 2]);
      triangle(a, b, c);
    }
  });
}

export function horizonWaterVertices(heights, { waterM, horizon: { vertices, indices } }, x, z) {
  if (!Number.isFinite(waterM) || !heights.some(height => height < waterM)) return null;
  const points = vertices.map(([dx, dz], i) => [x + dx, heights[i], z + dz]);
  return clipWater(waterM, triangle => {
    for (let i = 0; i < indices.length; i += 3) {
      triangle(points[indices[i]], points[indices[i + 1]], points[indices[i + 2]]);
    }
  });
}
