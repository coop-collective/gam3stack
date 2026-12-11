#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ATLAS_WIDTH = 64;
const ATLAS_HEIGHT = 96;
const FRAME_WIDTH = 1920;
const FRAME_HEIGHT = 1080;
const VIEW_SHIFTS = [-7, -5, 0, 5, 7, 5, 0, -5];

// A binary conifer silhouette with staggered branch tiers and eight registered views.
function treeRow(view, y) {
  if (y < 5 || y >= 94) return null;
  const shift = VIEW_SHIFTS[view];
  const center = Math.floor(ATLAS_WIDTH / 2 + shift * (94 - y) / 96);
  if (y >= 81) return [center - 2, center + 3];
  const age = y - 5;
  const base = 1 + Math.floor(age * 19 / 76);
  const leftBranch = Math.floor((age + view % 4) % 13 / 2);
  const rightBranch = Math.floor((age + (8 - view) % 4) % 11 / 2);
  return [center - base - leftBranch, center + base + rightBranch + 1];
}

function unionRows(views) {
  return Array.from({ length: ATLAS_HEIGHT }, (_, y) => {
    const spans = views.map((view) => treeRow(view, y)).filter(Boolean).sort(([a], [b]) => a - b);
    const union = [];
    for (const span of spans) {
      const previous = union.at(-1);
      if (previous && span[0] <= previous[1]) previous[1] = Math.max(previous[1], span[1]);
      else union.push(span);
    }
    return union;
  });
}

function fittedStrips(rows, count) {
  const strips = [];
  const bandHeight = ATLAS_HEIGHT / count;
  for (let y = 0; y < ATLAS_HEIGHT; y += bandHeight) {
    const band = rows.slice(y, y + bandHeight);
    const spans = band.filter(Boolean);
    if (spans.length === 0) continue;
    const left = Math.max(0, Math.min(...spans.map(([start]) => start)) - 1);
    const right = Math.min(ATLAS_WIDTH, Math.max(...spans.map(([, end]) => end)) + 1);
    const top = Math.max(y, y + band.findIndex(Boolean) - 1);
    const bottom = Math.min(y + bandHeight, y + band.findLastIndex(Boolean) + 2);
    strips.push({ left, right, top, bottom });
  }
  for (const [y, span] of rows.entries()) {
    if (!span) continue;
    const coversRow = ({ left, right, top, bottom }) => y >= top && y < bottom && left <= span[0] && right >= span[1];
    assert.ok(strips.some(coversRow), `The ${count}-strip geometry clips the view envelope at atlas row ${y}`);
  }
  return strips;
}

// Sample at pixel centers when mapping an atlas edge into screen space.
function projectEdge(texel, size, atlasSize) {
  return Math.ceil(texel * size / atlasSize - 0.5);
}

function projectRect(tree, { left, right, top, bottom }) {
  return {
    left: Math.max(0, tree.x + projectEdge(left, tree.width, ATLAS_WIDTH)),
    right: Math.min(FRAME_WIDTH, tree.x + projectEdge(right, tree.width, ATLAS_WIDTH)),
    top: Math.max(0, tree.y + projectEdge(top, tree.height, ATLAS_HEIGHT)),
    bottom: Math.min(FRAME_HEIGHT, tree.y + projectEdge(bottom, tree.height, ATLAS_HEIGHT)),
  };
}

function area({ left, right, top, bottom }) {
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

function layout(columns, rows, strideX, strideY, width, height) {
  const trees = [];
  const left = Math.floor((FRAME_WIDTH - (columns - 1) * strideX - width) / 2);
  const top = Math.floor((FRAME_HEIGHT - (rows - 1) * strideY - height) / 2);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      trees.push({
        x: left + column * strideX + ((index * 11) % 15 - 7),
        y: top + row * strideY + ((index * 7) % 13 - 6),
        width,
        height,
        view: (column + row * 3) % VIEW_SHIFTS.length,
      });
    }
  }
  return trees;
}

