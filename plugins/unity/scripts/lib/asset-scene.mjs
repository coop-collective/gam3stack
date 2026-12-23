// Compose only the static, solid-colour GLBs produced by Bob. Bake each
// part's transform once, keeping the author's origin. Placements reference
// the same mesh. Combine parts that differ only by opaque colour with a
// per-vertex tint, so dozens of rock shades can draw as one primitive.
import { readBob } from './asset-motion.mjs';

const maxTriangles = 2_000_000, maxNodes = 50_000;
const float = n => Number.isFinite(n) && Number.isFinite(Math.fround(n));
const vector = (v, n) => Array.isArray(v) && v.length === n && v.every(float);
const index = n => Number.isSafeInteger(n) && n >= 0;
const zero = [0, 0, 0], one = [1, 1, 1];

function check(condition, message) {
  if (!condition) throw Error(message);
}

// glTF column-major affine matrices. Cross products give the columns of
// the inverse transpose for transforming normals under nonuniform scales.
const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
function transform(node, parent) {
  let local = node.matrix;
  if (local !== undefined) {
    check(vector(local, 16) && !node.rotation && !node.translation && !node.scale &&
      local[3] === 0 && local[7] === 0 && local[11] === 0 && local[15] === 1, 'Invalid node matrix.');
  } else {
    const { translation = zero, rotation = [0, 0, 0, 1], scale = one } = node;
    check(vector(translation, 3) && vector(scale, 3) && vector(rotation, 4) &&
      Math.abs(Math.hypot(...rotation) - 1) < 1e-5, 'Invalid node transform.');
    const [x, y, z, w] = rotation, [a, b, c] = scale;
    local = [
      a*(1-2*(y*y+z*z)), a*2*(x*y+w*z), a*2*(x*z-w*y), 0,
      b*2*(x*y-w*z), b*(1-2*(x*x+z*z)), b*2*(y*z+w*x), 0,
      c*2*(x*z+w*y), c*2*(y*z-w*x), c*(1-2*(x*x+y*y)), 0,
      ...translation, 1,
    ];
  }
  if (parent === identity) return local;
  const result = [];
  for (let col = 0; col < 16; col += 4) for (let row = 0; row < 4; row++)
    result.push(parent[row]*local[col] + parent[row+4]*local[col+1] + parent[row+8]*local[col+2] + parent[row+12]*local[col+3]);
  check(result.every(float), 'Node hierarchy overflows float positions.');
  return result;
}

function basis(m) {
  const cross = (a, b) => [
    m[a+1]*m[b+2] - m[a+2]*m[b+1], m[a+2]*m[b] - m[a]*m[b+2], m[a]*m[b+1] - m[a+1]*m[b],
  ];
  const cofactors = [...cross(4, 8), ...cross(8, 0), ...cross(0, 4)];
  const det = m[0]*cofactors[0] + m[1]*cofactors[1] + m[2]*cofactors[2];
  check(det !== 0 && Number.isFinite(det), 'Singular node transform.');
  return { matrix: m, normal: cofactors.map(v => v / det), mirrored: det < 0 };
}

function accessor({ doc, bin }, id, kind) {
  const a = doc.accessors?.[id], view = doc.bufferViews?.[a?.bufferView];
  const scalar = kind === 'indices', type = a?.componentType;
  const size = scalar ? ({ 5121: 1, 5123: 2, 5125: 4 })[type] : 12;
  check(index(id) && a && !a.sparse && !a.normalized && index(a.count) && a.count &&
    (scalar ? a.type === 'SCALAR' && index(type) && size : a.type === 'VEC3' && type === 5126),
  'Invalid ' + kind + ' accessor.');
  check(index(a.bufferView) && view?.buffer === 0 && index(view.byteLength) && !view.extensions, 'Invalid ' + kind + ' buffer view.');
  const { byteOffset = 0, byteStride = size } = view, offset = a.byteOffset ?? 0;
  const align = scalar ? size : 4;
  check(index(byteOffset) && index(offset) && offset % align === 0 && (byteOffset + offset) % align === 0 &&
    index(byteStride) && byteStride >= size && byteStride <= 252 && byteStride % align === 0 &&
    (!scalar || !view.byteStride) && byteOffset + view.byteLength <= doc.buffers[0].byteLength &&
    offset + (a.count - 1)*byteStride + size <= view.byteLength, 'Invalid ' + kind + ' buffer range.');
  const base = byteOffset + offset;
  return { count: a.count, get: scalar ? i => bin.readUIntLE(base + i*size, size)
    : (i, component) => bin.readFloatLE(base + i*byteStride + 4*component) };
}

