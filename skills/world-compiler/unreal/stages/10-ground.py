"""Ground textures, the landscape material, the runtime virtual textures, and the function that blends meshes into the ground."""
import os
import struct

import unreal

from world.graph import EDIT, F1, F2, F3, F4, Graph, P, asset, struct as struct_
from world.stage import ASSETS, LIB

LIMIT = 420  # seconds, on a busy machine

COLUMNS, ROWS = 16, 6


def surface_files(world, spec):
    """(colour, height, normal, arm, green up) for a layer: the kit's asset when it has one, else the local scan."""
    for entry in world.kit(spec.get("kit", "")):
        maps = entry.get("textures", entry)
        if all(maps.get(k) for k in ("color", "normal", "arm")):
            return maps["color"], maps.get("height") or (maps["arm"] + "#B" if "blue displacement" in entry.get("armChannels", "") else ""), maps["normal"], maps["arm"], entry.get("normalFormat", "DX") == "GL"
    folder = os.path.join(world.context["art"], "surfaces", spec["scan"])
    files = [os.path.join(folder, f"{name}.jpg") for name in ("color", "height", "normal", "arm")]
    missing = [f for f in files if not os.path.exists(f)]
    if missing:
        world.fail(f"missing scans {missing}. Run scripts/fetch-art.mjs or map the layer to another scan in config/ground.json")
    return (*files, True)


def surface_array(path, kind, size, *files, flip=()):
    """The array is slow to compress, so it is only made again when its sources change."""
    stamp = repr((2, kind, size, flip, [[(f, os.path.getmtime(f) if os.path.isfile(f) else 0) for f in group] for group in files]))
    if ASSETS.does_asset_exist(path) and ASSETS.get_metadata_tag(ASSETS.load_asset(path), "WorldSource") == stamp:
        return ASSETS.load_asset(path)
    texture = LIB.build_surface_array(path, kind, size, *files, list(flip))
    if texture:
        ASSETS.set_metadata_tag(texture, "WorldSource", stamp)
    return texture


def table(world, config, layers, specs):
    """Everything tunable as one small float texture, so a new number needs no shader compile."""
    index = {name: i for i, name in enumerate(layers)}
    data = [0.0] * (COLUMNS * ROWS * 4)

    def put(column, row, values):
        for c, v in enumerate(values):
            data[(row * COLUMNS + column) * 4 + c] = float(v)

    for i, spec in enumerate(specs):
        put(i, 0, [spec["tile"], spec.get("contrast", 0.5), spec.get("spin", 1), 1 if spec.get("triplanar") else 0])
        put(i, 1, [*spec.get("tint", [1, 1, 1]), spec.get("saturation", 1)])
        put(i, 2, [spec.get("rough", 1), spec.get("roughAdd", 0), spec.get("bump", 1), spec.get("lift", 0.04)])
        put(i, 3, [index.get(spec.get("rock"), i), spec.get("wet", 1), spec.get("macro", 0.25), spec.get("punch", 0)])
        put(i, 4, [*spec.get("tint2", [1, 1, 1]), spec.get("tint2Amount", 0)])
    b, s, m, w, r, k, d, t = (config[n] for n in ("blend", "slope", "macro", "wet", "relief", "rock", "displacement", "talus"))
    for i, row in enumerate([
        [b["depth"], b["noise"], b["noiseScale"], 0], [s["start"], s["end"], s["noise"], s["maskGain"]], [*m["scales"], m["hue"]],
        [w["shoreHeight"], w["roughness"], w["puddles"], w["river"]], [r["cavity"], r["crest"], r["flow"], 0], [k["strataHeight"], k["strata"], k["macroTile"], k["macro"]],
        [d["range"], d["fadeStart"], d["fadeEnd"], 0], [index.get(t["layer"], -1), t["gain"], 0, 0],
    ]):
        put(i, 5, row)
    path = os.path.join(world.dir, "ground_table.f32")
    with open(path, "wb") as f:
        f.write(struct.pack(f"<{len(data)}f", *data))
    return LIB.build_float_texture("/Game/World/ground/T_GroundTable", COLUMNS, ROWS, 4, path, True)


def pack_uv(g, position, world):
    """Pack grid coordinates with samples at texel centres, so textures and landscape agree to the sample."""
    n, size = world.pack["samples"], world.pack["size"] / 100
    return g.custom("return ((P.xy / Size + .5) * (N - 1) + .5) / N;", {"P": position, "Size": size, "N": n}, F2, title="Pack UV")


