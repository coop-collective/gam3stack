"""Apply the 54-triangle strip recipe to a prepared, single-mesh Poly Haven grass GLB."""

import hashlib
import json
import os
import struct
import sys
import tempfile
from pathlib import Path

import numpy as np


# Components are sorted by their geometric face signatures. The recipe was fitted to
# alpha-tested silhouettes from 21 views of grass_medium_01_mid_a_LOD0 at 105 triangles.
SOURCE = "0258ea0e90daf493788187f42cd4f473250871e3af8b58e6323e6556a97d00fd"
WIDTHS = (0, 1, 1.25, 1.55, 1.90, 2.25)
RECIPE = "051150001011501011000010010011000111505100015011515300505001150110150114011112150200"


def node_transform(node):
    if "matrix" in node:
        return np.asarray(node["matrix"], dtype=float).reshape(4, 4).T
    x, y, z, w = node.get("rotation", (0, 0, 0, 1))
    skew = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    transform = np.eye(4)
    transform[:3, :3] = (np.eye(3) + 2 * (w * skew + skew @ skew)) * node.get("scale", (1, 1, 1))
    transform[:3, 3] = node.get("translation", (0, 0, 0))
    return transform


def simplify(document, binary):
    if len(document.get("nodes", [])) != 1 or len(document.get("meshes", [])) != 1:
        return False
    node = document["nodes"][0]
    primitives = document["meshes"][0]["primitives"]
    if node.get("mesh") != 0 or len(primitives) != 1 or primitives[0].get("mode", 4) != 4:
        return False
    primitive = primitives[0]
    if "indices" not in primitive or not {"POSITION", "TEXCOORD_0"} <= primitive["attributes"].keys():
        return False

    def accessor(index, kind, dimensions, allowed):
        a = document["accessors"][index]
        dtype = {5123: "<u2", 5125: "<u4", 5126: "<f4"}.get(a["componentType"])
        if a["type"] != kind or dtype not in allowed or "sparse" in a or "bufferView" not in a:
            return None
        view = document["bufferViews"][a["bufferView"]]
        width = np.dtype(dtype).itemsize
        stride = view.get("byteStride", width * dimensions)
        offset = a.get("byteOffset", 0)
        count = a["count"]
        if view.get("buffer", 0) != 0 or count < 1 or stride < width * dimensions or offset < 0 or (
                offset + (count - 1) * stride + width * dimensions > view["byteLength"]):
            raise ValueError("Invalid grass accessor bounds")
        return np.ndarray((count, dimensions), dtype=dtype, buffer=binary,
                          offset=view.get("byteOffset", 0) + offset, strides=(stride, width))

    pos_id = primitive["attributes"]["POSITION"]
    pos = accessor(pos_id, "VEC3", 3, {"<f4"})
    uv = accessor(primitive["attributes"]["TEXCOORD_0"], "VEC2", 2, {"<f4"})
    indices = accessor(primitive["indices"], "SCALAR", 1, {"<u2", "<u4"})
    if pos is None or uv is None or indices is None or indices.size != 315 or len(uv) != len(pos):
        return False
    triangles = indices.copy().reshape(-1, 3)
    if int(triangles.max()) >= len(pos):
        raise ValueError("Grass index exceeds vertex bounds")
    transform = node_transform(node)
    world = pos @ transform[:3, :3].T + transform[:3, 3]
    keys = np.column_stack((np.rint(world * 10_000), np.rint(uv * 100_000))).astype("<i4")
    faces = [b"".join(sorted(keys[v].tobytes() for v in tri)) for tri in triangles]
    if hashlib.sha256(b"".join(sorted(faces))).hexdigest() != SOURCE:
        return False

    # Weld at packed positions when finding strips, including duplicate UV-seam vertices.
    vertices = [set(keys[i, :3].tobytes() for i in tri) for tri in triangles]
    remaining = set(range(len(triangles)))
    groups = []
    while remaining:
        group = {remaining.pop()}
        shared = set.union(*(vertices[i] for i in group))
        while touching := {i for i in remaining if not shared.isdisjoint(vertices[i])}:
            remaining -= touching
            group |= touching
            shared.update(*(vertices[i] for i in touching))
        groups.append(sorted(group))
    groups.sort(key=lambda group: b"".join(sorted(faces[i] for i in group)))
    if len(groups) != len(RECIPE):
        raise ValueError("Unexpected connected strips in the verified grass mesh")
    new_world = world.copy()
    selected = []
    for group, code in zip(groups, RECIPE):
        width = WIDTHS[int(code)]
        if not width:
            continue
        selected.extend(group)
        if width != 1:
            ids = np.unique(triangles[group])
            unique = np.unique(world[ids], axis=0)
            center = unique.mean(axis=0)
            centered = world[ids] - center
            axis = np.linalg.svd(unique - center, full_matrices=False)[2][0]
            across = centered - (centered @ axis)[:, None] * axis
            new_world[ids] += (width - 1) * across
    kept = triangles[sorted(selected)].reshape(-1)
    if kept.size != 162 or not np.allclose(new_world[kept].min(0), world.min(0), atol=1e-6) or (
            not np.allclose(new_world[kept].max(0), world.max(0), atol=1e-6)):
        raise ValueError("Grass strip recipe changed the planted bounds or triangle budget")
    # Keep source normals, UVs, node transform and embedded PBR textures verbatim.
    changed = np.any(new_world != world, axis=1)
    pos[changed] = (new_world[changed] - transform[:3, 3]) @ np.linalg.inv(transform[:3, :3]).T
    indices[:len(kept), 0] = kept
    index_accessor = document["accessors"][primitive["indices"]]
    index_accessor["count"] = len(kept)
    if "min" in index_accessor:
        index_accessor["min"] = [int(kept.min())]
    if "max" in index_accessor:
        index_accessor["max"] = [int(kept.max())]
    document["accessors"][pos_id].update(min=pos.min(0).tolist(), max=pos.max(0).tolist())
    return True


def rewrite_prepared_glb(path, asset, update):
    path = Path(path)
    data = path.read_bytes()
    magic, version, total, json_size, tag = struct.unpack_from("<4sIII4s", data)
    if (magic, version, total, tag) != (b"glTF", 2, len(data), b"JSON"):
        raise ValueError(f"Expected a binary glTF 2.0 {asset} file")
    boundary = 20 + json_size
    size, tag = struct.unpack_from("<I4s", data, boundary)
    if tag != b"BIN\0" or len(data) != boundary + 8 + size:
        raise ValueError(f"Expected a single embedded {asset} buffer")
    document = json.loads(data[20:boundary])
    binary = bytearray(data[boundary + 8:])
    if not update(document, binary):
        return False
    encoded = json.dumps(document, separators=(",", ":")).encode()
    encoded += b" " * (-len(encoded) % 4)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=f".{asset}-", delete=False) as file:
        temporary = Path(file.name)
    try:
        with temporary.open("wb") as file:
            file.write(struct.pack("<4sIII4s", b"glTF", 2, 28 + len(encoded) + len(binary), len(encoded), b"JSON"))
            file.write(encoded)
            file.write(struct.pack("<I4s", len(binary), b"BIN\0"))
            file.write(binary)
        os.chmod(temporary, path.stat().st_mode & 0o777)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    return True


def compact_grass(path):
    return rewrite_prepared_glb(path, "grass", simplify)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: python ravine_grass.py PREPARED_GROUND.glb")
    if compact_grass(sys.argv[1]):
        print("GAM3ART: ground 54 triangles")
    else:
        print("GAM3ART: retained existing ground mesh; compact grass requires the prepared 105-triangle mid_a topology")
