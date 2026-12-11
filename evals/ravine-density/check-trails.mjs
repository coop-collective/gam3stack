#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  adaptiveTerrain,
  supportsAdaptiveTerrain,
} from '../../skills/vast-world-generation/adapters/threejs/adaptive-terrain.mjs';
import {
  readHeight,
  readHorizonPage,
  readManifest,
  readMediumPlacements,
  readSkyline,
} from '../../skills/vast-world-generation/adapters/threejs/format.mjs';

const exactBuffer = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const radii = [11, 2.4, 2.5, 2.4, 5.5, 1.3, 9];
const orient = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const inside = (a, b, c, p) => {
  const signs = [orient(a, b, p), orient(b, c, p), orient(c, a, p)];
  return Math.min(...signs) >= 0 || Math.max(...signs) <= 0;
};

function distance(p, a, b) {
  const dx = b[0] - a[0],
    dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}

function crosses(a, b, p, q) {
  if (
    [0, 1].some(
      (i) => Math.max(a[i], b[i]) < Math.min(p[i], q[i]) || Math.max(p[i], q[i]) < Math.min(a[i], b[i]),
    )
  )
    return false;
  return orient(a, b, p) * orient(a, b, q) <= 0 && orient(p, q, a) * orient(p, q, b) <= 0;
}

function touchesTriangle(triangle, seg) {
  const { a, b, r } = seg,
    [p, q, t] = triangle;
  if (inside(p, q, t, a) || inside(p, q, t, b)) return true;
  for (const [v, w] of [
    [p, q],
    [q, t],
    [t, p],
  ]) {
    if (crosses(v, w, a, b) || distance(v, a, b) <= r || distance(a, v, w) <= r || distance(b, v, w) <= r)
      return true;
  }
  return false;
}

function nearCell(x, z, size, seg, pad = 0) {
  return (
    x <= seg.east + pad && x + size >= seg.west - pad && z <= seg.north + pad && z + size >= seg.south - pad
  );
}

