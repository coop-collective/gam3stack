"""Bake a tile of fractured cliff beds and lichen from registered Poly Haven PBR scans."""

import math

import numpy as np
from PIL import Image


def smoothstep(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, weight):
    return a + (b - a) * weight


def noise(lattice, u, v):
    rows, cols = lattice.shape
    x, y = u * cols, v * rows
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    tx, ty = smoothstep(0, 1, x - i), smoothstep(0, 1, y - j)
    top = mix(lattice[j % rows, i % cols], lattice[j % rows, (i + 1) % cols], tx)
    bottom = mix(lattice[(j + 1) % rows, i % cols], lattice[(j + 1) % rows, (i + 1) % cols], tx)
    return mix(top, bottom, ty)


def read_maps(paths):
    maps = {}
    for role, path in paths.items():
        with Image.open(path) as image:
            pixels = np.asarray(image.convert("RGB"), dtype=np.float32) / 255
        maps[role] = 2 * pixels - 1 if role == "normal" else pixels
    return maps


def mineral_color(rgb, chroma):
    # Preserve the scanned fractures and a portion of the mineral staining.
    luma = (rgb[..., 0] * .2126 + rgb[..., 1] * .7152 + rgb[..., 2] * .0722)[..., None]
    return (luma - .34) * 1.32 + .303 + (rgb - luma) * chroma


def fracture_field(u, v, grids, sites):
    """Return joint opening and eroded wall masks, periodic on the 32 m tile."""
    rows, cols = sites.shape[:2]
    x = (cols * (u + .055 * np.sin(math.tau * (v + u))) + .34 * noise(grids[1], u, v)
         + .21 * noise(grids[3], u, v) + .055 * noise(grids[4], u + .17, v))
    y = (rows * (v + .055 * np.sin(math.tau * (u + .12))) + .34 * noise(grids[0], u + .23, v)
         + .20 * noise(grids[3], u + .33, v + .13) + .045 * noise(grids[4], u, v + .07))
    ix, iy = np.floor(x).astype(int), np.floor(y).astype(int)
    # Track the nearest two rock blocks. Distance to their bisector measures
    # position across a joint, regardless of how far apart its blocks lie.
    near_sq = np.full(x.shape, np.inf)
    far_sq = np.full_like(near_sq, np.inf)
    near = np.zeros((*x.shape, 3))
    far = np.zeros_like(near)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            jitter = sites[(iy + dy) % rows, (ix + dx) % cols]
            px = ix + dx + .15 + .7 * jitter[..., 0]
            py = iy + dy + .15 + .7 * jitter[..., 1]
            block = np.stack((px, py, jitter[..., 2]), axis=-1)
            distance_sq = (px - x) ** 2 + (py - y) ** 2
            closer = distance_sq < near_sq
            runner_up = distance_sq < far_sq
            far = np.where(closer[..., None], near, np.where(runner_up[..., None], block, far))
            far_sq = np.where(closer, near_sq, np.where(runner_up, distance_sq, far_sq))
            near = np.where(closer[..., None], block, near)
            near_sq = np.minimum(near_sq, distance_sq)

    separation = np.maximum(.1, np.hypot(near[..., 0] - far[..., 0], near[..., 1] - far[..., 1]))
    distance = (far_sq - near_sq) / (2 * separation)
    variation = .55 * (near[..., 2] + far[..., 2]) * .5 + .45 * noise(grids[2], u + .53, v + .19)
    wear = smoothstep(.27, .67, variation)
    # Favor joints that cut across the scanned bedding. Cross-joints fade in
    # sheltered patches and have a different bevel width on either side.
    cross_bed = np.abs(near[..., 0] - far[..., 0]) / separation
    exposure = smoothstep(.26, .56, noise(grids[2], u + .08, v + .28))
    wear *= (.20 + .80 * smoothstep(.16, .72, cross_bed)) * (.44 + .56 * exposure)
    fissure = (1 - smoothstep(.003, .033, distance)) * wear
    bevel = (1 - smoothstep(.005, .075 + .075 * near[..., 2], distance)) * wear
    return fissure, bevel


