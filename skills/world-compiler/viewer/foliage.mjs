import * as THREE from 'three';

// Leaves are thin: keep the baked crown normal on both faces, wrap the light around and let some sun through.
const lit = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
  'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution );',
  `float wrapped = saturate( ( dot( geometryNormal, directLight.direction ) + .4 ) / 1.4 );
	float through = pow( saturate( dot( geometryViewDir, - directLight.direction ) ), 4.0 ) * .55 + .1;
	reflectedLight.directDiffuse += ( wrapped + through * vec3( .95, 1.1, .45 ) ) * directLight.color * BRDF_Lambert( material.diffuseContribution );`);
if (lit === THREE.ShaderChunk.lights_physical_pars_fragment) throw new Error('Three.js lighting source changed. Update foliage.mjs.');

export function leafShader(shader) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <lights_physical_pars_fragment>', lit)
    .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace(/gl_FrontFacing \? 1\.0 : - 1\.0/g, '1.0'))
    .replace('#include <lights_physical_fragment>', `{ vec3 toEye = normalize( vViewPosition ); float facing = dot( normal, toEye );
	if ( facing < .08 ) normal = normalize( normal + toEye * ( .08 - facing ) ); }
	#include <lights_physical_fragment>
	material.specularColor *= .35; material.specularColorBlended *= .35; material.roughness = max( material.roughness, .6 );`);
}

export function prepareMaterial(material, anisotropy = 8) {
  for (const key of ['map', 'normalMap', 'roughnessMap']) if (material[key]) material[key].anisotropy = anisotropy;
  if (material.userData.foliage) {
    material.side = THREE.DoubleSide;
    material.roughness = .78;
    if (material.alphaTest) material.alphaTest = .35;
    material.onBeforeCompile = leafShader;
  }
  return material;
}
