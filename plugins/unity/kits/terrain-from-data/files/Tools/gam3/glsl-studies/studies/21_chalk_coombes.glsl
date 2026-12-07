#version 300 es
// Credits: https://github.com/gokayfem/glsl-studies/blob/main/credit.md#shader-terrain-lib-21-chalk-coombes
// Hash functions adapted from David Hoskins, Hash without Sine (MIT).
// ACES fitted transform by Stephen Hill, published in Baking Lab (MIT).
// See THIRD_PARTY_NOTICES.md in the repository for source links and notices.
precision highp float;
precision highp int;

// Spring English chalk downs: convergent dry coombes, weathered chalk scree scars,
// grazing lynchet terraces, cloud-dappled turf, and wildflower-strewn hollows.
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

const float UNIT = 7.0, FAR = 1550.0, SLOPE = 2.4, HAZE = 1480.0;
const vec3 EYE = vec3(-22.0, 7.2, -45.0);
const vec3 LOOK = vec3(12.0, 2.5, 42.0);
const vec3 CLOSE = vec3(-7.0, 1.05, -10.0);
const vec3 CLOOK = vec3(-2.0, 0.5, 9.0);
const vec3 REVERSE = vec3(-64.0, 13.0, 84.0);
const vec3 RLOOK = vec3(0.0, 3.0, 0.0);
// Crisp low-mid spring morning sun raking across the chalk coombe flanks.
const vec3 SUN = vec3(-0.74, 0.44, -0.50);

float flecks(vec2 p, float pitch, float px) {
  vec2 u = p / pitch;
  vec2 id = floor(u);
  float k = hash(id);
  vec2 d = fract(u) - (.22 + .56 * vec2(k, hash(id + 15.)));
  float spot = (1. - band(.07, .19, length(d))) * band(.50, .72, k);
  return mix(spot, .022, band(.14, 1., px / pitch));
}

float hollow(vec2 p) {
  float main = abs(p.x - 17. * sin(.021 * p.y) - 4. * sin(.053 * p.y));
  float side = abs(p.x + .62 * p.y - 9. + 8. * sin(p.y * .031));
  float trib = abs(p.x - .55 * p.y + 34. + 6. * sin(p.y * .028));
  return min(min(main, side + max(0., -p.y) * .42), trib + max(0., p.y - 45.) * .35);
}

float height(vec2 p) {
  float h = hollow(p);
  float wall = 1. - exp(-sq(h / 38.));
  // Broad chalk scarp & rolling South Downs ridges
  float base = 8. + (19. + 13. * fb3(p * .013)) * wall + 9. * fb(p * .015) + 9. * n(p * .010) +
               10. * sin(.011 * p.y);
  // Subtle contour sheep-track / ancient lynchet terracing along steep mid-slopes
  float slopeMask = band(12., 34., h) * (1. - band(44., 70., h));
  float lynchet = .28 * sin(base * 2.1 + fb3(p * .06) * 2.2) * slopeMask;
  // Distant layered downs escarpment for deep horizon parallax
  float farDowns = band(180., 520., length(p)) * (26. * fb3(p * .0045 + 3.1));
  return base + lynchet + farDowns + .95 * fb(p * .24) + .18 * ridge(p * .62);
}

// Soft drifting spring cumulus cloud shadows cast across the rolling downs.
float cloudShadow(vec2 q, vec3 sun) {
  vec2 cp = q * .0038 + sun.xz * .22 + vec2(1.4, -0.8);
  float c = .65 * fb3(cp) + .35 * n(cp * 2.4 + 4.1);
  return mix(1.0, .44, band(.50, .74, c) * band(28., 140., length(q - EYE.xz)));
}

vec3 material(vec3 p, vec3 N, float px) {
  vec2 q = p.xz;
  float h = hollow(q);
  float meadow = fb(q * .12);
  float patchN = fb3(q * .032 + 5.7);
  float shelter = 1. - band(6., 38., h);

  // Rich English downland turf: deep emerald sheltered hollows to sunlit lime-olive crests
  vec3 deepTurf = vec3(.042, .112, .022);
  vec3 lushTurf = vec3(.135, .245, .042);
  vec3 warmCrest = vec3(.245, .285, .062);
  vec3 grass = mix(deepTurf, lushTurf, sat(.35 + .65 * meadow));
  grass = mix(grass, warmCrest, band(.45, .82, patchN) * (1. - .6 * shelter));
  grass *= .82 + .26 * n(q * .085) + .16 * n(R * q * vec2(.85, 3.2));

  // Worn sheep/footpath chalk ribbons & exposed creamy-white chalk scree scars on steep flanks
  float steep = band(.12, .32, 1. - N.y);
  float chalkNoise = fb(q * .22 + vec2(0., p.y * .15));
  float scar = steep * band(.34, .64, chalkNoise);
  float scree = steep * band(.55, .82, ridge(q * .68)) * .45;
  vec3 chalk = mix(vec3(.58, .55, .44), vec3(.84, .81, .70), fb(q * 1.4));
  vec3 chalkSoil = mix(vec3(.32, .29, .20), chalk, band(.25, .65, chalkNoise));
  grass = mix(grass, chalkSoil, sat(scar + scree));

  // Spring wildflowers: cowslip gold, wild thyme violet, and white oxeye daisies in hollows
  float fMask = (.25 + .75 * shelter) * (1. - scar) * band(.24, .62, meadow);
  float f1 = flecks(q, .20, px);
  float f2 = flecks(R * q + 7.3, .28, px);
  vec3 yellowFl = vec3(.96, .76, .14);
  vec3 violetFl = vec3(.58, .34, .72);
  vec3 whiteFl = vec3(.94, .92, .84);
  vec3 petal = mix(yellowFl, mix(violetFl, whiteFl, band(.45, .75, n(q * .35 + 3.))), n(q * .19));
  return mix(grass, petal, sat((f1 + .7 * f2) * fMask * .92));
}

