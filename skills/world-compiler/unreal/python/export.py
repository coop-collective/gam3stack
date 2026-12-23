"""Export stage of `ue.mjs export`: writes the built scene as plain data, without any mesh or texture. Changes nothing in the level."""
import array
import glob
import json
import os

import unreal

from world.stage import ACTORS, ASSETS

LIMIT = 900
REGISTRY = unreal.AssetRegistryHelpers.get_asset_registry()
OPTIONS = unreal.AssetRegistryDependencyOptions(include_soft_package_references=False, include_hard_package_references=True)


def plain(value):
    if isinstance(value, (bool, int, float, str)) or value is None:
        return value
    if isinstance(value, unreal.LinearColor):
        return [value.r, value.g, value.b, value.a]
    if isinstance(value, unreal.Color):
        return [value.r, value.g, value.b, value.a]
    if isinstance(value, unreal.ExponentialHeightFogData):
        return {"fog_density": value.fog_density, "fog_height_falloff": value.fog_height_falloff, "fog_height_offset": value.fog_height_offset}
    return value.get_path_name() if isinstance(value, unreal.Object) else str(value)


def read(target, names):
    return {n: plain(target.get_editor_property(n)) for n in names.split()}


def write(folder, name, data):
    with open(os.path.join(folder, name), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)


def lighting(actors):
    one = lambda cls: next(a for a in actors if isinstance(a, cls))
    sun, volume = one(unreal.DirectionalLight), next(a for a in actors if isinstance(a, unreal.PostProcessVolume))
    turn, ray, settings = sun.get_actor_rotation(), sun.get_actor_forward_vector(), volume.get_editor_property("settings")
    look = "auto_exposure_method auto_exposure_min_brightness auto_exposure_max_brightness auto_exposure_bias local_exposure_highlight_contrast_scale local_exposure_shadow_contrast_scale bloom_intensity vignette_intensity"
    return {
        "sun": {"direction_of_travel": [ray.x, ray.y, ray.z], "pitch_deg": turn.pitch, "yaw_deg": turn.yaw, **read(sun.light_component, "intensity use_temperature temperature light_source_angle")},
        "atmosphere": read(one(unreal.SkyAtmosphere).get_component_by_class(unreal.SkyAtmosphereComponent), "mie_scattering_scale rayleigh_scattering_scale ground_albedo"),
        "sky_light": read(one(unreal.SkyLight).light_component, "intensity real_time_capture"),
        "fog": {"base_height_cm": one(unreal.ExponentialHeightFog).get_actor_location().z, **read(one(unreal.ExponentialHeightFog).component, "fog_density fog_height_falloff second_fog_data start_distance fog_cutoff_distance enable_volumetric_fog volumetric_fog_scattering_distribution volumetric_fog_albedo")},
        "clouds": read(one(unreal.VolumetricCloud).get_component_by_class(unreal.VolumetricCloudComponent), "layer_bottom_altitude layer_height material"),
        "exposure_and_look": {**read(settings, look), "note": "exposure adapts to each picture between min and max brightness, given as EV100"},
    }


def sources(world):
    """Asset path -> manifest source, from every entry of the kit."""
    known = {}
    for role, entries in world.context["_kit"].items():
        for e in entries:
            if isinstance(e, dict):
                for path in [e.get("asset"), *(e.get("textures") or {}).values()]:
                    if path:
                        known[path] = (role, {**(e.get("source") or {}), "licence": e.get("licence") or (e.get("source") or {}).get("licence")})
    return known


