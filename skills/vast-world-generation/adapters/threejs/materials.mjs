import * as THREE from 'three';

const surfaceLayers = [['forestFloor', 3], ['cliff', 4], ['riverbed', 2]];

export async function loadSurfaces(data, source) {
  if (!data) return null;
  const loader = new THREE.TextureLoader();
  const layers = await Promise.all(surfaceLayers.map(async ([name, defaultTileM]) => {
    const { tileM = defaultTileM, ...paths } = data[name] ?? {};
    if (!Number.isFinite(tileM) || tileM <= 0) throw new Error(`Invalid ${name} texture scale`);
    const textures = await Promise.all(['color', 'normal', 'orm'].map(async role => {
      if (typeof paths[role] !== 'string' || !paths[role]) throw new Error(`Missing ${name} ${role} map`);
      const texture = await loader.loadAsync(new URL(paths[role], source).href);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      if (role === 'color') texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      return texture;
    }));
    const [color, normal, orm] = textures;
    return [name, { color, normal, orm, tileM }];
  }));
  return Object.fromEntries(layers);
}

// Sample in texture space before lighting. A small nearest-neighbor grid preserves
// the distinction between averaging linear albedo and converting averaged sRGB.
export function averageSurfaceLayers(surfaces) {
  if (!surfaces) return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.imageSmoothingEnabled = false;
  context.globalCompositeOperation = 'copy';
  const pixel = new THREE.Color();
  function mean(texture, colorSpace) {
    const { image } = texture;
    const width = Math.min(canvas.width, image.width), height = Math.min(canvas.height, image.height);
    context.drawImage(image, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const sum = new THREE.Color(0);
    for (let i = 0; i < data.length; i += 4) {
      sum.add(pixel.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, colorSpace));
    }
    return sum.multiplyScalar(1 / (width * height));
  }
  try {
    return Object.fromEntries(surfaceLayers.map(([name]) => [name, {
      color: mean(surfaces[name].color, THREE.SRGBColorSpace),
      orm: mean(surfaces[name].orm, THREE.LinearSRGBColorSpace),
    }]));
  } catch (error) {
    if (error.name === 'SecurityError') return null;
    throw error;
  }
}

const albedo = /* glsl */ `
  vec3 worldNormal = normalize(ravineNormal);
  vec3 p = ravineWorld;
  float brokenRock = sin(dot(p, vec3(.48, .23, .42))) * sin(dot(p, vec3(.35, -.27, .31)));
  float cliffWeight = 1.0 - smoothstep(.46, .83, worldNormal.y + .12 * brokenRock);
  float dampWeight = 1.0 - smoothstep(.20, 4.7, p.y - ravineWater + 0.75 * brokenRock);
  float macroColor = .82 + .18 * sin(p.x * .041 + sin(p.z * .038)) * sin(p.z * .053);
`;

const mappedAlbedo = /* glsl */ `
  vec2 groundUv = vec2(p.x, -p.z);
  float xSide = worldNormal.x >= 0.0 ? 1.0 : -1.0;
  float zSide = worldNormal.z >= 0.0 ? 1.0 : -1.0;
  vec2 cliffX = vec2(-xSide * p.z, p.y) / cliffTileM;
  vec2 cliffZ = vec2(zSide * p.x, p.y) / cliffTileM;
  vec2 cliffWeights = abs(worldNormal.xz) + .0001;
  cliffWeights *= cliffWeights;
  cliffWeights /= cliffWeights.x + cliffWeights.y;
  vec2 forestUv = groundUv / forestFloorTileM;
  vec2 dampUv = groundUv / riverbedTileM;
  vec3 woods = texture2D(forestFloorColor, forestUv).rgb;
  vec3 bank = texture2D(riverbedColor, dampUv).rgb;
  vec3 rock = texture2D(cliffColor, cliffX).rgb * cliffWeights.x + texture2D(cliffColor, cliffZ).rgb * cliffWeights.y;
  vec3 ravineOrm = mix(texture2D(forestFloorOrm, forestUv).rgb, texture2D(riverbedOrm, dampUv).rgb, dampWeight);
  ravineOrm = mix(ravineOrm, texture2D(cliffOrm, cliffX).rgb * cliffWeights.x + texture2D(cliffOrm, cliffZ).rgb * cliffWeights.y, cliffWeight);
`;

const averageAlbedo = /* glsl */ `
  vec3 woods = forestFloorColor;
  vec3 bank = riverbedColor;
  vec3 rock = cliffColor;
  vec3 ravineOrm = mix(mix(forestFloorOrm, riverbedOrm, dampWeight), cliffOrm, cliffWeight);
`;

