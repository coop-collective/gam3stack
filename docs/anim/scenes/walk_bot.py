"""walk-bot: seeded blind runs find a hole in the floor collision; the failing seed replays the same path with a picture."""
import math
from kit import *

SECONDS = 7.0
LV = (16, 78, 784, 238)                 # level panel
G = 186                                 # ground top
KILLZ = 224
HOLE = (300, 340)                       # floor drawn, no collision
RAMP = (470, 550)
PLAT = 150                              # plateau top
STEP = 660

def ground(x):
    if x < RAMP[0]: return G
    if x < RAMP[1]: return G + (PLAT - G) * (x - RAMP[0]) / (RAMP[1] - RAMP[0])
    if x < STEP: return PLAT
    return G

# Wander paths per seed: (x0, x1, jump). All start at the PlayerStart (x=60).
PATHS = {
    1: [(60, 250, False), (250, 110, False), (110, 230, True), (230, 170, False)],
    2: [(60, 270, False), (270, 370, True), (370, 540, False), (540, 400, False)],
    3: [(60, 180, True), (180, 120, False), (120, 275, False), (275, 365, True), (365, 640, False), (640, 715, False)],
    4: [(60, 180, False), (180, 135, False), (135, 318, False)],
}
SEED_T = {1: (0.25, 0.95), 2: (0.95, 1.65), 3: (1.65, 2.35), 4: (2.35, 2.95)}
FALL4 = (2.95, 3.2)
REPLAY = (3.85, 5.55)
REPLAY_FALL = (5.55, 5.95)
FADE = (6.6, 7.0)

def at(path, u):
    """Position (x, bottom y) along a segment path, u in 0..1 by distance."""
    total = sum(abs(b - a) for a, b, _ in path)
    dist = max(0.0, min(1.0, u)) * total
    for a, b, j in path:
        L = abs(b - a)
        if dist <= L or (a, b, j) == path[-1]:
            k = dist / L if L else 1.0
            x = a + (b - a) * min(1.0, k)
            y = ground(x) - (46 * math.sin(math.pi * min(1.0, k)) if j else 0)
            return x, y
        dist -= L
    return path[-1][1], ground(path[-1][1])

def trail(path, u=1.0, n=120, lift=15):
    return [(x, y - lift) for x, y in (at(path, u * i / n) for i in range(n + 1))]

def pawn(d, x, y, col, alpha=1.0):
    c = mix(PANEL, col, alpha)
    rect(d, x - 7, y - 30, x + 7, y, fill=c, r=7)
    rect(d, x - 1, y - 25, x + 6, y - 20, fill=mix(c, BG, .55), r=2)

def dashed(d, pts, col, width=1.5, on=5, off=4):
    acc, draw = 0.0, True
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        seg = math.hypot(x1 - x0, y1 - y0)
        if draw: line(d, [(x0, y0), (x1, y1)], col, width)
        acc += seg
        if acc > (on if draw else off): acc, draw = 0.0, not draw

def level(d, reveal):
    rect(d, *LV, fill=PANEL, outline=LINE, r=10)
    floor_col = (58, 66, 78)
    top = (84, 94, 108)
    # KillZ
    dashed(d, [(30, KILLZ), (770, KILLZ)], mix(BAD, PANEL, .45), 1, 6, 6)
    text(d, 766, KILLZ - 4, "KillZ", 12, mix(BAD, PANEL, .2), "sans", "rb")
    # floors
    def slab(x0, x1, y):
        rect(d, x0, y, x1, KILLZ - 6, fill=floor_col)
        line(d, [(x0, y), (x1, y)], top, 2)
    slab(30, HOLE[0], G)
    slab(HOLE[1], RAMP[0], G)
    d.polygon([(RAMP[0] * S, G * S), (RAMP[1] * S, PLAT * S), (RAMP[1] * S, (KILLZ - 6) * S), (RAMP[0] * S, (KILLZ - 6) * S)], fill=floor_col)
    line(d, [(RAMP[0], G), (RAMP[1], PLAT)], top, 2)
    slab(RAMP[1], STEP, PLAT)
    slab(STEP, 730, G)
    # hole: looks like floor until the bot falls through it
    hc = mix(floor_col, PANEL, reveal * .85)
    rect(d, HOLE[0], G, HOLE[1], KILLZ - 6, fill=hc)
    line(d, [(HOLE[0], G), (HOLE[1], G)], mix(top, BAD, reveal), 2)
    if reveal > 0:
        rect(d, HOLE[0], G - 1, HOLE[1], KILLZ - 6, outline=mix(PANEL, BAD, reveal), width=1)
        line(d, [((HOLE[0] + HOLE[1]) / 2, G - 42), ((HOLE[0] + HOLE[1]) / 2, G - 6)], mix(PANEL, BAD, reveal * .7), 1)
    # PlayerStart
    text(d, 60, G + 15, "start", 12, MUTED, "sans", "mm")

