import assert from 'node:assert/strict';
import test from 'node:test';
import { countFootprint, projectSplat, runSplatCoverage } from '../evals/render-workloads/splat-coverage.mjs';

test('clipped tilted footprint counts agree with a brute force test of each pixel center', () => {
  const camera = { width: 19, height: 13, focal: 22, near: 0.1 };
  const ellipse = projectSplat({ x: -0.58, y: 0.35, z: 1.2, sx: 0.12, sy: 0.15, sz: 0.17 }, camera);
  const { xx, xy, yy, cx, cy } = ellipse;
  assert.ok(xy < 0);
  let expected = 0;
  for (let row = 0; row < camera.height; row++) {
    for (let col = 0; col < camera.width; col++) {
      const x = col + 0.5 - cx;
      const y = row + 0.5 - cy;
      if ((yy * x * x - 2 * xy * x * y + xx * y * y) <= 9 * (xx * yy - xy * xy)) expected++;
    }
  }
  const result = countFootprint(ellipse, camera);
  assert.ok(expected > 0);
  assert.equal(result.ellipseSamples, expected);
  assert.ok(result.boxSamples > expected);
});

test('the close-splat route counts near-plane crossings separately from finite footprints', () => {
  const { splats, results } = runSplatCoverage();
  const [far, medium, close, nearStress] = results;
  for (const row of results) {
    assert.equal(row.visibleFootprints + row.offscreen + row.behindNear + row.crossesNear, splats);
    assert.ok(row.ellipseSamples <= row.boxSamples);
  }
  assert.equal(close.visibleFootprints, far.visibleFootprints);
  assert.ok(close.ellipseSamples > medium.ellipseSamples && medium.ellipseSamples > far.ellipseSamples);
  assert.ok(nearStress.crossesNear > 0 && nearStress.behindNear > 0);
});
