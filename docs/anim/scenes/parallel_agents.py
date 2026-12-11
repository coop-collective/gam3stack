"""Several agents, one machine, no collisions.

Left: three agents share one checkout. A second editor is refused (the driver's real reason=project-open) and two
agents save the same level, so one edit is lost. Right: local-envs gives each agent a copy-on-write copy on its own
branch, slots.mjs caps running engines at GAM3_MAX_ENGINES (default 3) so a fourth run waits, and the branches
merge back.
"""
import math
from kit import *

SECONDS, FADE = 8.0, 7.45
A = (16, 78, 392, 380)
B = (408, 78, 784, 380)
AG = [("A1", BLUE), ("A2", VIOLET), ("A3", WARN)]


def agent(d, x, y, name, col, k=1.0, glow=0.0):
    c = mix(PANEL, col, k)
    if glow > 0:
        circle(d, x, y, 15 + 4 * glow, fill=mix(PANEL, col, .25 * glow))
    circle(d, x, y, 13, fill=mix(PANEL, col, .22 * k), outline=c, width=2)
    text(d, x, y, name, 12, c, "bold", "mm")


def folder(d, x0, y0, x1, y1, label, col, fill=None, k=1.0):
    c = mix(PANEL, col, k)
    rect(d, x0, y0 - 6, x0 + 46, y0 + 4, fill=mix(PANEL, c, .35), r=3)
    rect(d, x0, y0, x1, y1, fill=fill or mix(PANEL, c, .12), outline=c, width=2, r=6)
    text(d, x0 + 10, y0 + 15, label, 12, mix(PANEL, TEXT, k), "mono", "lm")


def arrow(d, a, b, col, width=2, k=1.0):
    if k <= 0: return
    bx, by = a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k
    line(d, [a, (bx, by)], fill=col, width=width)
    ang = math.atan2(by - a[1], bx - a[0])
    for s in (-1, 1):
        line(d, [(bx, by), (bx - 7 * math.cos(ang + s * .5), by - 7 * math.sin(ang + s * .5))], fill=col, width=width)


def agent_small(d, x, y, name, col, k=1.0):
    circle(d, x, y, 10, fill=mix(PANEL, col, .3 * k), outline=mix(PANEL, col, k), width=1.5)
    text(d, x, y, name, 12, mix(PANEL, col, k), "bold", "mm")


def toast(d, x, y, s, col, k, size=12, anchor="l"):
    """A one-line message box that fades in with k."""
    if k <= 0: return
    w = text_w(s, size, "mono") + 16
    x0 = x if anchor == "l" else x - w / 2
    rect(d, x0, y, x0 + w, y + size + 12, fill=mix(PANEL, mix(BG, col, .12), k), outline=mix(PANEL, col, k), r=5)
    text(d, x0 + 8, y + (size + 12) / 2, s, size, mix(PANEL, col, k), "mono", "lm")


