"""Kit updates never clobber your edits: copying a kit over wipes a tuned value; the installer plans every file
(identical / update / keep / merge / conflict), stops on a conflict until you choose, then applies."""
from kit import *
from PIL import Image

SECONDS = 8.0
FADE = 0.6
SPLIT = 300
DIM = (10, 12, 16)


def panels(d, left, right, top=78, bottom=380, gap=14):
    a = (16, top, SPLIT - gap / 2, bottom); b = (SPLIT + gap / 2, top, W - 16, bottom)
    for box, label, col in ((a, left, BAD), (b, right, GOOD)):
        rect(d, *box, fill=PANEL, outline=LINE, r=10)
        pill(d, box[0] + 12, box[1] + 10, label, col)
    return a, b


def fade_in(t, t0, dur=.3):
    return phase(t, t0, t0 + dur)


# (action, file, colour, note in the plan, note after --apply)
ROWS = [
    ("identical", "Gam3.Runtime.asmdef", MUTED, "already the kit's copy", "untouched"),
    ("update", "Gam3FirstFrames.cs", BLUE, "old kit copy, never edited", "written"),
    ("keep", "Gam3Spawn.cs", GOOD, "your edits stay", "left as you had it"),
    ("merge", "Gam3ReadyGate.cs", VIOLET, "your 45f + the kit's new lines", "written, both changes"),
    ("conflict", "Gam3ReadyGateTests.cs", WARN, "same lines changed", "written, as you chose"),
]
ROW_T0 = 1.15
ROW_DT = 0.28
CMD = "$ node gam3.mjs install ready-gate"
APPLY = "$ node gam3.mjs install ready-gate --apply"


def left_side(d, box, t):
    x0, y0, x1, y1 = box
    text(d, x0 + 14, y0 + 46, typed("$ cp -R kit/Assets/Gam3 Assets/", t - 1.0, 50), 12, TEXT, "mono")
    # the user's tuned file
    fx0, fy0, fx1, fy1 = x0 + 12, y0 + 74, x1 - 12, y0 + 194
    rect(d, fx0, fy0, fx1, fy1, fill=DIM, outline=LINE, r=8)
    text(d, fx0 + 12, fy0 + 10, "Gam3ReadyGate.cs", 12, MUTED, "bold")
    code = ["int settledFrames = 3;", "float hitchSeconds = 0.1f;"]
    for i, s in enumerate(code):
        text(d, fx0 + 12, fy0 + 36 + i * 20, s, 12, TEXT, "mono")
    yy = fy0 + 76
    wiped = t > 2.3
    if not wiped:
        rect(d, fx0 + 6, yy - 3, fx1 - 6, yy + 17, fill=mix(GOOD, DIM, .85), r=4)
        text(d, fx0 + 12, yy, "float timeoutSeconds = 45f;", 12, GOOD, "mono")
        text(d, fx1 - 12, yy + 28, "your tuning", 12, GOOD, "sans", "ra")
    else:
        k = fade_in(t, 2.3, .4)
        rect(d, fx0 + 6, yy - 3, fx1 - 6, yy + 17, fill=mix(DIM, mix(BAD, DIM, .8), k), r=4)
        text(d, fx0 + 12, yy, "float timeoutSeconds = 20f;", 12, mix(GOOD, BAD, k), "mono")
        text(d, fx1 - 12, yy + 28, "back to the kit's 20f", 12, mix(DIM, BAD, k), "sans", "ra")
    # the kit copy sweeping over the file
    if 1.7 < t < 2.5:
        k = phase(t, 1.7, 2.35)
        sx = fx0 + (fx1 - fx0) * k
        rect(d, fx0, fy0, sx, fy1, fill=mix(BAD, DIM, .88), r=8)
        line(d, [(sx, fy0 + 4), (sx, fy1 - 4)], BAD, 2)
    if t > 3.0:
        k = fade_in(t, 3.0, .4)
        text(d, x0 + 14, y0 + 214, "Your edit is gone. Nothing said", 13, mix(PANEL, TEXT, k), "bold")
        text(d, x0 + 14, y0 + 234, "which files changed, or how.", 13, mix(PANEL, TEXT, k), "bold")
    if t > 3.6:
        pill(d, x0 + 14, y0 + 264, "silently overwritten", mix(PANEL, BAD, fade_in(t, 3.6)))


def right_side(d, box, t):
    x0, y0, x1, y1 = box
    text(d, x0 + 14, y0 + 46, typed(CMD, t - .2, 60), 12, TEXT, "mono")
    if t > 0.85:
        k = fade_in(t, .85)
        text(d, x0 + 14, y0 + 66, "ready-gate → MyGame   (plan only; add --apply to write)", 12, mix(PANEL, MUTED, k), "mono")
    applied = t > 5.6
    resolved = t > 4.1
    for i, (act, f, col, note, after) in enumerate(ROWS):
        t0 = ROW_T0 + i * ROW_DT
        if t < t0: continue
        k = fade_in(t, t0, .2)
        y = y0 + 94 + i * 32
        c = col
        if act == "conflict" and resolved: c = mix(WARN, MUTED, .5)
        hot = act == "conflict" and 3.0 < t < 4.1
        if hot: rect(d, x0 + 8, y - 4, x1 - 8, y + 26, fill=mix(WARN, PANEL, .9), outline=mix(WARN, PANEL, .4), r=6)
        w = text_w(act, 12, "bold") + 16
        rect(d, x0 + 14, y, x0 + 14 + w, y + 22, fill=mix(PANEL, mix(c, PANEL, .78), k), outline=mix(PANEL, c, k), r=11)
        text(d, x0 + 14 + w / 2, y + 11, act, 12, mix(PANEL, c, k), "bold", "mm")
        text(d, x0 + 102, y + 11, f, 12, mix(PANEL, TEXT, k), "mono", "lm")
        if applied:
            ka = fade_in(t, 5.6 + i * .12, .25)
            nc = GOOD if after.startswith("written") else MUTED
            text(d, x1 - 14, y + 11, after, 12, mix(PANEL, nc, ka), "sans", "rm")
        else:
            n = note
            if act == "conflict" and resolved: n = "you chose: combine both"
            nc = WARN if hot else (MUTED if act != "conflict" or not resolved else TEXT)
            text(d, x1 - 14, y + 11, n, 12, mix(PANEL, nc, k), "sans", "rm")
    # footer: what the plan asks of you, then the apply
    fy = y0 + 262
    if 3.0 < t < 4.9:
        k = fade_in(t, 3.0) * (1 - phase(t, 4.6, 4.9))
        msg = "conflicts: you and the kit changed the same lines." if t < 4.1 else \
              "The agent shows both diffs; you pick the combined file."
        text(d, x0 + 14, fy, msg, 12, mix(PANEL, WARN if t < 4.1 else TEXT, k), "sans")
    if t > 4.9:
        text(d, x0 + 14, fy, typed(APPLY, t - 4.9, 70), 12, TEXT, "mono")


def content(t):
    im, d = frame()
    title(d, "Kit updates never clobber your edits",
          "the installer · gam3stack-unity-kits · gam3stack-unreal-kits · .gam3/base · .gam3/lock.json")
    a, b = panels(d, "Copy the kit over", "Plan every file, then apply")
    left_side(d, a, t)
    right_side(d, b, t)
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
    run(scene, "kit_install", SECONDS)


if __name__ == "__main__":
    main()
