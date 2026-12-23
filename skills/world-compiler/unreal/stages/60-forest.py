"""Trees, shrubs, ferns and ground cover in layers, on the ground and on the ledges of the formations."""
import unreal

from world.formations import formations_node, scatter_node, spawner
from world.graph import EDIT, asset
from world.plants import layer_meshes, plants
from world.scans import ordinary
from world.stage import ASSETS

LIMIT = 420  # seconds, on a busy machine


def leaves(paths, look):
    """Light through leaves and colour that differs from tree to tree, set on this project's own copies of the kit materials. Returns their names."""
    done = set()
    for path in paths:
        for slot in ASSETS.load_asset(path).get_editor_property("static_materials"):
            m = slot.material_interface
            base = m.get_base_material().get_name() if m else ""
            spec = next((s for s in look if s["base"] == base and any(part in m.get_name() for part in s["only"])), None)
            if not spec or not isinstance(m, unreal.MaterialInstanceConstant) or m.get_name() in done:
                continue
            if spec.get("ordinaryTextures"):
                for name in EDIT.get_texture_parameter_names(m):
                    ordinary(EDIT.get_material_instance_texture_parameter_value(m, name))
            for name, on in spec.get("switches", {}).items():
                if EDIT.get_material_instance_static_switch_parameter_value(m, name) != on:
                    EDIT.set_material_instance_static_switch_parameter_value(m, name, on)
            for name, value in spec.get("scalars", {}).items():
                EDIT.set_material_instance_scalar_parameter_value(m, name, value)
            for name, value in spec.get("vectors", {}).items():
                EDIT.set_material_instance_vector_parameter_value(m, name, unreal.LinearColor(*value))
            EDIT.update_material_instance(m)
            ASSETS.save_loaded_asset(m, False)
            done.add(m.get_name())
    return done


def run(world):
    g = asset(f"{world.folder}/PCG_Forest", unreal.PCGGraph, unreal.PCGGraphFactory())
    for node in list(g.get_editor_property("nodes")):
        g.remove_node(node)
    config = world.config("forest")
    layers, empty, rock, changed = {}, [], None, set()
    for name, spec in config["layers"].items():
        found = layer_meshes(world, spec)
        if not found:
            empty.append(name)
            continue
        for other in spec.get("when", []):  # a layer makes room for another one that this machine has the plants for
            if plants([other["plants"]]):
                spec = {**spec, "node": {**spec["node"], **other["node"]}}
        changed |= leaves(found, config["leaves"])
        node = scatter_node(g, found, spec["node"], name)
        if spec.get("on", "ground") != "ground":
            rock = rock or formations_node(g, world)
            if not rock:
                empty.append(name)
                g.remove_node(node)
                continue
            g.add_edge(rock, spec["on"].capitalize(), node, "Points")
        spawner(g, node, "Out", {**config["component"], **spec.get("component", {})}, name)
        layers[name] = len(found)
    ASSETS.save_loaded_asset(g, False)
    return {"plants": world.pcg_volume("PCG_Forest", g), "varieties": layers, "leaf materials": len(changed), "without assets": empty}
