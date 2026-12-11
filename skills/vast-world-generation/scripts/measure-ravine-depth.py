"""Measure crest separation and visible terrain grade in a fixed ravine camera."""
import argparse
import array
from bisect import bisect_right
import itertools
import json
import math
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import zlib

DEFAULT_SIZE = (640, 400)
TILE_BYTES = 65 * 65 * 2
DEPTH_BANDS = (0, 256, 512, 1024, 2048, 4096, 8192)
LOW_GRADE = 1.28
HIGH_GRADE = 2.01
METHOD = (
    "Full two-sided fine R16 triangles, perspective-correct optical-axis depth, 0.12 m near clip. "
    "A crest needs a 200 m and 25% jump to farther terrain in the pixel above, at least four times "
    "the local two-pixel depth slope. Count edges at least five pixels below the skyline or top of "
    "frame, separated by five pixels. Omit cropped skylines from skyline and sky-to-crest metrics. "
    "Orange marks detected crests. The terrain depth bands count first-hit triangle grade in metres per metre. "
    "Terrain only. Thresholds are diagnostic."
)


def read_object(path):
    with path.open(encoding="utf-8") as stream:
        data = json.load(stream)
    if not isinstance(data, dict):
        raise ValueError(f"Expected a JSON object in {path}")
    return data


def world_number(value):
    return type(value) in (int, float) and abs(value) <= 2**53


def write_tiles(pack, world, target):
    if (world.get("format") != "gam3-ravine-v1" or world.get("cellSizeM") != 128
            or world.get("heightGridSize") != 65):
        raise ValueError("Expected gam3-ravine-v1 terrain with 128 m cells and 65 x 65 samples")
    low, high = world.get("terrainMinM"), world.get("terrainMaxM")
    if not world_number(low) or not world_number(high) or low >= high:
        raise ValueError("Expected finite increasing terrain height bounds")
    cells = world.get("cells")
    if not isinstance(cells, list) or not cells:
        raise ValueError("Expected at least one terrain cell")
    seen = set()
    with target.open("wb") as dest:
        for cell in cells:
            if not isinstance(cell, dict):
                raise ValueError("Invalid terrain cell")
            key = (cell.get("x"), cell.get("z"))
            if not all(type(v) is int and -(2**31) <= v < 2**31 for v in key) or key in seen:
                raise ValueError(f"Invalid or duplicate terrain cell {key}")
            seen.add(key)
            name = cell.get("height")
            if not isinstance(name, str) or not name or Path(name).is_absolute():
                raise ValueError(f"Expected relative height path in cell {key}")
            path = (pack / name).resolve(strict=True)
            if pack not in path.parents or not path.is_file():
                raise ValueError(f"Height path outside pack or not a file in cell {key}")
            with path.open("rb") as tile:
                data = tile.read(TILE_BYTES + 1)
            if len(data) != TILE_BYTES:
                raise ValueError(f"Expected {TILE_BYTES} R16 bytes in {path}")
            dest.write(f"{key[0]} {key[1]}\n".encode("ascii"))
            dest.write(data)


def frame_size(value):
    try:
        width, height = map(int, value.split("x"))
        if 1 <= width <= 4096 and 1 <= height <= 4096:
            return width, height
    except ValueError:
        pass
    raise argparse.ArgumentTypeError("expected WIDTHxHEIGHT with each dimension from 1 to 4096")


