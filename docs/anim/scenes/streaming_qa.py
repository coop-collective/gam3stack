"""Walk the streamed world and prove every cell loads.

A top-down World Partition grid. The route walks through it; cells load ahead of the player and unload behind it.
At waypoint 4 the cell is loaded but its floor is missing: the kit's arrival probe fails there and the run ends with
the kit's real verdict (reasons=arrival_collision). Load and unload counts on screen are counted from this picture.
"""
import math
from kit import *

SECONDS, FADE = 8.0, 7.4
P = (16, 78, 784, 270)
COLS, ROWS = 18, 4
CW, CH = 40, 37
GX, GY = 40, 114
WAYS = [(1.5, 1.5), (5.5, 2.5), (9.5, 1.4), (13.5, 2.5), (16.5, 1.5)]
HOLE = (13, 2)
LOAD_R, UNLOAD_R = 2.6, 3.2
T0, T_FAIL = 0.5, 4.6
PAUSE = .25
NF = int(SECONDS * FPS)


def cell_xy(c, r):
    return GX + c * CW, GY + r * CH


def g2s(x, y):
    return GX + x * CW, GY + y * CH


# ---------------------------------------------------------------- the route and the cell states, precomputed
SEGS = [math.dist(a, b) for a, b in zip(WAYS, WAYS[1:])]
LEGS = 3  # the walk reaches waypoint 4 (index 3) and stops there
WALK = (T_FAIL - T0) - PAUSE * LEGS
SPEED = sum(SEGS[:LEGS]) / WALK


def player_at(t):
    """Position along the route and the index of the last waypoint reached (or None)."""
    if t < T0: return WAYS[0], None
    tt = t - T0
    reached = 0
    for i in range(LEGS):
        if tt < PAUSE: return WAYS[i], i
        tt -= PAUSE
        dur = SEGS[i] / SPEED
        if tt < dur:
            k = tt / dur
            a, b = WAYS[i], WAYS[i + 1]
            return (a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k), i
        tt -= dur
    return WAYS[LEGS], LEGS


def arrivals():
    """Time of arrival at each waypoint (index 0 is the start)."""
    out, tt = [T0], T0
    for i in range(LEGS):
        tt += PAUSE + SEGS[i] / SPEED
        out.append(tt)
    return out

ARRIVE = arrivals()


def states():
    """Per frame: dict cell -> (loaded, since_time). Also running load/unload totals and the peak."""
    loaded = {}
    hist, loads, unloads, peak = [], 0, 0, 0
    totals = []
    for f in range(NF):
        t = min(f / FPS, FADE)
        (px, py), _ = player_at(t)
        for c in range(COLS):
            for r in range(ROWS):
                d = math.hypot(c + .5 - px, (r + .5 - py) * 1.0)
                key = (c, r)
                was = loaded.get(key, (False, -9))[0]
                if not was and d < LOAD_R:
                    loaded[key] = (True, t)
                    if f > 0: loads += 1
                elif was and d > UNLOAD_R:
                    loaded[key] = (False, t)
                    unloads += 1
        if f == 0:
            loaded = {k: (v[0], -9) for k, v in loaded.items()}
        peak = max(peak, sum(1 for v in loaded.values() if v[0]))
        hist.append(dict(loaded))
        totals.append((loads, unloads, peak))
    return hist, totals

HIST, TOTALS = states()


def hatch(d, x0, y0, x1, y1, step=7):
    """45-degree hatching inside a box: the cell is there but has no floor."""
    w, h = x1 - x0, y1 - y0
    for o in range(step, int(w + h), step):
        # the line x + y = o (box-local), clipped to the box
        p0 = (min(o, w), o - min(o, w))
        p1 = (o - min(o, h), min(o, h))
        line(d, [(x0 + p0[0], y0 + p0[1]), (x0 + p1[0], y0 + p1[1])], fill=mix(PANEL, BAD, .35), width=1)


