#version 300 es
// Credits: https://github.com/gokayfem/glsl-studies/blob/main/credit.md#shader-terrain-lib-02-dune-sea
// Hash functions adapted from David Hoskins, Hash without Sine (MIT).
// ACES fitted transform by Stephen Hill, published in Baking Lab (MIT).
// See THIRD_PARTY_NOTICES.md in the repository for source links and notices.
precision highp float;
precision highp int;

// Wind transport: sweeping asymmetric barchan/transverse dunes with crisp slip-face crests.
// World coordinates in metres; +Y up. See terrain/README.md.
uniform vec2 uResolution;
uniform int uView, uLight, uDebug;
uniform float uSlide;    // lateral camera translation in metres
uniform bool uReference; // finer primary traversal for intersection checks
uniform vec3 uEye, uTarget;
out vec4 fragColor;

float sat(float x) { return clamp(x, 0., 1.); }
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

const float UNIT = 22., FAR = 2400., SLOPE = 2.4, HAZE = 3400.;
const vec3 EYE = vec3(65, 25, 145);
const vec3 LOOK = vec3(-9, 1, 29);
const vec3 CLOSE = vec3(64, 2.2, 139);
const vec3 CLOOK = vec3(28, 0.5, 103);
const vec3 REVERSE = vec3(75, 7, 150);
const vec3 RLOOK = vec3(20, 0, 10);
// Dramatic low golden raking sun sculpting knife-edge crests and deep cobalt lee shadows.
const vec3 SUN = vec3(-.88, .28, .38);

float phase(vec2 p) {
  return (p.y + .34 * p.x) / 62. + .48 * sin(p.x * .031 + p.y * .009) +
         .20 * sin(p.x * .061 - p.y * .012) + 1.42 * fb(p * .0078);
}

// Sharp wind-sculpted asymmetric crest: gentle convex stoss, crisp knife ridge, 33-deg lee face.
float dune(float t) {
  float s = fract(t);
  float stoss = pow(s / .76, 1.38);
  float lee = (1. - s) / .24;
  lee = lee * lee * (1.85 - .85 * lee);
  // Crisp ridge apex with minimal rounding so crests catch razor-sharp light/shadow divide
  float k = band(.735, .775, s);
  return mix(stoss, lee, k);
}

float height(vec2 p) {
  float t = phase(p);
  float horns = band(.28, .68, n(p * .011 + 7.));
  float primary = (5.2 + 8.4 * fb(p * .0095)) * dune(t);
  float secondary = horns * 3.1 * dune(.56 * t + .52 * sin(p.x * .023));
  float megadune = 14.5 * dune(phase(p * .26) + .42) + 2.4 * fb(p * .016);
  return primary + secondary + megadune;
}

vec3 material(vec3 p, vec3 N, float px) {
  vec2 q = p.xz;
  float ph = fract(phase(q));
  float lee = band(.745, .775, ph);
  // Delicate aeolian wind ripples on stoss slopes, smooth avalanche sand on lee slip faces
  float rPhase = 24. * (q.y + .34 * q.x) + 2.8 * sin(q.x * 1.9 + q.y * .4) + 3.2 * n(q * 2.2);
  float ripple = sin(rPhase) * (1. - lee) * (1. - band(.025, .14, px));
  // Mineral sorting: warm iron-rich apricot-ochre in troughs, sunlit golden-buff on high crests
  float crest = band(.55, .76, ph) * (1. - lee);
  vec3 deepOchre = vec3(.48, .22, .085);
  vec3 warmGold = vec3(.84, .54, .26);
  vec3 paleCrest = vec3(.93, .69, .38);
  vec3 sand = mix(deepOchre, warmGold, .42 + .42 * fb(q * .12) + .16 * (1. - lee));
  sand = mix(sand, paleCrest, crest * .45);
  sand *= 1. + .065 * ripple;
  return sand;
}

