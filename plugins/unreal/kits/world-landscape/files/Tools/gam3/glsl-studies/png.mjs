// Minimal 8-bit PNG reader/writer. Node's zlib only; no dependencies.
import zlib from 'node:zlib';

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function chunk(type, data) {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crcBuf = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(crcBuf) >>> 0);
  return Buffer.concat([len, crcBuf, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function writePng({ width, height, channels, data }) {
  if (![1, 2, 3, 4].includes(channels)) throw new Error(`png channels ${channels}`);
  if (data.length !== width * height * channels) throw new Error('png data length');
  const color = channels === 1 ? 0 : channels === 2 ? 4 : channels === 3 ? 2 : 6;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = color; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < stride; x++) raw[y * (stride + 1) + 1 + x] = data[y * stride + x] & 255;
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

export function readPng(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.compare(SIG, 0, 8, 0, 8) !== 0) throw new Error('not a PNG');
  let i = 8;
  const chunks = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i); i += 4;
    const type = buf.slice(i, i + 4).toString('binary'); i += 4;
    const data = buf.slice(i, i + len); i += len;
    i += 4; // crc
    chunks.push({ type, data });
    if (type === 'IEND') break;
  }
  const ihdr = chunks.find((c) => c.type === 'IHDR');
  if (!ihdr) throw new Error('PNG missing IHDR');
  const width = ihdr.data.readUInt32BE(0);
  const height = ihdr.data.readUInt32BE(4);
  const bit = ihdr.data[8], color = ihdr.data[9], interlace = ihdr.data[12];
  if (bit !== 8) throw new Error(`PNG bit depth ${bit} (need 8)`);
  if (interlace) throw new Error('interlaced PNG is not supported');
  const channels = color === 0 ? 1 : color === 2 ? 3 : color === 4 ? 2 : color === 6 ? 4 : 0;
  if (!channels) throw new Error(`PNG color type ${color}`);
  const compressed = Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data));
  const raw = zlib.inflateSync(compressed);
  const stride = width * channels;
  const data = new Uint8Array(width * height * channels);
  const prev = new Uint8Array(stride);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const v = raw[p++];
      const a = x >= channels ? row[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let recon;
      if (filter === 0) recon = v;
      else if (filter === 1) recon = (v + a) & 255;
      else if (filter === 2) recon = (v + b) & 255;
      else if (filter === 3) recon = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) recon = (v + paeth(a, b, c)) & 255;
      else throw new Error(`PNG filter ${filter}`);
      row[x] = recon;
    }
    data.set(row, y * stride);
    prev.set(row);
  }
  return { width, height, channels, data };
}
