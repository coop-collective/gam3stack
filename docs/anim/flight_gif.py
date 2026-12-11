"""Assemble frames captured by flight.mjs into docs/img/anim/vast_world_flight.gif.

    node docs/anim/flight.mjs --pack PACK --url PREVIEW_URL --out FRAMES --frames 105 > FRAMES.log
    python3 docs/anim/flight_gif.py FRAMES FRAMES.log [COUNT]

Uses the first COUNT frames (default 96) at 15 fps, then cross-fades back to the first. A small HUD sits in the
sky: the lead line and the preview's own status line for each stop (fine, coarse and horizon cells, draw calls).
Rendered foliage is noisy and every pixel moves, so to stay near 3.5 MB the GIF is 560 x 280 (show it at width 800), the footage gets
a 1 px median and a light temporal denoise, a midtone lift, and one 40-colour palette chosen for coverage.
"""
import os, re, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(__file__))
from kit import *
from PIL import ImageEnhance

OW, OH = 560, 280
FPS_OUT = 15
FADE = 6
INK = (20, 32, 40)
COLORS = 64
LIFT = [round(255 * (v / 255) ** 0.82) for v in range(256)] * 3


def hud(status):
    """A transparent overlay drawn at 2x, downsampled to OW x OH."""
    layer = Image.new("RGBA", (OW * S, OH * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    text(d, 14, 12, "A 16 km world, streamed live in the browser", 14, INK + (235,), "bold")
    text(d, 14, 32, "vast-world-generation · Three.js preview · real capture", 12, INK + (170,))
    m = re.search(r"(\d+) fine cells · (\d+) coarse cells · (\d+) horizon cells.* · (\d+) draw calls", status)
    if m:
        fine, coarse, horizon, calls = (int(x) for x in m.groups())
        text(d, OW - 14, 13, f"{fine} fine · {coarse} coarse cells", 12, INK + (190,), "mono", "ra")
        text(d, OW - 14, 31, f"{horizon:,} horizon cells · {calls} draws", 12, INK + (190,), "mono", "ra")
    return layer.resize((OW, OH), Image.LANCZOS)


def main():
    frames_dir, log = sys.argv[1], sys.argv[2]
    count = int(sys.argv[3]) if len(sys.argv) > 3 else 96
    status = {}
    for ln in open(log, encoding="utf-8"):
        m = re.match(r"frame (\d+)/\d+ (.*)", ln.strip())
        if m: status[int(m.group(1)) - 1] = m.group(2)
    tmp = tempfile.mkdtemp(prefix="gam3flight-")
    try:
        # footage: scale, 1 px median, light temporal denoise (steadies palette indices between frames)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-framerate", str(FPS_OUT), "-i", os.path.join(frames_dir, "f%04d.png"),
                        "-frames:v", str(count), "-vf", f"scale={OW}:{OH}:flags=lanczos,median=radius=1,hqdn3d=0:0:8:8",
                        os.path.join(tmp, "g%04d.png")], check=True)
        shots = []
        for i in range(count):
            im = Image.open(os.path.join(tmp, f"g{i + 1:04d}.png")).convert("RGB")
            im = im.point(LIFT)                                  # lift the dark midtones
            shots.append(ImageEnhance.Contrast(im).enhance(1.05))
        seq = [Image.alpha_composite(im.convert("RGBA"), hud(status.get(i, ""))).convert("RGB") for i, im in enumerate(shots)]
        first = hud(status.get(0, ""))
        for k in range(1, FADE + 1):   # fade the footage back to the start; the HUD already shows the first stop
            im = Image.blend(shots[-1], shots[0], k / (FADE + 1))
            seq.append(Image.alpha_composite(im.convert("RGBA"), first).convert("RGB"))
        for i, im in enumerate(seq):
            im.save(os.path.join(tmp, f"s{i:04d}.png"))
        src = ["-framerate", str(FPS_OUT), "-i", os.path.join(tmp, "s%04d.png")]
        pal = os.path.join(tmp, "palette.png")
        out = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "img", "anim", "vast_world_flight.gif"))
        # one palette for the whole loop, chosen for coverage so the thin creek keeps its blue
        sample = Image.new("RGB", (OW, OH * 6))
        for k in range(6):
            sample.paste(seq[k * (len(seq) - 1) // 5], (0, OH * k))
        q = sample.quantize(colors=COLORS, method=Image.Quantize.MAXCOVERAGE)
        cols = q.getpalette()[:COLORS * 3]
        cols += cols[-3:] * (256 - COLORS)                       # paletteuse wants 16 x 16; repeats are unused
        Image.frombytes("RGB", (16, 16), bytes(cols)).save(pal)
        subprocess.run(["ffmpeg", "-v", "error", "-y", *src, "-i", pal, "-lavfi", "paletteuse=dither=none:diff_mode=rectangle",
                        "-loop", "0", out], check=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"vast_world_flight.gif {len(seq)} frames {os.path.getsize(out) / 1024:.0f} KB")


if __name__ == "__main__":
    main()
