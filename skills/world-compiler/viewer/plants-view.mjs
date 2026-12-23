// Draws plants: scanned meshes near, lighter meshes further out, baked octahedral images in the distance.
// Trees and rocks are placed by the compiler. Shrubs and ground cover grow per tile around the camera.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { enhance, shared } from './shading.mjs';
import { leafShader, prepareMaterial } from './foliage.mjs';
import { plantRules, scatter } from '../src/biomes.mjs';

const RANGE = { tree: [26, 62, 105], rock: [30, 240], shrub: [14, 95], cover: [8, 24, 78] };
const FRAMES = 6, ATLAS = 1536;
const hemi = (u, v) => { const x = (u - v) / 2, z = (u + v) / 2, y = 1 - Math.abs(x) - Math.abs(z); const l = Math.hypot(x, y, z); return new THREE.Vector3(x / l, y / l, z / l); };

class Batch {
  constructor(parts, scene, shadow) {
    this.capacity = 0; this.count = 0; this.parts = parts; this.scene = scene; this.shadow = shadow; this.meshes = []; this.grow(64);
  }
  grow(capacity) {
    const data = new Float32Array(capacity * 16), tint = new Float32Array(capacity * 3); if (this.data) { data.set(this.data); tint.set(this.tint); }
    this.data = data; this.tint = tint; this.capacity = capacity; for (const m of this.meshes) { this.scene.remove(m); m.dispose(); }
    this.matrix = new THREE.InstancedBufferAttribute(data, 16).setUsage(THREE.DynamicDrawUsage); this.color = new THREE.InstancedBufferAttribute(tint, 3).setUsage(THREE.DynamicDrawUsage);
    this.meshes = this.parts.map(({ geometry, material }) => { const m = new THREE.InstancedMesh(geometry, material, capacity); m.instanceMatrix = this.matrix; if (!material.userData.bark) m.instanceColor = this.color; m.frustumCulled = false; m.castShadow = this.shadow; m.receiveShadow = true; m.matrixAutoUpdate = false; this.scene.add(m); return m; });
  }
  add(p, node, size, tint, squash = 1) {
    if (this.count === this.capacity) this.grow(this.capacity * 2);
    const o = this.count++ * 16, d = this.data, s = node.scale * size, c = Math.cos(p.turn), q = Math.sin(p.turn), t = node.at;
    const [ax, az] = p.tilt ?? [0, 0];
    d[o] = c * s; d[o + 1] = -(c * ax - q * az) * s; d[o + 2] = -q * s; d[o + 3] = 0; d[o + 4] = ax * s * squash; d[o + 5] = s * squash; d[o + 6] = az * s * squash; d[o + 7] = 0; d[o + 8] = q * s; d[o + 9] = -(q * ax + c * az) * s; d[o + 10] = c * s; d[o + 11] = 0;
    const lx = t.x * size, ly = t.y * size * squash, lz = t.z * size;
    d[o + 12] = p.x + c * lx + q * lz + ax * ly; d[o + 13] = p.y + ly; d[o + 14] = p.z - q * lx + c * lz + az * ly; d[o + 15] = 1;
    const i = (this.count - 1) * 3, v = .84 + (p.id & 255) / 255 * .32, w = ((p.id >>> 8 & 255) / 255 - .5) * .12; this.tint[i] = tint[0] * (v + w); this.tint[i + 1] = tint[1] * v; this.tint[i + 2] = tint[2] * (v - w);
  }
  flush() { this.matrix.clearUpdateRanges(); this.matrix.addUpdateRange(0, this.count * 16); this.color.clearUpdateRanges(); this.color.addUpdateRange(0, this.count * 3); this.matrix.needsUpdate = this.color.needsUpdate = true; for (const m of this.meshes) { m.count = this.count; m.visible = this.count > 0; } }
}

