"""The pack's rocks, spawned by a PCG graph and blended into the ground. Also the worked example for new stages."""
import unreal

from world.formations import formations_node, scatter_node, spawner
from world.graph import F1, F3, Graph, P, asset
from world.scans import kit_mesh, scan
from world.stage import ASSETS, LIB

LIMIT = 420  # seconds, on a busy machine


def rock_material(world, packed=False):
    """Any scanned mesh with colour, normal and ARM maps, seated in the ground by MF_GroundBlend.

    packed: the normal map holds x and y in red and green, and roughness in blue."""
    material = asset("/Game/World/rocks/M_GroundedMesh" + ("Packed" if packed else ""), unreal.Material, unreal.MaterialFactoryNew())
    for key, value in {"tangent_space_normal": False, "two_sided": True, "used_with_nanite": True, "used_with_instanced_static_meshes": True}.items():
        material.set_editor_property(key, value)
    g, kinds = Graph(material), unreal.MaterialSamplerType
    maps = {n: g.node("TextureSampleParameter2D", parameter_name=n, texture=ASSETS.load_asset(t), sampler_type=s) for n, t, s in (
        ("Color", "/Engine/EngineResources/DefaultTexture", kinds.SAMPLERTYPE_COLOR), ("Normal", "/Game/World/ground/T_Masks" if packed else "/Engine/EngineMaterials/DefaultNormal", kinds.SAMPLERTYPE_LINEAR_COLOR if packed else kinds.SAMPLERTYPE_NORMAL), ("ARM", "/Game/World/ground/T_Masks", kinds.SAMPLERTYPE_LINEAR_COLOR))}
    grey = g.node("Desaturation", {"": g.out(maps["Color"], "RGB"), "Fraction": g.param("Fade", 0)})
    base = g.math("Multiply", grey, g.out(g.param("Tint", [1, 1, 1, 1]), ""))
    bump, rough = g.out(maps["Normal"], "RGB"), g.out(maps["ARM"], "G")
    if packed:
        bump, rough = g.custom("float2 N = Map.xy * 2 - 1; return float3(N, sqrt(saturate(1 - dot(N, N))));", {"Map": bump}, F3, title="Unpack normal"), g.out(maps["Normal"], "B")
    normal = g.node("Transform", {"": bump}, transform_source_type=unreal.MaterialVectorCoordTransformSource.TRANSFORMSOURCE_TANGENT, transform_type=unreal.MaterialVectorCoordTransform.TRANSFORM_WORLD)
    metres, layers, linear = g.world_position(), world.pack["layers"], kinds.SAMPLERTYPE_LINEAR_COLOR
    color, surface, params = (g.node("TextureObjectParameter", parameter_name=n, texture=ASSETS.load_asset("/Game/World/ground/T_" + n), sampler_type=s) for n, s in (("GroundColor", kinds.SAMPLERTYPE_COLOR), ("GroundSurface", linear), ("GroundTable", linear)))
    look = world.config("rocks")["formations"]
    skin = g.custom("return WCRockSkin(ColorMap, ColorMapSampler, SurfaceMap, SurfaceMapSampler, Table, P, Dx, Dy, Base, normalize(N), Rough, (int)Grain, Tile, Bump, (int)MossLayer, Moss, NormalOut, RoughOut, AO);",
                    {"P": metres, "Dx": g.node("DDX", {"": metres}), "Dy": g.node("DDY", {"": metres}), "ColorMap": color, "SurfaceMap": surface, "Table": params, "Base": base, "N": normal, "Rough": rough,
                     "Grain": float(layers.index(look["detail"]) if look["detail"] in layers else 0), "Tile": g.param("DetailTile", look["detailTile"]), "Bump": g.param("DetailBump", 0.35),
                     "MossLayer": float(layers.index(look["mossLayer"]) if look["mossLayer"] in layers else 0), "Moss": g.param("Moss", 0.3)}, F3, {"NormalOut": F3, "RoughOut": F1, "AO": F1}, title="Rock skin")
    base, normal, rough = skin, g.out(skin, "NormalOut"), g.out(skin, "RoughOut")
    blend = g.node("MaterialFunctionCall", material_function=ASSETS.load_asset("/Game/World/ground/MF_GroundBlend"))
    for name, source in {"BaseColor": base, "NormalWS": normal, "Roughness": rough, "MeanColor": g.out(g.param("MeanColor", [0.2, 0.18, 0.15, 1]), ""), "BlendHeight": g.param("BlendHeight", 20), "Raggedness": g.param("Raggedness", 0.9), "CoverUpward": g.param("CoverUpward", 0.3), "ColorMatch": g.param("ColorMatch", 0.35)}.items():
        g.link(source, blend[0], name)
    g.output(g.out(blend, "BaseColor"), P.MP_BASE_COLOR)
    g.output(g.out(blend, "NormalWS"), P.MP_NORMAL)
    g.output(g.out(blend, "Roughness"), P.MP_ROUGHNESS)
    g.output(g.math("Multiply", g.math("Multiply", g.out(blend, "AmbientOcclusion"), g.out(skin, "AO")), g.node("LinearInterpolate", {"A": 1.0, "B": g.out(maps["ARM"], "R"), "Alpha": g.param("MapOcclusion", 1)})), P.MP_AMBIENT_OCCLUSION)
    return g.finish()


