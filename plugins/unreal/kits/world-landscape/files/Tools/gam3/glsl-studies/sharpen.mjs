// Unsharp mask for heightfields and 8-bit images. The terrain studies model sharp
// crests (dune slip faces, badland rills). Sampling onto a grid softens them; this
// recovers edge contrast. The same kernel sharpens a game capture PNG.

function idx(x, y, w) { return y * w + x; }

function blur3(data, w, h, ch = 1) {
  const out = new Float64Array(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < ch; c++) {
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            s += data[(yy * w + xx) * ch + c];
            n++;
          }
        }
        out[(y * w + x) * ch + c] = s / n;
      }
    }
  }
  return out;
}

/** amount 0 = identity. 0.35 is a useful default for sampled heightfields. */
export function unsharp(data, w, h, amount, ch = 1) {
  if (!(amount > 0)) return Float64Array.from(data);
  const blurred = blur3(data, w, h, ch);
  const out = new Float64Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] + amount * (data[i] - blurred[i]);
  return out;
}

export function meanAbsGradient(data, w, h) {
  let s = 0, n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w - 1; x++) {
      s += Math.abs(data[idx(x + 1, y, w)] - data[idx(x, y, w)]);
      n++;
    }
  }
  return n ? s / n : 0;
}

export { idx };
