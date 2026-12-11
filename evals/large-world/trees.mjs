const halfWidth = 0.26;
const width = 128;
const height = 192;
const layers = 8;
const stripCount = 8;
const bark = [104, 73, 49];
const foliage = [58, 112, 66];

function triangle(mesh, a, b, c, material) {
  const ab = b.map((value, index) => value - a[index]);
  const ac = c.map((value, index) => value - a[index]);
  const [x, y, z] = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0],
  ];
  const light = Math.max(0, (-0.3 * x + 0.8 * y + 0.5 * z) / Math.hypot(x, y, z));
  for (const point of [a, b, c]) {
    const shade = 0.68 + 0.43 * light + 0.11 * point[1];
    mesh.push(...point, shade, material);
  }
}

function ring(sides, radius, y, phase, variation = 0) {
  return Array.from({ length: sides }, (_, index) => {
    const angle = phase + index * 2 * Math.PI / sides;
    const ripple = 1 + variation * (0.7 * Math.cos(5 * angle) + 0.3 * Math.sin(3 * angle));
    return [radius * ripple * Math.cos(angle), y + variation * 0.15 * Math.cos(4 * angle), radius * ripple * Math.sin(angle)];
  });
}

function connectRings(mesh, lower, upper, material) {
  for (let index = 0; index < lower.length; index++) {
    const next = (index + 1) % lower.length;
    triangle(mesh, lower[index], upper[index], lower[next], material);
    triangle(mesh, upper[index], upper[next], lower[next], material);
  }
}

function conifer() {
  const mesh = [];
  const trunk = ring(8, 0.027, 0, 0);
  connectRings(mesh, trunk, ring(8, 0.011, 0.82, 0), 0);
  for (let side = 0; side < trunk.length; side++) {
    triangle(mesh, trunk[side], trunk[(side + 1) % trunk.length], [0, 0, 0], 0);
  }

  const tiers = [
    { y: 0.15, tip: 0.57, radius: 0.22 },
    { y: 0.28, tip: 0.66, radius: 0.195 },
    { y: 0.41, tip: 0.76, radius: 0.151 },
    { y: 0.54, tip: 0.86, radius: 0.112 },
    { y: 0.66, tip: 0.95, radius: 0.081 },
    { y: 0.79, tip: 1, radius: 0.051 },
  ];
  for (const [tier, { y, tip, radius }] of tiers.entries()) {
    const phase = 0.27 * tier;
    const span = tip - y;
    const rings = [
      ring(12, radius * 0.68, y, phase, 0.08),
      ring(12, radius, y + span * 0.15, phase, 0.1),
      ring(12, radius * 0.64, y + span * 0.45, phase, 0.08),
      ring(12, radius * 0.24, y + span * 0.73, phase, 0.06),
    ];
    for (let index = 1; index < rings.length; index++) {
      connectRings(mesh, rings[index - 1], rings[index], 1);
    }
    const [lower, , , upper] = rings;
    for (let side = 0; side < lower.length; side++) {
      const next = (side + 1) % lower.length;
      triangle(mesh, lower[side], lower[next], [0, y, 0], 1);
      triangle(mesh, upper[side], [0, tip, 0], upper[next], 1);
    }
  }
  return new Float32Array(mesh);
}

function edge(a, b, x, y) {
  return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
}

function bakeAtlas(mesh) {
  const pixels = new Uint8Array(width * height * layers * 4);
  const depth = new Float64Array(width * height);
  for (let layer = 0; layer < layers; layer++) {
    // Face the camera from +Z at layer zero and turn toward +X in following layers.
    const angle = 2 * Math.PI * layer / layers;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    depth.fill(-Infinity);
    const project = (offset) => {
      const x = mesh[offset];
      const z = mesh[offset + 2];
      return [
        ((cos * x - sin * z) / (2 * halfWidth) + 0.5) * width,
        mesh[offset + 1] * height,
        sin * x + cos * z,
        mesh[offset + 3],
      ];
    };

    for (let offset = 0; offset < mesh.length; offset += 15) {
      const a = project(offset);
      const b = project(offset + 5);
      const c = project(offset + 10);
      const area = edge(a, b, c[0], c[1]);
      if (Math.abs(area) < 1e-8) continue;
      const color = mesh[offset + 4] === 0 ? bark : foliage;
      const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
      const maxX = Math.min(width - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
      const maxY = Math.min(height - 1, Math.ceil(Math.max(a[1], b[1], c[1])));

      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const wa = edge(b, c, x + 0.5, y + 0.5) / area;
          const wb = edge(c, a, x + 0.5, y + 0.5) / area;
          const wc = 1 - wa - wb;
          if (wa < 0 || wb < 0 || wc < 0) continue;
          const index = y * width + x;
          const z = wa * a[2] + wb * b[2] + wc * c[2];
          if (z <= depth[index]) continue;
          depth[index] = z;
          const shade = wa * a[3] + wb * b[3] + wc * c[3];
          const pixel = (layer * width * height + index) * 4;
          for (let channel = 0; channel < 3; channel++) {
            pixels[pixel + channel] = Math.round(shade * color[channel]);
          }
          pixels[pixel + 3] = 255;
        }
      }
    }
  }
  return { width, height, layers, pixels };
}

function appendCard(vertices, u0, v0, u1, v1) {
  const bottomLeft = [(u0 * 2 - 1) * halfWidth, v0, 0, u0, v0];
  const bottomRight = [(u1 * 2 - 1) * halfWidth, v0, 0, u1, v0];
  const topRight = [(u1 * 2 - 1) * halfWidth, v1, 0, u1, v1];
  const topLeft = [(u0 * 2 - 1) * halfWidth, v1, 0, u0, v1];
  vertices.push(...bottomLeft, ...bottomRight, ...topRight, ...bottomLeft, ...topRight, ...topLeft);
}

function fittedCard(atlas) {
  const result = [];
  const step = height / stripCount;
  for (let strip = 0; strip < stripCount; strip++) {
    const firstY = strip * step;
    const lastY = firstY + step;
    let minX = width;
    let maxX = -1;

    // Neighboring rows and columns allow for level-zero bilinear sampling of the silhouette.
    const scanStart = Math.max(0, firstY - 1);
    const scanEnd = Math.min(height, lastY + 1);
    for (let layer = 0; layer < layers; layer++) {
      for (let y = scanStart; y < scanEnd; y++) {
        for (let x = 0; x < width; x++) {
          const alpha = atlas.pixels[((layer * height + y) * width + x) * 4 + 3];
          if (alpha === 0) continue;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
        }
      }
    }
    if (maxX >= minX) {
      const u0 = Math.max(0, minX - 1) / width;
      const u1 = Math.min(width, maxX + 2) / width;
      appendCard(result, u0, firstY / height, u1, lastY / height);
    }
  }
  return new Float32Array(result);
}

export function treeGeometry() {
  const mesh = conifer();
  const atlas = bakeAtlas(mesh);
  const card = [];
  appendCard(card, 0, 0, 1, 1);
  return { mesh, card: new Float32Array(card), fitted: fittedCard(atlas), atlas };
}
