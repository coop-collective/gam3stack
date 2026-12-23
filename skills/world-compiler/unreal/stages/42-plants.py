"""Brings in the plant packs of config/plants.json that this machine has, as static meshes that PCG and the grass can spawn."""
import unreal

from world.plants import from_fbx, from_skeletal, plant_material
from world.stage import ASSETS

LIMIT = 1500  # seconds, on a busy machine: the first build of a tree is long


def run(world):
    config, out, absent = world.config("plants"), {}, []
    master = plant_material(world, world.config("cover")["wind"])
    for name, spec in config["packs"].items():
        made = from_skeletal(world, name, spec) if spec["kind"] == "native" else from_fbx(world, name, spec, master)
        if not made:
            absent.append(name)
            continue
        out[name] = {}
        for path in made:
            mesh = ASSETS.load_asset(path)
            size = mesh.get_bounding_box().max.subtract(mesh.get_bounding_box().min)
            out[name][mesh.get_name()] = [round(size.x), round(size.y), round(size.z), len(mesh.get_editor_property("static_materials"))]
    return {"plants, size in cm and materials": out, "not on this machine": absent}