def dress(world, entries, masters, spec):
    scalars = {"Fade": 1 - spec["saturation"], "BlendHeight": spec["blend"], "CoverUpward": spec["cover"], "ColorMatch": spec["match"], "Moss": spec["moss"], "DetailBump": spec.get("detailBump", 0.35)}
    return [p for p in (kit_mesh(world, e, masters, spec["albedo"], scalars) for e in entries) if p]


def graph(world, scattered):
    """Points from the pack, formations and scatter, each into a Static Mesh Spawner. The nodes chose a mesh for every point."""
    g = asset("/Game/World/rocks/PCG_Rocks", unreal.PCGGraph, unreal.PCGGraphFactory())
    for node in list(g.get_editor_property("nodes")):
        g.remove_node(node)
    cliffs = formations_node(g, world)
    if cliffs:
        spawner(g, cliffs, "Rocks", layer="formations")
    for name, paths, values in scattered:
        node = scatter_node(g, paths, values, name)
        if cliffs:
            g.add_edge(cliffs, "Rocks", node, "After")  # the masks it reads are written there
        spawner(g, node, "Out", layer=name)
    ASSETS.save_loaded_asset(g, False)
    return g


def placed_graph(world, meshes, shells, config):
    """The rows that the pack itself placed, over the whole world."""
    g = asset("/Game/World/rocks/PCG_Placed", unreal.PCGGraph, unreal.PCGGraphFactory())
    for node in list(g.get_editor_property("nodes")):
        g.remove_node(node)
    points, settings = g.add_node_of_type(unreal.PCGWorldPackPointsSettings)
    for key, value in {"meshes": {model: ",".join(paths) for model, paths in meshes.items()}, "shells": ",".join(shells), "align_to_slope": config["alignToSlope"], "sink": config["sinkCm"]}.items():
        settings.set_editor_property(key, value)
    spawner(g, points, "Out", layer="placed")
    ASSETS.save_loaded_asset(g, False)
    return g


def run(world):
    config = world.config("rocks")
    world.progress("rock material")
    master = rock_material(world)
    masters, look, scattered = (master, rock_material(world, packed=True)), config["formations"], []
    entries = [e for role in ("cliff_large", "cliff_medium", "boulder", "rock_small") for e in world.kit(role)]
    dress(world, [e for e in world.kit("cliff_large") if e.get("rock_set") == look["rockSet"]], masters, look)
    for name, spec in config["scatter"].items():
        found = dress(world, [e for role in spec["kit"] for e in world.kit(role) if e.get("rock_set") in spec["sets"]], masters, spec)
        if found:
            scattered.append((name, found, spec["node"]))
    wanted = {row[0] for row in world.pack["placed"]} & set(config["models"])
    meshes, shells = {}, set()
    for model in sorted(wanted):
        spec = config["models"][model]
        meshes[model] = []
        for source in spec["scans"]:
            found, shell = scan(world, source, master, spec["tint"], {"Fade": 1 - spec.get("saturation", 1), "BlendHeight": spec["blend"], "CoverUpward": spec["cover"], "Moss": 0.35})
            meshes[model] += found
            shells |= {model} if shell else set()
    size, low, high = world.pack["size"], world.pack["heightMin"], world.pack["heightMax"]
    volume = world.spawn(unreal.PCGVolume, (0, 0, (low + high) / 2), label="PCG_Placed", spatial=False)
    volume.set_actor_scale3d(unreal.Vector(size / 200, size / 200, (high - low) / 200 + 20))
    world.progress("generating PCG_Placed")
    part = volume.get_component_by_class(unreal.PCGComponent)
    part.set_graph(placed_graph(world, meshes, sorted(shells), config))
    if not LIB.generate_pcg(part, 120):
        world.fail("PCG did not finish")
    placed = sum(c.get_instance_count() for c in volume.get_components_by_class(unreal.InstancedStaticMeshComponent))
    want = sum(1 for row in world.pack["placed"] if row[0] in meshes)
    if placed < want:
        world.fail(f"only {placed} of {want} rocks were spawned")
    dressed = world.pcg_volume("PCG_Rocks", graph(world, scattered)) if entries else 0
    return {"placed": placed, "wanted": want, "formations and loose rock": dressed, "scattered": {name: len(paths) for name, paths, _ in scattered}}