export function checkTrails(directory, baseline) {
  const get = (name) => fs.readFileSync(path.join(directory, name));
  const world = readManifest(JSON.parse(get('world.json')));
  if (!world.trails?.paths?.length) throw Error('Pack contains no baked trails');
  const previous = baseline ? JSON.parse(fs.readFileSync(path.join(baseline, 'world.json'))) : null;
  if (
    previous &&
    ['seed', 'sizeM', 'cellSizeM', 'heightGridSize', 'terrainMinM', 'terrainMaxM', 'waterM'].some(
      (k) => previous[k] !== world[k],
    )
  )
    throw Error('Baseline coordinates, seed or encoding differ');
  const segments = world.trails.paths.flatMap((p) =>
    p.waypointsM.slice(1).map((b, i) => {
      const a = p.waypointsM[i],
        r = p.widthM / 2;
      return {
        id: p.id,
        a,
        b,
        r,
        grade: p.maxGrade,
        west: Math.min(a[0], b[0]) - r,
        east: Math.max(a[0], b[0]) + r,
        south: Math.min(a[1], b[1]) - r,
        north: Math.max(a[1], b[1]) + r,
      };
    }),
  );
  const size = world.cellSizeM,
    n = world.heightGridSize,
    step = size / (n - 1);
  const report = {
    triangles: { fine: 0, medium: 0, horizon: 0 },
    maxGrade: { fine: 0, medium: 0, horizon: 0 },
    placements: { fine: 0, medium: 0, horizon: 0, skyline: 0 },
    sharedEdges: 0,
    coverTexels: 0,
    changedHeightVertices: previous ? 0 : null,
    changesNearWater: previous ? 0 : null,
    cutFill: previous ? Object.fromEntries(world.trails.paths.map((p) => [p.id, { cutM: 0, fillM: 0 }])) : null,
  };
  function pose(x, z, scale, slot, tier, segs) {
    if (![x, z, scale, radii[slot]].every(Number.isFinite) || scale <= 0)
      throw Error(`Invalid ${tier} placement`);
    const radius = radii[slot] * scale;
    for (const s of segs)
      if (nearCell(x, z, 0, s, radius) && distance([x, z], s.a, s.b) < s.r + radius - 1e-6)
        throw Error(`${tier} slot ${slot} intersects a trail at ${x},${z}`);
    report.placements[tier]++;
  }
  function face(x0, z0, tier, vertices, segs) {
    const triangle = vertices.map(([x, y, z]) => [x0 + x, z0 + z, y]);
    const [p, q, t] = triangle;
    let limit = Infinity;
    for (const s of segs) {
      if (
        Math.max(p[0], q[0], t[0]) < s.west ||
        Math.min(p[0], q[0], t[0]) > s.east ||
        Math.max(p[1], q[1], t[1]) < s.south ||
        Math.min(p[1], q[1], t[1]) > s.north ||
        !touchesTriangle(triangle, s)
      )
        continue;
      limit = Math.min(limit, s.grade);
    }
    if (!Number.isFinite(limit)) return;
    const ax = q[0] - p[0],
      az = q[1] - p[1],
      ah = q[2] - p[2],
      bx = t[0] - p[0],
      bz = t[1] - p[1],
      bh = t[2] - p[2];
    const g = Math.hypot(ah * bz - bh * az, ax * bh - bx * ah) / Math.abs(ax * bz - az * bx);
    if (!(g <= limit + 1e-6)) throw Error(`${tier} grade ${g} exceeds ${limit} at ${p}`);
    report.maxGrade[tier] = Math.max(report.maxGrade[tier], g);
    report.triangles[tier]++;
  }
  const tiles = new Map(world.cells.map((c) => [`${c.x},${c.z}`, c]));
  const oldHeights = new Map();
  function baselineTile(x, z) {
    const key = `${x},${z}`,
      cell = tiles.get(key);
    if (!cell) return;
    if (!oldHeights.has(key)) oldHeights.set(key, fs.readFileSync(path.join(baseline, cell.height)));
    return oldHeights.get(key);
  }
  const wetCode = ((world.waterM - world.terrainMinM) * 65535) / (world.terrainMaxM - world.terrainMinM);
  const edges = new Map();
  for (const { x, z, height, objects, proxy, counts, mediumRefinement } of world.cells) {
    const x0 = x * size,
      z0 = z * size,
      raw = get(height),
      segs = segments.filter((s) => nearCell(x0, z0, size, s));
    for (const [dir, a, b, offset, stride] of [
      ['x', x, z, 0, n],
      ['x', x + 1, z, n - 1, n],
      ['z', x, z, 0, 1],
      ['z', x, z + 1, n * (n - 1), 1],
    ]) {
      const key = `${dir}:${a},${b}`,
        edge = Buffer.alloc(n * 2);
      for (let i = 0; i < n; i++) edge.writeUInt16LE(raw.readUInt16LE(2 * (offset + i * stride)), i * 2);
      if (!edges.has(key)) edges.set(key, edge);
      else {
        if (!edge.equals(edges.get(key))) throw Error(`Terrain seam ${key}`);
        edges.delete(key);
        report.sharedEdges++;
      }
    }
    if (baseline) {
      const old = fs.readFileSync(path.join(baseline, height));
      if (!raw.equals(old)) {
        for (let i = 0; i < n * n; i++) {
          const code = raw.readUInt16LE(i * 2),
            stockCode = old.readUInt16LE(i * 2);
          if (code === stockCode) continue;
          report.changedHeightVertices++;
          if (code <= wetCode) throw Error('Trail introduced water');
          const gx = x * (n - 1) + (i % n),
            gz = z * (n - 1) + Math.floor(i / n);
          const change = ((code - stockCode) * (world.terrainMaxM - world.terrainMinM)) / 65535;
          let covered = false;
          for (const s of segments)
            if (distance([gx * step, gz * step], s.a, s.b) <= s.r + 11.314 + 12) {
              const earthwork = report.cutFill[s.id];
              earthwork.cutM = Math.max(earthwork.cutM, -change);
              earthwork.fillM = Math.max(earthwork.fillM, change);
              covered = true;
            }
          if (!covered) throw Error('Changed terrain outside the trail earthworks');
          for (let dz = -4; dz <= 4; dz++)
            for (let dx = -4; dx <= 4; dx++) {
              const tx = Math.floor((gx + dx) / (n - 1)),
                tz = Math.floor((gz + dz) / (n - 1)),
                tile = baselineTile(tx, tz);
              if (!tile) continue;
              const col = gx + dx - tx * (n - 1),
                row = gz + dz - tz * (n - 1);
              if (tile.readUInt16LE(2 * (row * n + col)) <= wetCode)
                throw Error('Trail changed a vertex within a wet 8 m patch');
            }
        }
      }
    }
    const expected = Array(7).fill(0);
    let mediumGroups;
    for (const [tier, file] of [
      ['fine', objects],
      ['medium', proxy],
    ]) {
      const data = get(file);
      if (tier === 'medium' && segs.length)
        mediumGroups = readMediumPlacements(exactBuffer(data), world).groups;
      for (let i = 0; i < data.length; i += 24) {
        const slot = data[i + 20],
          scale = data.readFloatLE(i + 16);
        pose(x0 + data.readFloatLE(i), z0 + data.readFloatLE(i + 8), scale, slot, tier, segments);
        if (tier === 'fine' || slot === 6) expected[slot]++;
      }
    }
    if (counts.some((v, i) => v !== expected[i])) throw Error(`Inconsistent placement counts at ${x},${z}`);
    if (!segs.length) continue;
    const grid = readHeight(exactBuffer(raw), world),
      adaptive = supportsAdaptiveTerrain(world);
    const point = (col, row) => [col * step, grid[row * n + col], row * step];
    for (let row = 0; row < n - 1; row++)
      for (let col = 0; col < n - 1; col++) {
        const a = point(col, row),
          b = point(col, row + 1),
          c = point(col + 1, row),
          d = point(col + 1, row + 1);
        for (const tri of [
          [a, b, c],
          [b, d, c],
        ]) {
          face(x0, z0, 'fine', tri, segs);
          if (!adaptive) face(x0, z0, 'medium', tri, segs);
        }
      }
    if (adaptive) {
      const { positions, faces } = adaptiveTerrain(grid, world, mediumGroups, mediumRefinement);
      for (let i = 0; i < faces.length; i += 3)
        face(
          x0,
          z0,
          'medium',
          Array.from(faces.subarray(i, i + 3), (j) => positions.subarray(j * 3, j * 3 + 3)),
          segs,
        );
    }
  }
  for (const page of world.horizon?.pages ?? []) {
    for (const child of readHorizonPage(exactBuffer(get(page.data)), world, page)) {
      const x0 = child.x * size,
        z0 = child.z * size;
      for (let i = 0; i < child.crowns.length; i += 5)
        pose(x0 + child.crowns[i], z0 + child.crowns[i + 2], child.crowns[i + 4], 6, 'horizon', segments);
      const segs = segments.filter((s) => nearCell(x0, z0, size, s));
      if (!segs.length) continue;
      const { indices, vertices } = world.horizon;
      for (let i = 0; i < indices.length; i += 3)
        face(
          x0,
          z0,
          'horizon',
          indices.slice(i, i + 3).map((j) => [vertices[j][0], child.heights[j], vertices[j][1]]),
          segs,
        );
    }
  }
  if (world.skyline)
    for (const page of readSkyline(exactBuffer(get(world.skyline.data)), world)) {
      const { stands = [] } = page,
        span = world.horizon.pageCells * size;
      for (let i = 0; i < stands.length; i += 6)
        pose(page.x * span + stands[i], page.z * span + stands[i + 2], stands[i + 4], 6, 'skyline', segments);
    }
  for (const descriptor of [world.groundCover, world.mossCover].filter(Boolean)) {
    const { size, texelM, originM, file } = descriptor,
      data = get(file);
    for (let z = 0; z < size; z++)
      for (let x = 0; x < size; x++) {
        const px = originM[0] + (x + 0.5) * texelM,
          pz = originM[1] + (z + 0.5) * texelM;
        for (const s of segments)
          if (
            nearCell(px, pz, 0, s, texelM * Math.SQRT2) &&
            distance([px, pz], s.a, s.b) <= s.r + texelM * Math.SQRT2
          ) {
            if (data[z * size + x] !== 0) throw Error(`${file} contains cover on a trail`);
            report.coverTexels++;
            break;
          }
      }
  }
  if (previous)
    for (const p of world.trails.paths) {
      const earthwork = report.cutFill[p.id];
      if (
        Math.abs(earthwork.cutM - p.cutM) > 1e-8 ||
        Math.abs(earthwork.fillM - p.fillM) > 1e-8 ||
        earthwork.cutM > (p.maxCutM ?? Infinity) ||
        earthwork.fillM > (p.maxFillM ?? Infinity)
      )
        throw Error(`Measured earthwork disagrees with the manifest for ${p.id}`);
    }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [directory, baseline] = process.argv.slice(2);
  if (!directory) throw Error('usage: node check-trails.mjs PACK [MATCHED_BASELINE_PACK]');
  console.log(JSON.stringify(checkTrails(directory, baseline), null, 2));
}
