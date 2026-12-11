"""Thousands of units without an Actor each: Actors stutter as the count grows, Mass entities flow as instances.

Left: every unit is an Actor (tick, components, transform update per object), so the frame time grows with the
count and the units move in hitches. Right: the same units as Mass entities steered by crowd-steering (goal plus
separation) and drawn by mass-swarm as instances of one mesh. Frame-time bars are illustrative; the only number
quoted is the README's measured one.
"""
import math
import numpy as np
from kit import *

SECONDS, FADE = 8.0, 7.4
MAXN = 280
PER_DOT = 10                             # each dot stands for 10 units
A = (16, 78, 392, 380)
B = (408, 78, 784, 380)
FIELD_TOP, FIELD_BOT = 128, 244        # the crowd area inside each panel (y)
STRIP_TOP, STRIP_BOT = 286, 346         # frame-time strip
BUDGET_Y = 316                          # where 16.7 ms sits in the strip
NF = int(SECONDS * FPS)


def count_at(t):
    return int(MAXN * phase(t, 0.3, 5.6)) if t < FADE else MAXN


# ---------------------------------------------------------------- one deterministic crowd simulation
# Field coordinates: x 0..1 across the panel, y 0..1 down the crowd area. Two streams pass through each other:
# odd agents walk right, even agents walk left, each toward a goal row, wrapping at the edges.
def simulate():
    r = rng(42)
    n = MAXN
    pos = np.array([[r.random(), r.random()] for _ in range(n)])
    lane = np.array([1.0 if i % 2 else -1.0 for i in range(n)])
    goal_y = np.array([.5 + .5 * (r.random() - .5) for i in range(n)])
    speed, sep_r, sep_v, dt = .085, .045, .16, 1 / FPS
    frames = []
    for f in range(NF):
        t = f / FPS
        alive = count_at(t)
        p = pos[:alive]
        vel = np.zeros_like(p)
        vel[:, 0] = lane[:alive] * speed
        vel[:, 1] = np.clip((goal_y[:alive] - p[:, 1]) * .6, -.05, .05)
        if alive > 1:
            d = p[:, None, :] - p[None, :, :]
            d[:, :, 0] = (d[:, :, 0] + .5) % 1 - .5           # wrap in x
            d[:, :, 1] *= 2.6                                 # field is wider than tall: separate in pixels
            dist = np.sqrt((d ** 2).sum(-1)) + 1e-6
            w = np.clip(1 - dist / sep_r, 0, None)
            np.fill_diagonal(w, 0)
            push = (d / dist[..., None] * w[..., None]).sum(1)
            push[:, 1] /= 2.6
            vel += push * sep_v
        sp = np.sqrt((vel ** 2).sum(-1))[:, None]
        vel = np.where(sp > speed * 1.4, vel / sp * speed * 1.4, vel)
        pos[:alive] = p + vel * dt
        pos[:, 0] %= 1
        pos[:, 1] = np.clip(pos[:, 1], .02, .98)
        frames.append(pos.copy())
    return frames

FRAMES = simulate()


def to_px(box, x, y):
    """Whole output pixels, so a dot is the same shape every frame and only its position changes."""
    return round(box[0] + 14 + x * (box[2] - box[0] - 28)), round(FIELD_TOP + y * (FIELD_BOT - FIELD_TOP))


# The Actor side presents a frame only when its (growing) frame time has elapsed, so it holds stale positions.
def actor_frame_ms(n):
    return 6.0 + 26.0 * (n / MAXN) ** 1.1          # illustrative: climbs past the budget


def mass_frame_ms(n):
    return 6.5 + 1.2 * (n / MAXN)                   # illustrative: flat under the budget


def presented_frames():
    """For each output frame, which simulated frame the Actor side shows, and the frame time history."""
    shown, hist = [], []
    clock, last = 0.0, 0
    for f in range(NF):
        t = f / FPS
        ms = actor_frame_ms(count_at(t))
        clock += 1000 / FPS
        if clock >= 1000 / FPS * max(1, round(ms / 5)):  # a long frame holds the picture for several output frames
            clock, last = 0.0, f
        shown.append(last)
        hist.append(ms)
    return shown

SHOWN = presented_frames()


