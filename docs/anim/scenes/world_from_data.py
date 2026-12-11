"""A level from one data file: Gam3Layout.cs types in on the left, the terrain builds from it on the right.

The heights, road, clearings and markers are a port of the terrain-from-data kit's sample Gam3Layout.cs, so the
picture is the sample level, not an invented one.
"""
import math
from kit import *

# ---------------------------------------------------------------- the kit's sample layout (metres)
PLAY, SIZE = 50.0, 256.0
ROADS = [[(-72, -29), (-46, -22), (-25, -15), (-6, 1.5), (15, 9), (39, 15), (72, 25)],
         [(15, 9), (23, 19), (28.5, 26.5)]]
ROAD_HALF, ROAD_FADE = 1.5, 1.9
CLEARINGS = [(-25, -15, 5.2), (30, 29, 7.6), (-3, -19, 3.8), (6, 23, 4.2)]
KNOLL = (30, 29, 5.2)
MARKERS = [("Spawn_Player", -27, -16.5), ("Landmark", 30, 29), ("Pack_1", -5, -17.5), ("Pack_2", 4.5, 22)]


def smooth(a, b, v):
    t = max(0.0, min(1.0, (v - a) / (b - a))); return t * t * (3 - 2 * t)


def seg_dist(px, pz, a, b):
    dx, dz = b[0] - a[0], b[1] - a[1]; l2 = dx * dx + dz * dz
    t = 0 if l2 == 0 else max(0.0, min(1.0, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2))
    return math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t)


def road_w(x, z):
    d = min(seg_dist(x, z, a, b) for r in ROADS for a, b in zip(r, r[1:]))
    return 1 - smooth(ROAD_HALF, ROAD_HALF + ROAD_FADE, d)


def clear_w(x, z):
    return max(1 - smooth(r * .55, r, math.hypot(x - cx, z - cz)) for cx, cz, r in CLEARINGS)


def rolling(x, z):
    return (1.9 * math.sin(x / 23 + .7) * math.cos(z / 19 - .3) + .95 * math.sin((x + z) / 9.5 + .4)
            + .45 * math.sin(x / 4.3 + 1.3) * math.sin(z / 5.2 + .2))


def height(x, z):
    h = rolling(x, z)
    top = rolling(KNOLL[0], KNOLL[1]) + 1.9
    k = 1 - smooth(KNOLL[2], KNOLL[2] + 9, math.hypot(x - KNOLL[0], z - KNOLL[1]))
    h = h + (top - h) * k
    r = max(abs(x), abs(z)); edge = PLAY + 6
    if r > edge:
        t = (r - edge) / (SIZE * .5 - edge)
        h += t * t * 23 * (.62 + .38 * math.sin(3 * math.atan2(z, x) + 1))
    return h - .14 * road_w(x, z)

# ---------------------------------------------------------------- layout of the frame
L = (16, 78, 404, 380)          # code panel
R = (412, 78, 784, 380)         # terrain panel
EXT = 104.0                     # metres shown each side of the origin
N = 64                          # grid quads per side
SX = 1.50                       # px per metre across
SZ = 0.85                       # px per metre in depth (oblique)
HK = 2.4                        # px per metre of height
CX, CY = (R[0] + R[2]) / 2, 238  # screen position of the origin at height 0

DIRT = EARTH
TRODDEN = (214, 196, 128)
TREE = (46, 110, 58)

# stage times (seconds)
T_CMD, T_H0, T_H1, T_RD1, T_CL1, T_SC1, T_MK1, T_FADE, T_END = 2.5, 3.0, 4.2, 5.0, 5.5, 6.1, 6.6, 7.55, 8.0


def proj(x, z, h):
    return CX + x * SX, CY - z * SZ - h * HK