def picture(d, box, k):
    """The replay's incident picture: the player's view as the pawn drops through the floor."""
    x0, y0, x1, y1 = box
    rect(d, *box, fill=(10, 12, 16), outline=LINE, r=8)
    text(d, (x0 + x1) / 2, y0 + 14, "--replay picture", 12, MUTED, "sans", "mm")
    px0, py0, px1, py1 = x0 + 10, y0 + 26, x1 - 10, y1 - 28
    if k <= 0:
        rect(d, px0, py0, px1, py1, outline=LINE, r=4)
        text(d, (px0 + px1) / 2, (py0 + py1) / 2, "one per incident", 12, mix(MUTED, BG, .3), "sans", "mm")
        return
    sky = mix((10, 12, 16), mix(SKY, PANEL, .55), k)
    rect(d, px0, py0, px1, py1, fill=sky, r=4)
    hz = py0 + (py1 - py0) * .42
    cx = (px0 + px1) / 2
    fl = mix(sky, (70, 78, 90), k)
    d.polygon([(px0 * S, py1 * S), (px1 * S, py1 * S), ((cx + 46) * S, hz * S), ((cx - 46) * S, hz * S)], fill=fl)
    hole = mix(fl, (8, 9, 12), k)
    d.polygon([((cx - 34) * S, (py1 - 6) * S), ((cx + 34) * S, (py1 - 6) * S), ((cx + 20) * S, (hz + 14) * S), ((cx - 20) * S, (hz + 14) * S)], fill=hole)
    # pawn half under the floor
    pc = mix(hole, BLUE, k)
    rect(d, cx - 7, py1 - 34, cx + 7, py1 - 6, fill=pc, r=6)
    d.polygon([((cx - 34) * S, (py1 - 6) * S), ((cx + 34) * S, (py1 - 6) * S), ((cx + 34) * S, py1 * S), ((cx - 34) * S, py1 * S)], fill=fl)
    rect(d, px0, py0, px1, py1, outline=mix(LINE, BAD, k), width=2, r=4)
    text(d, (x0 + x1) / 2, y1 - 14, "walk_00_fell.png", 12, mix(BG, TEXT, k), "mono", "mm")

def fixtures(d, box):
    x0, y0, x1, y1 = box
    rect(d, *box, fill=PANEL, outline=LINE, r=8)
    text(d, (x0 + x1) / 2, y0 + 14, "then pin it as a test", 12, MUTED, "sans", "mm")
    # slope fixture
    bx, by = x0 + 14, y0 + 74
    d.polygon([(bx * S, by * S), ((bx + 46) * S, (by - 30) * S), ((bx + 46) * S, by * S)], fill=(70, 78, 90))
    line(d, [(bx, by), (bx + 46, by - 30)], GOOD, 2)
    text(d, bx + 23, by + 12, "slope", 12, TEXT, "sans", "mm")
    # thin wall fixture
    wx = x1 - 38
    line(d, [(wx - 26, by), (wx + 26, by)], (84, 94, 108), 2)
    rect(d, wx - 1.5, by - 34, wx + 1.5, by, fill=GOOD)
    rect(d, wx - 16, by - 20, wx - 6, by, fill=BLUE, r=5)
    text(d, wx, by + 12, "thin-wall", 12, TEXT, "sans", "mm")
    text(d, (x0 + x1) / 2, y1 - 14, "movement-fixtures", 12, GOOD, "mono", "mm")

LINES = [
    ("$ for s in 1 2 3 4; do ue_walk.mjs --seed $s; done", TEXT),
    ("GAM3WALK: ok mode=wander seed=1 game_s=600.0 … fell=0", GOOD),
    ("GAM3WALK: ok mode=wander seed=2 game_s=600.0 … fell=0", GOOD),
    ("GAM3WALK: ok mode=wander seed=3 game_s=600.0 … fell=0", GOOD),
    ("incident: fell at=(1240,-310,-420) t=212.40", BAD),
    ("GAM3WALK: FAILED mode=wander seed=4 … fell=1", BAD),
    ("$ ue_walk.mjs --seed 4 --replay", TEXT),
    ("same seed, same path → Saved/Screenshots/walk_00_fell.png", GOOD),
]
LINE_T = [0.05, 0.95, 1.65, 2.35, 3.2, 3.25, 3.55, 5.95]

