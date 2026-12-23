"""The kit's own settings for a mesh, shared by the CC0 importer and the Fab setup script.

kind: solid   rock, wall, prop you walk on or into. Nanite, collision follows the real shape.
      tree    Nanite that keeps leaf area at a distance, collision is one upright capsule for the trunk.
      plant   the same without collision, so grass and ferns never block a character.
"""
import unreal

meshes = unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem)


def nanite(mesh, foliage):
    want = unreal.NaniteShapePreservation.PRESERVE_AREA if foliage else unreal.NaniteShapePreservation.NONE
    s = meshes.get_nanite_settings(mesh)
    if s.get_editor_property("enabled") and (not foliage or s.get_editor_property("shape_preservation") != unreal.NaniteShapePreservation.NONE): return False
    s.set_editor_property("enabled", True); s.set_editor_property("shape_preservation", want)
    meshes.set_nanite_settings(mesh, s, True); return True


def collision(mesh, kind, trunk_cm=None):
    b = mesh.get_editor_property("body_setup"); F = unreal.CollisionTraceFlag
    if not b: return False
    flag, geom = b.get_editor_property("collision_trace_flag"), b.get_editor_property("agg_geom")
    n = sum(len(geom.get_editor_property(k)) for k in ("box_elems", "convex_elems", "sphere_elems", "sphyl_elems"))
    if kind == "solid":
        if n or flag == F.CTF_USE_COMPLEX_AS_SIMPLE: return False
        b.set_editor_property("collision_trace_flag", F.CTF_USE_COMPLEX_AS_SIMPLE); return True
    if kind == "tree" and n: return False
    if kind == "plant" and not n and flag == F.CTF_USE_SIMPLE_AS_COMPLEX: return False
    if n: meshes.remove_collisions(mesh); geom = unreal.KAggregateGeom()
    if kind == "tree":
        box = mesh.get_bounding_box(); h = min(box.max.z, 600); r = trunk_cm or max(8, min(45, box.max.z * 0.014))
        e = unreal.KSphylElem(); e.set_editor_property("center", unreal.Vector(0, 0, h / 2))
        e.set_editor_property("radius", r); e.set_editor_property("length", max(1, h - 2 * r)); geom.set_editor_property("sphyl_elems", [e])
    b.set_editor_property("agg_geom", geom); b.set_editor_property("collision_trace_flag", F.CTF_USE_SIMPLE_AS_COMPLEX)
    return True


def tune(mesh, kind, trunk_cm=None):
    """Returns what was changed; an asset that is already right is left alone, so the script can run again."""
    done = []
    mesh.modify()
    if nanite(mesh, kind != "solid"): done.append("nanite")
    if collision(mesh, kind, trunk_cm): done.append("collision")
    if done: unreal.EditorAssetLibrary.save_loaded_asset(mesh, False)
    return done
