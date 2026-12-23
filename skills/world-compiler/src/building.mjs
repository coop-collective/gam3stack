// A house grammar. Returns plain vertex arrays per material, so any engine can use it.
import { random } from './noise.mjs';

export class Shapes {
  constructor() { this.parts = new Map(); this.tint = [1, 1, 1]; this.frame(0, 0, 0, 0); }
  frame(x, y, z, angle) { this.o = [x, y, z]; this.c = Math.cos(angle); this.s = Math.sin(angle); }
  part(material) {
    let p = this.parts.get(material);
    if (!p) this.parts.set(material, p = { position: [], normal: [], uv: [], color: [], index: [] });
    return p;
  }
  // Corners run counter-clockwise seen from outside. UVs are metres along the first edge and up the last.
  face(material, points, uvs) {
    const p = this.part(material), base = p.position.length / 3, [a, b, c] = points, last = points.at(-1);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [last[0] - a[0], last[1] - a[1], last[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...n) || 1; n = n.map(q => q / l);
    const ul = Math.hypot(...u) || 1, U = u.map(q => q / ul), V = [n[1] * U[2] - n[2] * U[1], n[2] * U[0] - n[0] * U[2], n[0] * U[1] - n[1] * U[0]];
    points.forEach((q, i) => {
      p.position.push(this.o[0] + q[0] * this.c + q[2] * this.s, this.o[1] + q[1], this.o[2] - q[0] * this.s + q[2] * this.c);
      p.normal.push(n[0] * this.c + n[2] * this.s, n[1], -n[0] * this.s + n[2] * this.c);
      const d = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
      const flat = Math.abs(n[1]) < .5;
      uvs ? p.uv.push(...uvs[i]) : p.uv.push(d[0] * U[0] + d[1] * U[1] + d[2] * U[2] + a[0] + a[2], flat ? q[1] : d[0] * V[0] + d[1] * V[1] + d[2] * V[2]);
      p.color.push(...this.tint);
    });
    for (let i = 2; i < points.length; i++) p.index.push(base, base + i - 1, base + i);
  }
  box(material, x0, y0, z0, x1, y1, z1, skip = '') {
    const f = (k, ...pts) => { if (!skip.includes(k)) this.face(material, pts); };
    f('f', [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); f('b', [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    f('r', [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); f('l', [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    f('t', [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]); f('d', [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  }
}
const paints = [[1, .97, .9], [1, .93, .8], [.98, .86, .7], [.95, .9, .84], [1, .9, .82], [.88, .9, .88], [.96, .82, .72]];
const woods = [[.75, .62, .5], [.5, .42, .36], [.38, .5, .5], [.55, .32, .26], [.42, .48, .36]];

// One wall seen from outside: `along` maps (u, height, out) to local space.
function openings(s, along, length, floor, height, rand, { door, shutters, wood, light }) {
  const count = Math.max(1, Math.floor((length - .8) / 2.3)), gap = length / count;
  const bar = (m, u0, y0, u1, y1, o0, o1) => {
    const P = (u, y, o) => along(u, y, o);
    s.face(m, [P(u0, y0, o1), P(u1, y0, o1), P(u1, y1, o1), P(u0, y1, o1)]);
    s.face(m, [P(u0, y1, o1), P(u1, y1, o1), P(u1, y1, o0), P(u0, y1, o0)]); s.face(m, [P(u0, y0, o0), P(u1, y0, o0), P(u1, y0, o1), P(u0, y0, o1)]);
    s.face(m, [P(u0, y0, o0), P(u0, y0, o1), P(u0, y1, o1), P(u0, y1, o0)]); s.face(m, [P(u1, y0, o1), P(u1, y0, o0), P(u1, y1, o0), P(u1, y1, o1)]);
  };
  for (let i = 0; i < count; i++) {
    const u = -length / 2 + gap * (i + .5), here = door && i === Math.floor(count / 2);
    if (here) {
      s.tint = [1, 1, 1]; bar('stone', u - .82, floor - .02, u + .82, floor + 2.42, 0, .1);
      s.tint = wood; bar('planks', u - .55, floor + .02, u + .55, floor + 2.12, 0, .13);
      s.tint = [1, 1, 1]; bar('stone', u - .95, floor - .5, u + .95, floor + .02, 0, .75); bar('stone', u - .8, floor - .7, u + .8, floor - .16, .7, 1.15);
      continue;
    }
    if (rand() < .14) continue;
    const w = .42, y0 = floor + .95, y1 = y0 + Math.min(1.25, height - 1.45);
    s.tint = [1, 1, 1]; bar(rand() < light ? 'lamp' : 'glass', u - w, y0, u + w, y1, 0, .025);
    s.tint = [.8, .72, .62];
    bar('timber', u - w - .09, y0 - .09, u - w, y1 + .09, 0, .1); bar('timber', u + w, y0 - .09, u + w + .09, y1 + .09, 0, .1);
    bar('timber', u - w, y1, u + w, y1 + .1, 0, .1); bar('stone', u - w - .16, y0 - .15, u + w + .16, y0, 0, .17);
    bar('timber', u - .025, y0, u + .025, y1, 0, .055); bar('timber', u - w, (y0 + y1) / 2 - .025, u + w, (y0 + y1) / 2 + .025, 0, .055);
    if (shutters) { s.tint = wood; bar('planks', u - w - .58, y0 - .03, u - w - .1, y1 + .03, 0, .07); bar('planks', u + w + .1, y0 - .03, u + w + .58, y1 + .03, 0, .07); }
  }
}

function roof(s, material, w, d, y, pitch, eave, along, ruin) {
  // `along` true: ridge runs across the frontage. Work in (a: ridge axis, b: slope axis).
  const A = (along ? w : d) / 2 + eave * .7, B = (along ? d : w) / 2, rise = B * pitch, drop = eave * pitch, t = .2;
  const P = (a, q, b) => along ? [a, q, b] : [b, q, -a];
  const len = Math.hypot(B + eave, rise + drop);
  for (const side of ruin ? [1] : [1, -1]) {
    const e = (B + eave) * side, a0 = -A * side, a1 = A * side;
    const low0 = P(a0, y - drop + t, e), low1 = P(a1, y - drop + t, e), top1 = P(a1, y + rise + t, 0), top0 = P(a0, y + rise + t, 0);
    s.face(material, [low0, low1, top1, top0], [[a0 * side, 0], [a1 * side, 0], [a1 * side, len], [a0 * side, len]]);
    const u = (p) => [p[0], p[1] - t, p[2]];
    s.face('timber', [u(top0), u(top1), u(low1), u(low0)]); s.face('timber', [u(low0), u(low1), low1, low0]);
    s.face('timber', [u(low1), u(top1), top1, low1]); s.face('timber', [u(top0), u(low0), low0, top0]);
  }
  if (!ruin) { const r = .13; const a = P(-A, y + rise + t - .06, -r), b = P(A, y + rise + t + .12, r); s.box(material, Math.min(a[0], b[0]), a[1], Math.min(a[2], b[2]), Math.max(a[0], b[0]), b[1], Math.max(a[2], b[2])); }
  return rise;
}

export function house(s, b, style, detail = true) {
  const rand = random(b.seed, 3), { w, d } = b, x = w / 2, z = d / 2, first = 2.9, upper = 2.6;
  const storeys = b.state === 'ruin' ? 1 : b.storeys, lower = rand.pick(style.lower), wall = rand.pick(style.upper), top = rand.pick(style.roof), wood = rand.pick(woods), paint = rand.pick(paints);
  s.frame(b.x, b.y, b.z, b.angle);
  s.tint = [1, 1, 1]; s.box('rubble', -x - .12, b.low - b.y, -z - .12, x + .12, .02, z + .12, 'd');
  if (b.state === 'ruin') {
    // Broken walls of uneven height and one surviving slope of roof.
    const n = 4;
    for (const [ax, az, bx, bz] of [[-x, z, x, z], [x, z, x, -z], [x, -z, -x, -z], [-x, -z, -x, z]]) for (let i = 0; i < n; i++) {
      const h = .5 + rand() * 2.5, p = i / n, q = (i + 1) / n, x0 = ax + (bx - ax) * p, z0 = az + (bz - az) * p, x1 = ax + (bx - ax) * q, z1 = az + (bz - az) * q, t = .22;
      s.box(lower, Math.min(x0, x1) - t, 0, Math.min(z0, z1) - t, Math.max(x0, x1) + t, h, Math.max(z0, z1) + t, 'd');
    }
    s.tint = [.5, .45, .4]; for (let i = 0; i < 4; i++) { const u = rand.range(-x, x), v = rand.range(-z, z); s.box('timber', u, .02, v, u + rand.range(1, 2.6), .22, v + .2); }
    return;
  }
  const levels = b.state === 'building' ? Math.max(.25, b.progress * 1.25) * storeys : storeys, total = first + (storeys - 1) * upper;
  if (b.state === 'building') {
    // Walls rise first, then the frame, inside scaffolding.
    const h = Math.min(total, total * Math.min(1, b.progress * 1.3));
    s.box(lower, -x, 0, -z, x, Math.min(first, h), z, 'd');
    s.tint = [1, .86, .66];
    if (h > first) for (let u = -x; u <= x + .01; u += w / 4) for (const v of [-z, z]) s.box('timber', u - .09, first, v - .09, u + .09, total, v + .09);
    for (let y = 1.9; y < h + 1.5; y += 1.9) { s.box('planks', -x - 1.1, y, z + .35, x + 1.1, y + .07, z + 1.2); s.box('planks', x + .35, y, -z, x + 1.2, y + .07, z + 1.2); }
    for (let u = -x - 1; u <= x + 1.05; u += (w + 2) / 4) s.box('timber', u - .05, b.low - b.y, z + 1.1, u + .05, h + 1.7, z + 1.2);
    for (let v = -z; v <= z; v += d / 3) s.box('timber', x + 1.1, b.low - b.y, v - .05, x + 1.2, h + 1.7, v + .05);
    s.box('planks', -x - 2.6, 0, -1, -x - 1.1, .5, 1.6);
    return;
  }
  const jut = storeys > 1 && rand() < style.jetty ? .38 : 0, half = rand() < style.halfTimber, along = d > w * 1.15 ? rand() < .25 : rand() < .7;
  const lamp = style.lamps ?? .12;
  for (let f = 0; f < storeys; f++) {
    const y0 = f ? first + (f - 1) * upper : 0, h = f ? upper : first, out = f ? jut : 0, m = f || rand() < style.plasterBase ? wall : lower;
    s.tint = m === lower || m === 'planks' ? [1, 1, 1] : paint;
    s.box(m, -x, y0, -z, x, y0 + h, z + out, 'td');
    if (out) { s.tint = [.7, .6, .5]; s.box('timber', -x - .04, y0 - .16, z, x + .04, y0 + .06, z + out + .05); for (let u = -x + .3; u < x; u += 1.3) s.box('timber', u, y0 - .42, z, u + .16, y0 - .1, z + out); }
    if (!detail) continue;
    const opts = { shutters: rand() < style.shutters, wood, light: lamp };
    openings(s, (u, y, o) => [u, y, z + out + o], w, y0 + .06, h, rand, { ...opts, door: !f });
    openings(s, (u, y, o) => [-u, y, -z - o], w, y0 + .06, h, rand, opts);
    openings(s, (u, y, o) => [x + o, y, -u], d, y0 + .06, h, rand, opts);
    openings(s, (u, y, o) => [-x - o, y, u], d, y0 + .06, h, rand, opts);
    if (half && f) {
      s.tint = [.42, .34, .28]; const t = .06, zf = z + out;
      for (const v of [zf, -z - t]) {
        for (let u = -x; u < x + .1; u += w / Math.round(w / 1.7)) s.box('timber', u - .09, y0, v, u + .09, y0 + h, v + t);
        for (const q of [y0, y0 + h - .2]) s.box('timber', -x, q, v, x, q + .2, v + t);
      }
      for (const u of [x, -x - t]) { for (const v of [-z, -z / 3, z / 3, zf]) s.box('timber', u, y0, v - .09, u + t, y0 + h, v + .09); for (const q of [y0, y0 + h - .2]) s.box('timber', u, q, -z, u + t, q + .2, zf); }
    }
  }
  s.tint = [1, 1, 1];
  const pitch = top === 'thatch' ? 1.05 : rand.range(.72, .98), depth = d + jut;
  s.frame(b.x + Math.sin(b.angle) * jut / 2, b.y, b.z + Math.cos(b.angle) * jut / 2, b.angle);
  const zz = depth / 2, rise = (along ? zz : x) * pitch;
  s.tint = wall === 'planks' ? [1, 1, 1] : paint;
  if (along) { s.face(wall, [[x, total, zz], [x, total, -zz], [x, total + rise, 0]]); s.face(wall, [[-x, total, -zz], [-x, total, zz], [-x, total + rise, 0]]); }
  else { s.face(wall, [[-x, total, zz], [x, total, zz], [0, total + rise, zz]]); s.face(wall, [[x, total, -zz], [-x, total, -zz], [0, total + rise, -zz]]); }
  const shade = .82 + rand() * .3; s.tint = [shade, shade * rand.range(.94, 1.02), shade * rand.range(.9, 1.02)];
  roof(s, top, w, depth, total, pitch, .5, along);
  s.tint = [1, 1, 1];
  if (rand() < .85) { const u = along ? rand.range(-x * .7, x * .7) : rand.range(-.5, .5) * x, v = along ? rand.range(-.4, .2) * zz : rand.range(-zz * .7, zz * .3); s.box(rand() < .5 ? 'stone' : 'rubble', u - .42, total, v - .42, u + .42, total + rise + .95, v + .42, 'd'); s.box('stone', u - .52, total + rise + .8, v - .52, u + .52, total + rise + 1, v + .52); }
  if (along && w > 7.5 && rand() < .5 && detail) {
    // A dormer over the street.
    const u = rand.range(-.25, .25) * w, dy = total + rise * .22, dz = zz * .72;
    s.tint = paint; s.box(wall, u - .8, dy, dz - 2, u + .8, dy + 1.35, dz, 'd'); s.tint = [1, 1, 1]; s.box('glass', u - .4, dy + .35, dz, u + .4, dy + 1.15, dz + .03);
    s.tint = [shade, shade, shade]; const h = dy + 1.35;
    s.face(top, [[u + 1.05, h - .12, dz + .3], [u + 1.05, h - .12, dz - 2.4], [u, h + .85, dz - 2.4], [u, h + .85, dz + .3]]); s.face(top, [[u - 1.05, h - .12, dz - 2.4], [u - 1.05, h - .12, dz + .3], [u, h + .85, dz + .3], [u, h + .85, dz - 2.4]]);
    s.tint = paint; s.face(wall, [[u - .8, h, dz], [u + .8, h, dz], [u, h + .72, dz]]);
  }
}

export function church(s, b, style) {
  const { w, d } = b, x = w / 2, z = d / 2, tower = 5.4, high = 17, wallH = 6.2, stone = style.lower[0];
  s.frame(b.x, b.y, b.z, b.angle); s.tint = [1, 1, 1];
  s.box('rubble', -x - .2, b.low - b.y, -z - .2, x + .2, .02, z + .2, 'd');
  s.box(stone, -x, 0, -z, x, wallH, z - tower + .4, 'td');
  for (let v = -z + 1.6; v < z - tower; v += 3.1) for (const side of [1, -1]) {
    const u = side * x; s.box('stone', u - .35, b.low - b.y, v + 1.2, u + .35, wallH - .9, v + 1.9);
    s.box('stone', u - .06, 1.5, v - .62, u + .06, 5, v + .62); s.box('glass', u - .08, 1.7, v - .42, u + .08, 4.8, v + .42);
  }
  const bottom = -z, front = z - tower + .4, c = (bottom + front) / 2; s.frame(b.x + Math.sin(b.angle) * c, b.y, b.z + Math.cos(b.angle) * c, b.angle);
  const rise = x * 1.15; s.face(stone, [[x, wallH, bottom - c], [-x, wallH, bottom - c], [0, wallH + rise, bottom - c]]); s.face(stone, [[-x, wallH, front - c], [x, wallH, front - c], [0, wallH + rise, front - c]]);
  roof(s, style.roof[0], w, front - bottom, wallH, 1.15, .45, false);
  s.frame(b.x + Math.sin(b.angle) * (z - tower / 2), b.y, b.z + Math.cos(b.angle) * (z - tower / 2), b.angle);
  const t = tower / 2; s.box(stone, -t, b.low - b.y, -t, t, high, t, 'd');
  for (const y of [6.4, 12, high - .25]) s.box('stone', -t - .18, y, -t - .18, t + .18, y + .3, t + .18);
  for (const [u, v] of [[-t, -t], [t, -t], [-t, t], [t, t]]) s.box('stone', u - .4, b.low - b.y, v - .4, u + .4, 11.5, v + .4);
  for (const y of [8, 13.2]) { s.box('glass', -.55, y, -t - .06, .55, y + 2.5, t + .06); s.box('glass', -t - .06, y, -.55, t + .06, y + 2.5, .55); }
  s.tint = [.55, .4, .3]; s.box('planks', -1.05, 0, t, 1.05, 3, t + .14); s.tint = [1, 1, 1]; s.box('stone', -1.4, 3, t, 1.4, 3.35, t + .25); s.box('stone', -1.8, -.6, t, 1.8, .05, t + 1.4);
  const e = t + .5, top = high + 7.5, m = style.roof[0];
  for (const [p, q] of [[[-e, e], [e, e]], [[e, e], [e, -e]], [[e, -e], [-e, -e]], [[-e, -e], [-e, e]]]) s.face(m, [[p[0], high, p[1]], [q[0], high, q[1]], [0, top, 0]]);
  s.box('timber', -.06, top - .3, -.06, .06, top + 1.5, .06); s.box('timber', -.45, top + .8, -.06, .45, top + .95, .06);
}
export function watchtower(s, b) {
  const rand = random(b.seed, 9), n = 14, r = b.r ?? 3.6; s.frame(b.x, b.y, b.z, 0); s.tint = [1, 1, 1];
  const ring = (y0, y1, r0, r1, cut) => { for (let i = 0; i < n; i++) { if (cut && cut(i)) continue; const a = i / n * 6.2832, c = (i + 1) / n * 6.2832; const P = (q, R, y) => [Math.sin(q) * R, y, Math.cos(q) * R];
    s.face('stone', [P(a, r0, y0), P(c, r0, y0), P(c, r1, y1), P(a, r1, y1)], [[i * 1.6, y0], [i * 1.6 + 1.6, y0], [i * 1.6 + 1.6, y1], [i * 1.6, y1]]); s.face('stone', [P(c, r0 - .7, y0), P(a, r0 - .7, y0), P(a, r1 - .7, y1), P(c, r1 - .7, y1)]); s.face('stone', [P(a, r1, y1), P(c, r1, y1), P(c, r1 - .7, y1), P(a, r1 - .7, y1)]); } };
  ring(-4, 0, r + .7, r + .5); ring(0, 2.6, r + .3, r + .15, i => i === 0); ring(2.6, 8, r + .15, r); ring(8, 8.5, r + .5, r + .5); ring(8.5, 9.4, r + .45, r + .45);
  for (let i = 0; i < n; i++) if (i % 2 && rand() < .8) { const a = (i + .5) / n * 6.2832, x = Math.sin(a) * (r + .1), z = Math.cos(a) * (r + .1); s.box('stone', x - .4, 9.4, z - .4, x + .4, 10.3, z + .4); }
  for (let i = 0; i < 12; i++) { const a = rand() * 6.28, R = r + 1.5 + rand() * 5, q = .3 + rand() * .5; s.box('stone', Math.sin(a) * R, -.5, Math.cos(a) * R, Math.sin(a) * R + q, q * .6, Math.cos(a) * R + q * 1.3); }
}
export function bridge(s, { line, width }) {
  s.frame(0, 0, 0, 0); s.tint = [1, 1, 1]; const h = width / 2;
  const side = line.map((p, i) => { const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1; return [-(b.z - a.z) / l, (b.x - a.x) / l]; });
  const P = (i, o, y) => [line[i].x + side[i][0] * o, line[i].y + y, line[i].z + side[i][1] * o]; let run = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const l = Math.hypot(line[i + 1].x - line[i].x, line[i + 1].z - line[i].z), arch = (q) => -.55 - 1.9 * Math.pow(Math.abs(q / (line.length - 1) * 2 - 1), 2.2);
    s.face('stone', [P(i, h, .05), P(i + 1, h, .05), P(i + 1, -h, .05), P(i, -h, .05)]);
    for (const o of [1, -1]) {
      const q = o > 0 ? [i, i + 1] : [i + 1, i], a = o * (h + .35), c = o * h;
      s.face('stone', [P(q[1], a, arch(q[1])), P(q[0], a, arch(q[0])), P(q[0], a, 1), P(q[1], a, 1)]); s.face('stone', [P(q[0], c, .05), P(q[1], c, .05), P(q[1], c, 1), P(q[0], c, 1)]); s.face('stone', [P(q[1], a, 1), P(q[0], a, 1), P(q[0], c, 1), P(q[1], c, 1)]);
    }
    s.face('stone', [P(i, -h - .35, arch(i)), P(i + 1, -h - .35, arch(i + 1)), P(i + 1, h + .35, arch(i + 1)), P(i, h + .35, arch(i))]); run += l;
  }
}
export function well(s, x, y, z) {
  s.frame(x, y, z, .4); s.tint = [1, 1, 1];
  for (let i = 0; i < 10; i++) { const a = i / 10 * 6.2832, c = (i + 1) / 10 * 6.2832, P = (q, r, h) => [Math.sin(q) * r, h, Math.cos(q) * r]; s.face('stone', [P(a, 1.1, -.6), P(c, 1.1, -.6), P(c, 1.1, .95), P(a, 1.1, .95)]); s.face('stone', [P(a, 1.1, .95), P(c, 1.1, .95), P(c, .75, .95), P(a, .75, .95)]); s.face('stone', [P(c, .75, -.3), P(a, .75, -.3), P(a, .75, .95), P(c, .75, .95)]); }
  s.tint = [.7, .58, .46]; for (const u of [-1, 1]) s.box('timber', u - .08, 0, -.08, u + .08, 2.5, .08); s.box('timber', -1, 1.9, -.06, 1, 2.02, .06); s.tint = [1, 1, 1]; s.frame(x, y, z, .4); roof(s, 'tiles', 2.2, 1.7, 2.4, .8, .15, true);
}
// The things people leave outside: stalls on the square, garden fences, firewood, barrels and lamp posts.
function furnish(s, town, buildings, ground) {
  const { square } = town, wood = [[.8, .68, .54], [.62, .5, .4], [.9, .8, .66]], clear = (x, z, r) => !buildings.some(b => Math.hypot(b.x - x, b.z - z) < r + Math.min(b.w, b.d) / 2);
  const barrel = (x, z, r = .34, h = .95) => { s.frame(x, ground(x, z), z, 0); s.tint = [.72, .56, .42]; for (let i = 0; i < 9; i++) { const a = i / 9 * 6.2832, c = (i + 1) / 9 * 6.2832, P = (q, R, y) => [Math.sin(q) * R, y, Math.cos(q) * R]; s.face('planks', [P(a, r * .84, 0), P(c, r * .84, 0), P(c, r, h / 2), P(a, r, h / 2)]); s.face('planks', [P(a, r, h / 2), P(c, r, h / 2), P(c, r * .84, h), P(a, r * .84, h)]); s.face('planks', [P(a, r * .8, h - .04), P(c, r * .8, h - .04), [0, h - .04, 0]]); } };
  const rand = random(town.plots.length + 17, 31), stalls = Math.min(7, Math.floor(buildings.length / 6));
  for (let i = 0; i < stalls; i++) {
    const a = i / stalls * 6.2832 + .3, x = square.x + Math.sin(a) * square.radius * .66, z = square.z + Math.cos(a) * square.radius * .66; if (!clear(x, z, 2)) continue;
    s.frame(x, ground(x, z), z, a + Math.PI); s.tint = rand.pick(wood);
    for (const u of [-1.3, 1.3]) for (const v of [-.8, .8]) s.box('timber', u - .06, -.3, v - .06, u + .06, v < 0 ? 2.5 : 2.1, v + .06);
    s.box('planks', -1.3, .8, .1, 1.3, .9, .85); s.box('planks', -1.3, .2, .76, 1.3, .8, .82); s.tint = rand.pick([[1.5, .5, .38], [.6, .85, 1.1], [1.5, 1.25, .7], [.75, 1.05, .6]]);
    s.face('limewash', [[-1.6, 1.98, 1.25], [1.6, 1.98, 1.25], [1.6, 2.62, -1], [-1.6, 2.62, -1]]);
    for (let c = 0; c < 4; c++) { s.tint = rand.pick([[1.3, .55, .3], [.7, 1, .4], [1.4, 1.1, .4]]); s.box('thatch', -1.15 + c * .6, .9, .22, -.7 + c * .6, 1.08, .7); }
    const side = rand() < .5 ? 1.9 : -1.9; barrel(x + Math.cos(a) * side, z - Math.sin(a) * side);
  }
  for (const b of buildings) {
    if (b.state !== 'whole' || b.kind !== 'house') continue; const r = random(b.seed, 8), at = (u, v) => [b.x + Math.cos(b.angle) * u + Math.sin(b.angle) * v, b.z - Math.sin(b.angle) * u + Math.cos(b.angle) * v];
    const free = (u, v, gap) => { const [x, z] = at(u, v); return !buildings.some(o => { if (o === b) return false; const dx = x - o.x, dz = z - o.z; return Math.abs(dx * Math.cos(o.angle) - dz * Math.sin(o.angle)) < o.w / 2 + gap && Math.abs(dx * Math.sin(o.angle) + dz * Math.cos(o.angle)) < o.d / 2 + gap; }) && !town.streets.some(t => t.line.some(p => Math.hypot(p.x - x, p.z - z) < t.width / 2 + gap + 1.5)); };
    if (r() < .5) { const u = (r() < .5 ? -1 : 1) * (b.w / 2 - .7), [x, z] = at(u, b.d / 2 + .5); barrel(x, z, r.range(.28, .38), r.range(.8, 1)); if (r() < .4) { const [x2, z2] = at(u * .82, b.d / 2 + .55); barrel(x2, z2, .3, .8); } }
    if (r() < .4 && free(b.w / 2 + .5, 0, .4)) { const [x, z] = at(b.w / 2 + .5, 0); s.frame(x, ground(x, z), z, b.angle); s.tint = [.9, .72, .52]; for (let j = 0; j < 4; j++) for (let i = 0; i < 3; i++) s.box('timber', -.35 + (j % 2) * .06, j * .24, -1.4 + i * .95, .35, j * .24 + .22, -.5 + i * .95); }
    // A fenced garden behind houses that have the room.
    if (r() < .6) {
      const depth = r.range(5, 9), w = b.w / 2 + r.range(0, 1.5), run = [[-w, -b.d / 2], [-w, -b.d / 2 - depth], [w, -b.d / 2 - depth], [w, -b.d / 2]]; s.tint = r.pick(wood);
      for (let i = 0; i < 3; i++) { const [a0, a1] = [run[i], run[i + 1]], n = Math.max(1, Math.round(Math.hypot(a1[0] - a0[0], a1[1] - a0[1]) / 1.9));
        for (let j = 0; j < n; j++) { const p = [a0[0] + (a1[0] - a0[0]) * j / n, a0[1] + (a1[1] - a0[1]) * j / n], q = [a0[0] + (a1[0] - a0[0]) * (j + 1) / n, a0[1] + (a1[1] - a0[1]) * (j + 1) / n]; if (!free(...p, .5) || !free(...q, .5)) continue;
          const [x, z] = at(...p), [x2, z2] = at(...q), y = ground(x, z), rise = ground(x2, z2) - y, l = Math.hypot(x2 - x, z2 - z); s.frame(x, y, z, Math.atan2(-(z2 - z), x2 - x)); s.box('timber', -.06, -.3, -.06, .06, 1.12, .06);
          for (const h of [.42, .86]) { const P = (u, v, d) => [u * l, h + v + rise * u, d]; for (const d of [.04, -.04]) s.face('timber', d > 0 ? [P(0, 0, d), P(1, 0, d), P(1, .12, d), P(0, .12, d)] : [P(1, 0, d), P(0, 0, d), P(0, .12, d), P(1, .12, d)]); s.face('timber', [P(0, .12, .04), P(1, .12, .04), P(1, .12, -.04), P(0, .12, -.04)]); } } }
    }
  }
  for (const t of town.streets.filter(t => t.main)) for (let i = 3; i < t.line.length - 1; i += 6) {
    const p = t.line[i], q = t.line[i + 1], l = Math.hypot(q.x - p.x, q.z - p.z) || 1, x = p.x - (q.z - p.z) / l * (t.width / 2 - .2), z = p.z + (q.x - p.x) / l * (t.width / 2 - .2); if (!buildings.some(b => Math.hypot(b.x - x, b.z - z) < 14) || !clear(x, z, .9)) continue;
    s.frame(x, ground(x, z), z, Math.atan2(q.x - p.x, q.z - p.z)); s.tint = [.5, .42, .36]; s.box('timber', -.07, -.3, -.07, .07, 3, .07); s.box('timber', -.04, 2.85, -.04, .62, 2.95, .04); s.tint = [1, 1, 1]; s.box('lamp', .4, 2.46, -.11, .62, 2.78, .11); s.tint = [.3, .28, .26]; s.box('timber', .36, 2.78, -.15, .66, 2.85, .15);
  }
}
export function buildTown(town, buildings, ground, detail = true) {
  const s = new Shapes();
  if (detail) furnish(s, town, buildings, ground);
  for (const b of buildings) b.kind === 'church' && b.state === 'whole' ? church(s, b, town.style) : house(s, b, town.style, detail);
  return s;
}
