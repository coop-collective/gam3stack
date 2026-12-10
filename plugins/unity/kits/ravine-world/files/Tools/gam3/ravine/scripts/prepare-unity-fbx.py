"""Convert a shared ravine palette to a stock Unity Built-in project palette."""

import json
from pathlib import Path
import shutil
import struct
import sys
import tempfile

import bpy


def inside(root, relative):
    source = (root / relative).resolve()
    if Path(relative).is_absolute() or not source.is_relative_to(root):
        raise ValueError(f"Palette input escapes its folder: {relative}")
    return source


def read_material(path, output, name):
    data = path.read_bytes()
    magic, version, length = struct.unpack_from("<4sII", data)
    json_length, json_type = struct.unpack_from("<I4s", data, 12)
    if magic != b"glTF" or version != 2 or length != len(data) or json_type != b"JSON":
        raise ValueError(f"Expected a glTF 2.0 binary model: {path.name}")
    document = json.loads(data[20:20 + json_length])
    meshes = document["meshes"]
    if len(meshes) != 1 or len(meshes[0]["primitives"]) != 1:
        raise ValueError(f"Expected one mesh and one material in {path.name}")
    primitive = meshes[0]["primitives"][0]
    material = document["materials"][primitive["material"]] if "material" in primitive else {}
    pbr = material.get("pbrMetallicRoughness", {})
    alpha = material.get("alphaMode", "OPAQUE")
    if alpha not in ("OPAQUE", "MASK", "BLEND"):
        raise ValueError(f"Unknown alpha mode {alpha} in {path.name}")
    if alpha == "BLEND":
        print(f"GAM3RAVINE FBX: converting blended {path.name} to a foliage cutout at 0.32")
    description = {
        "baseColorFactor": pbr.get("baseColorFactor", [1, 1, 1, 1]),
        "doubleSided": material.get("doubleSided", False),
        "cutout": alpha != "OPAQUE",
        "cutoff": .32 if alpha == "BLEND" else material.get("alphaCutoff", .5),
    }
    if "baseColorTexture" not in pbr:
        return description

    texture = document["textures"][pbr["baseColorTexture"]["index"]]
    image = document["images"][texture["source"]]
    extension = {"image/png": ".png", "image/jpeg": ".jpg"}.get(image.get("mimeType"))
    if not extension or "bufferView" not in image:
        raise ValueError(f"Expected an embedded PNG or JPG base color in {path.name}")
    view = document["bufferViews"][image["bufferView"]]
    chunk_position = 20 + json_length
    chunk_size, chunk_type = struct.unpack_from("<I4s", data, chunk_position)
    offset, size = view.get("byteOffset", 0), view["byteLength"]
    if chunk_type != b"BIN\0" or view["buffer"] != 0 or offset < 0 or size <= 0 or offset + size > chunk_size:
        raise ValueError(f"Invalid embedded image in {path.name}")
    start = chunk_position + 8 + offset
    description["baseColor"] = name + extension
    (output / description["baseColor"]).write_bytes(data[start:start + size])
    return description


def export_model(path, output):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    if len(meshes) != 1:
        raise ValueError(f"Expected one placed static mesh in {path.name}")
    mesh = meshes[0]
    placed_pose = mesh.matrix_world.copy()
    mesh.parent = None
    mesh.matrix_world = placed_pose
    bpy.ops.object.select_all(action="DESELECT")
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.export_scene.fbx(
        filepath=str(output), use_selection=True, object_types={"MESH"},
        axis_forward="-Z", axis_up="Y", use_mesh_modifiers=True,
        add_leaf_bones=False, bake_anim=False,
    )


def copy_surfaces(palette, source, output):
    surfaces = palette.get("surfaces")
    if not surfaces:
        return
    folder = output / "surfaces"
    folder.mkdir()
    for name in ("forestFloor", "cliff", "riverbed"):
        for key in ("color", "normal", "orm"):
            path = surfaces[name].get(key)
            if path is None:
                continue
            image = inside(source, path)
            filename = f"{name}-{key}{image.suffix.lower()}"
            shutil.copyfile(image, folder / filename)
            surfaces[name][key] = f"surfaces/{filename}"


def prepare(source, destination):
    palette = json.loads(source.read_text(encoding="utf-8"))
    models = palette["models"]
    if not isinstance(models, list) or len(models) != 7:
        raise ValueError("Use a shared ravine palette with seven model slots.")
    if "palette" in palette or "fbxMaterials" in palette:
        raise ValueError("Use the original shared palette, which names GLB model files.")
    if destination.exists():
        raise FileExistsError(f"Use a new output folder: {destination}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".gam3-ravine-", dir=destination.parent) as scratch:
        output = Path(scratch) / "palette"
        output.mkdir()
        materials = [None] * len(models)
        for i, model in enumerate(models):
            if model is None:
                continue
            path = inside(source.parent, model)
            name = f"slot-{i}"
            materials[i] = read_material(path, output, name)
            models[i] = name + ".fbx"
            export_model(path, output / models[i])
        copy_surfaces(palette, source.parent, output)
        palette["fbxMaterials"] = materials
        (output / "palette.json").write_text(json.dumps(palette, indent=2) + "\n", encoding="utf-8")
        if destination.exists():
            raise FileExistsError(f"Use a new output folder: {destination}")
        output.rename(destination)
    print(f"GAM3RAVINE FBX: {destination / 'palette.json'}")


if __name__ == "__main__":
    inputs = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(inputs) != 2:
        raise SystemExit("usage: blender -b --python-exit-code 1 --python prepare-unity-fbx.py -- SHARED_PALETTE.json NEW_FOLDER")
    prepare(Path(inputs[0]).resolve(), Path(inputs[1]).resolve())
