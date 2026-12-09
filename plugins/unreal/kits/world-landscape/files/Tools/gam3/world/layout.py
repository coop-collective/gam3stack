"""The world as data. Pure Python (no `unreal` import), so it can be read, tested and previewed outside the editor.

build_world.py samples these functions at every landscape vertex and writes the heights and one paint layer per
entry in LAYERS. Change a road point here and the ground, the paint and the scatter all move with it.

This file is the example: a rolling plain, a dirt road, two trodden clearings. Replace it with your world.
Units are centimetres. The landscape is centred on the origin.

To use a generated heightmap, run the Node tool and set HEIGHTMAP:

    node Tools/gam3/glsl-studies/cli.mjs generate --study prairie-potholes --res 253 --extent 252 --out Tools/gam3/world/glsl-height
    # then HEIGHTMAP = "glsl-height.json"
"""
import json
import math
import os
import struct

MAP = "/Game/Maps/L_Gam3World"      # the level this builds (created if missing)
ROOT = "/Game/Gam3World"            # where its material, layer infos and scatter graph are saved

# ---------------------------------------------------------------- terrain grid
QUAD = 100.0           # cm per landscape quad
COMPONENTS = 4         # x 63 quads per side: 253 vertices per axis, 252 m across at QUAD 100
RES = COMPONENTS * 63 + 1
HALF = (RES - 1) * QUAD * 0.5

ROAD = [(-12000, -6000), (-6000, -3500), (-1500, -500), (2500, 1200), (7000, 2000), (12000, 4500)]
ROAD_HALF = 220.0      # full-strength half width
ROAD_FADE = 260.0      # the verge fades back to grass over this distance
CLEARINGS = [(-1500, -500, 900.0), (5200, 4200, 1100.0)]      # (x, y, radius)

# JSON written by Tools/gam3/glsl-studies/cli.mjs generate (metres). None: the sine height() below.
# Match --res to RES and --extent to the landscape width in metres ((RES-1)*QUAD/100).
HEIGHTMAP = None  # e.g. "glsl-height.json"


