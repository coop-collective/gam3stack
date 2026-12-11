"""A 16 km world streamed in tiers: the Three.js adapter's default windows around a moving camera.

Numbers are the adapter defaults (ravine.mjs: nearRadius 1, farRadius 4; horizon.mjs: horizonRadius 6 pages,
Chebyshev squares) and the seed-42 16 km pack in skills/vast-world-generation/references/dense-ravine.md:
16,384 cells, 176.3 million fine placements, 1,024 horizon pages, 58,859 skyline stands.
"""
import math
from kit import *

SECONDS = 8.0
WORLD = 16384            # m
CELL = 128               # m, terrain cell
PAGE = 512               # m, horizon page = 4 x 4 cells
NEAR, FAR, HORIZON = 1, 4, 6   # fine cells, medium cells, horizon pages (Chebyshev radius)

MAP = (20, 74, 296)      # x0, y0, size: the whole world, 32 x 32 pages
ZOOM = (332, 74, 296)    # a fixed 24 x 24 cell window that the camera crosses
ZCELLS = 24
ZCENTER = (0, 256)       # world metres at the zoom window's centre

C_FINE, C_MED, C_HOR, C_SKY = GOOD, WARN, BLUE, VIOLET


def cam(t):
    """Camera position in world metres on a closed loop; also its heading."""
    a = 2 * math.pi * t / SECONDS
    x, z = 1100 * math.sin(a), 820 * math.sin(2 * a) + 256
    dx, dz = 1100 * math.cos(a), 1640 * math.cos(2 * a)
    return x, z, math.atan2(dz, dx)


def cell_of(t):
    x, z, _ = cam(t % SECONDS)
    return math.floor(x / CELL), math.floor(z / CELL)


def page_of(t):
    cx, cz = cell_of(t)
    return cx // 4, cz // 4