def strip(d, box, t, fn, bad):
    x0, x1 = box[0] + 14, box[2] - 66
    rect(d, x0, STRIP_TOP, x1, STRIP_BOT, fill=(12, 15, 20), r=4)
    bars = 40
    bw = (x1 - x0 - 8) / bars
    for k in range(bars):
        tk = math.floor(t / .2) * .2 - (bars - 1 - k) * .2
        if tk < 0: continue
        ms = fn(count_at(tk))
        if bad:
            ms += 3.0 * math.sin(tk * 13.1 / .2 * .12) * (count_at(tk) / MAXN)
        h = ms / 16.7 * (STRIP_BOT - BUDGET_Y) * 1.0
        h = min(h, STRIP_BOT - STRIP_TOP - 4)
        col = BAD if ms > 16.7 else GOOD
        bx = x0 + 4 + k * bw
        rect(d, bx, STRIP_BOT - 3 - h, bx + bw - 2, STRIP_BOT - 3, fill=mix(col, PANEL, .15))
    line(d, [(x0, BUDGET_Y), (x1, BUDGET_Y)], fill=WARN, width=1.2)
    text(d, x1 + 6, BUDGET_Y, "16.7 ms", 12, WARN, "mono", "lm")
    text(d, x0 + 6, STRIP_TOP + 4, "frame time", 12, MUTED, "sans", "lt")


def draw_actor_side(d, t):
    n = count_at(t)
    rect(d, *A, fill=PANEL, outline=LINE, r=10)
    pill(d, A[0] + 12, A[1] + 10, "An Actor for each unit", BAD)
    text(d, A[0] + 14, 270, f"{n * PER_DOT:,} Actors: tick + components each", 12, TEXT, "sans", "ls")
    strip(d, A, t, actor_frame_ms, True)
    over = actor_frame_ms(n) > 16.7
    caption_y = 366
    text(d, (A[0] + A[2]) / 2, caption_y, "cost grows per object: the crowd hitches" if over else "cost grows per object",
         12, BAD if over else MUTED, "bold", "mm")


def draw_mass_side(d, t):
    n = count_at(t)
    rect(d, *B, fill=PANEL, outline=LINE, r=10)
    pill(d, B[0] + 12, B[1] + 10, "Mass entities, drawn as instances", GOOD)
    text(d, B[2] - 14, B[1] + 21, "→", 16, GOOD, "bold", "rm")
    text(d, B[2] - 32, B[1] + 21, "←", 16, BLUE, "bold", "rm")
    text(d, B[0] + 14, 270, f"{n * PER_DOT:,} entities, 1 draw call per mesh", 12, TEXT, "sans", "ls")
    strip(d, B, t, mass_frame_ms, False)
    text(d, (B[0] + B[2]) / 2, 366, "measured: 100,000 entities at 37 fps on the test machine", 12, GOOD, "bold", "mm")


def scene_raw(t):
    im, d = frame()
    title(d, "Thousands of units without an Actor each", "mass-swarm · crowd-steering (Unreal Mass)")
    draw_actor_side(d, t)
    draw_mass_side(d, t)
    text(d, W - 24, 30, "1 dot = 10 units", 12, MUTED, "sans", "rm")
    im = finish(im)
    draw_units(ImageDraw.Draw(im), t)
    return im


def draw_units(d, t):
    """Units are drawn at output size without anti-aliasing: crisp dots keep the GIF small while they move."""
    n = count_at(t)
    pos = FRAMES[SHOWN[int(round(t * FPS)) % NF]]
    for i in range(n):
        x, y = to_px(A, *pos[i])
        d.rectangle((x - 2, y - 2, x + 1, y + 1), fill=mix(BAD, PANEL, .15))
    pos = FRAMES[int(round(t * FPS)) % NF]
    for i in range(n):
        x, y = to_px(B, *pos[i])
        d.rectangle((x - 1, y - 2, x, y + 1), fill=GOOD if i % 2 else BLUE)
        d.rectangle((x - 2, y - 1, x + 1, y), fill=GOOD if i % 2 else BLUE)


_start = None


def scene(t):
    global _start
    if t < FADE:
        return scene_raw(t)
    if _start is None: _start = scene_raw(0.0)
    return Image.blend(scene_raw(t), _start, phase(t, FADE, SECONDS - .05))


def main():
    run(scene, "mass_swarm", SECONDS)


if __name__ == "__main__":
    main()