function colour(values, n) {
  return vector(values, n) && values.every(v => v >= 0 && v <= 1);
}

// Copy only PBR values, never let a source document introduce a resource URL.
function materialFor(source) {
  const { pbrMetallicRoughness: pbr = {}, emissiveFactor = zero, extensions = {}, doubleSided = false,
    alphaMode = 'OPAQUE', alphaCutoff = 0.5 } = source;
  const { baseColorFactor = [1,1,1,1], roughnessFactor = 1, metallicFactor = 1 } = pbr;
  check(!Object.keys(pbr).some(k => k.endsWith('Texture')) && !Object.keys(source).some(k => k.endsWith('Texture')) &&
    colour(baseColorFactor, 4) && colour(emissiveFactor, 3) && colour([roughnessFactor, metallicFactor], 2) &&
    typeof doubleSided === 'boolean' && ['OPAQUE','MASK','BLEND'].includes(alphaMode) && float(alphaCutoff) && alphaCutoff >= 0,
    'Expected a solid PBR material.');
  const material = { pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, baseColorFactor[3]], roughnessFactor, metallicFactor },
    emissiveFactor, doubleSided, alphaMode };
  if (alphaMode === 'MASK') material.alphaCutoff = alphaCutoff;
  for (const [key, values] of Object.entries(extensions)) {
    check(key === 'KHR_materials_emissive_strength' && float(values?.emissiveStrength) && values.emissiveStrength >= 0,
      'Unsupported Bob material extension.');
    material.extensions = { [key]: { emissiveStrength: values.emissiveStrength } };
  }
  return { material, tint: baseColorFactor };
}

function readModel(buffer) {
  check(Buffer.isBuffer(buffer) && buffer.length >= 28 && buffer.length <= 192 * 1024 * 1024 &&
    buffer.readUInt32LE(12) <= 32 * 1024 * 1024 && !(buffer.readUInt32LE(12) % 4) &&
    buffer.readUInt32LE(12) + 28 <= buffer.length, 'Invalid or oversized Bob GLB.');
  const { doc, bin } = readBob(buffer);
  const bytes = doc.buffers[0].byteLength;
  check(doc.asset.version === '2.0' && index(bytes) && bytes <= bin.length && bin.length - bytes <= 3 &&
    !(bin.length % 4) && !('uri' in doc.buffers[0]), 'Invalid GLB buffer.');
  check(!doc.animations && !doc.skins && !doc.images && !doc.textures && !doc.extensionsRequired,
    'Scene assets must be static, untextured Bob geometry.');
  check([doc.scenes, doc.nodes, doc.meshes, doc.accessors, doc.bufferViews].every(Array.isArray) &&
    doc.nodes.length <= maxNodes && index(doc.scene ?? 0), 'Invalid Bob scene or too many nodes.');
  return { doc, bin };
}

