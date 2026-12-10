"""Bake the generated ravine close canopy into an octahedral albedo/coverage atlas.

Requires Python 3.10+, numpy, Pillow and a C++17 compiler. The input is the 12 m,
ground-pivot canopy-close.glb from the ravine art workflow. Output is a new directory.
"""

import argparse
import hashlib
import io
import json
import math
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image


FRAMES = 8
FRAME_PIXELS = 96
CENTER = [0, 5, 0]
SCALE = 10 / 12


def read_canopy(path):
    data = path.read_bytes()
    if len(data) < 28 or struct.unpack_from("<4sII", data) != (b"glTF", 2, len(data)):
        raise ValueError("Expected a binary glTF 2.0 close tree")
    json_size, tag = struct.unpack_from("<I4s", data, 12)
    end = 20 + json_size
    if tag != b"JSON" or end + 8 > len(data) or struct.unpack_from("<I4s", data, end) != (len(data) - end - 8, b"BIN\0"):
        raise ValueError("Expected JSON and embedded BIN chunks in the close tree")
    model = json.loads(data[20:end])
    nodes = model.get("nodes", [])
    if (model.get("asset", {}).get("generator") != "gam3stack close tree baker" or
            model.get("extras", {}).get("paletteIndex") != 0 or len(nodes) != 1 or nodes[0].get("mesh") != 0 or
            set(nodes[0]) & {"matrix", "translation", "scale", "rotation", "skin"} or len(model.get("meshes", [])) != 1):
        raise ValueError("Expected canopy-close.glb with one identity node from the ravine close-tree baker")
    return model, memoryview(data)[end + 8:], hashlib.sha256(data).hexdigest()


def buffer_view(model, blob, index):
    if not isinstance(index, int) or not 0 <= index < len(model["bufferViews"]):
        raise ValueError("Invalid close-tree buffer view")
    view = model["bufferViews"][index]
    offset, size = view.get("byteOffset", 0), view["byteLength"]
    if view.get("buffer") != 0 or "byteStride" in view or offset < 0 or size < 0 or offset + size > len(blob):
        raise ValueError("Expected a contiguous embedded close-tree buffer view")
    return blob[offset:offset + size]


def attribute(model, blob, index, kind, component, dtype, columns):
    accessor = model["accessors"][index]
    if accessor["type"] != kind or accessor["componentType"] != component or "sparse" in accessor:
        raise ValueError(f"Expected a dense {kind} close-tree accessor of component type {component}")
    view = buffer_view(model, blob, accessor["bufferView"])
    offset = accessor.get("byteOffset", 0)
    count = accessor["count"]
    if count < 1 or offset < 0 or offset + count * columns * np.dtype(dtype).itemsize > len(view):
        raise ValueError("Invalid close-tree accessor bounds")
    return np.frombuffer(view, dtype=dtype, count=count * columns, offset=offset).reshape(count, columns)


def base_color(model, blob, slot):
    material = model["materials"][slot]
    pbr = material["pbrMetallicRoughness"]
    info = pbr["baseColorTexture"]
    mode = ("OPAQUE", "MASK")[slot]
    if (material.get("alphaMode", "OPAQUE") != mode or material.get("doubleSided") is not True or
            pbr.get("baseColorFactor", [1, 1, 1, 1]) != [1, 1, 1, 1] or
            info.get("texCoord", 0) != 0 or "extensions" in info):
        raise ValueError("Expected opaque wood and double-sided masked foliage with untransformed UV0")
    cutoff = material.get("alphaCutoff", 0.5) if slot else 0
    if slot and not math.isclose(cutoff, 0.35, abs_tol=1e-6):
        raise ValueError("Expected the close-tree leaf material's 0.35 alpha cutoff")
    texture = model["textures"][info["index"]]
    sampler = model["samplers"][texture["sampler"]]
    wrap = (10497, 33071)[slot]  # Wood repeats. The leaf atlas clamps to its edges.
    if any(sampler.get(axis, 10497) != wrap for axis in ("wrapS", "wrapT")):
        raise ValueError("Unexpected close-tree base-color sampler")
    image = model["images"][texture["source"]]
    with Image.open(io.BytesIO(buffer_view(model, blob, image["bufferView"]))) as source:
        return source.convert("RGBA"), cutoff


