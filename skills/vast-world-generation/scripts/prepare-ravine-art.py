"""Prepare lightweight meter-scale GLBs for the portable ravine palette using Blender's glTF tooling."""

import argparse
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

# Blender executes this script without adding its directory to the import path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from ravine_vine import build_vine


# Ordered by pack palette ID. The far proxy uses a lower-triangle version of the same canopy asset.
PALETTE = [
    ("canopy", "island_tree_02", 12.0, 3600),
    ("subcanopy", "tree_small_02", 4.0, 1400),
    ("shrub", "fern_02", 1.2, 420, "fern_02_a"),
    ("ground", "grass_medium_01", 0.35, 105, "grass_medium_01_mid_a_LOD0", 0.35),
    ("rock", "rock_face_01", 6.0, 900),
    ("vine", "periwinkle_plant", 2.0, 350, "periwinkle_plant_04_LOD0", 0.35),
    ("canopy-proxy", "island_tree_02", 10.0, 350),
]


def triangles(mesh):
    mesh.calc_loop_triangles()
    return len(mesh.loop_triangles)


def restore_atlas_alpha(material, mask_path=None):
    nodes = [node for node in material.node_tree.nodes if node.type == "TEX_IMAGE" and node.image]
    image = next(node.image for node in nodes if "diff" in node.image.name.lower())
    width, height = image.size
    rgba = np.empty((height, width, 4), np.float32)
    image.pixels.foreach_get(rgba.ravel())
    if mask_path is None and rgba[:, :, 3].min() < 1:
        return
    if mask_path is not None:
        # Read the 16-bit coverage as linear data before packing the 8-bit GLB alpha.
        mask = bpy.data.images.load(str(mask_path), check_existing=True)
        mask.colorspace_settings.name = "Non-Color"
        if tuple(mask.size) != (width, height):
            raise ValueError(f"Alpha and color dimensions differ for {image.name}")
        mask_pixels = np.empty_like(rgba)
        mask.pixels.foreach_get(mask_pixels.ravel())
        rgba[:, :, 3] = mask_pixels[:, :, 0]
    else:
        # The grass and periwinkle JPEG atlases have a black matte.
        strength = rgba[:, :, :3].max(axis=2)
        rgba[:, :, 3] = np.clip((strength - .003) / .007, 0, 1)
    atlas = bpy.data.images.new(f"{image.name} cutout", width, height, alpha=True)
    atlas.pixels.foreach_set(rgba.ravel())
    atlas.pack()
    for node in nodes:
        if node.image == image:
            node.image = atlas


def set_alpha_cutoff(meshes, cutoff):
    materials = {material for obj in meshes for material in obj.data.materials if material and material.node_tree}
    for material in materials:
        graph = material.node_tree
        for node in list(graph.nodes):
            if node.type != "BSDF_PRINCIPLED" or not node.inputs["Alpha"].is_linked:
                continue
            alpha = node.inputs["Alpha"]
            source = alpha.links[0].from_socket
            clip = graph.nodes.new("ShaderNodeMath")
            clip.operation = "GREATER_THAN"
            clip.inputs[1].default_value = cutoff
            graph.links.new(source, clip.inputs[0])
            graph.links.new(clip.outputs[0], alpha)


def prepare(source, output, name, identifier, height, budget, variant=None, cutoff=None, *, fine_vines=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(source / identifier / f"{identifier}.gltf"))
    bpy.context.view_layer.update()
    fern_mask = source / identifier / "textures" / "fern_02_alpha_1k.png"
    detailed_fern = name == "shrub" and fern_mask.is_file()
    if detailed_fern:
        variant = "fern_02_c"
    meshes = [obj for obj in bpy.context.scene.objects
              if obj.type == "MESH" and obj.data.polygons and (variant is None or obj.name == variant)]
    if not meshes:
        raise ValueError(f"No meshes in {identifier}")
    if name in ("ground", "vine"):
        restore_atlas_alpha(meshes[0].data.materials[0])
    if detailed_fern:
        material = meshes[0].data.materials[0]
        restore_atlas_alpha(material, fern_mask)
        # Apply the new threshold once, directly to the registered texture alpha.
        graph = material.node_tree
        shader = next(node for node in graph.nodes if node.type == "BSDF_PRINCIPLED")
        color = shader.inputs["Base Color"].links[0].from_node
        graph.links.new(color.outputs["Alpha"], shader.inputs["Alpha"])
        cutoff = .35
    if name == "vine":
        meshes = [build_vine(meshes[0].data.materials[0], height, fine=fine_vines)]
        if fine_vines:
            budget = 426
        bpy.context.view_layer.update()
    bounds = [obj.matrix_world @ Vector(corner) for obj in meshes for corner in obj.bound_box]
    min_x, max_x = min(p.x for p in bounds), max(p.x for p in bounds)
    min_y, max_y = min(p.y for p in bounds), max(p.y for p in bounds)
    min_z, max_z = min(p.z for p in bounds), max(p.z for p in bounds)
    if max_z <= min_z:
        raise ValueError(f"No height in {identifier}")
    pivot = Vector(((min_x + max_x) / 2, (min_y + max_y) / 2, min_z))
    if name == "vine":
        # Its lowest tapered runner already ends at the horizontal planting origin.
        pivot = Vector((0, 0, min_z))
    normalize = Matrix.Scale(height / (max_z - min_z), 4) @ Matrix.Translation(-pivot)
    if name == "ground":
        normalize = Matrix.Diagonal((1.5, 1.5, 1, 1)) @ normalize
    elif detailed_fern:
        # The fuller crown still fits the planted shrub footprint along narrow banks.
        normalize = Matrix.Diagonal((.83, .83, 1, 1)) @ normalize
    matrices = {obj: normalize @ obj.matrix_world for obj in meshes}
    for obj in meshes:
        obj.parent = None
        obj.matrix_world = matrices[obj]
    for obj in list(bpy.context.scene.objects):
        if obj not in matrices:
            bpy.data.objects.remove(obj, do_unlink=True)
    if cutoff is not None:
        set_alpha_cutoff(meshes, cutoff)

    counts = {obj: triangles(obj.data) for obj in meshes}
    overall = sum(counts.values())
    for obj in meshes:
        bpy.context.view_layer.objects.active = obj
        if counts[obj] < 10 or overall <= budget:
            continue
        ratio = min(1.0, max(10.0 / counts[obj], budget / overall))
        modifier = obj.modifiers.new("Preview triangle budget", "DECIMATE")
        modifier.ratio = ratio
        modifier.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=modifier.name)

    filepath = output / f"{name}.glb"
    bpy.ops.export_scene.gltf(filepath=str(filepath), export_format="GLB", export_animations=False,
                              export_tangents=name == "vine")
    print(f"GAM3ART: {name} {sum(triangles(obj.data) for obj in meshes)} triangles")
    return filepath.name


def main():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--for-card-bake", action="store_true", help="Prepare only the four models carried into the card palette.")
    parser.add_argument("--fine-vines", action="store_true", help="Bake finer-leaf trailing shoots in the planted vine slot.")
    options = parser.parse_args(args)
    source, output = options.source.resolve(), options.output.resolve()
    output.mkdir()
    models = [None if options.for_card_bake and slot in (0, 1, 6) else prepare(source, output, *entry, fine_vines=options.fine_vines)
              for slot, entry in enumerate(PALETTE)]
    (output / "palette.json").write_text(json.dumps({"attribution": "Poly Haven", "models": models}, indent=2) + "\n")


if __name__ == "__main__":
    main()