# ---------------------------------------------------------------- left: one checkout
def left(d, t):
    rect(d, *A, fill=PANEL, outline=LINE, r=10)
    pill(d, A[0] + 12, A[1] + 10, "Three agents, one checkout", BAD)
    cx = (A[0] + A[2]) / 2
    fx0, fy0, fx1, fy1 = cx - 110, 188, cx + 110, 262
    pos = [(cx - 120, 146), (cx, 136), (cx + 120, 146)]

    # A1 opens the editor on the project (0.4 - 1.4)
    k1 = phase(t, .4, 1.0)
    # A2 tries to compile (1.6 - 2.6): refused
    k2 = phase(t, 1.6, 2.1)
    # A1 and A3 both save Main.unity (3.4 - 5.0): A3's save lands last, A1's edit is lost
    k3 = phase(t, 3.4, 3.9)
    k4 = phase(t, 4.3, 4.8)

    clash = k4 > 0
    folder(d, fx0, fy0, fx1, fy1, "MyGame/", BAD if clash else MUTED, fill=mix(PANEL, BG, .4))
    # the editor window inside the project
    if k1 > 0:
        ex0, ey0 = fx0 + 12, fy0 + 30
        rect(d, ex0, ey0, ex0 + 92, ey0 + 34, fill=mix(PANEL, BLUE, .15 * k1), outline=mix(PANEL, BLUE, k1), r=4)
        text(d, ex0 + 46, ey0 + 17, "editor (A1)", 12, mix(PANEL, BLUE, k1), "sans", "mm")
    # the level file both save
    lx0, ly0 = fx1 - 112, fy0 + 30
    hit = k4 > 0 and int(t * 4) % 2 == 0 and t < 5.6
    rect(d, lx0, ly0, lx0 + 100, ly0 + 34, fill=mix(PANEL, BAD, .35 if hit else .08),
         outline=BAD if k4 > 0 else LINE, r=4)
    text(d, lx0 + 50, ly0 + 17, "Main.unity", 12, TEXT, "mono", "mm")

    for i, (name, col) in enumerate(AG):
        x, y = pos[i]
        agent(d, x, y, name, col)
    arrow(d, (pos[0][0], pos[0][1] + 15), (fx0 + 58, fy0 + 28), BLUE, 2, k1)
    if t >= 1.6:
        arrow(d, (pos[1][0], pos[1][1] + 15), (cx, fy0 - 8), VIOLET, 2, k2)
        kx = phase(t, 2.1, 2.3)
        if kx > 0:
            for sgn in (-1, 1):
                line(d, [(cx + 14 - 6, fy0 - 26 - 6 * sgn), (cx + 14 + 6, fy0 - 26 + 6 * sgn)], fill=mix(PANEL, BAD, kx), width=2.5)
    if t >= 3.4:
        arrow(d, (pos[0][0] + 8, pos[0][1] + 15), (lx0 + 10, ly0 - 2), BLUE, 2, k3)
    if t >= 4.3:
        arrow(d, (pos[2][0], pos[2][1] + 15), (lx0 + 80, ly0 - 2), WARN, 2, k4)

    # results
    y = fy1 + 14
    toast(d, A[0] + 14, y, "A2: GAM3UNITY: FAILED reason=project-open", BAD, phase(t, 2.1, 2.5))
    toast(d, A[0] + 14, y + 32, "A3 saved Main.unity over A1's edit", BAD, phase(t, 4.8, 5.2))
    text(d, (A[0] + A[2]) / 2, 366, "and all of them share Saved/ and one editor port", 12, mix(PANEL, MUTED, phase(t, 5.4, 5.8)), "sans", "mm")


# ---------------------------------------------------------------- right: one copy each, a cap, a merge
ENVS = [("terrain", BLUE), ("ui", VIOLET), ("audio", WARN)]


