#version 300 es
// Credits: https://github.com/gokayfem/glsl-studies/blob/main/credit.md#shader-terrain-lib-04-clay-badlands
// Hash functions adapted from David Hoskins, Hash without Sine (MIT).
// ACES fitted transform by Stephen Hill, published in Baking Lab (MIT).
// See THIRD_PARTY_NOTICES.md in the repository for source links and notices.
precision highp float;
precision highp int;

// Painted bentonite clay badlands: dendritic wash, graded tributaries, rills & mineral seams.
// World coordinates in metres; +Y up. See terrain/README.md.
uniform vec2 uResolution;
uniform int uView, uLight, uDebug;
uniform float uSlide;    // lateral camera translation in metres
uniform bool uReference; // finer primary traversal for intersection checks
uniform vec3 uEye, uTarget;
out vec4 fragColor;

float sat(float x) { return clamp(x, 0., 1.); }
float sq(float a) { return a * a; }
float band(float a, float b, float x) { return smoothstep(a, b, x); }

float hash(vec2 p) {
  vec3 a = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}
float n(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
const mat2 R = mat2(.8, .6, -.6, .8);
float fb(vec2 p) {
  return .54 * n(p) + .27 * n(R * p * 2.03 + 17.) + .13 * n(p * 4.19 - 8.) +
         .06 * n(R * p * 8.37);
}
float ridge(vec2 p) { return 1. - abs(2. * fb(p) - 1.); }

vec3 cells(vec2 p) {
  vec2 b = floor(p);
  float a = 8., c = 9., k = 0.;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 id = b + vec2(i, j);
      float h = hash(id);
      vec2 v = id + .12 + .76 * vec2(h, hash(id + 37.)) - p;
      float d = dot(v, v);
      if (d < a) {
        c = a;
        a = d;
        k = h;
      } else
        c = min(c, d);
    }
  return vec3(sqrt(a), sqrt(c) - sqrt(a), k);
}

const float UNIT = 18., FAR = 850., SLOPE = 3.8, HAZE = 1250.;
const vec3 EYE = vec3(-22, 7.2, -23);
const vec3 LOOK = vec3(7, 3.2, 49);
const vec3 CLOSE = vec3(-6, 1.7, 5);
const vec3 CLOOK = vec3(9, 1, 30);
const vec3 REVERSE = vec3(40, 8, 110);
const vec3 RLOOK = vec3(-13, 0, 4);
const vec3 SUN = vec3(-.88, .31, -.36);

float network(vec2 p) {
  p.x += 3.4 * (fb(p * .078) - .5);
  p.y += 2.6 * (fb(p * .086 + 9.) - .5);
  float trunk = 4.2 * sin(p.y * .078) + 2.1 * sin(.165 * p.y);
  float x = p.x - trunk;
  float side = sign(x), a = abs(x);
  float v = p.y - .62 * a - 2.1 * sin(a * .32 + side) + side * 4.2;
  float d = a;
  float k = floor(v / 18. + .5);
  for (int j = -1; j <= 1; j++) {
    float id = k + float(j);
    float off = (hash(vec2(id, side)) - .5) * 7.8;
    float g = v - id * 18. - off;
    float branch = (sqrt(g * g + .16) - .4) * .75 + .18 * a;
    float fingers = abs(fract((a - .85 * abs(g) + .9 * sin(g * .45)) / 6.3 + .5) - .5) * 3.1 +
                    .44 * abs(g) + .18 * a;
    d = min(d, min(branch, fingers));
  }
  return d;
}

float height(vec2 p) {
  float d = network(p);
  float divide = 10.5 + 14. * fb(p * .034);
  return band(8., 38., d) * (8.5 + 18. * fb(p * .033)) + .074 * p.y +
         divide * (1. - exp(-d / divide)) + .22 * fb(p * .82) +
         band(.4, 5., d) * 1.25 * ridge(p * .19);
}

