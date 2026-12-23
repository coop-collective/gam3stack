"""Run after downloading from Fab, in your own project. Finds the kit's assets, applies the kit's settings, says what is missing.

  py ".../kit/scripts/setup_kit.py" [--roles cliff_large,fern] [--dry-run] [--cc0 DOWNLOAD_DIR] [--manifest FILE] [--out FILE]

It needs no fixed set: anything missing is reported with its Fab link, and the role falls back to its CC0 asset when you have it.
It writes <project>/kit-manifest.json, the same shape as manifest.json but with the paths that exist in this project. Safe to run again.
"""
import json, os, re, sys, unreal
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import materials
from tune import tune
EAL = unreal.EditorAssetLibrary; TIERS = ["raw", "high", "medium", "mid", "low"]
say = lambda t: unreal.log("[kit] " + t)


def args():
    a, out = sys.argv[1:], {"--manifest": os.path.join(HERE, "..", "manifest.json"), "--out": os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_dir()), "kit-manifest.json")}
    while a:
        k = a.pop(0); out[k] = True if k == "--dry-run" else a.pop(0)
    return out


class Library:
    """Every mesh and texture in /Game, with the Fab listing it was imported from where Unreal still knows it."""
    def __init__(self):
        ar = unreal.AssetRegistryHelpers.get_asset_registry(); ar.scan_paths_synchronous(["/Game"], True)
        f = unreal.ARFilter(class_paths=[unreal.TopLevelAssetPath("/Script/Engine", c) for c in ("StaticMesh", "SkeletalMesh", "Texture2D", "MaterialInstanceConstant")], package_paths=["/Game"], recursive_paths=True)
        self.all = [(str(d.package_name), str(d.asset_class_path.asset_name), str(d.get_tag_value("AssetImportData") or "")) for d in ar.get_assets(f)]

    def by_listing(self, src, kind):
        uid = (src.get("url") or "").rstrip("/").split("/")[-1]; key = src.get("id", "")
        word = re.compile(rf"(?<![A-Za-z0-9]){re.escape(key)}(?![A-Za-z0-9])", re.I) if key and not key.startswith("/") else None
        return [p for p, c, imp in self.all if c in kind and ((word and word.search(p)) or (uid and (uid in imp or uid in p)))]


def variant(path):
    """What tells the pieces of one download apart: VarA, _01, _02 and so on."""
    n = path.split("/")[-1]; v = re.search(r"Var_?([A-Z])\b|Var([A-Z])_", n)
    return (v.group(1) or v.group(2)) if v else (re.findall(r"_(\d{2})(?=_|$)", n) or [""])[-1]


def pick_mesh(want, found):
    found = [p for p in found if not re.search(r"LOD[1-9]|Billboard|_Collision", p)]
    if not found: return None
    tier = lambda p: next((i for i, t in enumerate(TIERS) if re.search(rf"[/_]{t}([/_]|$)", p, re.I)), 1); v = variant(want["asset"])
    same = [p for p in found if variant(p) == v]
    return sorted(same or found, key=lambda p: (tier(p), p))[0]


def pick_textures(found):
    ends = {"color": ("_D", "BaseColor", "Albedo", "_B"), "normal": ("_N", "Normal"), "arm": ("_ORDp", "_ORM", "_ORD", "_ORMDp"), "rough": ("Roughness",), "ao": ("_AO",), "height": ("Displacement", "_H")}
    found = [p for p in found if "billboard" not in p.lower()]
    return {k: t for k, v in ends.items() if (t := next((p for e in v for p in found if p.lower().endswith(e.lower())), None))}


# the pictures' names in the materials of the Fab plugin (/Fab/Materials/Standard)
FAB_PARAMS = {"color": "BaseColorTexture", "normal": "NormalTexture", "arm": "MetallicRoughnessTexture", "height": "HeightTexture"}


def pick_surface(lib, src):
    """Fab's Megascans import makes a finished material: ask it for its pictures. Otherwise go by file name.
    Returns the changed manifest fields, or None when colour, normal or roughness is not there."""
    for mi in sorted(lib.by_listing(src, ("MaterialInstanceConstant",))):
        o = unreal.load_asset(mi); t = {}
        for k, name in FAB_PARAMS.items():
            x = unreal.MaterialEditingLibrary.get_material_instance_texture_parameter_value(o, name) if o else None
            if x and not x.get_path_name().startswith(("/Engine/", "/Fab/")): t[k] = x.get_path_name().split(".")[0]
        if {"color", "normal", "arm"} <= set(t): return {"asset": mi, "textures": t, "armChannels": "red occlusion, green roughness, blue metal"}
    t = pick_textures(lib.by_listing(src, ("Texture2D",)))
    if not {"color", "normal"} <= set(t) or not {"arm", "rough"} & set(t): return None
    if "arm" in t: t.pop("rough", None); t.pop("ao", None); return {"textures": t}
    return {"textures": t, "armChannels": "no packed picture: use rough and ao"}