def right(d, t):
    rect(d, *B, fill=PANEL, outline=LINE, r=10)
    pill(d, B[0] + 12, B[1] + 10, "A copy each, a cap, a merge", GOOD)
    cx = (B[0] + B[2]) / 2
    mx0, my0, mx1, my1 = cx - 70, 124, cx + 70, 152
    merged = [phase(t, 5.6 + i * .35, 6.0 + i * .35) for i in range(3)]
    folder(d, mx0, my0, mx1, my1, "main", GOOD if merged[2] > .99 else MUTED, fill=mix(PANEL, BG, .4))
    text(d, mx1 - 8, (my0 + my1) / 2, f"+{sum(1 for m in merged if m > .99)}" if merged[0] > .99 else "", 12, GOOD, "bold", "rm")

    cols_x = [B[0] + 16, cx - 52, B[2] - 120]
    by0, by1 = 196, 236
    for i, ((name, col), x0) in enumerate(zip(ENVS, cols_x)):
        k = phase(t, .3 + i * .3, .8 + i * .3)
        if k <= 0: continue
        # branch line from main down to the copy
        path = [(cx + (i - 1) * 16, my1), (cx + (i - 1) * 16, my1 + 14 + i * 0), (x0 + 52, my1 + 14), (x0 + 52, by0 - 8)]
        line(d, path, fill=mix(PANEL, col, k * .7), width=1.5)
        folder(d, x0, by0, x0 + 104, by1, f"gam3/{name}", col, k=k)
        agent_small(d, x0 + 98, by0 - 2, AG[i][0], col, k)
        # the engine running in it holds a slot (1.6 .. end time)
        run_end = [4.6, 5.3, 5.5][i]
        on = 1.6 + i * .2 <= t < run_end
        if on:
            pulse = .5 + .5 * math.sin(t * 6 + i)
            circle(d, x0 + 92, by0 + 28, 4, fill=mix(col, PANEL, .4 * pulse))
            text(d, x0 + 10, by0 + 30, "engine", 12, MUTED, "sans", "lm")
        if t >= run_end:
            text(d, x0 + 10, by0 + 30, "committed", 12, GOOD, "sans", "lm")
        # merge: the branch path lights up from the copy back to main
        if merged[i] > 0:
            back = list(reversed(path))
            seg = [math.dist(a, b) for a, b in zip(back, back[1:])]
            left_len, pts = sum(seg) * merged[i], [back[0]]
            for (a, b), L_ in zip(zip(back, back[1:]), seg):
                if left_len <= 0: break
                f = min(1.0, left_len / L_) if L_ > 0 else 1.0
                pts.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
                left_len -= L_
            line(d, pts, fill=GOOD, width=2.5)
            if merged[i] > .99:
                hx, hy = back[-1]
                for sgn in (-1, 1):
                    line(d, [(hx, hy + 1), (hx + sgn * 5, hy + 8)], fill=GOOD, width=2.5)

    # creation line
    toast(d, B[0] + 14, 248, "GAM3ENV: ok created ui … copy=copy-on-write", GOOD, phase(t, .6, 1.0) * (1 - phase(t, 2.2, 2.5)))

    # the slot meter: GAM3_MAX_ENGINES=3
    sy = 290
    text(d, B[0] + 14, sy + 10, "engine slots (GAM3_MAX_ENGINES=3)", 12, MUTED, "sans", "lm")
    held = [1.6 + i * .2 <= t < [4.6, 5.3, 5.5][i] for i in range(3)]
    fourth_wait = 2.6 <= t < 4.6
    fourth_run = 4.6 <= t < 5.7
    owners = [ENVS[0][1] if held[0] else ((200, 206, 214) if fourth_run else None),
              ENVS[1][1] if held[1] else None, ENVS[2][1] if held[2] else None]
    for i in range(3):
        x0 = B[2] - 14 - (3 - i) * 40
        rect(d, x0, sy, x0 + 34, sy + 20, fill=mix(PANEL, owners[i], .55) if owners[i] else (12, 15, 20),
             outline=owners[i] or LINE, r=4)
    if fourth_wait or fourth_run:
        agent_small(d, B[0] + 26, sy + 42, "A4", (200, 206, 214) if fourth_run else WARN)
    if fourth_wait:
        toast(d, B[0] + 44, sy + 30, "slots: waiting for a free engine slot \u2026", WARN,
              phase(t, 2.6, 2.9))
    elif fourth_run:
        toast(d, B[0] + 44, sy + 30, "A4 takes the slot terrain freed", GOOD, phase(t, 4.6, 4.9) * (1 - phase(t, 5.5, 5.7)))
    elif t >= 5.8:
        toast(d, B[0] + 14, sy + 30, "git merge gam3/terrain  gam3/ui  gam3/audio", GOOD, phase(t, 5.8, 6.1))


def scene_raw(t):
    im, d = frame()
    title(d, "Several agents, one machine, no collisions", "local-envs · unity-parallel · unreal-parallel")
    left(d, t)
    right(d, t)
    return im


_start = None


def scene(t):
    global _start
    if t < FADE:
        return scene_raw(t)
    if _start is None: _start = finish(scene_raw(0.0))
    return Image.blend(finish(scene_raw(t)), _start, phase(t, FADE, SECONDS - .05))


def main():
    run(scene, "parallel_agents", SECONDS)


if __name__ == "__main__":
    main()
