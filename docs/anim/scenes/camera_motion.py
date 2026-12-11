"""camera-motion: a locked camera shakes with every step; a dead zone with damping holds still and eases."""
import math
from kit import *

SECONDS = 8.0
SUB = 6                      # simulation substeps per output frame
HALF_LIFE = 0.14             # PositionHalfLife default in Gam3FollowCamera.h
ZONE_HX, ZONE_HY = 42, 30    # half size of the drawn dead zone, screen px
WINDOW = 4.0                 # seconds shown in the trace

def smooth(k):
    k = max(0.0, min(1.0, k)); return k * k * (3 - 2 * k)

# Shuffles while standing: (start, duration, dx)
SHUFFLES = [(0.3, .22, 14), (0.75, .22, -8), (1.25, .22, 10),
            (3.95, .22, -11), (4.4, .22, 5),
            (7.0, .22, 7), (7.45, .22, -7)]
WALKS = [(1.75, 3.6, 180), (5.0, 6.85, -190)]

def target(t):
    """Target position (world x, bob y) at time t in the 8 s loop."""
    t %= SECONDS
    x, y = 0.0, 0.0
    for s, dur, dx in SHUFFLES:
        k = (t - s) / dur
        x += dx * smooth(k)
        if 0 < k < 1: y -= 4 * math.sin(math.pi * k)
    for a, b, dx in WALKS:
        k = (t - a) / (b - a)
        if k <= 0: continue
        if k >= 1: x += dx; continue
        # stride surge: speed pulses with each footfall, plus a bob
        u = smooth(k)
        steps = (b - a) * 2.6
        x += dx * (u + 0.012 * math.sin(2 * math.pi * steps * k) * math.sin(math.pi * k))
        y -= 5 * abs(math.sin(math.pi * steps * k)) * math.sin(math.pi * k) ** .3
    total = sum(dx for *_, dx in SHUFFLES) + sum(dx for *_, dx in WALKS)
    x -= total * (t / SECONDS)          # keep the loop closed
    return x, y

def simulate():
    """Per output frame: (target, locked cam, dead-zone cam) for one loop, after a warm-up loop."""
    n = int(SECONDS * FPS)
    dt = 1.0 / (FPS * SUB)
    alpha = -math.expm1(-math.log(2) * dt / HALF_LIFE)
    cam = [0.0, 0.0]
    out = []
    for loop in range(2):
        for i in range(n):
            for s in range(SUB):
                t = (i + s / SUB) / FPS
                tx, ty = target(t)
                for axis, off, hz in ((0, tx - cam[0], ZONE_HX), (1, ty - cam[1], ZONE_HY)):
                    shift = off - max(-hz, min(hz, off))
                    cam[axis] += shift * alpha
            if loop == 1:
                tx, ty = target(i / FPS)
                out.append(((tx, ty), (tx, ty), tuple(cam)))
    return out

SIM = simulate()
N = len(SIM)

def speeds(idx):
    """Camera movement per frame (px) for each lane at frame idx."""
    a, b = SIM[idx], SIM[idx - 1]
    lock = math.hypot(a[1][0] - b[1][0], a[1][1] - b[1][1])
    zone = math.hypot(a[2][0] - b[2][0], a[2][1] - b[2][1])
    return lock, zone

SPD = [speeds(i) for i in range(N)]

TREES = [(-330 + i * 58, rng(7).random()) for i in range(22)]
TREES = [(x, rng(100 + i).random()) for i, (x, _) in enumerate(TREES)]

def viewport(d, box, cam, tgt, zone, moving):
    x0, y0, x1, y1 = box
    sky = (18, 25, 35)
    rect(d, *box, fill=sky, r=6)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2 + 6
    gy = y0 + 112 - cam[1]
    # ground
    rect(d, x0, gy, x1, y1, fill=(40, 52, 44))
    line(d, [(x0, gy), (x1, gy)], mix(GRASS, sky, .3), 2)
    for wx, r in TREES:
        sx = cx + wx - cam[0]
        if sx < x0 - 20 or sx > x1 + 20: continue
        h = 22 + 22 * r
        rect(d, sx - 2, gy - h * .45, sx + 2, gy, fill=EARTH)
        circle(d, sx, gy - h * .55, 6 + 6 * r, fill=mix(GRASS, sky, .35))
    # dead zone
    if zone:
        col = GOOD if moving else mix(GOOD, PANEL, .35)
        zy = y0 + 112 - 17
        rect(d, cx - ZONE_HX, zy - ZONE_HY, cx + ZONE_HX, zy + ZONE_HY, outline=col, width=2, r=3)
        text(d, cx - ZONE_HX, zy - ZONE_HY - 5, "DeadZone", 12, col, "mono", "ld")
    # target
    px = cx + tgt[0] - cam[0]
    py = gy + tgt[1]
    rect(d, px - 8, py - 34, px + 8, py, fill=BLUE, r=8)
    rect(d, px - 1, py - 28, px + 7, py - 22, fill=mix(BLUE, BG, .55), r=2)

def trace(d, box, lane, idx, col):
    x0, y0, x1, y1 = box
    rect(d, *box, fill=(16, 20, 26), outline=LINE, r=6)
    text(d, x0 + 10, y0 + 8, "camera movement per frame", 12, MUTED, "sans", "la")
    base = y1 - 10
    line(d, [(x0 + 8, base), (x1 - 8, base)], LINE, 1)
    pts = []
    for k in range(N):
        x = x0 + 8 + (x1 - x0 - 16) * k / (N - 1)
        pts.append((x, base - min(SPD[k][lane], 14) * 3.2))
    line(d, pts, mix(col, (16, 20, 26), .7), 1.5)
    line(d, pts[:idx + 1], col, 2) if idx > 0 else None
    circle(d, pts[idx][0], pts[idx][1], 3, fill=col)

def scene(t):
    idx = int(round(t * FPS)) % N
    tgt, lock_cam, zone_cam = SIM[idx]
    im, d = frame()
    title(d, "A follow camera that does not shake on every step", "camera-motion · AGam3FollowCamera")
    a, b = split(d, "Camera locked to the target", "Dead zone, then damped follow")
    moving = SPD[idx][1] > 0.15
    for box, cam, zone, lane, col in ((a, lock_cam, False, 0, BAD), (b, zone_cam, True, 1, GOOD)):
        x0, y0, x1, y1 = box
        vb = (x0 + 12, y0 + 42, x1 - 12, y0 + 194)
        sub, sd = frame(PANEL)
        viewport(sd, vb, cam, tgt, zone, zone and moving)
        mask = Image.new("L", im.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle(sc(*vb), radius=6 * S, fill=255)
        im.paste(sub, (0, 0), mask)
        rect(d, *vb, outline=LINE, r=6)
        trace(d, (x0 + 12, y0 + 204, x1 - 12, y1 - 12), lane, idx, col)
    # right panel note
    x0, y0, x1, y1 = b
    note = "eased by PositionHalfLife" if moving else "still while inside the zone"
    text(d, x1 - 20, y0 + 22, note, 12, GOOD if moving else MUTED, "sans", "rm")
    x0, y0, x1, y1 = a
    if SPD[idx][0] > 0.15:
        text(d, x1 - 20, y0 + 22, "every step moves the view", 12, BAD, "sans", "rm")
    return im

def main():
    run(scene, "camera_motion", SECONDS, colors=48)

if __name__ == "__main__":
    main()