vec3 sky(vec3 v, vec3 sun) {
  float y = max(.001, v.y);
  float s = max(dot(v, sun), 0.);
  // Crisp English spring azure sky with soft silver-blue coastal horizon
  vec3 zenith = vec3(.075, .235, .52);
  vec3 horizon = vec3(.70, .80, .88);
  vec3 c = mix(horizon, zenith, pow(sat(y), .50));
  c += vec3(.40, .28, .14) * pow(s, 7.) * (1. - .5 * sat(y));

  // Sculpted spring cumulus with sunlit cream tops & cool grey-blue bases
  vec2 q = v.xz / (y + .058);
  q = R * q * vec2(.72, 1.38) + vec2(42., 3.);
  float cloud = .64 * fb(q * .72) + .24 * fb(q * 2.6 + 2.) + .12 * n(q * 10.);
  float cLit = .64 * fb((q + sun.xz * .12) * .72) + .24 * fb((q + sun.xz * .12) * 2.6 + 2.);
  float vapor = band(.46, .68, cloud) * band(.008, .15, y);
  float lit = sat(.45 + 2.0 * (cloud - cLit) + .35 * pow(s, 2.));
  vec3 cBase = vec3(.48, .55, .66);
  vec3 cTop = vec3(1.22, 1.18, 1.08);
  c = mix(c, mix(cBase, cTop, lit), vapor * .92);
  c += vec3(.45, .32, .16) * pow(s, 24.) + vec3(2.8, 2.4, 1.8) * band(.99965, .99995, s);
  return c;
}

// Ground-rooted spring turf blades & wildflower stems with backlit translucency.
void herbs(vec3 eye, vec3 ray, vec3 sun, vec3 sunCol, vec3 skyAmb, vec3 p, vec3 normal, float dist,
           float visibility, inout vec3 color) {
  if (dist > 26. || normal.y < .52)
    return;
  const float pitch = .27;
  float span = min(5.5, .52 / max(.12, -dot(ray, normal)));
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
    float base = height(root);
    for (int k = 0; k < 4; k++) {
      float f = float(k);
      float a = seed * 6.283 + f * 1.571 + .62 * hash(id + f * 7.);
      vec2 side = vec2(-sin(a), cos(a));
      float denom = dot(ray.xz, side);
      if (abs(denom) < .00001)
        continue;
      vec2 stem = root + vec2(cos(a), sin(a)) * (.025 + .07 * hash(id + f * 3.));
      float at = dot(stem - from.xz, side) / denom;
      if (at <= .005 || at >= first)
        continue;
      vec3 hitP = from + ray * at;
      float tall = (.18 + .30 * hash(id + f * 11.)) * (.72 + .42 * n(root * .28));
      float u = (hitP.y - base) / tall;
      if (u < -.06 || u > 1.)
        continue;
      float lean = .16 * u * u * (.65 + .6 * seed);
      float across = dot(hitP.xz - stem, vec2(cos(a), sin(a))) - lean;
      float width = .018 * (1. - .82 * u) * (.8 + .4 * seed);
      bool bloom = k == 0 && seed > .58 && u > .76 && abs(across) < .036;
      if (abs(across) > width && !bloom)
        continue;
      vec3 leaf = mix(vec3(.048, .125, .022), vec3(.22, .34, .055), sat(.20 + .68 * u + .15 * seed));
      if (bloom) {
        float flType = hash(id + 29.);
        leaf = flType > .62 ? vec3(.98, .80, .16)
             : flType > .32 ? vec3(.96, .95, .88)
                            : vec3(.62, .36, .78);
      }
      vec3 bladeN = normalize(vec3(side.x, .28 + .65 * u, side.y));
      float lit = .25 + .75 * abs(dot(bladeN, sun));
      vec3 sss = leaf * vec3(1.3, 1.5, .5) * backLit * visibility * .65;
      best = leaf * (skyAmb * (.55 + .45 * u) + sunCol * visibility * lit) * (.62 + .38 * u) + sss;
      first = at;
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
  color = mix(color, best, 1. - band(3.0, 26., dist));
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
  float grade = 0.0, ceiling = 165.0;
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

  vec3 sunCol = uLight == 1 ? vec3(1.55, 1.50, 1.38) : vec3(1.88, 1.54, 1.12);
  vec3 skyAmb = vec3(.24, .34, .50);
  vec3 bounceCol = vec3(.14, .17, .07);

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
        fade * .24 * vec3(n(b + .1) - n(b - .1), 0., n(b + vec2(.1, -.1)) - n(b - vec2(.1, -.1))));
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
    float cShad = uLight == 1 ? 1. : cloudShadow(q, sun);
    float nd = max(dot(normal, sun), 0.);
    vec3 illum = skyAmb * (.45 + .55 * normal.y) + bounceCol * (.5 - .5 * normal.y) +
                 sunCol * nd * vis * cShad;
    color = albedo * illum;

    if (uDebug == 0)
      herbs(eye, v, sun, sunCol, skyAmb, p, normal, t, vis * cShad, color);

    // Soft English spring aerial perspective
    float haze = 1. - exp(-t / HAZE);
    vec3 fogCol = mix(vec3(.56, .67, .78), sky(vec3(v.x, .035, v.z), sun) * .88, .60);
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
