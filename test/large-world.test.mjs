import assert from 'node:assert/strict';
import test from 'node:test';
import { CELL_SIZE, WORLD_SIZE, ROUTE_STOPS, heightAt, makeWorld, routePose, vegetationAt } from '../evals/large-world/world.mjs';
import { treeGeometry } from '../evals/large-world/trees.mjs';

const aspect = 16 / 9;

test('the large world regenerates from its seed and denser scatter retains the original trees', () => {
  const seed = 42;
  const world = makeWorld(seed);
  assert.equal(world.counts.cells, (WORLD_SIZE / CELL_SIZE) ** 2);
  const { eye, target } = routePose(0.29);
  const reference = world.plan(eye, target, aspect);
  assert.deepEqual(makeWorld(seed).plan(eye, target, aspect), reference, `seed ${seed}`);
  assert.notDeepEqual(makeWorld(seed + 1).plan(eye, target, aspect).counts, reference.counts);

  const denseWorld = makeWorld(seed, 4);
  assert.ok(denseWorld.counts.trees > world.counts.trees * 3);
  const dense = denseWorld.plan(eye, target, aspect);
  for (const [index, cell] of reference.cells.entries()) {
    const grown = dense.cells[index];
    assert.deepEqual([grown.x, grown.z], [cell.x, cell.z]);
    for (const group of ['nearTrees', 'farTrees']) {
      assert.deepEqual(grown[group].subarray(0, cell[group].length), cell[group], `seed ${seed}, cell ${cell.x},${cell.z}, ${group}`);
    }
  }
});

test('representation changes keep the visible forest and account for every submitted grass blade', () => {
  const world = makeWorld();
  for (const { name, progress } of ROUTE_STOPS) {
    const { eye, target } = routePose(progress);
    const baseline = world.plan(eye, target, aspect, { trees: 'card', grass: 'dense' });
    const candidate = world.plan(eye, target, aspect, { trees: 'fitted', grass: 'tiered' });
    const { counts } = candidate;
    assert.equal(counts.visibleCells, candidate.cells.length);
    assert.ok(counts.visibleCells > 0 && counts.visibleCells < world.counts.cells, name);
    assert.equal(counts.treeMeshes, baseline.counts.treeMeshes);
    assert.equal(counts.treeCards, baseline.counts.treeCards);
    assert.equal(counts.treeCardTriangles, baseline.counts.treeCardTriangles * 8);
    assert.equal(counts.grassBlades, counts.grassNear + counts.grassMid + counts.grassFar);
    assert.ok(counts.grassBlades > 0 && counts.grassBlades < baseline.counts.grassBlades, name);
    assert.equal(counts.grassBlades, candidate.cells.reduce((sum, { grassStride }) =>
      sum + (grassStride === 0 ? 0 : (CELL_SIZE / grassStride) ** 2), 0));
    assert.deepEqual(candidate.cells.map(({ grassStride, ...cell }) => cell),
      baseline.cells.map(({ grassStride, ...cell }) => cell), name);
  }
});

test('route, terrain and normalized vegetation agree on the world coordinate system', () => {
  const world = makeWorld();
  const eye = [0, 200, 0];
  const north = world.plan(eye, [0, 200, -2000], aspect);
  const south = world.plan(eye, [0, 200, 2000], aspect);
  assert.ok(north.cells.some(({ z }) => z < -WORLD_SIZE / 4));
  assert.ok(south.cells.some(({ z }) => z > WORLD_SIZE / 4));
  assert.ok(north.cells.every(({ z }) => z < CELL_SIZE));
  assert.ok(south.cells.every(({ z }) => z > -2 * CELL_SIZE));

  for (let step = 0; step <= 32; step++) {
    const { eye: [x, y, z] } = routePose(step / 32);
    assert.ok(y > heightAt(x, z));
    assert.ok(x >= world.bounds.minX && x <= world.bounds.maxX);
    assert.ok(z >= world.bounds.minZ && z <= world.bounds.maxZ);
    assert.ok(vegetationAt(x, z) >= 0 && vegetationAt(x, z) <= 1);
  }
});

test('fitted cards retain the full conifer atlas silhouette across all eight views', () => {
  const { card, fitted, atlas } = treeGeometry();
  assert.equal(card.length / 15, 2);
  assert.equal(fitted.length / 15, 16);
  assert.equal(atlas.layers, 8);
  const rectangles = [];
  for (let strip = 0; strip < fitted.length; strip += 30) {
    const u = Array.from({ length: 6 }, (_, vertex) => fitted[strip + vertex * 5 + 3]);
    const v = Array.from({ length: 6 }, (_, vertex) => fitted[strip + vertex * 5 + 4]);
    rectangles.push({ left: Math.min(...u), right: Math.max(...u), bottom: Math.min(...v), top: Math.max(...v) });
  }
  const area = rectangles.reduce((sum, r) => sum + (r.right - r.left) * (r.top - r.bottom), 0);
  assert.ok(area > 0 && area < 1);
  for (let layer = 0; layer < atlas.layers; layer++) {
    let opaque = 0;
    let missing = 0;
    for (let py = 0; py < atlas.height; py++) {
      for (let px = 0; px < atlas.width; px++) {
        const alpha = (layer * atlas.width * atlas.height + py * atlas.width + px) * 4 + 3;
        if (atlas.pixels[alpha] === 0) continue;
        opaque++;
        const u = (px + 0.5) / atlas.width;
        const v = (py + 0.5) / atlas.height;
        if (!rectangles.some(r => r.left <= u && r.right >= u && r.bottom <= v && r.top >= v)) missing++;
      }
    }
    assert.ok(opaque > 0, `atlas view ${layer}`);
    assert.equal(missing, 0, `atlas view ${layer}`);
  }
});
