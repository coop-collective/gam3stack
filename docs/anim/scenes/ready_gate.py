"""Players never see a half-loaded world: a scene shown too early (left) against a ready gate (right)."""
from kit import *

SECONDS = 6.4
CYAN = (0, 230, 230)          # Unity's "shader still compiling" placeholder colour
HOUSE_X = .04                 # positions as fractions of the viewport
TREES = [.30, .40, .61, .68]
ROCK_X = .76


def poly(d, pts, fill):
    d.polygon([(x * S, y * S) for x, y in pts], fill=fill)


def world(d, box, sharp, trees, shaders, posed, anim):
    """A small game view. sharp: textures at full mip; trees: how many have streamed in; shaders: compiled;
    posed: the character is animated (else drawn in its bind pose); anim: seconds, for the idle sway."""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    gy = y0 + h * .66
    rect(d, x0, y0, x1, gy, fill=mix(SKY, BG, .35))
    poly(d, [(x0, gy), (x0, y0 + h * .48), (x0 + w * .22, y0 + h * .38), (x0 + w * .48, y0 + h * .5),
             (x0 + w * .74, y0 + h * .34), (x1, y0 + h * .46), (x1, gy)], mix(GRASS, BG, .45))
    rect(d, x0, gy, x1, y1, fill=mix(GRASS, BG, .2))
    if sharp:   # full-resolution ground: rows of grass tufts
        r = rng(4)
        for row in range(4):
            yy = gy + 8 + row * 17
            for k in range(16):
                xx = x0 + (k + .5 * (row % 2)) * w / 16 + r.uniform(-4, 4)
                if xx - 4 < x0 or xx + 4 > x1: continue
                line(d, [(xx - 3, yy + 5), (xx, yy - 2), (xx + 3, yy + 5)], mix(GRASS, TEXT, .25), 1.5)
    else:       # lowest mip: a few smeared blocks
        bw = w / 5
        for k in range(5):
            rect(d, x0 + k * bw, gy, x0 + (k + 1) * bw, y1, fill=mix(GRASS, BG, .12 if k % 2 else .3))
    # house: its texture is what streams
    hx, hw, hy = x0 + w * HOUSE_X, w * .2, gy
    if sharp:
        rect(d, hx, hy - 52, hx + hw, hy, fill=mix(EARTH, TEXT, .15))
        for row in range(6):
            yy = hy - 52 + row * 9
            line(d, [(hx, yy), (hx + hw, yy)], mix(EARTH, BG, .35), 1)
            for k in range(5):
                xx = hx + (k + .5 * (row % 2)) * hw / 5
                line(d, [(xx, yy), (xx, yy + 9)], mix(EARTH, BG, .35), 1)
        rect(d, hx + hw * .38, hy - 22, hx + hw * .62, hy, fill=mix(EARTH, BG, .55))
    else:
        rect(d, hx, hy - 52, hx + hw, hy, fill=mix(EARTH, MUTED, .4))
    poly(d, [(hx - 6, hy - 52), (hx + hw / 2, hy - 76), (hx + hw + 6, hy - 52)], mix(BAD, EARTH, .5))
    # trees pop in as they stream
    for i, fx in enumerate(TREES[:trees]):
        tx = x0 + w * fx
        rect(d, tx - 3, gy - 18, tx + 3, gy, fill=EARTH)
        poly(d, [(tx - 16, gy - 16), (tx, gy - 58 - 6 * (i % 2)), (tx + 16, gy - 16)], mix(GRASS, BG, .05))
    # rock: cyan until its shader has compiled
    rx = x0 + w * ROCK_X
    poly(d, [(rx - 20, gy + 14), (rx - 14, gy - 2), (rx + 4, gy - 8), (rx + 20, gy + 2), (rx + 22, gy + 14)],
         MUTED if shaders else CYAN)
    # character
    cx, fy = x0 + w * .5, gy + 40
    hip, sh = fy - 22, fy - 42
    col = TEXT
    circle(d, cx, sh - 9, 7, fill=col)
    line(d, [(cx, sh - 2), (cx, hip)], col, 3)
    if posed:
        s = math.sin(anim * 2 * math.pi / 1.6)
        line(d, [(cx, sh + 2), (cx - 8 - 2 * s, sh + 20)], col, 3)
        line(d, [(cx, sh + 2), (cx + 8 - 2 * s, sh + 20)], col, 3)
        line(d, [(cx, hip), (cx - 7, fy)], col, 3)
        line(d, [(cx, hip), (cx + 7, fy)], col, 3)
    else:
        line(d, [(cx - 26, sh + 2), (cx + 26, sh + 2)], col, 3)
        line(d, [(cx, hip), (cx - 3, fy)], col, 3)
        line(d, [(cx, hip), (cx + 3, fy)], col, 3)
    return gy


def shot(box, *state):
    """A thumbnail of the view in a given state: what a screenshot taken then contains."""
    im, d = frame()
    world(d, box, *state)
    x0, y0, x1, y1 = box
    crop = im.crop((int(x0 * S), int(y0 * S), int(x1 * S), int(y1 * S)))
    return crop.resize((int((x1 - x0) * S * .28), int((y1 - y0) * S * .28)), Image.LANCZOS)


def flash(d, box, t, at):
    k = (t - at) / .25
    if 0 <= k < 1:
        rect(d, *box, fill=mix(TEXT, BG, k * .9))


