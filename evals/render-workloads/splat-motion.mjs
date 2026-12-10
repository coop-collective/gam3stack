import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

// A row stores center xyz, then the six upper-triangle entries of a symmetric covariance.
const centerFields = 3;
const rowFields = 9;
const poseFields = 12;
const parts = 16;
const motions = [['rigid-parts', 0], ['sparse-squash', 1], ['full-squash', parts]];

export function transformGaussian(source, start, pose, poseStart, target, end) {
  const x = source[start];
  const y = source[start + 1];
  const z = source[start + 2];
  const xx = source[start + 3];
  const xy = source[start + 4];
  const xz = source[start + 5];
  const yy = source[start + 6];
  const yz = source[start + 7];
  const zz = source[start + 8];
  let covariance = end + centerFields;
  for (let row = 0; row < centerFields; row++) {
    const axis = poseStart + 4 * row;
    const a = pose[axis];
    const b = pose[axis + 1];
    const c = pose[axis + 2];
    target[end + row] = a * x + b * y + c * z + pose[axis + 3];

    // This row of AΣ, dotted with each remaining row of A, yields AΣAᵀ.
    const ax = a * xx + b * xy + c * xz;
    const ay = a * xy + b * yy + c * yz;
    const az = a * xz + b * yz + c * zz;
    for (let col = row; col < centerFields; col++) {
      const other = poseStart + 4 * col;
      target[covariance++] = ax * pose[other] + ay * pose[other + 1] + az * pose[other + 2];
    }
  }
}

function restRows(count) {
  const rows = new Float32Array(count * rowFields);
  for (let id = 0; id < count; id++) {
    const x = (id % 31) / 15 - 1;
    const y = (Math.floor(id / 31) % 29) / 14 - 1;
    const z = (Math.floor(id / (31 * 29)) % 31) / 30 - 0.5;
    rows.set([x, y, z, 0.04, 0.002, -0.003, 0.026, 0.004, 0.017], id * rowFields);
  }
  return rows;
}

function updatePalette(palette, frame) {
  for (let part = 0; part < parts; part++) {
    const angle = part * 0.21 + frame * 0.03;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    palette.set([c, 0, s, 0.3 * part, 0, 1, 0, 0.15 * s, -s, 0, c, -0.2 * part], part * poseFields);
  }
}

function updateDeformedRow(rest, id, squash, differential, target, offset) {
  const start = id * rowFields;
  const x = rest[start];
  const y = rest[start + 1];
  // Compress the center of the object more than its edges. This Jacobian varies per row.
  const yScale = 1 - squash * (1 - x * x);
  const shear = 2 * squash * x * y;
  differential[4] = shear;
  differential[5] = yScale;
  differential[7] = -shear * x;
  transformGaussian(rest, start, differential, 0, target, offset);
}