def fix_scale(mesh, want, dry):
    """A file read in the wrong unit is 100 or 2.54 times off; anything else is left as the artist made it."""
    if not want.get("size_m") or not isinstance(mesh, unreal.StaticMesh): return None
    b = mesh.get_bounding_box(); have = max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z) / 100; k = max(want["size_m"]) / max(have, 1e-6)
    unit = next((u for u in (100, 0.01, 2.54, 1 / 2.54, 10, 0.1) if abs(k / u - 1) < 0.08), None)
    if not unit: return None
    if not dry:
        sub = unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem); s = sub.get_lod_build_settings(mesh, 0); o = s.get_editor_property("build_scale3d")
        s.set_editor_property("build_scale3d", o * unit); sub.set_lod_build_settings(mesh, 0, s)
    return f"scale x{unit:g}"


def fix_pivot(mesh, dry):
    """Plants are placed by their root. When the pivot is not at the bottom, move the vertices so that it is."""
    b = mesh.get_bounding_box(); h = b.max.z - b.min.z; off = b.min.z
    if h < 1 or -0.35 * h < off < 0.06 * h: return None
    if not dry:
        d = unreal.DynamicMesh(); A, lod = unreal.GeometryScript_AssetUtils, unreal.GeometryScriptMeshReadLOD()
        A.copy_mesh_from_static_mesh(mesh, d, unreal.GeometryScriptCopyMeshFromAssetOptions(), lod)
        unreal.GeometryScript_MeshTransforms.translate_mesh(d, unreal.Vector(0, 0, -off)); w = unreal.GeometryScriptMeshWriteLOD()
        A.copy_mesh_to_static_mesh(d, mesh, unreal.GeometryScriptCopyMeshToAssetOptions(), w)
    return "pivot to the root"


def wire(mesh, path, plant, dry):
    """Fab's plain FBX and glTF imports arrive grey: join them to their own pictures. Quixel's Unreal format arrives finished."""
    names = [m.material_interface for m in mesh.static_materials]
    def bare(m): return m is None or (isinstance(m, unreal.Material) and not unreal.MaterialEditingLibrary.get_used_textures(m)) or m.get_path_name().startswith("/Engine/")
    if not any(bare(m) for m in names): return None
    folder = path.rsplit("/", 1)[0]
    if dry: return "material from its textures"
    size = mesh.get_bounding_box().max.z; mi = materials.from_fab_textures(folder, "MI_Kit_" + re.sub(r"\W", "_", folder.split("/")[-1])[:40], plant, {"WindHeight": max(30, size)} if plant else {})
    if not mi: return "NO TEXTURES FOUND for its material"
    for i in range(len(names)): mesh.set_material(i, mi)
    return "material from its textures"


def main():
    a = args(); dry = bool(a.get("--dry-run")); data = json.load(open(a["--manifest"])); only = set(filter(None, str(a.get("--roles", "")).split(",")))
    if a.get("--cc0") and not dry:
        import import_cc0
        for _ in import_cc0.run(os.path.abspath(a["--cc0"])): pass
    lib = Library(); say(f"{len(lib.all)} meshes and textures in this project"); roles, missing, seen, empty = {}, {}, {}, []
    for role, wants in data["roles"].items():
        if only and role not in only: continue
        have = []
        for w in wants:
            src, e = w.get("source", {}), dict(w); lost = None
            if "textures" in w:
                if not all(EAL.does_asset_exist(p) for p in w["textures"].values() if p):
                    new = pick_surface(lib, src); lost = not new
                    if new: e.pop("asset", None); e.update(new); e["moved"] = True
            elif not EAL.does_asset_exist(w["asset"]):
                p = pick_mesh(w, lib.by_listing(src, ("StaticMesh", "SkeletalMesh"))); lost = not p
                if p: e["asset"], e["moved"] = p, True
            if lost: missing.setdefault((src.get("title") or w.get("asset") or src.get("url"), src.get("url") or "no link known: " + str(src.get("note", "")), src.get("price", "")), []).append(role); continue
            if e.get("asset") and e["asset"] not in seen and "textures" not in w:
                o = unreal.load_asset(e["asset"]); did = []
                if isinstance(o, unreal.StaticMesh):
                    kind = w.get("kind", "solid"); did = [x for x in (fix_scale(o, w, dry), fix_pivot(o, dry) if kind != "solid" else None, wire(o, e["asset"], kind != "solid", dry)) if x]
                    did += tune(o, kind) if not dry else []
                    if did and not dry: EAL.save_loaded_asset(o, False)
                seen[e["asset"]] = did
                if did: say(f"{e['asset']}: {', '.join(did)}")
            have.append(e)
        roles[role] = have
        if not have: empty.append(role)
        elif all(e.get("licence") == "cc0" for e in have) and any(w.get("licence") != "cc0" for w in wants): say(f"{role}: using the CC0 stand-in")
    if not dry:
        with open(a["--out"], "w") as f: json.dump({**data, "roles": roles}, f, indent=1)
    say(f"ready: {sum(map(len, roles.values()))} assets in {sum(1 for r in roles.values() if r)} roles, {sum(1 for d in seen.values() if d)} changed" + ("" if dry else f". Wrote {a['--out']}"))
    if empty: say("roles with nothing at all: " + ", ".join(empty))
    if missing:
        say(f"missing downloads: {len(missing)}")
        for (title, url, price), used in sorted(missing.items(), key=lambda x: -len(x[1])): say(f"  {title} | {url} | {price} | for {', '.join(sorted(set(used)))}")
    return roles, missing


if __name__ == "__main__": main()
