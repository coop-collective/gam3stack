"""Tests give the same answer on every run: a sleep-and-count test flips between runs; a fixed-step, seeded,
ready-signal test does not, and a new test must fail on the old code before it counts."""
from kit import *
from PIL import Image

SECONDS = 8.0
FADE = 0.6

# results per run: True = pass. Left flips; right never does.
LEFT_ROWS = [[True, True, False, True, True, True], [False, True, False, False, True, False]]
RIGHT_ROWS = [[True] * 6, [True] * 6]
ROW_START = [0.9, 2.9]
STEP = 0.3
SPIN = 0.24


def chip(d, x, y, s, col, crossed=False, k=1.0):
    w = text_w(s, 12, "bold") + 16
    c = mix(PANEL, col, k)
    rect(d, x, y, x + w, y + 22, fill=mix(PANEL, mix(col, PANEL, .82), k), outline=c, r=11)
    text(d, x + w / 2, y + 11, s, 12, c, "bold", "mm")
    if crossed:
        line(d, [(x + 6, y + 11), (x + w - 6, y + 11)], mix(PANEL, BAD, k), 1.5)
    return w + 8


def dots(d, x, y, results, start, t, flaky):
    for i, ok in enumerate(results):
        t0 = start + i * STEP
        cx = x + i * 34
        if t < t0:
            circle(d, cx, y, 11, outline=LINE, width=1.5)
            continue
        if t < t0 + SPIN:
            # running: grey ring; the flaky test also flickers between verdicts while it runs
            if flaky:
                c = GOOD if int((t - t0) * 25) % 2 == 0 else BAD
                circle(d, cx, y, 11, fill=mix(c, PANEL, .55))
            else:
                circle(d, cx, y, 11, outline=MUTED, width=2)
            continue
        c = GOOD if ok else BAD
        circle(d, cx, y, 11, fill=c)
        mark = "✓" if ok else "✗"
        text(d, cx, y, mark, 13, (13, 17, 23), "bold", "mm")


def tally(results, start, t):
    n = sum(1 for i in range(len(results)) if t >= start + i * STEP + SPIN)
    return n, sum(1 for i in range(n) if results[i])


def side(d, box, chips, rows, flaky, t):
    x0, y0, x1, y1 = box
    cx = x0 + 12
    for i, (s, crossed) in enumerate(chips):
        k = phase(t, .1 + i * .15, .4 + i * .15)
        cx += chip(d, cx, y0 + 44, s, BAD if flaky else GOOD, crossed, k)
    labels = ["your machine", "busy CI runner"]
    for r, res in enumerate(rows):
        y = y0 + 98 + r * 44
        text(d, x0 + 14, y, labels[r], 12, MUTED, "sans", "lm")
        dots(d, x0 + 130, y, res, ROW_START[r], t, flaky)
        n, ok = tally(res, ROW_START[r], t)
        if n:
            col = GOOD if ok == n else BAD
            text(d, x1 - 14, y, f"{ok}/{n}", 13, col, "bold", "rm")


def content(t):
    im, d = frame()
    title(d, "Tests give the same answer on every run",
          "unity-deterministic-tests · unreal-deterministic-tests · game-tests · unreal-game-tests")
    a, b = split(d, "Sleeps and frame counts", "Fixed step, seeds, ready signals")

    side(d, a, [("sleep 0.5 s", True), ("count frames", True), ("Random.value", True)], LEFT_ROWS, True, t)
    side(d, b, [("fixed time step", False), ("seed 1", False), ("wait for ready", False)], RIGHT_ROWS, False, t)

    # ---- bottom left: a red run is shrugged off
    x0, y0, x1, y1 = a
    bb = (x0 + 12, y0 + 176, x1 - 12, y1 - 12)
    if t > 5.0:
        k = phase(t, 5.0, 5.4)
        rect(d, *bb, fill=mix(PANEL, (10, 12, 16), k), outline=mix(PANEL, LINE, k), r=8)
        text(d, bb[0] + 14, bb[1] + 14, "Same code, different answer.", 13, mix(PANEL, TEXT, k), "bold")
        if t > 5.5:
            k2 = phase(t, 5.5, 5.9)
            text(d, bb[0] + 14, bb[1] + 38, "\"CI is red again, it's just flaky.", 13, mix(PANEL, MUTED, k2))
            text(d, bb[0] + 14, bb[1] + 57, " Re-run it until it's green.\"", 13, mix(PANEL, MUTED, k2))
        if t > 6.1:
            k3 = phase(t, 6.1, 6.4)
            pill(d, bb[0] + 14, bb[3] - 32, "nobody trusts CI any more", mix(PANEL, BAD, k3))

    # ---- bottom right: a new test must fail on the old code first
    x0, y0, x1, y1 = b
    bb = (x0 + 12, y0 + 176, x1 - 12, y1 - 12)
    if t > 5.0:
        k = phase(t, 5.0, 5.4)
        rect(d, *bb, fill=mix(PANEL, (10, 12, 16), k), outline=mix(PANEL, LINE, k), r=8)
        text(d, bb[0] + 14, bb[1] + 12, "A new test must fail on the old code first.", 13, mix(PANEL, TEXT, k), "bold")
        if t > 5.5:
            k2 = phase(t, 5.5, 5.9)
            text(d, bb[0] + 14, bb[1] + 36, "old code, --expect-fail", 12, mix(PANEL, MUTED, k2))
            text(d, bb[0] + 14, bb[1] + 53, "GAM3TEST: FAIL JumpTest.landed", 12, mix(PANEL, BAD, k2), "mono")
        if t > 6.1:
            k3 = phase(t, 6.1, 6.5)
            text(d, bb[0] + 14, bb[1] + 74, "with the fix", 12, mix(PANEL, MUTED, k3))
            text(d, bb[0] + 14, bb[1] + 91, "GAM3TEST: PASS JumpTest.landed", 12, mix(PANEL, GOOD, k3), "mono")
    return im


_base = None


def scene(t):
    global _base
    if _base is None: _base = content(0.0)
    im = content(t)
    if t > SECONDS - FADE:
        im = Image.blend(im, _base, phase(t, SECONDS - FADE, SECONDS - .05))
    return im


def main():
    run(scene, "deterministic_tests", SECONDS)


if __name__ == "__main__":
    main()