def origin(path, known, packs, downloads, art):
    """Where an asset comes from, as far as this machine can tell. Unknown stays unknown."""
    parts = path.split("/")
    # The folder of one asset pack: the third level where several packs share a parent folder, or else the first one below /Game.
    folder = "/".join(parts[:5] if path.startswith("/Game/MS/") else parts[:4] if path.startswith(("/Game/Fab/", "/Game/Kit/")) else parts[:3]) + "/"
    row = {"origin": "unknown", "listing": None, "licence": None, "source_file": None}
    match = known.get(path) or next((v for k, v in known.items() if k.startswith(folder)), None)
    if path.startswith("/Game/Megaplant_Library/") or path.startswith("/Game/World/plants/"):
        name = next((n for n, s in packs.items() if path.startswith(f"/Game/World/plants/{n}/") or (s.get("assets") and path.startswith("/Game/" + "/".join(s["assets"].split("/")[:2]) + "/"))), None)
        spec = packs.get(name, {})
        row["origin"] = f"Fab, {spec['pack'].replace('_', ':')}" if spec.get("pack") else f"Fab download {name}"
        row["licence"] = "Fab licence of the user's own claim, not checked here"
        if spec.get("kind") == "fbx":
            row["source_file"] = next(iter(sorted(glob.glob(os.path.join(downloads, name, spec["files"])))), None)
        if path.startswith("/Game/World/plants/") and spec.get("kind") == "native":
            row["note"] = "static copy made by this skill from the skeletal plant of the same name"
    elif match:
        role, src = match
        row.update(origin=src.get("publisher") or src.get("site") or "kit", listing=src.get("url"), licence=src.get("licence") or src.get("license") or src.get("price"), role=role, title=src.get("title"), kit_source_format=src.get("format"))
    elif path.startswith("/Engine/") or path.startswith("/ProceduralVegetationEditor/"):
        row.update(origin="Unreal Engine content", licence="Unreal Engine EULA")
    elif path.startswith("/Game/World/"):
        found = next((n for n in art if any(n in p for p in parts)), None)
        row.update(origin="made by this skill" if not found else "Poly Haven", licence=None if not found else "CC0")
        if found:
            row.update(listing=f"https://polyhaven.com/a/{found}", source_file=art[found])
    row["non_unreal_source_here"] = bool(row["source_file"] and os.path.splitext(row["source_file"])[1].lower() in (".fbx", ".usd", ".usdc", ".usda", ".gltf", ".glb", ".obj"))
    return row