vec3 material(vec3 p, vec3 N, float px) {
  // Geological mineral-banded bentonite clay (Painted Desert / Badlands NP palette)
  float z = p.y - .062 * p.z + .045 * p.x + .45 * fb(p.xz * .045);
  float s = fb(vec2(z * .52, p.x * .028));
  vec3 paleBuff = vec3(.68, .57, .43);
  vec3 warmOchre = vec3(.58, .35, .19);
  vec3 rustClay = vec3(.42, .165, .095);
  vec3 ashGrey = vec3(.46, .43, .45);

  vec3 clay = mix(warmOchre, paleBuff, band(.25, .75, s));
  // Thin iron-oxide terracotta & volcanic ash mineral seams crossing divides
  float redBand = exp(-sq((fract(z / 9.2) - .26) / .085)) +
                  .7 * exp(-sq((fract(z / 9.2) - .74) / .06));
  float ashBand = exp(-sq((fract(z / 9.2) - .50) / .075));
  clay = mix(clay, rustClay, sat(.72 * redBand));
  clay = mix(clay, ashGrey, sat(.65 * ashBand));

  // Fine desiccation silt & damp darkened wash floor
  float d = network(p.xz);
  float washFloor = exp(-d * 1.15);
  vec3 silt = mix(vec3(.45, .38, .31), vec3(.22, .17, .13), exp(-d * 2.5));
  clay = mix(clay, silt, washFloor * .72);
  return clay * (.84 + .28 * fb(p.xz * 1.4));
}

float clasts(vec2 q, float diameter, float px) {
  vec3 c = cells(q / diameter);
  float support = 1. - band(.16, .43, c.x);
  return (support * (.4 + c.z) * (.48 + .52 * n(q / diameter * 4.)) - .17) *
         (1. - band(.12, .9, px / diameter));
}

vec3 sky(vec3 v, vec3 sun) {
  float y = max(.001, v.y);
  float s = max(dot(v, sun), 0.);
  vec3 zenith = vec3(.075, .21, .48);
  vec3 horizon = mix(vec3(.74, .70, .66), vec3(.94, .74, .54), pow(s, 2.5));
  vec3 c = mix(horizon, zenith, pow(sat(y), .48));
  c += vec3(.48, .29, .12) * pow(s, 7.) * (1. - .55 * sat(y));
  vec2 q = v.xz / (y + .055);
  q = R * q * vec2(.72, 1.42) + vec2(16., 9.);
  float cloud = .68 * fb(q * .76) + .22 * fb(q * 2.8) + .10 * n(q * 9.5);
  float vapor = band(.48, .70, cloud) * band(.01, .16, y);
  vec3 cCol = mix(vec3(.64, .62, .66), vec3(1.18, 1.02, .84), band(.48, .70, cloud) * (.5 + .5 * pow(s, 2.)));
  c = mix(c, cCol, vapor * .80);
  c += vec3(.60, .40, .18) * pow(s, 28.) + vec3(3.0, 2.4, 1.6) * band(.99965, .99995, s);
  return c;
}

vec3 aces(vec3 x) {
  const mat3 m1 = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777);
  const mat3 m2 = mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602);
  vec3 v = m1 * x;
  vec3 a = v * (v + .0245786) - .000090537;
  vec3 b = v * (.983729 * v + .4329510) + .238081;
  return clamp(m2 * (a / b), 0., 1.);
}