def polaroid(im, d, view, thumb, label, col, t, at):
    k = phase(t, at + .15, at + .55)
    if k <= 0: return
    tw, th = thumb.size[0] / S, thumb.size[1] / S
    x = view[2] - tw - 8
    y = view[1] + 8 - (1 - k) * 20
    rect(d, x - 3, y - 3, x + tw + 3, y + th + 3, fill=TEXT)
    im.paste(thumb, (int(x * S), int(y * S)))
    pill(d, x + tw / 2, y + th + 6, label, col, 12, "c")


def callout(d, x, y, s, t, at):
    if t >= at: pill(d, x, y, s, BAD, 12, "c")


def scene(t):
    im, d = frame()
    title(d, "Players never see a half-loaded world",
          "ready-gate · shot-capture · unity-readiness · unreal-readiness")
    a, b = split(d, "Cover drops when the level loads", "Cover lifts when the world is ready")
    va = (a[0] + 12, a[1] + 42, a[2] - 12, a[3] - 40)
    vb = (b[0] + 12, b[1] + 42, b[2] - 12, b[3] - 40)
    vw = va[2] - va[0]

    # --- left: shown as soon as the level "loaded"
    SHOT_L = 1.3
    if t < .5:
        rect(d, *va, fill=(8, 10, 14))
        text(d, (va[0] + va[2]) / 2, (va[1] + va[3]) / 2, "Loading...", 14, MUTED, "sans", "mm")
    else:
        sharp = t >= 2.4
        trees = 0 if t < 3.0 else min(4, 1 + int((t - 3.0) / .3))
        shaders = t >= 2.0
        posed = t >= 2.8
        gy = world(d, va, sharp, trees, shaders, posed, t)
        if t < 2.4:
            callout(d, va[0] + vw * (HOUSE_X + .12), va[1] + 18, "blurry mip", t, .7)
        if not posed:
            callout(d, va[0] + vw * .5, gy - 78, "T-pose", t, .9)
        if not shaders:
            callout(d, va[0] + vw * ROCK_X, gy + 22, "shader compiling", t, 1.1)
        if 3.0 <= t < 4.3:
            callout(d, va[0] + vw * .5, gy - 96, "trees pop in", t, 3.0)
        flash(d, va, t, SHOT_L)
        thumb = shot(va, False, 0, False, False, 0)
        polaroid(im, d, va, thumb, "shot.png", BAD, t, SHOT_L)
    if t >= SHOT_L + .3:
        text(d, a[0] + 14, a[3] - 20, "screenshot taken mid-load", 13, BAD, "mono", "lm")

    # --- right: the cover stays up until every named condition is met
    LIFT = 3.7
    SHOT_R = 4.4
    k = phase(t, LIFT, LIFT + .5)
    world(d, vb, True, 4, True, True, t)
    if k < 1:
        cy1 = vb[3] - (vb[3] - vb[1]) * k
        rect(d, vb[0], vb[1], vb[2], cy1, fill=(8, 10, 14))
        if k == 0:
            conds = [("scene:Level1", .6), ("player", 1.0), ("camera", 1.4),
                     ("shaders", 2.0), ("textures", 2.6), ("settling", 3.3)]
            text(d, vb[0] + 16, vb[1] + 16, "ReadyGate waiting for", 13, MUTED)
            for i, (name, at) in enumerate(conds):
                yy = vb[1] + 44 + i * 22
                done = t >= at
                if done:
                    circle(d, vb[0] + 24, yy + 7, 7, fill=mix(GOOD, BG, .2))
                    line(d, [(vb[0] + 20, yy + 7), (vb[0] + 23, yy + 10), (vb[0] + 28, yy + 4)], BG, 2)
                else:
                    circle(d, vb[0] + 24, yy + 7, 7, outline=MUTED, width=1.5)
                text(d, vb[0] + 40, yy + 7, name, 13, TEXT if done else MUTED, "mono", "lm")
                if name == "settling" and not done and t >= 2.6:
                    n = min(2, int((t - 2.6) / .25))
                    text(d, vb[2] - 16, yy + 7, f"{n}/3 frames", 12, MUTED, "mono", "rm")
            pw = vb[2] - vb[0] - 32
            done = sum(t >= at for _, at in conds) / len(conds)
            rect(d, vb[0] + 16, vb[3] - 22, vb[0] + 16 + pw, vb[3] - 14, fill=LINE, r=4)
            rect(d, vb[0] + 16, vb[3] - 22, vb[0] + 16 + pw * done, vb[3] - 14, fill=GOOD, r=4)
    flash(d, vb, t, SHOT_R)
    polaroid(im, d, vb, shot(vb, True, 4, True, True, SHOT_R), "shot.png", GOOD, t, SHOT_R)
    if t >= LIFT:
        text(d, b[0] + 14, b[3] - 20, "GAM3READY: ok frames=3", 13, GOOD, "mono", "lm")
    if t >= SHOT_R + .3:
        pill(d, b[2] - 14, b[3] - 31, "ready=ok", GOOD, 12, "r")

    # fade out and back in so the loop restarts cleanly
    f = phase(t, SECONDS - .5, SECONDS)
    if f > 0:
        ov = Image.new("RGB", im.size, BG)
        top = im.crop((0, 0, W * S, 76 * S))
        im = Image.blend(im, ov, f)
        im.paste(top, (0, 0))
    return im


def main():
    run(scene, "ready_gate", SECONDS)


if __name__ == "__main__":
    main()
