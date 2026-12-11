"""unreal-online-play: snapping to server states rubber-bands; predict, rewind and replay unacked inputs stays smooth."""
import math
from kit import *

SECONDS = 8.0
T = 0.2                      # one sim tick, slowed down to be watchable
LAT = 2                      # one-way latency in ticks
TICKS = int(round(SECONDS / T))
STEP = 18                    # px per tick of held input
MISS = {10: 1, 21: -1}       # ticks the server repeated the last input because the real one was late
DECAY_HL = 0.22              # seconds: correction offset half-life for display

def held(k):
    k %= TICKS
    if 2 <= k <= 6 or 10 <= k <= 14: return 1
    if 21 <= k <= 25 or 29 <= k <= 33: return -1
    return 0

def missed(k):
    """Server-side shortfall (px) after applying input k: one step lost at tick 10, given back at 21."""
    k %= TICKS
    return STEP if 10 <= k < 21 else 0

def I(k):
    """Predicted position after input k (periodic, net zero per loop)."""
    return sum(held(j) for j in range(k - (k % TICKS), k + 1)) * STEP if k >= 0 else I(k + TICKS)

def Ic(t):
    """Continuous prediction: input k moves the pawn during [kT, (k+1)T)."""
    k = math.floor(t / T); f = t / T - k
    return I(k - 1) + f * held(k) * STEP

def S(k):
    return I(k) - missed(k)

def Sc(t):
    k = math.floor(t / T); f = t / T - k
    return S(k - 1) + f * (S(k) - S(k - 1))

def last_ack(t):
    """Newest input the client has an authoritative state for: ack a arrives at (a + 2*LAT) T."""
    return math.floor(t / T + 1e-9) - 2 * LAT

def naive(t):
    """Apply each server state as it arrives, then keep adding local input; unacked inputs are lost."""
    a = last_ack(t)
    return S(a) + Ic(t) - Ic((a + 2 * LAT) * T)

def predicted(t):
    """Rewind to the server state, replay unacked inputs, and smooth the correction."""
    a = last_ack(t)
    p = S(a) + Ic(t) - I(a)
    off = 0.0
    for k, sgn in MISS.items():
        for loop in (-1, 0):
            te = (k + 2 * LAT) * T + loop * SECONDS
            if t >= te: off += sgn * STEP * 0.5 ** ((t - te) / DECAY_HL)
    return p + off, off

def track(d, box, x_you, x_srv, key, flash, label, col):
    x0, y0, x1, y1 = box
    rect(d, *box, fill=(16, 20, 26), outline=LINE, r=6)
    gy = y1 - 26
    line(d, [(x0 + 10, gy), (x1 - 10, gy)], LINE, 2)
    for i in range(11):
        gx = x0 + 30 + i * (x1 - x0 - 60) / 10
        line(d, [(gx, gy), (gx, gy + 5)], LINE, 1)
    base = x0 + 60
    sx, yx = base + x_srv, base + x_you
    circle(d, sx, gy - 16, 13, outline=MUTED, width=1.5)
    text(d, sx, gy + 15, "server", 12, MUTED, "sans", "mm")
    if flash > 0:
        circle(d, yx, gy - 16, 14 + 14 * (1 - flash), outline=mix((16, 20, 26), BAD, flash), width=2)
    circle(d, yx, gy - 16, 11, fill=col)
    text(d, yx, gy - 40, "you", 12, TEXT, "bold", "mm")
    # held key
    kx, ky = x1 - 40, y0 + 12
    rect(d, kx, ky, kx + 28, ky + 24, fill=mix(BLUE, BG, .5) if key else (16, 20, 26), outline=BLUE if key else LINE, r=5)
    text(d, kx + 14, ky + 12, {1: "→", -1: "←", 0: "·"}[key], 14, TEXT if key else MUTED, "bold", "mm")
    text(d, kx - 6, ky + 12, "input", 12, MUTED, "sans", "rm")
    if label: text(d, x0 + 12, y0 + 12, label[0], 12, label[1], "bold", "la")

