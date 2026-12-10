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
	if not (_write_mesh(directory.path_join("ground.glb"), .4) and _write_mesh(directory.path_join("clump.glb"), 4)
			and _write_mesh(directory.path_join("slope.glb"), 3.8)):
		_fail("Could not write the ground cover fixture meshes")
		return
	var heights := PackedByteArray()
	heights.resize(65 * 65 * 2)
	FileAccess.open(directory.path_join("tile.u16"), FileAccess.WRITE).store_buffer(heights)
	_write_placement(directory.path_join("grass.bin"), 0)
	var manifest := directory.path_join("world.json")
	var data := {"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 65,
		"terrainMinM": 0, "terrainMaxM": 256, "mediumTerrain": "adaptive-v1", "cells": [
		{"x": 0, "z": 0, "height": "tile.u16", "proxy": "cover.bin", "objects": "grass.bin"}]}

	var world = ClassDB.instantiate("Gam3RavineWorld")
	world.set_view_radius(2)
	world.set_fine_radius(0)
	world.set_observer_path(NodePath("../Observer"))
	var observer := Node3D.new()
	observer.name = "Observer"
	root.add_child(observer)
	root.add_child(world)
	var palette_path := directory.path_join("palette.json")
	# Exercise reloads as well as both fallbacks. Each tilt uses the same nonzero yaw.
	for entry in [
		["slope-v2", "clump.glb", "slope.glb", 64, 3.8],
		["slope-v2", "clump.glb", "slope.glb", -96, 3.8],
		["slope-v2", "clump.glb", null, -48, 4.0],
		["slope-v2", null, null, 32, .4],
		["clumps-v1", "clump.glb", "slope.glb", 0, 4.0],
		["clumps-v1", null, "slope.glb", 0, .4],
		["", null, null, 0, .4],
	]:
		var palette := {"models": [null, null, null, "ground.glb", null, null, null]}
		if entry[0] != "":
			data["mediumGround"] = entry[0]
			palette["mediumGroundModel"] = entry[1]
			palette["slopeGroundModel"] = entry[2]
		else:
			data.erase("mediumGround")
		var pitch := float(entry[3]) / 128.0
		var medium_width := float(entry[4])
		_write_placement(directory.path_join("cover.bin"), entry[3])
		_write_json(manifest, data)
		observer.position = Vector3(320, 10, 64)
		_write_json(palette_path, palette)
		if not world.load_palette(palette_path) or not world.load_manifest(manifest):
			_fail("Could not load the ground cover fixture")
			return
		await world.stream_settled
		var medium: Node3D = world.get_node("Cell_0_0/Coarse")
		if not _check(medium, medium_width, pitch) or world.has_node("Cell_0_0/Fine"):
			_fail("Unexpected medium ground cover or terrain owner")
			return
		observer.position.x = 64
		await world.stream_settled
		if medium.visible or not _check(world.get_node("Cell_0_0/Fine"), .4, 0):
			_fail("Fine promotion did not replace the clump with ordinary grass")
			return
		observer.position.x = 320
		await world.stream_settled
		if not _check(medium, medium_width, pitch) or world.has_node("Cell_0_0/Fine"):
			_fail("Fine demotion did not restore the resident medium ground cover")
			return
	# A tag is invalid in a fine payload even for a slope-v2 world. Keep its coarse owner.
	data["mediumGround"] = "slope-v2"
	_write_placement(directory.path_join("grass.bin"), 17)
	_write_json(manifest, data)
	observer.position.x = 64
	if not world.load_manifest(manifest):
		_fail("Could not reload the slope-v2 fixture")
		return
	var state: Dictionary = await world.stream_settled
	if state["failed_cells"] != 1 or state["fine_cells"] != 0 or not _check(world.get_node("Cell_0_0/Coarse"), .4, 0):
		_fail("A pitch-tagged fine record replaced its medium owner")
		return
	print("GAM3_GODOT_MEDIUM_GROUND_OK")
	quit()

func _check(owner: Node3D, width: float, pitch: float) -> bool:
	var layer := owner.get_node_or_null("Layer_3") as MultiMeshInstance3D
	if not owner.is_visible_in_tree() or not owner.has_node("Terrain") or layer == null:
		return false
	var batch := layer.multimesh
	var box := batch.mesh.get_aabb()
	var yaw := .625
	var x := Vector3(cos(yaw), 0, -sin(yaw))
	var z := Vector3(sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch))
	var basis := Basis(x, z.cross(x), z).scaled(Vector3.ONE * 1.25)
	var expected := Transform3D(basis, Vector3(64, 0, 64))
	var expected_bounds := (expected * box).grow(.65)
	return batch.instance_count == 1 and is_equal_approx(box.size.x, width) and batch.custom_aabb.is_equal_approx(expected_bounds)

func _write_placement(path: String, pitch_byte: int) -> void:
	var record := FileAccess.open(path, FileAccess.WRITE)
	for value in [64.0, 0.0, 64.0, .625, 1.25]:
		record.store_float(value)
	record.store_32(3 | ((pitch_byte & 255) << 8))

func _write_mesh(path: String, width: float) -> bool:
	var root_node := Node3D.new()
	var node := MeshInstance3D.new()
	root_node.add_child(node)
	# An offset centre makes an incorrect pitch sign change the expected batch bounds.
	node.position = Vector3(.1, .175, .65)
	var box := BoxMesh.new()
	box.size = Vector3(width, .35, width)
	node.mesh = box
	var document := GLTFDocument.new()
	var state := GLTFState.new()
	var ok := document.append_from_scene(root_node, state) == OK and document.write_to_filesystem(state, path) == OK
	root_node.free()
	return ok

func _write_json(path: String, data: Dictionary) -> void:
	FileAccess.open(path, FileAccess.WRITE).store_string(JSON.stringify(data))

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
