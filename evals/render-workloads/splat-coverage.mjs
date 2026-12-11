#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

const cutoff = 3;
const tileSize = 16;
const camera = Object.freeze({ width: 1920, height: 1080, focal: 540 / Math.tan(Math.PI / 6), near: 0.1 });

// Project a diagonal view-space covariance with the Jacobian of perspective division.
export function projectSplat(splat, view) {
  const { x, y, z, sx, sy, sz } = splat;
  const front = z - cutoff * sz;
  const back = z + cutoff * sz;
  if (back <= view.near) return { status: 'behind-near' };
  if (front <= view.near) return { status: 'crosses-near' };

  const scale = view.focal / z;
  const xz = -scale * x / z;
  const yz = -scale * y / z;
  return {
    status: 'projected',
    cx: view.width / 2 + scale * x,
    cy: view.height / 2 + scale * y,
    xx: (scale * sx) ** 2 + (xz * sz) ** 2,
    xy: xz * yz * sz ** 2,
    yy: (scale * sy) ** 2 + (yz * sz) ** 2,
  };
}

// Address integer pixels whose centers fall in a closed interval, clipped to the viewport.
function span(center, radius, limit) {
  const start = Math.max(0, Math.ceil(center - radius - 0.5));
  const end = Math.min(limit - 1, Math.floor(center + radius - 0.5));
  return { start, end, length: Math.max(0, end - start + 1) };
}

export function countFootprint(ellipse, view) {
  const { cx, cy, xx, xy, yy } = ellipse;
  const columns = span(cx, cutoff * Math.sqrt(xx), view.width);
  const rows = span(cy, cutoff * Math.sqrt(yy), view.height);
  if (!columns.length || !rows.length) return { boxSamples: 0, ellipseSamples: 0, boxTiles: 0 };

  const slope = xy / yy;
  const conditionalVariance = xx - xy * slope;
  let ellipseSamples = 0;
  for (let row = rows.start; row <= rows.end; row++) {
    const dy = row + 0.5 - cy;
    const remaining = Math.max(0, cutoff ** 2 - dy ** 2 / yy);
    const radius = Math.sqrt(conditionalVariance * remaining);
    ellipseSamples += span(cx + slope * dy, radius, view.width).length;
  }

  const tileColumns = Math.floor(columns.end / tileSize) - Math.floor(columns.start / tileSize) + 1;
  const tileRows = Math.floor(rows.end / tileSize) - Math.floor(rows.start / tileSize) + 1;
  return { boxSamples: columns.length * rows.length, ellipseSamples, boxTiles: tileColumns * tileRows };
}

function makeCloud() {
  const cloud = [];
  for (let row = -16; row <= 16; row++) {
    for (let col = -20; col <= 20; col++) {
      if ((row / 16) ** 2 + (col / 20) ** 2 > 1) continue;
      for (let layer = -4; layer <= 4; layer++) {
        cloud.push({
          x: col * 0.031 + layer * 0.0015,
          y: row * 0.026 + layer * 0.0025,
          z: layer * 0.045,
          sx: 0.014 + ((col + layer + 24) % 5) * 0.0015,
          sy: 0.014 + ((row + layer + 20) % 5) * 0.002,
          sz: 0.028,
        });
      }
    }
  }
  return cloud;
}

export function runSplatCoverage() {
  const cloud = makeCloud();
  const viewpoints = [
    { name: 'far', distance: 5 },
    { name: 'medium', distance: 2.5 },
    { name: 'close', distance: 1.15 },
    { name: 'near-plane-stress', distance: 0.18 },
  ];
  const results = viewpoints.map(({ name, distance }) => {
    const totals = {
      name, distance, visibleFootprints: 0, offscreen: 0, behindNear: 0, crossesNear: 0,
      boxSamples: 0, ellipseSamples: 0, boxTiles: 0, largestEllipseSamples: 0,
    };
    for (const splat of cloud) {
      const ellipse = projectSplat({ ...splat, z: splat.z + distance }, camera);
      if (ellipse.status === 'behind-near') {
        totals.behindNear++;
        continue;
      }
      if (ellipse.status === 'crosses-near') {
        totals.crossesNear++;
        continue;
      }
      const footprint = countFootprint(ellipse, camera);
      if (footprint.boxSamples > 0) totals.visibleFootprints++;
      else totals.offscreen++;
      totals.boxSamples += footprint.boxSamples;
      totals.ellipseSamples += footprint.ellipseSamples;
      totals.boxTiles += footprint.boxTiles;
      totals.largestEllipseSamples = Math.max(totals.largestEllipseSamples, footprint.ellipseSamples);
    }
    return totals;
  });
  return {
    model: 'linearized perspective, three-sigma footprints, summing pixel centers before depth or compositing',
    camera, tileSize, splats: cloud.length, results,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(runSplatCoverage(), null, 2));
}