function countCoverage(trees, blendedRows) {
  const stride = FRAME_WIDTH + 1;
  const changes = new Int32Array(stride * FRAME_HEIGHT);
  let silhouetteSamples = 0;
  for (const tree of trees) {
    for (const [y, spans] of blendedRows[tree.view].entries()) {
      for (const [left, right] of spans) {
        const rect = projectRect(tree, { left, right, top: y, bottom: y + 1 });
        const samples = area(rect);
        if (samples === 0) continue;
        silhouetteSamples += samples;
        for (let row = rect.top; row < rect.bottom; row++) {
          changes[row * stride + rect.left]++;
          changes[row * stride + rect.right]--;
        }
      }
    }
  }
  let coveredPixels = 0;
  let peakSilhouetteLayers = 0;
  for (let y = 0; y < FRAME_HEIGHT; y++) {
    let layers = 0;
    for (let x = 0; x < FRAME_WIDTH; x++) {
      layers += changes[y * stride + x];
      if (layers > 0) coveredPixels++;
      peakSilhouetteLayers = Math.max(peakSilhouetteLayers, layers);
    }
  }
  return { silhouetteSamples, coveredPixels, peakSilhouetteLayers };
}

function countProjectedSamples(trees, rectangles) {
  let samples = 0;
  for (const tree of trees) {
    for (const rectangle of rectangles) samples += area(projectRect(tree, rectangle));
  }
  return samples;
}

export function runFoliageWorkload() {
  const views = VIEW_SHIFTS.map((_, index) => index);
  // A partially blended pixel can contribute if any of its three source views cover it.
  const blendedRows = views.map((view) => unionRows([view, (view + 1) % views.length, (view + 2) % views.length]));
  const envelope = unionRows(views).map((row) => row.length ? [row[0][0], row.at(-1)[1]] : null);
  const geometries = [
    { name: 'card', rectangles: [{ left: 0, right: ATLAS_WIDTH, top: 0, bottom: ATLAS_HEIGHT }] },
    ...[4, 8, 16].map((count) => ({ name: `strips-${count}`, rectangles: fittedStrips(envelope, count) })),
  ];
  const scenes = [
    { name: 'sparse-far', trees: layout(24, 11, 76, 92, 36, 54) },
    { name: 'overlapping-far', trees: layout(44, 25, 44, 30, 68, 102) },
    { name: 'overlapping-near', trees: layout(12, 7, 150, 125, 192, 288) },
  ];
  return {
    method: 'Projected pixel-center counts before depth and alpha testing. Silhouette coverage is the union of three synthetic view masks.',
    atlas: { width: ATLAS_WIDTH, height: ATLAS_HEIGHT, views: views.length, blendedViews: 3 },
    viewport: { width: FRAME_WIDTH, height: FRAME_HEIGHT },
    scenes: scenes.map(({ name, trees }) => {
      const coverage = countCoverage(trees, blendedRows);
      const variants = geometries.map(({ name, rectangles }) => ({
        name,
        verticesPerTree: rectangles.length * 4,
        trianglesPerTree: rectangles.length * 2,
        fragmentSamples: countProjectedSamples(trees, rectangles),
      }));
      return { name, trees: trees.length, ...coverage, variants };
    }),
  };
}

if (process.argv[1] && existsSync(process.argv[1]) && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args.length > 0 && (args.length !== 1 || !['--json', '--help'].includes(args[0]))) {
    console.error('Usage: node evals/render-workloads/foliage.mjs [--json]');
    process.exitCode = 1;
  } else if (args[0] === '--help') {
    console.log('Compare projected work for a rectangular tree card and fitted strips. Use --json for raw counts.');
  } else {
    const report = runFoliageWorkload();
    if (args[0] === '--json') {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(report.method);
      for (const scene of report.scenes) {
        const baseline = scene.variants[0].fragmentSamples;
        console.log(`\n${scene.name} · ${scene.trees} trees · ${scene.coveredPixels} covered pixels · peak ${scene.peakSilhouetteLayers} silhouette layers`);
        console.table(scene.variants.map(({ name, trianglesPerTree, verticesPerTree, fragmentSamples }) => ({
          geometry: name, verticesPerTree, trianglesPerTree, fragmentSamples,
          fewerSamplesPct: Number((100 * (1 - fragmentSamples / baseline)).toFixed(1)),
        })));
      }
    }
  }
}