def ground_material(world, config, layers, textures, rvts):
    material = asset("/Game/World/ground/M_Ground", unreal.Material, unreal.MaterialFactoryNew())
    lift = config["displacement"]["range"]
    for key, value in {"tangent_space_normal": False, "enable_tessellation": lift > 0, "used_with_nanite": True}.items():
        material.set_editor_property(key, value)
    # Nanite displaces in the landscape's own space, which its actor then scales up.
    material.set_editor_property("displacement_scaling", unreal.DisplacementScaling(magnitude=lift * 100 / world.pack["landscape"]["scale"][0], center=0.5))
    g = Graph(material)
    at = g.world_position()
    normal = g.node("VertexNormalWS")
    uv = pack_uv(g, at, world)
    linear = unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR
    masks, extra = (g.node("TextureSample", {"UVs": uv}, texture=textures[k], sampler_type=linear, mip_value_mode=unreal.TextureMipValueMode.TMVM_MIP_LEVEL, const_mip_value=0) for k in ("masks", "extra"))
    weights = []
    for i in range(0, COLUMNS, 4):
        four = [g.node("LandscapeLayerSample", parameter_name=layers[k], preview_weight=1.0 if k == 0 else 0.0) if k < len(layers) else 0.0 for k in range(i, i + 4)]
        ab = g.math("AppendVector", four[0], four[1])
        weights.append(g.math("AppendVector", g.math("AppendVector", ab, four[2]), four[3]))
    color, surface, params = (g.node("TextureObjectParameter", parameter_name=n, texture=textures[k], sampler_type=s) for n, k, s in (
        ("GroundColor", "color", unreal.MaterialSamplerType.SAMPLERTYPE_COLOR), ("GroundSurface", "surface", linear), ("GroundTable", "table", linear)))
    shared = {"P": at, "N": normal, "Wa": weights[0], "Wb": weights[1], "Wc": weights[2], "Wd": weights[3], "M": g.out(masks, "RGBA"), "E": g.out(extra, "RGBA"), "ColorMap": color, "Table": params}
    pick = "FWCPick R = WCPick(Table, P, normalize(N), Wa, Wb, Wc, Wd, M, E);\n"
    body = g.custom(pick + "FWCGround G = WCGround(ColorMap, ColorMapSampler, SurfaceMap, SurfaceMapSampler, Table, P, Dx, Dy, normalize(N), R);\n"
                    "Normal = G.Normal; Rough = G.Rough; AO = G.AO; Wet = G.Wet; return G.Color;",
                    {**shared, "SurfaceMap": surface, "Dx": g.node("DDX", {"": at}), "Dy": g.node("DDY", {"": at})}, F3, {"Normal": F3, "Rough": F1, "AO": F1, "Wet": F1}, title="Ground")
    outputs = {P.MP_BASE_COLOR: body, P.MP_NORMAL: g.out(body, "Normal"), P.MP_ROUGHNESS: g.out(body, "Rough"), P.MP_AMBIENT_OCCLUSION: g.out(body, "AO"), P.MP_SPECULAR: 0.4}
    for prop, node in outputs.items():
        g.output(node, prop)
    if lift > 0:
        eye = g.math("Divide", g.node("TruncateLWC", {"": g.node("CameraPositionWS")}), 100.0)
        g.output(g.custom(pick + "return WCDisplace(ColorMap, ColorMapSampler, Table, P, normalize(N), R, distance(P, Eye));", {**shared, "Eye": eye}, F1, title="Displacement"), P.MP_DISPLACEMENT)
    height = g.node("ComponentMask", {"": g.node("TruncateLWC", {"": g.node("WorldPosition")})}, r=False, g=False, b=True, a=False)
    g.node("RuntimeVirtualTextureOutput", {"BaseColor": body, "Specular": 0.4, "Roughness": g.out(body, "Rough"), "Normal": g.out(body, "Normal"), "WorldHeight": height})
    grass_output(world, g, layers, shared, pick)
    return g.finish()