function bakeImages(renderer, node, size) {
  // Photograph the model from a hemisphere of directions: colour with opacity, then normals.
  const make = () => { const t = new THREE.WebGLRenderTarget(ATLAS, ATLAS, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.NoColorSpace }); t.texture.anisotropy = 4; return t; };
  const color = make(), normal = make(), scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-size.r, size.r, size.r, -size.r, .1, size.r * 6), cell = ATLAS / FRAMES;
  const swaps = [];
  node.traverse(o => { if (!o.isMesh) return; const m = o.material, common = { side: THREE.DoubleSide, uniforms: { map: { value: m.map }, cut: { value: m.alphaTest ? .35 : 0 } }, vertexShader: 'varying vec2 vUv; varying vec3 vN; void main() { vUv = uv; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }' };
    swaps.push([o, m, new THREE.ShaderMaterial({ ...common, fragmentShader: 'uniform sampler2D map; uniform float cut; varying vec2 vUv; void main() { vec4 c = texture2D(map, vUv); if (c.a < cut) discard; gl_FragColor = vec4(sqrt(c.rgb), 1.); }' }), new THREE.ShaderMaterial({ ...common, fragmentShader: `uniform sampler2D map; uniform float cut; varying vec2 vUv; varying vec3 vN; void main() { if (texture2D(map, vUv).a < cut) discard; vec3 n = normalize(vN); ${m.userData.foliage ? '' : 'if (!gl_FrontFacing) n = -n;'} gl_FragColor = vec4(n * .5 + .5, 1.); }` })]); });
  const holder = new THREE.Group(); const parent = node.parent; holder.add(node); scene.add(holder);
  const old = renderer.getRenderTarget(), clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha(), tone = renderer.toneMapping, auto = renderer.shadowMap.autoUpdate; renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.autoUpdate = false; renderer.autoClear = false;
  for (const [target, which, back] of [[color, 2, '#4a5230'], [normal, 3, '#8080ff']]) {
    for (const s of swaps) s[0].material = s[which];
    renderer.setRenderTarget(target); renderer.setClearColor(back, 0); renderer.clear();
    for (let j = 0; j < FRAMES; j++) for (let i = 0; i < FRAMES; i++) {
      const dir = hemi(i / (FRAMES - 1) * 2 - 1, j / (FRAMES - 1) * 2 - 1); camera.up.set(0, 1, 0); if (dir.y > .999) camera.up.set(0, 0, -1);
      camera.position.copy(dir).multiplyScalar(size.r * 3).add(new THREE.Vector3(0, size.mid, 0)); camera.lookAt(0, size.mid, 0); camera.updateMatrixWorld();
      target.viewport.set(i * cell, j * cell, cell, cell); target.scissor.set(i * cell, j * cell, cell, cell); target.scissorTest = true; renderer.setRenderTarget(target); renderer.render(scene, camera);
    }
    target.scissorTest = false; target.viewport.set(0, 0, ATLAS, ATLAS);
  }
  renderer.setRenderTarget(old); renderer.setClearColor(clear, alpha); renderer.toneMapping = tone; renderer.shadowMap.autoUpdate = auto; renderer.autoClear = true;
  for (const [o, m, a, b] of swaps) { o.material = m; a.dispose(); b.dispose(); } parent?.add(node);
  return { color: color.texture, normal: normal.texture };
}
const plane = new THREE.PlaneGeometry(2, 2);
function imageMaterial(art, size) {
  const extra = (shader) => {
    Object.assign(shader.uniforms, { uColorAtlas: { value: art.color }, uNormalAtlas: { value: art.normal } });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      varying vec2 vQuad; flat varying vec2 vFrame; flat varying mat3 vTurn;`)
      .replace('#include <begin_vertex>', `vec3 root = instanceMatrix[3].xyz; float grow = length(instanceMatrix[1].xyz); vec3 center = root + vec3(0, ${size.mid.toFixed(3)} * grow, 0);
        vec3 toEye = normalize(cameraPosition - center); mat3 turn = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz) / grow; vTurn = turn;
        vec3 localEye = transpose(turn) * toEye; localEye.y = max(localEye.y, .02); localEye /= abs(localEye.x) + abs(localEye.y) + abs(localEye.z);
        vFrame = vec2(localEye.x + localEye.z, localEye.z - localEye.x) * .5 + .5; vFrame = clamp(vFrame, 0., 1.) * ${(FRAMES - 1).toFixed(1)};
        vec3 right = normalize(vec3(toEye.z, 0., -toEye.x) + vec3(1e-5, 0, 0)), up = cross(toEye, right); vQuad = position.xy;
        vec3 transformed = center + (right * position.x + up * position.y) * ${size.r.toFixed(3)} * grow + toEye * ${(size.r * .25).toFixed(3)} * grow;`)
      .replace('place = instanceMatrix * place;', '');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vQuad; flat varying vec2 vFrame; flat varying mat3 vTurn; uniform sampler2D uColorAtlas, uNormalAtlas; vec3 gN;`)
      .replace('#include <map_fragment>', `
        float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); vec2 f = fract(vFrame), cell = floor(vFrame);
        cell += vec2(f.x > noise ? 1. : 0., f.y > fract(noise * 7.13 + .37) ? 1. : 0.); cell = min(cell, vec2(${(FRAMES - 1).toFixed(1)}));
        vec2 uv = (cell + clamp(vQuad * .5 + .5, .004, .996)) / ${FRAMES.toFixed(1)}; vec2 gx = dFdx(vQuad) * .5 / ${FRAMES.toFixed(1)}, gy = dFdy(vQuad) * .5 / ${FRAMES.toFixed(1)};
        vec4 texel = textureGrad(uColorAtlas, uv, gx, gy); if (texel.a < .32) discard; vec3 painted = texel.rgb / max(texel.a, .3); diffuseColor.rgb *= painted * painted * mix(.42, .95, smoothstep(-.9, .75, vQuad.y));
        vec4 nt = textureGrad(uNormalAtlas, uv, gx, gy); gN = normalize(vTurn * ((nt.rgb / max(nt.a, .3)) * 2. - 1.));`)
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(gN, 0.)).xyz);');
  };
  extra.key = `image${size.r.toFixed(2)}_${size.mid.toFixed(2)}`;
  return enhance(new THREE.MeshStandardMaterial({ roughness: .9, side: THREE.DoubleSide }), { leaf: true, extra });
}

