"""Shared style for the README animations: one size, palette, type and encoder.

Every scene script draws frames with Pillow and calls save_gif(). Frames are drawn at 2x and filtered down,
so lines and text stay smooth after GIF quantisation. Scenes are deterministic: no clock, seeded randomness.

    python3 -m pip install pillow     # ffmpeg must be on PATH
    python3 docs/anim/build.py         # every scene, or: python3 docs/anim/build.py ready_gate
"""
import math, os, random, shutil, subprocess, tempfile
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 800, 400          # output size; README shows it at 800 or at 400 in a two-up table
S = 2                    # supersampling factor
FPS = 20

BG      = (13, 17, 23)    # GitHub dark canvas, reads as a card on light and dark themes
PANEL   = (22, 27, 34)
LINE    = (48, 54, 61)
TEXT    = (230, 237, 243)
MUTED   = (139, 148, 158)
GOOD    = (63, 220, 151)  # gam3stack teal: the fixed lane
BAD     = (255, 93, 93)   # the broken lane
WARN    = (255, 181, 71)
BLUE    = (90, 169, 255)
VIOLET  = (188, 140, 255)
GRASS   = (98, 168, 84)
EARTH   = (150, 116, 78)
SKY     = (120, 170, 220)

_FONT_DIRS = ["/System/Library/Fonts", "/usr/share/fonts/truetype/dejavu", "C:/Windows/Fonts"]
_FONTS = {"sans": ["SFNS.ttf", "DejaVuSans.ttf", "segoeui.ttf"],
          "bold": ["SFNS.ttf", "DejaVuSans-Bold.ttf", "segoeuib.ttf"],
          "mono": ["SFNSMono.ttf", "Menlo.ttc", "DejaVuSansMono.ttf", "consola.ttf"]}
_cache = {}

def font(size, kind="sans"):
    """A font at output pixel size (scaled for supersampling)."""
    key = (size, kind)
    if key not in _cache:
        for d in _FONT_DIRS:
            for name in _FONTS[kind]:
                p = os.path.join(d, name)
                if os.path.exists(p):
                    f = ImageFont.truetype(p, size * S)
                    if kind == "bold":
                        try: f.set_variation_by_name("Bold")
                        except Exception: pass
                    elif kind == "sans":
                        try: f.set_variation_by_name("Regular")
                        except Exception: pass
                    _cache[key] = f
                    break
            if key in _cache: break
        else:
            _cache[key] = ImageFont.load_default()
    return _cache[key]

def frame(bg=BG):
    """A new supersampled frame and its draw handle. Draw in output pixels with the helpers, or multiply by S."""
    im = Image.new("RGB", (W * S, H * S), bg)
    return im, ImageDraw.Draw(im)

def sc(*v):
    return [x * S for x in v]

def rect(d, x0, y0, x1, y1, fill=None, outline=None, width=1, r=0):
    d.rounded_rectangle(sc(x0, y0, x1, y1), radius=r * S, fill=fill, outline=outline, width=width * S)

def line(d, pts, fill=TEXT, width=2):
    d.line([(x * S, y * S) for x, y in pts], fill=fill, width=int(width * S), joint="curve")

def circle(d, x, y, r, fill=None, outline=None, width=1):
    d.ellipse(sc(x - r, y - r, x + r, y + r), fill=fill, outline=outline, width=int(width * S))

def text(d, x, y, s, size=16, fill=TEXT, kind="sans", anchor="la"):
    d.text((x * S, y * S), s, font=font(size, kind), fill=fill, anchor=anchor)

def text_w(s, size=16, kind="sans"):
    return font(size, kind).getlength(s) / S

def pill(d, x, y, s, color, size=12, anchor="l"):
    """A small rounded label. anchor l/c/r is horizontal placement at x; y is the top."""
    w = text_w(s, size, "bold") + 16
    x0 = x if anchor == "l" else x - w / 2 if anchor == "c" else x - w
    rect(d, x0, y, x0 + w, y + size + 10, fill=mix(color, BG, .78), outline=color, r=(size + 10) / 2)
    text(d, x0 + w / 2, y + (size + 10) / 2, s, size, color, "bold", "mm")
    return w

