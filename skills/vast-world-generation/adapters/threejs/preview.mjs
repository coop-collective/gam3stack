import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openRavine } from './ravine.mjs';
import { paletteHeights } from './format.mjs';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('scene');
const status = document.getElementById('status');
const selector = document.getElementById('view');
const renderSize = params.get('size')?.match(/^(\d{3,4})x(\d{3,4})$/);
if (renderSize) {
  canvas.width = Number(renderSize[1]);
  canvas.height = Number(renderSize[2]);
  canvas.style.aspectRatio = `${canvas.width}/${canvas.height}`;
}

function simplePalette() {
  const standard = color => new THREE.MeshStandardMaterial({ color, roughness: 0.89, flatShading: true });
  const leaf = [0x547445, 0x4b6338, 0x607d47].map(standard);
  const bark = standard(0x544637);
  const stone = standard(0x665e51);
  const matrix = (x, y, z, sx, sy, sz) => new THREE.Matrix4().set(sx, 0, 0, x, 0, sy, 0, y, 0, 0, sz, z, 0, 0, 0, 1);
  const crown = new THREE.IcosahedronGeometry(1, 1);
  const lobe = new THREE.IcosahedronGeometry(1, 0);
  const trunk = new THREE.CylinderGeometry(0.11, 0.27, 1, 6);
  const canopy = (height, geometry) => [
    { geometry: trunk, material: bark, basis: matrix(0, height * 0.29, 0, height / 12, height * 0.58, height / 12), shadow: true },
    { geometry, material: leaf[0], basis: matrix(0, height * 0.72, 0, height * 0.31, height * 0.28, height * 0.28), shadow: true },
    { geometry, material: leaf[1], basis: matrix(height * 0.16, height * 0.6, -height * 0.13, height * 0.22, height * 0.22, height * 0.22) },
    { geometry, material: leaf[2], basis: matrix(-height * 0.16, height * 0.67, height * 0.10, height * 0.20, height * 0.23, height * 0.21) },
  ];
  const grass = new THREE.BufferGeometry();
  grass.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.12, 0, 0, 0.10, 0, 0, 0.15, 0.32, 0,
    0, 0, -0.13, 0, 0, 0.11, 0, 0.31, -0.12,
    -0.22, 0.02, 0.13, 0.03, 0.02, 0.10, -0.21, 0.23, 0.22,
  ], 3));
  grass.computeVertexNormals();
  return [
    canopy(12, crown), canopy(4, lobe),
    [{ geometry: lobe, material: leaf[2], basis: matrix(0, 0.53, 0, 0.95, 0.63, 0.82) }],
    [{ geometry: grass, material: new THREE.MeshStandardMaterial({ color: 0x6b8543, side: THREE.DoubleSide, roughness: 1.0 }) }],
    [{ geometry: crown, material: stone, basis: matrix(0, 2.45, 0, 3.0, 3.45, 2.8), shadow: true }],
    [{ geometry: lobe, material: leaf[1], basis: matrix(0, 0.05, 0, 1.2, 1.8, 0.74) }],
    [{ geometry: lobe, material: leaf[0], basis: matrix(0, 5.5, 0, 4.9, 3.7, 4.6) }],
  ];
}

async function loadArt(url) {
  const palette = simplePalette();
  if (!url) return palette;
  const source = new URL(url, location.href);
  const reply = await fetch(source);
  if (!reply.ok) throw new Error(`Palette load failed (${reply.status})`);
  const { models, attribution } = await reply.json();
  if (!Array.isArray(models) || models.length !== paletteHeights.length) throw new Error('Palette needs seven model entries');
  const loader = new GLTFLoader();
  for (const [index, entry] of models.entries()) {
    if (!entry) continue;
    const model = await loader.loadAsync(new URL(entry, source).href);
    model.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model.scene);
    const extent = box.max.y - box.min.y;
    if (!(extent > 0) || !Number.isFinite(extent)) throw new Error(`Empty palette mesh ${index}`);
    const size = paletteHeights[index] / extent;
    const middle = box.getCenter(new THREE.Vector3());
    const basis = new THREE.Matrix4().makeScale(size, size, size)
      .multiply(new THREE.Matrix4().makeTranslation(-middle.x, -box.min.y, -middle.z));
    const parts = [];
    model.scene.traverse(mesh => {
      if (mesh.isMesh) parts.push({ geometry: mesh.geometry, material: mesh.material,
        basis: basis.clone().multiply(mesh.matrixWorld), shadow: index < 2 || index === 4 });
    });
    if (parts.length) palette[index] = parts;
  }
  if (attribution === 'Poly Haven') document.getElementById('credits').hidden = false;
  return palette;
}