vec3 sky(vec3 v, vec3 sun) {
  float y = max(.001, v.y);
  float s = max(dot(v, sun), 0.);
  // Arid desert sky: deep cerulean zenith warming to dusty apricot-gold horizon
  vec3 zenith = vec3(.075, .22, .52);
  vec3 horizon = mix(vec3(.78, .72, .64), vec3(.96, .74, .48), pow(s, 2.5));
  vec3 c = mix(horizon, zenith, pow(sat(y), .46));
  c += vec3(.52, .30, .12) * pow(s, 6.) * (1. - .55 * sat(y));
  // Wispy high desert cirrus streaks
  vec2 q = v.xz / (y + .06);
  q = R * q * vec2(.45, 1.85) + vec2(8., 9.);
  float cloud = .65 * fb(q * .72) + .25 * fb(q * 2.4) + .10 * n(q * 8.);
  float vapor = band(.52, .74, cloud) * band(.02, .18, y);
  vec3 cCol = mix(vec3(.78, .70, .64), vec3(1.18, .96, .74), band(.52, .74, cloud) * (.5 + .5 * pow(s, 2.)));
  c = mix(c, cCol, vapor * .58);
  c += vec3(.65, .42, .18) * pow(s, 28.) + vec3(3.2, 2.4, 1.5) * band(.9996, .99995, s);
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
                                   : uLight == 2 ? vec3(.84, .16, .42) : SUN);
  float t = 0., lo = 0., gap = 0.;
  bool hit = false;
  int steps = 0;
  float grade = 0., ceiling = 36.;
  float rise = v.y - grade * v.z;
  float above = eye.y - grade * eye.z - ceiling;
  if (above > 0.)
    t = rise < 0. ? above / -rise : FAR + 1.;
  for (int i = 0; i < 2200; i++) {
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
                 max(UNIT * .0015, t * (i < (uReference ? 920 : 460) ? .0015 : .005)),
             min(gap / (.18 + max(0., -v.y) + (uReference ? SLOPE * 1.85 : SLOPE) * length(v.xz)),
                 FAR * .012));
    if (!uReference && i == 899)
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

    // Wind-blown sand ripple normal perturbation on stoss slopes (fades smoothly with pixel footprint)
    float ph = fract(phase(q));
    float lee = band(.745, .775, ph);
    float ripFade = (1. - lee) * (1. - band(.022, .14, footprint));
    if (ripFade > .005) {
      float rPhase = 24. * (q.y + .34 * q.x) + 2.8 * sin(q.x * 1.9 + q.y * .4) + 3.2 * n(q * 2.2);
      float ripSlope = cos(rPhase) * .18 * ripFade;
      normal = normalize(normal + vec3(.34 * ripSlope, 0., ripSlope));
    }

    float vis = 1.;
    float reach = UNIT * .015;
    for (int i = 0; i < 64; i++) {
      vec3 a = p + sun * reach;
      float g = a.y - height(a.xz);
      vis = min(vis, sat(.5 + g / (UNIT * .003 + reach * .045)));
      if (vis < .001)
        break;
      reach += clamp(g * .55, reach * .09 + UNIT * .004, reach * .24 + UNIT * .030);
    }

    float nd = max(dot(normal, sun), 0.);
    vec3 sunCol = uLight == 1 ? vec3(1.55, 1.48, 1.38) : vec3(2.45, 1.62, .94);
    // Cool cobalt desert sky ambient vs warm sunlit sand bounce into lee shadows!
    vec3 skyAmb = vec3(.16, .28, .52);
    vec3 sandBounce = vec3(.36, .18, .07) * (1. - nd * vis) * (.45 + .55 * sat(-dot(normal.xz, sun.xz)));
    vec3 illum = skyAmb * (.42 + .58 * normal.y) + sandBounce + sunCol * nd * vis;
    color = albedo * illum;

    // Fine quartz-sand specular sheen + golden rim glow on wind-scoured crests
    vec3 halfV = normalize(sun - v);
    float spec = pow(max(dot(normal, halfV), 0.), 26.) * vis * .22;
    float crestRim = pow(1. - sat(dot(-v, normal)), 3.) * pow(sat(dot(v, sun)), 2.) * vis * .25;
    color += sunCol * (spec + crestRim * vec3(1., .78, .48));

    // Warm desert dust haze thickening toward the distant horizon
    float haze = 1. - exp(-t / HAZE);
    vec3 dustCol = mix(vec3(.78, .63, .47), sky(vec3(v.x, .035, v.z), sun) * .92, .45);
    color = mix(color, dustCol, haze);

    if (uDebug == 1)
      color = normal * .5 + .5;
    if (uDebug == 2)
      color = vec3(float(steps) / (uReference ? 2200. : 900.), 0., t / FAR);
  } else if (uDebug == 2)
    color = t < FAR ? vec3(1, 0, 1) : vec3(0);

  if (uDebug == 0)
    color = aces(color * 1.08);
  fragColor = vec4(pow(max(color, 0.), vec3(1. / 2.2)), 1.);
}
