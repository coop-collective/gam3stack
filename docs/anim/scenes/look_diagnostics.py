"""Catch flicker, shimmer and washed-out builds in PNGs: the three checks of look.mjs (unity-driver, ue-driver).

The small pictures are drawn here at 1x. The GAM3LOOK lines shown are what Tools/gam3/look.mjs printed for exactly
these pictures (run `python3 docs/anim/scenes/look_diagnostics.py dump DIR`, then look.mjs on DIR/*.png).
The heat pictures use the same rules as look.mjs (blink threshold 24, shimmer threshold 20)."""
import sys
from kit import *

SECONDS = 8.0
PW, PH = 224, 120            # picture size, output pixels
PHASE = 2.4                  # seconds each check is the active one
NF = 10                      # frames per burst

# Lines printed by look.mjs for these pictures (see module docstring).
OUT_BLINK = ["GAM3LOOK: FAILED blink", "frames=10 worst_percent=6.49", "limit=0.5"]
OUT_SHIMMER = ["GAM3LOOK: FAILED shimmer", "frames=10 percent=3.35", "limit=2"]
OUT_COMPARE = ["GAM3LOOK: FAILED compare", "contrast_loss_percent=28", "black_lift=12"]


def pixels(im):
    b = im.tobytes()
    return [tuple(b[i:i + 3]) for i in range(0, len(b), 3)]


def lum(c):
    return (c[0] * 54 + c[1] * 183 + c[2] * 19) >> 8


def room(seed_edge=None, crate=True, cart_x=None):
    """The test picture: a dim room, a lamp, a crate and its shadow. seed_edge jitters the shadow edge
    (shimmer); cart_x places a cart moving steadily along the floor (motion blink must ignore)."""
    im = Image.new("RGB", (PW, PH))
    d = ImageDraw.Draw(im)
    for y in range(PH):                                                    # wall, then floor: soft gradients
        c = mix((78, 84, 100), (40, 44, 54), y / 64) if y < 64 else mix((70, 66, 60), (124, 116, 102), (y - 64) / (PH - 64))
        d.line((0, y, PW, y), fill=c)
    for k in range(6, 0, -1):                                              # lamp glow
        g = 2 + k * 5
        d.ellipse((31 - g - 6, 23 - g - 6, 31 + g + 6, 23 + g + 6), fill=mix((78, 84, 100), (200, 170, 110), (7 - k) / 9))
    d.ellipse((18, 10, 44, 36), fill=(255, 214, 120))                      # lamp
    d.rectangle((29, 36, 33, 64), fill=(30, 32, 38))
    # shadow of the crate: a dark wedge whose right edge may crawl
    r = rng(seed_edge) if seed_edge is not None else None
    right, left = [], []
    for y in range(66, PH):
        x = 170 + (y - 66) * 0.6
        lx = 120 - (y - 66) * 0.3
        if r: x += r.choice((-5, -3, 3, 5)); lx += r.choice((-4, -2, 2, 4))
        right.append((x, y)); left.append((lx, y))
    d.polygon(right + left[::-1], fill=(14, 14, 18))
    if crate:
        d.rectangle((126, 34, 172, 76), fill=(170, 120, 70))
        d.rectangle((126, 34, 172, 76), outline=(110, 74, 40), width=3)
        d.line((126, 34, 172, 76), fill=(110, 74, 40), width=3)
    if cart_x is not None:
        d.rectangle((cart_x, 92, cart_x + 44, 108), fill=(90, 169, 255))
    return im


def blink_frames():
    return [room(crate=(k != 5), cart_x=8 + 4 * k) for k in range(NF)]


def shimmer_frames():
    return [room(seed_edge=100 + k) for k in range(NF)]


def washed(im):
    """The 'other' renderer: lifted blacks and lost contrast, as a web build lit on a different path."""
    return im.point(lambda v: int(34 + v * 0.72))


