import * as THREE from 'three';

const gridSize = 8;
const srgbToLinear = Uint8Array.from({ length: 256 }, (_, byte) => {
  const value = byte / 255;
  return Math.round(255 * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
});

async function atlasRequest(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Horizon atlas load failed (${response.status}): ${url.pathname}`);
  return response;
}

async function atlasTexture(url, framePixels, rows, width, height) {
  const bitmap = await createImageBitmap(await (await atlasRequest(url)).blob(), {
    colorSpaceConversion: 'none', premultiplyAlpha: 'none',
  });
  let pixels;
  try {
    if (bitmap.width !== width || bitmap.height !== height) throw new Error('Horizon atlas image size differs from its metadata');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Horizon atlas needs a 2D canvas for texture upload');
    context.drawImage(bitmap, 0, 0);
    pixels = context.getImageData(0, 0, width, height).data;
  } finally {
    bitmap.close();
  }

  // Each slice gets its own mip chain. Filtering premultiplied linear color keeps cutout edges clean.
  const data = new Uint8Array(pixels.length);
  let target = 0;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < gridSize; column++) {
      for (let y = 0; y < framePixels; y++) {
        let source = ((row * framePixels + y) * width + column * framePixels) * 4;
        for (let x = 0; x < framePixels; x++, source += 4) {
          const alpha = pixels[source + 3];
          for (let channel = 0; channel < 3; channel++) {
            data[target++] = Math.round(srgbToLinear[pixels[source + channel]] * alpha / 255);
          }
          data[target++] = alpha;
        }
      }
    }
  }
  const texture = new THREE.DataArrayTexture(data, framePixels, framePixels, rows * gridSize);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const vertexShader = /* glsl */`
uniform vec3 crownCenter;
uniform vec2 frameSize;
out vec2 uvA, uvB, uvC;
flat out vec3 layers, weights;
#include <fog_pars_vertex>

vec3 horizontalRight(vec3 eye) {
  vec3 right = vec3(eye.z, 0.0, -eye.x);
  float lengthSquared = dot(right, right);
  return lengthSquared > 1e-10 ? right * inversesqrt(lengthSquared) : vec3(1, 0, 0);
}

vec2 frameUV(vec3 offset, vec2 frame, float hemisphereSign) {
  vec2 oct = frame * (2.0 / 7.0) - 1.0;
  float x = (oct.x - oct.y) * 0.5;
  float z = (oct.x + oct.y) * 0.5;
  vec3 eye = normalize(vec3(x, hemisphereSign * max(0.0, 1.0 - abs(x) - abs(z)), z));
  vec3 right = horizontalRight(eye);
  return vec2(dot(offset, right), -dot(offset, cross(eye, right))) / frameSize + 0.5;
}

void main() {
  mat4 crown = modelMatrix * instanceMatrix;
  vec3 pivot = (crown * vec4(crownCenter, 1)).xyz;
  vec3 localEye = inverse(mat3(crown)) * (cameraPosition - pivot);
#if HEMISPHERES == 1
  localEye.y = max(localEye.y, 0.0);
#endif
  vec3 eye = dot(localEye, localEye) > 1e-10 ? normalize(localEye) : vec3(0, 0, 1);
  float hemisphereSign = eye.y < 0.0 ? -1.0 : 1.0;
  float rowOffset = eye.y < 0.0 ? 64.0 : 0.0;
  vec3 right = horizontalRight(eye);
  vec3 offset = right * (position.x * frameSize.x) + cross(eye, right) * (position.y * frameSize.y);
  float l1 = dot(abs(eye), vec3(1));
  vec2 grid = clamp(0.5 + 0.5 * vec2(eye.x + eye.z, eye.z - eye.x) / l1, 0.0, 1.0) * 7.0;
#if CROWN_SAMPLES == 1
  vec2 a = floor(grid + 0.5);
  uvA = frameUV(offset, a, hemisphereSign);
  layers.x = rowOffset + dot(a, vec2(1, 8));
#else
  vec2 base = min(floor(grid), vec2(6));
  vec2 part = grid - base;
  bool upper = part.x + part.y > 1.0;
  vec2 a = upper ? base + 1.0 : base;
  vec2 b = base + vec2(1, 0), c = base + vec2(0, 1);
  weights = upper ? vec3(part.x + part.y - 1.0, 1.0 - part.y, 1.0 - part.x)
                  : vec3(1.0 - part.x - part.y, part.x, part.y);
  uvA = frameUV(offset, a, hemisphereSign);
  uvB = frameUV(offset, b, hemisphereSign);
  uvC = frameUV(offset, c, hemisphereSign);
  layers = rowOffset + vec3(dot(a, vec2(1, 8)), dot(b, vec2(1, 8)), dot(c, vec2(1, 8)));
#endif
  vec4 mvPosition = viewMatrix * vec4(pivot + mat3(crown) * offset, 1);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const fragmentShader = /* glsl */`
precision highp sampler2DArray;
uniform sampler2DArray frames;
uniform float cutoff;
in vec2 uvA, uvB, uvC;
flat in vec3 layers, weights;
out vec4 resultColor;
#define gl_FragColor resultColor
#include <common>
#include <fog_pars_fragment>

vec4 sampleFrame(vec2 uv, float layer) {
  vec4 value = texture(frames, vec3(uv, layer));
  return (all(greaterThanEqual(uv, vec2(0))) && all(lessThanEqual(uv, vec2(1)))) ? value : vec4(0);
}

void main() {
  vec4 color = sampleFrame(uvA, layers.x);
#if CROWN_SAMPLES == 3
  color = color * weights.x + sampleFrame(uvB, layers.y) * weights.y + sampleFrame(uvC, layers.z) * weights.z;
#endif
  if (color.a < cutoff) discard;
  gl_FragColor = vec4(color.rgb / max(color.a, 1e-5), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

export async function loadHorizonAtlas(source, { renderer, samples = 3 } = {}) {
  if (samples !== 1 && samples !== 3) throw new Error('Horizon atlas supports one or three samples');
  const url = new URL(source, location.href);
  const data = await (await atlasRequest(url)).json();
  const { format, image, frames, framePixels, columns, rows, size, frameWidthM, frameHeightM, treeHeightM, alphaCutoff = 0.35 } = data ?? {};
  const center = data?.center ?? data?.centerM;
  const hemispheres = data?.hemispheres ?? 1;
  const validFormat = (format === 'gam3-octahedral-atlas-v1' && hemispheres === 1) ||
    (format === 'gam3-octahedral-atlas-v2' && hemispheres === 2);
  if (!validFormat || frames !== gridSize || columns !== gridSize || rows !== gridSize * hemispheres ||
      typeof image !== 'string' || !/^[^/\\]+\.png$/i.test(image) ||
      !Number.isInteger(framePixels) || framePixels < 1 || framePixels > 256 ||
      !Array.isArray(size) || size[0] !== columns * framePixels || size[1] !== rows * framePixels ||
      !Number.isFinite(frameWidthM) || frameWidthM <= 0 || frameWidthM > 32 || frameHeightM !== frameWidthM || treeHeightM !== 10 ||
      !Array.isArray(center) || center.length !== 3 || !center.every(Number.isFinite) ||
      !Number.isFinite(alphaCutoff) || alphaCutoff <= 0 || alphaCutoff >= 1) {
    throw new Error('Invalid horizon atlas metadata for 10 m ravine crowns');
  }
  const gl = renderer?.getContext();
  if (gl && gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) < rows * gridSize) throw new Error('Too few WebGL2 atlas layers');
  const texture = renderer ? await atlasTexture(new URL(image, url), framePixels, rows, ...size) : null;
  const crownCenter = new THREE.Vector3().fromArray(center);
  const radius = Math.hypot(frameWidthM, frameHeightM) * 0.5;
  const geometry = new THREE.PlaneGeometry();
  geometry.boundingSphere = new THREE.Sphere(crownCenter, radius);
  geometry.boundingBox = geometry.boundingSphere.getBoundingBox(new THREE.Box3());
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, fog: true, defines: { HEMISPHERES: hemispheres, CROWN_SAMPLES: samples },
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), frames: { value: texture }, cutoff: { value: alphaCutoff },
      crownCenter: { value: crownCenter }, frameSize: { value: new THREE.Vector2(frameWidthM, frameHeightM) },
    },
    vertexShader, fragmentShader,
  });
  return {
    parts: [{ geometry, material }],
    settings: { format, samples, hemispheres, lighting: 'unlit-albedo', shadows: false },
    dispose() { geometry.dispose(); material.dispose(); texture?.dispose(); },
  };
}