void main() {
  vec3 eye = EYE, look = LOOK;
  if (uView == 1) {
    eye = CLOSE;
    look = CLOOK;
  }
  if (uView == 2) {
    eye = REVERSE;
    look = RLOOK;
  }
  if (length(uEye - uTarget) > .001) {
    eye = uEye;
    look = uTarget;
  } else {
    eye.y += height(eye.xz);
    look.y += height(look.xz);
  }
  vec3 f = normalize(look - eye),
       right = normalize(cross(abs(f.y) > .999 ? vec3(0, 0, 1) : vec3(0, 1, 0), f)),
       up = cross(f, right);
  eye += uSlide * right;
  vec2 uv = (2. * gl_FragCoord.xy - uResolution) / uResolution.y;
  vec3 v = normalize(f + .50 * (uv.x * right + uv.y * up));
  vec3 sun = normalize(uLight == 1 ? vec3(.32, .94, -.34)
                                   : uLight == 2 ? vec3(.84, .16, .38) : SUN);
  float t = 0., lo = 0., gap = 0.;
  bool hit = false;
  int steps = 0;
  float grade = .074, ceiling = 62.;
  float rise = v.y - grade * v.z;
  float above = eye.y - grade * eye.z - ceiling;
  if (above > 0.)
    t = rise < 0. ? above / -rise : FAR + 1.;
  for (int i = 0; i < 2400; i++) {
    steps = i;
    if (t > FAR)
      break;
    vec3 p = eye + t * v;
    if (p.y - grade * p.z > ceiling + .01 && rise >= 0.) {
      t = FAR + 1.;
      break;
    }
    gap = p.y - height(p.xz);
    if (gap <= 0.) {
      hit = true;
      break;
    }
    lo = t;
    t += max((uReference ? .45 : 1.) *
                 max(UNIT * .0015, t * (i < (uReference ? 920 : 460) ? .0015 : .0075)),
             min(gap / (.18 + max(0., -v.y) + (uReference ? SLOPE * 1.85 : SLOPE) * length(v.xz)),
                 FAR * .012));
    if (!uReference && i == 1799)
      break;
  }

  vec3 color = sky(v, sun);
  if (hit) {
    for (int i = 0; i < 7; i++) {
      float m = (t + lo) * .5;
      vec3 p = eye + m * v;
      if (p.y > height(p.xz))
        lo = m;
      else
        t = m;
    }
    vec3 p = eye + t * v;
    vec2 q = p.xz;
    float ground = height(q);
    float footprint = max(.0001, t / uResolution.y);
    float e = max(UNIT * .0012, footprint * .72);
    vec2 dx = vec2(e, 0.);
    float hx = height(q + dx) - height(q - dx), hz = height(q + dx.yx) - height(q - dx.yx);
    vec3 normal = normalize(vec3(-hx, 2. * e, -hz));
    vec3 albedo = material(vec3(q.x, ground, q.y), normal, footprint);
    float grain = fb(q / (UNIT * .027));
    float bumpScale = UNIT * .022;
    vec2 b = q / bumpScale + vec2(p.y / bumpScale * .65, 0.);
    float fade = 1. - band(.12, .8, footprint / bumpScale);
    normal = normalize(
        normal +
        fade * .28 * vec3(n(b + .1) - n(b - .1), 0., n(b + vec2(.1, -.1)) - n(b - vec2(.1, -.1))));
    albedo *= .87 + .20 * grain + .12 * (n(b * 6.) - .5) * (1. - band(.03, .18, footprint / bumpScale));
    albedo *= 1. + .16 * clasts(q, .09, footprint);

    float vis = 1.;
    float reach = UNIT * .015;
    for (int i = 0; i < 64; i++) {
      vec3 a = p + sun * reach;
      float g = a.y - height(a.xz);
      vis = min(vis, sat(.5 + g / (UNIT * .003 + reach * .055)));
      if (vis < .001)
        break;
      reach += clamp(g * .57, reach * .095 + UNIT * .004, reach * .25 + UNIT * .032);
    }
    float nd = max(dot(normal, sun), 0.);
    vec3 sunCol = uLight == 1 ? vec3(1.55, 1.48, 1.38) : vec3(2.35, 1.65, 1.02);
    vec3 skyAmb = vec3(.20, .30, .48);
    vec3 bounce = vec3(.32, .18, .10) * (.55 - .45 * normal.y);
    vec3 illum = skyAmb * (.42 + .58 * normal.y) + bounce + sunCol * nd * vis;
    color = albedo * illum;

    float haze = 1. - exp(-t / HAZE);
    vec3 fogCol = mix(vec3(.68, .60, .54), sky(vec3(v.x, .035, v.z), sun) * .88, .50);
    color = mix(color, fogCol, haze);

    if (uDebug == 1)
      color = normal * .5 + .5;
    if (uDebug == 2)
      color = vec3(float(steps) / (uReference ? 2200. : 900.), 0., t / FAR);
  } else if (uDebug == 2)
    color = t < FAR ? vec3(1, 0, 1) : vec3(0);

  if (uDebug == 0)
    color = aces(color * 1.12);
  fragColor = vec4(pow(max(color, 0.), vec3(1. / 2.2)), 1.);
}