def _smooth(a, b, v):
    t = min(1.0, max(0.0, (v - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def _seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    length_sq = dx * dx + dy * dy
    if length_sq == 0.0:
        return math.hypot(px - ax, py - ay)
    t = min(1.0, max(0.0, ((px - ax) * dx + (py - ay) * dy) / length_sq))
    return math.hypot(px - ax - dx * t, py - ay - dy * t)


def road_w(x, y):
    """1 on the road, 0 in the grass. The edge wanders so the verge is not a ruled line."""
    d = min(_seg_dist(x, y, a[0], a[1], b[0], b[1]) for a, b in zip(ROAD, ROAD[1:]))
    wobble = 60.0 * math.sin(x / 310.0 + 1.3) * math.sin(y / 270.0 + 0.4)
    return 1.0 - _smooth(ROAD_HALF, ROAD_HALF + ROAD_FADE, d + wobble)


def clear_w(x, y):
    """1 in the middle of a clearing, 0 in standing grass."""
    w = 0.0
    for (cx, cy, r) in CLEARINGS:
        w = max(w, 1.0 - _smooth(r * 0.55, r, math.hypot(x - cx, y - cy)))
    return w


_hm = None  # False: no map. dict: loaded. None: not tried yet.


def _load_heightmap():
    global _hm
    if not HEIGHTMAP:
        _hm = False
        return
    path = HEIGHTMAP if os.path.isabs(HEIGHTMAP) else os.path.join(os.path.dirname(os.path.abspath(__file__)), HEIGHTMAP)
    if not os.path.exists(path):
        raise FileNotFoundError(f"HEIGHTMAP not found: {path} (run Tools/gam3/glsl-studies/cli.mjs generate)")
    with open(path, encoding="utf-8") as f:
        meta = json.load(f)
    raw_path = os.path.join(os.path.dirname(path), meta["raw"])
    with open(raw_path, "rb") as f:
        blob = f.read()
    n = int(meta["res"])
    if len(blob) != n * n * 2:
        raise ValueError(f"{raw_path} length {len(blob)} != {n * n * 2}")
    lo, hi = float(meta["min"]), float(meta["max"])
    rng = max(1e-6, hi - lo)
    metres = [lo + struct.unpack_from("<H", blob, i * 2)[0] / 65535.0 * rng for i in range(n * n)]
    _hm = {"n": n, "originX": float(meta["originX"]), "originZ": float(meta["originZ"]),
           "extent": float(meta["extent"]), "metres": metres, "generator": meta.get("generator")}


def _sample_heightmap_cm(x, y):
    """Sample the heightmap (JSON in metres) and return centimetres."""
    if _hm is None:
        _load_heightmap()
    if _hm is False:
        return None
    n = _hm["n"]
    if _hm["generator"]:
        # Import any procedural tile into the centered landscape.
        u = (x / (2.0 * HALF) + 0.5) * (n - 1)
        v = (y / (2.0 * HALF) + 0.5) * (n - 1)
    else:
        u = (x / 100.0 - _hm["originX"]) / _hm["extent"] * (n - 1)
        v = (y / 100.0 - _hm["originZ"]) / _hm["extent"] * (n - 1)
    x0 = max(0, min(n - 1, int(math.floor(u))))
    z0 = max(0, min(n - 1, int(math.floor(v))))
    x1 = min(n - 1, x0 + 1)
    z1 = min(n - 1, z0 + 1)
    tx = min(1.0, max(0.0, u - x0))
    tz = min(1.0, max(0.0, v - z0))
    a = _hm["metres"][z0 * n + x0]
    b = _hm["metres"][z0 * n + x1]
    c = _hm["metres"][z1 * n + x0]
    d = _hm["metres"][z1 * n + x1]
    h = (a * (1.0 - tx) + b * tx) * (1.0 - tz) + (c * (1.0 - tx) + d * tx) * tz
    return h * 100.0


def height(x, y):
    """Ground height in cm. Uses HEIGHTMAP when set, otherwise the sine example."""
    sampled = _sample_heightmap_cm(x, y)
    if sampled is None:
        h = 420.0 * math.sin(x / 4100.0 + 0.7) * math.cos(y / 3300.0 - 0.3)
        h += 160.0 * math.sin((x + y) / 1700.0 + 0.4)
        h += 60.0 * math.sin(x / 700.0 + 1.3) * math.sin(y / 830.0 + 0.2)
        edge = max(abs(x), abs(y)) / HALF                       # hills rise toward the border, so the world has an edge
        if edge > 0.7:
            h += ((edge - 0.7) / 0.3) ** 2 * 2600.0
    else:
        h = sampled
    return h - 25.0 * road_w(x, y)                          # the road is worn a little into the ground


# ---------------------------------------------------------------- paint layers
# name -> (weight function, colour). The ground material blends these colours over BASE_COLOR in this order.
# The same names arrive on every scatter point as attributes, which is what the "where" filters below read.
BASE_COLOR = (0.19, 0.24, 0.07)
LAYERS = {
    "Clear": (clear_w, (0.27, 0.25, 0.11)),
    "Road": (road_w, (0.36, 0.27, 0.17)),
}

# ---------------------------------------------------------------- scatter (needs the PCG plugin; leave empty to skip)
# The meshes here are engine placeholders so the example runs in an empty project. Point them at your own grass,
# rocks and trees. "where" keeps a point only when the layer weight is inside (low, high).
SCATTER_HALF = 9000.0   # the scatter volume covers +-this around the origin
SCATTER = [
    {
        "name": "Tufts",
        "meshes": [("/Engine/BasicShapes/Cone", 1.0)],
        "per_m2": 0.12,
        "extents": 40.0,                     # point size in cm: bigger keeps instances apart
        "scale": (0.35, 0.7),
        "where": {"Road": (-1.0, 0.25), "Clear": (-1.0, 0.5)},
        "material": None,                    # an asset path to override the mesh's materials
        "shadows": False,
        "cull": 20000.0,                     # cm; instances beyond it are not drawn
    },
]

# ---------------------------------------------------------------- look: one sun, sky, fog, locked exposure
LOOK = {
    "sun": {"yaw": 160.0, "pitch": -32.0, "intensity": 6.0, "color": (255, 236, 208), "source_angle": 2.0},
    "skylight": {"intensity": 1.5},
    "fog": {"density": 0.012, "falloff": 0.15, "start": 1500.0, "volumetric": True},
    # Manual exposure: the picture does not pump when the camera moves. Raise the bias if the game looks dark.
    "exposure_bias": 0.0,
}