function modelGroups(model, state, copies) {
  const { doc } = model;
  const roots = doc.scenes[doc.scene ?? 0]?.nodes;
  check(Array.isArray(roots) && roots.length <= maxNodes, 'Missing or invalid scene roots.');
  const groups = new Map(), seen = new Set(), materials = new Map();
  const pending = roots.map(id => [id, identity]).reverse();
  while (pending.length) {
    const [id, parent] = pending.pop(), node = doc.nodes[id];
    check(index(id) && node && !seen.has(id) && node.skin === undefined && !node.weights, 'Invalid or repeated scene node.');
    seen.add(id);
    const matrix = transform(node, parent);
    if (node.children !== undefined) {
      check(Array.isArray(node.children) && pending.length + node.children.length + seen.size <= doc.nodes.length, 'Invalid child nodes.');
      for (let i = node.children.length - 1; i >= 0; i--) pending.push([node.children[i], matrix]);
    }
    if (node.mesh === undefined) continue; // Ignore cameras and lights.
    const mesh = doc.meshes[node.mesh];
    check(index(node.mesh) && Array.isArray(mesh?.primitives) && mesh.primitives.length && !mesh.weights, 'Invalid mesh.');
    const frame = basis(matrix);
    for (const p of mesh.primitives) {
      check(++state.parts <= maxNodes, 'Too many source primitives (50000 maximum).');
      check((p.mode ?? 4) === 4 && !p.targets && !p.extensions && p.attributes &&
        Object.keys(p.attributes).every(k => k === 'POSITION' || k === 'NORMAL'), 'Expected static Bob triangles.');
      const pos = accessor(model, p.attributes.POSITION, 'POSITION');
      const norm = p.attributes.NORMAL === undefined ? null : accessor(model, p.attributes.NORMAL, 'NORMAL');
      check(!norm || norm.count === pos.count, 'Position and normal counts must match.');
      const indices = p.indices === undefined ? null : accessor(model, p.indices, 'indices');
      const count = indices?.count ?? pos.count;
      check(!(count % 3), 'Triangle counts must be divisible by three.');
      state.uniqueTriangles += count / 3;
      state.triangles += copies * (count / 3);
      check(state.triangles <= maxTriangles, 'Scene exceeds 2000000 rendered triangles.');
      const source = p.material === undefined ? {} : doc.materials?.[p.material];
      check((p.material === undefined || index(p.material)) && source && typeof source === 'object', 'Invalid material index.');
      if (!materials.has(p.material)) materials.set(p.material, materialFor(source));
      const { material, tint } = materials.get(p.material);
      const key = JSON.stringify([material, !!norm]);
      if (!groups.has(key)) groups.set(key, { material, count: 0, parts: [] });
      const group = groups.get(key);
      group.parts.push({ frame, pos, norm, indices, count, tint });
      group.count += count;
    }
  }
  check(groups.size, 'No visible triangles in this model.');
  return groups;
}

function bounds() {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
}
function include(box, x, y, z) {
  const { min, max } = box;
  min[0] = Math.min(min[0], x); min[1] = Math.min(min[1], y); min[2] = Math.min(min[2], z);
  max[0] = Math.max(max[0], x); max[1] = Math.max(max[1], y); max[2] = Math.max(max[2], z);
}

// Bob normally emits one vertex per triangle corner. Expanding the indices
// keeps the result independent of input part order, offsets and index width.
function merge(group, state, positions) {
  const range = bounds();
  const vertices = Buffer.alloc(group.count * 12);
  const normals = group.parts[0].norm && Buffer.alloc(vertices.length);
  const first = group.parts[0].tint;
  const varied = group.parts.some(({ tint }) => tint.some((v, i) => v !== first[i]));
  const colours = varied && Buffer.alloc(vertices.length);
  let offset = 0;
  for (const { frame: { matrix: m, normal: n, mirrored }, pos, norm, indices, count, tint } of group.parts) {
    for (let i = 0; i < count; i++, offset += 12) {
      const corner = mirrored ? i + 2 - 2 * (i % 3) : i;
      const j = indices ? indices.get(corner) : corner;
      check(j < pos.count, 'Triangle index outside vertex range.');
      const x = pos.get(j, 0), y = pos.get(j, 1), z = pos.get(j, 2);
      const a = Math.fround(m[0]*x + m[4]*y + m[8]*z + m[12]);
      const b = Math.fround(m[1]*x + m[5]*y + m[9]*z + m[13]);
      const c = Math.fround(m[2]*x + m[6]*y + m[10]*z + m[14]);
      check(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c), 'Invalid vertex position.');
      vertices.writeFloatLE(a, offset);
      vertices.writeFloatLE(b, offset + 4);
      vertices.writeFloatLE(c, offset + 8);
      include(range, a, b, c);
      if (colours) for (let k = 0; k < 3; k++) colours.writeFloatLE(tint[k], offset + 4*k);
      if (!norm) continue;
      const u = norm.get(j, 0), v = norm.get(j, 1), w = norm.get(j, 2);
      const nx = n[0]*u + n[3]*v + n[6]*w, ny = n[1]*u + n[4]*v + n[7]*w, nz = n[2]*u + n[5]*v + n[8]*w;
      const length = Math.sqrt(nx*nx + ny*ny + nz*nz);
      check(length > 0 && Number.isFinite(length), 'Invalid vertex normal.');
      normals.writeFloatLE(nx / length, offset);
      normals.writeFloatLE(ny / length, offset + 4);
      normals.writeFloatLE(nz / length, offset + 8);
    }
  }
  function add(data, extra) {
    const bufferView = state.doc.bufferViews.push({ buffer: 0, byteOffset: state.bytes, byteLength: data.length, target: 34962 }) - 1;
    state.bytes += data.length;
    state.chunks.push(data);
    return state.doc.accessors.push({ bufferView, componentType: 5126, count: group.count, type: 'VEC3', ...extra }) - 1;
  }
  positions.push(vertices);
  const attributes = { POSITION: add(vertices, range) };
  if (normals) attributes.NORMAL = add(normals);
  if (colours) attributes.COLOR_0 = add(colours);
  const material = structuredClone(group.material);
  if (!varied) material.pbrMetallicRoughness.baseColorFactor = first;
  if (material.extensions) state.doc.extensionsUsed = ['KHR_materials_emissive_strength'];
  const signature = JSON.stringify(material);
  if (!state.materials.has(signature)) state.materials.set(signature, state.doc.materials.push(material) - 1);
  return { material: state.materials.get(signature), attributes };
}