def tier(cx, cz, t):
    """0 fine, 1 medium, 2 horizon child, 3 skyline for the cell (cx, cz) at time t."""
    x, z = cell_of(t)
    d = max(abs(cx - x), abs(cz - z))
    if d <= NEAR: return 0
    if d <= FAR: return 1
    px, pz = page_of(t)
    if max(abs(cx // 4 - px), abs(cz // 4 - pz)) <= HORIZON: return 2
    return 3


def age(cx, cz, t):
    """Frames since the cell last moved to a nearer tier (0..6), for a short highlight."""
    now = tier(cx, cz, t)
    for k in range(1, 7):
        if tier(cx, cz, t - k / FPS) > now: return k
    return 7


def tint(c, k):      # tier colour as a flat fill on the panel
    return mix(c, PANEL, k)


def draw_map(d, t):
    x0, y0, size = MAP
    n = WORLD // PAGE
    ps = size / n
    rect(d, x0 - 1, y0 - 1, x0 + size + 1, y0 + size + 1, fill=tint(C_SKY, .78), outline=LINE)
    px, pz = page_of(t)
    half = n // 2

    def to_px(mx, mz):   # world metres -> map pixels (+z up)
        return x0 + (mx / WORLD + .5) * size, y0 + (.5 - mz / WORLD) * size

    # horizon window: 13 x 13 pages
    hx0, hz1 = to_px((px - HORIZON) * PAGE, (pz + HORIZON + 1) * PAGE)
    hx1, hz0 = to_px((px + HORIZON + 1) * PAGE, (pz - HORIZON) * PAGE)
    rect(d, hx0, hz1, hx1, hz0, fill=tint(C_HOR, .55))
    for i in range(n + 1):   # page grid
        line(d, [(x0 + i * ps, y0), (x0 + i * ps, y0 + size)], mix(PANEL, BG, .3), 1)
        line(d, [(x0, y0 + i * ps), (x0 + size, y0 + i * ps)], mix(PANEL, BG, .3), 1)
    cx, cz = cell_of(t)
    for r, col in ((FAR, C_MED), (NEAR, C_FINE)):
        a0, b1 = to_px((cx - r) * CELL, (cz + r + 1) * CELL)
        a1, b0 = to_px((cx + r + 1) * CELL, (cz - r) * CELL)
        rect(d, a0, b1, a1, b0, fill=col)
    # zoom window outline
    zx, zz = ZCENTER
    zh = ZCELLS * CELL / 2
    a0, b1 = to_px(zx - zh, zz + zh)
    a1, b0 = to_px(zx + zh, zz - zh)
    rect(d, a0, b1, a1, b0, outline=TEXT, width=1)
    text(d, x0 + 6, y0 + 5, "skyline", 12, mix(C_SKY, TEXT, .3), "bold")
    text(d, hx0 + 5, hz1 + 4, "horizon", 12, mix(C_HOR, TEXT, .4), "bold")
    text(d, x0, y0 + size + 8, "whole map · 16.4 km · 32 × 32 pages", 12, MUTED)


def draw_zoom(d, t):
    x0, y0, size = ZOOM
    cs = size / ZCELLS
    zx, zz = ZCENTER
    camx, camz, heading = cam(t)
    left, top = zx - ZCELLS * CELL / 2, zz + ZCELLS * CELL / 2   # world metres at the panel's top-left

    def to_px(mx, mz):
        return x0 + (mx - left) / CELL * cs, y0 + (top - mz) / CELL * cs

    rect(d, x0 - 1, y0 - 1, x0 + size + 1, y0 + size + 1, fill=PANEL, outline=LINE)
    c0x, c1x = math.floor(left / CELL), math.floor((left + ZCELLS * CELL) / CELL)
    c0z, c1z = math.floor((top - ZCELLS * CELL) / CELL), math.floor(top / CELL)
    fills = {0: tint(C_FINE, .55), 1: tint(C_MED, .62), 2: tint(C_HOR, .6), 3: tint(C_SKY, .78)}
    dots = {0: (C_FINE, 9, .9), 1: (mix(C_MED, TEXT, .2), 3, 1.2), 2: (mix(C_HOR, TEXT, .15), 1, 1.5), 3: (C_SKY, 0, 0)}
    clip = lambda v, lo, hi: max(lo, min(hi, v))
    for cz in range(c0z, c1z + 1):
        for cx in range(c0x, c1x + 1):
            k = tier(cx, cz, t)
            a0, b0 = to_px(cx * CELL, (cz + 1) * CELL)
            a1, b1 = to_px((cx + 1) * CELL, cz * CELL)
            ra0, rb0, ra1, rb1 = clip(a0, x0, x0 + size), clip(b0, y0, y0 + size), clip(a1, x0, x0 + size), clip(b1, y0, y0 + size)
            if ra1 - ra0 < 1.5 or rb1 - rb0 < 1.5: continue
            g = age(cx, cz, t)
            fill = mix(fills[k], TEXT, .35 * (1 - g / 7)) if g < 7 else fills[k]
            rect(d, ra0 + .5, rb0 + .5, ra1 - .5, rb1 - .5, fill=fill)
            col, count, rad = dots[k]
            r = rng(cx * 7919 + cz * 104729)
            for _ in range(count):
                px, py = a0 + r.uniform(.12, .88) * cs, b0 + r.uniform(.12, .88) * cs
                if x0 + rad < px < x0 + size - rad and y0 + rad < py < y0 + size - rad:
                    circle(d, px, py, rad, fill=col)
    # page borders (512 m)
    for pxm in range(math.floor(left / PAGE), math.floor((left + ZCELLS * CELL) / PAGE) + 1):
        a, _ = to_px(pxm * PAGE, 0)
        if x0 < a < x0 + size: line(d, [(a, y0), (a, y0 + size)], mix(BG, PANEL, .2), 2)
    for pzm in range(math.floor((top - ZCELLS * CELL) / PAGE), math.floor(top / PAGE) + 2):
        _, b = to_px(0, pzm * PAGE)
        if y0 < b < y0 + size: line(d, [(x0, b), (x0 + size, b)], mix(BG, PANEL, .2), 2)
    # camera
    cxp, cyp = to_px(camx, camz)
    pts = [(cxp + 9 * math.cos(heading), cyp - 9 * math.sin(heading)),
           (cxp + 6 * math.cos(heading + 2.5), cyp - 6 * math.sin(heading + 2.5)),
           (cxp + 6 * math.cos(heading - 2.5), cyp - 6 * math.sin(heading - 2.5))]
    d.polygon([(x * S, y * S) for x, y in pts], fill=TEXT, outline=BG)
    text(d, x0, y0 + size + 8, "3 km around the camera · 128 m cells, 512 m pages", 12, MUTED)


def draw_counts(d, t):
    x0, x1, y = 646, 784, 76
    px, pz = page_of(t)
    n = WORLD // PAGE
    hp = sum(1 for i in range(px - HORIZON, px + HORIZON + 1) for j in range(pz - HORIZON, pz + HORIZON + 1)
             if -n // 2 <= i < n // 2 and -n // 2 <= j < n // 2)
    text(d, x0, y, "AROUND THE CAMERA", 12, MUTED, "bold")
    y += 22
    rows = [(C_FINE, "fine cells", f"{(2 * NEAR + 1) ** 2}", "detailed placements"),
            (C_MED, "medium cells", f"{(2 * FAR + 1) ** 2 - (2 * NEAR + 1) ** 2}", "proxy foliage"),
            (C_HOR, "horizon pages", f"{hp}", "crowns + terrain"),
            (C_SKY, "skyline pages", f"{n * n - hp}", "ridgeline + stands")]
    for col, label, val, sub in rows:
        rect(d, x0, y + 3, x0 + 10, y + 13, fill=col, r=2)
        text(d, x0 + 16, y, label, 13, TEXT)
        text(d, x1, y, val, 13, col, "bold", "ra")
        text(d, x0 + 16, y + 17, sub, 12, MUTED)
        y += 40
    y += 4
    line(d, [(x0, y), (x1, y)], LINE, 1)
    y += 10
    text(d, x0, y, "WHOLE 16 KM PACK", 12, MUTED, "bold")
    y += 20
    for val, label in (("16,384", "cells"), ("176.3 M", "fine placements"), ("1,024", "horizon pages"),
                       ("58,859", "skyline stands")):
        text(d, x0, y, val, 13, TEXT, "bold")
        text(d, x0 + 62, y, label, 12, MUTED)
        y += 19


def scene(t):
    im, d = frame()
    title(d, "A 16 km world, streamed in tiers",
          "vast-world-generation · Three.js adapter defaults · seed-42 16 km pack")
    draw_map(d, t)
    draw_zoom(d, t)
    draw_counts(d, t)
    return im


def main():
    run(scene, "vast_world_tiers", SECONDS, colors=96)


if __name__ == "__main__":
    main()
