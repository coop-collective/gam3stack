"""Grass, tufts and ferns: fills the landscape grass types that the ground material already spreads over its layers."""
import unreal

from world.plants import plant_material, plants
from world.scans import scan
from world.stage import ASSETS

LIMIT = 300  # seconds, on a busy machine


def run(world):
    config = world.config("cover")
    master, pieces, counts = plant_material(world, config["wind"]), {}, {}
    for name, spec in config["types"].items():
        path = f"/Game/World/ground/LG_{name}"
        if not ASSETS.does_asset_exist(path):
            world.fail(f"{path} is missing: run the ground stage after adding a type")
        own = plants(spec.get("plants", []))
        from_kit = [] if own else [e["asset"] for role in spec.get("kit", []) for e in world.kit(role) if ASSETS.does_asset_exist(e["asset"]) and isinstance(ASSETS.load_asset(e["asset"]), unreal.StaticMesh)]
        varieties, chosen = [], [(p, 1, spec["kitScale"]) for p in from_kit]
        for source, part, share in [] if from_kit else spec["meshes"]:
            if source not in pieces:
                look = config["scans"].get(source, {})
                pieces[source] = scan(world, source, master, look.get("tint", (1, 1, 1)), {"RootCm": look.get("rootCm", 15)}, plant=True)[0]
            found = [p for p in pieces[source] if part in p.rsplit("/", 1)[-1]]
            if not found:
                world.fail(f"{source} has no mesh with '{part}' in its name: {pieces[source]}")
            chosen += [(p, share / len(found), spec["scale"]) for p in found]
        # Plants of a pack stand among the scans: tall stalks over short grass.
        among = sum(share for _, share, _ in chosen) * spec.get("plantShare", 1) / max(0.01, 1 - spec.get("plantShare", 1)) if own else 0
        chosen += [(p, among / len(own), spec["plantScale"]) for p in own]
        total = sum(share for _, share, _ in chosen)
        for path_, share, scale in chosen:
            v = unreal.GrassVariety()
            # Grass density counts plants on ten metres square.
            for key, value in {"grass_mesh": ASSETS.load_asset(path_), "grass_density": unreal.PerPlatformFloat(spec["perM2"] * 100 * share / total), "use_grid": True, "placement_jitter": 1.0,
                               "start_cull_distance": unreal.PerPlatformInt(int(spec["cull"][0] * 100)), "end_cull_distance": unreal.PerPlatformInt(int(spec["cull"][1] * 100)), "scaling": unreal.GrassScaling.UNIFORM,
                               "scale_x": unreal.FloatInterval(*scale), "random_rotation": True, "align_to_surface": True, "cast_dynamic_shadow": True,
                               "shadow_cache_invalidation_behavior": unreal.ShadowCacheInvalidationBehavior.RIGID}.items():
                try:
                    v.set_editor_property(key, value)
                except Exception as error:
                    world.log(f"{key}: {error}")
            varieties.append(v)
        grass = ASSETS.load_asset(path)
        grass.set_editor_property("grass_varieties", varieties)
        ASSETS.save_loaded_asset(grass, False)
        counts[name] = f"{len(varieties)} {'plant pack' if own else 'kit' if from_kit else 'scan'}"
    return counts
