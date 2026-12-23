// ?world=island  &set=seed=4;biomes.pine_valley.weight=2  &view=forest  &bare=1
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { parse, resolveConfig, setPath } from '../src/config.mjs';
import { compile, growTown } from '../src/compile.mjs';
import { check } from '../src/check.mjs';
import { shared } from './shading.mjs';
import { bakeLight, heightTexture, makeTerrain } from './terrain-view.mjs';
import { makeWater } from './water-view.mjs';
import { makePlants } from './plants-view.mjs';
import { makeTowns, townMaterials } from './town-view.mjs';
import { findView } from './views.mjs';

const q = new URLSearchParams(location.search), el = (id) => document.getElementById(id), say = async (text) => { el('stage').textContent = text; await new Promise(r => setTimeout(r)); };
const text = async (path) => { const r = await fetch('/' + path); if (!r.ok) throw new Error(`${path} was not found`); return r.text(); };
if (q.has('bare')) document.body.classList.add('bare');
try {
  const name = q.get('world') ?? 'island', raw = parse(await text(q.get('file') ?? `worlds/${name}.json`), name);
  for (const change of (q.get('set') ?? '').split(';').filter(Boolean)) { const at = change.indexOf('='), value = change.slice(at + 1); let v; try { v = JSON.parse(value); } catch { v = value; } setPath(raw, change.slice(0, at), v); }
  const ops = {}; for (const script of raw.scripts ?? []) Object.assign(ops, (await import(new URL(script, `${location.origin}/worlds/`))).ops);
  const config = await resolveConfig(raw, text), art = await (await fetch('/art/index.json')).json();
  await say('Shaping land, rivers, roads and towns'); const world = compile(config, { ops }), report = check(world);
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' }); renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); renderer.setSize(innerWidth, innerHeight); document.body.prepend(renderer.domElement);
  renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = config.light?.exposure ?? 1.3; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.info.autoReset = false;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, .15, 24000);
  await say('Lighting the sky'); const sky = await new HDRLoader().loadAsync('/art/sky.hdr'); sky.mapping = THREE.EquirectangularReflectionMapping; sky.generateMipmaps = true; sky.minFilter = THREE.LinearMipmapLinearFilter; sky.needsUpdate = true;
  scene.background = sky; scene.environment = sky; scene.environmentIntensity = config.light?.sky ?? 1.25; scene.backgroundIntensity = 1;
  // Take the sun from the brightest part of the sky, so light and picture agree.
  const { data, width, height } = sky.image, half = data instanceof Uint16Array, sun = new THREE.Vector3(); let top = 0;
  for (let j = 0; j < height / 2; j += 2) for (let i = 0; i < width; i += 2) { const k = (j * width + i) * 4, v = half ? THREE.DataUtils.fromHalfFloat(data[k]) : data[k]; if (v > top) { top = v; const u = (i / width - .5) * 6.28318, e = (.5 - j / height) * Math.PI; sun.set(Math.cos(u) * Math.cos(e), Math.abs(Math.sin(e)), Math.sin(u) * Math.cos(e)); } }
  shared.uSun.value.copy(sun.normalize());
  shared.uSkyBlur.value = sky; sky.wrapS = THREE.RepeatWrapping;
  shared.uSize.value = config.size + world.grid.cell; shared.uHeight.value = heightTexture(world); shared.uBake.value = bakeLight(world, sun);
  if (config.light?.haze != null) shared.uDensity.value = config.light.haze;
  const light = new THREE.DirectionalLight('#ffeed2', config.light?.sun ?? 4.3), reach = 82; shared.uShadowFar.value = reach; light.castShadow = true; Object.assign(light.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 700 }); light.shadow.mapSize.set(4096, 4096); light.shadow.bias = -.0003; light.shadow.normalBias = .05; scene.add(light, light.target);
  await say('Laying ground'); const terrain = await makeTerrain(world, art); scene.add(terrain.group); scene.add(makeWater(world, sky));
  await say('Raising buildings'); const towns = makeTowns(world, await townMaterials(art)); scene.add(towns.group);
  await say('Growing plants'); const plants = await makePlants(world, art, renderer, scene, (f) => { el('stage').textContent = `Growing plants ${Math.round(f * 100)}%`; });
  const target = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }), composer = new EffectComposer(renderer, target); composer.setPixelRatio(renderer.getPixelRatio());
  composer.addPass(new RenderPass(scene, camera)); composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), .16, .6, 1.1)); composer.addPass(new OutputPass());
  const look = { contrast: 1.16, saturation: 1.22, ...config.light?.grade }; composer.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb; c = pow(c, vec3(${look.contrast.toFixed(3)})); c = mix(c, c * c * (3. - 2. * c), .4); float l = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(l), c, ${look.saturation.toFixed(3)});
    vec2 v = vUv - .5; c *= 1. - dot(v, v) * .28; gl_FragColor = vec4(c, 1.); }` }));
  let yaw = 0, pitch = 0; const face = () => camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  const go = (view) => { const v = Array.isArray(view) ? { eye: view.slice(0, 3), target: view.slice(3) } : findView(world, view); if (!v) return false; camera.position.set(...v.eye); camera.lookAt(...v.target); const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); yaw = e.y; pitch = e.x; return true; };
  const draw = (rush) => {
    camera.updateMatrixWorld(); terrain.update(camera); plants.update(camera, rush);
    // Keep the shadow map around what the camera sees, moving in whole texels.
    const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).setY(0).normalize().multiplyScalar(reach * .62), c = camera.position.clone().add(ahead); c.y = Math.max(0, world.grid.sample(world.fields.height, c.x, c.z)); const step = reach * 2 / 4096 * 8;
    const m = new THREE.Matrix4().lookAt(sun, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)), inv = m.clone().invert(); c.applyMatrix4(inv); c.x = Math.round(c.x / step) * step; c.y = Math.round(c.y / step) * step; c.applyMatrix4(m); light.target.position.copy(c); light.position.copy(c).addScaledVector(sun, 320); light.target.updateMatrixWorld();
    renderer.info.reset(); composer.render();
  };
  const grow = (id, population) => { const town = growTown(world, id, population); towns.rebuild(town); terrain.repaint(); plants.regrow(); return { population: town.population, standing: town.standing.length }; };
  const views = config.views ?? ['aerial'], hud = el('hud');
  for (const v of views) { const b = document.createElement('button'); b.textContent = v; b.onclick = () => go(v); hud.append(b); }
  for (const t of world.towns.filter(t => t.mode === 'dynamic')) { const l = document.createElement('label'), r = Object.assign(document.createElement('input'), { type: 'range', min: 0, max: t.capacity, value: t.population }); l.append(`${t.id} people `, r); r.onchange = () => grow(t.id, Number(r.value)); hud.append(l); }
  const keys = new Set(); addEventListener('keydown', e => keys.add(e.code)); addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
  renderer.domElement.onpointermove = (e) => { if (e.buttons) { yaw -= e.movementX * .003; pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * .003)); face(); } };
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); });
  go(q.get('view') ?? views[0]);
  let before = performance.now(), paused = q.has('bare');
  const frame = (now) => { requestAnimationFrame(frame); if (paused) return; const dt = Math.min(.1, (now - before) / 1000); before = now; shared.uTime.value = now / 1000; const v = (keys.has('ShiftLeft') ? 60 : 14) * dt, move = new THREE.Vector3((keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0), (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0), (keys.has('KeyS') ? 1 : 0) - (keys.has('KeyW') ? 1 : 0)); if (move.lengthSq()) { camera.position.add(move.multiplyScalar(v).applyQuaternion(camera.quaternion)); camera.position.y = Math.max(camera.position.y, world.sections.length ? -20 : world.grid.sample(world.fields.height, camera.position.x, camera.position.z) + 1.2); } draw(); };
  window.studio = { report, world, go, grow, scene, camera, renderer, plants, target, THREE, facts: () => ({ triangles: renderer.info.render.triangles, calls: renderer.info.render.calls, plants: plants.stats(), eye: camera.position.toArray().map(Math.round) }),
    shot(view, time = 20) { if (!go(view)) return false; shared.uTime.value = time; draw(true); draw(true); return true; },
    async bench(view, frames = 60) { if (!go(view)) return null; draw(true); draw(true); const gl = renderer.getContext(), px = new Uint8Array(4), out = []; for (let i = 0; i < frames; i++) { const t = performance.now(); yaw += .004; face(); shared.uTime.value += .016; draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out.push(performance.now() - t); } out.sort((a, b) => a - b); return { median: +out[frames >> 1].toFixed(1), p95: +out[Math.floor(frames * .95)].toFixed(1), triangles: renderer.info.render.triangles, calls: renderer.info.render.calls }; } };
  el('load').remove(); requestAnimationFrame(frame); window.ready = true;
} catch (error) { el('error').textContent = error.message; window.failed = error.stack; console.error(error); }
