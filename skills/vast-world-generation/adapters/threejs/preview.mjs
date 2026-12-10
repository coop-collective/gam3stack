import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openRavine } from './ravine.mjs';
import { paletteHeights } from './format.mjs';
import { averageSurfaceLayers, loadSurfaces, makeTerrainMaterial, makeWaterMaterial } from './materials.mjs';
import { loadHorizonAtlas } from './octahedral.mjs';
import { readRoute } from './route-format.mjs';
import { runRoute } from './run-route.mjs';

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

async function loadArt(url, multisampled) {
  const palette = simplePalette();
  if (!url) return { palette, surfaces: null, closePalette: null };
  const source = new URL(url, location.href);
  const reply = await fetch(source);
  if (!reply.ok) throw new Error(`Palette load failed (${reply.status})`);
  const { models, closeModels, mediumGroundModel, slopeGroundModel, bankShrubModel, mediumBankShrubModel, ivyModel, skylineCanopyModel,
    surfaces, attribution } = await reply.json();
  if (!Array.isArray(models) || models.length !== paletteHeights.length) throw new Error('Palette needs seven model entries');
  const loader = new GLTFLoader();
  async function loadModel(entry, index) {
    const model = await loader.loadAsync(new URL(entry, source).href);
    model.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model.scene);
    const extent = box.max.y - box.min.y;
    if (!(extent > 0) || !Number.isFinite(extent)) throw new Error(`Empty palette mesh ${index}`);
    const size = paletteHeights[index] / extent;
    const middle = box.getCenter(new THREE.Vector3());
    // The vine's tip is its authored horizontal origin. Its root is uphill.
    if (index === 5) middle.set(0, middle.y, 0);
    const basis = new THREE.Matrix4().makeScale(size, size, size)
      .multiply(new THREE.Matrix4().makeTranslation(-middle.x, -box.min.y, -middle.z));
    const parts = [];
    model.scene.traverse(mesh => {
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) if (multisampled && material.alphaTest > 0) material.alphaToCoverage = true;
      parts.push({ geometry: mesh.geometry, material: mesh.material,
        basis: basis.clone().multiply(mesh.matrixWorld), shadow: index < 2 || index === 4 });
    });
    if (!parts.length) throw new Error(`Palette entry ${index} has no mesh parts`);
    return parts;
  }
  for (const [index, entry] of models.entries()) {
    if (entry) palette[index] = await loadModel(entry, index);
  }
  const alternates = [
    [mediumGroundModel, 3], [slopeGroundModel, 3], [bankShrubModel, 2], [mediumBankShrubModel, 2],
    [ivyModel, 5], [skylineCanopyModel, 6],
  ];
  const [mediumGroundParts, slopeGroundParts, bankShrubParts, mediumBankShrubParts, ivyParts, skylineCanopyParts] =
    await Promise.all(alternates.map(([entry, slot]) => {
      if (entry == null) return undefined;
      if (typeof entry !== 'string' || !entry.trim()) throw new Error('Palette overrides must be model paths');
      return loadModel(entry, slot);
    }));
  let closePalette = null;
  if (closeModels != null && params.get('close') !== 'off') {
    if (!Array.isArray(closeModels) || closeModels.length !== paletteHeights.length) {
      throw new Error('Close palette needs seven model entries');
    }
    closePalette = palette.map(() => null);
    for (const [index, entry] of closeModels.entries()) {
      if (entry) closePalette[index] = await loadModel(entry, index);
    }
  }
  if (attribution === 'Poly Haven') document.getElementById('credits').hidden = false;
  return { palette, closePalette, mediumGroundParts, slopeGroundParts, bankShrubParts, mediumBankShrubParts, ivyParts, skylineCanopyParts,
    surfaces: await loadSurfaces(surfaces, source) };
}

