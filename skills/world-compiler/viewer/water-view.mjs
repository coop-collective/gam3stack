import * as THREE from 'three';
import { hazeGLSL, shared } from './shading.mjs';

export function makeWater(world, sky) {
  const material = new THREE.ShaderMaterial({ transparent: true, side: THREE.DoubleSide, uniforms: { ...shared, uSky: { value: sky }, uSunColor: { value: new THREE.Color('#fff0d6') } },
    vertexShader: `attribute vec2 flow; varying vec3 vWorld; varying vec2 vFlow; void main() { vWorld = position; vFlow = flow; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`,
    fragmentShader: `varying vec3 vWorld; varying vec2 vFlow; uniform sampler2D uSky, uHeight, uBake; uniform float uTime, uSize; uniform vec3 uSunColor; ${hazeGLSL}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      float swell(vec2 p) { float s = 0., a = .5; mat2 r = mat2(.8,.6,-.6,.8); for (int i = 0; i < 5; i++) { s += a * (1. - abs(n2(p + uTime * .12 * float(i + 1)) * 2. - 1.)); p = r * p * 1.93 + 3.7; a *= .52; } return s; }
      vec3 sky(vec3 d) { d.y = abs(d.y) + .02; d = normalize(d); vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + .5, asin(clamp(d.y, -1., 1.)) / 3.1415927 + .5); return min(textureLod(uSky, uv, 2.).rgb, vec3(4.)); }
      void main() {
        bool river = dot(vFlow, vFlow) > .001; vec2 uv = vWorld.xz / uSize + .5; bool inside = all(greaterThan(uv, vec2(.001))) && all(lessThan(uv, vec2(.999)));
        float bed = inside ? texture2D(uHeight, uv).r : -40., depth = max(0., vWorld.y - bed); if (inside && depth <= 0.) discard;
        vec3 eye = cameraPosition - vWorld; float d = length(eye); eye /= d;
        vec2 p = river ? vWorld.xz * .8 - vFlow * uTime * 1.3 : vWorld.xz * .11 + vec2(uTime * .05, uTime * .03);
        float e = river ? .12 : .06, k = (river ? .1 : .34) / (1. + d * .006); float a = swell(p), b = swell(p + vec2(e, 0)), c = swell(p + vec2(0, e));
        vec2 q = vWorld.xz * 1.1 + uTime * .35; float r0 = n2(q), r1 = n2(q + vec2(.2, 0)), r2 = n2(q + vec2(0, .2)); float fine = .16 / (1. + d * .03);
        vec3 N = normalize(vec3((a - b) / e * k + (r0 - r1) * fine * 2., 1., (a - c) / e * k + (r0 - r2) * fine * 2.));
        float F = .02 + .98 * pow(1. - max(dot(N, eye), 0.), 5.); vec3 R = reflect(-eye, N); float lit = inside ? texture2D(uBake, uv).g : 1.;
        vec3 body = mix(vec3(.05, .23, .22), vec3(.008, .055, .085), smoothstep(.3, 9., depth)) * (.35 + .75 * lit); if (river) body = mix(vec3(.09, .1, .06), vec3(.02, .04, .03), smoothstep(.2, 1.8, depth)) * (.35 + .75 * lit);
        if (!river) body += vec3(.02, .1, .08) * a * (1. - smoothstep(0., 6., depth));
        float foam = 0.; if (!river) { float line = sin(depth * 5.5 + uTime * 1.1 + n2(vWorld.xz * .25) * 5.); foam = smoothstep(1.5, .05, depth) * smoothstep(.35, .95, line * .5 + .5 + n2(vWorld.xz * 1.9 + uTime * .3) * .5 - .2) + smoothstep(.22, .0, depth) * .8; foam *= .55 + .6 * n2(vWorld.xz * 5.); }
        else foam = smoothstep(.72, .95, a) * smoothstep(.9, .15, depth) * .3;
        vec3 color = mix(body, sky(R), F) + uSunColor * lit * pow(max(dot(R, uSun), 0.), 420.) * 9. * (1. - .5 * smoothstep(100., 900., d));
        color = mix(color, vec3(.9) * (.35 + .65 * lit), clamp(foam, 0., .85));
        float alpha = clamp(1. - exp(-depth * (river ? 1.05 : .62)) + F * .8 + foam, 0., 1.) * smoothstep(0., .08, depth);
        gl_FragColor = vec4(haze(color, vWorld, cameraPosition), alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  const pos = [], flow = [], idx = [], n = 24, R = 16000;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const f = (t) => { const s = t / n * 2 - 1; return Math.sign(s) * Math.abs(s) ** 2 * R; }; pos.push(f(i), 0, f(j)); flow.push(0, 0); }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
  for (const line of world.rivers) for (let i = 0; i < line.length; i++) {
    const p = line[i], a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1, dx = (b.x - a.x) / l, dz = (b.z - a.z) / l, w = p.w + 3.5, y = Math.max(p.y - .5, .01), v = pos.length / 3;
    pos.push(p.x - dz * w, y, p.z + dx * w, p.x + dz * w, y, p.z - dx * w); flow.push(dx, dz, dx, dz); if (i) idx.push(v - 2, v - 1, v, v, v - 1, v + 1);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('flow', new THREE.Float32BufferAttribute(flow, 2)); g.setIndex(idx);
  const mesh = new THREE.Mesh(g, material); mesh.frustumCulled = false; mesh.renderOrder = 5; return mesh;
}
