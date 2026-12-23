"""Large rock, trees and bushes on the hills around the focus area."""
import unreal

from world.formations import formations_node, scatter_node, spawner
from world.graph import asset
from world.plants import layer_meshes
from world.stage import ASSETS

LIMIT = 600  # seconds, on a busy machine


def run(world):
    config, focus = world.config("far"), world.pack.get("focus")
    if world.config("focus")["area"] == "world" or not focus:
        return "the whole world is dressed already"
    g = asset(f"{world.folder}/PCG_Far", unreal.PCGGraph, unreal.PCGGraphFactory())
    for node in list(g.get_editor_property("nodes")):
        g.remove_node(node)
    rock = formations_node(g, world, {**config["rocks"], "mask_name": "far_formation", "skins": False, "towers": False})
    if rock:
        spawner(g, rock, "Rocks", {"affect_distance_field_lighting": True}, "far rocks")
    empty = []
    for name, spec in config["layers"].items():
        found = layer_meshes(world, spec)
        if not found:
            empty.append(name)
            continue
        node = scatter_node(g, found, spec["node"], "far " + name)
        if rock:
            g.add_edge(rock, "Rocks", node, "After")
        spawner(g, node, "Out", config["component"], "far " + name)
    ASSETS.save_loaded_asset(g, False)
    # The ring may not leave the world: its middle moves in where it would.
    half, ring = world.pack["size"] / 2, min(config["ring"] * 100, world.pack["size"])
    x, y = (max(ring / 2 - half, min(half - ring / 2, v)) for v in focus["at"])
    return {"instances": world.pcg_volume("PCG_Far", g, (x, y, ring)), "without assets": empty}
