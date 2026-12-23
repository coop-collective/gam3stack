// Seeded noise and random numbers. Everything is a pure function of (seed, channel, position), so any tile can be
// generated alone, in any order, on any machine.
export function hash(...values) {
  let h = 0x811c9dc5;
  for (const v of values) {
    h = Math.imul(h ^ (v | 0), 0x01000193); h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  }
  h = Math.imul(h ^ (h >>> 15), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}
export const textKey = (text) => { let h = 7; for (const c of String(text)) h = Math.imul(h, 31) + c.codePointAt(0) | 0; return h; };
export function random(...key) {
  let state = hash(...key);
  const next = () => {
    state = state + 0x6d2b79f5 | 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  next.range = (a, b) => a + (b - a) * next();
  next.pick = (list) => list[Math.floor(next() * list.length)];
  return next;
}
export const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
export const mix = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { if (a === b) return v < a ? 0 : 1; const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

const grads = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8) * 1.42, Math.sin(i * Math.PI / 8) * 1.42]);
export function makeNoise(seed, channel = 0) {
  const p = new Uint8Array(512), rand = random(seed, channel, 911);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  p.copyWithin(256, 0, 256);
  const at = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, X = xi & 255, Y = yi & 255;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = grads[p[p[X] + Y] & 15], b = grads[p[p[X + 1] + Y] & 15], c = grads[p[p[X] + Y + 1] & 15], d = grads[p[p[X + 1] + Y + 1] & 15];
    const top = a[0] * fx + a[1] * fy, right = b[0] * (fx - 1) + b[1] * fy, low = c[0] * fx + c[1] * (fy - 1), far = d[0] * (fx - 1) + d[1] * (fy - 1);
    return top + (right - top) * u + (low + (far - low) * u - top - (right - top) * u) * v;
  };
  const at3 = (x, y, z) => {
    const zi = Math.floor(z), f = z - zi, t = f * f * (3 - 2 * f);
    return mix(at(x + zi * 37.13, y - zi * 17.7), at(x + (zi + 1) * 37.13, y - (zi + 1) * 17.7), t);
  };
  const fbm = (x, y, octaves = 5, gain = .5, lacunarity = 2.03) => {
    let sum = 0, amp = 1, total = 0;
    for (let i = 0; i < octaves; i++) { sum += at(x, y) * amp; total += amp; amp *= gain; const nx = x * lacunarity * .8 - y * lacunarity * .6 + 19.1; y = x * lacunarity * .6 + y * lacunarity * .8 - 7.3; x = nx; }
    return sum / total;
  };
  const ridged = (x, y, octaves = 5, gain = .5, lacunarity = 2.03) => {
    let sum = 0, amp = 1, total = 0, weight = 1;
    for (let i = 0; i < octaves; i++) {
      let r = 1 - Math.abs(at(x, y)) * 1.55; r = r > 0 ? r * r : 0;
      sum += r * amp * weight; total += amp; weight = clamp(r * 1.7); amp *= gain;
      const nx = x * lacunarity * .8 - y * lacunarity * .6 + 19.1; y = x * lacunarity * .6 + y * lacunarity * .8 - 7.3; x = nx;
    }
    return sum / total;
  };
  return { at, at3, fbm, ridged };
}