# sample the grid once
STEP = 2 * EXT / N
GRID = [[(-EXT + i * STEP, -EXT + j * STEP) for i in range(N + 1)] for j in range(N + 1)]
HGT = [[height(x, z) for x, z in row] for row in GRID]
CELL = []  # per quad: centre, road, clear, shade
for j in range(N):
    row = []
    for i in range(N):
        x, z = -EXT + (i + .5) * STEP, -EXT + (j + .5) * STEP
        hx = (HGT[j][i + 1] + HGT[j + 1][i + 1] - HGT[j][i] - HGT[j + 1][i]) / (2 * STEP)
        hz = (HGT[j + 1][i] + HGT[j + 1][i + 1] - HGT[j][i] - HGT[j][i + 1]) / (2 * STEP)
        nx, ny, nz = -hx * 2.2, 1.0, -hz * 2.2
        ln = math.sqrt(nx * nx + ny * ny + nz * nz)
        lx, ly, lz = -.55, .72, -.42   # sun from the front left
        sh = max(0.0, (nx * lx + ny * ly + nz * lz) / ln)
        row.append((x, z, road_w(x, z), clear_w(x, z), sh))
    CELL.append(row)


def road_progress_dist():
    """Cumulative distance along the main road, used to reveal the dirt as it is carved."""
    pts = ROADS[0]; acc = [0.0]
    for a, b in zip(pts, pts[1:]): acc.append(acc[-1] + math.dist(a, b))
    return pts, acc

ROAD_PTS, ROAD_ACC = road_progress_dist()


def along(x, z):
    """Distance along the main road of the closest point to (x, z); the fork counts from where it leaves."""
    best, s = 1e9, 0.0
    for (a, b), s0 in zip(zip(ROAD_PTS, ROAD_PTS[1:]), ROAD_ACC):
        d = seg_dist(x, z, a, b)
        if d < best:
            dx, dz = b[0] - a[0], b[1] - a[1]; l2 = dx * dx + dz * dz
            t = max(0.0, min(1.0, ((x - a[0]) * dx + (z - a[1]) * dz) / l2))
            best, s = d, s0 + t * math.sqrt(l2)
    fork = ROADS[1]
    for a, b in zip(fork, fork[1:]):
        if seg_dist(x, z, a, b) < best - .01:
            best = seg_dist(x, z, a, b); s = ROAD_ACC[4] + math.dist(fork[0], (x, z))
    return s

ALONG = [[along(c[0], c[1]) if c[2] > 0.02 else 0 for c in row] for row in CELL]

# scatter: points that the layout allows (no trees on the road, in a clearing or on the knoll top)
TREES = []
_r = rng(7)
while len(TREES) < 150:
    x, z = _r.uniform(-EXT + 4, EXT - 4), _r.uniform(-EXT + 4, EXT - 4)
    if road_w(x, z) > 0.3 or clear_w(x, z) > 0.3 or math.hypot(x - KNOLL[0], z - KNOLL[1]) < 12: continue
    if any(math.hypot(x - tx, z - tz) < 6.5 for tx, tz, _ in TREES): continue
    TREES.append((x, z, _r.random()))
TREES.sort(key=lambda p: -p[1])


def ground_colour(c, t, j, i):
    x, z, rw, cw, sh = c
    col = mix(GRASS, (40, 70, 40), .25)
    lit = .42 + .78 * sh
    return tuple(min(255, int(v * lit)) for v in col)


def draw_terrain(d, t):
    hk = phase(t, T_H0, T_H1)
    for j in range(N - 1, -1, -1):  # back rows first
        for i in range(N):
            hs = [HGT[j][i], HGT[j][i + 1], HGT[j + 1][i + 1], HGT[j + 1][i]]
            xs = [(GRID[j][i]), (GRID[j][i + 1]), (GRID[j + 1][i + 1]), (GRID[j + 1][i])]
            pts = [proj(x, z, h * hk) for (x, z), h in zip(xs, hs)]
            if t < T_H0:
                col = mix(PANEL, LINE, .55)
            else:
                col = ground_colour(CELL[j][i], t, j, i)
                if t < T_H1 + .05:
                    col = mix(mix(PANEL, LINE, .55), col, min(1.0, hk * 1.6))
            d.polygon([(px * S, py * S) for px, py in pts], fill=col)
    # outline of the plate
    edge = [(-EXT, -EXT), (EXT, -EXT), (EXT, EXT), (-EXT, EXT)]
    if t < T_H0:
        line(d, [proj(x, z, 0) for x, z in edge + edge[:1]], fill=LINE, width=1.5)


