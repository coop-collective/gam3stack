"""Gaussian splats on a bending rig: moving only the centres (left) against transforming centre and covariance
together, Σ' = A Σ Aᵀ (right), as the unity-/unreal-gaussian-splats skills describe. Checks in the caption come
from the same skills and threejs-gaussian-splats."""
import math
from kit import *

SECONDS = 6.0
BEND = math.radians(80)
SKIN = [(214, 160, 110), (196, 132, 88), (232, 190, 140), (170, 112, 76)]


def rest_splats():
    """Splats of a two-bone limb in its rest pose, in limb-local pixels: (x, y, sx, sy, rot, colour)."""
    r = rng(7)
    out = []
    for _ in range(150):
        x = r.uniform(4, 236)
        half = 16 - 5 * (x / 240) + (3 if 105 < x < 135 else 0)   # tapers to the wrist, a little elbow bulk
        y = r.uniform(-half, half)
        out.append((x, y, r.uniform(8, 13), r.uniform(3.2, 5.0), r.uniform(-.25, .25), r.choice(SKIN)))
    r.shuffle(out)
    return out

SPLATS = rest_splats()
ELBOW = 120.0


def weight(x):
    """Lower-bone weight: blends across the elbow like linear blend skinning."""
    return ease((x - (ELBOW - 22)) / 44)


def bend(t):
    return BEND * (0.5 - 0.5 * math.cos(2 * math.pi * t / SECONDS))


def ellipse(d, cx, cy, a, b, rot, fill):
    c, s = math.cos(rot), math.sin(rot)
    pts = []
    for k in range(20):
        u = 2 * math.pi * k / 20
        ex, ey = a * math.cos(u), b * math.sin(u)
        pts.append(((cx + ex * c - ey * s) * S, (cy + ex * s + ey * c) * S))
    d.polygon(pts, fill=fill)


def limb(im, box, th, shape):
    """Draw the limb in a panel. shape=False moves centres only; True also applies A Σ Aᵀ."""
    d = ImageDraw.Draw(im, "RGBA")
    x0, y0, x1, y1 = box
    ox, oy = x0 + 70, y0 + 190                          # shoulder
    c, s = math.cos(-th), math.sin(-th)                 # screen y points down: bend upward
    for (x, y, sx, sy, rot, col) in SPLATS:
        w = weight(x)
        # lower bone: rotate about the elbow
        lx, ly = ELBOW + (x - ELBOW) * c - y * s, (x - ELBOW) * s + y * c
        px, py = (1 - w) * x + w * lx, (1 - w) * y + w * ly
        if shape:
            # A = (1 - w) I + w R, then Σ' = A Σ Aᵀ; draw from its eigen-decomposition
            a11, a12, a21, a22 = (1 - w) + w * c, -w * s, w * s, (1 - w) + w * c
            cr, sr = math.cos(rot), math.sin(rot)
            # Σ = Rot diag(sx², sy²) Rotᵀ
            s11 = cr * cr * sx * sx + sr * sr * sy * sy
            s12 = cr * sr * (sx * sx - sy * sy)
            s22 = sr * sr * sx * sx + cr * cr * sy * sy
            m11, m12 = a11 * s11 + a12 * s12, a11 * s12 + a12 * s22
            m21, m22 = a21 * s11 + a22 * s12, a21 * s12 + a22 * s22
            t11, t12, t22 = m11 * a11 + m12 * a12, m11 * a21 + m12 * a22, m21 * a21 + m22 * a22
            tr, det = t11 + t22, t11 * t22 - t12 * t12
            disc = math.sqrt(max(0.0, tr * tr / 4 - det))
            l1, l2 = tr / 2 + disc, max(1e-6, tr / 2 - disc)
            ang = 0.5 * math.atan2(2 * t12, t11 - t22)
            ea, eb, er = math.sqrt(l1), math.sqrt(l2), ang
        else:
            ea, eb, er = sx, sy, rot
        cx, cy = ox + px, oy + py
        ellipse(d, cx, cy, ea, eb, er, col + (70,))
        ellipse(d, cx, cy, ea * .55, eb * .55, er, col + (150,))
    # the rig
    ex, ey = ox + ELBOW, oy
    wx, wy = ex + (240 - ELBOW) * c, ey + (240 - ELBOW) * s
    for (ax, ay), (bx, by) in (((ox, oy), (ex, ey)), ((ex, ey), (wx, wy))):
        d.line([(ax * S, ay * S), (bx * S, by * S)], fill=(230, 237, 243, 150), width=2 * S)
    for (jx, jy) in ((ox, oy), (ex, ey), (wx, wy)):
        circle(d, jx, jy, 4, fill=BG, outline=TEXT, width=1.5)


def scene(t):
    im, d = frame()
    title(d, "Gaussian splats that hold up close and in motion",
          "threejs-gaussian-splats · unity-gaussian-splats · unreal-gaussian-splats")
    label = "Move centre and shape: Σ' = A Σ A"
    a, b = split(d, "Move the centres only", label + "  ", bottom=364)
    # SF has no superscript T glyph: draw a small raised T after the label instead
    tx = b[0] + 12 + 8 + text_w(label, 12, "bold")
    text(d, tx + 1, b[1] + 12, "T", 9, GOOD, "bold")
    th = bend(t)
    limb(im, a, th, False)
    limb(im, b, th, True)
    d = ImageDraw.Draw(im)
    text(d, (a[0] + a[2]) / 2, a[3] - 14, "Rest-pose shapes stay flat: streaks and gaps at the bend", 12, BAD, "sans", "ms")
    text(d, (b[0] + b[2]) / 2, b[3] - 14, "Each Gaussian turns and stretches with its bone", 12, GOOD, "sans", "ms")
    caption(d, "Then check a held-out close view, an occluder crossing both ways, the frame filled at the nearest distance")
    return im


def main():
    run(scene, "gaussian_splats", SECONDS)


if __name__ == "__main__":
    main()