def core(t):
    im, d = frame()
    title(d, "A bot finds where the character gets stuck or falls",
          "walk-bot · movement-fixtures · unreal-movement-qa")
    reveal = phase(t, 3.0, 3.25)
    level(d, reveal)

    blind = t < REPLAY[0] - 0.25
    # status pill and clock
    if t < 3.5:
        seed = max([s for s, (a, _) in SEED_T.items() if t >= a] or [1])
        pill(d, LV[0] + 12, LV[1] + 10, f"blind: no renderer, fixed step · seed {seed}", WARN)
        a, b = SEED_T[seed]
        game_s = (600.0 if seed < 4 else 212.4) * phase(t, a, b if seed < 4 else FALL4[1]) if t >= a else 0.0
        if t >= 0.25:
            text(d, LV[2] - 14, LV[1] + 21, f"game t = {game_s:5.1f} s", 13, MUTED, "mono", "rm")
    else:
        k = phase(t, 3.5, 3.8)
        pill(d, LV[0] + 12, LV[1] + 10, "replay · seed 4 · same path, to the centimetre", mix(PANEL, GOOD, k) if k < 1 else GOOD)

    # blind trails and pawns
    tf = 1 - phase(t, 3.35, 3.7)
    if tf > 0:
        for s, (a, b) in SEED_T.items():
            if t < a: continue
            u = (t - a) / (b - a)
            pts = trail(PATHS[s], min(1.0, u))
            col = mix(PANEL, BAD if s == 4 else BLUE, .45 * tf)
            if len(pts) > 1: line(d, pts, col, 1.5)
            if s == 4 and t >= b:
                fk = phase(t, *FALL4)
                x, y = 318, G + (KILLZ - G) * fk
                line(d, [pts[-1], (x, y - 15)], col, 1.5)
                if t < 3.4: pawn(d, x, y, BAD, tf)
                if t >= FALL4[1]:
                    rk = phase(t, FALL4[1], FALL4[1] + 0.35)
                    circle(d, x, KILLZ, 6 + 22 * rk, outline=mix(PANEL, BAD, (1 - rk) * tf), width=2)
                    pill(d, x + 30, KILLZ - 26, "fell", BAD) if t < 3.45 else None
            elif u < 1.0:
                x, y = at(PATHS[s], u)
                pawn(d, x, y, BLUE)

    # replay: the ghost of the blind run, walked again at viewing speed
    if t >= 3.5:
        gk = phase(t, 3.5, 3.8)
        ghost = trail(PATHS[4]) + [(318, KILLZ - 15)]
        dashed(d, ghost, mix(PANEL, BAD, .55 * gk))
        if t >= REPLAY[0]:
            u = (t - REPLAY[0]) / (REPLAY[1] - REPLAY[0])
            if u < 1:
                x, y = at(PATHS[4], u)
            else:
                fk = phase(t, *REPLAY_FALL)
                x, y = 318, G + (KILLZ - G) * fk
            pts = trail(PATHS[4], min(1.0, u))
            if u >= 1: pts.append((x, y - 15))
            line(d, pts, GOOD, 2)
            pawn(d, x, y, GOOD)
            if t >= REPLAY_FALL[1]:
                rk = phase(t, REPLAY_FALL[1], REPLAY_FALL[1] + 0.3)
                circle(d, x, KILLZ, 6 + 14 * rk, outline=mix(PANEL, GOOD, 1 - rk), width=2)

    if reveal > 0:
        cx = (HOLE[0] + HOLE[1]) / 2
        rect(d, cx - 46, G - 62, cx + 46, G - 42, fill=PANEL)
        text(d, cx, G - 52, "no collision", 13, mix(PANEL, BAD, reveal), "bold", "mm")
    # terminal
    shown = [l for l, lt in zip(LINES, LINE_T) if t >= lt]
    terminal(d, (16, 248, 468, 384), shown, size=12)
    picture(d, (478, 248, 636, 384), phase(t, 5.95, 6.15))
    fixtures(d, (646, 248, 784, 384))
    return im

BASE = None

def scene(t):
    global BASE
    im = core(t)
    if t >= FADE[0]:
        if BASE is None: BASE = core(0.0)
        im = Image.blend(im, BASE, phase(t, *FADE))
    return im

def main():
    run(scene, "walk_bot", SECONDS)

if __name__ == "__main__":
    main()