def timeline(d, box, t, good):
    """The loop's ticks on a fixed axis: inputs fly client -> server, states with their ack fly back."""
    x0, y0, x1, y1 = box
    rect(d, *box, fill=(16, 20, 26), outline=LINE, r=6)
    yc, ys = y0 + 46, y1 - 16
    lx, rx = x0 + 58, x1 - 12
    text(d, x0 + 10, yc, "client", 12, MUTED, "sans", "lm")
    text(d, x0 + 10, ys, "server", 12, MUTED, "sans", "lm")
    X = lambda tt: lx + tt / SECONDS * (rx - lx)
    line(d, [(lx, yc), (rx, yc)], LINE, 1)
    line(d, [(lx, ys), (rx, ys)], LINE, 1)
    fade = 1 - phase(t, SECONDS - 0.35, SECONDS)
    bg = (16, 20, 26)
    for k in range(0, math.floor(t / T) + 1):
        ts = k * T
        h = held(k)
        col = mix(bg, BLUE if h == 1 else VIOLET if h == -1 else MUTED, (1.0 if h else .45) * fade)
        p = min(1.0, (t - ts) / (LAT * T))
        ax, bx = X(ts), X(ts + LAT * T)
        line(d, [(ax, yc), (ax + (bx - ax) * p, yc + (ys - yc) * p)], col, 1.5)
        if p < 1: circle(d, ax + (bx - ax) * p, yc + (ys - yc) * p, 3, fill=col)
        ta = ts + LAT * T
        if t >= ta:
            q = min(1.0, (t - ta) / (LAT * T))
            late = (k % TICKS) in MISS
            scol = mix(bg, WARN if late else TEXT, (1.0 if late else .4) * fade)
            cx_, dx_ = X(ta), X(ta + LAT * T)
            line(d, [(cx_, ys), (cx_ + (dx_ - cx_) * q, ys + (yc - ys) * q)], scol, 2 if late else 1)
            if q < 1: circle(d, cx_ + (dx_ - cx_) * q, ys + (yc - ys) * q, 3, fill=scol)
    # inputs sent but not yet covered by a state
    a = last_ack(t)
    now_x = X(t)
    bx0 = max(lx, X((a + 1) * T))
    bc = GOOD if good else BAD
    rect(d, bx0, yc - 9, max(bx0 + 2, now_x), yc - 4, fill=mix(bg, bc, fade), r=2)
    line(d, [(now_x, y0 + 8), (now_x, y1 - 8)], mix(bg, TEXT, .5), 1)
    msg = "unacked inputs: replayed" if good else "unacked inputs: lost"
    text(d, rx, y0 + 9, msg, 12, bc, "sans", "ra")
    text(d, lx, y0 + 9, "→ input", 12, BLUE, "sans", "la")
    text(d, lx + 62, y0 + 9, "← state + ack", 12, MUTED, "sans", "la")

def scene(t):
    im, d = frame()
    title(d, "Online play without rubber-banding", "unreal-online-play · client prediction, rewind and replay")
    a, b = split(d, "Snap to each server state", "Predict, rewind, replay unacked inputs")
    key = held(math.floor(t / T))
    dt = 1.0 / FPS
    for box, good in ((a, False), (b, True)):
        x0, y0, x1, y1 = box
        tb = (x0 + 12, y0 + 42, x1 - 12, y0 + 146)
        if good:
            you, off = predicted(t)
            prev, _ = predicted(t - dt)
            flash = 0.0
            label = ("late input: correction smoothed in", WARN) if abs(off) > 2 else ("moves the moment you press", GOOD) if key else None
        else:
            you = naive(t)
            # rubber band: the last snap within 0.35 s
            flash = 0.0
            for j in range(0, 8):
                tj = t - j * dt
                if abs((naive(tj) - naive(tj - dt)) - (Ic(tj) - Ic(tj - dt))) > 4:
                    flash = 1 - j / 8; break
            label = ("snapped to an old state: rubber band", BAD) if flash > 0 else None
        track(d, tb, you, Sc(t - LAT * T), key, flash, label, BLUE)
        timeline(d, (x0 + 12, y0 + 156, x1 - 12, y1 - 12), t, good)
    return im

def main():
    run(scene, "online_play", SECONDS)

if __name__ == "__main__":
    main()