def run(world):
    out = world.context["out"]
    os.makedirs(os.path.join(out, "instances"), exist_ok=True)
    for old in glob.glob(os.path.join(out, "instances", "*.f32")):
        os.remove(old)
    actors = ACTORS.get_all_level_actors()
    views = {}
    for name, v in world.pack["views"].items():
        eye, aim = (unreal.Vector(p[0] * 100, p[2] * 100, p[1] * 100) for p in (v["eye"], v["target"]))
        turn = unreal.MathLibrary.find_look_at_rotation(eye, aim)
        views[name] = {"position_cm": [eye.x, eye.y, eye.z], "target_cm": [aim.x, aim.y, aim.z], "pitch_deg": turn.pitch, "yaw_deg": turn.yaw, "roll_deg": 0, "horizontal_fov_deg": v["fov"], "size": world.config("views")["size"]}
    write(out, "cameras.json", {"axes": "Unreal: x, y on the ground, z up, left-handed, cm", "views": views, "light": lighting(actors)})

    layers, meshes, total = [], {}, 0
    for actor in actors:
        for part in actor.get_components_by_class(unreal.InstancedStaticMeshComponent):
            mesh, count = part.get_editor_property("static_mesh"), part.get_instance_count()
            if not mesh or not count or isinstance(part, unreal.GrassInstancedStaticMeshComponent):
                continue
            layer = next((str(t)[6:] for t in part.get_editor_property("component_tags") if str(t).startswith("layer:")), "")
            world.progress(f"{actor.get_actor_label()} {layer} {mesh.get_name()}")
            data = array.array("f")
            for k in range(count):
                t = part.get_instance_transform(k, True)
                p, q, s = t.translation, t.rotation, t.scale3d
                data.extend((p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z))
            file = f"instances/{len(layers):03d}_{layer or actor.get_actor_label()}_{mesh.get_name()}.f32".replace(" ", "_")
            with open(os.path.join(out, file), "wb") as f:
                data.tofile(f)
            box = mesh.get_bounding_box()
            used = [part.get_material(i) for i in range(part.get_num_materials())]
            layers.append({"file": file, "group": actor.get_actor_label(), "layer": layer, "mesh": mesh.get_path_name().split(".")[0], "count": count, "materials": [m.get_path_name().split(".")[0] if m else None for m in used]})
            meshes[mesh.get_path_name().split(".")[0]] = {"bounds_min_cm": [box.min.x, box.min.y, box.min.z], "bounds_max_cm": [box.max.x, box.max.y, box.max.z]}
            total += count
    grass = {}
    for name in world.config("cover")["types"]:
        kind = ASSETS.load_asset(f"/Game/World/ground/LG_{name}")
        rows = []
        for v in kind.get_editor_property("grass_varieties"):
            mesh, size = v.get_editor_property("grass_mesh"), v.get_editor_property("scale_x")
            rows.append({"mesh": mesh.get_path_name().split(".")[0], "per_100_m2": v.get_editor_property("grass_density").default, "scale": [size.min, size.max]})
            meshes.setdefault(rows[-1]["mesh"], {})
        grass[name] = rows
    write(out, "instances.json", {"record": "10 little-endian float32: x y z (cm), quaternion x y z w, scale x y z", "total": total, "layers": layers, "ground_cover_grown_at_run_time": grass})

    # Everything the used meshes and the ground refer to, down to the textures.
    world.progress("reading what the assets use")
    todo, seen = list(meshes) + [m for row in layers for m in row["materials"] if m], set()
    landscape = next((a for a in actors if isinstance(a, unreal.Landscape)), None)
    if landscape:
        todo.append(landscape.get_editor_property("landscape_material").get_path_name().split(".")[0])
    while todo:
        path = todo.pop()
        if path in seen or not path.startswith(("/Game/", "/Engine/", "/ProceduralVegetationEditor/", "/WorldCompiler/")):
            continue
        seen.add(path)
        todo += [str(d) for d in REGISTRY.get_dependencies(path, OPTIONS) or []]
    roots = [world.context["art"]] if world.context.get("art") else []
    art = {}
    for root in roots:
        for folder in glob.glob(os.path.join(root, "*", "*")):
            if os.path.isdir(folder):
                models = [f for f in glob.glob(os.path.join(folder, "**", "*"), recursive=True) if f.lower().endswith((".gltf", ".glb", ".fbx", ".usdc", ".usd"))]
                art[os.path.basename(folder)] = models[0] if models else folder
    known, packs, rows = sources(world), world.config("plants")["packs"], []
    for path in sorted(seen):
        found = REGISTRY.get_assets_by_package_name(path)
        kind = str(found[0].asset_class_path.asset_name) if found else ""
        if kind in ("StaticMesh", "SkeletalMesh") or kind.startswith("Texture"):
            rows.append({"asset": path, "type": kind, **meshes.get(path, {}), **origin(path, known, packs, world.context["downloads"], dict(sorted(art.items(), key=lambda a: -len(a[0]))))})
    write(out, "assets.json", {"note": "Only what this machine can tell. null means not known. No mesh or texture is included in this export.", "assets": rows})
    with open(os.path.join(out, "README.md"), "w", encoding="utf-8") as f:
        f.write(README.format(pack=world.context["packDir"], total=total, files=len(layers)))
    return {"instances": total, "files": len(layers), "assets": len(rows), "unknown origin": sum(r["origin"] == "unknown" for r in rows)}


README = """# Valley export

Plain data of one built scene, for drawing it in another renderer. No meshes or textures are included: most are licensed to the owner of this machine.

- Axes: Unreal's. x and y lie on the ground, z is up, left-handed, centimetres. The world pack (metres, y up) is x = x/100, y = z/100, z = y/100.
- `cameras.json`: views with position, look-at point, pitch and yaw in degrees, horizontal field of view, and the sun, atmosphere, sky light, fog, clouds and exposure.
  `direction_of_travel` is where sunlight goes, from the sun to the ground. Exposure adapts within the EV100 range given, so it has no single value.
- `instances.json`: one row per file in `instances/`, with its mesh, count and materials. {total} instances in {files} files.
- `instances/*.f32`: 40 bytes per instance, no header: 10 little-endian float32, x y z in cm, rotation quaternion x y z w, scale x y z. A negative scale mirrors the piece.
  Position is that of the mesh's own origin. Transform order: scale, rotate, move.
- `assets.json`: every mesh and texture that the scene uses, with source, listing and licence as far as known, and `source_file` when a file that is not an Unreal asset is on this machine.
- Ground: not repeated here. Height, layer weights, masks, rivers and roads are in `{pack}` (`pack.json`, `.r16` and `.r8` grids, row-major).
- Short grass is not in the files. The engine grows it around the camera from the ground layers. `ground_cover_grown_at_run_time` gives its meshes, density and size.
"""
