// One place that adds world effects to standard materials: baked sun and sky light, haze, wind and leaf light.
import * as THREE from 'three';
import { leafShader } from './foliage.mjs';

export const shared = {
  uTime: { value: 0 }, uBake: { value: null }, uHeight: { value: null }, uSize: { value: 1 }, uSun: { value: new THREE.Vector3(0, 1, 0) },
  uSkyBlur: { value: null }, uDensity: { value: .00022 }, uShadowFar: { value: 80 }, uWind: { value: .6 }, uCave: { value: 0 },
};
export const hazeGLSL = /* glsl */`
uniform vec3 uSun; uniform float uDensity; uniform sampler2D uSkyBlur;
vec3 haze(vec3 color, vec3 at, vec3 eye) {
  vec3 ray = at - eye; float d = length(ray); ray /= max(d, .001);
  float k = .0065, lift = exp(-max(eye.y, 0.) * k) * (abs(ray.y) < 1e-4 ? d : (1. - exp(-ray.y * d * k)) / (ray.y * k));
  float f = 1. - exp(-lift * uDensity - d * uDensity * .22);
  // The air takes the colour of the sky behind it, just above the horizon.
  vec3 air = min(textureLod(uSkyBlur, vec2(atan(ray.z, ray.x) / 6.2831853 + .5, .5 + max(asin(clamp(ray.y, -1., 1.)), .035) / 3.1415927), 5.).rgb, vec3(1.6));
  return mix(color, air, max(clamp(f, 0., .94), smoothstep(5000., 14000., d)));
}`;
export function enhance(material, { leaf = false, wind = 0, base = 0, extra } = {}) {
  material.fog = false;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, { uBase: { value: base } });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vWorld; varying float vRoot; uniform float uTime, uWind, uBase;`)
      .replace('#include <project_vertex>', `
      vec4 place = vec4(transformed, 1.);
      #ifdef USE_INSTANCING
        place = instanceMatrix * place;
      #endif
      place = modelMatrix * place;
      vRoot = 1.;
      ${wind ? /* glsl */`{
        float tall = max(0., (transformed.y + uBase) * length(instanceMatrix[1].xyz)); vec3 root = instanceMatrix[3].xyz; ${wind > .01 ? 'vRoot = mix(.42, 1.08, smoothstep(0., .4, tall));' : ''}
        float gust = sin(uTime * .9 + root.x * .045 + root.z * .03) * .5 + .5, flutter = sin(uTime * 3.1 + place.x * 1.7 + place.y * 1.3 + place.z * 1.1);
        float bend = ${wind.toFixed(4)} * uWind * tall * tall / (1. + tall * .55);
        place.x += bend * (gust + .25 * flutter); place.z += bend * .45 * (gust * .6 + .3 * flutter);
      }` : ''}
      vWorld = place.xyz; vec4 mvPosition = viewMatrix * place; gl_Position = projectionMatrix * mvPosition;`);
    let f = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWorld; varying float vRoot; uniform sampler2D uBake; uniform float uSize, uShadowFar; ${hazeGLSL}`);
    if (leaf) { const s = { fragmentShader: f }; leafShader(s); f = s.fragmentShader; }
    // uBake: r sky visibility, g terrain sun, b canopy sun.
    f = f.replace('#include <lights_fragment_begin>', `material.diffuseContribution *= vRoot;
      vec4 bake = texture2D(uBake, vWorld.xz / uSize + .5); float far = smoothstep(uShadowFar * .72, uShadowFar * .95, distance(vWorld, cameraPosition));
      float sunBake = bake.g * mix(1., ${leaf ? 'mix(bake.b, 1., .55)' : 'bake.b'}, far);
      ` + THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= sunBake;'))
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
      { float sky = mix(1., bake.r, ${leaf ? '.5' : '.9'}); reflectedLight.indirectDiffuse *= sky; reflectedLight.indirectSpecular *= sky * sky${leaf ? ' * .25; reflectedLight.directSpecular *= .3' : ''}; }`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
      gl_FragColor.rgb = haze(gl_FragColor.rgb, vWorld, cameraPosition);`);
    shader.fragmentShader = f;
    extra?.(shader);
  };
  material.customProgramCacheKey = () => `${leaf}${wind}${extra ? extra.key ?? extra.toString().length : ''}`;
  return material;
}
