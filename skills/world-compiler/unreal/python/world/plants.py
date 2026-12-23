"""Plants from the plant packs of config/plants.json, and the material for scanned plants."""
import glob
import os

import unreal

from world.graph import EDIT, F3, Graph, P, asset
from world.scans import MESHES, bring, scan
from world.stage import ASSETS, LIB

FOLDER = "/Game/World/plants"


def plants(names):
    """Static meshes of the first named pack that this machine has. Empty without it, so that a layer can fall back to the kit or to scans."""
    for name in names:
        folder = f"{FOLDER}/{name}"
        if ASSETS.does_directory_exist(folder):
            found = [p for p in ASSETS.list_assets(folder, False) if isinstance(ASSETS.load_asset(p), unreal.StaticMesh)]
            if found:
                return found
    return []


def layer_meshes(world, spec):
    """Static meshes of the first plant pack that is here, or else the scans that the layer names, or else the first kit role that has any."""
    if plants(spec.get("plants", [])):
        return plants(spec["plants"])
    if spec.get("scans"):
        master, found = ASSETS.load_asset("/Game/World/cover/M_Plant" if spec.get("plant") else "/Game/World/rocks/M_GroundedMesh"), []
        for source in spec["scans"]:
            found += scan(world, source, master, spec.get("tint", (1, 1, 1)), spec.get("scalars", {}), plant=bool(spec.get("plant")))[0]
        return found
    for role in spec.get("kit", []):
        paths = [e["asset"] for e in world.kit(role) if not spec.get("only") or any(part in e["asset"] for part in spec["only"])]
        found = [p for p in paths if ASSETS.does_asset_exist(p) and isinstance(ASSETS.load_asset(p), unreal.StaticMesh)]
        if found:
            return found
    return []


def plant_material(world, wind):
    """Cards lit from both sides, that move in the wind and take the colour of the ground at their roots."""
    material = asset("/Game/World/cover/M_Plant", unreal.Material, unreal.MaterialFactoryNew())
    for key, value in {"blend_mode": unreal.BlendMode.BLEND_MASKED, "shading_model": unreal.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE, "two_sided": True, "opacity_mask_clip_value": 0.35,
                       "used_with_nanite": True, "used_with_instanced_static_meshes": True}.items():
        material.set_editor_property(key, value)
    g, kinds = Graph(material), unreal.MaterialSamplerType
    maps = {n: g.node("TextureSampleParameter2D", parameter_name=n, texture=ASSETS.load_asset(t), sampler_type=s) for n, t, s in (
        ("Color", "/Engine/EngineResources/DefaultTexture", kinds.SAMPLERTYPE_COLOR), ("Normal", "/Engine/EngineMaterials/DefaultNormal", kinds.SAMPLERTYPE_NORMAL),
        ("ARM", "/Game/World/ground/T_Masks", kinds.SAMPLERTYPE_LINEAR_COLOR), ("Alpha", "/Game/World/ground/T_Masks", kinds.SAMPLERTYPE_LINEAR_COLOR))}
    at, luck = g.world_position(), g.node("PerInstanceRandom")
    ground = g.node("RuntimeVirtualTextureSample", virtual_texture=ASSETS.load_asset("/Game/World/ground/RVT_GroundSurface"), material_type=unreal.RuntimeVirtualTextureMaterialType.BASE_COLOR_NORMAL_ROUGHNESS)
    level = g.node("RuntimeVirtualTextureSample", virtual_texture=ASSETS.load_asset("/Game/World/ground/RVT_GroundHeight"), material_type=unreal.RuntimeVirtualTextureMaterialType.WORLD_HEIGHT)
    color = g.custom("""float Up = saturate((P.z * 100 - Level) / Root); float Drift = WCFbm(P.xy / 23);
float3 C = Map * Tint.rgb * (.78 + Luck * .44) * lerp(float3(1.18, 1.02, .8), float3(.86, 1, .9), smoothstep(.3, .7, Drift));
// Root shade stands in for the light that dense growth keeps out.
Soft = C * .75 * Up; return lerp(Ground * .7, C, smoothstep(.05, 1, Up)) * lerp(.55, 1, Up);""",
                     {"P": at, "Map": g.out(maps["Color"], "RGB"), "Tint": g.param("Tint", [1, 1, 1, 1]), "Luck": luck, "Ground": g.out(ground, "BaseColor"), "Level": g.out(level, "WorldHeight"), "Root": g.param("RootCm", 15)}, F3, {"Soft": F3}, title="Plant colour")
    sway = g.custom("""float Lift = saturate(Local.z / 60); float Gust = WCNoise(P.xy * .11 - Time * .55) * .75 + .25; float Shake = sin(Time * 3.1 + P.x * 2.3 + P.y * 1.7) * .35;
return float3(.85, .5, 0) * Lift * Lift * (Gust * 22 + Shake * 7) * Wind;""",
                    {"P": at, "Local": g.node("LocalPosition"), "Time": g.node("Time"), "Wind": g.param("Wind", wind)}, F3, title="Wind")
    for prop, node in {P.MP_BASE_COLOR: color, P.MP_SUBSURFACE_COLOR: g.out(color, "Soft"), P.MP_NORMAL: g.out(maps["Normal"], "RGB"), P.MP_ROUGHNESS: g.out(maps["ARM"], "G"), P.MP_SPECULAR: 0.25,
                       P.MP_OPACITY_MASK: g.out(maps["Alpha"], "R"), P.MP_WORLD_POSITION_OFFSET: sway}.items():
        g.output(node, prop)
    return g.finish()