def h_at(x, z):
    return height(x, z) * phase(1, 0, 1)


def road_points(pts, upto):
    """Projected points of a polyline, cut at distance `upto` along it, finely subdivided so it hugs the ground."""
    out, acc = [], 0.0
    for a, b in zip(pts, pts[1:]):
        seg = math.dist(a, b)
        n = max(1, int(seg / 1.5))
        for k in range(n + 1):
            s_ = acc + seg * k / n
            if s_ > upto: return out
            x, z = a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n
            out.append(proj(x, z, height(x, z)))
        acc += seg
    return out


def draw_paint(d, t):
    ck = phase(t, T_RD1, T_CL1)
    if ck > 0:
        for cx, cz, r in CLEARINGS:
            ring = []
            for a in range(36):
                ang = a / 36 * math.tau
                x, z = cx + math.cos(ang) * r * 1.05, cz + math.sin(ang) * r * 1.05
                ring.append(proj(x, z, height(x, z)))
            d.polygon([(px * S, py * S) for px, py in ring], fill=mix(mix(GRASS, (40, 70, 40), .25), TRODDEN, ck))
    rk = (t - T_H1) / (T_RD1 - T_H1)
    if rk > 0:
        total = ROAD_ACC[-1]
        main_pts = road_points(ROADS[0], rk * 1.15 * total)
        if len(main_pts) > 1: line(d, main_pts, fill=DIRT, width=3.6)
        fork_k = rk * 1.15 * total - ROAD_ACC[4]
        if fork_k > 0:
            fp = road_points(ROADS[1], fork_k)
            if len(fp) > 1: line(d, fp, fill=DIRT, width=3.6)


def draw_scatter(d, t):
    k = (t - T_CL1) / (T_SC1 - T_CL1)
    if k <= 0: return
    n = len(TREES)
    for idx, (x, z, r) in enumerate(TREES):
        local = max(0.0, min(1.0, k * 1.6 - (idx / n) * .6 - r * .2))
        if local <= 0: continue
        px, py = proj(x, z, height(x, z))
        s = 3.2 * ease(local)
        circle(d, px, py - s, s, fill=mix(TREE, (16, 48, 26), .35 + r * .35))


def draw_markers(d, t):
    k = phase(t, T_SC1, T_MK1)
    if k <= 0: return
    offs = {"Spawn_Player": (-10, -34, "r"), "Landmark": (8, -38, "l"), "Pack_1": (10, 12, "l"), "Pack_2": (-10, -30, "r")}
    for idx, (name, x, z) in enumerate(MARKERS):
        kk = max(0.0, min(1.0, k * 1.8 - idx * .25))
        if kk <= 0: continue
        px, py = proj(x, z, height(x, z))
        top = py - 16 * ease(kk)
        line(d, [(px, py), (px, top)], fill=TEXT, width=1.5)
        circle(d, px, top, 3.5, fill=WARN)
        dx, dy, side = offs[name]
        lx, ly = px + dx, py + dy
        col = mix(PANEL, TEXT, ease(kk))
        rect(d, lx - (text_w(name, 12, "mono") + 10 if side == "r" else 0), ly - 1,
             lx + (text_w(name, 12, "mono") + 10 if side == "l" else 0), ly + 18,
             fill=mix(BG, PANEL, .3), outline=mix(PANEL, WARN, ease(kk)), r=4)
        text(d, lx + (5 if side == "l" else -5), ly + 8.5, name, 12, col, "mono", "lm" if side == "l" else "rm")


