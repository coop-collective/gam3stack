// Voxel sections: caves, overhangs and arches cut into the height map where a rule asks for them. Outside a section the
// ground stays a cheap height map. `mesh` is "smooth" (surface nets) or "cubic".
import { clamp, makeNoise, mix, random, smooth, textKey } from './noise.mjs';
import { where } from './fields.mjs';

// The best entrance on the plan.
export function search(world, id, rule) {
  const { grid, fields, seed } = world, rand = random(seed, textKey(id));
  const fits = where(rule.where, world, id), radius = rule.radius ?? 4, length = rule.length ?? 60;
  const h = (x, z) => grid.sample(fields.height, x, z);
  let best = null;
  const stride = Math.max(6, grid.size / 340);
  for (let z = -grid.half + 120; z < grid.half - 120; z += stride) for (let x = -grid.half + 120; x < grid.half - 120; x += stride) {
    const s = fits(x, z); if (s < .2 || h(x, z) < 3) continue;
    const gx = h(x + 5, z) - h(x - 5, z), gz = h(x, z + 5) - h(x, z - 5), l = Math.hypot(gx, gz); if (l < 3) continue;
    const dx = gx / l, dz = gz / l, floor = h(x - dx * 7, z - dz * 7);
    // There must be enough rock over the whole passage.
    let roof = 1e9; for (let d = 14; d <= length * .8; d += 8) roof = Math.min(roof, h(x + dx * d, z + dz * d) - floor);
    const open = h(x, z) - floor, score = s * Math.min(roof - radius * 1.6, 24) + Math.min(open, 9) + rand() * 2 + (rule.facing ? -(dx * rule.facing[0] + dz * rule.facing[1]) * 14 : 0);
    if (roof < radius * 2.1 || fields.open[grid.index(x, z)] < 14 || fields.river[grid.index(x, z)] < 8) continue;
    if (!best || score > best.score) best = { score, x: x - dx * 7, z: z - dz * 7, dx, dz, floor };
  }
  return best;
}
// The section itself, cut into the finished ground around its entrance.
export function build(world, id, rule, best) {
  const { grid, fields, seed } = world, noise = makeNoise(seed, textKey(id)), radius = rule.radius ?? 4, length = rule.length ?? 60, cell = rule.cell ?? 1, h = (x, z) => grid.sample(fields.height, x, z);
  best.floor = h(best.x, best.z);
  const path = []; let a = Math.atan2(best.dx, best.dz), x = best.x, z = best.z, y = best.floor + radius * .62;
  for (let d = 0; d < length; d += 2.5) {
    const chamber = Math.exp(-(((d - length * .72) / (length * .16)) ** 2)) * (rule.chamber ?? 1.3);
    path.push({ x, y, z, r: radius * (.92 + noise.at(d / 13, 3.3) * .4 + chamber) });
    a += d > 12 ? noise.at(d / 19, 8.1) * .3 : 0; x += Math.sin(a) * 2.5; z += Math.cos(a) * 2.5; y += (rule.incline ?? -.03) * 2.5 + chamber * .12;
  }
  // Cut back to a rock face tall enough to hold the mouth.
  let face = 4; while (face < 22 && h(best.x + best.dx * face, best.z + best.dz * face) - best.floor < radius * 2.5) face += .5;
  const pad = radius * 2.6 + 6, snap = grid.cell * 2, lo = { x: Infinity, z: Infinity, y: Infinity }, hi = { x: -Infinity, z: -Infinity, y: -Infinity };
  for (const p of path) for (const k of ['x', 'z']) { lo[k] = Math.min(lo[k], Math.floor((p[k] - pad) / snap) * snap); hi[k] = Math.max(hi[k], Math.ceil((p[k] + pad) / snap) * snap); }
  for (let q = lo.z; q <= hi.z; q += grid.cell) for (let p = lo.x; p <= hi.x; p += grid.cell) { const v = h(p, q); lo.y = Math.min(lo.y, v); hi.y = Math.max(hi.y, v); }
  lo.y = Math.floor(Math.min(lo.y, ...path.map(p => p.y - p.r)) - 3); hi.y = Math.ceil(hi.y + 3);
  const rough = rule.roughness ?? .8;
  // Positive inside rock.
  const density = (px, py, pz) => {
    const ground = h(px, pz) - py; let cave = 1e9;
    for (const p of path) { const e = Math.hypot(px - p.x, (py - p.y) * 1.12, pz - p.z) - p.r; if (e < cave) cave = e; }
    if (cave < 6) cave += noise.at3(px / 5.5, pz / 5.5, py / 5.5) * rough * 2 + noise.at3(px / 2.1, pz / 2.1, py / 2.1) * rough * .5;
    const floor = path[0].y - radius * .62;
    const ax = px - best.x, az = pz - best.z, along = ax * best.dx + az * best.dz, side = Math.abs(ax * best.dz - az * best.dx), ragged = noise.at3(px / 4, pz / 4, py / 4) * 1.6;
    const cut = Math.max(along - face - (py - floor) * .16 + ragged, side - radius * 1.55 - (py - floor) * .22 + ragged, floor + .2 + noise.at(px / 6, pz / 6) * .4 - py, -8 - along);
    return Math.min(ground, cut, Math.max(cave, (floor - py) * .9 + noise.at(px / 6, pz / 6) * .5 - Math.hypot(px - path[0].x, pz - path[0].z) * -(rule.incline ?? -.03)));
  };
  const section = { id, box: { lo, hi }, entrance: { x: best.x, y: best.floor, z: best.z, angle: Math.atan2(best.dx, best.dz), face }, path, mesh: rule.mesh ?? 'smooth' };
  Object.assign(section, section.mesh === 'cubic' ? cubic(density, lo, hi, cell, h) : surfaceNets(density, lo, hi, cell, h));
  return section;
}

