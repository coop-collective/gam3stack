"""Import the Poly Haven downloads named in cc0.json as /Game/Kit/CC0. Args: SOURCE_DIR [id ...]

Each object in a model file becomes its own mesh with the pivot where the artist put it (the base, for plants). Finished ids are skipped.
"""
import glob, json, os, re, sys, unreal
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from tune import tune
from materials import instance, master, white_mask
CFG = json.load(open(os.path.join(HERE, "..", "cc0.json"))); ROOT = "/Game/Kit/CC0"
EAL = unreal.EditorAssetLibrary
tools = unreal.AssetToolsHelpers.get_asset_tools()


def texture(file, dest, kind):
    name = "T_" + re.sub(r"_[0-9]k$", "", os.path.splitext(os.path.basename(file))[0]); path = f"{dest}/{name}"
    if EAL.does_asset_exist(path): return unreal.load_asset(path)
    t = unreal.AssetImportTask(); t.filename, t.destination_path, t.destination_name = file, dest, name
    t.automated, t.replace_existing, t.save = True, True, False; tools.import_asset_tasks([t]); x = unreal.load_asset(path); assert x, file
    C, quiet = unreal.TextureCompressionSettings, unreal.PropertyAccessChangeNotifyMode.NEVER  # one rebuild for all of it, not one for each
    x.set_editor_property("compression_settings", {"normal": C.TC_NORMALMAP, "color": C.TC_DEFAULT}.get(kind, C.TC_MASKS), quiet)
    x.set_editor_property("srgb", kind == "color", quiet); x.set_editor_property("flip_green_channel", kind == "normal" and "_gl" in file, quiet)
    x.set_editor_property("virtual_texture_streaming", False)
    EAL.save_loaded_asset(x); return x


def mesh_wanted(name, names):
    return any(name in (n, "SM_" + n) or n in name for n in names)


def model(i, cfg, src):
    d, dest = f"{src}/models/{i}", f"{ROOT}/{i}"; g = json.load(open(f"{d}/{i}.gltf")); tall = cfg["role"].startswith(("tree", "sapling"))
    file = f"{d}/{i}.gltf"
    if cfg.get("only"):                             # a file can hold several trees of millions of triangles; take the ones we want
        keep = [k for k, n in enumerate(g["nodes"]) if re.search(cfg["only"], n["name"])]; g["scenes"] = [{"nodes": keep}]; g["scene"] = 0
        file = f"{d}/{i}_kit.gltf"; used = {g["nodes"][k]["mesh"] for k in keep}; order = sorted(used)
        g["nodes"] = [{**g["nodes"][k], "mesh": order.index(g["nodes"][k]["mesh"])} for k in keep]; g["scenes"][0]["nodes"] = list(range(len(keep)))
        g["meshes"] = [g["meshes"][m] for m in order]; json.dump(g, open(file, "w"))
    p = unreal.InterchangeGenericAssetsPipeline(); p.get_editor_property("material_pipeline").set_editor_property("import_materials", False)
    p.get_editor_property("material_pipeline").get_editor_property("texture_pipeline").set_editor_property("import_textures", False)
    mp = p.get_editor_property("mesh_pipeline"); mp.set_editor_property("collision", False); mp.set_editor_property("build_nanite", False)
    opt = unreal.InterchangePipelineStackOverride(); opt.add_pipeline(p)
    t = unreal.AssetImportTask(); t.filename, t.destination_path, t.automated, t.replace_existing, t.save, t.options = file, dest, True, True, False, opt
    tools.import_asset_tasks([t]); made = []
    names = {n["name"] for n in g["nodes"]} | {m["name"] for m in g["meshes"]}
    mats, images = {}, [x["uri"] for x in g["images"]]
    for m in g["materials"]:
        uri = images[g["textures"][m["pbrMetallicRoughness"]["baseColorTexture"]["index"]]["source"]]; base = os.path.basename(uri).split("_diff_")[0]
        find = lambda *k: next((f for x in k for f in glob.glob(f"{d}/textures/{base}_{x}_*k.*")), None)
        alpha = find("alpha", "opacity"); cut = alpha and not re.search("bark|trunk|dead|branches$", m["name"])
        if cut and cfg["kind"] == "plant" and len(g["materials"]) > 1 and m.get("alphaMode") is None and not re.search("twig|lea", m["name"]): cut = False
        tex = {"Color": texture(find("diff"), dest, "color"), "Normal": texture(find("nor_gl"), dest, "normal")}
        if find("arm"): tex["ARM"] = texture(find("arm"), dest, "arm")
        if cut: tex["Alpha"] = texture(alpha, dest, "alpha")
        plant = cfg["kind"] == "plant" and (cut or not tall)
        mats[m["name"]] = instance("MI_" + m["name"], dest, master("M_KitPlant" if plant else "M_KitSolid"), tex, {"WindHeight": 600, "WindIntensity": 0.25} if plant and tall else {})
    for a in EAL.list_assets(dest, False):
        o = unreal.load_asset(a.split(".")[0])
        if not isinstance(o, unreal.StaticMesh): continue
        for k, s in enumerate(o.get_editor_property("static_materials")):
            slot = str(s.get_editor_property("material_slot_name")); mi = mats.get(slot) or next((v for n, v in mats.items() if slot.lower().endswith(n.lower())), None)
            assert mi or len(mats) == 1, f"{i}: no material for slot {slot}"; o.set_material(k, mi or next(iter(mats.values())))
        if not mesh_wanted(o.get_name(), names): continue
        kind = "solid" if cfg["kind"] == "solid" else "tree" if cfg["role"].startswith("tree") else "plant"
        EAL.save_loaded_asset(o, False); tune(o, kind)
        new = f"{dest}/SM_{re.sub('_LOD0$', '', o.get_name())}"
        if o.get_name() not in new.split("/")[-1][3:] or not o.get_name().startswith("SM_"): EAL.rename_asset(o.get_path_name().split(".")[0], new)
        made.append(new)
    unreal.log(f"kit {i}: {len(made)} meshes"); return made


def surface(i, cfg, src):
    d, dest = f"{src}/surfaces/{i}", f"{ROOT}/Surfaces/{i}"; f = lambda k: next(iter(glob.glob(f"{d}/{k}.*")), None); tex = {}
    for k, p in (("color", "Color"), ("normal", "Normal"), ("arm", "ARM"), ("height", None)):
        if not f(k): continue
        link = f"{d}/{i}_{k}{os.path.splitext(f(k))[1]}"
        if not os.path.exists(link): os.link(f(k), link)
        t = texture(link, dest, k)
        if p: tex[p] = t
    instance("MI_" + i, dest, master("M_KitSurface"), tex); unreal.log(f"kit surface {i}")


def run(src, only=()):
    white_mask()
    for i, c in CFG["surfaces"].items():
        if (not only or i in only) and os.path.isdir(f"{src}/surfaces/{i}") and not EAL.does_asset_exist(f"{ROOT}/Surfaces/{i}/MI_{i}"): surface(i, c, src); yield
    for i, c in CFG["models"].items():
        if (only and i not in only) or not os.path.exists(f"{src}/models/{i}/{i}.gltf"): continue
        if any("/SM_" in a for a in (EAL.list_assets(f"{ROOT}/{i}", False) if EAL.does_directory_exist(f"{ROOT}/{i}") else [])): continue
        try: model(i, c, src)
        except Exception as e: unreal.log_error(f"kit FAILED {i}: {e}")
        yield


if __name__ == "__main__":
    for _ in run(sys.argv[1], sys.argv[2:]): pass
