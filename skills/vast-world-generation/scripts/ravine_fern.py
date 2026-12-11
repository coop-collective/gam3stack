"""Apply the verified 320-triangle index recipe to the prepared Poly Haven fern_02_c."""

import hashlib
import json
import sys

import numpy as np

from ravine_grass import rewrite_prepared_glb


# Fingerprint the source buffer and the glTF fields that define its geometry,
# alpha-cutout material and pivot. Exporter metadata and JSON formatting can vary.
SOURCE = "52276eb6c9821f64e71ac24d5b45a4a4296d21ab9a7c17756d60d0f14325c307"
COMPACT_INDICES = "b92a92fbf51a5d7ce13215268cc8aabaefa1f797cc3ce623787d6b6927e03a37"

# Simultaneous vertex-index replacements. The 24-view alpha-mask fit locks
# each planted bound and the basal two centimetres. Positions, UV seams and
# normals stay in their authored buffers.
REMAP = {
    2: 15, 9: 12, 22: 28, 23: 19, 37: 32, 42: 45, 43: 44, 51: 52, 53: 55, 58: 60, 69: 63, 76: 74,
    79: 80, 85: 84, 89: 84, 90: 84, 96: 88, 100: 98, 103: 102, 104: 105, 113: 112, 114: 115,
    119: 111, 124: 118, 128: 126, 131: 132, 137: 136, 143: 142, 147: 149, 153: 159, 154: 155,
    156: 159, 163: 162, 167: 168, 170: 172, 175: 174, 181: 184, 182: 184, 185: 184, 187: 186,
    193: 192, 203: 202, 211: 212, 215: 200, 219: 221, 224: 226, 225: 227, 229: 217, 242: 246,
    243: 245, 249: 255, 259: 258, 262: 257, 264: 261, 270: 274, 271: 274, 277: 274, 284: 282,
    286: 287, 290: 291, 292: 297, 293: 294, 303: 302, 305: 304, 307: 302, 308: 302, 318: 313,
    319: 313, 325: 330, 331: 330, 338: 334, 342: 341, 345: 344, 347: 326, 359: 349, 366: 361,
    368: 371, 373: 375, 382: 381, 387: 378, 397: 401, 400: 398, 403: 404, 405: 401, 417: 416,
    421: 415, 422: 424, 423: 424,
}


def source_signature(document, binary):
    fields = ("nodes", "meshes", "accessors", "bufferViews", "buffers", "images", "textures",
              "samplers", "materials", "skins", "animations", "extensionsUsed", "extensionsRequired")
    layout = {key: document[key] for key in fields if key in document}
    digest = hashlib.sha256(json.dumps(layout, sort_keys=True, separators=(",", ":")).encode())
    digest.update(binary)
    return digest.hexdigest()


def simplify(document, binary):
    if source_signature(document, binary) != SOURCE:
        return False
    primitive = document["meshes"][0]["primitives"][0]
    accessor = document["accessors"][primitive["indices"]]
    view = document["bufferViews"][accessor["bufferView"]]
    indices = np.frombuffer(binary, "<u2", count=accessor["count"],
                            offset=view.get("byteOffset", 0) + accessor.get("byteOffset", 0))
    lookup = np.arange(int(indices.max()) + 1, dtype="<u2")
    for source, destination in REMAP.items():
        lookup[source] = destination
    faces = lookup[indices].reshape(-1, 3)
    # A collapse may leave distinct UV-seam vertices sharing one position.
    positions = document["accessors"][primitive["attributes"]["POSITION"]]
    position_view = document["bufferViews"][positions["bufferView"]]
    xyz = np.frombuffer(binary, "<f4", count=positions["count"] * 3,
                        offset=position_view.get("byteOffset", 0) + positions.get("byteOffset", 0)).reshape(-1, 3)
    a, b, c = xyz[faces].transpose(1, 0, 2)
    kept = np.any(a != b, axis=1) & np.any(b != c, axis=1) & np.any(c != a, axis=1)
    compact = faces[kept].reshape(-1)
    if len(compact) != 960 or hashlib.sha256(compact.tobytes()).hexdigest() != COMPACT_INDICES:
        raise ValueError("The compact fern recipe did not reproduce its verified 320 triangles")
    indices[:len(compact)] = compact
    accessor.update(count=len(compact), min=[int(compact.min())], max=[int(compact.max())])
    return True


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: python ravine_fern.py PREPARED_SHRUB.glb")
    if rewrite_prepared_glb(sys.argv[1], "fern", simplify):
        print("GAM3ART: shrub 320 triangles")
    else:
        print("GAM3ART: retained existing shrub mesh; compact fern requires the verified 420-triangle fern_02_c")
