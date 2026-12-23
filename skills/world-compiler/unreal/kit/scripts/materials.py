"""The kit's master materials, built by script so nothing licensed has to ship.

M_KitSolid    colour, normal, ARM (occlusion, roughness, metal packed in one picture)
M_KitSurface  the same with a Tiling value, for flat or modelled ground
M_KitPlant    cut-out leaves, light through the leaf, sway that grows with height above the pivot
M_FabSolid, M_FabPlant  the same two for Fab downloads, which bring occlusion and roughness as separate pictures
"""
import glob, os, re, unreal
MATS = "/Game/Kit/Materials"
EAL, MEL, MP = unreal.EditorAssetLibrary, unreal.MaterialEditingLibrary, unreal.MaterialProperty
tools = unreal.AssetToolsHelpers.get_asset_tools()


def white_mask():
    path = f"{MATS}/T_KitMaskWhite"
    if not EAL.does_asset_exist(path):
        x = EAL.duplicate_asset("/Engine/EngineResources/WhiteSquareTexture", path)
        x.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_MASKS); x.set_editor_property("srgb", False); EAL.save_loaded_asset(x)
    return unreal.load_asset(path)


def master(name):
    path = f"{MATS}/{name}"
    if EAL.does_asset_exist(path): return unreal.load_asset(path)
    m = tools.create_asset(name, MATS, unreal.Material, unreal.MaterialFactoryNew()); plant, fab = name.endswith("Plant"), name.startswith("M_Fab")
    ex = lambda c, x, y, **k: [e := MEL.create_material_expression(m, c, x, y), [e.set_editor_property(a, b) for a, b in k.items()]][0]
    link, out = MEL.connect_material_expressions, MEL.connect_material_property
    scalar = lambda n, v, y: ex(unreal.MaterialExpressionScalarParameter, -1200, y, parameter_name=n, default_value=v)
    tex = lambda n, y, t, s: ex(unreal.MaterialExpressionTextureSampleParameter2D, -800, y, parameter_name=n, texture=t, sampler_type=s)
    mul = lambda a, ap, b, y: [e := ex(unreal.MaterialExpressionMultiply, -400, y), link(a, ap, e, "A"), link(b, "", e, "B")][0]
    T = unreal.MaterialSamplerType; mask = white_mask(); white = unreal.load_asset("/Engine/EngineResources/WhiteSquareTexture")
    col = tex("Color", -400, white, T.SAMPLERTYPE_COLOR); nor = tex("Normal", 400, unreal.load_asset("/Engine/EngineMaterials/DefaultNormal"), T.SAMPLERTYPE_NORMAL)
    rough, ao = (tex("Rough", 0, mask, T.SAMPLERTYPE_MASKS), tex("AO", 200, mask, T.SAMPLERTYPE_MASKS)) if fab else [tex("ARM", 0, mask, T.SAMPLERTYPE_MASKS)] * 2
    if name == "M_KitSurface":
        uv = mul(ex(unreal.MaterialExpressionTextureCoordinate, -1400, -200), "", scalar("Tiling", 1, -100), -800)
        for t in (col, rough, nor): link(uv, "", t, "UVs")
    c = mul(col, "RGB", ex(unreal.MaterialExpressionVectorParameter, -800, -600, parameter_name="Tint", default_value=unreal.LinearColor(1, 1, 1, 1)), -400)
    out(c, "", MP.MP_BASE_COLOR); out(mul(rough, "R" if fab else "G", scalar("Roughness", 1, 100), 0), "", MP.MP_ROUGHNESS)
    out(ao, "R", MP.MP_AMBIENT_OCCLUSION); out(nor, "RGB", MP.MP_NORMAL)
    if plant:
        m.set_editor_property("blend_mode", unreal.BlendMode.BLEND_MASKED); m.set_editor_property("two_sided", True)
        m.set_editor_property("shading_model", unreal.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE); m.set_editor_property("opacity_mask_clip_value", 0.4)
        out(tex("Alpha", 800, mask, T.SAMPLERTYPE_MASKS), "R", MP.MP_OPACITY_MASK)
        glow = tex("Through", 600, white, T.SAMPLERTYPE_COLOR) if fab else c
        out(mul(glow, "RGB" if fab else "", scalar("Translucency", 0.6, 600), 600), "", MP.MP_SUBSURFACE_COLOR)
        w = ex(unreal.MaterialExpressionMaterialFunctionCall, -400, 1100)
        w.set_material_function(unreal.load_asset("/Engine/Functions/Engine_MaterialFunctions01/WorldPositionOffset/SimpleGrassWind"))
        z = ex(unreal.MaterialExpressionComponentMask, -1000, 1200, r=False, g=False, b=True, a=False); link(ex(unreal.MaterialExpressionLocalPosition, -1200, 1200), "", z, "")
        d = ex(unreal.MaterialExpressionDivide, -800, 1200); link(z, "", d, "A"); link(scalar("WindHeight", 100, 1300), "", d, "B")
        sat = ex(unreal.MaterialExpressionSaturate, -600, 1200); link(d, "", sat, "")
        link(scalar("WindIntensity", 0.4, 1050), "", w, "WindIntensity"); link(sat, "", w, "WindWeight"); link(scalar("WindSpeed", 0.6, 1400), "", w, "WindSpeed")
        link(ex(unreal.MaterialExpressionConstant3Vector, -800, 1500), "", w, "AdditionalWPO"); out(w, "", MP.MP_WORLD_POSITION_OFFSET)
    for u in (unreal.MaterialUsage.MATUSAGE_NANITE, unreal.MaterialUsage.MATUSAGE_INSTANCED_STATIC_MESHES): MEL.set_material_usage(m, u)
    MEL.recompile_material(m); EAL.save_loaded_asset(m); return m


