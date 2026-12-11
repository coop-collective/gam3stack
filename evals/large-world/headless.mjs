#!/usr/bin/env node
import { makeWorld, ROUTE_STOPS, routePose, WORLD_SIZE } from './world.mjs';

const density = process.argv[2] === undefined ? 4 : Number(process.argv[2]);
if (![1, 2, 4].includes(density) || process.argv.length > 3) {
  console.error('Usage: node evals/large-world/headless.mjs [1|2|4]');
  process.exitCode = 1;
} else {
  const world = makeWorld(42, density);
  const compare = (progress) => {
    const { eye, target } = routePose(progress);
    const dense = world.plan(eye, target, 16 / 9, { trees: 'card', grass: 'dense' }).counts;
    const tiered = world.plan(eye, target, 16 / 9, { trees: 'fitted', grass: 'tiered' }).counts;
    return {
      visibleCells: tiered.visibleCells,
      nearTrees: tiered.treeMeshes,
      farTrees: tiered.treeCards,
      fullCardTriangles: dense.treeCardTriangles,
      fittedCardTriangles: tiered.treeCardTriangles,
      denseGrass: dense.grassBlades,
      tieredGrass: tiered.grassBlades,
    };
  };
  const stops = ROUTE_STOPS.map(({ name, progress }) => ({ view: name, ...compare(progress) }));
  const samples = 65;
  const peaks = {};
  for (let sample = 0; sample < samples; sample++) {
    for (const [key, value] of Object.entries(compare(sample / (samples - 1)))) {
      peaks[key] = Math.max(peaks[key] ?? 0, value);
    }
  }
  console.log(`${WORLD_SIZE / 1000} km per side · seed 42 · ${density}× tree density · ${world.counts.cells} cells · ${world.counts.trees} trees`);
  console.table([...stops, { view: `Route peaks (${samples} poses)`, ...peaks }]);
  console.log('Counts are planned submissions before GPU culling, clipping or depth testing. Column peaks can occur at different poses.');
}
