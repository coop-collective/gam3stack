#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { readRoute, readRouteResult } from '../adapters/threejs/route-format.mjs';

const [routeFile, ...reports] = process.argv.slice(2);
if (!routeFile || !reports.length) {
  console.error('usage: node scripts/check-ravine-route.mjs ROUTE.json REPORT_OR_LOG [...]');
  process.exit(1);
}

const route = readRoute(JSON.parse(await readFile(routeFile, 'utf8')));
const metric = samples => {
  if (!samples?.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    medianMs: (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2,
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    maxMs: sorted.at(-1),
  };
};

const results = [];
for (const file of reports) {
  const text = await readFile(file, 'utf8');
  const events = [...text.matchAll(/\bGAM3_RAVINE_ROUTE (\{[^\r\n]+\})[ \t]*$/gm)];
  if (events.length > 1) throw new Error(`Expected one completed run in ${file}, got ${events.length}`);
  const result = readRouteResult(JSON.parse(events.length ? events[0][1] : text), route);
  results.push({
    file,
    engine: result.engine,
    renderer: result.renderer,
    rendered: result.rendered,
    viewport: result.viewport ?? null,
    settings: result.settings ?? null,
    stops: result.stops.map(({ id, fine, medium, horizon, close, settleMs, frameMs, updateMs, gpuMs, drawCalls, triangles,
      horizonDrawCells, horizonDrawCrowns, travel, observerTerrain, viewerCellCollision,
      skylinePages, skylineDrawPages, skylineStands, skylineDrawStands }) => ({
      id, fine, medium, horizon, close, settleMs,
      horizonDrawCells: horizonDrawCells ?? null,
      horizonDrawCrowns: horizonDrawCrowns ?? null,
      ...(skylinePages !== undefined && { skylinePages }),
      ...(skylineDrawPages !== undefined && { skylineDrawPages }),
      ...(skylineStands !== undefined && { skylineStands }),
      ...(skylineDrawStands !== undefined && { skylineDrawStands }),
      frame: metric(frameMs),
      streamUpdate: metric(updateMs),
      gpu: metric(gpuMs),
      drawCalls: drawCalls ?? null,
      triangles: triangles ?? null,
      ...(observerTerrain && { observerTerrain }),
      ...(viewerCellCollision !== undefined && { viewerCellCollision }),
      ...(travel && { travel: {
        frame: metric(travel.frameMs), minTerrain: travel.minTerrain,
        maxTerrain: travel.maxTerrain, pendingFrames: travel.pendingFrames,
        ...(travel.observerTerrain && { observerTerrain: travel.observerTerrain }),
        ...(travel.viewerCellCollisionFrames !== undefined && { viewerCellCollisionFrames: travel.viewerCellCollisionFrames }),
      } }),
    })),
  });
}

console.log(JSON.stringify({ packSha256: route.packSha256, results }, null, 2));