def grass_output(world, g, layers, shared, pick):
    """One landscape grass type for each entry of cover.json. The cover stage fills them with meshes."""
    entries, sources = [], []
    for name, spec in world.config("cover").get("types", {}).items():
        grass = asset(f"/Game/World/ground/LG_{name}", unreal.LandscapeGrassType, unreal.LandscapeGrassTypeFactory())
        ids = [layers.index(n) for n in spec["layers"] if n in layers]
        if not ids:
            continue
        test = " || ".join(f"R.I[K] == {i}" for i in ids)
        code = pick + f"""float D = 0; for (int K = 0; K < WC_PICK; K++) if ({test}) D += R.W[K];
D = smoothstep(.15, .55, D + (WCFbm(P.xy * .7) - .5) * .5) * step(cos({spec['slope']} * .01745329), normalize(N).z) * step(.35, P.z);
return D * smoothstep({spec['bare']} - .12, {spec['bare']} + .16, WCFbm(P.xy / {float(spec['patch'])} + {len(entries) * 13.7})) * (1 - saturate(E.b * 1.2));"""
        entries.append(struct_(unreal.GrassInput, name=name, grass_type=grass))
        sources.append((name, g.custom(code, shared, F1, title="Grass " + name)))
    if entries:
        node = g.node("LandscapeGrassOutput", grass_types=entries)
        for name, source in sources:
            g.link(source, node[0], name)


def blend_function(world, rvts):
    """MF_GroundBlend: give it a mesh's own surface and it returns one that takes on the ground near the contact line."""
    function = asset("/Game/World/ground/MF_GroundBlend", unreal.MaterialFunction, unreal.MaterialFunctionFactoryNew())
    function.set_editor_property("expose_to_library", True)
    function.set_editor_property("description", "Blends a mesh into the landscape where they meet. Normal is in world space.")
    g, kinds = Graph(function), unreal.FunctionInputType

    def given(name, kind, default, order):
        size = [default] * 4 if isinstance(default, (int, float)) else [*default, 0][:4]
        return g.node("FunctionInput", input_name=name, input_type=kind, preview_value=unreal.Vector4f(*[float(v) for v in size]), use_preview_value_as_default=True, sort_priority=order)

    base, normal, rough = given("BaseColor", kinds.FUNCTION_INPUT_VECTOR3, [0.5, 0.5, 0.5], 0), given("NormalWS", kinds.FUNCTION_INPUT_VECTOR3, [0, 0, 1], 1), given("Roughness", kinds.FUNCTION_INPUT_SCALAR, 0.8, 2)
    depth, mound, up, tint = given("BlendHeight", kinds.FUNCTION_INPUT_SCALAR, 25, 3), given("Raggedness", kinds.FUNCTION_INPUT_SCALAR, 0.8, 4), given("CoverUpward", kinds.FUNCTION_INPUT_SCALAR, 0.0, 5), given("ColorMatch", kinds.FUNCTION_INPUT_SCALAR, 0.25, 6)
    mean = given("MeanColor", kinds.FUNCTION_INPUT_VECTOR3, [0.2, 0.18, 0.15], 7)
    surface = g.node("RuntimeVirtualTextureSample", virtual_texture=rvts["surface"], material_type=unreal.RuntimeVirtualTextureMaterialType.BASE_COLOR_NORMAL_ROUGHNESS)
    # The texture is seen from above, so a steep side would stretch single texels into streaks: a coarser mip hides them.
    soft = g.node("RuntimeVirtualTextureSample", {"Mip Bias": 3.0}, virtual_texture=rvts["surface"], material_type=unreal.RuntimeVirtualTextureMaterialType.BASE_COLOR_NORMAL_ROUGHNESS, mip_value_mode=unreal.RuntimeVirtualTextureMipValueMode.RVTMVM_MIP_BIAS)
    height = g.node("RuntimeVirtualTextureSample", virtual_texture=rvts["height"], material_type=unreal.RuntimeVirtualTextureMaterialType.WORLD_HEIGHT)
    at = g.world_position()
    code = """// Above: cm over the ground, bent by noise so that the line is never level. Soil also climbs onto upward faces.
float Above = P.z * 100 - Ground; float3 Q = P * 1.0;
float Ragged = WCFbm(Q.xy * 2.1 + Q.z * 1.7) * .6 + WCFbm(Q.xy * 9.3 - Q.z * 7.1) * .4;
float Reach = max(1, Depth * (1 + (Ragged - .5) * 2.4 * Mound)); float Face = saturate(NormalIn.z);
// Soil on a steep side keeps the relief of the rock under it.
float Relief = saturate(dot(BaseIn, .333) / max(dot(Mean, .333), .02)); float3 Soil = lerp(SoftColor * (.72 + .45 * Relief), GroundColor, saturate((Face - .55) * 3));
float A = 1 - smoothstep(Reach * .25, Reach, Above - Face * Reach * .35);
float Cover = saturate((Face - .72) * 5) * Up * smoothstep(.38, .6, Ragged) * (1 - smoothstep(Depth * 3, Depth * 14, Above));
A = max(A, Cover); Alpha = A;
// A pull towards the ground around it, in hue and brightness, seats the whole mesh in its place. MeanColor is the mesh's own average.
float3 Own = lerp(BaseIn, BaseIn / max(Mean, .02) * SoftColor, saturate(Match) * (1 - .5 * smoothstep(Depth * 3, Depth * 20, Above)));
NormalOut = normalize(lerp(NormalIn, GroundNormal, A * .85)); RoughOut = lerp(RoughIn, GroundRough, A);
// Dirt and shade gather in the crease.
Occlusion = lerp(1, .62, (1 - smoothstep(0, Depth * .8, abs(Above - Reach * .3))) * (1 - Face * .7));
return lerp(Own, Soil, A);"""
    result = g.custom(code, {"P": at, "BaseIn": base, "NormalIn": normal, "RoughIn": rough, "Depth": depth, "Mound": mound, "Up": up, "Match": tint, "Ground": g.out(height, "WorldHeight"),
                             "GroundColor": g.out(surface, "BaseColor"), "GroundNormal": g.out(surface, "Normal"), "GroundRough": g.out(surface, "Roughness"), "SoftColor": g.out(soft, "BaseColor"), "Mean": mean},
                      F3, {"NormalOut": F3, "RoughOut": F1, "Occlusion": F1, "Alpha": F1}, title="Ground blend")
    for i, (name, source) in enumerate({"BaseColor": result, "NormalWS": g.out(result, "NormalOut"), "Roughness": g.out(result, "RoughOut"), "AmbientOcclusion": g.out(result, "Occlusion"), "GroundAlpha": g.out(result, "Alpha")}.items()):
        g.node("FunctionOutput", {"": source}, output_name=name, sort_priority=i)
    return g.finish()