function pack({ doc, chunks, bytes }) {
  doc.buffers = [{ byteLength: bytes }];
  const json = Buffer.from(JSON.stringify(doc));
  const size = Math.ceil(json.length / 4) * 4;
  const data = Buffer.alloc(28 + size + bytes);
  data.write('glTF');
  for (const [at, value] of [[4,2], [8,data.length], [12,size], [16,0x4e4f534a], [20+size,bytes], [24+size,0x004e4942]])
    data.writeUInt32LE(value, at);
  json.copy(data, 20);
  data.fill(32, 20 + json.length, 20 + size);
  let offset = 28 + size;
  for (const chunk of chunks) offset += chunk.copy(data, offset);
  return data;
}

/** Input and output are glTF Y-up, in metres. Positive yaw takes +X towards -Z. */
export function compileScene(models, placements) {
  check(models instanceof Map && Array.isArray(placements) && placements.length && placements.length <= maxNodes,
    'Provide Bob models and 1 to 50000 placements.');
  const copies = new Map();
  for (const placement of placements) {
    const { asset, at, yaw = 0, scale = 1 } = placement ?? {};
    check(typeof asset === 'string' && asset.length && asset.length <= 128 && models.has(asset), 'Unknown scene asset: ' + asset);
    check(vector(at, 3) && Number.isFinite(yaw) && float(scale) && Math.fround(scale) > 0, 'Invalid placement for ' + asset + '.');
    copies.set(asset, (copies.get(asset) ?? 0) + 1);
  }
  const doc = { asset: { version: '2.0', generator: 'gam3stack' }, scene: 0, scenes: [{ nodes: [] }],
    nodes: [], meshes: [], materials: [], bufferViews: [], accessors: [] };
  const state = { doc, parts: 0, chunks: [], bytes: 0, materials: new Map(), triangles: 0, uniqueTriangles: 0 };
  const compiled = new Map();
  let sourceBytes = 0;
  for (const [asset, count] of copies) {
    try {
      const input = models.get(asset);
      check(Buffer.isBuffer(input) && (sourceBytes += input.length) <= 256 * 1024 * 1024, 'Missing or oversized GLB input.');
      const groups = modelGroups(readModel(input), state, count);
      const positions = [];
      const primitives = Array.from(groups.values(), group => merge(group, state, positions));
      const mesh = doc.meshes.push({ name: asset, primitives }) - 1;
      compiled.set(asset, { mesh, positions });
    } catch (error) { throw Error('Invalid Bob asset ' + asset + ': ' + error.message); }
  }
  const boxes = placements.map(({ asset, at, yaw = 0, scale = 1 }, i) => {
    const { mesh, positions } = compiled.get(asset);
    const angle = (yaw % 360) * Math.PI / 180;
    const rotation = [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
    doc.scenes[0].nodes.push(i);
    doc.nodes.push({ name: asset + '_' + i, mesh, translation: at, rotation, scale: [scale, scale, scale] });
    const c = Math.cos(angle) * scale, s = Math.sin(angle) * scale;
    const box = bounds();
    for (const vertices of positions) for (let j = 0; j < vertices.length; j += 12) {
      const x = vertices.readFloatLE(j), y = vertices.readFloatLE(j + 4), z = vertices.readFloatLE(j + 8);
      include(box, at[0] + c*x + s*z, at[1] + scale*y, at[2] - s*x + c*z);
    }
    check(vector(box.min, 3) && vector(box.max, 3), 'Placement ' + i + ' overflows float coordinates.');
    return box;
  });
  return { data: pack(state), triangles: state.triangles, uniqueTriangles: state.uniqueTriangles, bounds: boxes };
}
