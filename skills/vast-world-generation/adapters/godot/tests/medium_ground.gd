extends SceneTree

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	const extension := "res://addons/gam3_ravine/gam3_ravine.gdextension"
	if not GDExtensionManager.is_extension_loaded(extension):
		if GDExtensionManager.load_extension(extension) != GDExtensionManager.LOAD_STATUS_OK:
			_fail("Could not load the ravine extension")
			return
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or not DirAccess.dir_exists_absolute(args[0]):
		_fail("Pass a private fixture directory after --")
		return
	var directory := args[0]
	if not _write_mesh(directory.path_join("ground.glb"), .4) or not _write_mesh(directory.path_join("clump.glb"), 4):
		_fail("Could not write the two ground cover fixture meshes")
		return
	var heights := PackedByteArray()
	heights.resize(65 * 65 * 2)
	FileAccess.open(directory.path_join("tile.u16"), FileAccess.WRITE).store_buffer(heights)
	var placements := FileAccess.open(directory.path_join("grass.bin"), FileAccess.WRITE)
	for value in [64.0, 0.0, 64.0, 0.0, 1.0]:
		placements.store_float(value)
	placements.store_32(3)
	placements.close()
	var manifest := directory.path_join("world.json")
	_write_json(manifest, {"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 65,
		"terrainMinM": 0, "terrainMaxM": 256, "mediumTerrain": "adaptive-v1", "cells": [
		{"x": 0, "z": 0, "height": "tile.u16", "proxy": "grass.bin", "objects": "grass.bin"}]})

	var world = ClassDB.instantiate("Gam3RavineWorld")
	world.set_view_radius(2)
	world.set_fine_radius(0)
	world.set_observer_path(NodePath("../Observer"))
	var observer := Node3D.new()
	observer.name = "Observer"
	root.add_child(observer)
	root.add_child(world)
	var palette_path := directory.path_join("palette.json")
	for model in ["clump.glb", "", null]:
		var palette := {"models": [null, null, null, "ground.glb", null, null, null]}
		if model != "":
			palette["mediumGroundModel"] = model
		var medium_width := 4.0 if model == "clump.glb" else .4
		observer.position = Vector3(320, 10, 64)
		_write_json(palette_path, palette)
		if not world.load_palette(palette_path) or not world.load_manifest(manifest):
			_fail("Could not load the ground cover fixture")
			return
		await world.stream_settled
		var medium: Node3D = world.get_node("Cell_0_0/Coarse")
		if not _check(medium, medium_width) or world.has_node("Cell_0_0/Fine"):
			_fail("Unexpected medium ground cover or terrain owner")
			return
		observer.position.x = 64
		await world.stream_settled
		if medium.visible or not _check(world.get_node("Cell_0_0/Fine"), .4):
			_fail("Fine promotion did not replace the clump with ordinary grass")
			return
		observer.position.x = 320
		await world.stream_settled
		if not _check(medium, medium_width) or world.has_node("Cell_0_0/Fine"):
			_fail("Fine demotion did not restore the resident medium ground cover")
			return
	print("GAM3_GODOT_MEDIUM_GROUND_OK")
	quit()

func _check(owner: Node3D, width: float) -> bool:
	var layer := owner.get_node_or_null("Layer_3") as MultiMeshInstance3D
	if not owner.is_visible_in_tree() or not owner.has_node("Terrain") or layer == null:
		return false
	var batch := layer.multimesh
	return batch.instance_count == 1 and is_equal_approx(batch.mesh.get_aabb().size.x, width)

func _write_mesh(path: String, width: float) -> bool:
	var node := MeshInstance3D.new()
	var box := BoxMesh.new()
	box.size = Vector3(width, .35, width)
	node.mesh = box
	var document := GLTFDocument.new()
	var state := GLTFState.new()
	var ok := document.append_from_scene(node, state) == OK and document.write_to_filesystem(state, path) == OK
	node.free()
	return ok

func _write_json(path: String, data: Dictionary) -> void:
	FileAccess.open(path, FileAccess.WRITE).store_string(JSON.stringify(data))

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