def write_geometry(model, blob, path):
    primitives = model["meshes"][0]["primitives"]
    if len(primitives) != 2 or len(model["materials"]) != 2:
        raise ValueError("Expected the close tree's wood and leaf primitives")
    triangles, materials, heights = [], [], []
    with path.open("wb") as output:
        output.write(struct.pack("<I", 2))
        for slot, primitive in enumerate(primitives):
            if primitive.get("material") != slot or primitive.get("mode", 4) != 4 or "targets" in primitive:
                raise ValueError("Expected indexed close-tree triangles ordered wood, then foliage")
            image, cutoff = base_color(model, blob, slot)
            output.write(struct.pack("<IIf", *image.size, cutoff))
            output.write(image.tobytes())
            attrs = primitive["attributes"]
            pos = attribute(model, blob, attrs["POSITION"], "VEC3", 5126, "<f4", 3)
            uv = attribute(model, blob, attrs["TEXCOORD_0"], "VEC2", 5126, "<f4", 2)
            indices = attribute(model, blob, primitive["indices"], "SCALAR", 5123, "<u2", 1).ravel()
            if (len(indices) % 3 or indices.max() >= len(pos) or len(pos) != len(uv) or
                    not np.isfinite(pos).all() or not np.isfinite(uv).all()):
                raise ValueError("Invalid close-tree positions, UVs or indices")
            heights.append((pos[:, 1].min(), pos[:, 1].max()))
            vertices = np.column_stack((pos.astype(float) * SCALE, uv))
            faces = vertices[indices.reshape(-1, 3)].astype("<f4")
            triangles.append(faces)
            materials.append(np.full(len(faces), slot, dtype="<u4"))
        if not np.allclose([min(x[0] for x in heights), max(x[1] for x in heights)], [0, 12], atol=1e-4):
            raise ValueError("Expected a ground-pivot canopy with a 12 m source height")
        count = sum(len(part) for part in triangles)
        output.write(struct.pack("<I", count))
        for part in triangles + materials:
            output.write(part.tobytes())
    return count


def views(hemispheres=1):
    result = []
    for row in range(FRAMES * hemispheres):
        for column in range(FRAMES):
            u, v = (2 * k / (FRAMES - 1) - 1 for k in (column, row % FRAMES))
            x, z = (u - v) / 2, (u + v) / 2
            y = 1 - abs(x) - abs(z)
            eye = np.array([x, y if row < FRAMES else -y, z])
            eye /= np.linalg.norm(eye)
            right = np.cross([0., 1., 0.], eye) if x or z else np.array([1., 0., 0.])
            right /= np.linalg.norm(right)
            up = np.cross(eye, right)
            result.append(dict(index=len(result), row=row, column=column, grid=[u, v],
                               viewToEye=eye.tolist(), viewRight=right.tolist(), viewUp=up.tolist()))
    return result


def dilate_rgb(tile):
    """Fill two transparent texels around each silhouette, keeping coverage unchanged."""
    result = tile.copy()
    occupied = result[:, :, 3] != 0
    for _ in range(2):
        previous, rgb = occupied.copy(), result[:, :, :3].copy()
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            source = np.roll(previous, (dy, dx), axis=(0, 1))
            if dy:
                source[0 if dy > 0 else -1, :] = False
            if dx:
                source[:, 0 if dx > 0 else -1] = False
            fill = source & ~occupied
            result[:, :, :3][fill] = np.roll(rgb, (dy, dx), axis=(0, 1))[fill]
            occupied |= fill
    return result


