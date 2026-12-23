// Two parts with different colours share an off-centre triangle. Include an
// authoring camera and non-sequential indices to catch accidental copying.
export function model(edit = () => {}) {
  const bin = Buffer.alloc(84);
  for (const [i, value] of [1,0,0, 4,0,0, 1,2,0, 0,0,1, 0,0,1, 0,0,1].entries()) bin.writeFloatLE(value, 4*i);
  for (const [i, idx] of [1, 2, 0].entries()) bin.writeUInt32LE(idx, 72 + i*4);
  const doc = {
    asset: { version: '2.0', generator: 'bob' }, scene: 0, scenes: [{ nodes: [0, 1, 2] }],
    cameras: [{ type: 'perspective', perspective: { yfov: 1, znear: 0.1 } }],
    nodes: [{ mesh: 0 }, { mesh: 1, translation: [0, 1, 2] }, { camera: 0, translation: [22, 22, 22] }],
    meshes: [0, 1].map(material => ({ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material }] })),
    materials: [[1,0,0,1], [0,1,0,1]].map(baseColorFactor => ({ pbrMetallicRoughness: { baseColorFactor } })),
    buffers: [{ byteLength: bin.length }],
    bufferViews: [0, 36, 72].map((byteOffset, i) => ({ buffer: 0, byteOffset, byteLength: i === 2 ? 12 : 36 })),
    accessors: [
      { bufferView: 0, count: 3, type: 'VEC3', componentType: 5126, min: [1,0,0], max: [4,2,0] },
      { bufferView: 1, count: 3, type: 'VEC3', componentType: 5126 },
      { bufferView: 2, count: 3, type: 'SCALAR', componentType: 5125 },
    ],
  };
  edit(doc, bin);
  const json = JSON.stringify(doc), size = Math.ceil(json.length / 4) * 4;
  const glb = Buffer.alloc(size + bin.length + 28);
  glb.write('glTF');
  for (const [index, n] of [[4,2], [8,glb.length], [12,size], [16,0x4e4f534a], [20+size,bin.length], [24+size,0x004e4942]])
    glb.writeUInt32LE(n, index);
  glb.write(json.padEnd(size), 20);
  bin.copy(glb, 28+size);
  return glb;
}
