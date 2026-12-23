"""Turn one downloaded scan into game-ready GLB levels of detail. Runs inside Blender (see prepare-art.mjs).

  blender -b --factory-startup --python prepare-art.py -- SOURCE_DIR OUTPUT_DIR NAME

Foliage is simplified by structure, never by collapsing edges across leaves:
  * twigs that repeat (conifers) are recovered as instances, drawn once to an atlas and put back as crossed cards
  * separate leaves and blades become thin ribbons through their own vertices, so shape and UVs stay true
  * bark, branches and rocks use ordinary mesh decimation
"""
import json
import math
import shutil
import struct
import sys
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
rng = np.random.default_rng(7)
EXTENT = np.ones(3)


# ---------- reading ----------
def read_model(folder):
    gltf = json.loads((folder / f"{folder.name}.gltf").read_text())
    blob = np.memmap(folder / gltf["buffers"][0]["uri"], dtype="u1", mode="r")

    def acc(i):
        a = gltf["accessors"][i]
        v = gltf["bufferViews"][a["bufferView"]]
        width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
        kind = np.dtype({5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]])
        view = np.ndarray((a["count"], width), kind, blob, offset=v.get("byteOffset", 0) + a.get("byteOffset", 0),
                          strides=(v.get("byteStride", width * kind.itemsize), kind.itemsize))
        return np.array(view)

    variants = []
    for node in gltf["nodes"]:
        if "mesh" not in node:
            continue
        parts = []
        for p in gltf["meshes"][node["mesh"]]["primitives"]:
            pos = acc(p["attributes"]["POSITION"]).astype(np.float64)
            nor = acc(p["attributes"]["NORMAL"]).astype(np.float64)
            uv = acc(p["attributes"]["TEXCOORD_0"]).astype(np.float64) if "TEXCOORD_0" in p["attributes"] else np.zeros((len(pos), 2))
            scale = np.asarray(node.get("scale", (1, 1, 1)))
            pos = pos * scale
            if "rotation" in node:
                x, y, z, w = node["rotation"]
                R = np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                              [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
                pos, nor = pos @ R.T, nor @ R.T
            t = gltf["materials"][p["material"]]["pbrMetallicRoughness"]["baseColorTexture"].get("extensions", {}).get("KHR_texture_transform")
            if t:
                sx, sy = t.get("scale", (1, 1))
                ox, oy = t.get("offset", (0, 0))
                r = t.get("rotation", 0)
                u, v = uv[:, 0] * sx, uv[:, 1] * sy
                uv = np.column_stack((math.cos(r) * u + math.sin(r) * v + ox, -math.sin(r) * u + math.cos(r) * v + oy))
            parts.append({"pos": pos, "nor": nor, "uv": uv, "tri": acc(p["indices"]).reshape(-1, 3).astype(np.int64), "mat": p["material"]})
        variants.append({"name": node["name"], "parts": parts})
    return gltf, variants


def compact(part, tris):
    used, inverse = np.unique(tris, return_inverse=True)
    return {**part, "pos": part["pos"][used], "nor": part["nor"][used], "uv": part["uv"][used], "tri": inverse.reshape(-1, 3)}


def weld(pos):
    _, first, inverse = np.unique(np.round(pos * 20000).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    return first, inverse.ravel()


def components(part):
    """Label triangles that share welded vertices."""
    _, w = weld(part["pos"])
    f = w[part["tri"]]
    label = np.arange(w.max() + 1)
    while True:
        low = label[f].min(axis=1)
        new = label.copy()
        for k in range(3):
            np.minimum.at(new, f[:, k], low)
        new = new[new]
        if np.array_equal(new, label):
            break
        label = new
    return np.unique(label[f[:, 0]], return_inverse=True)[1].ravel()


# ---------- decimation for solid parts ----------
def decimate(part, budget):
    if len(part["tri"]) <= budget:
        return part
    first, w = weld(part["pos"])
    faces = w[part["tri"]]
    good = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])
    faces, corners = faces[good], part["tri"][good]
    _, single = np.unique(np.sort(faces, axis=1), axis=0, return_index=True)  # Doubled faces block every collapse.
    single.sort()
    faces, corners = faces[single], corners[single]
    mesh = bpy.data.meshes.new("m")
    mesh.vertices.add(len(first))
    mesh.vertices.foreach_set("co", part["pos"][first].astype(np.float32).ravel())
    mesh.loops.add(faces.size)
    mesh.loops.foreach_set("vertex_index", faces.ravel().astype(np.int32))
    mesh.polygons.add(len(faces))
    mesh.polygons.foreach_set("loop_start", np.arange(0, faces.size, 3, dtype=np.int32))
    layer = mesh.uv_layers.new(name="uv")
    layer.data.foreach_set("uv", part["uv"][corners.ravel()].astype(np.float32).ravel())
    mesh.update(calc_edges=True)
    mesh.polygons.foreach_set("use_smooth", np.ones(len(faces), bool))
    obj = bpy.data.objects.new("m", mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new("d", "DECIMATE")
    mod.ratio = budget / len(faces)
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    mesh = obj.data
    mesh.calc_loop_triangles()
    P = np.empty(len(mesh.vertices) * 3, np.float32); mesh.vertices.foreach_get("co", P)
    N = np.empty_like(P); mesh.vertices.foreach_get("normal", N)
    V = np.empty(len(mesh.loop_triangles) * 3, np.int32); mesh.loop_triangles.foreach_get("vertices", V)
    L = np.empty_like(V); mesh.loop_triangles.foreach_get("loops", L)
    U = np.empty(len(mesh.loops) * 2, np.float32); mesh.uv_layers.active.data.foreach_get("uv", U)
    corner = np.column_stack((P.reshape(-1, 3)[V], N.reshape(-1, 3)[V], U.reshape(-1, 2)[L]))
    rows, inverse = np.unique(corner, axis=0, return_inverse=True)
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(mesh)
    return {**part, "pos": rows[:, :3].astype(float), "nor": rows[:, 3:6].astype(float), "uv": rows[:, 6:].astype(float), "tri": inverse.reshape(-1, 3)}


def solid(part, budget):
    """Keep the longest branches whole, then decimate. Tiny twigs go first."""
    if len(part["tri"]) <= budget:
        return part
    comp = components(part)
    count = np.bincount(comp)
    limit = budget // 10
    if len(count) > 40:
        low = np.full((len(count), 3), np.inf); high = -low
        for k in range(3):
            np.minimum.at(low, comp, part["pos"][part["tri"][:, k]])
            np.maximum.at(high, comp, part["pos"][part["tri"][:, k]])
        rank = np.argsort(-np.linalg.norm(high - low, axis=1))
        keep = np.zeros(len(count), bool)
        keep[rank[:max(12, limit)]] = True
        whole = part
        part = compact(whole, whole["tri"][keep[comp]])
        # Separate tubes stop collapsing at a few faces each, so drop more of the thinnest until the budget holds.
        while len(out := decimate(part, budget)["tri"]) > budget * 1.4 and limit > 24:
            limit //= 2
            keep[:] = False; keep[rank[:max(12, limit)]] = True
            part = compact(whole, whole["tri"][keep[comp]])
    return decimate(part, budget)


# ---------- leaves and blades ----------
def ribbons(part, segments, keep=1.0, widen=1.0, center=None):
    """Replace each connected leaf by a ribbon through its own extreme vertices."""
    comp = components(part)
    n = comp.max() + 1
    if np.median(np.bincount(comp)) <= 8:
        return thin_cards(part, comp, n, keep, widen, center)
    vc = np.empty(len(part["pos"]), np.int64)
    vc[part["tri"].ravel()] = np.repeat(comp, 3)
    used = np.zeros(len(vc), bool); used[part["tri"].ravel()] = True
    idx = np.nonzero(used)[0]
    c = vc[idx]
    p = part["pos"][idx]
    size = np.bincount(c, minlength=n).astype(float)
    mean = np.column_stack([np.bincount(c, p[:, k], n) / size for k in range(3)])
    d = p - mean[c]
    cov = np.empty((n, 3, 3))
    for i in range(3):
        for j in range(3):
            cov[:, i, j] = np.bincount(c, d[:, i] * d[:, j], n) / size
    axes = np.linalg.eigh(cov)[1]
    t = np.einsum("ij,ij->i", d, axes[c, :, 2])
    w = np.einsum("ij,ij->i", d, axes[c, :, 1])
    lo = np.full(n, np.inf); hi = np.full(n, -np.inf)
    np.minimum.at(lo, c, t); np.maximum.at(hi, c, t)
    s = (t - lo[c]) / np.maximum(hi - lo, 1e-9)[c]
    pick = rng.random(n) < keep

    def extreme(mask, value, largest):
        rows = np.nonzero(mask)[0]
        order = rows[np.lexsort((value[rows], c[rows]))]
        cc = c[order]
        if not len(cc):
            return np.full(n, -1)
        edge = np.r_[True, cc[1:] != cc[:-1]] if not largest else np.r_[cc[1:] != cc[:-1], True]
        out = np.full(n, -1); out[cc[edge]] = order[edge]
        return out

    everything = np.ones(len(c), bool)
    base, tip = extreme(everything, t, False), extreme(everything, t, True)
    rails = []
    for k in range(segments):
        a, b = (k + .15) / segments * .92 + .04, (k + .95) / segments * .92 + .04
        band = (s >= a) & (s <= b)
        rails.append((extreme(band, w, False), extreme(band, w, True)))
    ok = pick & (hi - lo > 1e-5)
    for l, r in rails:
        ok &= (l >= 0) & (r >= 0) & (l != r)
    ids = np.nonzero(ok)[0]
    columns = [base[ids]] + [x[ids] for rail in rails for x in rail] + [tip[ids]]
    rows = idx[np.column_stack(columns)]
    m = rows.shape[1]
    P = part["pos"][rows]
    mid = P.mean(axis=1, keepdims=True)
    root = P[:, :1]
    if widen != 1:
        P = root + (P - root) * widen
    faces = [(0, 1, 2)]
    for k in range(segments - 1):
        a = 1 + 2 * k
        faces += [(a, a + 2, a + 1), (a + 1, a + 2, a + 3)]
    faces.append((m - 3, m - 1, m - 2))
    tri = (np.arange(len(ids))[:, None, None] * m + np.asarray(faces)[None]).reshape(-1, 3)
    N = part["nor"][rows]
    if center is not None:
        N = soften(mid + 0 * P, N, center)
    return {**part, "pos": P.reshape(-1, 3), "nor": N.reshape(-1, 3), "uv": part["uv"][rows].reshape(-1, 2), "tri": tri}


def thin_cards(part, comp, n, keep, widen, center):
    """Already flat cards: keep a share of them whole and grow each about its middle."""
    chosen = rng.random(n) < keep
    tris = part["tri"][chosen[comp]]
    corner = np.repeat(comp[chosen[comp]], 3)
    ids = tris.ravel()
    P = part["pos"][ids]
    count = np.maximum(np.bincount(corner, minlength=n), 1)
    mean = np.column_stack([np.bincount(corner, P[:, k], n) / count for k in range(3)])[corner]
    N = part["nor"][ids]
    N = N if center is None else soften(mean, N, center)
    return {**part, "pos": mean + (P - mean) * widen, "nor": N, "uv": part["uv"][ids], "tri": np.arange(len(ids)).reshape(-1, 3)}


def soften(at, normal, center, amount=.72):
    """Bend leaf normals toward the crown surface so a tree shades as one volume."""
    out = (at - center) / EXTENT  # an ellipsoid, so tall crowns do not flip from light to dark at one height
    out = out / np.maximum(np.linalg.norm(out, axis=-1, keepdims=True), 1e-9)
    face = np.where((normal * out).sum(-1, keepdims=True) < 0, -normal, normal)
    mix = amount * out + (1 - amount) * face + np.array([0, .18, 0])
    return mix / np.maximum(np.linalg.norm(mix, axis=-1, keepdims=True), 1e-9)


# ---------- repeated twigs ----------
def find_twigs(part, window=192):
    """Return [(start vertices, length)] for runs of vertices that repeat with identical UVs."""
    q = np.round(part["uv"] * 16384).astype(np.int64)
    key = (q[:, 0] * 1000003 + q[:, 1]).astype(np.uint64)
    n = len(key)
    if n < window * 4:
        return []
    power = np.uint64(1099511628211)
    with np.errstate(over="ignore"):
        h = np.zeros(n - window, np.uint64)
        for k in range(window):
            h = h * power + key[k:n - window + k]
    order = np.argsort(h, kind="stable")
    sorted_h = h[order]
    groups, at, used_to = [], 0, []
    starts_all = []
    while at < n - window:
        a, b = np.searchsorted(sorted_h, h[at], "left"), np.searchsorted(sorted_h, h[at], "right")
        starts = np.sort(order[a:b])
        if len(starts) < 6:
            return []
        gap = np.diff(starts).min()
        # Extend while every copy still agrees with the first.
        length = window
        probe = starts[rng.permutation(len(starts))[:24]]
        limit = min(gap, n - starts.max())
        while length < limit and (key[probe + length] == key[starts[0] + length]).all():
            length += 1
        groups.append((starts, int(length)))
        starts_all.append((starts, int(length)))
        covered = np.zeros(n + 1, np.int32)
        for s, l in starts_all:
            covered[s] += 1; np.add.at(covered, np.minimum(s + l, n), -1)
        free = np.nonzero(np.cumsum(covered[:-1]) == 0)[0]
        if not len(free) or len(groups) >= 12:
            break
        at = int(free[0])
    total = sum(len(s) * l for s, l in groups)
    return groups if total > .85 * n else []


def load_image(path):
    image = bpy.data.images.load(str(path))
    image.colorspace_settings.name = "Non-Color"
    w, h = image.size
    data = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(data)
    bpy.data.images.remove(image)
    return data.reshape(h, w, 4)[::-1].copy()


def save_image(path, rgba):
    h, w = rgba.shape[:2]
    image = bpy.data.images.new("out", w, h, alpha=True)
    image.alpha_mode = "CHANNEL_PACKED"
    image.colorspace_settings.name = "Non-Color"
    image.pixels.foreach_set(rgba[::-1].astype(np.float32).ravel())
    image.file_format = "PNG"
    image.filepath_raw = str(path)
    image.save()
    bpy.data.images.remove(image)


def raster(points, uv, tri, depth, texture, alpha, width, height):
    """Orthographic z-buffer with textured pixels. Points are already in pixel units."""
    color = np.zeros((height, width, 3)); zbuf = np.full((height, width), -np.inf)
    th, tw = texture.shape[:2]
    for f in tri:
        x, y = points[f, 0], points[f, 1]
        x0, x1 = max(0, int(x.min())), min(width - 1, int(math.ceil(x.max())))
        y0, y1 = max(0, int(y.min())), min(height - 1, int(math.ceil(y.max())))
        area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0])
        if x1 < x0 or y1 < y0 or abs(area) < 1e-9:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5)
        a = ((x[1] - gx) * (y[2] - gy) - (x[2] - gx) * (y[1] - gy)) / area
        b = ((x[2] - gx) * (y[0] - gy) - (x[0] - gx) * (y[2] - gy)) / area
        c = 1 - a - b
        inside = (a >= -.02) & (b >= -.02) & (c >= -.02)
        if not inside.any():
            continue
        z = a * depth[f[0]] + b * depth[f[1]] + c * depth[f[2]]
        u = (a * uv[f[0], 0] + b * uv[f[1], 0] + c * uv[f[2], 0]) % 1
        v = (a * uv[f[0], 1] + b * uv[f[1], 1] + c * uv[f[2], 1]) % 1
        tx, ty = np.minimum((u * tw).astype(int), tw - 1), np.minimum((v * th).astype(int), th - 1)
        window = zbuf[y0:y1 + 1, x0:x1 + 1]
        hit = inside & (z > window)
        if alpha is not None:
            hit &= alpha[ty, tx] > .4
        window[hit] = z[hit]
        color[y0:y1 + 1, x0:x1 + 1][hit] = texture[ty, tx, :3][hit]
    return color, zbuf