const blendSurfaceAlbedo = /* glsl */ `
  rock *= mix(vec3(.84, .91, .81), vec3(1.05, 1.02, .94), .5 + .5 * brokenRock);
  diffuseColor.rgb *= 1.26 * macroColor * mix(mix(woods, bank * .76, dampWeight), rock, cliffWeight);
`;

const mappedNormals = /* glsl */ `
  vec2 forestBump = texture2D(forestFloorNormal, forestUv).xy * 2.0 - 1.0;
  vec2 bankBump = texture2D(riverbedNormal, dampUv).xy * 2.0 - 1.0;
  vec2 rockXBump = texture2D(cliffNormal, cliffX).xy * 2.0 - 1.0;
  vec2 rockZBump = texture2D(cliffNormal, cliffZ).xy * 2.0 - 1.0;
  vec2 flatBump = mix(forestBump, bankBump, dampWeight);
  vec3 rockBump = vec3(0.0, rockXBump.y, -xSide * rockXBump.x) * cliffWeights.x
                 + vec3(zSide * rockZBump.x, rockZBump.y, 0.0) * cliffWeights.y;
  vec3 bump = mix(vec3(flatBump.x, 0.0, -flatBump.y), rockBump, cliffWeight);
  vec3 tangentBump = bump - worldNormal * dot(worldNormal, bump);
  normal = normalize(mat3(viewMatrix) * (worldNormal + tangentBump * .75));
`;

const coveredAlbedo = /* glsl */ `
  if (coverInvSpan > 0.0) {
    float mask = texture2D(coverTexture, (p.xz - coverOrigin) * coverInvSpan).r;
    float dry = coverHasWater ? smoothstep(.04, .85, p.y - ravineWater) : 1.0;
    float amount = .80 * mask * smoothstep(.30, .68, worldNormal.y) * dry;
    float grain = .5 + .5 * sin(dot(p.xz, vec2(2.23, 1.71))) * sin(dot(p.xz, vec2(.83, -2.46)));
    vec3 leaves = mix(vec3(.052,.105,.027), vec3(.13,.20,.067), grain);
    float detail = clamp(dot(diffuseColor.rgb, vec3(.2126,.7152,.0722)) / .19, .53, 1.50);
    diffuseColor.rgb = mix(diffuseColor.rgb, leaves * detail, amount);
  }
`;

const mossAlbedo = /* glsl */ `
  if (mossInvSpan > 0.0) {
    float mossSlope = smoothstep(.35, .72, 1.0 - worldNormal.y);
    float mask = texture2D(mossTexture, (p.xz - mossOrigin) * mossInvSpan).r;
    vec3 moss = diffuseColor.rgb * vec3(.39, .60, .26) + vec3(.018, .035, .008);
    diffuseColor.rgb = mix(diffuseColor.rgb, moss, .85 * mossSlope * mask);
  }
`;