def draw_grid(d, t):
    f = min(int(round(t * FPS)), NF - 1)
    st = HIST[f]
    for c in range(COLS):
        for r in range(ROWS):
            x0, y0 = cell_xy(c, r)
            on, since = st.get((c, r), (False, -9))
            age = t - since
            if on:
                col = mix(PANEL, GOOD, .2)
                if age < .35: col = mix(mix(PANEL, WARN, .35), col, age / .35)
            else:
                col = mix(PANEL, BG, .35)
                if age < .35: col = mix(mix(PANEL, GOOD, .2), col, age / .35)
            rect(d, x0 + 1, y0 + 1, x0 + CW - 1, y0 + CH - 1, fill=col, r=3)
            if (c, r) == HOLE and on:
                failed = t >= T_FAIL
                rect(d, x0 + 1, y0 + 1, x0 + CW - 1, y0 + CH - 1, fill=(6, 8, 11), r=3)
                hatch(d, x0 + 3, y0 + 3, x0 + CW - 3, y0 + CH - 3)
                if failed:
                    rect(d, x0 - 1, y0 - 1, x0 + CW + 1, y0 + CH + 1, outline=BAD, width=2, r=4)
    # grid lines
    for c in range(COLS + 1):
        line(d, [(GX + c * CW, GY), (GX + c * CW, GY + ROWS * CH)], fill=mix(PANEL, LINE, .7), width=1)
    for r in range(ROWS + 1):
        line(d, [(GX, GY + r * CH), (GX + COLS * CW, GY + r * CH)], fill=mix(PANEL, LINE, .7), width=1)


def draw_route(d, t):
    pts = [g2s(*w) for w in WAYS]
    # dashed route
    for a, b in zip(pts, pts[1:]):
        n = int(math.dist(a, b) / 9)
        for k in range(0, n, 2):
            p0 = (a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)
            p1 = (a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n)
            line(d, [p0, p1], fill=mix(PANEL, TEXT, .45), width=1.5)
    for i, (x, y) in enumerate(pts):
        done = i < len(ARRIVE) and t >= ARRIVE[i]
        failed = i == LEGS and t >= T_FAIL
        col = BAD if failed else (GOOD if done else MUTED)
        circle(d, x, y, 8, fill=mix(PANEL, col, .3), outline=col, width=1.5)
        text(d, x, y, str(i + 1), 12, col if not done else TEXT, "bold", "mm")


def draw_player(d, t):
    (px, py), _ = player_at(t)
    x, y = g2s(px, py)
    y -= 12
    circle(d, x, y, 6, fill=TEXT, outline=BG, width=1.5)
    if t >= T_FAIL:
        k = phase(t, T_FAIL, T_FAIL + .3)
        s = "waypoint 4/5: no floor"
        w = text_w(s, 12, "bold") + 16
        bx, by = x - w / 2, y - 34
        rect(d, bx, by, bx + w, by + 22, fill=mix(PANEL, mix(BG, BAD, .25), k), outline=mix(PANEL, BAD, k), r=5)
        text(d, x, by + 11, s, 12, mix(PANEL, TEXT, k), "bold", "mm")
        line(d, [(x, by + 22), (x, y - 7)], fill=mix(PANEL, BAD, k), width=1.5)


def counters(d, t):
    f = min(int(round(t * FPS)), NF - 1)
    loads, unloads, peak = TOTALS[f]
    s = f"loads={loads}  unloads={unloads}  peak_loaded={peak}"
    text(d, P[2] - 14, P[1] + 21, s, 12, MUTED, "mono", "rm")


def term_lines(t):
    lines = [("$ node Tools/gam3/ue_streaming.mjs --map /Game/Maps/OpenWorld --route open-world-route.csv", TEXT)]
    for i, ta in enumerate(ARRIVE):
        if t < ta + .05: break
        ok = i < LEGS
        s = f"arrival waypoint={i + 1}/5 ready=1 collision={1 if ok else 0} streamed_floor={1 if ok else 0} …"
        lines.append((s, MUTED if ok else BAD))
    if t >= T_FAIL + .5:
        loads, unloads, peak = TOTALS[int(T_FAIL * FPS)]
        lines.append((f"GAM3STREAMQA: FAILED route=3/5 … peak_loaded={peak} loads={loads} unloads={unloads} … "
                      "reasons=arrival_collision,…", BAD))
    return lines


def scene_raw(t):
    im, d = frame()
    title(d, "Walk the streamed world and prove every cell loads", "streaming-qa · walk-bot · ready-gate (Unreal World Partition)")
    rect(d, *P, fill=PANEL, outline=LINE, r=10)
    pill(d, P[0] + 12, P[1] + 10, "a route through the cells, checked at every waypoint", GOOD)
    tt = min(t, FADE)
    draw_grid(d, tt)
    draw_route(d, tt)
    draw_player(d, tt)
    counters(d, tt)
    terminal(d, (16, 278, 784, 394), term_lines(tt), size=12)
    return im


_start = None


def scene(t):
    global _start
    if t < FADE:
        return scene_raw(t)
    if _start is None: _start = finish(scene_raw(0.0))
    return Image.blend(finish(scene_raw(t)), _start, phase(t, FADE, SECONDS - .05))


def main():
    run(scene, "streaming_qa", SECONDS)


if __name__ == "__main__":
    main()