def bleed(rgba, rounds=24):
    """Spread colour into transparent texels so mipmaps never darken the edges."""
    rgb, known = rgba[..., :3].copy(), rgba[..., 3] > 0
    for _ in range(rounds):
        total = np.zeros_like(rgb); weight = np.zeros(known.shape)
        for axis, step in ((0, 1), (0, -1), (1, 1), (1, -1)):
            k = np.roll(known, step, axis)
            total += np.roll(rgb, step, axis) * k[..., None]; weight += k
        fill = ~known & (weight > 0)
        rgb[fill] = total[fill] / weight[fill][:, None]
        known |= fill
    if known.any():
        rgb[~known] = rgb[known].mean(axis=0)
    return np.dstack((rgb, rgba[..., 3]))


def twig_cards(sets, texture, alpha, atlas_path):
    """sets: one (part, groups) per variant. Shared twigs share atlas tiles."""
    tile_w, tile_h, grid_w, grid_h, most = 1024, 512, 2048, 4096, 8
    tiles, atlas = {}, np.zeros((grid_h, grid_w, 4))
    result = []
    for part, groups in sets:
        cards = []
        # The heaviest twigs carry the look, so they claim atlas tiles first.
        groups = sorted(groups, key=lambda g: -len(g[0]) * g[1])
        for starts, length in groups:
            s0 = starts[0]
            local = part["pos"][s0:s0 + length]
            signature = (length, tuple(np.round(part["uv"][s0:s0 + 40:7].ravel(), 3)))
            inside = ((part["tri"] >= s0) & (part["tri"] < s0 + length)).all(axis=1)
            if signature not in tiles:
                if len(tiles) >= most:
                    continue
                mean = local.mean(axis=0)
                axes = np.linalg.eigh(np.cov((local - mean).T))[1][:, ::-1].T
                # Twigs grow away from the end that is nearest the trunk axis.
                along = (local - mean) @ axes[0]
                near = np.linalg.norm(local[:, [0, 2]], axis=1)
                if near[along > 0].mean() < near[along <= 0].mean():
                    axes[0] = -axes[0]
                axes[2] = np.cross(axes[0], axes[1])
                tri = part["tri"][inside] - s0
                q = (local - mean) @ axes.T
                planes = []
                for side in (1, 2):
                    other = 3 - side
                    n = len(tiles) * 2 + len(planes)
                    lo = np.array([q[:, 0].min(), q[:, side].min()]); hi = np.array([q[:, 0].max(), q[:, side].max()])
                    pad = 6
                    ss = 2
                    px = np.column_stack(((q[:, 0] - lo[0]) / (hi[0] - lo[0]) * (tile_w - 2 * pad) + pad,
                                          (hi[1] - q[:, side]) / (hi[1] - lo[1]) * (tile_h - 2 * pad) + pad)) * ss
                    color, z = raster(px, part["uv"][s0:s0 + length], tri, q[:, other], texture, alpha, tile_w * ss, tile_h * ss)
                    cover = np.isfinite(z)
                    deep = np.where(cover, z, 0)
                    span = max(np.ptp(q[:, other]), 1e-6)
                    shade = .62 + .38 * np.clip((deep - q[:, other].min()) / span * 1.25, 0, 1)
                    color = color * shade[..., None]
                    box = lambda a: a.reshape(tile_h, ss, tile_w, ss, -1).mean(axis=(1, 3))
                    cov = box(cover.astype(float))
                    rgb = box(color * cover[..., None]) / np.maximum(cov, 1e-6)
                    image = bleed(np.dstack((rgb * (cov > 0), np.clip(cov * 1.35, 0, 1))))
                    x, y = (n % 2) * tile_w, (n // 2) * tile_h
                    atlas[y:y + tile_h, x:x + tile_w] = image
                    planes.append((side, lo, hi, ((x + pad) / grid_w, (y + pad) / grid_h, (x + tile_w - pad) / grid_w, (y + tile_h - pad) / grid_h)))
                tiles[signature] = (local.copy(), mean, axes, planes)
            base, mean, axes, planes = tiles[signature]
            # Recover each copy's rotation and scale against the drawn twig.
            pick = np.linspace(0, length - 1, min(length, 160)).astype(int)
            A = base[pick] - base[pick].mean(axis=0)
            B = part["pos"][starts[:, None] + pick[None]]
            Bm = B.mean(axis=1, keepdims=True)
            H = np.einsum("ki,nkj->nij", A, B - Bm)
            U, S, Vt = np.linalg.svd(H)
            flip = np.sign(np.linalg.det(np.einsum("nij,njk->nik", U, Vt)))
            D = np.repeat(np.eye(3)[None], len(starts), 0); D[:, 2, 2] = flip
            R = np.einsum("nji,njk,nlk->nil", Vt, D, U)
            scale = (S * np.stack((np.ones_like(flip), np.ones_like(flip), flip), 1)).sum(1) / (A ** 2).sum()
            sane = (scale > np.median(scale) * .3) & (scale < np.median(scale) * 2.2)
            error = np.abs(scale[:, None, None] * np.einsum("nij,kj->nki", R, A) - (B - Bm)).max(axis=(1, 2))
            sane &= error < .15 * scale * np.ptp(A, axis=0).max()
            origin = Bm[:, 0] - scale[:, None] * np.einsum("nij,j->ni", R, base[pick].mean(axis=0))
            cards.append((R[sane], scale[sane], origin[sane], mean, axes, planes))
        result.append(cards)
    save_image(atlas_path, atlas)
    return result


def place_cards(cards, center, keep, widen, crossed, mat, flat=False):
    P, N, T, F, at = [], [], [], [], 0
    bend = .06
    for R, scale, origin, mean, axes, planes in cards:
        chosen = np.nonzero(rng.random(len(scale)) < keep)[0]
        for side, lo, hi, (u0, v0, u1, v1) in planes[:2 if crossed else 1]:
            other = 3 - side
            xs = np.array([lo[0], hi[0]] if flat else [lo[0], (lo[0] + hi[0]) / 2, hi[0]])
            pts, uvs = [], []
            for k, x in enumerate(xs):
                for y, v in ((lo[1], v1), (hi[1], v0)):
                    q = np.zeros(3); q[0] = x; q[side] = y
                    q[other] = bend * (hi[0] - lo[0]) * (1 if k == 1 and not flat else 0)
                    pts.append(q); uvs.append((u0 + (u1 - u0) * k / (len(xs) - 1), v))
            pts = np.asarray(pts)
            root = np.array([lo[0], 0, 0])
            shape = mean + (root + (pts - root) * widen) @ axes
            world = np.einsum("nij,kj->nki", R[chosen], shape) * scale[chosen, None, None] + origin[chosen, None]
            normal = np.einsum("nij,j->ni", R[chosen], axes[other])[:, None] * np.ones((1, len(pts), 1))
            n = len(chosen)
            P.append(world.reshape(-1, 3)); N.append(soften(world, normal, center).reshape(-1, 3)); T.append(np.tile(uvs, (n, 1)))
            quad = np.array([(0, 2, 1), (1, 2, 3), (2, 4, 3), (3, 4, 5)][:2 if flat else 4])
            F.append((np.arange(n)[:, None, None] * len(pts) + quad[None]).reshape(-1, 3) + at)
            at += n * len(pts)
    return {"pos": np.concatenate(P), "nor": np.concatenate(N), "uv": np.concatenate(T), "tri": np.concatenate(F), "mat": mat}


# ---------- plants ----------
def split_rows(variant, gap=.012):
    """Some scans hold several plants in one mesh. Separate them where the ground is empty."""
    part = variant["parts"][0]
    comp = components(part)
    n = comp.max() + 1
    lo = np.full(n, np.inf); hi = np.full(n, -np.inf)
    x = part["pos"][part["tri"]][:, :, 0]
    np.minimum.at(lo, comp, x.min(1)); np.maximum.at(hi, comp, x.max(1))
    order = np.argsort(lo)
    group = np.zeros(n, int); reach, g = -np.inf, -1
    for i in order:
        if lo[i] > reach + gap:
            g += 1
        group[i] = g; reach = max(reach, hi[i])
    out = [{"name": f"{variant['name']}_{k}", "parts": [compact(part, part["tri"][group[comp] == k])]} for k in range(g + 1)]
    return [v for v in out if len(v["parts"][0]["tri"]) > 60]


def merge(parts):
    at, P, N, T, F = 0, [], [], [], []
    for p in parts:
        P.append(p["pos"]); N.append(p["nor"]); T.append(p["uv"]); F.append(p["tri"] + at); at += len(p["pos"])
    return {**parts[0], "pos": np.concatenate(P), "nor": np.concatenate(N), "uv": np.concatenate(T), "tri": np.concatenate(F)}


def grass_patch(variants, size, clumps, segments, keep, widen, seed):
    """Grow one square of turf from the scanned clumps."""
    local = np.random.default_rng(seed)
    parts = []
    models = [v["parts"][0] for v in variants]
    ready = [ribbons({**m, "pos": m["pos"] - [np.median(m["pos"][:, 0]), 0, np.median(m["pos"][:, 2])]}, segments, keep, widen) for m in models]
    side = math.ceil(math.sqrt(clumps))
    for i in range(clumps):
        m = ready[local.integers(len(ready))]
        a, s = local.random() * 2 * math.pi, local.uniform(.75, 1.3)
        c, d = math.cos(a), math.sin(a)
        R = np.array([[c, 0, d], [0, 1, 0], [-d, 0, c]])
        spot = np.array([(i % side + local.uniform(.05, .95)) / side - .5, 0, (i // side + local.uniform(.05, .95)) / side - .5]) * size
        parts.append({**m, "pos": m["pos"] @ R.T * s + spot, "nor": m["nor"] @ R.T})
    turf = merge(parts)
    turf["nor"] = turf["nor"] * .25 + np.array([0, 1.0, 0])
    return turf


# ---------- writing ----------
def write_glb(path, name, levels, materials):
    """levels: {node name: [part]}. Positions and normals are quantized."""
    blob, views, accessors, meshes, nodes = bytearray(), [], [], [], []

    def add(array, kind, component, target, norm=False, box=None):
        blob.extend(bytes(-len(blob) % 4))
        view = {"buffer": 0, "byteOffset": len(blob), "byteLength": array.nbytes, "target": target}
        if target == 34962:
            view["byteStride"] = array.dtype.itemsize * array.shape[1]
        views.append(view); blob.extend(array.tobytes())
        count = len(array)
        entry = {"bufferView": len(views) - 1, "componentType": component, "count": count, "type": kind}
        if norm:
            entry["normalized"] = True
        if box:
            entry.update(min=box[0], max=box[1])
        accessors.append(entry)
        return len(accessors) - 1

    for node, parts in levels.items():
        everything = np.concatenate([p["pos"] for p in parts])
        lo, hi = everything.min(0), everything.max(0)
        middle, half = (lo + hi) / 2, max(float((hi - lo).max()) / 2, 1e-6)
        primitives = []
        for p in parts:
            q = np.zeros((len(p["pos"]), 4), "<i2"); q[:, :3] = np.round((p["pos"] - middle) / half * 32767)
            n = p["nor"] / np.maximum(np.linalg.norm(p["nor"], axis=1, keepdims=True), 1e-9)
            m = np.zeros((len(n), 4), "i1"); m[:, :3] = np.round(n * 127)
            box = [[float(v) / 32767 for v in q[:, :3].min(0)], [float(v) / 32767 for v in q[:, :3].max(0)]]
            box = [[int(v) for v in q[:, :3].min(0)], [int(v) for v in q[:, :3].max(0)]]
            big = len(q) > 65535
            primitives.append({"attributes": {"POSITION": add(q, "VEC3", 5122, 34962, True, box), "NORMAL": add(m, "VEC3", 5120, 34962, True),
                                              "TEXCOORD_0": add(p["uv"].astype("<f4"), "VEC2", 5126, 34962)},
                               "indices": add(p["tri"].ravel().astype("<u4" if big else "<u2"), "SCALAR", 5125 if big else 5123, 34963), "material": p["mat"]})
        meshes.append({"name": node, "primitives": primitives})
        nodes.append({"name": node, "mesh": len(meshes) - 1, "translation": middle.tolist(), "scale": [half] * 3})
    images, textures, out_materials = [], [], []

    def texture(uri):
        if uri not in images:
            images.append(uri); textures.append({"source": len(images) - 1, "sampler": 0})
        return {"index": images.index(uri)}

    for m in materials:
        pbr = {"baseColorTexture": texture(m["color"]), "metallicFactor": 0, "roughnessFactor": 1 if m.get("arm") else .85}
        entry = {"name": m["name"], "doubleSided": m["foliage"], "pbrMetallicRoughness": pbr}
        if m.get("arm"):
            pbr["metallicRoughnessTexture"] = texture(m["arm"])
        if m.get("normal"):
            entry["normalTexture"] = texture(m["normal"])
        if m["cutout"]:
            entry.update(alphaMode="MASK", alphaCutoff=.4)
        entry["extras"] = {"foliage": m["foliage"]}
        out_materials.append(entry)
    blob.extend(bytes(-len(blob) % 4))
    gltf = {"asset": {"version": "2.0", "generator": "gam3stack world-compiler"}, "extensionsUsed": ["KHR_mesh_quantization"],
            "extensionsRequired": ["KHR_mesh_quantization"], "scene": 0, "scenes": [{"nodes": list(range(len(nodes)))}],
            "nodes": nodes, "meshes": meshes, "materials": out_materials, "images": [{"uri": u} for u in images], "textures": textures,
            "samplers": [{"magFilter": 9729, "minFilter": 9987}], "buffers": [{"byteLength": len(blob)}], "bufferViews": views, "accessors": accessors}
    head = json.dumps(gltf, separators=(",", ":")).encode(); head += b" " * (-len(head) % 4)
    path.write_bytes(struct.pack("<4sIIII", b"glTF", 2, 28 + len(head) + len(blob), len(head), 0x4E4F534A) + head
                     + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))


# ---------- one asset ----------
def prepare(source, output, name, spec):
    folder = source / "models" / spec["id"]
    gltf, variants = read_model(folder)
    kind, budgets = spec["kind"], spec["lods"]
    if spec.get("split"):
        variants = [piece for v in variants for piece in split_rows(v)]
    if "pick" in spec:
        variants = [variants[i] for i in spec["pick"]]
    elif not spec.get("patch"):
        variants = sorted(variants, key=lambda v: -sum(np.ptp(p["pos"][:, 1]) for p in v["parts"]))[:spec.get("variants", 3)]
    textures = output / "textures"
    textures.mkdir(parents=True, exist_ok=True)

    def uri(ref):
        return folder / gltf["images"][gltf["textures"][ref["index"]]["source"]]["uri"]

    opacity = {f.stem[len(spec["id"]) + 1:].replace("alpha", "").strip("_"): f for f in (folder / "textures").glob(f"{spec['id']}_*alpha.png")}

    def opacity_for(label):
        found = next((f for part, f in opacity.items() if part and part.rstrip("s") in label), opacity.get(""))
        return load_image(found)[..., 0] if found else None

    materials = []
    for m in gltf["materials"]:
        label = m["name"].lower()
        foliage = kind == "plant" or m.get("alphaMode", "OPAQUE") != "OPAQUE" or any(w in label for w in ("leaf", "leaves", "twig"))
        color = uri(m["pbrMetallicRoughness"]["baseColorTexture"])
        entry = {"name": f"{name}_{m['name']}", "foliage": foliage, "cutout": False, "source": color}
        alpha = opacity_for(m["name"].lower().replace(spec["id"], "")) if foliage else None
        entry["alpha"] = alpha
        if alpha is not None:
            rgba = load_image(color); rgba[..., 3] = alpha
            entry["color"] = f"textures/{color.stem}_rgba.png"; entry["cutout"] = True
            save_image(output / entry["color"], rgba)
        else:
            entry["color"] = f"textures/{color.name}"; shutil.copyfile(color, output / entry["color"])
        if not foliage or kind == "plant":
            for role, ref in (("normal", m.get("normalTexture")), ("arm", m["pbrMetallicRoughness"].get("metallicRoughnessTexture"))):
                if ref and not (kind == "plant" and role == "arm"):
                    file = uri(ref); entry[role] = f"textures/{file.name}"; shutil.copyfile(file, output / entry[role])
        materials.append(entry)

    # Plant every variant at its own foot.
    for v in variants:
        pos = np.concatenate([p["pos"] for p in v["parts"]])
        height = np.ptp(pos[:, 1])
        foot = pos[pos[:, 1] < pos[:, 1].min() + max(.06 * height, .02)] if kind in ("tree", "plant") else pos
        shift = np.array([(foot[:, 0].min() + foot[:, 0].max()) / 2, 0 if kind in ("tree", "plant") else pos[:, 1].min(), (foot[:, 2].min() + foot[:, 2].max()) / 2])
        for p in v["parts"]:
            p["pos"] = p["pos"] - shift

    levels, info = {}, []
    if spec.get("patch"):
        patch = spec["patch"]
        for vi in range(3):
            for li, (segments, keep, widen) in enumerate(((3, 1, 1), (1, .45, 1.5), (1, .16, 2.6))):
                turf = grass_patch(variants, patch["sizeM"], patch["clumps"], segments, keep * patch.get("keep", 1), widen, 100 + vi)
                levels[f"v{vi}_l{li}"] = [turf]
        budgets = [0, 0, 0]
        count = 3
    else:
        count = len(variants)
        twigs = {}
        if kind == "tree":
            for mi, m in enumerate(materials):
                if not m["foliage"]:
                    continue
                owners = [(vi, p) for vi, v in enumerate(variants) for p in v["parts"] if p["mat"] == mi and len(p["tri"]) > 200000]
                sets = [(vi, p, find_twigs(p)) for vi, p in owners]
                sets = [s for s in sets if s[2]]
                heavy = [np.mean([l for _, l in g]) for _, _, g in sets]
                if sets and len(sets) == len(owners) and min(heavy) > 600:
                    atlas = f"textures/{name}_twigs.png"
                    placed = twig_cards([(p, g) for _, p, g in sets], load_image(m["source"]), m["alpha"], output / atlas)
                    m.update(color=atlas, cutout=True)
                    for (vi, p, g), cards in zip(sets, placed):
                        twigs[vi, mi] = cards
                        print(f"  {name} v{vi}: {sum(len(c[1]) for c in cards)} twigs from {len(cards)} drawings")
        for vi, v in enumerate(variants):
            pos = np.concatenate([p["pos"] for p in v["parts"]])
            leafy = [p for p in v["parts"] if materials[p["mat"]]["foliage"]]
            crown = np.concatenate([p["pos"] for p in leafy]) if leafy else pos
            center = np.array([np.median(crown[:, 0]), crown[:, 1].min() + .38 * np.ptp(crown[:, 1]), np.median(crown[:, 2])])
            EXTENT[:] = np.maximum(np.percentile(np.abs(crown - center), 95, axis=0), .05)
            for li, budget in enumerate(budgets):
                parts = []
                hard = [p for p in v["parts"] if not materials[p["mat"]]["foliage"]]
                hard_total = sum(len(p["tri"]) for p in hard) or 1
                hard_budget = budget if not leafy or kind != "tree" else int(budget * (.32, .3, .3)[li])
                for p in v["parts"]:
                    if kind != "tree":
                        total = sum(len(q["tri"]) for q in v["parts"])
                        room = max(24, int(budget * len(p["tri"]) / total))
                        leaves = components(p).max() + 1 if kind == "plant" and li else 0
                        if leaves > 40 and len(p["tri"]) > room:
                            keep = min(1, room / (2 * leaves))
                            parts.append(ribbons(p, 1, keep, min(keep ** -.5, 2.4)))
                        else:
                            parts.append(decimate(p, room))
                    elif not materials[p["mat"]]["foliage"]:
                        share = math.sqrt(len(p["tri"])) / sum(math.sqrt(len(q["tri"])) for q in hard)
                        parts.append(solid(p, max(60, int(hard_budget * share))))
                    elif (vi, p["mat"]) in twigs:
                        keep, widen, crossed = ((1, 1.0, True), (.85, 1.1, True), (.7, 1.25, False))[li]
                        copies = sum(len(c[1]) for c in twigs[vi, p["mat"]])
                        room = min(1, budget * .68 / (copies * (8, 8, 2)[li]))
                        if room < keep:
                            keep, widen = room, min(room ** -.5, 2.1)
                        parts.append(place_cards(twigs[vi, p["mat"]], center, keep, widen, crossed, p["mat"], li == 2))
                    else:
                        leaves = components(p).max() + 1
                        share = len(p["tri"]) / sum(len(q["tri"]) for q in leafy)
                        segments = 2 if li == 0 and leaves * 4 < budget * share * .7 else 1
                        room = (budget - (hard_budget if hard else 0)) * share / (2 * segments)
                        keep = min(1, room / leaves)
                        parts.append(ribbons(p, segments, keep, min(keep ** -.5, 2.6), center))
                levels[f"v{vi}_l{li}"] = [p for p in parts if len(p["tri"])]
    used = sorted({p["mat"] for parts in levels.values() for p in parts})
    remap = {m: i for i, m in enumerate(used)}
    for parts in levels.values():
        for p in parts:
            p["mat"] = remap[p["mat"]]
    done = set()
    for parts in levels.values():
        for p in parts:
            if id(p) not in done:
                done.add(id(p))
    write_glb(output / f"{name}.glb", name, levels, [materials[m] for m in used])
    for vi in range(count):
        pos = np.concatenate([p["pos"] for p in levels[f"v{vi}_l0"]])
        info.append({"height": round(float(pos[:, 1].max()), 3), "radius": round(float(np.linalg.norm(pos[:, [0, 2]], axis=1).max()), 3),
                     "tris": [sum(len(p["tri"]) for p in levels[f"v{vi}_l{li}"]) for li in range(len(budgets))]})
    (output / f"{name}.json").write_text(json.dumps({"name": name, "source": spec["id"], "kind": kind, "file": f"{name}.glb", "variants": info}, indent=1))
    print(f"READY {name}: " + ", ".join(f"{v['height']} m {v['tris']}" for v in info), flush=True)


if __name__ == "__main__":
    source, output, name = sys.argv[sys.argv.index("--") + 1:]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    spec = json.loads((HERE.parent / "art/art.json").read_text())["models"][name]
    prepare(Path(source), Path(output), name, spec)
