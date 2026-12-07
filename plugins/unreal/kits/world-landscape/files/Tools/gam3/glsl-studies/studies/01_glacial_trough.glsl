#version 300 es
// Credits: https://github.com/gokayfem/glsl-studies/blob/main/credit.md#shader-terrain-lib-01-glacial-trough
// Hash functions adapted from David Hoskins, Hash without Sine (MIT).
// ACES fitted transform by Stephen Hill, published in Baking Lab (MIT).
// See THIRD_PARTY_NOTICES.md in the repository for source links and notices.
precision highp float;
precision highp int;

// Glacial abrasion and plucking: a hanging notch interrupts the east wall of the main trough.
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
float fb3(vec2 p) {
  return .58 * n(p) + .28 * n(R * p * 2.05 + 13.) + .14 * n(p * 4.13 - 7.);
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

const float UNIT = 125., FAR = 6500., SLOPE = 4.8, HAZE = 7800.;
const vec3 EYE = vec3(-165, 65.54, -430);
const vec3 LOOK = vec3(80, 83.06, 990);
const vec3 CLOSE = vec3(-115., 38., -240.);
const vec3 CLOOK = vec3(-15., 18., 80.);
const vec3 REVERSE = vec3(280, 242.64, 1230);
const vec3 RLOOK = vec3(-60, 6.17, -250);
const vec3 SUN = vec3(.78, .44, -.44);

float axis(vec2 p) { return 140. * sin(p.y * .0018) + 62. * sin(.004 * p.y + .5); }
float distanceWall(vec2 p) { return abs(p.x - axis(p)); }

vec3 alluvium(vec2 p, float lateral) {
  float bend = sin(.018 * p.y);
  float x = lateral - 20. * bend - 7. * sin(.039 * p.y + .7);
  float spread = band(.13, .82, sin(.011 * p.y - .55)) * (17. + 4. * bend);
  float width = 5.2 + 2.8 * sin(.024 * p.y + .4);
  float channel = min(abs(x + .27 * spread) / width, abs(x - spread) / (width * .62));
  float bar = band(1., 9., spread) * exp(-sq((x - .33 * spread) / (2. + .47 * spread)));
  return vec3(channel, bar, 1. - band(1., 3.2, channel));
}

float riffleFill(vec2 p) {
  return band(.31, .68, n(vec2(.024 * p.y + .010 * p.x, 5.9)) + .12 * sin(.082 * p.y));
}

float forest(vec2 p, float x, vec3 wash) {
  return (1. - max(wash.z, wash.y)) * (1. - band(88., 195., x)) * band(.34, .60, fb(p * .016));
}

float height(vec2 p) {
  float lateral = p.x - axis(p), x = abs(lateral);
  float u = smoothstep(65., 700., x);
  float spur = fb(p * .0026) * .88 + .44;
  float arret = ridge(p * .0022) + .35 * ridge(R * p * .0058 + 5.1);
  float flank = u * (410. + 370. * arret) * spur;
  // Perched eastern hanging glacial trough truncating the east wall
  float hanging = 195. + .15 * max(0., p.x) + .0029 * sq(p.y - 670. - .36 * p.x);
  if (p.x > 0.)
    flank = min(flank, hanging);
  float end = band(1650., 3400., p.y) * (250. + 540. * (ridge(p * .003) + .25 * ridge(p * .0075)));
  // Glacial abrasion ledges & cirque ribs on the steep walls
  float ribs = u * 16. * (ridge(vec2(p.x * .014, p.y * .0055)) - .5);
  float apron = band(86., 178., x) * (1. - band(275., 425., x));
  float talus = 0.;
  if (apron > 0.) {
    vec3 block = cells(p / 3.4);
    talus = apron * (1. - band(.03, .44, block.x)) * (.55 + 1.45 * block.z);
  }
  vec3 wash = alluvium(p, lateral);
  float trees = x < 200. ? forest(p, x, wash) : 0.;
  float crown = 0.;
  if (trees > .001) {
    vec3 tree = cells(p / 5.8);
    float spire = pow(max(0., 1. - tree.x * 1.45), 1.3);
    float branches = .65 + .35 * ridge(p * .85) + .22 * n(p * 3.1);
    crown = trees * (2.6 + 5.2 * tree.z) * spire * branches;
  }
  float fill = wash.z > 0. ? riffleFill(p) : 0.;
  float bedLift = exp(-sq(wash.x)) * (1.70 * fill - 1.05);
  float floorRelief = mix(4.6 * fb(p * .024), 1.1 + bedLift, wash.z);
  return crown + 1.7 * wash.y + talus + flank + ribs + end + .025 * p.y + floorRelief;
}

float clasts(vec2 q, float diameter, float px) {
  vec3 c = cells(q / diameter);
  float support = 1. - band(.16, .43, c.x);
  return (support * (.4 + c.z) * (.48 + .52 * n(q / diameter * 4.)) - .17) *
         (1. - band(.12, .9, px / diameter));
}

vec3 material(vec3 p, vec3 N, float px) {
  vec2 q = p.xz;
  float lateral = q.x - axis(q), x = abs(lateral);
  vec3 wash = alluvium(q, lateral);
  float fill = wash.z > 0. ? riffleFill(q) : 0.;

  // Granodiorite alpine bedrock: cool silver-slate granite with dark joints & rusty iron veins
  float rockTex = fb(q * .022 + p.y * .018);
  float strata = ridge(vec2(q.x * .035, p.y * .045 + 1.2 * fb3(q * .008)));
  vec3 rock = mix(vec3(.14, .155, .175), vec3(.34, .33, .31), rockTex * .7 + .3 * strata);
  rock = mix(rock, vec3(.22, .19, .15), band(.55, .82, fb(q * .09)) * .35);

  // Angular scree apron at wall foot
  float apron = band(86., 190., x) * (1. - band(290., 460., x));
  vec3 scree = mix(vec3(.24, .235, .225), vec3(.38, .37, .35), fb(q * .18));
  vec3 col = mix(rock, scree, apron * band(.48, .82, N.y) * .82);

  // Lush subalpine meadow & mossy valley floor
  float meadowMask = (1. - band(85., 260., x)) * band(.55, .86, N.y) * (1. - band(210., 310., p.y));
  vec3 grass = mix(vec3(.075, .135, .045), vec3(.175, .215, .068), fb(q * .055));
  grass = mix(grass, vec3(.22, .185, .085), band(.52, .80, fb(q * .019 + 4.)) * .45);
  col = mix(col, grass, meadowMask);

  // Dark alpine spruce-fir stands on drier terraces
  float trees = x < 200. ? forest(q, x, wash) : 0.;
  vec3 conifer = mix(vec3(.024, .058, .028), vec3(.058, .102, .042), fb(q * .45));
  col = mix(col, conifer, band(.18, .55, trees) * (1. - band(.4, .85, wash.z)));

  // Braided glacial gravel bars & wet cobble wash
  vec3 gravel = mix(vec3(.28, .275, .26), vec3(.46, .45, .42), fb(q * .25));
  float wetBed = exp(-sq(wash.x * 1.15)) * (1. - .72 * fill);
  col = mix(col, gravel, sat(wash.z * .85 + wash.y * .9));
  col = mix(col, vec3(.075, .115, .125), wetBed * .78);

  // Sheltered alpine snowpack: accumulates in cirques, hanging valley, couloirs, and upper shelves
  float windShelter = band(.25, .75, N.y + .22 * (fb(q * .009) - .5) - .14 * N.x);
  float snowLine = 265. + 85. * fb(q * .0042) - 90. * band(.3, .7, N.z);
  float snowMask = band(snowLine - 45., snowLine + 65., p.y) * band(.42, .74, windShelter);
  // Hanging-valley cirque snow tongue
  float hangSnow = band(185., 250., p.y) * band(.62, .86, N.y) * band(80., 300., q.x);
  snowMask = sat(max(snowMask, hangSnow * .85));
  vec3 snowCol = mix(vec3(.78, .85, .93), vec3(.96, .97, .99), band(.5, .85, N.y));
  col = mix(col, snowCol, snowMask);
  return col;
}

vec3 sky(vec3 v, vec3 sun) {
  float y = max(.001, v.y);
  float s = max(dot(v, sun), 0.);
  // Crisp high-altitude alpine sky: deep cobalt zenith to pale glacial-blue horizon
  vec3 zenith = vec3(.065, .185, .44);
  vec3 horizon = vec3(.66, .78, .88);
  vec3 c = mix(horizon, zenith, pow(sat(y), .50));
  c += vec3(.38, .28, .15) * pow(s, 7.) * (1. - .5 * sat(y));
  // High alpine lenticular / cumulus cloud bank catching warm morning light
  vec2 q = v.xz / (y + .06);
  q = R * q * vec2(.65, 1.35) + vec2(4., 9.);
  float cloud = .66 * fb(q * .78) + .24 * fb(q * 2.6 + 3.) + .10 * n(q * 8.5);
  float vapor = band(.46, .70, cloud) * band(.01, .16, y);
  vec3 cDark = mix(vec3(.48, .56, .68), vec3(.72, .72, .72), pow(s, 3.));
  vec3 cLit = vec3(1.18, 1.10, .98);
  c = mix(c, mix(cDark, cLit, band(.48, .70, cloud) * (.55 + .45 * pow(s, 2.))), vapor * .90);
  c += vec3(.55, .40, .20) * pow(s, 28.) + vec3(2.8, 2.4, 1.8) * band(.9997, .99996, s);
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
    eye.y = max(eye.y, height(eye.xz) + 8.);
  }
  vec3 f = normalize(look - eye),
       right = normalize(cross(abs(f.y) > .999 ? vec3(0, 0, 1) : vec3(0, 1, 0), f)),
       up = cross(f, right);
  eye += uSlide * right;
  vec2 uv = (2. * gl_FragCoord.xy - uResolution) / uResolution.y;
  vec3 v = normalize(f + .50 * (uv.x * right + uv.y * up));
  vec3 sun = normalize(uLight == 1 ? vec3(.32, .94, -.34)
                                   : uLight == 2 ? vec3(.86, .16, .35) : SUN);
  float t = 0., lo = 0., gap = 0.;
  bool hit = false;
  int steps = 0;
  float grade = .025, ceiling = 1920.;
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
    float grain = fb(q / (UNIT * .027));
    float bumpScale = UNIT * .025;
    vec2 b = q / bumpScale + vec2(p.y / bumpScale * .65, 0.);
    float fade = 1. - band(.12, .8, footprint / bumpScale);
    normal = normalize(
        normal +
        fade * .25 * vec3(n(b + .1) - n(b - .1), 0., n(b + vec2(.1, -.1)) - n(b - vec2(.1, -.1))));
    albedo *= .87 + .20 * grain + .12 * (n(b * 6.) - .5) * (1. - band(.03, .18, footprint / bumpScale));
    float apron = band(90., 260., distanceWall(q)) * (1. - band(330., 550., distanceWall(q)));
    albedo *= 1. + 1.25 * apron * clasts(q, 1.45, footprint);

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
    vec3 sunCol = uLight == 1 ? vec3(1.55, 1.50, 1.42) : vec3(2.25, 1.72, 1.18);
    vec3 skyAmb = vec3(.22, .34, .54);
    vec3 bounce = vec3(.18, .16, .13) * (.5 - .5 * normal.y);
    vec3 illum = skyAmb * (.45 + .55 * normal.y) + bounce + sunCol * nd * vis;
    color = albedo * illum;

    // Glacial meltwater specular shimmer in the braided wet channel
    float lateral = q.x - axis(q);
    vec3 wash = alluvium(q, lateral);
    float fill = wash.z > 0. ? riffleFill(q) : 0.;
    float wetStream = exp(-sq(wash.x * 1.35)) * (1. - .82 * fill);
    if (wetStream > .04) {
      vec3 wn = normalize(vec3(.04 * (n(q * .8) - .5), 1., .04 * (n(q * .8 + 7.) - .5)));
      vec3 refl = reflect(v, wn);
      float fres = .04 + .72 * pow(1. - sat(dot(-v, wn)), 4.);
      vec3 waterCol = mix(vec3(.12, .24, .26) * (skyAmb + sunCol * .45 * vis),
                          sky(refl, sun) * .85, fres);
      color = mix(color, waterCol, wetStream * .85);
    }

    // Layered alpine atmospheric depth: cool valley haze + low elevation glacial mist
    float haze = 1. - exp(-t / HAZE);
    float valleyMist = (1. - exp(-t / 2400.)) * exp(-max(0., p.y - 40.) / 190.) * .42;
    vec3 fogCol = mix(vec3(.52, .64, .78), sky(vec3(v.x, .04, v.z), sun) * .85, .55);
    color = mix(color, fogCol, sat(haze + valleyMist));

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
