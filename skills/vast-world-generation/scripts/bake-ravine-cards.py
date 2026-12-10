"""Bake the two Poly Haven ravine trees into masked glTF meshes."""

import argparse
import io
import json
import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile

import numpy as np
from PIL import Image, ImageFilter


def read_source(folder):
    """Open the fetched single-mesh glTF and its packed geometry accessors."""
    gltf = json.loads((folder / f"{folder.name}.gltf").read_text())
    nodes = gltf["nodes"]
    if len(nodes) != 1 or any(key in nodes[0] for key in ("matrix", "rotation", "translation", "scale")):
        raise ValueError(f"Expected one untransformed source mesh in {folder}")
    blob = (folder / gltf["buffers"][0]["uri"]).read_bytes()

    def accessor(index):
        entry = gltf["accessors"][index]
        view = gltf["bufferViews"][entry["bufferView"]]
        width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[entry["type"]]
        dtype = np.dtype({5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[entry["componentType"]])
        return np.ndarray((entry["count"], width), dtype, blob,
                          offset=view.get("byteOffset", 0) + entry.get("byteOffset", 0),
                          strides=(view.get("byteStride", width * dtype.itemsize), dtype.itemsize))

    return gltf, gltf["meshes"][nodes[0]["mesh"]]["primitives"], accessor


def load_triangles(folder, include_material=None):
    """Read geometric silhouettes with the source JPEG albedo sampled per triangle."""
    gltf, primitives, accessor = read_source(folder)
    positions, albedos = [], []
    for primitive in primitives:
        material = gltf["materials"][primitive["material"]]
        if include_material is not None and not include_material(material["name"]):
            continue
        triangles = accessor(primitive["indices"]).reshape(-1, 3)
        attrs = primitive["attributes"]
        positions.append(accessor(attrs["POSITION"])[triangles])
        texture = material["pbrMetallicRoughness"]["baseColorTexture"]
        transform = texture.get("extensions", {}).get("KHR_texture_transform", {})
        uv_set = transform.get("texCoord", texture.get("texCoord", 0))
        uv = accessor(attrs[f"TEXCOORD_{uv_set}"])[triangles].mean(axis=1)
        uv = (uv * transform.get("scale", (1, 1)) + transform.get("offset", (0, 0))) % 1
        image_index = gltf["textures"][texture["index"]]["source"]
        with Image.open(folder / gltf["images"][image_index]["uri"]) as image:
            rgb = np.asarray(image.convert("RGB"))
        h, w = rgb.shape[:2]
        albedos.append(rgb[np.minimum((uv[:, 1] * h).astype(int), h - 1),
                           np.minimum((uv[:, 0] * w).astype(int), w - 1)])
    return np.concatenate(positions), np.concatenate(albedos)


def compile_rasterizer(directory):
    compiler = os.environ.get("CXX") or next((c for c in ("clang++", "g++", "c++") if shutil.which(c)), None)
    if not compiler:
        raise ValueError("A C++17 compiler is required (set CXX to a clang++ or g++ executable).")
    executable = directory / ("rasterize-card.exe" if os.name == "nt" else "rasterize-card")
    subprocess.run([compiler, "-std=c++17", "-O2", str(Path(__file__).with_name("rasterize-card.cpp")),
                    "-o", str(executable)], check=True)
    return executable


def bake(positions, colors, layers, pixels, rasterize):
    lower = positions.min(axis=(0, 1))
    extent = positions.max(axis=(0, 1)) - lower
    if np.any(extent <= 0):
        raise ValueError("Source tree has empty bounds.")
    normals = np.cross(positions[:, 1] - positions[:, 0], positions[:, 2] - positions[:, 0])
    dominant = np.abs(normals).argmax(axis=1)
    centers = positions.mean(axis=1)
    normalized = (positions - lower) / extent
    stride = pixels + 4  # Two transparent padding texels on each edge of each tile.
    atlas_size = math.ceil(math.sqrt(layers * 3)) * stride
    atlas = np.zeros((atlas_size, atlas_size, 4), dtype=np.uint8)
    vertices, uvs, indices = [], [], []

    for axis, u_axis, v_axis in ((0, 2, 1), (1, 0, 2), (2, 0, 1)):
        layer = np.clip(((centers[:, axis] - lower[axis]) / extent[axis] * layers).astype(int), 0, layers - 1)
        for depth in range(layers):
            selected = np.flatnonzero((dominant == axis) & (layer == depth))
            if not len(selected):
                continue
            coordinates = normalized[selected]
            projected = np.ascontiguousarray(np.stack((coordinates[:, :, u_axis] * pixels,
                    (1 - coordinates[:, :, v_axis]) * pixels, coordinates[:, :, axis]), axis=-1), dtype=np.float32)
            rgb = np.ascontiguousarray(colors[selected])
            reply = subprocess.run([rasterize, str(len(selected)), str(pixels)],
                                   input=projected.tobytes() + rgb.tobytes(), stdout=subprocess.PIPE, check=True)
            tile = np.frombuffer(reply.stdout, np.uint8).reshape(pixels, pixels, 4).copy()
            covered = tile[:, :, 3] > 0
            ys, xs = np.nonzero(covered)
            if not len(xs):
                continue
            # Extend RGB into transparent neighbors to reduce black borders under texture filtering.
            bleed = np.asarray(Image.fromarray(tile[:, :, :3]).filter(ImageFilter.MaxFilter(3)))
            tile[:, :, :3][~covered] = bleed[~covered]
            left, right = max(0, int(xs.min()) - 1), min(pixels, int(xs.max()) + 2)
            top, bottom = max(0, int(ys.min()) - 1), min(pixels, int(ys.max()) + 2)
            row, column = divmod(axis * layers + depth, atlas_size // stride)
            ox, oy = column * stride + 2, row * stride + 2
            atlas[oy:oy + pixels, ox:ox + pixels] = tile
            base = len(vertices)
            plane = lower[axis] + extent[axis] * (depth + .5) / layers
            if layers == 1:
                # At skyline scale each axis has a single card. Put its image at
                # the projected-area centroid of the shell it represents.
                plane = np.average(centers[selected, axis], weights=np.abs(normals[selected, axis]))
            for x, y in ((left, bottom), (right, bottom), (right, top), (left, top)):
                p = np.zeros(3)
                p[axis] = plane
                p[u_axis] = lower[u_axis] + extent[u_axis] * x / pixels
                p[v_axis] = lower[v_axis] + extent[v_axis] * (1 - y / pixels)
                vertices.append(p)
                uvs.append(((ox + x) / atlas_size, (oy + y) / atlas_size))
            indices.extend((base, base + 1, base + 2, base, base + 2, base + 3))
    return np.asarray(vertices, "<f4"), np.asarray(uvs, "<f4"), np.asarray(indices, "<u2"), atlas


def write_glb(path, mesh, height, slot, cutoff, source_name, *, normals=None, double_sided=True, keep_xz=False):
    positions, uvs, indices, atlas = mesh
    lower, upper = positions.min(axis=0), positions.max(axis=0)
    pivot = (lower + upper) * .5
    pivot[1] = lower[1]
    if keep_xz:
        pivot[0] = pivot[2] = 0
    positions = np.asarray((positions - pivot) * (height / (upper[1] - lower[1])), "<f4")
    # Continuous crown normals give the cards a common lighting direction.
    if normals is None:
        center = (positions.max(axis=0) + positions.min(axis=0)) * .5
        radii = np.maximum((positions.max(axis=0) - positions.min(axis=0)) * .5, .001)
        normals = (positions - center) / (radii * radii)
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-6)

    if not double_sided:
        # glTF reverses the shading normal on the back of a double-sided face.
        # Keep the authored foliage lighting on both sides of each card.
        # Separate vertices keep importers from discarding coincident reversed faces.
        back_faces = indices.reshape(-1, 3)[:, [0, 2, 1]].ravel() + len(positions)
        positions = np.concatenate((positions, positions))
        normals = np.concatenate((normals, normals))
        uvs = np.concatenate((uvs, uvs))
        indices = np.concatenate((indices, back_faces)).astype("<u2", copy=False)

    blob = bytearray()
    views, accessors = [], []

    def view(data):
        blob.extend(bytes(-len(blob) % 4))
        index = len(views)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data)})
        blob.extend(data)
        return index

    def accessor(data, shape, component, bounds=False):
        index = len(accessors)
        entry = {"bufferView": view(data.tobytes()), "componentType": component, "count": len(data), "type": shape}
        if bounds:
            entry.update(min=data.min(axis=0).tolist(), max=data.max(axis=0).tolist())
        accessors.append(entry)
        return index

    attrs = {"POSITION": accessor(positions, "VEC3", 5126, True), "NORMAL": accessor(normals.astype("<f4"), "VEC3", 5126),
             "TEXCOORD_0": accessor(uvs, "VEC2", 5126)}
    primitive = {"attributes": attrs, "indices": accessor(indices, "SCALAR", 5123), "material": 0}
    png = io.BytesIO()
    Image.fromarray(atlas).save(png, format="PNG", compress_level=7)
    image_view = view(png.getvalue())
    blob.extend(bytes(-len(blob) % 4))
    gltf = {
        "asset": {"version": "2.0", "generator": "gam3stack ravine card baker"},
        "extras": {"source": source_name, "paletteIndex": slot, "heightM": height, "pivot": "ground-center"},
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"name": path.stem, "mesh": 0}],
        "meshes": [{"primitives": [primitive]}],
        "materials": [{"name": "Foliage", "alphaMode": "MASK", "alphaCutoff": cutoff, "doubleSided": double_sided,
                       "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0, "roughnessFactor": 1}}],
        "images": [{"bufferView": image_view, "mimeType": "image/png"}], "textures": [{"source": 0, "sampler": 0}],
        "samplers": [{"wrapS": 33071, "wrapT": 33071, "magFilter": 9729, "minFilter": 9987}],
        "buffers": [{"byteLength": len(blob)}], "bufferViews": views, "accessors": accessors,
    }
    header = json.dumps(gltf, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    with path.open("wb") as output:
        output.write(struct.pack("<4sIIII", b"glTF", 2, 28 + len(header) + len(blob), len(header), 0x4e4f534a))
        output.write(header)
        output.write(struct.pack("<II", len(blob), 0x004e4942))
        output.write(blob)
    print(f"{path.name}: {len(indices) // 3} triangles, {atlas.shape[1]}×{atlas.shape[0]} px atlas, {path.stat().st_size:,} bytes")


def cutout_atlas(source, material_name):
    glb = source.read_bytes()
    magic, version, total, json_size, tag = struct.unpack_from("<4sIII4s", glb)
    if (magic, version, total, tag) != (b"glTF", 2, len(glb), b"JSON"):
        raise ValueError("Expected a binary glTF 2.0 palette file.")
    gltf = json.loads(glb[20:20 + json_size])
    stock = next((material for material in gltf.get("materials", []) if material.get("name") == material_name), None)
    if not stock:
        return None
    texture_id = stock["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    image_id = gltf["textures"][texture_id]["source"]
    view = gltf["bufferViews"][gltf["images"][image_id]["bufferView"]]
    start = 28 + json_size + view.get("byteOffset", 0)
    with Image.open(io.BytesIO(glb[start:start + view["byteLength"]])) as stock_image:
        return stock_image.convert("RGBA") if "A" in stock_image.getbands() else None


def bake_ground_clump(source, destination, *, slope=False):
    """Stagger stock grass silhouettes in a short, contour-aligned strip."""
    source_rgba = cutout_atlas(source, "grass_medium_01")
    if source_rgba is None or source_rgba.size != (1024, 1024):
        return False

    atlas = Image.new("RGBA", (512, 128))
    samples = []
    # Three photographed groups from the lower part of the registered alpha atlas.
    boxes = [(208, 768, 501, 913), (604, 778, 838, 880), (606, 902, 814, 1024)]
    for index, box in enumerate(boxes):
        tuft = source_rgba.crop(box)
        tuft.thumbnail((161, 116), Image.Resampling.LANCZOS)
        x, y = 5 + index * 169, 6
        atlas.paste(tuft, (x, y))
        samples.append((x / 512, y / 128, (x + tuft.width) / 512, (y + tuft.height) / 128))

    positions, uvs, indices, normals = [], [], [], []
    # x/z centre, width, height, angle, texture group. Short diagonal tufts
    # thicken the strip when viewed along it without extending across the bank.
    cards = [(-1.47, .02, .91, .23, .15, 0), (-1.30, -.10, .62, .32, -.69, 2),
             (-.90, .13, .87, .35, -.12, 1), (-.73, -.12, .63, .24, .72, 2),
             (-.25, .08, 1.05, .27, -.24, 0), (-.22, -.15, .51, .32, -.60, 2),
             (.32, .04, .93, .32, .26, 0), (.48, .12, .56, .26, -.69, 2),
             (.86, -.06, .94, .25, -.23, 1), (1.01, .11, .51, .34, .76, 2),
             (1.47, -.01, .91, .22, .15, 0), (1.36, -.14, .62, .26, -.58, 1)]
    if slope:
        # Overlap irregular tuft groups on the wider root plane so the bank keeps
        # volume when viewed along the contour or from above.
        cards = []
        tufts = [(-1.31, -.78, 1.19, .29, .25), (-.81, -.34, 1.07, .35, -.61), (-.24, -.84, 1.11, .31, -.22),
                 (.31, -.37, 1.26, .31, .51), (1.03, -.68, 1.28, .35, .49), (1.31, .36, 1.16, .29, -.32),
                 (.59, .77, 1.18, .31, -.48), (-.24, .93, 1.22, .31, .10), (-1.21, .61, 1.24, .25, .41)]
        for i, (x, z, width, height, angle) in enumerate(tufts):
            cards.append((x,z,width,height,angle,i % 3))
            cards.append((x+.05,z+.03,.68*width,.87*height,angle+1.23,(i+2) % 3))
    for x, z, width, height, angle, sample in cards:
        dx, dz = .5 * width * math.cos(angle), .5 * width * math.sin(angle)
        lean_x, lean_z = .10 * math.sin(angle), -.10 * math.cos(angle)
        a, b, c, d = samples[sample]
        offset = len(positions)
        positions.extend(((x - dx, 0, z - dz), (x + dx, 0, z + dz),
                          (x + dx + lean_x, height, z + dz + lean_z), (x - dx + lean_x, height, z - dz + lean_z)))
        uvs.extend(((a, d), (c, d), (c, b), (a, b)))
        indices.extend((offset, offset + 1, offset + 2, offset, offset + 2, offset + 3))
        normals.extend(((.28 * math.sin(angle), .96, .28 * math.cos(angle)),) * 4)
    mesh = (np.asarray(positions, "<f4"), np.asarray(uvs, "<f4"), np.asarray(indices, "<u2"), np.asarray(atlas))
    write_glb(destination, mesh, .35, 3, .34, "grass_medium_01",
              normals=np.asarray(normals, "<f4"), double_sided=False)
    return True


PERIWINKLE_LEAVES = (((103, 76), (191, 88), 24), ((298, 44), (386, 63), 21),
                     ((389, 148), (290, 167), 26), ((279, 366), (383, 357), 27))


def bake_bank_shrub(source, destination, *, medium=False):
    """Build an upright shrub from six stems with photographed leaves."""
    scan = cutout_atlas(source, "periwinkle_plant")
    if scan is None:
        return False
    atlas = np.array(scan.resize((512, 512), Image.Resampling.LANCZOS))
    atlas[:16, :16] = (83, 70, 46, 255)
    # Petiole, tip and half-width of registered leaves in the scan.
    positions, uvs, indices, normals = [], [], [], []

    def strip(rows, pixels, normal):
        first = len(positions)
        for points, texels in zip(rows, pixels):
            positions.extend(points)
            uvs.extend(p / 512 for p in texels)
            normals.extend([normal] * len(points))
        columns = len(rows[0])
        for row in range(len(rows) - 1):
            for column in range(columns - 1):
                base = first + row * columns + column
                indices.extend((base, base + columns, base + 1,
                                base + 1, base + columns, base + columns + 1))

    up = np.asarray((0., 1., 0.))
    for branch, (reach, rise) in enumerate(((.53, .81), (.67, .79), (.65, .92), (.58, .72), (.68, .85), (.48, 1.02))):
        angle = branch * math.tau / 6
        outward = np.asarray((math.cos(angle), 0., math.sin(angle)))
        across = np.cross(outward, up)

        def stem(t):
            return outward * (reach * t**1.25) + up * (rise * t)

        times = (0., 1.) if medium else (0., .45, 1.)
        for facing in (across, outward):
            strip([[stem(t) + side * facing * (.018 - .013 * t) for side in (-1, 1)] for t in times],
                  [[np.asarray((8, 8))] * 2 for t in times], up)
        for leaf, t in enumerate((.40, .59, .73, .82, .93, 1.)):
            turn = (-1.22, 1.09, -.71, .74, -1.5, .17)[leaf] * (-1 if branch % 2 else 1)
            direction = math.cos(turn) * outward + math.sin(turn) * across
            lateral = np.cross(direction, up)
            length = (.38, .47, .46, .38, .37, .31)[leaf] * (1 - .035 * (branch % 3))
            lift = (-.39, -.24, .49, -.43, .20, .61)[(leaf + branch) % 6]
            roll = .45 if (leaf + branch) % 2 else -.48
            normal = up - lift * direction - roll * lateral
            normal /= np.linalg.norm(normal)
            start, tip, width = PERIWINKLE_LEAVES[(branch + leaf) % len(PERIWINKLE_LEAVES)]
            start, tip = np.asarray(start), np.asarray(tip)
            uv_axis = tip - start
            uv_across = np.asarray((-uv_axis[1], uv_axis[0])) * (width / np.linalg.norm(uv_axis))
            sides = (-1, 1) if medium else (-1, 0, 1)
            strip([[stem(t) + u * length * direction + side * .35 * length * lateral
                    + (u * lift * length + .35 * length * (roll * side - .22 * abs(side))) * up
                    for side in sides] for u in (0., 1.)],
                  [[start + u * uv_axis + side * uv_across for side in sides] for u in (0., 1.)],
                  normal)

    mesh = (np.asarray(positions, "<f4"), np.asarray(uvs, "<f4"), np.asarray(indices, "<u2"), atlas)
    write_glb(destination, mesh, 1.2, 2, .35, "periwinkle_plant",
              normals=np.asarray(normals, "<f4"), double_sided=False)
    return True


def bake_wall_ivy(source, destination):
    """Grow interleaved leaves over five uneven runners from the stock vine root."""
    scan = cutout_atlas(source, "periwinkle_plant")
    if scan is None:
        return False
    atlas = np.array(scan.resize((512, 512), Image.Resampling.LANCZOS))
    atlas[:, :, :3] = np.rint(atlas[:, :, :3] * np.asarray((.78, .89, .77))).astype(np.uint8)
    atlas[:16, :16] = (74, 66, 43, 255)
    positions, uvs, normals, indices = [], [], [], []

    def quad(points, pixels, normal):
        first = len(positions)
        positions.extend(points)
        uvs.extend(np.asarray(pixels) / 512)
        normals.extend([normal / np.linalg.norm(normal)] * 4)
        indices.extend(first + i for i in (0, 1, 2, 0, 2, 3))

    root = np.asarray((.015, 1.782, -.744))
    crown = np.asarray((-.09, 2, -.50))
    stems = ((-.47, .32, 8), (-.29, .09, 12), (.0, 0., 12), (.26, .19, 11), (.46, .58, 7))
    for strand, (spread, end, count) in enumerate(stems):
        shoulder = np.asarray((spread * .35, 1.84 - .04 * (strand % 3), -.40))

        def runner(t):
            return np.asarray((spread * math.sin(t * 1.55) + .044 * math.sin(8 * t + strand),
                               shoulder[1] * (1 - t) + end * t,
                               .06 - .46 * (1 - t)**2))

        path = [root, crown if strand == 2 else shoulder, *(runner(t) for t in (0., .25, .60, 1.))]
        for a, b in zip(path, path[1:]):
            offset = np.asarray((.012, 0, 0))
            quad((a - offset, b - offset, b + offset, a + offset), [(8, 8)] * 4, np.asarray((0., 0.3, 1.)))
        for i in range(count):
            t = .055 + .83 * (i / (count - 1)) ** 1.12
            side = -1 if (strand + i) % 2 else 1
            foot = runner(t)
            # A finite taper preserves individual silhouettes and open space between the dangling tips.
            size = (.23 + .042 * math.sin(strand + i * 2.2)) * (1 - .34 * t)
            axis = np.asarray((.84 * side, -.51 + .17 * math.sin(i + strand), .18 * math.cos(i * 3)))
            lateral = np.asarray((-axis[1], axis[0], .23 * math.sin(i + strand)))
            lateral /= np.linalg.norm(lateral)
            end_point = foot + size * axis
            width = size * .34
            a, b, half_width = PERIWINKLE_LEAVES[(strand + i) % len(PERIWINKLE_LEAVES)]
            a, b = np.asarray(a), np.asarray(b)
            direction = b - a
            uv_side = np.asarray((-direction[1], direction[0])) * (half_width / np.linalg.norm(direction))
            quad((foot - lateral * width, end_point - lateral * width, end_point + lateral * width, foot + lateral * width),
                 (a - uv_side, b - uv_side, b + uv_side, a + uv_side), np.asarray((side * .27, .35, 1.)))

    mesh = (np.asarray(positions, "<f4"), np.asarray(uvs, "<f4"), np.asarray(indices, "<u2"), atlas)
    write_glb(destination, mesh, 2, 5, .35, "periwinkle_plant",
              normals=np.asarray(normals, "<f4"), double_sided=False, keep_xz=True)
    return True


def make_palette(base, output):
    models = [None] * 7
    if base is not None:
        entries = json.loads((base / "palette.json").read_text())["models"]
        if len(entries) != 7:
            raise ValueError("The base art palette must have seven model slots.")
        for index, label in ((2, "shrub"), (3, "ground"), (4, "rock"), (5, "vine")):
            if entries[index] is None:
                continue
            file = (base / entries[index]).resolve()
            if not file.is_relative_to(base.resolve()) or file.suffix.lower() != ".glb":
                raise ValueError(f"Use a local GLB for base palette slot {index}.")
            models[index] = label + ".glb"
            shutil.copyfile(file, output / models[index])
    return models


def copy_surfaces(source, output):
    index = source / "surfaces.json"
    if not index.is_file():
        return None
    surfaces = json.loads(index.read_text())
    assets = output / "surfaces"
    assets.mkdir()
    result = {}
    for layer in ("forestFloor", "cliff", "riverbed"):
        material = surfaces[layer]
        tile = material["tileM"]
        if not math.isfinite(tile) or tile <= 0:
            raise ValueError(f"Invalid metre scale for {layer}.")
        entry = {"tileM": tile}
        for role in ("color", "normal", "orm"):
            file = (source / material[role]).resolve()
            if not file.is_relative_to(source.resolve()) or file.suffix.lower() not in (".jpg", ".png"):
                raise ValueError(f"Use a local JPG or PNG for {layer} {role}.")
            name = f"{layer}_{role}{file.suffix.lower()}"
            shutil.copyfile(file, assets / name)
            entry[role] = f"surfaces/{name}"
        result[layer] = entry
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--base-art", type=Path, help="Existing seven-slot palette to retain shrub, ground, rock and vine GLBs.")
    parser.add_argument("--layers", type=int, choices=range(2, 33), default=8, metavar="2..32")
    parser.add_argument("--pixels", type=int, choices=range(64, 513), default=192, metavar="64..512")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Choose a new output directory.")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".gam3-cards-", dir=args.output.parent) as temporary:
        staging = Path(temporary) / "art"
        staging.mkdir()
        models = make_palette(args.base_art, staging)
        palette = {"attribution": "Poly Haven", "models": models}
        rasterize = compile_rasterizer(Path(temporary))
        for source, variants in [("island_tree_02", [(0, "canopy", 12, args.layers, args.pixels, .375),
                                                     (6, "canopy-proxy", 10, 4, 128, .25)]),
                                 ("tree_small_02", [(1, "subcanopy", 4, args.layers, args.pixels, .375)])]:
            vertices, colors = load_triangles(args.sources / source)
            for slot, label, height, layers, pixels, cutoff in variants:
                mesh = bake(vertices, colors, layers, pixels, rasterize)
                models[slot] = label + ".glb"
                write_glb(staging / models[slot], mesh, height, slot, cutoff, source, double_sided=slot != 6)
                if slot == 6:
                    skyline = "canopy-skyline.glb"
                    mesh = bake(vertices, colors, 1, 96, rasterize)
                    write_glb(staging / skyline, mesh, height, slot, .33, source, double_sided=False)
                    palette["skylineCanopyModel"] = skyline
        if models[3] and bake_ground_clump(staging / models[3], staging / "ground-medium.glb"):
            palette["mediumGroundModel"] = "ground-medium.glb"
            if bake_ground_clump(staging / models[3], staging / "ground-slope.glb", slope=True):
                palette["slopeGroundModel"] = "ground-slope.glb"
        if models[5] and bake_bank_shrub(staging / models[5], staging / "shrub-bank.glb"):
            palette["bankShrubModel"] = "shrub-bank.glb"
            if bake_bank_shrub(staging / models[5], staging / "shrub-bank-medium.glb", medium=True):
                palette["mediumBankShrubModel"] = "shrub-bank-medium.glb"
        if models[5] and bake_wall_ivy(staging / models[5], staging / "ivy.glb"):
            palette["ivyModel"] = "ivy.glb"
        if (surfaces := copy_surfaces(args.sources, staging)) is not None:
            palette["surfaces"] = surfaces
        (staging / "palette.json").write_text(json.dumps(palette, indent=2) + "\n")
        if args.output.exists():
            parser.error("The output directory was created during the bake.")
        staging.rename(args.output)



if __name__ == "__main__":
    main()
