// Sea and river surfaces. Rivers follow the pack's line and level, and widen until the banks close over them.
const STEP = 100;
export function writeMesh({ pos, uv0, uv1, color, index }) {
  const nv = pos.length / 3, head = Int32Array.from([nv, index.length]); return Buffer.concat([head, Float32Array.from(pos), Float32Array.from(uv0), Float32Array.from(uv1), Float32Array.from(color), Int32Array.from(index)].map(a => Buffer.from(a.buffer)));
}
const empty = () => ({ pos: [], uv0: [], uv1: [], color: [], index: [] });
const quad = (m, a, b, c, d) => m.index.push(a, c, b, b, c, d); // a--b is +X, a--c is +Y, facing up

function sea(pack, { cell, far, inland }) {
  const m = empty(), { half } = pack, edge = half * 1.15, near = Math.ceil(edge * 2 / cell), axis = [];
  for (let i = 0; i <= near; i++) axis.push(-edge + i * edge * 2 / near);
  for (let grow = edge * 1.12, reach = edge + edge * .06; reach < far; reach += grow * .12, grow *= 1.35) { axis.push(reach); axis.unshift(-reach); }
  axis.push(far); axis.unshift(-far); const n = axis.length, id = new Int32Array(n * n).fill(-1);
  const add = (i, j) => { const k = j * n + i; if (id[k] < 0) { id[k] = m.pos.length / 3; const x = axis[i], z = axis[j]; m.pos.push(x * STEP, z * STEP, 0); m.uv0.push(x, z); m.uv1.push(0, 0); m.color.push(0, 0, 0, 1); } return id[k]; };
  for (let j = 0; j + 1 < n; j++) for (let i = 0; i + 1 < n; i++) {
    const x0 = axis[i], x1 = axis[i + 1], z0 = axis[j], z1 = axis[j + 1]; let low = Infinity;
    if (x0 > -half && x1 < half && z0 > -half && z1 < half) for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) low = Math.min(low, pack.at(x0 + (x1 - x0) * a / 4, z0 + (z1 - z0) * b / 4)); else low = -1;
    if (low < inland) quad(m, add(i, j), add(i + 1, j), add(i, j + 1), add(i + 1, j + 1));
  }
  return m;
}

function river(pack, line, { across, overlap }) {
  // uv0 is metres across and along, uv1 the flow direction, colour R how steep, G how near the edge, B how near the sea.
  const m = empty(), rows = line.length; let run = 0;
  const level = line.map(p => Math.max(p.y - .5, -.35)), slope = line.map((_, i) => { const a = Math.max(0, i - 2), b = Math.min(rows - 1, i + 2), l = Math.hypot(line[b].x - line[a].x, line[b].z - line[a].z) || 1; return Math.max(0, (level[a] - level[b]) / l); });
  for (let i = 0; i < rows; i++) {
    const p = line[i], a = line[Math.max(0, i - 1)], b = line[Math.min(rows - 1, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1, dx = (b.x - a.x) / l, dz = (b.z - a.z) / l; if (i) run += Math.hypot(p.x - line[i - 1].x, p.z - line[i - 1].z);
    const reach = [-1, 1].map(side => { let w = p.w; for (; w < p.w + 5; w += .5) if (pack.at(p.x - dz * side * w, p.z + dx * side * w) > level[i] + .12) break; return w + overlap; });
    for (let c = 0; c <= across; c++) { const t = c / across * 2 - 1, w = t * (t < 0 ? reach[0] : reach[1]); m.pos.push((p.x - dz * w) * STEP, (p.z + dx * w) * STEP, level[i] * STEP); m.uv0.push(w, run); m.uv1.push(dx, dz); m.color.push(Math.min(1, slope[i] * 5), Math.abs(t), 1 - Math.min(1, Math.max(0, level[i] + .35) / 1.2), 1); }
    if (i) for (let c = 0; c < across; c++) { const u = (i - 1) * (across + 1) + c; m.index.push(u, u + 1, u + across + 1, u + 1, u + across + 2, u + across + 1); }
  }
  return m;
}

export function waterMeshes(pack, config) {
  const out = { sea: sea(pack, config.sea) }; pack.world.rivers.forEach((line, i) => { out[`river_${i}`] = river(pack, line, config.river); }); return out;
}