function makeTerrainMaterial() {
  const material = new THREE.MeshStandardMaterial({ color: 0x8a8e7b, roughness: 0.94 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec3 ravineWorld; varying vec3 ravineNormal;\n' + shader.vertexShader
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nravineWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz; ravineNormal = normal;');
    shader.fragmentShader = 'varying vec3 ravineWorld; varying vec3 ravineNormal;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 p = ravineWorld;
        float stratum = 0.5 + 0.5 * cos(p.y * 0.56 + p.x * 0.12 + 1.7 * sin(p.z * 0.13));
        float mottling = sin(dot(p, vec3(0.39, 0.33, 0.56))) * sin(dot(p, vec3(0.72, -0.57, 0.39)));
        float fleck = sin(dot(p, vec3(1.9, 3.9, 2.7))) * sin(dot(p, vec3(3.4, -2.3, 1.7)));
        float cliff = 1.0 - smoothstep(0.38, 0.86, normalize(ravineNormal).y);
        float variation = clamp(0.26 + 0.5 * stratum + 0.22 * mottling, 0.0, 1.0);
        vec3 stone = mix(vec3(0.19, 0.17, 0.135), vec3(0.44, 0.41, 0.34), variation);
        vec3 loam = mix(vec3(0.091, 0.119, 0.067), vec3(0.184, 0.182, 0.09), variation);
        vec3 gravel = mix(vec3(0.12, 0.116, 0.091), vec3(0.31, 0.28, 0.23), variation);
        loam = mix(gravel, loam, smoothstep(-0.8, 11.0, ravineWorld.y));
        diffuseColor.rgb *= mix(loam, stone, cliff) * (1.1 + 0.14 * fleck);`);
  };
  return material;
}

try {
  const still = params.has('still');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: still });
  renderer.setSize(canvas.width, canvas.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.20;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xb5cac5);
  scene.fog = new THREE.FogExp2(0xaabbb1, 0.00215);
  scene.add(new THREE.HemisphereLight(0xd6e7df, 0x79714f, 2.0));
  const sun = new THREE.DirectionalLight(0xffe4b7, 2.65);
  sun.position.set(-75, 145, -65);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(55, canvas.width / canvas.height, 0.12, 900);
  const stream = await openRavine(scene, params.get('pack') ?? '/pack/world.json', {
    palette: await loadArt(params.get('art')), terrainMaterial: makeTerrainMaterial(),
    nearRadius: Math.min(3, Math.max(0, Number(params.get('near') ?? 0))),
  });
  const views = stream.world.views ?? [{ name: 'Origin', eye: [0, 70, -90], target: [0, 18, 0] }];
  for (const [i, shot] of views.entries()) selector.add(new Option(shot.name, String(i)));
  selector.disabled = false;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(stream.world.sizeM, stream.world.sizeM),
    new THREE.MeshStandardMaterial({ color: 0x224840, roughness: 0.31, metalness: 0.14 }));
  water.rotation.x = -Math.PI / 2;
  water.position.y = stream.world.waterM;
  if (Number.isFinite(water.position.y)) scene.add(water);
  const at = () => {
    const shot = views[Number(selector.value)];
    camera.position.fromArray(shot.eye);
    camera.lookAt(...shot.target);
  };
  selector.value = views[Number(params.get('view'))] ? params.get('view') ?? '0' : '0';
  selector.addEventListener('change', () => {
    document.body.dataset.ready = 'pending';
    at();
    schedule();
  });
  at();

  let frame = 0;
  function schedule() { if (!frame) frame = requestAnimationFrame(draw); }
  function draw() {
    frame = 0;
    const state = stream.update(camera.position);
    const loading = state.pending || state.prepared;
    if (!still || !loading) renderer.render(scene, camera);
    status.textContent = state.problems.length ? state.problems[0] :
      `${state.fine} fine cells · ${state.coarse} coarse cells · ${renderer.info.render.calls} draw calls`;
    document.body.dataset.ready = loading ? 'pending' : String(state.problems.length === 0);
    if (loading) schedule();
  }
  draw();
} catch (error) {
  document.body.dataset.ready = 'false';
  status.textContent = error.message;
  console.error(error);
}
