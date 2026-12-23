"""The landscape itself, its virtual texture volumes, and a check of its heights against the pack."""
import os

import unreal

from world.stage import ASSETS, LIB

LIMIT = 900  # seconds, on a busy machine


def run(world):
    spec, layers = world.pack["landscape"], world.pack["layers"]
    folder, material = os.path.join(world.dir, "landscape"), ASSETS.load_asset("/Game/World/ground/M_Ground")
    landscape = LIB.create_landscape(unreal.Vector(*spec["location"]), unreal.Vector(*spec["scale"]), spec["components"], spec["sections"], spec["quads"], spec["gridSize"], material,
                                     os.path.join(folder, "height.r16"), layers, [os.path.join(folder, n + ".r8") for n in layers], "/Game/World/landscape")
    if not landscape:
        world.fail("the landscape was not created; the log says why")
    world.own(landscape, "Landscape")
    rvts = [ASSETS.load_asset(f"/Game/World/ground/{n}") for n in ("RVT_GroundSurface", "RVT_GroundHeight")]
    landscape.set_editor_property("runtime_virtual_textures", rvts)
    landscape.set_editor_property("cast_shadow", True)
    pieces = [a for a in unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_all_level_actors() if isinstance(a, unreal.LandscapeStreamingProxy)]
    for piece in pieces:
        world.own(piece)
        piece.set_editor_property("runtime_virtual_textures", rvts)
    low, high = world.pack["heightMin"] - 500, world.pack["heightMax"] + 500
    side = (spec["side"] - 1) * spec["scale"][0]
    for rvt in rvts:
        volume = world.spawn(unreal.RuntimeVirtualTextureVolume, (spec["location"][0], spec["location"][1], low), label=rvt.get_name() + "_Volume", spatial=False)
        volume.set_actor_scale3d(unreal.Vector(side, side, high - low))
        volume.get_editor_property("virtual_texture_component").set_editor_property("virtual_texture", rvt)
    LIB.build_landscape_nanite()
    LIB.set_streaming_range(world.config("world")["streaming"]["rangeM"])
    return {"proxies": len(pieces), "check": check(world)}


def check(world):
    """Heights at every named place, road point and river mouth, against the pack. Orientation errors cannot pass this."""
    import array
    n, size, data = world.pack["samples"], world.pack["size"], array.array("f")
    with open(os.path.join(world.dir, "height.f32"), "rb") as f:
        data.frombytes(f.read())

    def packed(x, y):
        u, v = (x / size + 0.5) * (n - 1), (y / size + 0.5) * (n - 1)
        i, j = min(n - 2, int(u)), min(n - 2, int(v)); a, b = u - i, v - j; k = j * n + i
        return 100 * ((data[k] * (1 - a) + data[k + 1] * a) * (1 - b) + (data[k + n] * (1 - a) + data[k + n + 1] * a) * b)

    # On a pack sample both must agree to the height step. Between samples the landscape is smoother than the pack.
    half, step = size / 2, size / (n - 1)
    snap = lambda v: round((v + half) / step) * step - half
    named = {p["id"]: p["at"] for p in world.pack["places"]}
    for line in world.lines("river"):
        named[line["name"] + "_source"], named[line["name"] + "_mouth"] = line["points"][0], line["points"][-1]
    worst, rows, mirrored = 0.0, {}, 0.0
    for name, at in named.items():
        x, y = snap(at[0]), snap(at[1]); got, want = world.height(x, y), packed(x, y)
        rows[name] = {"x_m": x / 100, "y_m": y / 100, "landscape_m": round(got / 100, 3), "pack_m": round(want / 100, 3)}
        worst, mirrored = max(worst, abs(got - want)), max(mirrored, abs(packed(x, y) - packed(y, x)))
    points = [p for line in world.lines("road", "river", "street") for p in line["points"][::5]]
    spread = max(abs(world.height(snap(p[0]), snap(p[1])) - packed(snap(p[0]), snap(p[1]))) for p in points)
    if max(worst, spread) > 2:
        world.fail(f"landscape is off by {worst:.1f} cm at places and {spread:.1f} cm along lines: {rows}")
    return {"places": rows, "worst_cm": round(worst, 3), "line_points": len(points), "worst_on_lines_cm": round(spread, 3), "if_axes_were_swapped_cm": round(mirrored, 1)}
