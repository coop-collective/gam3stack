import { CELL_SIZE, FAR_DISTANCE, VERTICAL_FOV, WORLD_SIZE, heightAt, vegetationAt } from './world.mjs';
import { treeGeometry } from './trees.mjs';

const terrainSegments = 256;
const terrainStep = WORLD_SIZE / terrainSegments;
const horizon = [0.76, 0.82, 0.81];

const commonVertex = `
uniform mat4 u_viewProjection;
uniform sampler2D u_surface;
uniform float u_worldSize;
uniform vec3 u_eye;
uniform float u_time;
out vec3 v_world;
vec2 surface(vec2 p) {
  ivec2 size = textureSize(u_surface, 0);
  vec2 q = clamp(p / u_worldSize + 0.5, 0.0, 1.0) * vec2(size - 1);
  ivec2 base = min(ivec2(q), size - 2);
  vec2 f = q - vec2(base);
  vec2 a = texelFetch(u_surface, base, 0).rg;
  vec2 b = texelFetch(u_surface, base + ivec2(1, 0), 0).rg;
  vec2 c = texelFetch(u_surface, base + ivec2(0, 1), 0).rg;
  vec2 d = texelFetch(u_surface, base + ivec2(1, 1), 0).rg;
  if (f.x + f.y <= 1.0) return a + (b - a) * f.x + (c - a) * f.y;
  return d + (c - d) * (1.0 - f.x) + (b - d) * (1.0 - f.y);
}
float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
void position(vec3 point) {
  v_world = point;
  gl_Position = u_viewProjection * vec4(point, 1.0);
}`;

const commonFragment = `
uniform vec3 u_eye;
uniform vec3 u_horizon;
in vec3 v_world;
out vec4 color;
vec3 fog(vec3 rgb) {
  float distanceToCamera = distance(u_eye, v_world);
  float haze = 1.0 - exp(-pow(distanceToCamera / 4280.0, 1.32));
  return mix(rgb, u_horizon, haze);
}`;

const ground = [
  `layout(location = 0) in vec2 a_position;
  out float v_vegetation;
  void main() {
    vec2 ground = surface(a_position);
    v_vegetation = ground.y;
    position(vec3(a_position.x, ground.x, a_position.y));
  }`,
  `in float v_vegetation;
  void main() {
    vec3 normal = normalize(cross(dFdx(v_world), dFdy(v_world)));
    if (normal.y < 0.0) normal = -normal;
    float sun = max(0.0, dot(normal, normalize(vec3(-0.6, 0.78, 0.42))));
    vec3 meadow = vec3(0.46, 0.55, 0.26);
    vec3 woodland = vec3(0.25, 0.37, 0.20);
    vec3 ground = mix(meadow, woodland, smoothstep(0.19, 0.80, v_vegetation));
    float ridges = sin(v_world.x * 0.044 + cos(v_world.z * 0.03)) * cos(v_world.z * 0.063 + sin(v_world.x * 0.061));
    float grain = cos(v_world.x * 2.3) * sin(v_world.z * 2.9);
    float textureFade = 1.0 - smoothstep(24.0, 128.0, distance(u_eye, v_world));
    vec3 rgb = ground * (0.69 + 0.35 * sun + 0.045 * ridges + 0.035 * grain * textureFade);
    color = vec4(fog(rgb), 1.0);
  }`,
];