def title(d, s, sub=None):
    """The scene's bold lead line at the top-left, with an optional muted subtitle."""
    text(d, 24, 18, s, 20, TEXT, "bold")
    if sub: text(d, 24, 46, sub, 13, MUTED)

def split(d, left="Without", right="With gam3stack", top=78, bottom=380, gap=16):
    """Two side-by-side panels for a wrong-vs-right demo. Returns their boxes (x0, y0, x1, y1)."""
    mid = W / 2
    a = (16, top, mid - gap / 2, bottom); b = (mid + gap / 2, top, W - 16, bottom)
    for box, label, col in ((a, left, BAD), (b, right, GOOD)):
        rect(d, *box, fill=PANEL, outline=LINE, r=10)
        pill(d, box[0] + 12, box[1] + 10, label, col)
    return a, b

def terminal(d, box, lines, size=13, cursor=False, t=0.0):
    """A terminal window. lines: list of (text, color). Draws the last lines that fit."""
    x0, y0, x1, y1 = box
    rect(d, x0, y0, x1, y1, fill=(10, 12, 16), outline=LINE, r=8)
    for i, c in enumerate((BAD, WARN, GOOD)):
        circle(d, x0 + 16 + i * 16, y0 + 13, 4.5, fill=mix(c, BG, .3))
    lh = size + 7
    fit = int((y1 - y0 - 34) // lh)
    shown = lines[-fit:] if fit > 0 else []
    for i, (s, col) in enumerate(shown):
        text(d, x0 + 14, y0 + 30 + i * lh, s, size, col, "mono")
    if cursor and int(t * 2) % 2 == 0:
        last = shown[-1][0] if shown else ""
        cx = x0 + 14 + text_w(last, size, "mono") + 2
        cy = y0 + 30 + (len(shown) - 1) * lh if shown else y0 + 30
        rect(d, cx, cy + 1, cx + size * .6, cy + size + 2, fill=TEXT)

def typed(s, t, cps=40):
    """The prefix of s that is typed after t seconds at cps characters per second."""
    return s[:max(0, min(len(s), int(t * cps)))]

def mix(a, b, k):
    return tuple(int(round(a[i] * (1 - k) + b[i] * k)) for i in range(3))

def ease(k):
    k = max(0.0, min(1.0, k)); return k * k * (3 - 2 * k)

def phase(t, start, end):
    """0..1 progress of t through [start, end], eased."""
    return ease((t - start) / (end - start)) if end > start else float(t >= end)

def rng(seed):
    return random.Random(seed)

def caption(d, s, color=MUTED):
    text(d, W / 2, H - 12, s, 12, color, "sans", "ms")

def finish(im):
    """Downsample a supersampled frame to output size."""
    return im.resize((W, H), Image.LANCZOS)

def save_gif(frames, name, fps=FPS, colors=128):
    """Encode frames (supersampled or final PIL images) to docs/img/anim/<name>.gif with ffmpeg's palette pass."""
    out = os.path.join(os.path.dirname(__file__), "..", "img", "anim", name + ".gif")
    out = os.path.abspath(out)
    tmp = tempfile.mkdtemp(prefix="gam3anim-")
    try:
        for i, im in enumerate(frames):
            if im.size != (W, H): im = finish(im)
            im.save(os.path.join(tmp, f"f{i:04d}.png"))
        src = ["-framerate", str(fps), "-i", os.path.join(tmp, "f%04d.png")]
        pal = os.path.join(tmp, "palette.png")
        subprocess.run(["ffmpeg", "-v", "error", "-y", *src, "-vf",
                        f"palettegen=max_colors={colors}:stats_mode=full", pal], check=True)
        subprocess.run(["ffmpeg", "-v", "error", "-y", *src, "-i", pal, "-lavfi",
                        "paletteuse=dither=sierra2_4a:diff_mode=rectangle", "-loop", "0", out], check=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    kb = os.path.getsize(out) / 1024
    print(f"{name}.gif {len(frames)} frames {kb:.0f} KB")
    return out

def run(scene, name, seconds, fps=FPS, **kw):
    """Render scene(t) -> image for t in [0, seconds) and save it as a looping GIF."""
    n = int(round(seconds * fps))
    return save_gif([scene(i / fps) for i in range(n)], name, fps, **kw)