def read_views(path, names, from_manifest, size):
    data = read_object(path)
    width, height = size
    if from_manifest:
        entries = data.get("views")
        if not isinstance(entries, list):
            raise ValueError(f"Missing views list in {path}")
        data = {}
        for view in entries:
            if not isinstance(view, dict) or not isinstance(view.get("name"), str):
                raise ValueError(f"Invalid named view in {path}")
            if view["name"] in data:
                raise ValueError(f"Duplicate view {view['name']} in {path}")
            data[view["name"]] = view
    result = {}
    for name in names:
        pose = data.get(name)
        if name in result or not isinstance(pose, dict):
            raise ValueError(f"Unknown or repeated view {name!r} in {path}")
        for key in ("eye", "target"):
            xyz = pose.get(key)
            if not isinstance(xyz, list) or len(xyz) != 3 or not all(map(world_number, xyz)):
                raise ValueError(f"{name!r} needs finite XYZ coordinates for {key}")
        dx, dy, dz = [a - b for a, b in zip(pose["target"], pose["eye"])]
        length = math.hypot(dx, dy, dz)
        if length < 1e-9 or math.hypot(dx, dz) < 1e-10 * length:
            raise ValueError(f"{name!r} needs a nonzero view direction distinct from world up")
        fov = pose.get("fov", 55)
        if not world_number(fov) or not 0.001 <= fov <= 179.999:
            raise ValueError(f"Invalid vertical field of view for {name!r}")
        if pose.get("size", [width, height]) not in ([width, height], f"{width}x{height}"):
            raise ValueError(f"{name!r} specifies dimensions other than {width} x {height}")
        result[name] = {**pose, "fov": fov}
    return result


def quantile(values, fraction):
    if not values:
        return None
    ranked = sorted(values)
    return round(ranked[round((len(ranked) - 1) * fraction)], 1)


def crest_rows(column, skyline):
    rows = []
    for row in range(skyline + 5, len(column) - 3):
        near, far = column[row], column[row - 1]
        if near <= 0 or far - near < 200 or far < 1.25 * near:
            continue
        local_slope = max(1, abs(near - column[row + 2]) / 2, abs(far - column[row - 3]) / 2)
        if far - near >= 4 * local_slope and (not rows or row - rows[-1] >= 5):
            rows.append(row)
    return rows


