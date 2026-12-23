"""Grow trees with Unreal's Procedural Vegetation Editor (experimental, ships with 5.9) and save them as static meshes in /Game/Kit/PVE.

Each tree is a copy of one of Epic's sample graphs with another growth preset, seed and size. Needs an editor with a renderer.
"""
import unreal
R = "/ProceduralVegetationEditor/SampleAssets/StarterContent/"; OUT = "/Game/Kit/PVE"
CONIFER, LEAFY = R + "ConiferTree_01/PVE_Sample_Conifer_Tree_01", R + "DeciduousTree_01/PVE_Sample_Deciduous_Tree_01"
TREES = {  # name: (sample graph, preset for the trunk grower or None, seed)
    "SM_PVE_Conifer_A": (CONIFER, None, None), "SM_PVE_Conifer_B": (CONIFER, None, 4711), "SM_PVE_Conifer_C": (CONIFER, None, 90210),
    "SM_PVE_Broadleaf_A": (LEAFY, None, None), "SM_PVE_Broadleaf_B": (LEAFY, None, 4711), "SM_PVE_Broadleaf_C": (LEAFY, None, 90210)}
EAL = unreal.EditorAssetLibrary


def grow(name, sample, preset, seed):
    sub = unreal.get_editor_subsystem(unreal.ProceduralVegetationEditorSubsystem); path = f"{OUT}/{name}"
    if EAL.does_asset_exist(path): return
    graph = sub.create_graph("PVE_" + name[3:], OUT + "/Graphs", unreal.load_asset(sample)); growers = 0
    for n in graph.get_editor_property("nodes"):
        s = n.get_settings()
        if s.get_class().get_name() != "PVGrowerSettings": continue
        if preset and not growers: s.set_editor_property("preset", unreal.load_asset(R + "Presets/" + preset))
        if seed: s.set_editor_property("seed", seed + growers)
        growers += 1
    node = sub.get_export_settings(graph)[0]; p = node.settings.copy()
    for k, v in (("content_browser_folder", unreal.DirectoryPath(path=OUT)), ("mesh_name", name), ("export_mesh_type", unreal.PVExportMeshType.STATIC_MESH),
                 ("create_nanite_foliage", False), ("nanite_shape_preservation", unreal.NaniteShapePreservation.PRESERVE_AREA), ("replace_policy", unreal.PVAssetReplacePolicy.REPLACE)):
        p.set_editor_property(k, v)
    sub.execute_graph(graph); job = sub.export_with_settings(graph, node.node_name, p, True, True); wait = 0
    while not job.is_complete and wait < 60000: wait += 1; yield
    ok = job.is_complete and not job.error
    (unreal.log if ok else unreal.log_error)(f"kit tree {name}: {'saved' if ok else job.error or 'timed out'} {list(job.value.nodes[0].created_assets) if ok else ''}")


def run(only=()):
    for name, t in TREES.items():
        if not only or name in only: yield from grow(name, *t)


if __name__ == "__main__":
    gen = run()
    def tick(dt):
        try: next(gen)
        except StopIteration: unreal.unregister_slate_post_tick_callback(handle); unreal.SystemLibrary.quit_editor()
    handle = unreal.register_slate_post_tick_callback(tick)