const blades = [
  `uniform vec2 u_cell;
  uniform int u_stride;
  uniform int u_cellSize;
  uniform int u_tiered;
  uniform float u_fadeOut;
  out float v_tip;
  out float v_tint;
  void main() {
    int width = u_cellSize / u_stride;
    ivec2 grid = ivec2(gl_InstanceID % width, gl_InstanceID / width) * u_stride;
    vec2 anchor = u_cell + vec2(grid);
    float noise = hash21(anchor + 37.0);
    vec2 root = anchor + vec2(noise, hash21(anchor + 91.0)) * 0.95;
    vec2 ground = surface(root);
    float dist = length(root - u_eye.xz);
    float fade = 1.0 - smoothstep(u_fadeOut - 36.0, u_fadeOut + 64.0, dist);
    if (u_tiered == 1) {
      if (any(notEqual(grid % 2, ivec2(0)))) fade *= 1.0 - smoothstep(85.0, 130.0, dist);
      else if (any(notEqual(grid % 4, ivec2(0)))) fade *= 1.0 - smoothstep(213.0, 270.0, dist);
    }
    float size = (0.26 + 0.62 * noise) * fade;
    float turn = hash21(anchor) * 6.2831853 + float(gl_VertexID / 3) * 1.5707963;
    vec2 lateral = vec2(cos(turn), sin(turn));
    int point = gl_VertexID % 3;
    v_tip = point == 2 ? 1.0 : 0.0;
    v_tint = noise * 0.8 + ground.y * 0.2;
    float side = point == 0 ? -1.0 : (point == 1 ? 1.0 : 0.0);
    vec2 shift = lateral * side * size * 0.15 + v_tip * size * vec2(sin(u_time * 1.6 + (root.x + root.y) * 0.055), 0.3) * 0.22;
    vec2 p = root + shift;
    position(vec3(p.x, ground.x - 0.025 + v_tip * size, p.y));
  }`,
  `in float v_tip;
  in float v_tint;
  void main() {
    vec3 rgb = mix(vec3(0.22, 0.38, 0.15), vec3(0.62, 0.68, 0.29), v_tint * 0.75 + 0.15);
    color = vec4(fog(rgb * (0.76 + 0.29 * v_tip)), 1.0);
  }`,
];

const trees = [
  `layout(location = 0) in vec3 a_position;
  layout(location = 1) in vec2 a_attributes;
  layout(location = 2) in vec4 a_instance;
  uniform int u_card;
  out vec2 v_attributes;
  flat out float v_angle;
  flat out float v_tint;
  void main() {
    const float circle = 6.2831853;
    vec2 delta = u_eye.xz - a_instance.xz;
    float yaw = hash21(a_instance.xz) * circle;
    float facing = atan(delta.x, delta.y);
    float angle = u_card == 1 ? facing : yaw;
    float c = cos(angle), s = sin(angle);
    float height = a_instance.w * 13.0;
    vec3 p = a_position * height;
    vec2 xz = vec2(c * p.x + s * p.z, -s * p.x + c * p.z);
    float canopy = max(0.0, a_position.y - 0.30);
    xz.x += sin(u_time * 1.2 + a_instance.x * 0.13) * canopy * height * 0.018;
    vec3 center = vec3(a_instance.x, surface(a_instance.xz).x, a_instance.z);
    position(center + vec3(xz.x, p.y, xz.y));
    v_attributes = a_attributes;
    v_angle = (facing - yaw) * 8.0 / circle;
    v_tint = 0.83 + hash21(a_instance.xz + 113.0) * 0.31;
  }`,
  `uniform mediump sampler2DArray u_atlas;
  uniform int u_card;
  in vec2 v_attributes;
  flat in float v_angle;
  flat in float v_tint;
  vec4 viewAt(float index) {
    vec4 sampleColor = texture(u_atlas, vec3(v_attributes, mod(index, 8.0)));
    return vec4(sampleColor.rgb * sampleColor.a, sampleColor.a);
  }
  void main() {
    vec3 rgb;
    if (u_card == 1) {
      float center = floor(v_angle + 0.5);
      float blend = v_angle - center;
      float left = 0.5 * pow(0.5 - blend, 2.0);
      float right = 0.5 * pow(0.5 + blend, 2.0);
      vec4 texel = left * viewAt(center - 1.0) + (1.0 - left - right) * viewAt(center) + right * viewAt(center + 1.0);
      if (texel.a < 0.29) discard;
      rgb = texel.rgb / texel.a;
    } else {
      rgb = mix(vec3(104.0, 73.0, 49.0), vec3(58.0, 112.0, 66.0), v_attributes.y) * (v_attributes.x / 255.0);
    }
    color = vec4(fog(rgb * v_tint), 1.0);
  }`,
];

