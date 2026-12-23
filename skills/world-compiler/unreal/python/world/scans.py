"""Brings meshes into the project: Poly Haven models from the art source, and meshes of the asset kit."""
import glob
import os

import unreal

from world.graph import EDIT, asset
from world.stage import ASSETS, LIB

MESHES = unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem)


def bring(files, folder):
    """Import files without a dialog. Returns the paths of the new assets."""
    tasks = []
    for path in files:
        task = unreal.AssetImportTask()
        for key, value in {"filename": path, "destination_path": folder, "automated": True, "replace_existing": True, "save": False}.items():
            task.set_editor_property(key, value)
        tasks.append(task)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks(tasks)
    LIB.finish_compiling()
    return [str(p) for t in tasks for p in t.get_editor_property("imported_object_paths")]


def scan(world, name, master, tint=(1, 1, 1), scalars=None, plant=False):
    """Returns (mesh paths, whether they are one-sided shells). Imports once; later runs only refresh the material."""
    source, folder = os.path.join(world.context["art"], "models", name), f"{world.folder}/{name}"
    if not ASSETS.does_directory_exist(folder + "/maps"):
        bring([os.path.join(source, name + ".gltf")], folder)
        for path in bring(sorted(glob.glob(os.path.join(source, "textures", "*.[jp][pn]g"))), folder + "/maps"):
            path = path.split(".")[0]
            texture = ASSETS.load_asset(path)
            if "_nor_gl" in path:
                texture.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_NORMALMAP)
                texture.set_editor_property("flip_green_channel", True)
            if "_diff" not in path:
                texture.set_editor_property("srgb", False)
        LIB.finish_compiling()
    found = ASSETS.list_assets(folder + "/maps")
    maps = {}
    # Some scans have only a roughness map in place of occlusion, roughness and metal in one.
    for key, parts in (("Color", ["_diff"]), ("Normal", ["_nor_gl"]), ("ARM", ["_arm", "_rough"]), ("Alpha", ["_alpha"])):
        maps[key] = next((a for part in parts for a in found if part in a.lower()), None)
    instance = asset(f"{folder}/MI_{name}", unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
    EDIT.set_material_instance_parent(instance, master)
    for key, path in maps.items():
        if path:
            EDIT.set_material_instance_texture_parameter_value(instance, key, ASSETS.load_asset(path))
    EDIT.set_material_instance_vector_parameter_value(instance, "Tint", unreal.LinearColor(*tint, 1))
    for key, value in {"MapOcclusion": 1 if maps["ARM"] and "_arm" in maps["ARM"] else 0, **(scalars or {})}.items():
        EDIT.set_material_instance_scalar_parameter_value(instance, key, value)
    EDIT.update_material_instance(instance)
    meshes, shells = [], 0
    for path in ASSETS.list_assets(folder):
        mesh = ASSETS.load_asset(path)
        if not isinstance(mesh, unreal.StaticMesh):
            continue
        if ASSETS.get_metadata_tag(mesh, "WorldSeated") == "":
            nanite = mesh.get_editor_property("nanite_settings")
            nanite.enabled = True
            if plant:
                nanite.shape_preservation = unreal.NaniteShapePreservation.PRESERVE_AREA
            MESHES.set_nanite_settings(mesh, nanite, False)
            ASSETS.set_metadata_tag(mesh, "WorldSeated", "shell" if LIB.seat_mesh(mesh, plant) else "solid")
        shells += ASSETS.get_metadata_tag(mesh, "WorldSeated") == "shell"
        for slot in range(len(mesh.get_editor_property("static_materials"))):
            mesh.set_material(slot, instance)
        meshes.append(path)
    ASSETS.save_directory(folder, False, True)
    return meshes, shells > 0


def ordinary(texture):
    """Kit scans come as virtual textures. A material made for ordinary ones shows garbage or a blur, without an error, when they do not match."""
    if texture and texture.get_editor_property("virtual_texture_streaming"):
        texture.set_editor_property("virtual_texture_streaming", False)
        LIB.finish_compiling()
        ASSETS.save_loaded_asset(texture, False)


def kit_mesh(world, entry, masters, albedo, scalars=None):
    """One mesh of the kit, dressed in the project's own material so that it can blend into the ground. Returns its path or None.

    ue.mjs has already copied the mesh and its textures here. masters is (plain, packed): packed maps hold the normal in
    red and green, roughness in blue. albedo is the average colour the surface should have, in linear light."""
    path = entry["asset"]
    folder, name = path.rsplit("/", 1)
    if not ASSETS.does_asset_exist(path):
        return None
    names = sorted((a.split(".")[0] for a in ASSETS.list_assets(folder, False) if a.rsplit("/", 1)[1].startswith("T_")), key=len)
    pick = lambda *ends: next((n for end in ends for n in names if n.endswith(end)), None)
    color, normal, packed, rough = pick("_D", "_C"), pick("_N"), pick("_NRH"), pick("_DpR", "_DpRF")
    if not color or not (normal or packed):
        return None
    for source in filter(None, (color, normal or packed, rough if normal else None)):
        ordinary(ASSETS.load_asset(source))
    instance = asset(f"{world.folder}/kit/MI_{name}", unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
    EDIT.set_material_instance_parent(instance, masters[0] if normal else masters[1])
    for key, source in {"Color": color, "Normal": normal or packed, "ARM": rough if normal else None}.items():
        if source:
            EDIT.set_material_instance_texture_parameter_value(instance, key, ASSETS.load_asset(source))
    mean = LIB.mean_color(ASSETS.load_asset(color))
    tint = [a / max(m, 0.02) for a, m in zip(albedo, (mean.r, mean.g, mean.b))]
    for key, value in {"Tint": tint, "MeanColor": albedo}.items():
        EDIT.set_material_instance_vector_parameter_value(instance, key, unreal.LinearColor(*value, 1))
    for key, value in {"MapOcclusion": 0, **(scalars or {})}.items():
        EDIT.set_material_instance_scalar_parameter_value(instance, key, value)
    EDIT.update_material_instance(instance)
    mesh = ASSETS.load_asset(path)
    for slot in range(len(mesh.get_editor_property("static_materials"))):
        mesh.set_material(slot, instance)
    for item in (instance, mesh):
        ASSETS.save_loaded_asset(item, False)
    return path
