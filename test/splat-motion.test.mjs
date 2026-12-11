import assert from 'node:assert/strict';
import test from 'node:test';
import { compareMotion, transformGaussian } from '../evals/render-workloads/splat-motion.mjs';

test('affine splat motion translates the center and shears and scales the covariance', () => {
  const source = new Float32Array([1, 2, 3, 4, 0, 0, 9, 0, 16]);
  const affine = new Float32Array([2, 0, 0, 1, 1, 3, 0, -1, 0, 0, 0.5, 2]);
  const target = new Float32Array(source.length);
  transformGaussian(source, 0, affine, 0, target, 0);
  assert.deepEqual([...target], [3, 6, 3.5, 16, 8, 0, 85, 0, 4]);
});

test('part palettes and indexed squash overrides reconstruct both poses and account for upload bytes', () => {
  const { scenarios } = compareMotion({ counts: [33] });
  assert.deepEqual(scenarios.map(({ motion, verified_world_rows, dense, compact }) => ({
    motion,
    verified: verified_world_rows,
    dense_bytes: dense.per_frame_upload_bytes,
    compact_bytes: compact.per_frame_upload_bytes,
    dense_updates: dense.cpu_row_transforms,
    compact_cpu_updates: compact.cpu_row_transforms,
    compact_renderer_updates: compact.renderer_row_transforms_before_culling,
  })), [
    { motion: 'rigid-parts', verified: 66, dense_bytes: 1188, compact_bytes: 768, dense_updates: 33, compact_cpu_updates: 0, compact_renderer_updates: 33 },
    { motion: 'sparse-squash', verified: 66, dense_bytes: 1188, compact_bytes: 888, dense_updates: 36, compact_cpu_updates: 3, compact_renderer_updates: 33 },
    { motion: 'full-squash', verified: 66, dense_bytes: 1188, compact_bytes: 2088, dense_updates: 66, compact_cpu_updates: 33, compact_renderer_updates: 33 },
  ]);
});
