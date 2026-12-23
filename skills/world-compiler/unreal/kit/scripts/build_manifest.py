"""Measure every asset picked in curate.json and write manifest.json. Runs in the kit project. Args: [curate.json manifest.json]

curate.json holds the judgement (role, biomes, grade, exposed face). fab_listings.json holds where each asset comes from.
Everything else (size, pivot, triangles, Nanite, collision) is read from the asset, so the manifest cannot drift from it.
"""
import datetime, json, math, os, re, sys, unreal
KIT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
EAL = unreal.EditorAssetLibrary; meshes = unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem)


def source(path, fab):
    """The listing an asset came from: by the Megascans ID in its path, else by the pack's folder."""
    for key, rec in fab["ids"].items():
        if re.search(rf"(?<![A-Za-z0-9]){re.escape(key)}(?![A-Za-z0-9])", path): return key, rec
    for prefix, rec in fab["packs"].items():
        if path.startswith(prefix): return prefix, rec
    return None, None


def facing(mesh):
    """Scanned cliffs are open at the back, so the area-weighted normals add up to the side that was scanned."""
    d = unreal.DynamicMesh(); lod = unreal.GeometryScriptMeshReadLOD(); lod.set_editor_property("lod_type", unreal.GeometryScriptLODType.RENDER_DATA)
    unreal.GeometryScript_AssetUtils.copy_mesh_from_static_mesh(mesh, d, unreal.GeometryScriptCopyMeshFromAssetOptions(), lod)
    Q = unreal.GeometryScript_MeshQueries; pts = unreal.GeometryScript_List.convert_vector_list_to_array(Q.get_all_vertex_positions(d, False)[1] if isinstance(Q.get_all_vertex_positions(d, False), tuple) else Q.get_all_vertex_positions(d, False))
    tri = Q.get_all_triangle_indices(d, False); tri = next(t for t in tri if isinstance(t, unreal.GeometryScriptTriangleList)) if isinstance(tri, tuple) else tri
    tri = unreal.GeometryScript_List.convert_triangle_list_to_array(tri); P = [(p.x, p.y, p.z) for p in pts]; x = y = total = 0.0
    for t in tri[::max(1, len(tri) // 60000)]:
        a, b, c = P[t.x], P[t.y], P[t.z]; u = [b[i] - a[i] for i in range(3)]; v = [c[i] - a[i] for i in range(3)]
        nx, ny, nz = u[2] * v[1] - u[1] * v[2], u[0] * v[2] - u[2] * v[0], u[1] * v[0] - u[0] * v[1]
        x += nx; y += ny; total += math.sqrt(nx * nx + ny * ny + nz * nz)
    strength = math.hypot(x, y) / total if total else 0
    if strength < 0.12: return {"axis": None, "why": "closed or low shape, all sides can be seen"}
    yaw = math.degrees(math.atan2(y, x)); axis = ("+X", "+Y", "-X", "-Y")[round(yaw / 90) % 4]
    return {"axis": axis, "yaw_deg": round(yaw, 1), "strength": round(strength, 2)}


def measure(path):
    o = unreal.load_asset(path); assert o, "cannot load " + path
    if isinstance(o, unreal.StaticMesh):
        b = o.get_bounding_box(); lo, hi = b.min, b.max; s = o.get_editor_property("body_setup"); g = s.get_editor_property("agg_geom") if s else None
        simple = sum(len(g.get_editor_property(k)) for k in ("box_elems", "convex_elems", "sphere_elems", "sphyl_elems")) if g else 0
        complex_ = s and s.get_editor_property("collision_trace_flag") == unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE
        d = meshes.get_nanite_settings(o)
        more = {"nanite": d.get_editor_property("enabled"), "collision": "mesh" if complex_ else "simple" if simple else "none"}
        if d.get_editor_property("enabled"): more["triangles"] = nanite_tris(o)
        else: more["triangles"] = o.get_num_triangles(0)
    elif isinstance(o, unreal.SkeletalMesh):
        b = o.get_bounds(); lo, hi = b.origin - b.box_extent, b.origin + b.box_extent; more = {"type": "skeletal", "triangles": None}
    else:
        ac = unreal.get_editor_subsystem(unreal.EditorActorSubsystem); a = ac.spawn_actor_from_object(o, unreal.Vector(0, 0, 0)); c, e = a.get_actor_bounds(False)
        lo, hi = c - e, c + e; parts = [x.static_mesh for x in a.get_components_by_class(unreal.StaticMeshComponent) if x.static_mesh]
        more = {"type": "blueprint", "parts": len(parts), "triangles": sum(p.get_num_triangles(0) for p in parts)}; ac.destroy_actor(a)
    m = lambda v: round(v / 100, 3); size = [m(hi.x - lo.x), m(hi.y - lo.y), m(hi.z - lo.z)]
    f = [(-l / (h - l)) if h - l > 0.01 else 0.5 for l, h in ((lo.x, hi.x), (lo.y, hi.y), (lo.z, hi.z))]
    z = "at the base" if -0.03 < f[2] < 0.06 else "at the middle height" if 0.4 < f[2] < 0.6 else f"{abs(m(lo.z))} m {'above' if lo.z < 0 else 'below'} the lowest point"
    xy = "centred" if all(0.35 < v < 0.65 for v in f[:2]) else f"off centre (min corner {m(lo.x)}, {m(lo.y)} m)"
    return {"size_m": size, "min_m": [m(lo.x), m(lo.y), m(lo.z)], "pivot": f"{z}, {xy}", **more}


def nanite_tris(o):
    return o.get_num_nanite_triangles() if hasattr(o, "get_num_nanite_triangles") else o.get_num_triangles(0)


def entry(role, pick, fab, defaults):
    e = dict(defaults); e.update(pick); path = e.get("asset") or e["textures"]["color"]; bad = e.pop("listing", None)
    out = {"asset": path} if "asset" in e else {}
    if "textures" in e:
        for t in e["textures"].values(): assert EAL.does_asset_exist(t), "missing " + t
        if "asset" in e: assert EAL.does_asset_exist(path), "missing " + path
    else:
        out.update(measure(path))
        if role.startswith("cliff"): out["exposed_face"] = facing(unreal.load_asset(path))
    out.update({k: v for k, v in e.items() if k not in out})
    key, rec = source(path, fab)
    if path.startswith("/Game/Kit/CC0/"):
        i = path.split("/")[4 if "/Surfaces/" not in path else 5]; out["source"] = {"site": "Poly Haven", "url": "https://polyhaven.com/a/" + i, "price": "free, no account", "noai": "no", "noai_checked": "2026-12-22", "noai_note": "CC0; the site has no such flag"}; out["licence"] = "cc0"
    elif path.startswith("/Game/Kit/PVE/"): out["source"] = {"site": "grown by scripts/grow_trees.py", "uses": "sample leaves and bark from Epic's Procedural Vegetation Editor plugin"}; out["licence"] = "epic-engine-content"
    elif rec: out["source"] = {"site": "Fab", "id": key, **{k: v for k, v in rec.items() if k != "licence"}, "path": path}; out["licence"] = rec["licence"]
    else: out["source"] = {"site": "unknown", "noai": "not confirmed"}; out["licence"] = "unconfirmed"
    assert out["source"].get("noai") != "yes", f"{path} is flagged NoAI on Fab and must stay out"
    return out


def main(curate, dest):
    pick, fab = json.load(open(curate)), json.load(open(os.path.join(KIT, "fab_listings.json"))); roles, wrong = {}, []
    for role, r in pick["roles"].items():
        roles[role] = []
        for p in r["assets"]:
            p = {"asset": p} if isinstance(p, str) else p
            try: roles[role].append(entry(role, p, fab, {k: v for k, v in r.items() if k != "assets"}))
            except Exception as x: wrong.append(f"{role}: {x}")
    out = {"about": pick["about"], "written": datetime.date.today().isoformat(), "engine": "5.9", "units": "metres; triangles are Nanite source triangles where Nanite is on",
           "project": ".gam3/unreal-kit/WorldKit.uproject", "grades": pick["grades"], "rock_sets": pick.get("rock_sets", {}), "roles": roles, "to_claim": pick.get("to_claim", {})}
    json.dump(out, open(dest, "w"), indent=1); print("wrote", dest, {k: len(v) for k, v in roles.items()})
    for w in wrong: print("LEFT OUT", w)


if __name__ == "__main__": main(*(sys.argv[1:3] if len(sys.argv) > 2 else (os.path.join(KIT, "curate.json"), os.path.join(KIT, "manifest.json"))))
