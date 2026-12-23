"""PCG nodes that several stages put into their graphs."""
import unreal


def formations_node(g, world, extra=None):
    """World Pack Formations with the settings of config/rocks.json, or None without kit cliffs. The same settings always give the same rock,
    so a later stage adds this node again to get the Ledges and Faces of the cliffs that the rocks stage built. extra: settings that differ."""
    look = world.config("rocks")["formations"]
    pieces = [e for e in world.kit("cliff_large") if e.get("rock_set") == look["rockSet"] and not any(s in e["asset"] for s in look.get("skip", []))]
    side = lambda e: (e.get("exposed_face") or {}).get("axis")
    if not any(side(e) == "+Y" for e in pieces):
        return None
    node, settings = g.add_node_of_type(unreal.PCGWorldPackFormationsSettings)
    settings.set_editor_property("wall_meshes", [e["asset"] for e in pieces if side(e) in ("+Y", None)])  # a closed block shows a finished face to any side
    settings.set_editor_property("block_meshes", [e["asset"] for e in pieces if side(e) is None])
    settings.set_editor_property("group_spots", [unreal.Vector2D(*p) for p in world.pack.get("towers", [])])
    for key, value in {**look["node"], **(extra or {})}.items():
        settings.set_editor_property(key, value)
    return node


def scatter_node(g, paths, values, name):
    node, settings = g.add_node_of_type(unreal.PCGWorldPackScatterSettings)
    settings.set_editor_property("label", name)
    settings.set_editor_property("meshes", paths)
    settings.set_editor_property("salt", sum(ord(c) * (i + 1) for i, c in enumerate(name)) % 1000)
    for key, value in values.items():
        settings.set_editor_property(key, value)
    return node


def spawner(g, source, pin, component=None, layer=""):
    """Spawns the mesh that each point names. component: properties for the instanced mesh components, by their Python names. layer: name in the export."""
    node, spawn = g.add_node_of_type(unreal.PCGStaticMeshSpawnerSettings)
    spawn.set_mesh_selector_type(unreal.PCGMeshSelectorByAttribute)
    chooser = spawn.get_editor_property("mesh_selector_parameters")
    chooser.set_editor_property("attribute_name", "Mesh")
    if component or layer:
        template = chooser.get_editor_property("template_descriptor")
        for key, value in {**(component or {}), "component_tags": [f"layer:{layer}"]}.items():
            template.set_editor_property(key, getattr(unreal.ShadowCacheInvalidationBehavior, value) if key == "shadow_cache_invalidation_behavior" else value)
        chooser.set_editor_property("template_descriptor", template)
    g.add_edge(source, pin, node, "In")