def instance(name, dest, parent, tex, scalars=()):
    path = f"{dest}/{name}"
    mi = unreal.load_asset(path) if EAL.does_asset_exist(path) else tools.create_asset(name, dest, unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
    MEL.set_material_instance_parent(mi, parent)
    for k, v in tex.items(): MEL.set_material_instance_texture_parameter_value(mi, k, v)
    for k, v in dict(scalars).items(): MEL.set_material_instance_scalar_parameter_value(mi, k, v)
    EAL.save_loaded_asset(mi); return mi


def from_fab_textures(folder, name, plant, scalars=()):
    """Fab's plain FBX and glTF imports leave the material without pictures. Finds them by name in the folder and wires them up."""
    found = {}
    for a in EAL.list_assets(folder, True):
        n = a.split(".")[-1]
        if "Billboard" in n: continue
        for key, end in (("Color", "BaseColor"), ("Color", "Albedo"), ("Normal", "Normal"), ("Rough", "Roughness"), ("AO", "AO"), ("Alpha", "Opacity"), ("Through", "Translucency")):
            if n.endswith("_" + end): found.setdefault(key, unreal.load_asset(a.split(".")[0]))
    if "Color" not in found: return None
    if not plant: found.pop("Alpha", None); found.pop("Through", None)
    elif "Through" not in found: found["Through"] = found["Color"]
    C = unreal.TextureCompressionSettings
    for k, t in found.items():
        want = {"Color": C.TC_DEFAULT, "Through": C.TC_DEFAULT, "Normal": C.TC_NORMALMAP}.get(k, C.TC_MASKS); srgb = k in ("Color", "Through")
        if (t.get_editor_property("compression_settings"), t.get_editor_property("srgb"), t.get_editor_property("virtual_texture_streaming")) != (want, srgb, False):
            t.set_editor_property("compression_settings", want); t.set_editor_property("srgb", srgb); t.set_editor_property("virtual_texture_streaming", False); EAL.save_loaded_asset(t)
    return instance(name, folder, master("M_FabPlant" if plant else "M_FabSolid"), found, scalars)