function workload(count, deformingParts) {
  const rest = restRows(count);
  // The stable IDs interleave the rest rows of all parts.
  const dirtyCount = Math.floor(count / parts) * deformingParts + Math.min(count % parts, deformingParts);
  const ids = new Uint32Array(dirtyCount);
  let nextId = 0;
  for (let id = 0; id < count; id++) {
    if (id % parts < deformingParts) ids[nextId++] = id;
  }
  const overrideRows = new Float32Array(ids.length * rowFields);
  const palette = new Float32Array(parts * poseFields);
  const differential = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  const deformedRow = new Float32Array(rowFields);
  const dense = new Float32Array(rest.length);

  function denseUpdate(frame) {
    updatePalette(palette, frame);
    const squash = 0.2 + 0.1 * Math.sin(frame * 0.07);
    for (let id = 0; id < count; id++) {
      const part = id % parts;
      const offset = id * rowFields;
      if (part < deformingParts) {
        updateDeformedRow(rest, id, squash, differential, deformedRow, 0);
        transformGaussian(deformedRow, 0, palette, part * poseFields, dense, offset);
      } else {
        transformGaussian(rest, offset, palette, part * poseFields, dense, offset);
      }
    }
  }

  function compactUpdate(frame) {
    updatePalette(palette, frame);
    const squash = 0.2 + 0.1 * Math.sin(frame * 0.07);
    for (let i = 0; i < ids.length; i++) {
      updateDeformedRow(rest, ids[i], squash, differential, overrideRows, i * rowFields);
    }
  }

  function verify(frame) {
    denseUpdate(frame);
    compactUpdate(frame);
    const row = new Float32Array(rowFields);
    let nextOverride = 0;
    // Rebuild the world rows from the modeled renderer inputs, outside the timed CPU preparation.
    for (let id = 0; id < count; id++) {
      const poseStart = (id % parts) * poseFields;
      const output = id * rowFields;
      if (id === ids[nextOverride]) {
        transformGaussian(overrideRows, nextOverride * rowFields, palette, poseStart, row, 0);
        nextOverride++;
      } else {
        transformGaussian(rest, output, palette, poseStart, row, 0);
      }
      for (let field = 0; field < rowFields; field++) {
        assert.equal(row[field], dense[output + field], `row ${id}, field ${field}, frame ${frame}`);
      }
    }
    return count;
  }

  return {
    denseUpdate,
    compactUpdate,
    verify,
    rows: {
      dense: {
        pose_matrices: parts,
        cpu_row_transforms: count + ids.length,
        per_frame_upload_bytes: dense.byteLength,
        renderer_row_transforms_before_culling: 0,
      },
      compact: {
        pose_matrices: parts,
        cpu_row_transforms: ids.length,
        per_frame_upload_bytes: palette.byteLength + overrideRows.byteLength + ids.byteLength,
        renderer_row_transforms_before_culling: count,
      },
    },
  };
}

function measurePreparation({ denseUpdate, compactUpdate }) {
  const dense = [];
  const compact = [];
  for (let frame = 0; frame < 12; frame++) {
    denseUpdate(frame);
    compactUpdate(frame);
  }
  const timed = (update, frame, samples) => {
    const start = performance.now();
    update(frame);
    samples.push(performance.now() - start);
  };
  for (let frame = 0; frame < 41; frame++) {
    if (frame % 2 === 0) {
      timed(denseUpdate, frame, dense);
      timed(compactUpdate, frame, compact);
    } else {
      timed(compactUpdate, frame, compact);
      timed(denseUpdate, frame, dense);
    }
  }
  dense.sort((a, b) => a - b);
  compact.sort((a, b) => a - b);
  return { dense_median_ms: dense[20], compact_median_ms: compact[20], samples_per_path: 41 };
}

export function compareMotion({ counts = [4096, 65536], timing = false } = {}) {
  return {
    metric: 'CPU preparation and modeled per-frame buffers',
    assumptions: [
      'Center and symmetric covariance use nine Float32 fields. Color and opacity stay resident.',
      'A pose matrix uses twelve Float32 fields. Indexed overrides include the Uint32 row ID.',
      'Compact paths transform each resident row in the modeled renderer before culling and sorting.',
      'Upload bytes exclude buffer alignment, API overhead, initial asset data and actual transfer time.',
      'Optional timings measure only the JavaScript CPU preparation, including construction of the pose palette.',
    ],
    scenarios: counts.flatMap((count) => motions.map(([motion, deformingParts]) => {
      const run = workload(count, deformingParts);
      return {
        splats: count,
        motion,
        verified_world_rows: run.verify(0) + run.verify(11),
        ...run.rows,
        ...(timing ? { js_cpu_preparation: measurePreparation(run) } : {}),
      };
    })),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--timing')) {
    console.error('Usage: node evals/render-workloads/splat-motion.mjs [--timing]');
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(compareMotion({ timing: args[0] === '--timing' }), null, 2));
  }
}