function makeProgram(gl, sources) {
  const compile = (type, common, body) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\nprecision highp int;\n${common}\n${body}`);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  };
  const program = gl.createProgram();
  const vertex = compile(gl.VERTEX_SHADER, commonVertex, sources[0]);
  const fragment = compile(gl.FRAGMENT_SHADER, commonFragment, sources[1]);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  const uniforms = new Map();
  for (let index = 0; index < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); index++) {
    const { name } = gl.getActiveUniform(program, index);
    uniforms.set(name, gl.getUniformLocation(program, name));
  }
  return { program, uniforms };
}

const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normal = (v) => v.map(value => value / Math.hypot(...v));

function viewProjection({ eye, target }, aspect) {
  const forward = normal(target.map((value, i) => value - eye[i]));
  const right = normal(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const near = 0.4;
  const fov = 1 / Math.tan(VERTICAL_FOV * Math.PI / 360);
  const depth = (FAR_DISTANCE + near) / (FAR_DISTANCE - near);
  const offset = -2 * FAR_DISTANCE * near / (FAR_DISTANCE - near);
  const matrix = new Float32Array(16);
  for (let axis = 0; axis < 3; axis++) {
    matrix.set([fov * right[axis] / aspect, fov * up[axis], depth * forward[axis], forward[axis]], axis * 4);
  }
  matrix.set([-fov * dot(right, eye) / aspect, -fov * dot(up, eye), offset - depth * dot(forward, eye), -dot(forward, eye)], 12);
  return matrix;
}

function makeBuffer(gl, target, array) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(target, buffer);
  gl.bufferData(target, array, gl.STATIC_DRAW);
  return buffer;
}

function makeGround(gl) {
  const size = terrainSegments + 1;
  const points = new Float32Array(size * size * 2);
  const surface = new Float32Array(size * size * 2);
  const indices = new Uint32Array(terrainSegments ** 2 * 6);
  let face = 0;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const i = row * size + col;
      const x = col * terrainStep - WORLD_SIZE / 2;
      const z = row * terrainStep - WORLD_SIZE / 2;
      points.set([x, z], i * 2);
      surface.set([heightAt(x, z), vegetationAt(x, z)], i * 2);
      if (row < terrainSegments && col < terrainSegments) {
        indices.set([i, i + 1, i + size, i + size, i + 1, i + size + 1], face);
        face += 6;
      }
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  makeBuffer(gl, gl.ARRAY_BUFFER, points);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  makeBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, indices);
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, size, size, 0, gl.RG, gl.FLOAT, surface);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return { vao, indices: indices.length };
}

function makeTrees(gl) {
  const { mesh, card, fitted, atlas } = treeGeometry();
  const near = gl.createBuffer();
  const far = gl.createBuffer();
  const geometry = new Map();
  for (const [name, vertices, instances] of [['mesh', mesh, near], ['card', card, far], ['fitted', fitted, far]]) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    makeBuffer(gl, gl.ARRAY_BUFFER, vertices);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    geometry.set(name, { vao, count: vertices.length / 5 });
  }
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, atlas.width, atlas.height, atlas.layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.pixels);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return { geometry, near, far };
}

function makeTimer(gl) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const pending = [];
  return {
    supported: Boolean(ext),
    begin(tag) {
      if (!ext || !tag || pending.length >= 48) return null;
      const query = gl.createQuery();
      if (!query) return null;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      pending.push({ query, tag });
      return query;
    },
    end(query) {
      if (query) gl.endQuery(ext.TIME_ELAPSED_EXT);
    },
    collect() {
      if (!ext || !pending.length) return [];
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        for (const { query } of pending.splice(0)) gl.deleteQuery(query);
        return [];
      }
      const samples = [];
      while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
        const { query, tag } = pending.shift();
        const value = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        if (value > 0) samples.push({ tag, ms: value });
        gl.deleteQuery(query);
      }
      return samples;
    },
  };
}

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('This viewer needs WebGL 2.');
  const groundProgram = makeProgram(gl, ground);
  const bladeProgram = makeProgram(gl, blades);
  const treeProgram = makeProgram(gl, trees);
  const groundData = makeGround(gl);
  const treeData = makeTrees(gl);
  const grassVao = gl.createVertexArray();
  const timer = makeTimer(gl);
  const driverInfo = gl.getExtension('WEBGL_debug_renderer_info');
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(...horizon, 1);
  let lastPlan;

  function uploadTrees(plan, key, buffer, count) {
    const instances = new Float32Array(count * 4);
    let index = 0;
    for (const cell of plan.cells) {
      instances.set(cell[key], index);
      index += cell[key].length;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, instances, gl.DYNAMIC_DRAW);
  }

  function use({ program, uniforms }, pose, matrix, time) {
    gl.useProgram(program);
    const at = (name) => uniforms.get(name) ?? null;
    gl.uniformMatrix4fv(at('u_viewProjection'), false, matrix);
    gl.uniform3fv(at('u_eye'), pose.eye);
    gl.uniform3fv(at('u_horizon'), horizon);
    gl.uniform1f(at('u_worldSize'), WORLD_SIZE);
    gl.uniform1f(at('u_time'), time);
    gl.uniform1i(at('u_surface'), 0);
    return at;
  }

  return {
    gpuTiming: timer.supported,
    driver: gl.getParameter(driverInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
    collect: timer.collect,
    error: () => gl.getError(),
    render(plan, pose, options, time, tag = null) {
      if (plan !== lastPlan) {
        uploadTrees(plan, 'nearTrees', treeData.near, plan.counts.treeMeshes);
        uploadTrees(plan, 'farTrees', treeData.far, plan.counts.treeCards);
        lastPlan = plan;
      }
      const matrix = viewProjection(pose, canvas.width / canvas.height);
      const query = timer.begin(tag);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      use(groundProgram, pose, matrix, time);
      gl.bindVertexArray(groundData.vao);
      gl.drawElements(gl.TRIANGLES, groundData.indices, gl.UNSIGNED_INT, 0);
      let drawCalls = 1;

      const at = use(treeProgram, pose, matrix, time);
      gl.uniform1i(at('u_atlas'), 1);
      for (const [name, count] of [['mesh', plan.counts.treeMeshes], [options.trees, plan.counts.treeCards]]) {
        if (!count) continue;
        const geometry = treeData.geometry.get(name);
        gl.uniform1i(at('u_card'), Number(name !== 'mesh'));
        gl.bindVertexArray(geometry.vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, geometry.count, count);
        drawCalls++;
      }

      const grass = use(bladeProgram, pose, matrix, time);
      gl.uniform1i(grass('u_cellSize'), CELL_SIZE);
      gl.uniform1i(grass('u_tiered'), Number(options.grass === 'tiered'));
      gl.uniform1f(grass('u_fadeOut'), options.grass === 'dense' ? 480 : 350);
      gl.bindVertexArray(grassVao);
      for (const cell of plan.cells) {
        if (!cell.grassStride) continue;
        gl.uniform2f(grass('u_cell'), cell.x, cell.z);
        gl.uniform1i(grass('u_stride'), cell.grassStride);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, (CELL_SIZE / cell.grassStride) ** 2);
        drawCalls++;
      }
      timer.end(query);
      return { drawCalls, cardTriangles: treeData.geometry.get(options.trees).count / 3 * plan.counts.treeCards };
    },
  };
}
