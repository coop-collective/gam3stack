#version 300 es
// Credits: https://github.com/gokayfem/glsl-studies/blob/main/credit.md#shader-terrain-lib-22-prairie-potholes
// Hash functions adapted from David Hoskins, Hash without Sine (MIT).
// ACES fitted transform by Stephen Hill, published in Baking Lab (MIT).
// See THIRD_PARTY_NOTICES.md in the repository for source links and notices.
precision highp float;
precision highp int;

// Spring prairie potholes: irregular glacial kettle sloughs, dense emergent sedge/cattail margins,
// sky-reflecting meltwater ponds, and undulating Northern Plains till knolls.
// World coordinates in metres; +Y up. See terrain/README.md.
uniform vec2 uResolution;
uniform int uView, uLight, uDebug;
uniform float uSlide;    // lateral camera translation in metres
uniform bool uReference; // finer primary traversal for intersection checks
uniform vec3 uEye, uTarget;
out vec4 fragColor;

float sat(float x) { return clamp(x, 0., 1.); }
float sq(float x) { return x * x; }
float band(float a, float b, float x) { return smoothstep(a, b, x); }

float hash(vec2 p) {
  vec3 a = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}
vec2 hash2(vec2 p) {
  vec3 a = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
  a += dot(a, a.yzx + 33.33);
  return fract((a.xx + a.yz) * a.zy);
}
float n(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
const mat2 R = mat2(.8, .6, -.6, .8);
float fb(vec2 p) {
  return .52 * n(p) + .26 * n(R * p * 2.03 + 17.1) + .14 * n(p * 4.19 - 8.3) +
         .08 * n(R * p * 8.37 + 3.1);
}
float fb3(vec2 p) {
  return .58 * n(p) + .28 * n(R * p * 2.05 + 11.2) + .14 * n(p * 4.13 - 4.7);
}
float ridge(vec2 p) { return 1. - abs(2. * fb(p) - 1.); }

const float UNIT = 6.0, FAR = 1100.0, SLOPE = 2.1, HAZE = 1420.0;
const vec3 EYE = vec3(-18.0, 11.5, -30.0);
const vec3 LOOK = vec3(14.0, 0.2, 26.0);
const vec3 CLOSE = vec3(-6.0, 4.6, -14.0);
const vec3 CLOOK = vec3(18.0, -0.4, 22.0);
const vec3 REVERSE = vec3(51.0, 14.5, 72.0);
const vec3 RLOOK = vec3(-7.0, 0.0, 0.0);
// Luminous spring morning sun across the Dakotas potholes.
const vec3 SUN = vec3(-0.66, 0.44, -0.61);

float flecks(vec2 p, float pitch, float px) {
  vec2 u = p / pitch;
  vec2 id = floor(u);
  float k = hash(id);
  vec2 d = fract(u) - (.22 + .56 * vec2(k, hash(id + 15.)));
  float spot = (1. - band(.08, .19, length(d))) * band(.52, .72, k);
  return mix(spot, .020, band(.14, 1., px / pitch));
}

// Organic lobate kettle basins warped by multi-scale glacial till topography.
float basin(vec2 p) {
  p += 16. * vec2(fb3(p * .036) - .5, fb3(p * .032 + 5.3) - .5);
  vec2 c = floor(p / 48.);
  float d = 5.;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 id = c + vec2(i, j);
      vec2 mid = (id + .22 + .56 * hash2(id + 11.)) * 48.;
      float ang = hash(id + 7.) * 3.14159;
      mat2 rot = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));
      vec2 v = rot * (p - mid) / vec2(12. + 11. * hash(id), 8. + 7. * hash(id + 3.));
      vec2 lobe = (v - vec2(.58, -.38) * (hash(id + 2.) - .15)) * vec2(.85, 1.35);
      d = min(d, min(length(v), length(lobe) + .10));
    }
  }
  return d;
}

float bed(vec2 p) {
  float d = basin(p);
  float swale = fb3(R * p * .022);
  return -1.75 + 4.55 * band(.46, 1.85, d) + 3.4 * swale + 1.25 * fb(p * .10) + .35 * ridge(p * .36);
}
float height(vec2 p) { return max(2.4, bed(p)); }

