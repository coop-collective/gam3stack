// Bob exports a static GLB. Add glTF channels to the actual named meshes using
// agent-authored poses from the video. Keep the materials and vertex data intact.
const JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942;

export function readBob(glb) {
  if (glb.length < 28 || glb.toString('ascii', 0, 4) !== 'glTF' || glb.readUInt32LE(4) !== 2 ||
    glb.readUInt32LE(8) !== glb.length || glb.readUInt32LE(16) !== JSON_CHUNK) throw Error('Expected a GLB 2.0 from Bob.');
  const end = 20 + glb.readUInt32LE(12);
  const doc = JSON.parse(glb.toString('utf8', 20, end));
  if (doc.asset?.generator !== 'bob' || !doc.meshes?.length || doc.buffers?.length !== 1 || doc.buffers[0].uri ||
    glb.readUInt32LE(end + 4) !== BIN_CHUNK || end + 8 + glb.readUInt32LE(end) !== glb.length) throw Error('Expected a self-contained Bob model.');
  return { doc, bin: glb.subarray(end + 8) };
}

function chunk(data, type, fill = 0) {
  const length = Math.ceil(data.length / 4) * 4;
  const out = Buffer.alloc(8 + length, fill);
  out.writeUInt32LE(length);
  out.writeUInt32LE(type, 4);
  data.copy(out, 8);
  return out;
}

export function animateBob(glb, motion) {
  const { doc, bin } = readBob(glb);
  if (!Array.isArray(motion.tracks) || !motion.tracks.length) throw Error('motion.json needs tracks.');
  const parts = [bin];
  let bytes = bin.length;
  function accessor(type, values, bounds = {}) {
    const data = Buffer.alloc(values.flat().length * 4);
    values.flat().forEach((x, i) => data.writeFloatLE(x, i * 4));
    parts.push(data);
    const bufferView = doc.bufferViews.push({ buffer: 0, byteOffset: bytes, byteLength: data.length }) - 1;
    bytes += data.length;
    return doc.accessors.push({ bufferView, type, componentType: 5126, count: values.length, ...bounds }) - 1;
  }
  const samplers = [], channels = [];
  let moves = false;
  for (const { node: name, path, times, values } of motion.tracks) {
    const node = doc.nodes.findIndex(n => n.name === name && n.mesh != null);
    if (node < 0 || !['translation', 'rotation', 'scale'].includes(path)) throw Error(`Unknown Bob target ${name}.${path}`);
    if (channels.some(c => c.target.node === node && c.target.path === path)) throw Error(`Duplicate track for ${name}.${path}`);
    const valid = x => Number.isFinite(x) && Number.isFinite(Math.fround(x));
    if (!Array.isArray(times) || times.length < 2 || times[0] !== 0 ||
      times.some((x, i) => !valid(x) || (i && Math.fround(x) <= Math.fround(times[i - 1])))) throw Error('Times must start at zero and strictly increase in seconds.');
    const rotation = path === 'rotation';
    if (!Array.isArray(values) || values.length !== times.length || values.some(v =>
      !Array.isArray(v) || v.length !== (rotation ? 4 : 3) || !v.every(valid) ||
      (rotation && Math.abs(Math.hypot(...v) - 1) > 0.00001))) throw Error(`Check values for ${name}.${path}. Use unit XYZW quaternions for rotation.`);
    if (motion.loop === true) {
      const gap = sign => Math.hypot(...values.at(-1).map((v, i) => v - sign * values[0][i]));
      if (Math.min(gap(1), rotation ? gap(-1) : Infinity) > 1e-5)
        throw Error(`Loop seam on ${name}.${path} at ${times.at(-1)}s. Match the first pose before exporting.`);
    }
    if (values.some(v => v.some((x, i) => Math.fround(x) !== Math.fround(values[0][i])) &&
      !(rotation && v.every((x, i) => Math.fround(x) === -Math.fround(values[0][i]))))) moves = true;
    const input = accessor('SCALAR', times, { min: [0], max: [Math.fround(times.at(-1))] });
    const output = accessor(rotation ? 'VEC4' : 'VEC3', values);
    channels.push({ sampler: samplers.length, target: { node, path } });
    samplers.push({ input, output, interpolation: 'LINEAR' });
  }
  if (!moves) throw Error('The animation has no movement.');
  doc.animations = [{ name: motion.name || 'Action', samplers, channels }];
  doc.buffers[0].byteLength = bytes;
  const out = Buffer.concat([glb.subarray(0, 12), chunk(Buffer.from(JSON.stringify(doc)), JSON_CHUNK, 32), chunk(Buffer.concat(parts), BIN_CHUNK)]);
  out.writeUInt32LE(out.length, 8);
  return out;
}