def virtual_textures(world, config):
    out, spec, kinds = {}, config["rvt"], unreal.RuntimeVirtualTextureMaterialType
    for key, name, kind in (("surface", "RVT_GroundSurface", kinds.BASE_COLOR_NORMAL_ROUGHNESS), ("height", "RVT_GroundHeight", kinds.WORLD_HEIGHT)):
        rvt = asset(f"/Game/World/ground/{name}", unreal.RuntimeVirtualTexture, unreal.RuntimeVirtualTextureFactory())
        for prop, value in {"tile_count": spec["tileCount"] - (2 if key == "height" else 0), "tile_size": spec["tileSize"], "tile_border_size": spec["tileBorder"], "material_type": kind}.items():
            rvt.set_editor_property(prop, value)
        ASSETS.save_loaded_asset(rvt, False)
        out[key] = rvt
    return out


def run(world):
    config, layers = world.config("ground"), world.pack["layers"]
    if len(layers) > COLUMNS:
        world.fail(f"{len(layers)} ground layers, but the shader holds {COLUMNS}")
    unknown = [n for n in layers if n not in config["layers"]]
    if unknown:
        world.log(f"layers without a setting use the default: {unknown}")
    specs = [config["layers"].get(n, config["layers"]["default"]) for n in layers]
    files = [surface_files(world, s) for s in specs]
    size, flip = config["textureSize"], [i for i, f in enumerate(files) if f[4]]
    masks = ["wetness", "flow", "cavity", "riverbank"], ["rock", "talus", "wear", "deposit"]
    textures = {
        "color": surface_array("/Game/World/ground/T_GroundColor", "color", size, [f[0] for f in files], [f[1] for f in files]),
        "surface": surface_array("/Game/World/ground/T_GroundSurface", "surface", size, [f[2] for f in files], [f[3] for f in files], flip=flip),
        "masks": LIB.build_mask_texture("/Game/World/ground/T_Masks", world.pack["samples"], [world.grid(n) for n in masks[0]]),
        "extra": LIB.build_mask_texture("/Game/World/ground/T_MasksExtra", world.pack["samples"], [world.grid(n) for n in masks[1]]),
        "table": table(world, config, layers, specs),
    }
    if not all(textures.values()):
        world.fail(f"textures failed: {[k for k, v in textures.items() if not v]}")
    LIB.finish_compiling()
    for texture in textures.values():
        ASSETS.save_loaded_asset(texture, False)
    rvts = virtual_textures(world, config)
    ground_material(world, config, layers, textures, rvts)
    blend_function(world, rvts)
    return {"layers": len(layers), "from_kit": sum(1 for f in files if f[0].startswith("/Game")), "masks": [n for n in sum(masks, []) if world.grid(n)]}