vec3 material(vec3 p, vec3 N, float px) {
  vec2 q = p.xz;
  float h = bed(q) - 2.4;
  // Moisture-zoned vegetation bands: wet black peat mud -> lush emerald sedge -> golden-green prairie
  float wetMud = 1. - band(-.05, .28, h);
  float sedge = band(.02, .35, h) * (1. - band(.8, 2.2, h));
  float dryCrest = band(1.4, 3.6, h);

  vec3 mudCol = vec3(.055, .048, .036);
  vec3 sedgeCol = mix(vec3(.075, .185, .032), vec3(.165, .285, .048), fb(q * .65));
  vec3 prairie = mix(vec3(.125, .195, .042), vec3(.34, .36, .085), fb(q * .26));
  vec3 strawKnoll = mix(vec3(.28, .26, .085), vec3(.44, .37, .125), fb(q * .45));

  vec3 a = mix(prairie, strawKnoll, dryCrest * .68);
  a = mix(a, sedgeCol, sedge * .90);
  a = mix(a, mudCol, wetMud * .82);
  // Dry golden reed seedheads & spring marsh marigolds along sedge rim
  float reedHeads = sedge * flecks(q, .16, px) * band(.30, .65, n(q * .62));
  return mix(a, vec3(.78, .66, .34), reedHeads * .85);
}

vec3 sky(vec3 v, vec3 sun) {
  float y = max(.001, v.y);
  float s = max(dot(v, sun), 0.);
  // Wide-open Great Plains spring sky
  vec3 zenith = vec3(.055, .205, .48);
  vec3 horizon = vec3(.66, .78, .86);
  vec3 c = mix(horizon, zenith, pow(sat(y), .48));
  c += vec3(.44, .30, .14) * pow(s, 6.) * (1. - .52 * sat(y));

  // Big sculpted prairie cumulus clouds (look dramatic reflected in the potholes!)
  vec2 q = v.xz / (y + .055);
  q = R * q * vec2(.70, 1.38) + vec2(44., 2.);
  float cloud = .64 * fb(q * .52) + .24 * fb(q * 2.1 + 3.) + .12 * n(q * 8.5);
  float cLit = .64 * fb((q + sun.xz * .13) * .52) + .24 * fb((q + sun.xz * .13) * 2.1 + 3.);
  float vapor = band(.48, .68, cloud) * band(.008, .15, y);
  float lit = sat(.44 + 2.1 * (cloud - cLit) + .40 * pow(s, 2.));
  vec3 cDark = vec3(.46, .54, .65);
  vec3 cSun = vec3(1.26, 1.20, 1.08);
  c = mix(c, mix(cDark, cSun, lit), vapor * .94);
  c += vec3(.48, .34, .16) * pow(s, 24.) + vec3(2.8, 2.4, 1.8) * band(.99965, .99995, s);
  return c;
}

