"""Assemble captured flight frames into the README hero, an animated WebP.

    python3 docs/anim/hero_webp.py FRAME_DIR OUT.webp ["label text"]

Full-frame foliage in motion is several times larger as a GIF; animated WebP keeps full colour at a few MB and
plays in every current browser, including on GitHub. The last frames cross-fade into the first so it loops.
"""
import glob, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from PIL import Image, ImageDraw
from kit import font, TEXT

FADE, MS = 10, 67   # cross-fade frames; frame time for 15 fps

def label(im, s):
    d = ImageDraw.Draw(im, "RGBA")
    f = font(11, "bold")
    w = f.getlength(s) / 2 + 20
    # font() is sized for 2x supersampling; draw at half size by scaling coordinates through a temp layer
    layer = Image.new("RGBA", (im.width * 2, im.height * 2), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    x0, y0 = 24, (im.height - 34) * 2
    ld.rounded_rectangle((x0, y0, x0 + w * 2, y0 + 44), radius=22, fill=(13, 17, 23, 170))
    ld.text((x0 + 20, y0 + 22), s, font=f, fill=TEXT + (255,), anchor="lm")
    im.paste(layer.resize(im.size, Image.LANCZOS), (0, 0), layer.resize(im.size, Image.LANCZOS))
    return im

def main(src, out, text=None):
    frames = [Image.open(p).convert("RGB").resize((800, 400), Image.LANCZOS) for p in sorted(glob.glob(os.path.join(src, "f*.png")))]
    body = frames[FADE:-FADE] if len(frames) > 3 * FADE else frames
    tail = [Image.blend(frames[-FADE + i], frames[i], (i + 1) / (FADE + 1)) for i in range(FADE)]
    seq = body + tail
    if text: seq = [label(im, text) for im in seq]
    seq[0].save(out, save_all=True, append_images=seq[1:], duration=MS, loop=0, quality=70, method=6)
    print(f"{os.path.basename(out)} {len(seq)} frames {os.path.getsize(out) // 1024} KB")

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