export async function makePlants(world, art, renderer, scene, onProgress) {
  const loader = new GLTFLoader(), models = {}, { grid, fields } = world;
  const cover = plantRules(world, ['cover']), shrubs = plantRules(world, ['shrubs']);
  const names = [...new Set([...world.placed.map(p => p.model), ...cover.map(r => r.model), ...shrubs.map(r => r.model)])]; let done = 0;
  await Promise.all(names.map(async (name) => {
    const info = art.models[name]; if (!info) throw new Error(`Model "${name}" is not in the art folder. Add it to art.json, then fetch and prepare it.`);
    const gltf = await loader.loadAsync(`/art/${name}.glb`), kind = info.kind, variants = []; gltf.scene.updateMatrixWorld(true);
    const role = cover.some(r => r.model === name) ? 'cover' : kind === 'plant' ? 'shrub' : kind === 'tree' ? 'tree' : 'rock';
    for (let v = 0; v < info.variants.length; v++) {
      const levels = [];
      for (let l = 0; l < info.variants[v].tris.length; l++) {
        const node = gltf.scene.getObjectByName(`v${v}_l${l}`), at = { at: node.position.clone(), scale: node.scale.x }, parts = [];
        node.traverse(o => { if (!o.isMesh) return; let m = o.material; if (!m.userData.ready) { prepareMaterial(m); m.userData.ready = true; }
          const key = `${m.uuid}_${v}_${l}`; const own = m.clone(); own.userData = { ...m.userData }; if (role === 'cover' || l > 0) own.normalMap = null;
          if (own.alphaTest) own.alphaToCoverage = true;
          own.userData.bark = role === 'tree' && !m.userData.foliage; enhance(own, { leaf: !!m.userData.foliage, wind: role === 'rock' ? 0 : role === 'tree' ? .0011 : .16, base: -at.at.y / at.scale }); parts.push({ geometry: o.geometry, material: own }); });
        levels.push({ node: at, batch: new Batch(parts, scene, role === 'tree' || role === 'rock' || (role === 'shrub' && l === 0)), object: node });
      }
      const entry = { levels, height: info.variants[v].height, radius: info.variants[v].radius };
      variants.push(entry);
    }
    models[name] = { name, kind, role, variants }; onProgress?.(++done / names.length);
  }));
  for (const m of Object.values(models)) if (m.role === 'tree') for (const [i, v] of m.variants.entries()) {
    if (i > 1) { v.image = m.variants[i % 2].image; v.imageScale = v.height / m.variants[i % 2].height; continue; }
    const size = { mid: v.height * .5, r: Math.max(v.height * .52, v.radius * 1.03) }; v.imageScale = 1;
    v.image = new Batch([{ geometry: plane, material: imageMaterial(bakeImages(renderer, v.levels[m.name.startsWith('quiver') ? 1 : 0].object, size), size) }], scene, false);
  }
  const plain = [1, 1, 1], imageNode = { at: new THREE.Vector3(), scale: 1 };
  // Static plants, sorted into tiles.
  const T = 64, tiles = new Map();
  for (const p of world.placed) { const key = `${Math.floor(p.x / T)},${Math.floor(p.z / T)}`; let t = tiles.get(key); if (!t) tiles.set(key, t = { x: (Math.floor(p.x / T) + .5) * T, z: (Math.floor(p.z / T) + .5) * T, lo: 1e9, hi: -1e9, list: [] }); t.lo = Math.min(t.lo, p.y); t.hi = Math.max(t.hi, p.y + 24);
    const m = models[p.model]; p.m = m; p.v = m.variants[(p.id >>> 16) % m.variants.length]; if (m.role === 'rock') { p.y -= p.v.height * p.size * .16; const e = 2, sx = (grid.sample(fields.height, p.x + e, p.z) - grid.sample(fields.height, p.x - e, p.z)) / (2 * e), sz = (grid.sample(fields.height, p.x, p.z + e) - grid.sample(fields.height, p.x, p.z - e)) / (2 * e); p.tilt = [-sx * .7, -sz * .7]; } else p.y -= .08 * p.size; t.list.push(p); }
  const grown = new Map();
  const tile = (kind, rules, size, i, j) => {
    const key = `${kind}${i},${j}`; let t = grown.get(key); if (t) { t.used = clock; return t; } if (budget <= 0) { waiting++; return null; }
    budget--; t = { list: [], used: clock, x: (i + .5) * size, z: (j + .5) * size };
    for (const rule of rules) scatter(world, rule, i * size, j * size, size, (x, y, z, s, turn, id) => { const m = models[rule.model], e = 1.2; t.list.push({ x, y: y - .02 * s, z, size: s, turn, id, m, v: m.variants[(id >>> 16) % m.variants.length], rule, tilt: [-(grid.sample(fields.height, x + e, z) - grid.sample(fields.height, x - e, z)) / (2 * e), -(grid.sample(fields.height, x, z + e) - grid.sample(fields.height, x, z - e)) / (2 * e)] }); });
    grown.set(key, t); return t;
  };
  let clock = 0, budget = 0, waiting = 0; const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), ball = new THREE.Sphere(), last = new THREE.Matrix4();
  const batches = Object.values(models).flatMap(m => m.variants.flatMap(v => [...v.levels.map(l => l.batch), ...(v.image && v.imageScale === 1 ? [v.image] : [])]));
  return { models, get pending() { return waiting; },
    regrow() { grown.clear(); last.identity(); },
    update(camera, rush = false) {
      pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); if (!waiting && pv.equals(last)) return; last.copy(pv);
      frustum.setFromProjectionMatrix(pv); clock++; budget = rush ? 4000 : 10; waiting = 0; for (const b of batches) b.count = 0;
      const { x: ex, y: ey, z: ez } = camera.position, seen = (x, y, z, r) => { ball.center.set(x, y, z); ball.radius = r; return frustum.intersectsSphere(ball); };
      for (const t of tiles.values()) {
        const far = Math.hypot(t.x - ex, t.z - ez); if (far > 170 && !seen(t.x, (t.lo + t.hi) / 2, t.z, 46 + (t.hi - t.lo) / 2)) continue;
        for (const p of t.list) {
          const d = Math.hypot(p.x - ex, p.y + 4 - ey, p.z - ez), tall = p.v.height * p.size, limits = RANGE[p.m.role], bias = 1 + ((p.id & 63) / 63 - .5) * .16;
          if (far <= 170 && d > 75 && !seen(p.x, p.y + tall / 2, p.z, tall)) continue;
          const tint = p.rule.tint ?? plain, k = d * bias / (p.m.role === 'tree' ? Math.max(.45, Math.min(1.25, tall / 11)) : Math.max(.6, Math.min(3, tall)));
          let l = 0; while (l < limits.length && k > limits[l]) l++;
          if (l < p.v.levels.length) p.v.levels[l].batch.add(p, p.v.levels[l].node, p.size, tint); else if (p.v.image) p.v.image.add(p, imageNode, p.size * p.v.imageScale, tint);
        }
      }
      for (const [kind, rules, size] of [['shrub', shrubs, 32], ['cover', cover, 16]]) {
        const limits = RANGE[kind], reach = limits.at(-1), high = ey - grid.sample(fields.height, ex, ez); if (high > reach) continue;
        for (let j = Math.floor((ez - reach) / size); j <= Math.floor((ez + reach) / size); j++) for (let i = Math.floor((ex - reach) / size); i <= Math.floor((ex + reach) / size); i++) {
          const cx = (i + .5) * size, cz = (j + .5) * size; if (Math.hypot(cx - ex, cz - ez) > reach + size * .7 || Math.abs(cx) > grid.half || Math.abs(cz) > grid.half) continue;
          const y = grid.sample(fields.height, cx, cz); if (!seen(cx, y, cz, size * 1.1)) continue; const t = tile(kind, rules, size, i, j); if (!t) continue;
          for (const p of t.list) { const d = Math.hypot(p.x - ex, p.y - ey, p.z - ez); if (d > reach) continue; const k = d * (1 + ((p.id & 63) / 63 - .5) * .3), fade = Math.min(1, (reach - d) / (reach * .22)); let l = 0; while (l < p.v.levels.length - 1 && k > limits[l]) l++; p.v.levels[l].batch.add(p, p.v.levels[l].node, p.size, p.rule.tint ?? plain, fade); }
        }
      }
      if (grown.size > 900) for (const [key, t] of grown) if (clock - t.used > 240) grown.delete(key);
      for (const b of batches) b.flush();
    },
    stats() { const out = {}; for (const m of Object.values(models)) out[m.name] = m.variants.map(v => [...v.levels.map(l => l.batch.count), v.image?.count ?? 0].join('/')); return out; } };
}