// Emergent shoreline cattails/sedges + upland prairie grass blades with backlit SSS.
void herbs(vec3 eye, vec3 ray, vec3 sun, vec3 sunCol, vec3 skyAmb, vec3 p, vec3 normal, float dist,
           float visibility, inout vec3 color) {
  if (dist > 30. || normal.y < .52)
    return;
  const float pitch = .34;
  float span = min(6.0, .82 / max(.12, -dot(ray, normal)));
  float start = max(.01, dist - span);
  vec3 from = eye + ray * start;
  vec2 grid = R * from.xz, travel = R * ray.xz;
  vec2 id = floor(grid / pitch);
  vec2 dir =
      vec2(travel.x < 0. ? -1. : 1., travel.y < 0. ? -1. : 1.) * max(vec2(.00001), abs(travel));
  vec2 stepT = pitch / abs(dir);
  vec2 next = ((id + step(vec2(0), dir)) * pitch - grid) / dir;
  float first = dist - start;
  vec3 best = color;
  float backLit = pow(sat(dot(ray, sun)), 3.0);

  for (int j = 0; j < 24; j++) {
    float seed = hash(id + 13.);
    vec2 root = transpose(R) * ((id + .06 + .88 * hash2(id + 4.)) * pitch);
    float bH = bed(root);
    float aboveW = bH - 2.4;
    // Grow dense emergent reeds in shallow water (down to -0.18 m) and tall sedges on banks
    if (aboveW > -.18) {
      float base = max(2.22, bH);
      float shoreBoost = 1. - band(.0, 1.35, abs(aboveW));
      for (int k = 0; k < 4; k++) {
        float f = float(k);
        float a = seed * 6.283 + f * 1.571 + .58 * hash(id + f * 7.);
        vec2 side = vec2(-sin(a), cos(a));
        float denom = dot(ray.xz, side);
        if (abs(denom) < .00001)
          continue;
        vec2 stem = root + vec2(cos(a), sin(a)) * (.025 + .075 * hash(id + f * 3.));
        float at = dot(stem - from.xz, side) / denom;
        if (at <= .005 || at >= first)
          continue;
        vec3 hitP = from + ray * at;
        float tall = (.22 + .34 * hash(id + f * 11.) + .52 * shoreBoost) * (.75 + .38 * n(root * .25));
        float u = (hitP.y - base) / tall;
        if (u < -.05 || u > 1.)
          continue;
        float lean = .18 * u * u * (.65 + .6 * seed);
        float across = dot(hitP.xz - stem, vec2(cos(a), sin(a))) - lean;
        float width = (.017 + .009 * shoreBoost) * (1. - .80 * u);
        // Cattail dark-brown velvet spike on emergent shoreline stalks
        bool cattail = shoreBoost > .45 && k == 0 && seed > .52 && u > .68 && u < .90 && abs(across) < .024;
        if (abs(across) > width && !cattail)
          continue;
        vec3 dryCol = vec3(.36, .31, .10);
        vec3 freshCol = vec3(.10, .24, .036);
        vec3 leaf = mix(freshCol, dryCol, sat(.28 + .42 * u - .35 * shoreBoost + .25 * seed));
        if (cattail)
          leaf = vec3(.14, .07, .03);
        vec3 bladeN = normalize(vec3(side.x, .24 + .68 * u, side.y));
        float lit = .26 + .74 * abs(dot(bladeN, sun));
        vec3 sss = leaf * vec3(1.3, 1.5, .5) * backLit * visibility * (cattail ? .1 : .65);
        best = leaf * (skyAmb * (.55 + .45 * u) + sunCol * visibility * lit) * (.62 + .38 * u) + sss;
        first = at;
      }
    }
    if (min(next.x, next.y) >= first)
      break;
    if (next.x < next.y) {
      id.x += sign(dir.x);
      next.x += stepT.x;
    } else {
      id.y += sign(dir.y);
      next.y += stepT.y;
    }
  }
  color = mix(color, best, 1. - band(3.5, 30., dist));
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
                                   : uLight == 2 ? vec3(.82, .17, .42) : SUN);

  float t = 0., lo = 0., gap = 0.;
  bool hit = false;
  int steps = 0;
  float grade = 0.0, ceiling = 90.0;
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
    if (!uReference && i == 1499)
      break;
  }

  vec3 sunCol = uLight == 1 ? vec3(1.55, 1.50, 1.38) : vec3(1.92, 1.54, 1.08);
  vec3 skyAmb = vec3(.23, .34, .50);
  vec3 bounceCol = vec3(.14, .16, .06);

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
    float bumpScale = UNIT * .025;
    vec2 b = q / bumpScale + vec2(p.y / bumpScale * .65, 0.);
    float fade = 1. - band(.12, .8, footprint / bumpScale);
    normal = normalize(
        normal +
        fade * .22 * vec3(n(b + .1) - n(b - .1), 0., n(b + vec2(.1, -.1)) - n(b - vec2(.1, -.1))));
    albedo *= .87 + .20 * grain + .11 * (n(b * 6.) - .5) * (1. - band(.03, .18, footprint / bumpScale));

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
    vec3 illum = skyAmb * (.45 + .55 * normal.y) + bounceCol * (.5 - .5 * normal.y) + sunCol * nd * vis;
    color = albedo * illum;

    // Mirror-like spring melt potholes with wind-sheltered capillary ripples & peat-tannin depth
    float depth = 2.4 - bed(q);
    if (depth > 0.) {
      float windFade = band(.04, .45, depth) * (1. - band(60., 350., t));
      vec2 r1 = vec2(fb3(q * vec2(.85, 1.55)) - .5, fb3(q * vec2(1.45, .75) + 12.3) - .5);
      vec3 wn = normalize(vec3(.036 * windFade * r1.x, 1., .030 * windFade * r1.y));
      vec3 reflDir = reflect(v, wn);
      vec3 env = sky(reflDir, sun);
      float glint = pow(max(dot(reflDir, sun), 0.), 240.) * vis * 2.5;
      float path = depth / max(.62, -refract(v, wn, .75).y);
      vec3 trans = exp(-path * vec3(2.2, 1.5, 1.35));
      vec3 bedCol = mix(vec3(.022, .052, .056), vec3(.14, .115, .055), trans);
      float fres = .024 + .90 * pow(1. - sat(dot(-v, wn)), 5.);
      vec3 waterCol = mix(bedCol * (skyAmb + sunCol * .45 * vis), env, fres) + sunCol * glint * .35;
      color = mix(color, waterCol, band(0., .10, depth));
    }

    if (uDebug == 0)
      herbs(eye, v, sun, sunCol, skyAmb, p, normal, t, vis, color);

    float haze = 1. - exp(-t / HAZE);
    vec3 fogCol = mix(vec3(.56, .68, .78), sky(vec3(v.x, .03, v.z), sun) * .88, .62);
    color = mix(color, fogCol, haze);

    if (uDebug == 1)
      color = normal * .5 + .5;
    if (uDebug == 2)
      color = vec3(float(steps) / (uReference ? 2200. : 1500.), 0., t / FAR);
  } else if (uDebug == 2)
    color = t < FAR ? vec3(1, 0, 1) : vec3(0);

  if (uDebug == 0)
    color = aces(color * 1.06);
  fragColor = vec4(pow(max(color, 0.), vec3(1. / 2.2)), 1.);
}