def from_skeletal(world, name, spec):
    """Static twins of the skeletal plants of a native pack that ue.mjs has cloned into the project."""
    made = []
    for path in ASSETS.list_assets("/Game/" + spec["assets"], False):
        plant = ASSETS.load_asset(path)
        if not isinstance(plant, unreal.SkeletalMesh):
            continue
        target = f"{FOLDER}/{name}/{path.rsplit('/', 1)[1].split('.')[0]}"
        if not ASSETS.does_asset_exist(target):
            world.progress(f"static copy of {plant.get_name()}")
            mesh = LIB.static_from_plant(plant, target)
            if not mesh:
                world.fail(f"cannot make a static copy of {path}")
            ASSETS.save_loaded_asset(mesh, False)
        made.append(target)
    return made


def from_fbx(world, name, spec, master):
    """A scanned plant as FBX files with maps beside them."""
    source, folder = os.path.join(world.context["downloads"], name), f"{FOLDER}/{name}"
    files = sorted(glob.glob(os.path.join(source, spec["files"])))
    if not files:
        return []
    if not ASSETS.does_directory_exist(folder + "/maps"):
        world.progress(f"importing {name}")
        maps = {key: next(iter(glob.glob(os.path.join(source, pattern))), None) for key, pattern in spec["maps"].items()}
        for path in bring([m for m in maps.values() if m], folder + "/maps"):
            texture = ASSETS.load_asset(path.split(".")[0])
            low = path.lower()
            if "normal" in low:
                texture.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_NORMALMAP)
            if "basecolor" not in low:
                texture.set_editor_property("srgb", False)
            texture.set_editor_property("virtual_texture_streaming", False)
            texture.set_editor_property("max_texture_size", spec.get("size", 2048))
        LIB.finish_compiling()
        for path in bring(files, folder):
            mesh = ASSETS.load_asset(path.split(".")[0])
            if isinstance(mesh, unreal.StaticMesh):
                nanite = mesh.get_editor_property("nanite_settings")
                nanite.enabled = True
                nanite.shape_preservation = unreal.NaniteShapePreservation.PRESERVE_AREA
                MESHES.set_nanite_settings(mesh, nanite, False)
                LIB.seat_mesh(mesh, True)
    instance = asset(f"{folder}/MI_{name}", unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
    EDIT.set_material_instance_parent(instance, master)
    found = ASSETS.list_assets(folder + "/maps")
    for key, part in (("Color", "basecolor"), ("Normal", "normal"), ("ARM", "roughness"), ("Alpha", "opacity")):
        path = next((a for a in found if part in a.lower()), None)
        if path:
            EDIT.set_material_instance_texture_parameter_value(instance, key, ASSETS.load_asset(path))
    EDIT.set_material_instance_vector_parameter_value(instance, "Tint", unreal.LinearColor(*spec.get("tint", (1, 1, 1)), 1))
    EDIT.set_material_instance_scalar_parameter_value(instance, "RootCm", spec.get("rootCm", 15))
    EDIT.update_material_instance(instance)
    meshes = plants([name])
    for path in meshes:
        mesh = ASSETS.load_asset(path)
        for slot in range(len(mesh.get_editor_property("static_materials"))):
            mesh.set_material(slot, instance)
    ASSETS.save_directory(folder, False, True)
    return meshes
