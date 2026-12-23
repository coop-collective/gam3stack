"""Sea and rivers: single layer water on meshes that prepare cut to the pack's rivers and coast."""
import os

import unreal

from world.graph import EDIT, F1, F2, F3, Graph, P, asset
from world.stage import ASSETS, LIB

NORMAL = "/Water/Textures/Normals/T_Water_TilingNormal_Waves_02"

LIMIT = 240  # seconds, on a busy machine


def water_material(world, name, config, river):
    material = asset(f"/Game/World/water/{name}", unreal.Material, unreal.MaterialFactoryNew())
    for key, value in {"shading_model": unreal.MaterialShadingModel.MSM_SINGLE_LAYER_WATER, "tangent_space_normal": False, "two_sided": False}.items():
        material.set_editor_property(key, value)
    g = Graph(material)
    at, time = g.world_position(), g.node("Time")
    n, size = world.pack["samples"], world.pack["size"] / 100
    uv = g.custom("return ((P.xy / Size + .5) * (N - 1) + .5) / N;", {"P": at, "Size": size, "N": n}, F2, title="Pack UV")
    bed = g.node("TextureSample", {"UVs": uv}, texture=ASSETS.load_asset("/Game/World/water/T_Height"), sampler_type=unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR, mip_value_mode=unreal.TextureMipValueMode.TMVM_MIP_LEVEL, const_mip_value=0)
    # Outside the pack the sea bed is at its edge depth, which the clamped texture already gives.
    depth = g.custom("return P.z - Bed;", {"P": at, "Bed": g.out(bed, "R")}, F1, title="Depth")
    ripples = g.node("TextureObject", texture=ASSETS.load_asset(NORMAL), sampler_type=unreal.MaterialSamplerType.SAMPLERTYPE_NORMAL)
    eye = g.math("Divide", g.node("TruncateLWC", {"": g.node("CameraPositionWS")}), 100.0)
    include = "/WorldCompiler/Water.ush"
    if river:
        flow, steep = g.node("TextureCoordinate", coordinate_index=1), g.node("VertexColor")
        run = g.node("TextureCoordinate", coordinate_index=0)
        code = """float Fast = Steep.r; float Rate = Speed * (.6 + Fast * 2.2); float2 N = 0; float Lace = 0;
// Two phases of the same ripples carried downstream, crossfaded so that neither is seen to restart.
for (int K = 0; K < 2; K++) { float Ph = frac(Time * .35 + K * .5 + WCNoise(P.xy * .15) * .6), W = 1 - abs(Ph * 2 - 1); float2 Shift = Flow * Rate * (Ph - .5) * 2.8;
  float2 A = (P.xy - Shift) * .42 + K * .37, B = (P.xy - Shift * 1.3) * 1.35 + K * .61; N += (WCRipple(Tex, TexSampler, A) + WCRipple(Tex, TexSampler, B) * .7) * W;
  Lace += WCFbm((P.xy - Shift) * float2(3.1, 3.1) + K * 5) * W; }
float Bump = lerp(.22, .85, saturate(Fast * 1.4)); float Far = saturate(distance(P, Eye) / 220);
float Edge = smoothstep(.3, .02, Depth); Foam = saturate(smoothstep(.66 - Fast * .2, .9 - Fast * .2, Lace) * saturate((Fast - .22) * 1.5 + Edge * .45)) * Amount;
Rough = lerp(Base, .22, Far) + Foam * .5; return normalize(float3(N * Bump * (1 - Far * .7), 1));"""
        surface = g.custom(code, {"P": at, "Eye": eye, "Time": time, "Flow": flow, "Run": run, "Steep": g.out(steep, "RGB"), "Depth": depth, "Tex": ripples, "Speed": config["speed"], "Base": config["roughness"], "Amount": config["foam"]}, F3, {"Foam": F1, "Rough": F1}, include, "River surface")
    else:
        wave = {"P": at, "Time": time, "Depth": depth, "H": config["waveHeight"], "L": config["waveLength"], "Wind": config["wind"]}
        move = g.custom("float2 S; return WCSwell(P.xy, Time, Depth, H, L, Wind, S) * 100;", wave, F3, include=include, title="Swell")
        g.output(move, P.MP_WORLD_POSITION_OFFSET)
        code = """float2 S; WCSwell(P.xy, Time, Depth, H, L, Wind, S); float D = distance(P, Eye), Far = saturate(D / 2600); float2 W = normalize(Wind), N = 0;
float Gust = WCFbm(P.xy / 160 + Time * .01);
N += WCRipple(Tex, TexSampler, P.xy * .021 + W * Time * .012) * .8; N += WCRipple(Tex, TexSampler, float2(P.y, -P.x) * .067 - W.yx * Time * .021) * .7;
N += WCRipple(Tex, TexSampler, P.xy * .23 + W * Time * .06) * .55 * saturate(1 - D / 400); N += WCRipple(Tex, TexSampler, P.yx * .71 - W * Time * .09) * .4 * saturate(1 - D / 90);
N *= (.55 + Gust * .8) * lerp(.24, .05, Far) * saturate(.35 + Depth * .2); Foam = WCShoreFoam(P.xy, Time, Depth) * Amount;
Rough = Base + lerp(0, .16, sqrt(Far)) + Foam * .5; return normalize(float3(-S * (1 - Far) + N, 1));"""
        surface = g.custom(code, {**wave, "Eye": eye, "Tex": ripples, "Base": config["roughness"], "Amount": config["foam"]}, F3, {"Foam": F1, "Rough": F1}, include, "Sea surface")
    foam = g.out(surface, "Foam")
    for prop, node in {P.MP_BASE_COLOR: [0.78, 0.82, 0.84], P.MP_NORMAL: surface, P.MP_ROUGHNESS: g.out(surface, "Rough"), P.MP_OPACITY: foam, P.MP_SPECULAR: 0.25, P.MP_REFRACTION: 1.33}.items():
        try:
            g.output(node, prop)
        except RuntimeError as error:
            world.log(f"{name}: {error}")
    per_cm = lambda v: [c / 100 for c in v]
    g.node("SingleLayerWaterMaterialOutput", {"ScatteringCoefficients": per_cm(config["scattering"]), "AbsorptionCoefficients": per_cm(config["absorption"]), "PhaseG": 0.3, "ColorScaleBehindWater": 1.0})
    return g.finish()


def run(world):
    config, n = world.config("water"), world.pack["samples"]
    height = LIB.build_float_texture("/Game/World/water/T_Height", n, n, 1, os.path.join(world.dir, "height.f32"), False)
    ASSETS.save_loaded_asset(height, False)
    materials = {"sea": water_material(world, "M_Sea", config["sea"], False), "river": water_material(world, "M_River", config["river"], True)}
    for name in world.pack["meshes"]:
        mesh = LIB.build_mesh(f"/Game/World/water/SM_{name}", os.path.join(world.dir, "meshes", name + ".mesh"), materials[name.split("_")[0]])
        if not mesh:
            world.fail(f"mesh {name} was not built")
        ASSETS.save_loaded_asset(mesh, False)
        actor = world.spawn(unreal.StaticMeshActor, label=f"Water_{name}", spatial=name != "sea")
        part = actor.static_mesh_component
        part.set_static_mesh(mesh)
        for key, value in {"cast_shadow": False, "affect_distance_field_lighting": False, "bounds_scale": 1.05}.items():
            part.set_editor_property(key, value)
        part.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
    return {"meshes": world.pack["meshes"]}