export function makeTerrainMaterial(surfaces, waterLevel, cover, moss, averages = null) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .90 });
  const surfaceMode = surfaces ? 'pbr' : averages ? 'average' : 'fallback';
  material.customProgramCacheKey = () => `ravine-${surfaceMode}-terrain${cover ? '-cover' : ''}${moss ? '-moss' : ''}`;
  material.onBeforeCompile = shader => {
    shader.uniforms.ravineWater = waterLevel;
    let declarations = 'uniform float ravineWater;\nvarying vec3 ravineWorld;\nvarying vec3 ravineNormal;\n';
    if (cover) {
      Object.assign(shader.uniforms, cover);
      declarations += 'uniform sampler2D coverTexture;\nuniform vec2 coverOrigin;\n' +
        'uniform float coverInvSpan;\nuniform bool coverHasWater;\n';
    }
    if (moss) {
      Object.assign(shader.uniforms, moss);
      declarations += 'uniform sampler2D mossTexture;\nuniform vec2 mossOrigin;\nuniform float mossInvSpan;\n';
    }
    if (surfaces) {
      for (const [name, textures] of Object.entries(surfaces)) {
        for (const role of ['Color', 'Normal', 'Orm']) {
          const uniform = `${name}${role}`;
          shader.uniforms[uniform] = { value: textures[role.toLowerCase()] };
          declarations += `uniform sampler2D ${uniform};\n`;
        }
        shader.uniforms[`${name}TileM`] = { value: textures.tileM };
        declarations += `uniform float ${name}TileM;\n`;
      }
    } else if (averages) {
      for (const [name, layer] of Object.entries(averages)) {
        shader.uniforms[name + 'Color'] = { value: layer.color };
        shader.uniforms[name + 'Orm'] = { value: layer.orm };
        declarations += `uniform vec3 ${name}Color;\nuniform vec3 ${name}Orm;\n`;
      }
    }
    shader.vertexShader = 'varying vec3 ravineWorld;\nvarying vec3 ravineNormal;\n' + shader.vertexShader
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        ravineWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        ravineNormal = mat3(modelMatrix) * normal;`);
    shader.fragmentShader = declarations + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      ${albedo}
      ${surfaces ? mappedAlbedo : averages ? averageAlbedo : `
        vec3 earth = mix(vec3(.086, .116, .050), vec3(.184, .165, .110), .5 + .5 * brokenRock);
        vec3 gravel = vec3(.233, .196, .144);
        vec3 stone = mix(vec3(.20, .17, .132), vec3(.39, .34, .275), .5 + .5 * brokenRock);
        diffuseColor.rgb *= macroColor * mix(mix(earth, gravel, dampWeight), stone, cliffWeight);`
      }
      ${surfaces || averages ? blendSurfaceAlbedo : ''}
      ${cover ? coveredAlbedo : ''}
      ${moss ? mossAlbedo : ''}`);
    if (surfaces || averages) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = ravineOrm.g;')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = ravineOrm.b;')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= mix(1.0, ravineOrm.r, .7);');
    }
    if (surfaces) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>\n${mappedNormals}`);
    }
  };
  return material;
}

export function makeWaterMaterial(surfaces) {
  const riverbed = surfaces?.riverbed;
  return new THREE.ShaderMaterial({
    fog: true,
    defines: riverbed ? { RAVINE_BED_MAP: 1 } : {},
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      waterTime: { value: 2.6 }, bedColor: { value: riverbed?.color ?? null }, bedTileM: { value: riverbed?.tileM ?? 2 },
    },
    vertexShader: /* glsl */ `
      attribute float depth;
      varying vec3 ravineWaterWorld;
      varying float ravineDepth;
      #include <fog_pars_vertex>
      void main() {
        ravineDepth = depth;
        ravineWaterWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 ravineWaterWorld;
      varying float ravineDepth;
      uniform float waterTime;
      uniform sampler2D bedColor;
      uniform float bedTileM;
      #include <fog_pars_fragment>
      void main() {
        vec2 p = ravineWaterWorld.xz;
        float fast = p.x * .8 + p.y * 3.3 - waterTime * 2.2 + .5 * sin(p.x * .8 + p.y * .57);
        float crossWave = p.x * 4.3 - p.y * 1.4 + waterTime * 1.05;
        vec2 ripple = .036 * sin(fast) * vec2(.25, 1.0) + .028 * cos(crossWave) * vec2(1.0, -.40);
        vec3 n = normalize(vec3(ripple.x, 1.0, ripple.y));
        vec3 v = normalize(cameraPosition - ravineWaterWorld);
        vec3 reflected = reflect(-v, n);
        float grazing = pow(1.0 - clamp(dot(v, n), 0.0, 1.0), 4.0);
        float gaps = smoothstep(-.3, .7, sin(reflected.x * 17.0) + sin(reflected.z * 12.0));
        vec3 sky = mix(vec3(.040, .084, .072), vec3(.37, .50, .54), smoothstep(-.04, .43, reflected.y + .14 * gaps));
        vec3 bed = vec3(.26, .22, .142);
        #ifdef RAVINE_BED_MAP
          bed = texture2D(bedColor, (vec2(p.x, -p.y) + ripple * ravineDepth) / bedTileM).rgb;
        #endif
        vec3 deep = vec3(.018, .080, .067);
        vec3 water = mix(deep, bed * vec3(.80, .96, .76), exp(-1.5 * ravineDepth));
        water = mix(water, sky, .06 + .76 * grazing);
        float sparkle = pow(max(0.0, dot(reflected, normalize(vec3(-.5, .63, -.37)))), 90.0);
        water += vec3(1.0, .81, .53) * sparkle * .62;
        float shoreFoam = (1.0 - smoothstep(.003, .085, ravineDepth)) * smoothstep(.36, .94, sin(fast * 1.4));
        water = mix(water, vec3(.33, .41, .37), shoreFoam * .48);
        gl_FragColor = vec4(water, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
}