def heat(frames, kind):
    """A heat picture with the same rules as look.mjs: changed pixels red over the dimmed first frame."""
    L = [[lum(p) for p in pixels(f)] for f in frames]
    n = len(L[0]); mask = [0] * n
    if kind == "blink":
        for i in range(1, len(L) - 1):
            a, b, c = L[i - 1], L[i], L[i + 1]
            for p in range(n):
                if abs(b[p] - a[p]) > 24 and abs(b[p] - c[p]) > 24 and abs(a[p] - c[p]) < 12: mask[p] = 1
    else:
        for p in range(n):
            vs = [f[p] for f in L]
            if max(vs) - min(vs) > 20: mask[p] = 1
    out = Image.new("RGB", (PW, PH))
    out.putdata([BAD if mask[p] else (L[0][p] // 3,) * 3 for p in range(n)])
    return out


def hist(im, bins=64):
    h = [0] * bins
    for p in pixels(im): h[lum(p) * bins // 256] += 1
    return h


BLINK = blink_frames()
SHIMMER = shimmer_frames()
BLINK_HEAT = heat(BLINK, "blink")
SHIMMER_HEAT = heat(SHIMMER, "shimmer")
REF = room()
OTHER = washed(REF)
HREF, HOTH = hist(REF), hist(OTHER)


def paste(im, pic, x, y, alpha=1.0, under=None):
    pic = pic.resize((pic.width * S, pic.height * S), Image.NEAREST)
    if under is not None and alpha < 1:
        pic = Image.blend(under.resize(pic.size, Image.NEAREST), pic, alpha)
    im.paste(pic, (int(x * S), int(y * S)))


def result(d, x, y, lines, t, at, col=BAD):
    for i, s in enumerate(lines):
        if t >= at + i * .12:
            text(d, x, y + i * 18, typed(s, t - at - i * .12, 70), 12, col, "mono")


def fade_back(t):
    """1 while the loop runs, falling to 0 in the last moments so results reset cleanly."""
    return 1 - phase(t, SECONDS - .5, SECONDS - .1)


def panel(d, i, name, t):
    x0 = 16 + i * 260
    box = (x0, 78, x0 + 248, 380)
    on = i * PHASE <= t < (i + 1) * PHASE
    rect(d, *box, fill=PANEL, outline=mix(TEXT, LINE, .5) if on else LINE, r=10)
    pill(d, box[0] + 12, box[1] + 10, f"look.mjs {name}", TEXT if on else MUTED)
    return box, t - i * PHASE


def scene(t):
    im, d = frame()
    title(d, "Catch flicker, shimmer and washed-out builds in PNGs", "look.mjs · unity-driver · ue-driver")
    keep = fade_back(t)

    # ---- blink: the crate vanishes for one frame while a cart moves steadily
    box, lt = panel(d, 0, "blink", t)
    px, py = box[0] + 12, box[1] + 44
    play = 1.5
    if lt < 0 or lt >= play and keep < 1 and lt > PHASE * 3 - .5:
        cur = 0
    else:
        cur = min(NF - 1, int(max(0, lt) / play * NF)) if lt < play else NF - 1
    done = lt >= play and keep > 0
    k = 1.0 if lt >= play + .1 and keep > .5 else 0.0
    paste(im, BLINK[cur] if not done else BLINK[NF - 1], px, py)
    if k > 0:
        paste(im, BLINK_HEAT, px, py, k, BLINK[NF - 1])
    if 0 <= lt < play and cur == 5:
        rect(d, px + 120, py + 28, px + 178, py + 82, outline=BAD, width=2, r=3)
    strip_y = py + PH + 10
    _ticks(d, px, strip_y, cur if 0 <= lt < play else None, 5 if lt >= 5 / NF * play else None)
    text(d, px, strip_y + 24, "f05: crate gone, moving cart ignored" if k else "steady motion is ignored", 12, MUTED)
    if keep > 0: result(d, px, strip_y + 48, OUT_BLINK, t, play + .3, mix(BAD, PANEL, 1 - keep))

    # ---- shimmer: still camera, the shadow edge crawls
    box, lt = panel(d, 1, "shimmer", t)
    px, py = box[0] + 12, box[1] + 44
    playing = 0 <= lt < play
    cur = int(lt / play * NF) % NF if playing else 0
    paste(im, SHIMMER[cur], px, py)
    k = 1.0 if lt >= play + .1 and keep > .5 else 0.0
    if k > 0:
        paste(im, SHIMMER_HEAT, px, py, k, SHIMMER[0])
    pill(d, px + PW - 6, py + 6, "camera still", MUTED, 12, "r")
    _ticks(d, px, strip_y, cur if playing else None, None)
    text(d, px, strip_y + 24, "the shadow edge crawls" if k else "nothing should change", 12, MUTED)
    if keep > 0: result(d, px, strip_y + 48, OUT_SHIMMER, t, 1 * PHASE + play + .3, mix(BAD, PANEL, 1 - keep))

    # ---- compare: same view on two renderers, histograms of brightness
    box, lt = panel(d, 2, "compare", t)
    px, py = box[0] + 12, box[1] + 44
    hw = (PW - 8) / 2
    small = lambda pic: pic.resize((int(hw), int(hw * PH / PW)), Image.LANCZOS)
    th = hw * PH / PW
    paste(im, small(REF), px, py)
    k2 = phase(lt, .2, .6)
    if k2 > 0 or lt >= .6:
        paste(im, small(OTHER), px + hw + 8, py)
    else:
        rect(d, px + hw + 8, py, px + PW, py + th, fill=(16, 20, 26), r=3)
    text(d, px, py + th + 14, "desktop", 12, MUTED, "sans", "lm")
    text(d, px + hw + 8, py + th + 14, "web build", 12, MUTED, "sans", "lm")
    hy0, hy1 = py + th + 26, py + th + 84
    hk = phase(lt, .6, 1.2) if lt >= 0 else 0
    _hist(d, px, hy0, PW, hy1 - hy0, HREF, mix(MUTED, BG, .1), 1)
    if hk > 0:
        _hist(d, px, hy0, PW, hy1 - hy0, HOTH, WARN, hk)
        bx_ref = px + _black(REF) / 255 * PW
        bx_oth = px + _black(OTHER) / 255 * PW
        if lt >= 1.2 and keep > 0:
            line(d, [(bx_ref, hy0 + 2), (bx_ref, hy1)], TEXT, 1.5)
            line(d, [(bx_oth, hy0 + 2), (bx_oth, hy1)], WARN, 1.5)
            line(d, [(bx_ref + 2, hy0 + 6), (bx_oth - 2, hy0 + 6)], BAD, 2)
            line(d, [(bx_oth - 7, hy0 + 2), (bx_oth - 2, hy0 + 6), (bx_oth - 7, hy0 + 10)], BAD, 2)
            text(d, bx_oth + 6, hy0 + 6, "blacks lifted", 12, BAD, "bold", "lm")
    if lt >= 0:
        text(d, px, hy1 + 10, "0", 12, MUTED, "mono", "lm")
        text(d, px + PW, hy1 + 10, "255", 12, MUTED, "mono", "rm")
        text(d, px + PW / 2, hy1 + 10, "brightness", 12, MUTED, "sans", "mm")
    if keep > 0: result(d, px, strip_y + 48, OUT_COMPARE, t, 2 * PHASE + 1.4, mix(BAD, PANEL, 1 - keep))
    return im


def _ticks(d, x, y, cur, flag):
    cw = PW / NF
    for k in range(NF):
        col = LINE
        if flag is not None and k == flag: col = BAD
        if cur is not None and k == cur: col = BAD if k == 5 and flag == 5 else TEXT
        rect(d, x + k * cw + 1, y, x + (k + 1) * cw - 2, y + 8, fill=col, r=2)


def _hist(d, x, y, w, h, hs, col, k):
    """A smoothed brightness histogram as a filled curve; the top 14 px are left for the black-level arrow."""
    sm = [sum(hs[max(0, i - 1):i + 2]) / len(hs[max(0, i - 1):i + 2]) for i in range(len(hs))]
    top = max(sm)
    bw = w / len(sm)
    pts = [(x, y + h)] + [(x + (i + .5) * bw, y + h - (h - 14) * (v / top) ** .5 * k) for i, v in enumerate(sm)] + [(x + w, y + h)]
    d.polygon([(px * S, py * S) for px, py in pts], fill=mix(col, PANEL, .65))
    line(d, pts[1:-1], col, 1.5)
    line(d, [(x, y + h), (x + w, y + h)], LINE, 1)


def _black(im):
    """The black level as look.mjs measures it: the luminance below which the darkest twentieth lies."""
    hs = [0] * 256
    for p in pixels(im): hs[lum(p)] += 1
    n, seen, b = PW * PH, 0, 0
    while b < 255:
        seen += hs[b]
        if seen >= n / 20: break
        b += 1
    return b


def main():
    run(scene, "look_diagnostics", SECONDS)


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "dump":
        out = sys.argv[2]; os.makedirs(out, exist_ok=True)
        for k, f in enumerate(BLINK): f.save(f"{out}/blink{k:02d}.png")
        for k, f in enumerate(SHIMMER): f.save(f"{out}/shim{k:02d}.png")
        REF.save(f"{out}/ref.png"); OTHER.save(f"{out}/other.png")
    else:
        main()
