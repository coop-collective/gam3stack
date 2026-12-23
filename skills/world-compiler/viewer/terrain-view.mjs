import * as THREE from 'three';
import { enhance, shared } from './shading.mjs';

const loadImage = async (url) => createImageBitmap(await (await fetch(url)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
async function pixels(url, size) {
  const image = await loadImage(url), canvas = new OffscreenCanvas(size, size), c = canvas.getContext('2d', { willReadFrequently: true });
  c.imageSmoothingQuality = 'high'; c.drawImage(image, 0, 0, size, size); image.close(); return c.getImageData(0, 0, size, size).data;
}
// Colour + height in one array, normal + roughness + occlusion in another.
export async function surfaceArrays(names, table, size = 1024) {
  const n = size * size * 4, color = new Uint8Array(n * names.length), detail = new Uint8Array(n * names.length);
  await Promise.all(names.map(async (name, layer) => {
    const dir = `/art/${table[name].path}`, [c, h, nor, arm] = await Promise.all(['color', 'height', 'normal', 'arm'].map(k => pixels(`${dir}/${k}.jpg`, size)));
    let lo = 255, hi = 0; for (let i = 0; i < n; i += 64) { lo = Math.min(lo, h[i]); hi = Math.max(hi, h[i]); }
    for (let i = 0, o = layer * n; i < n; i += 4) { color[o + i] = c[i]; color[o + i + 1] = c[i + 1]; color[o + i + 2] = c[i + 2]; color[o + i + 3] = (h[i] - lo) / (hi - lo || 1) * 255; detail[o + i] = nor[i]; detail[o + i + 1] = nor[i + 1]; detail[o + i + 2] = arm[i + 1]; detail[o + i + 3] = arm[i]; }
  }));
  return [color, detail].map((data) => { const t = new THREE.DataArrayTexture(data, size, size, names.length); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; });
}

export function bakeLight(world, sun) {
  // March every cell toward the sun, and compare it with its surroundings for sky light.
  const { grid, fields } = world, { n } = grid, h = fields.height, out = new Uint8Array(n * n * 4), wide = grid.blur(h, 26), tight = grid.blur(h, 7);
  const l = Math.hypot(sun.x, sun.z), dx = sun.x / l, dz = sun.z / l, rise = sun.y / l;
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    let lit = 1, y = h[k] + .8;
    if (h[k] > -4) for (let d = 5; d < 620; d *= 1.17) { const x = grid.x(i) + dx * d, z = grid.x(j) + dz * d; if (Math.abs(x) > grid.half || Math.abs(z) > grid.half) break; const gap = y + rise * d - grid.sample(h, x, z); lit = Math.min(lit, Math.max(0, .5 + gap / (d * .05 + 1.5))); if (!lit) break; }
    const dip = Math.max(0, wide[k] - h[k]) / 26 + Math.max(0, tight[k] - h[k]) / 7, shade = fields.shade[k];
    const wall = Math.min(1, fields.built[k] / 3.5) * .35 + .65;
    out[k * 4] = 255 * Math.max(.25, (1 - Math.min(.6, dip)) * (1 - shade * .48)) * wall; out[k * 4 + 1] = 255 * lit; out[k * 4 + 2] = 255 * (1 - shade * .72); out[k * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(out, n, n); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
export function heightTexture(world) {
  const half = new Uint16Array(world.fields.height.length); for (let k = 0; k < half.length; k++) half[k] = THREE.DataUtils.toHalfFloat(world.fields.height[k]);
  const t = new THREE.DataTexture(half, world.grid.n, world.grid.n, THREE.RedFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

export async function makeTerrain(world, art) {
  const { grid, fields, ground } = world, { n, cell } = grid, h = fields.height, table = art.surfaces;
  const [colors, details] = await surfaceArrays(ground.names, table), masks = [], repaint = () => masks.forEach((t, m) => { fill(t.image.data, m); t.needsUpdate = true; });
  const fill = (data, m) => { for (let c = 0; c < 4; c++) { const layer = ground.layers[m * 4 + c]; if (layer) for (let k = 0; k < n * n; k++) data[k * 4 + c] = layer[k]; } };
  for (let m = 0; m * 4 < ground.names.length; m++) {
    const data = new Uint8Array(n * n * 4); fill(data, m);
    const t = new THREE.DataTexture(data, n, n); t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; masks.push(t);
  }

  const normal = new Uint8Array(n * n * 4);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) { const x = h[j * n + Math.max(0, i - 1)] - h[j * n + Math.min(n - 1, i + 1)], z = h[Math.max(0, j - 1) * n + i] - h[Math.min(n - 1, j + 1) * n + i], y = 2 * cell, l = Math.hypot(x, y, z); normal[k * 4] = (x / l * .5 + .5) * 255; normal[k * 4 + 1] = (z / l * .5 + .5) * 255; normal[k * 4 + 2] = y / l * 255; normal[k * 4 + 3] = 255; }
  const normals = new THREE.DataTexture(normal, n, n); normals.minFilter = normals.magFilter = THREE.LinearFilter; normals.needsUpdate = true;
  const count = ground.names.length, own = { uColors: { value: colors }, uDetails: { value: details }, uNormals: { value: normals }, uMasks: { value: [0, 1, 2, 3].map(m => masks[m] ?? masks[0]) }, uTile: { value: ground.names.map(s => world.config.surfaces?.[s]?.tileM ?? table[s].tileM) }, uTint: { value: ground.names.map(s => new THREE.Vector3(...(world.config.surfaces?.[s]?.tint ?? [1, 1, 1]))) }, uSteep: { value: ground.names.map(s => s.startsWith('cliff') ? 1 : 0) },
    uHoles: { value: Array.from({ length: 4 }, (_, i) => { const b = world.sections[i]?.box; return b ? new THREE.Vector4(b.lo.x + cell, b.lo.z + cell, b.hi.x - cell, b.hi.z - cell) : new THREE.Vector4(1e9, 1e9, 1e9, 1e9); }) } };
  const rock = Math.max(0, ground.names.indexOf('cliff'));
  const extra = (voxel) => {
    const run = (shader) => {
      Object.assign(shader.uniforms, own);
      if (voxel) shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float depth, daylight; varying float vDepth, vDay; varying vec3 vNor;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDepth = depth; vDay = daylight; vNor = normal;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
        ${voxel ? 'varying float vDepth, vDay; varying vec3 vNor;' : ''}
        uniform highp sampler2DArray uColors, uDetails; uniform sampler2D uMasks[4], uNormals; uniform float uTile[${count}], uSteep[${count}]; uniform vec4 uHoles[4]; uniform vec3 uTint[${count}];
        vec4 gColor; vec3 gNormal; float gRough, gAO;
        float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); vec4 h = fract(sin(vec4(dot(i, vec2(127.1,311.7)), dot(i+vec2(1,0), vec2(127.1,311.7)), dot(i+vec2(0,1), vec2(127.1,311.7)), dot(i+vec2(1,1), vec2(127.1,311.7)))) * 43758.5); return mix(mix(h.x,h.y,f.x), mix(h.z,h.w,f.x), f.y); }
        void take(int q, float w, vec3 at, vec3 dx, vec3 dy, vec3 N, float far, inout vec4 c, inout vec3 bump, inout vec2 ra) {
          float s = 1. / uTile[q]; vec3 b = pow(abs(N), vec3(uSteep[q] > .5 ? 3. : 40.)); if (uSteep[q] < .5) b = vec3(0,1,0); b /= b.x + b.y + b.z;
          c = vec4(0); bump = vec3(0); ra = vec2(0);
          for (int a = 0; a < 3; a++) {
            float v = b[a]; if (v < .04) continue;
            vec2 u = a == 0 ? vec2(at.z, -at.y) : a == 1 ? at.xz : vec2(at.x, -at.y), ux = a == 0 ? vec2(dx.z, -dx.y) : a == 1 ? dx.xz : vec2(dx.x, -dx.y), uy = a == 0 ? vec2(dy.z, -dy.y) : a == 1 ? dy.xz : vec2(dy.x, -dy.y);
            // Slide the scan by a slowly changing amount, so no pattern repeats across the ground.
            float k = n2(u * .055 + float(q) * 7.3) * 9., i = floor(k), f = smoothstep(.25, .75, fract(k)); vec2 oa = sin(vec2(3., 7.) * i), ob = sin(vec2(3., 7.) * (i + 1.)); ux *= s; uy *= s; u *= s;
            vec4 t = mix(textureGrad(uColors, vec3(u + oa, q), ux, uy), textureGrad(uColors, vec3(u + ob, q), ux, uy), f), d = textureGrad(uDetails, vec3(u + (f < .5 ? oa : ob), q), ux, uy);
            vec2 w2 = mat2(.8, .6, -.6, .8) * u * .23; vec4 t2 = far > .02 ? textureGrad(uColors, vec3(w2, q), ux * .23, uy * .23) : t;
            t.rgb = mix(t.rgb, t2.rgb, uSteep[q] > .5 ? .4 * far : .72 * far); c += t * v; vec2 m = (d.xy * 2. - 1.) * (uSteep[q] > .5 ? 1.7 - .5 * far : 1. - .6 * far); ra += d.zw * v;
            bump += v * (a == 0 ? vec3(0, m.y, m.x) : a == 1 ? vec3(m.x, 0, -m.y) : vec3(m.x, m.y, 0));
          }
        }`)
        .replace('#include <map_fragment>', `
        ${voxel ? 'vec3 N = normalize(vNor);' : `for (int i = 0; i < 4; i++) if (vWorld.x > uHoles[i].x && vWorld.x < uHoles[i].z && vWorld.z > uHoles[i].y && vWorld.z < uHoles[i].w) discard;
        vec4 nt = texture2D(uNormals, vWorld.xz / uSize + .5); vec3 N = normalize(vec3(nt.x * 2. - 1., nt.z, nt.y * 2. - 1.));`}
        {
          vec2 uv = vWorld.xz / uSize + .5; float wobble = n2(vWorld.xz * 1.3) - .5; vec2 uw = uv + vec2(wobble, n2(vWorld.zx * 1.1) - .5) * 1.1 / uSize;
          float w[16]; vec4 m0 = texture2D(uMasks[0], uw), m1 = texture2D(uMasks[1], uw), m2 = texture2D(uMasks[2], uw), m3 = texture2D(uMasks[3], uw);
          for (int i = 0; i < 4; i++) { w[i] = m0[i]; w[4+i] = m1[i]; w[8+i] = m2[i]; w[12+i] = m3[i]; }
          ${voxel ? `float under = smoothstep(.8, 2.2, vDepth); for (int i = 0; i < ${count}; i++) w[i] *= 1. - under; w[${rock}] += under;` : ''}
          vec3 dx = dFdx(vWorld), dy = dFdy(vWorld); float far = smoothstep(12., 140., distance(vWorld, cameraPosition));
          vec4 cs[4]; vec3 bs[4]; vec2 rs[4]; float hs[4]; int used = 0; float top = 0.;
          for (int q = 0; q < ${count}; q++) { if (w[q] < .035 || used > 3) continue; vec4 c; vec3 b; vec2 r; take(q, w[q], vWorld, dx, dy, N, far, c, b, r); c.rgb *= pow(uTint[q], vec3(.4545)); cs[used] = c; bs[used] = b; rs[used] = r; hs[used] = w[q] * 1.25 + c.a * .55 * (1. - far * .7); top = max(top, hs[used]); used++; }
          gColor = vec4(0); vec3 bump = vec3(0); vec2 ra = vec2(0); float sum = 0.;
          for (int i = 0; i < used; i++) { float v = max(0., hs[i] - top + .22); sum += v; gColor += cs[i] * v; bump += bs[i] * v; ra += rs[i] * v; }
          sum = max(sum, 1e-4); gColor /= sum; bump /= sum; ra /= sum; gColor.rgb = pow(gColor.rgb, vec3(2.2));
          float big = n2(vWorld.xz / 37.) * .6 + n2(vWorld.xz / 9.) * .4; gColor.rgb *= .8 + .42 * big;
          float wet = 1. - smoothstep(.05, 1.1, vWorld.y); gColor.rgb *= 1. - .5 * wet; gRough = mix(ra.x, .35, wet * .7); gAO = ra.y;
          ${voxel ? 'gAO *= mix(1., .55, under);' : ''}
          gNormal = normalize(N + bump * 1.15);
        }
        diffuseColor.rgb = gColor.rgb;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gRough, .25, 1.);')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(gNormal, 0.)).xyz);')
        .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= gAO; ${voxel ? 'reflectedLight.indirectDiffuse *= mix(1., vDay, smoothstep(.5, 3., vDepth)); reflectedLight.indirectSpecular *= mix(1., vDay * .4, smoothstep(.5, 3., vDepth));' : ''}\n#include <aomap_fragment>`);
    };
    run.key = voxel ? 'voxel' : 'terrain'; return run;
  };
  const material = (voxel) => enhance(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), { extra: extra(voxel) });
  // enhance() runs the shared patches first and `extra` last, so replaced chunks must still exist there.
  const surface = material(false), group = new THREE.Group(), fine = Math.max(1, Math.round(2 / cell)), size = 64 * fine, across = (n - 1) / size, chunks = [];
  const build = (ci, cj, step) => {
    const q = size / step, m = q + 1, pos = new Float32Array((m * m + 4 * m) * 3), idx = []; let v = 0;
    const put = (i, j, drop) => { const a = ci * size + i * step, b = cj * size + j * step; pos[v * 3] = grid.x(a); pos[v * 3 + 1] = h[b * n + a] - drop; pos[v * 3 + 2] = grid.x(b); return v++; };
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) put(i, j, 0);
    for (let j = 0; j < q; j++) for (let i = 0; i < q; i++) { const a = j * m + i; (i + j) % 2 ? idx.push(a, a + m, a + 1, a + 1, a + m, a + m + 1) : idx.push(a, a + m, a + m + 1, a, a + m + 1, a + 1); }
    const edge = (f, flip) => { let last = -1, lastTop; for (let t = 0; t < m; t++) { const [i, j] = f(t), topV = j * m + i, low = put(i, j, step * 1.6 + .4); if (last >= 0) flip ? idx.push(lastTop, topV, last, topV, low, last) : idx.push(lastTop, last, topV, topV, last, low); last = low; lastTop = topV; } };
    edge(t => [t, 0], true); edge(t => [t, q], false); edge(t => [0, t], false); edge(t => [q, t], true);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setIndex(idx); g.computeBoundingSphere(); return g;
  };
  for (let cj = 0; cj < across; cj++) for (let ci = 0; ci < across; ci++) {
    const mesh = new THREE.Mesh(build(ci, cj, 4 * fine), surface); mesh.receiveShadow = true; mesh.castShadow = false;
    const c = mesh.geometry.boundingSphere.center; chunks.push({ mesh, levels: { [4 * fine]: mesh.geometry }, ci, cj, x: c.x, z: c.z }); group.add(mesh);
  }
  for (const s of world.sections) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(s.position, 3)); g.setAttribute('normal', new THREE.BufferAttribute(s.normal, 3)); g.setAttribute('depth', new THREE.BufferAttribute(s.depth, 1)); { const e = s.entrance, x = e.x + Math.sin(e.angle) * e.face, z = e.z + Math.cos(e.angle) * e.face, day = new Float32Array(s.depth.length); for (let i = 0; i < day.length; i++) day[i] = .05 + 1.1 * Math.exp(-Math.max(0, Math.hypot(s.position[i * 3] - x, s.position[i * 3 + 2] - z) - 3) / 11); g.setAttribute('daylight', new THREE.BufferAttribute(day, 1)); } g.setIndex(new THREE.BufferAttribute(s.index, 1));
    const m = new THREE.Mesh(g, material(true)); m.material.side = THREE.DoubleSide; m.material.shadowSide = THREE.DoubleSide; m.castShadow = m.receiveShadow = true; group.add(m);
  }
  return { group, repaint, update(camera) {
    for (const c of chunks) { const d = Math.max(0, Math.hypot(c.x - camera.position.x, c.z - camera.position.z) - 90), step = d < 40 ? 1 : d < 110 ? fine : d < 480 ? 2 * fine : 4 * fine; const g = c.levels[step] ??= build(c.ci, c.cj, step); if (c.mesh.geometry !== g) c.mesh.geometry = g; }
  } };
}
