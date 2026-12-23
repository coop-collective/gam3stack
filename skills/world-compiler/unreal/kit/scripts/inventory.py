"""List every static mesh, skeletal mesh and material instance in the kit project as JSON. Args: out.json [prefix ...]"""
import json, sys, unreal
out, roots = sys.argv[1], sys.argv[2:] or ["/Game"]
ar = unreal.AssetRegistryHelpers.get_asset_registry()
ar.search_all_assets(True)
sms = unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem)
rows = []
for r in roots:
    for ad in ar.get_assets_by_path(r, recursive=True):
        cls = str(ad.asset_class_path.asset_name)
        row = {"path": str(ad.package_name), "class": cls}
        if cls == "StaticMesh":
            try:
                m = ad.get_asset()
                b = m.get_bounding_box()
                row["min"] = [round(v, 1) for v in (b.min.x, b.min.y, b.min.z)]
                row["max"] = [round(v, 1) for v in (b.max.x, b.max.y, b.max.z)]
                n = m.get_editor_property("nanite_settings")
                row["nanite"] = n.enabled
                row["preserve_area"] = str(n.get_editor_property("shape_preservation")) if hasattr(n, "shape_preservation") else None
                row["tris"] = m.get_num_triangles(0)
                row["nanite_tris"] = m.get_num_nanite_triangles() if hasattr(m, "get_num_nanite_triangles") else None
                row["lods"] = m.get_num_lods()
                row["materials"] = [s.material_interface.get_path_name().split(".")[0] if s.material_interface else None for s in m.static_materials]
                row["collision"] = sms.get_simple_collision_count(m) + sms.get_convex_collision_count(m)
                bs = m.get_editor_property("body_setup")
                row["trace"] = str(bs.get_editor_property("collision_trace_flag")) if bs else None
            except Exception as e:
                row["error"] = str(e)
        rows.append(row)
json.dump(rows, open(out, "w"), indent=0)
unreal.log(f"inventory {len(rows)} -> {out}")
