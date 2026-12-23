import * as THREE from 'three';
import { bridge, buildTown, Shapes, watchtower, well } from '../src/building.mjs';
import { enhance } from './shading.mjs';

export async function townMaterials(art) {
  const loader = new THREE.TextureLoader(), out = {};
  for (const [name, { path, tileM }] of Object.entries(art.building)) {
    const [map, normalMap, arm] = await Promise.all(['color', 'normal', 'arm'].map(k => loader.loadAsync(`/art/${path}/${k}.jpg`)));
    for (const t of [map, normalMap, arm]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.setScalar(1 / tileM); t.anisotropy = 8; } map.colorSpace = THREE.SRGBColorSpace;
    out[name] = enhance(new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap: arm, aoMap: arm, aoMapIntensity: .8, vertexColors: true, metalness: 0, side: THREE.DoubleSide }));
  }
  out.glass = enhance(new THREE.MeshStandardMaterial({ color: '#141a1f', roughness: .12, metalness: 0, envMapIntensity: 1.6 }));
  out.lamp = enhance(new THREE.MeshStandardMaterial({ color: '#4a2c12', emissive: '#ffa54a', emissiveIntensity: 1.1, roughness: .4 }));
  return out;
}
export function meshes(shapes, materials) {
  const group = new THREE.Group();
  for (const [name, p] of shapes.parts) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p.position, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(p.normal, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(p.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(p.color, 3)); g.setIndex(p.index);
    const m = new THREE.Mesh(g, materials[name]); m.castShadow = m.receiveShadow = true; group.add(m);
  }
  return group;
}
export function makeTowns(world, materials) {
  const group = new THREE.Group(), built = new Map(), h = (x, z) => world.grid.sample(world.fields.height, x, z);
  const rebuild = (town) => {
    const old = built.get(town.id); if (old) { group.remove(old); old.traverse(o => o.geometry?.dispose()); }
    const s = buildTown(town, town.standing, h); well(s, town.square.x + 4, h(town.square.x + 4, town.square.z), town.square.z); const g = meshes(s, materials); built.set(town.id, g); group.add(g);
  };
  world.towns.forEach(rebuild);
  const s = new Shapes(); for (const r of world.roads) for (const b of r.bridges) bridge(s, b);
  for (const p of Object.values(world.places)) if (p.group === 'landmark') watchtower(s, { x: p.x, y: h(p.x, p.z), z: p.z, seed: world.seed });
  if (s.parts.size) group.add(meshes(s, materials));
  return { group, rebuild };
}