function surfaceNets(density, lo, hi, s, surface) {
  const nx = Math.round((hi.x - lo.x) / s) + 1, ny = Math.round((hi.y - lo.y) / s) + 1, nz = Math.round((hi.z - lo.z) / s) + 1;
  const D = new Float32Array(nx * ny * nz), at = (i, j, k) => (k * ny + j) * nx + i;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) D[at(i, j, k)] = density(lo.x + i * s, lo.y + j * s, lo.z + k * s);
  const vertex = new Int32Array(D.length).fill(-1), position = [], normal = [], depth = [], index = [];
  const corner = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]], edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0; const d = corner.map(([a, b, c], q) => { const v = D[at(i + a, j + b, k + c)]; if (v > 0) mask |= 1 << q; return v; });
    if (mask === 0 || mask === 255) continue;
    let x = 0, y = 0, z = 0, n = 0;
    for (const [a, b] of edges) if ((d[a] > 0) !== (d[b] > 0)) { const t = d[a] / (d[a] - d[b]); x += corner[a][0] + (corner[b][0] - corner[a][0]) * t; y += corner[a][1] + (corner[b][1] - corner[a][1]) * t; z += corner[a][2] + (corner[b][2] - corner[a][2]) * t; n++; }
    let px = lo.x + (i + x / n) * s, py = lo.y + (j + y / n) * s, pz = lo.z + (k + z / n) * s;
    // Snap the outer skin to the height map, so the section meets the terrain without a step.
    const top = surface(px, pz); if (Math.abs(top - py) < s * .55 && density(px, top - .02, pz) > -.05) py = top;
    const e = .35, g = [density(px - e, py, pz) - density(px + e, py, pz), density(px, py - e, pz) - density(px, py + e, pz), density(px, py, pz - e) - density(px, py, pz + e)], l = Math.hypot(...g) || 1;
    vertex[at(i, j, k)] = position.length / 3; position.push(px, py, pz); normal.push(g[0] / l, g[1] / l, g[2] / l); depth.push(Math.max(0, top - py));
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; flip ? index.push(a, c, b, a, d, c) : index.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const v = D[at(i, j, k)] > 0;
    if (v !== D[at(i + 1, j, k)] > 0) quad(vertex[at(i, j - 1, k - 1)], vertex[at(i, j, k - 1)], vertex[at(i, j, k)], vertex[at(i, j - 1, k)], !v);
    if (v !== D[at(i, j + 1, k)] > 0) quad(vertex[at(i - 1, j, k - 1)], vertex[at(i - 1, j, k)], vertex[at(i, j, k)], vertex[at(i, j, k - 1)], !v);
    if (v !== D[at(i, j, k + 1)] > 0) quad(vertex[at(i - 1, j - 1, k)], vertex[at(i, j - 1, k)], vertex[at(i, j, k)], vertex[at(i - 1, j, k)], !v);
  }
  return { position: new Float32Array(position), normal: new Float32Array(normal), depth: new Float32Array(depth), index: new Uint32Array(index) };
}
function cubic(density, lo, hi, s, surface) {
  const nx = Math.round((hi.x - lo.x) / s), ny = Math.round((hi.y - lo.y) / s), nz = Math.round((hi.z - lo.z) / s), full = new Uint8Array((nx + 2) * (ny + 2) * (nz + 2)), at = (i, j, k) => ((k + 1) * (ny + 2) + j + 1) * (nx + 2) + i + 1;
  for (let k = -1; k <= nz; k++) for (let j = -1; j <= ny; j++) for (let i = -1; i <= nx; i++) full[at(i, j, k)] = density(lo.x + (i + .5) * s, lo.y + (j + .5) * s, lo.z + (k + .5) * s) > 0 ? 1 : 0;
  const position = [], normal = [], depth = [], index = [];
  const sides = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (full[at(i, j, k)]) for (const [a, b, c] of sides) {
    if (full[at(i + a, j + b, k + c)]) continue;
    const u = a ? [0, 1, 0] : b ? [0, 0, 1] : [1, 0, 0], v = [b * u[2] - c * u[1], c * u[0] - a * u[2], a * u[1] - b * u[0]], base = position.length / 3;
    for (const [p, q] of [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]]) { const x = lo.x + (i + .5 + a / 2 + u[0] * p + v[0] * q) * s, y = lo.y + (j + .5 + b / 2 + u[1] * p + v[1] * q) * s, z = lo.z + (k + .5 + c / 2 + u[2] * p + v[2] * q) * s; position.push(x, y, z); normal.push(a, b, c); depth.push(Math.max(0, surface(x, z) - y - 1)); }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { position: new Float32Array(position), normal: new Float32Array(normal), depth: new Float32Array(depth), index: new Uint32Array(index) };
}
