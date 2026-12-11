"""Find the hitch before players do: a first-use spike found in play (left) against the perf-pass test room,
which names the subject cold vs warm and proves the prewarm behind the loading cover removes it (right).
Right-hand numbers are the measured editor row of plugins/unity/kits/perf-pass/KIT.md (burst with one-time set-up)."""
from kit import *

SECONDS = 8.0
YMAX = 45.0                 # ms at the top of a chart
BUDGET, HITCH = 16.7, 33.4


def chart(d, box):
    """Axes and the budget and hitch lines. Returns a function ms -> y."""
    x0, y0, x1, y1 = box
    rect(d, x0, y0, x1, y1, fill=(16, 20, 26), outline=LINE, r=6)
    def y(ms): return y1 - 4 - (y1 - y0 - 8) * min(ms, YMAX) / YMAX
    for ms, col, lab in ((BUDGET, WARN, "16.7 ms budget"), (HITCH, BAD, "33.4 ms hitch")):
        yy = y(ms)
        for xx in range(int(x0 + 4), int(x1 - 4), 10):
            line(d, [(xx, yy), (min(xx + 5, x1 - 4), yy)], mix(col, BG, .25), 1.5)
        text(d, x1 - 6, yy - 3, lab, 12, col, "sans", "rb")
    return y


def bar(d, x, w, ms, y, col):
    top = y(ms)
    rect(d, x, top, x + w, y(0), fill=col)
    if ms > YMAX:   # clipped: an arrow cap shows it goes on
        line(d, [(x - 3, top + 6), (x + w / 2, top), (x + w + 3, top + 6)], col, 2)


def burst(d, x, y, col, r=8):
    for k in range(8):
        a = k * math.pi / 4
        line(d, [(x + math.cos(a) * r * .45, y + math.sin(a) * r * .45), (x + math.cos(a) * r, y + math.sin(a) * r)], col, 2)


def lines_at(d, box, items, t):
    x0, y0 = box
    for i, (at, s, col) in enumerate(items):
        if t >= at:
            text(d, x0, y0 + i * 20, typed(s, t - at, 90), 12, col, "mono")


# ---------------- left: frame times while playing, scrolling
PERIOD = int(SECONDS * FPS)
SPIKE = 62
_r = rng(7)
PLAY = [9.5 + _r.uniform(-1.6, 1.6) + (2.5 if _r.random() < .06 else 0) for _ in range(PERIOD)]
PLAY[SPIKE] = 70.0          # clipped: a hitch, no number claimed
PLAY[SPIKE + 1] = 24.0


def left(d, a, t):
    cb = (a[0] + 12, a[1] + 46, a[2] - 12, a[1] + 196)
    y = chart(d, cb)
    n = int(round(t * FPS))
    shown = 90
    bw = (cb[2] - cb[0] - 12) / shown
    for k in range(shown):
        i = n - shown + 1 + k
        ms = PLAY[i % PERIOD]
        x = cb[0] + 6 + k * bw
        col = BAD if ms > HITCH else WARN if ms > BUDGET else mix(MUTED, BG, .2)
        bar(d, x, bw - 1, ms, y, col)
        if i % PERIOD == SPIKE:
            burst(d, x + bw / 2, cb[1] + 18, BAD)
            text(d, x + bw / 2 - 12, cb[1] + 18, "first Burst", 12, BAD, "bold", "rm")
    # the spike is on screen from SPIKE to SPIKE + shown frames
    k = (n - SPIKE) % PERIOD
    if 0 <= k < shown:
        text(d, a[0] + 14, a[1] + 214, "the game freezes the first time", 13, BAD)
        text(d, a[0] + 14, a[1] + 234, "an effect is used", 13, BAD)
        text(d, a[0] + 14, a[1] + 262, "found by a player, not by a test", 12, MUTED)
    else:
        text(d, a[0] + 14, a[1] + 214, "playtest looks smooth...", 13, MUTED)


