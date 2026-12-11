"""Bake a larger repeating cliff surface from the current palette's real rock textures."""

import argparse
import json
import math
from pathlib import Path
import shutil
import tempfile

import numpy as np
from PIL import Image


SIZE = 2048
REPEATS = 4
ROLES = ("color", "normal", "orm")


def sample_periodic(image, u, v):
    height, width, _ = image.shape
    x, y = u * width - 0.5, v * height - 0.5
    x0, y0 = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
    fx, fy = (x - x0)[:, :, None], (y - y0)[:, :, None]
    left, right = x0 % width, (x0 + 1) % width
    top, bottom = y0 % height, (y0 + 1) % height
    above = image[top, left] * (1 - fx) + image[top, right] * fx
    below = image[bottom, left] * (1 - fx) + image[bottom, right] * fx
    return above * (1 - fy) + below * fy


def bake_map(source, output, role, phase):
    with Image.open(source) as texture:
        image = np.array(texture.convert("RGB"), np.float32) / 255
    if role == "color":
        image = np.where(image < 0.04045, image / 12.92, ((image + 0.055) / 1.055) ** 2.4)
    elif role == "normal":
        image = 2 * image - 1
    average = image.mean(axis=(0, 1))

    uv = (np.arange(SIZE, dtype=np.float32) + 0.5) / SIZE * REPEATS
    cell = np.floor(uv).astype(int)
    f = uv - cell
    transition = f * f * (3 - 2 * f)
    result = np.empty((SIZE, SIZE, 3), np.uint8)
    # Work in strips to bound memory. Wrap the offset lattice at the new tile's edges.
    for start in range(0, SIZE, 128):
        rows = slice(start, start + 128)
        samples = np.zeros((len(uv[rows]), SIZE, 3), np.float32)
        weight_squared = np.zeros(samples.shape[:2], np.float32)
        for dz, dx in ((0, 0), (0, 1), (1, 0), (1, 1)):
            offsets = phase[(cell[rows] + dz)[:, None] % REPEATS, (cell + dx)[None, :] % REPEATS]
            wx = transition if dx else 1 - transition
            wz = transition[rows] if dz else 1 - transition[rows]
            weight = (wz[:, None] * wx[None, :]).astype(np.float32)
            u = uv[None, :] + offsets[:, :, 0]
            v = uv[rows, None] + offsets[:, :, 1]
            samples += (sample_periodic(image, u, v) * weight[:, :, None]).astype(np.float32)
            weight_squared += weight ** 2
        # Recover some contrast lost in blending translated parts of the scan.
        contrast = np.minimum(1.44, 1 / np.sqrt(weight_squared))[:, :, None]
        if role == "color":
            linear = np.clip(average + (samples - average) * contrast, 0, 1)
            samples = np.where(linear < 0.0031308, 12.92 * linear, 1.055 * linear ** (1 / 2.4) - 0.055)
        elif role == "normal":
            samples[:, :, :2] *= contrast
            samples /= np.maximum(np.linalg.norm(samples, axis=2, keepdims=True), 1e-6)
            samples = 0.5 + 0.5 * samples
        result[rows] = np.rint(np.clip(samples, 0, 1) * 255).astype(np.uint8)
    Image.fromarray(result).save(output, quality=92, subsampling=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_palette", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--cliff-scan", type=Path, metavar="DIRECTORY",
                        help="Bake fractured strata using this cliff_side scan (color.jpg, normal.jpg, orm.jpg) "
                             "and the base palette's lichen rock.")
    args = parser.parse_args()
    base = args.base_palette.resolve()
    output = args.output.resolve()
    if output.exists() or output.is_relative_to(base):
        parser.error("Use a new output directory outside the base palette.")
    palette = json.loads((base / "palette.json").read_text())
    cliff = palette.get("surfaces", {}).get("cliff", {})
    tile = cliff.get("tileM", 4)
    if any(not isinstance(cliff.get(role), str) or not cliff[role] for role in ROLES):
        parser.error("The base palette needs color, normal, and ORM maps for its cliff surface.")
    if type(tile) not in (int, float) or not math.isfinite(tile) or tile <= 0:
        parser.error("The cliff needs a positive tileM.")
    sources = {role: (base / cliff[role]).resolve() for role in ROLES}
    if any(not path.is_relative_to(base) or not path.is_file() for path in sources.values()):
        parser.error("Use local color, normal, and ORM maps for the cliff.")

    scan = None
    if args.cliff_scan:
        scan = {role: args.cliff_scan / f"{role}.jpg" for role in ROLES}
        if any(not path.is_file() for path in scan.values()):
            parser.error("--cliff-scan needs color.jpg, normal.jpg, and orm.jpg.")

    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".cliff-bake-", dir=output.parent) as scratch:
        staging = Path(scratch) / "art"
        shutil.copytree(base, staging, symlinks=True)
        maps = staging / "cliff-macro"
        maps.mkdir()
        if scan:
            from ravine_strata import bake_strata
            bake_strata(scan, sources, maps, SIZE, sample_periodic)
            cliff["tileM"] = 32
        else:
            phase = np.random.default_rng(42).uniform(0, 1, (REPEATS, REPEATS, 2)).astype(np.float32)
            for role, source in sources.items():
                bake_map(source, maps / f"{role}.jpg", role, phase)
            cliff["tileM"] = tile * REPEATS
        for role in ROLES:
            cliff[role] = (maps / f"{role}.jpg").relative_to(staging).as_posix()
        (staging / "palette.json").write_text(json.dumps(palette, indent=2) + "\n")
        staging.rename(output)
    print(f"{output}: {SIZE} px cliff maps, {cliff['tileM']:g} m repeat")


if __name__ == "__main__":
    main()
