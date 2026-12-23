"""Sun, sky, clouds, fog and exposure."""
import unreal

from world.graph import EDIT, asset
from world.stage import ASSETS

LIMIT = 60  # seconds, on a busy machine


def setup(target, **props):
    for key, value in props.items():
        target.set_editor_property(key, value)


def rgb(values):
    """By name: the plain order of unreal.Color is blue, green, red."""
    red, green, blue = values
    return unreal.Color(r=red, g=green, b=blue, a=255)


def run(world):
    c = world.config("sky"); sun, sky, clouds, fog, ev, look, lumen = (c[k] for k in ("sun", "sky", "clouds", "fog", "exposure", "look", "lumen"))
    found = world.pack.get("sun") or {"pitch": -35, "yaw": 150}
    for key in ("pitch", "yaw"):
        if sun[key] == "auto":
            sun[key] = found[key]
    if isinstance(sun["yaw"], str):
        sun["yaw"] = (world.pack.get("focus") or {}).get("heading", 0) + float(sun["yaw"].replace("focus", "") or 0)
    light = world.spawn(unreal.DirectionalLight, rot=(0, sun["pitch"], sun["yaw"]), label="Sun", spatial=False).light_component
    light.set_mobility(unreal.ComponentMobility.MOVABLE)
    setup(light, intensity=sun["lux"], use_temperature=True, temperature=sun["kelvin"], light_source_angle=sun["angle"], atmosphere_sun_light=True, cast_cloud_shadows=True, cloud_shadow_strength=sun["cloudShadow"],
          cloud_shadow_extent=6.0, dynamic_shadow_distance_movable_light=60000, cast_volumetric_shadow=True)
    air = world.spawn(unreal.SkyAtmosphere, label="Atmosphere", spatial=False).get_component_by_class(unreal.SkyAtmosphereComponent)
    setup(air, mie_scattering_scale=sky["mie"], rayleigh_scattering_scale=0.0331 * sky["rayleigh"], ground_albedo=rgb(int(255 * v ** (1 / 2.2)) for v in sky["groundAlbedo"]), aerial_pespective_view_distance_scale=sky["haze"])
    dome = world.spawn(unreal.SkyLight, label="SkyLight", spatial=False).light_component
    dome.set_mobility(unreal.ComponentMobility.MOVABLE)
    setup(dome, real_time_capture=True, intensity=sky["intensity"], cloud_ambient_occlusion=True, lower_hemisphere_is_black=False)
    sheet = asset("/Game/World/sky/MI_Clouds", unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
    EDIT.set_material_instance_parent(sheet, ASSETS.load_asset(clouds["material"]))
    for name, value in {"Cloud_GlobalCoverage": clouds["coverage"], "Cloud_GlobalDensity": clouds["density"], "Layout_CloudGlobalScale": clouds["scale"]}.items():
        EDIT.set_material_instance_scalar_parameter_value(sheet, name, value)
    EDIT.update_material_instance(sheet)
    ASSETS.save_loaded_asset(sheet, False)
    cloud = world.spawn(unreal.VolumetricCloud, label="Clouds", spatial=False).get_component_by_class(unreal.VolumetricCloudComponent)
    setup(cloud, layer_bottom_altitude=clouds["bottomKm"], layer_height=clouds["heightKm"], material=sheet)
    mist = world.spawn(unreal.ExponentialHeightFog, label="Fog", spatial=False).component
    setup(mist, fog_density=fog["density"], fog_height_falloff=fog["falloff"], second_fog_data=unreal.ExponentialHeightFogData(fog_density=fog["secondDensity"], fog_height_falloff=fog["secondFalloff"], fog_height_offset=0),
          start_distance=fog["startM"] * 100, fog_cutoff_distance=fog["cutoffM"] * 100, enable_volumetric_fog=fog["volumetric"], volumetric_fog_scattering_distribution=fog["scattering"], volumetric_fog_distance=fog["distanceM"] * 100,
          volumetric_fog_albedo=rgb(int(255 * v) for v in fog["albedo"]), fog_inscattering_luminance=unreal.LinearColor(0, 0, 0, 1), directional_inscattering_luminance=unreal.LinearColor(0, 0, 0, 1))
    volume = world.spawn(unreal.PostProcessVolume, label="Look", spatial=False)
    volume.set_editor_property("unbound", True)
    s = volume.get_editor_property("settings")

    def grade(**props):
        for key, value in props.items():
            s.set_editor_property("override_" + key, True)
            s.set_editor_property(key, value)

    grade(auto_exposure_method=unreal.AutoExposureMethod.AEM_HISTOGRAM, auto_exposure_min_brightness=ev["min"], auto_exposure_max_brightness=ev["max"], auto_exposure_bias=ev["bias"], auto_exposure_speed_up=20, auto_exposure_speed_down=20,
          color_contrast=unreal.Vector4(1, 1, 1, look["contrast"]), color_saturation=unreal.Vector4(1, 1, 1, look["saturation"]), bloom_intensity=look["bloom"], vignette_intensity=look["vignette"], sharpen=look["sharpen"],
          local_exposure_highlight_contrast_scale=look["localHighlights"], local_exposure_shadow_contrast_scale=look["localShadows"], motion_blur_amount=0,
          lumen_scene_lighting_quality=lumen["scene"], lumen_final_gather_quality=lumen["gather"], lumen_reflection_quality=lumen["reflections"], lumen_scene_view_distance=lumen["viewDistanceM"] * 100, lumen_max_trace_distance=lumen["viewDistanceM"] * 100,
          lumen_skylight_leaking=lumen["leak"], lumen_full_skylight_leaking_distance=lumen["leakM"] * 100)
    volume.set_editor_property("settings", s)
    return {"sun": sun}