# ---------------- right: the perf-pass test room, cold then --prewarm
_q = rng(11)
ROOM = [1.0 + _q.uniform(-.25, .25) for _ in range(80)]
RUNS = [  # (start, end, cold spawn, warm spawn, cold ms, warm ms, cover end)
    (0.2, 3.0, 0.9, 2.1, 115.2, 1.0, None),
    (3.8, 6.8, 5.0, 6.2, 0.7, 0.8, 4.6),
]


def right(d, b, t):
    cb = (b[0] + 12, b[1] + 46, b[2] - 12, b[1] + 196)
    y = chart(d, cb)
    run_i = 0 if t < RUNS[1][0] else 1
    start, end, cold, warm, cms, wms, cover = RUNS[run_i]
    pill(d, b[2] - 12, b[1] + 10, "room · cold" if run_i == 0 else "room · --prewarm",
         BAD if run_i == 0 else GOOD, 12, "r")
    span = (end - start)
    nbar = int(span * FPS)
    bw = (cb[2] - cb[0] - 12) / nbar
    shown = int(max(0, min(t, end) - start) * FPS)
    if cover:
        cx1 = cb[0] + 6 + (cover - start) * FPS * bw
        if t >= start:
            rect(d, cb[0] + 3, cb[1] + 3, min(cx1, cb[0] + 6 + shown * bw), cb[3] - 3, fill=(34, 40, 48), r=4)
            if t >= cover:
                text(d, cb[0] + 9, cb[3] - 40, "behind", 12, MUTED, "bold", "lm")
                text(d, cb[0] + 9, cb[3] - 25, "cover", 12, MUTED, "bold", "lm")
    for k in range(shown):
        ft = start + k / FPS
        ms = ROOM[k % len(ROOM)]
        col = mix(GOOD, BG, .3)
        if cover and ft < cover:
            ms = 70.0 if abs(ft - (cover - .15)) < .5 / FPS else ms
            col = MUTED
        elif abs(ft - cold) < .5 / FPS:
            ms = cms
            col = BAD if cms - wms > 8 else GOOD
        elif abs(ft - warm) < .5 / FPS:
            ms = wms
        x = cb[0] + 6 + k * bw
        bar(d, x, bw - 1, ms, y, col)
    for at, lab, sh in ((cold, "cold", .0), (warm, "warm", .0)):
        if t >= at:
            x = cb[0] + 6 + (at - start) * FPS * bw + bw / 2
            hot = at == cold and cms - wms > 8
            burst(d, x, cb[1] + 18, BAD if hot else GOOD)
            text(d, x + 12, cb[1] + 18, lab, 12, BAD if hot else MUTED, "bold", "lm")
    if cover and t >= start + .25:
        text(d, cb[0] + 8, cb[1] + 18, "prewarm", 12, MUTED, "bold", "lm")
    tx = (b[0] + 14, b[1] + 208)
    if run_i == 0:
        lines_at(d, tx, [(2.95, "subject Burst: first_use_ms=115.2", BAD),
                         (3.15, "        warm_ms=1.0  FIRST-USE HITCH", BAD),
                         (3.35, "GAM3PERF: FAILED first_use_fail=Burst", BAD)], t)
    else:
        lines_at(d, tx, [(4.65, "GAM3PREWARM: ok items=3 seconds=0.23", MUTED),
                         (6.75, "subject Burst: first_use_ms=0.7", GOOD),
                         (6.95, "        warm_ms=0.8  ok", GOOD),
                         (7.15, "GAM3PERF: ok first_use_fail=0", GOOD)][:4], t)


def scene(t):
    im, d = frame()
    title(d, "Find the hitch before players do",
          "perf-pass · unity-performance · unreal-performance · ready-gate")
    a, b = split(d, "Playing the game", "Test room: each subject alone")
    left(d, a, t)
    right(d, b, t)
    return im


def main():
    run(scene, "perf_hitch", SECONDS)


if __name__ == "__main__":
    main()