try {
  const routeUrl = params.get('route');
  let route;
  if (routeUrl) {
    const response = await fetch(routeUrl);
    if (!response.ok) throw new Error(`Route load failed (${response.status})`);
    route = readRoute(await response.json());
  }
  const still = params.has('still');
  const flow = !route && !still && params.has('flow');
  const headlessRoute = route && params.get('routeMode') === 'headless';
  let renderer = null;
  if (!headlessRoute) {
    // Keep the foliage coverage mask out of browser canvas compositing.
    const context = canvas.getContext('webgl2', { alpha: false, antialias: true, preserveDrawingBuffer: still });
    if (!context) throw new Error('The ravine preview requires WebGL 2');
    renderer = new THREE.WebGLRenderer({ canvas, context });
    renderer.setSize(canvas.width, canvas.height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xb6ccd1);
  scene.fog = new THREE.FogExp2(0xa4b7b5, 0.0020);
  scene.add(new THREE.HemisphereLight(0xcad9e6, 0x666651, 1.5));
  const sun = new THREE.DirectionalLight(0xffe8c7, 2.60);
  const sunOffset = new THREE.Vector3(-75, 94, -55);
  sun.position.copy(sunOffset);
  scene.add(sun, sun.target);
  if (renderer && params.has('shadows')) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -54, right: 54, bottom: -54, top: 54, near: 10, far: 250 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = .16;
    sun.shadow.bias = -.0002;
  }
  const camera = new THREE.PerspectiveCamera(55, canvas.width / canvas.height, 0.12, 900);
  const { palette, closePalette, mediumGroundParts, slopeGroundParts, bankShrubParts, mediumBankShrubParts, ivyParts, skylineCanopyParts, surfaces } =
    await loadArt(params.get('art'), renderer?.getContext().getContextAttributes()?.antialias);
  const horizonAtlas = params.has('horizonAtlas') ? await loadHorizonAtlas(params.get('horizonAtlas'), {
    renderer, samples: Number(params.get('horizonSamples') ?? 3),
  }) : null;
  const skylineAtlas = params.has('skylineAtlas') ? await loadHorizonAtlas(params.get('skylineAtlas'), { renderer, samples: 1 }) : null;
  const waterLevel = { value: -.8 };
  const groundCover = {
    coverTexture: { value: null }, coverOrigin: { value: new THREE.Vector2() },
    coverInvSpan: { value: 0 }, coverHasWater: { value: false },
  };
  const mossCover = {
    mossTexture: { value: null }, mossOrigin: { value: new THREE.Vector2() }, mossInvSpan: { value: 0 },
  };
  const waterMaterial = makeWaterMaterial(surfaces);
  const nearRadius = Math.min(3, Math.max(0, Number(params.get('near') ?? 1)));
  const horizonRadius = Number(params.get('horizonRadius') ?? 6);
  const fineShrubBatchM = Number(params.get('fineShrubBatchM') ?? 0);
  const cullSkylineTerrain = params.get('skylineCull') !== 'off';
  const horizonAverages = renderer ? averageSurfaceLayers(surfaces) : null;
  const stream = await openRavine(scene, params.get('pack') ?? '/pack/world.json', {
    palette, closePalette, terrainMaterial: makeTerrainMaterial(surfaces, waterLevel, groundCover, mossCover), waterMaterial,
    horizonMaterial: makeTerrainMaterial(null, waterLevel, groundCover, mossCover, horizonAverages),
    horizonCrownParts: horizonAtlas?.parts, skylineCrownParts: skylineAtlas?.parts ?? skylineCanopyParts,
    mediumGroundParts, slopeGroundParts, bankShrubParts, mediumBankShrubParts, ivyParts,
    nearRadius, horizonRadius, fineShrubBatchM, cullSkylineTerrain, manifestSha256: route?.manifestSha256,
  });
  if (stream.groundCoverTexture) {
    const cover = stream.world.groundCover;
    groundCover.coverTexture.value = stream.groundCoverTexture;
    groundCover.coverOrigin.value.fromArray(cover.originM);
    groundCover.coverInvSpan.value = 1 / (cover.size * cover.texelM);
    groundCover.coverHasWater.value = Number.isFinite(stream.world.waterM);
  }
  if (stream.mossCoverTexture) {
    const moss = stream.world.mossCover;
    mossCover.mossTexture.value = stream.mossCoverTexture;
    mossCover.mossOrigin.value.fromArray(moss.originM);
    mossCover.mossInvSpan.value = 1 / (moss.size * moss.texelM);
  }
  const cullHorizon = Boolean(stream.world.horizon) &&
    (renderer ? params.get('horizonCull') !== 'off' : params.get('horizonCull') === 'on');
  const viewFrustum = cullHorizon ? new THREE.Frustum() : undefined;
  const clipFromWorld = cullHorizon ? new THREE.Matrix4() : undefined;
  const updateStream = () => {
    if (viewFrustum) {
      camera.updateMatrixWorld();
      clipFromWorld.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      viewFrustum.setFromProjectionMatrix(clipFromWorld);
    }
    return stream.update(camera.position, viewFrustum);
  };
  if (Number.isFinite(stream.world.waterM)) waterLevel.value = stream.world.waterM;
  if (stream.world.horizon) {
    camera.far = 4300;
    if (stream.world.skyline) {
      const { cells, cellSizeM, terrainMinM, terrainMaxM } = stream.world;
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (const { x, z } of cells) {
        minX = Math.min(minX, x);
        minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x);
        maxZ = Math.max(maxZ, z);
      }
      camera.far = Math.max(camera.far, Math.hypot(maxX - minX + 1, maxZ - minZ + 1) * cellSizeM +
        terrainMaxM - terrainMinM);
    }
    camera.updateProjectionMatrix();
  }
  const views = stream.world.views ?? [{ name: 'Origin', eye: [0, 70, -90], target: [0, 18, 0] }];
  for (const [i, shot] of views.entries()) selector.add(new Option(shot.name, String(i)));
  selector.disabled = Boolean(route);
  const at = shot => {
    camera.position.fromArray(shot.eye);
    camera.lookAt(...shot.target);
    const distant = shot.id === 'ridge' || shot.id === 'opposite' || shot.id?.startsWith('flight-') ||
      String(shot.name).startsWith('Horizon ');
    if (stream.world.skyline && distant) scene.fog.density = 0.00015;
    else scene.fog.density = distant && shot.id !== 'opposite' ? 0.00058 : 0.0020;
    sun.target.position.fromArray(shot.target).sub(camera.position).clampLength(0, 33).add(camera.position);
    sun.position.copy(sun.target.position).add(sunOffset);
  };
  selector.value = views[Number(params.get('view'))] ? params.get('view') ?? '0' : '0';
  selector.addEventListener('change', () => {
    document.body.dataset.ready = 'pending';
    at(views[Number(selector.value)]);
    schedule();
  });

  let frame = 0;
  function schedule() { if (!frame) frame = requestAnimationFrame(draw); }
  function draw() {
    frame = 0;
    const state = updateStream();
    const loading = state.pending || state.prepared;
    if (!still || !loading) {
      if (flow) waterMaterial.uniforms.waterTime.value = performance.now() / 1000;
      renderer.render(scene, camera);
    }
    const longRange = state.horizonPages === undefined ? '' : ` · ${state.horizonCells} horizon cells`;
    const closeTrees = state.closeFoliage === undefined ? '' : ` · ${state.closeFoliage} close trees`;
    status.textContent = state.problems.length ? state.problems[0] :
      `${state.fine} fine cells · ${state.coarse} coarse cells${longRange}${closeTrees} · ${renderer.info.render.calls} draw calls`;
    document.body.dataset.ready = loading ? 'pending' : String(state.problems.length === 0);
    if (loading || flow) schedule();
  }
  if (route) {
    document.body.dataset.ready = 'pending';
    const result = await runRoute(route, {
      renderer, scene, camera, updateStream, placeCamera: at, status,
      observeTerrain: () => stream.observerTerrain(camera.position),
      settings: {
        nearRadius, horizonRadius, fineShrubBatchM, farClipM: camera.far, shadows: Boolean(renderer?.shadowMap.enabled),
        closeModels: Boolean(closePalette),
        drawWhileLoading: Boolean(renderer && !still), cullHorizon,
        horizonCrowns: horizonAtlas?.settings ?? 'palette',
        skylineRepresentation: skylineAtlas?.settings ?? (skylineCanopyParts ? 'compact-mesh' : 'palette'),
        cullSkylineTerrain: cullHorizon && cullSkylineTerrain,
      },
    });
    globalThis.gam3RavineRouteResult = result;
    console.log(`GAM3_RAVINE_ROUTE ${JSON.stringify(result)}`);
    status.textContent = 'Route complete';
    document.body.dataset.ready = 'true';
  } else {
    at(views[Number(selector.value)]);
    draw();
  }
} catch (error) {
  document.body.dataset.ready = 'false';
  status.textContent = error.message;
  console.error(error);
}