def bake(input_path, output_path, width, full_sphere=False, alpha_cutoff=0.35):
    if os.path.lexists(output_path):
        raise ValueError(f"Output already exists: {output_path}")
    if not math.isfinite(width) or width < 1:
        raise ValueError("Frame width must be finite and at least one metre")
    if not 0 < alpha_cutoff < 1:
        raise ValueError("Display alpha cutoff must be between zero and one, exclusive")
    model, blob, digest = read_canopy(input_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output_path.parent, prefix=".octahedral-") as temporary:
        scratch = Path(temporary)
        geometry, axes, rgba = (scratch / name for name in ("geometry.bin", "views.bin", "frames.rgba"))
        count = write_geometry(model, blob, geometry)
        hemispheres = 2 if full_sphere else 1
        layers = views(hemispheres)
        with axes.open("wb") as file:
            file.write(struct.pack("<IIf", FRAME_PIXELS, len(layers), width))
            file.write(np.array([[v["viewToEye"], v["viewRight"], v["viewUp"]] for v in layers], dtype="<f4").tobytes())
        executable = scratch / "raster"
        subprocess.run([os.environ.get("CXX", "c++"), "-std=c++17", "-O3", str(Path(__file__).with_name("raster.cpp")),
                        "-o", str(executable)], check=True)
        subprocess.run([str(executable), str(geometry), str(axes), str(rgba)], check=True)
        tiles = np.fromfile(rgba, dtype=np.uint8).reshape(len(layers), FRAME_PIXELS, FRAME_PIXELS, 4)
        ready = scratch / "ready"
        individual = ready / "views"
        individual.mkdir(parents=True)
        pixels_across = FRAMES * FRAME_PIXELS
        atlas = Image.new("RGBA", (pixels_across, pixels_across * hemispheres))
        for layer, tile in zip(layers, tiles):
            image = Image.fromarray(dilate_rgb(tile))
            image.save(individual / f"view-{layer['index']:02}.png")
            atlas.paste(image, (layer["column"] * FRAME_PIXELS, layer["row"] * FRAME_PIXELS))
        atlas.save(ready / "canopy-octa-rgba.png")
        meta = dict(format="gam3-octahedral-atlas-v1", image="canopy-octa-rgba.png", frames=FRAMES,
                    columns=FRAMES, rows=FRAMES * hemispheres, framePixels=FRAME_PIXELS, size=list(atlas.size),
                    frameWidthM=width, frameHeightM=width, center=CENTER, treeHeightM=10, alphaCutoff=alpha_cutoff,
                    source=input_path.name, sourceSha256=digest, sourceScale=SCALE, inputTriangles=count,
                    colorSpace="sRGB albedo", alpha="straight coverage, 4x4 samples per texel",
                    textureOrientation="row zero at top, positive viewUp toward top, positive viewRight toward right",
                    directionMapping="u=(x+z)/L1, v=(z-x)/L1, y>=0; u=v=-1 is the upper-left tile",
                    views=layers)
        if full_sphere:
            meta.update(format="gam3-octahedral-atlas-v2", hemispheres=2,
                        directionMapping="u=(x+z)/L1, v=(z-x)/L1; upper grid for y>=0, lower grid for y<0; "
                                         "u=v=-1 is the upper-left tile of each grid")
        (ready / "canopy-octa.json").write_text(json.dumps(meta, indent=2) + "\n")
        if os.path.lexists(output_path):
            raise ValueError(f"Output already exists: {output_path}")
        ready.rename(output_path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="Generated canopy-close.glb")
    parser.add_argument("output", type=Path, help="New atlas directory")
    parser.add_argument("--width", type=float, default=12., help="Orthographic frame size in metres (default 12)")
    parser.add_argument("--full-sphere", action="store_true", help="Bake a second grid for views below the tree center")
    parser.add_argument("--alpha-cutoff", type=float, default=0.35, help="Display coverage cutoff in the manifest")
    args = parser.parse_args()
    try:
        bake(args.input, args.output, args.width, args.full_sphere, args.alpha_cutoff)
    except (OSError, ValueError, KeyError, IndexError, TypeError, struct.error, subprocess.CalledProcessError) as error:
        sys.exit(f"Cannot bake close-canopy atlas: {error}")