CODE = [
    ("// Assets/Editor/Gam3/Gam3Layout.cs", MUTED, None),
    ("Size = 256f;  HeightRes = 513;", TEXT, "h"),
    ("Roads = { { (-72,-29) (-46,-22) (-25,-15)", TEXT, "r"),
    ("  (-6,1.5) (15,9) (39,15) (72,25) },", TEXT, "r"),
    ("  { (15,9) (23,19) (28.5,26.5) } };", TEXT, "r"),
    ("Clearings = { (-25,-15,5.2) (30,29,7.6)", TEXT, "c"),
    ("  (-3,-19,3.8) (6,23,4.2) };", TEXT, "c"),
    ("Knoll = (30, 29, 5.2);", TEXT, "h"),
    ("Markers = { Spawn_Player, Landmark,", TEXT, "m"),
    ("            Pack_1, Pack_2 };", TEXT, "m"),
]
STAGE_TAG = [("h", T_H0, T_H1, "Height(x, z)", GOOD), ("r", T_H1, T_RD1, "RoadWeight  ->  dirt", DIRT),
             ("c", T_RD1, T_CL1, "ClearWeight  ->  trodden", TRODDEN),
             ("s", T_CL1, T_SC1, "scatter: none where RoadWeight > 0.3", GRASS),
             ("m", T_SC1, T_MK1 + .3, "Markers  ->  named points", WARN)]


def draw_code(d, t):
    x0, y0, x1, y1 = L
    rect(d, *L, fill=PANEL, outline=LINE, r=10)
    pill(d, x0 + 12, y0 + 10, "one data file", BLUE)
    lh = 18
    total = sum(len(s) for s, _, _ in CODE)
    chars = int(min(1.0, t / 2.3) * total)
    active = None
    for tag, a, b, _, col in STAGE_TAG:
        if a <= t < b: active = (tag, col)
    y = y0 + 44
    for s, col, tag in CODE:
        shown = s[:max(0, chars)]
        chars -= len(s)
        if active and tag == active[0]:
            rect(d, x0 + 8, y - 3, x1 - 8, y + lh - 4, fill=mix(PANEL, active[1], .18), r=3)
        if shown:
            text(d, x0 + 14, y, shown, 12, col, "mono")
        y += lh
    # the command and its result line
    ty = y1 - 62
    line(d, [(x0 + 10, ty - 8), (x1 - 10, ty - 8)], fill=LINE, width=1)
    if t >= T_CMD:
        cmd = "$ node Tools/gam3/unity_run.mjs exec \\"
        text(d, x0 + 14, ty, typed(cmd, t - T_CMD, 90), 12, TEXT, "mono")
        text(d, x0 + 14, ty + 18, typed("    Gam3.TerrainBuilder.Build", t - T_CMD - .4, 90), 12, TEXT, "mono")
    if t >= T_MK1:
        text(d, x0 + 14, ty + 37, "GAM3TERRAIN: … 513x513 vertices, … markers 4", 12, GOOD, "mono")


def draw_right(d, t):
    rect(d, *R, fill=PANEL, outline=LINE, r=10)
    pill(d, R[0] + 12, R[1] + 10, "Terrain, rebuilt from it", GOOD)
    draw_terrain(d, t)
    draw_paint(d, t)
    draw_scatter(d, t)
    draw_markers(d, t)
    for tag, a, b, label, col in STAGE_TAG:
        if a <= t < b + .25:
            k = min(phase(t, a, a + .15), 1 - phase(t, b + .1, b + .25))
            text(d, (R[0] + R[2]) / 2, R[3] - 14, label, 13, mix(PANEL, col, k), "bold", "ms")


def scene_raw(t):
    im, d = frame()
    title(d, "A level from one data file, rebuilt with one command",
          "terrain-from-data · world-landscape · unity-worlds · unreal-worlds")
    draw_code(d, t)
    draw_right(d, t)
    return im


_start = None


def scene(t):
    global _start
    if t < T_FADE:
        return scene_raw(t)
    if _start is None: _start = finish(scene_raw(0.0))
    k = phase(t, T_FADE, T_END - .05)
    return Image.blend(finish(scene_raw(T_FADE)), _start, k)


def main():
    run(scene, "world_from_data", T_END)


if __name__ == "__main__":
    main()