def write_image(path, depths, edges, size):
    width, height = size

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = bytearray()
    for index, depth in enumerate(depths):
        if index % width == 0:
            rows.append(0)  # PNG row filter
        if index in edges:
            rows.extend((247, 77, 35))
        elif depth == 0:
            rows.extend((174, 215, 244))
        else:
            fade = max(0, min(1, math.log(max(1, depth) / 70) / math.log(6500 / 70)))
            rows.extend(int(a + (b - a) * fade) for a, b in zip((29, 42, 34), (222, 207, 174)))
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
                     + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def measure(depths, grades, pose, image_path, size):
    width, height = size
    skylines, skyline_depths, separations, first_steps, counts = [], [], [], [], []
    edges = set()
    for x in range(width):
        column = depths[x::width]
        sky = next((y for y, d in enumerate(column) if d), height)
        has_skyline = 0 < sky < height
        if has_skyline:
            skylines.append(sky)
            skyline_depths.append(column[sky])
        rows = crest_rows(column, sky)
        counts.append(len(rows))
        if not rows:
            continue
        near, far = column[rows[0]], column[rows[0] - 1]
        first_steps.append((rows[0] - sky if has_skyline else None, near, far, far - near))
        if has_skyline:
            separations.append(rows[-1] - sky)
        edges.update(y * width + x for y in rows)
    write_image(image_path, depths, edges, size)

    def percentage(count):
        return round(100 * count / width, 1)

    terrain_by_depth = [dict(minDepthM=minimum, maxDepthM=maximum, terrainPixels=0,
                             pixelsBelowLowGrade=0, pixelsAtOrAboveHighGrade=0)
                        for minimum, maximum in zip(DEPTH_BANDS, (*DEPTH_BANDS[1:], None))]
    for depth, grade in zip(depths, grades):
        if depth <= 0:
            continue
        band = terrain_by_depth[bisect_right(DEPTH_BANDS, depth) - 1]
        band["terrainPixels"] += 1
        band["pixelsBelowLowGrade"] += grade < LOW_GRADE
        band["pixelsAtOrAboveHighGrade"] += grade >= HIGH_GRADE

    runs = itertools.groupby(counts, key=bool)
    return {
        "camera": pose,
        "image": image_path.name,
        "skylineP05P95Px": [quantile(skylines, .05), quantile(skylines, .95)],
        "visibleSkylineColumnsPct": percentage(len(skylines)),
        "skylineMedianDepthM": quantile(skyline_depths, .5),
        "colsAnyCrestAtLeast16pxBelowSkyPct": percentage(sum(s >= 16 for s in separations)),
        "colsAnyCrestAtLeast32pxBelowSkyPct": percentage(sum(s >= 32 for s in separations)),
        "columnsWithCrestPct": percentage(len(first_steps)),
        "columnsWith2CrestsPct": percentage(sum(count >= 2 for count in counts)),
        "longestContiguousCrestColumns": max((sum(1 for _ in run) for hit, run in runs if hit), default=0),
        "medianSkyToFirstCrestPx": quantile([s[0] for s in first_steps if s[0] is not None], .5),
        "medianFirstNearDepthM": quantile([s[1] for s in first_steps], .5),
        "medianFirstFarDepthM": quantile([s[2] for s in first_steps], .5),
        "medianFirstDepthBreakM": quantile([s[3] for s in first_steps], .5),
        "terrainByDepth": terrain_by_depth,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pack", type=Path, help="directory containing world.json and its R16 tile files")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--views-from", type=Path, help="baseline world.json with a views list")
    source.add_argument("--cameras", type=Path, help="JSON object mapping names to camera poses")
    parser.add_argument("--view", action="append", required=True, help="view name, repeat for multiple")
    parser.add_argument("--size", type=frame_size, default=DEFAULT_SIZE, help="frame WIDTHxHEIGHT (default 640x400)")
    parser.add_argument("--output", type=Path, required=True, help="directory for metrics.json and PNGs")
    args = parser.parse_args()
    try:
        pack = args.pack.resolve(strict=True)
        world = read_object(pack / "world.json")
        camera_path = args.views_from or args.cameras
        poses = read_views(camera_path, args.view, args.views_from is not None, args.size)
        args.output.mkdir(parents=True, exist_ok=True)
        report = {"pack": str(args.pack), "cameraSource": str(camera_path),
                  "size": args.size, "method": METHOD,
                  "gradeThresholds": {"lowMPerM": LOW_GRADE, "highMPerM": HIGH_GRADE}, "results": {}}
        with tempfile.TemporaryDirectory(prefix="ravine-depth-") as temp, \
                tempfile.TemporaryDirectory(dir=args.output) as staging:
            work, stage = Path(temp), Path(staging)
            tiles, depth_file = work / "tiles", work / "depths"
            write_tiles(pack, world, tiles)
            binary = work / ("raster.exe" if os.name == "nt" else "raster")
            source = Path(__file__).resolve().parents[1] / "source" / "ravine-depth.cpp"
            subprocess.run([os.environ.get("CXX", "c++"), "-std=c++17", "-O3",
                            str(source), "-o", str(binary)], check=True)
            for i, (name, pose) in enumerate(poses.items(), 1):
                camera = [*args.size, world["terrainMinM"], world["terrainMaxM"], pose["fov"],
                          *pose["eye"], *pose["target"]]
                subprocess.run([str(binary), str(tiles), str(depth_file)],
                               input=" ".join(map(str, camera)), text=True, check=True)
                pixels = args.size[0] * args.size[1]
                samples = array.array("f", depth_file.read_bytes())
                if len(samples) != 2 * pixels:
                    raise ValueError("Raster output dimensions do not match the camera frame")
                report["results"][name] = measure(samples[:pixels], samples[pixels:], pose, stage / f"view-{i}.png", args.size)
            metrics = stage / "metrics.json"
            metrics.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
            for entry in report["results"].values():
                (stage / entry["image"]).replace(args.output / entry["image"])
            metrics.replace(args.output / metrics.name)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"{parser.prog}: {exc}\n")


if __name__ == "__main__":
    main()