def bake_strata(rock_paths, lichen_paths, output, size, sample):
    """Write a seamless 32 m tile with the same UVs and masks in all three channels."""
    rock, lichen = read_maps(rock_paths), read_maps(lichen_paths)
    rng = np.random.default_rng(8195)
    grids = [rng.random((n, n), dtype=np.float32) for n in (3, 5, 9, 19, 41)]
    sites = rng.random((13, 8, 3), dtype=np.float32)
    texels = (np.arange(size, dtype=np.float32) + .5) / size
    u = texels[None, :]
    result = {role: np.empty((size, size, 3), np.uint8) for role in rock}
    for row in range(0, size, 64):
        rows = slice(row, row + 64)
        v = texels[rows, None]
        # One halo row on each side keeps the central-difference normals continuous between strips.
        padded_v = (np.arange(row - 1, min(row + 64, size) + 1)[:, None] + .5) / size
        slit, bevel = fracture_field(u, padded_v, grids, sites)
        relief = -.17 * bevel - .034 * slit
        spacing = 32 / size
        bump_x = -(np.roll(relief[1:-1], -1, axis=1) - np.roll(relief[1:-1], 1, axis=1)) / (2 * spacing)
        bump_y = (relief[2:] - relief[:-2]) / (2 * spacing)
        slit, bevel = slit[1:-1], bevel[1:-1]
        fine = noise(grids[3], u, v)
        faults = (.58 * noise(grids[0], u, v) + .24 * noise(grids[1], u, v)
                  + .20 * noise(grids[3], u + .33, v + .13) + .045 * noise(grids[4], u, v + .07) + .05 * fine)
        fault_weight = smoothstep(.48, .62, faults)[..., None]

        # Both projections wrap at the tile boundary. Sloping beds cross the main bedding
        # at atan(1/2), with a shallow periodic deformation along their strike.
        t = math.tau
        crease = .09 * np.sin(t * (u + .09)) + .035 * np.sin(t * (u + v + .26))
        dv = .035 * t * np.cos(t * (u + v + .26))
        du = .09 * t * np.cos(t * (u + .09)) + dv
        beds = (2 * u + .10, 2 * v + .42 + crease)
        sloping = (2 * u + v + .62, -u + 2 * v + .95 - .5 * crease)
        colonies = (5 * u + .28, 5 * v + .17)
        colony_rgb = sample(lichen["color"], *colonies)
        colony_luma = colony_rgb[..., 0] * .21 + colony_rgb[..., 1] * .72 + colony_rgb[..., 2] * .07
        moisture = (.47 * noise(grids[1], u + .24, v + .34) + .28 * noise(grids[2], u + .38, v + .13)
                    + .20 * fine + .05 * noise(grids[4], u, v))
        coverage = (smoothstep(.45, .68, moisture) * smoothstep(.15, .35, colony_luma))[..., None]

        for role in rock:
            a, b = sample(rock[role], *beds), sample(rock[role], *sloping)
            if role == "color":
                a, b = mineral_color(a, .42), mineral_color(b, .33)
                colony = (colony_luma[..., None] - .27) * .79 + np.array([.245, .277, .173])
            else:
                colony = sample(lichen[role], *colonies)
            if role == "normal":
                # Transform the captured slopes with each UV Jacobian. OpenGL's +Y
                # tangent points opposite to image rows. Preserve the scan's physical relief.
                ax, ay = a[..., 0].copy(), a[..., 1].copy()
                bx, by = b[..., 0].copy(), b[..., 1].copy()
                a[..., 0], a[..., 1] = ax - ay * du / 2, ay * (2 + dv) / 2
                b[..., 0] = (2 * bx + (1 + .5 * du) * by) / math.sqrt(5)
                b[..., 1] = (-bx + (2 - .5 * dv) * by) / math.sqrt(5)
            pixels = mix(mix(a, b, fault_weight), colony, coverage)
            if role == "color":
                pixels *= (1 - .50 * slit - .20 * bevel)[..., None]
            elif role == "orm":
                pixels[..., 0] *= 1 - .61 * bevel
                pixels[..., 1] = np.maximum(.83 + .10 * bevel, pixels[..., 1])
                pixels[..., 2] = 0
            elif role == "normal":
                pixels[..., :2] *= .96
                pixels[..., 0] += .85 * bump_x * pixels[..., 2]
                pixels[..., 1] += .85 * bump_y * pixels[..., 2]
                pixels = .5 + .5 * pixels / np.maximum(np.linalg.norm(pixels, axis=2, keepdims=True), .0001)
            result[role][rows] = (np.clip(pixels, 0, 1) * 255 + .5).astype(np.uint8)
    for role, pixels in result.items():
        Image.fromarray(pixels).save(output / f"{role}.jpg", quality=92, subsampling=0)
