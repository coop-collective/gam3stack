extends SceneTree

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	const extension := "res://addons/gam3_ravine/gam3_ravine.gdextension"
	if not GDExtensionManager.is_extension_loaded(extension):
		if GDExtensionManager.load_extension(extension) != GDExtensionManager.LOAD_STATUS_OK:
			_fail("Could not load the Godot ravine extension")
			return
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or not DirAccess.dir_exists_absolute(args[0]):
		_fail("Pass a private fixture directory after --")
		return
	var manifest := _write_fixture(args[0])
	var world = ClassDB.instantiate("Gam3RavineWorld")
	var close := BoxMesh.new()
	close.size = Vector3(1, 12, 1)
	world.set_close_mesh_palette([close, close, null, null, null, null, null])
	world.set_view_radius(0)
	world.set_fine_radius(0)
	world.set_ground_collision(false)
	world.set_observer_path(NodePath("../Observer"))
	var observer := Node3D.new()
	observer.name = "Observer"
	observer.position = Vector3(64, 18, 64)
	root.add_child(observer)
	root.add_child(world)
	if not world.load_manifest(manifest):
		_fail("Could not load the close foliage fixture")
		return
	await world.stream_settled
	if not _check(world, 24):
		return
	world.set_close_foliage_limit(1)
	_move(world, observer, Vector3(64, 18, 64))
	if not _check(world, 1):
		return
	var full: MultiMeshInstance3D = world.get_node("Cell_0_0/Fine/Close_0")
	if not is_equal_approx(full.multimesh.custom_aabb.get_center().x, 63.0):
		_fail("An equal-distance tie did not preserve packed source order")
		return
	_move(world, observer, Vector3(64, 18, 84))
	if not _check(world, 1):
		return
	_move(world, observer, Vector3(64, 18, 88))
	if not _check(world, 0):
		return
	_move(world, observer, Vector3(64, 35, 64))
	if not _check(world, 1):
		return
	_move(world, observer, Vector3(64, 42, 64))
	if not _check(world, 0):
		return
	_move(world, observer, Vector3(64, 18, 64))
	world.set_close_foliage_enabled(false)
	_move(world, observer, observer.position)
	if not _check(world, 0):
		return
	world.set_close_foliage_enabled(true)
	_move(world, observer, observer.position)
	if not _check(world, 1):
		return
	_move(world, observer, Vector3(448, 18, 64))
	var stats: Dictionary = await world.stream_settled
	if world.has_node("Cell_0_0") or int(stats["close_instances"]) != 0 or int(stats["failed_cells"]) != 0:
		_fail("An evicted fine cell kept close foliage resident")
		return
	print("GAM3_GODOT_CLOSE_FOLIAGE ", JSON.stringify(stats))
	quit()

func _move(world: Node3D, observer: Node3D, eye: Vector3) -> void:
	observer.position = eye
	world.update_stream(observer.global_position)

func _check(world: Node3D, expected: int) -> bool:
	var stats: Dictionary = world.get_stats()
	var fine := world.get_node("Cell_0_0/Fine")
	var cards := 0
	var close := 0
	for slot in [0, 1]:
		var layer: MultiMeshInstance3D = fine.get_node("Layer_%d" % slot)
		var shown := layer.multimesh.visible_instance_count
		cards += layer.multimesh.instance_count if shown < 0 else shown
		var full: MultiMeshInstance3D = fine.get_node_or_null("Close_%d" % slot)
		if full and full.visible:
			close += full.multimesh.instance_count
	if close != expected or cards + close != 28 or int(stats["close_instances"]) != expected:
		_fail("Close ownership mismatch. Expected %d full trees, found %d full and %d cards." % [expected, close, cards])
		return false
	return true

func _write_fixture(directory: String) -> String:
	var height := FileAccess.open(directory.path_join("height.bin"), FileAccess.WRITE)
	height.store_buffer(PackedByteArray([0, 0, 0, 0, 0, 0, 0, 0]))
	height.close()
	FileAccess.open(directory.path_join("empty.bin"), FileAccess.WRITE).close()
	var placements := FileAccess.open(directory.path_join("objects.bin"), FileAccess.WRITE)
	for slot in [0, 1]:
		var count := 26 if slot == 0 else 2
		for index in count:
			var x := 63.0 if index == 0 else 65.0 if index == 1 else 66.0
			for value in [x, 12.0, 64.0, 0.0, 1.0]:
				placements.store_float(value)
			placements.store_32(slot)
	placements.close()
	var manifest := directory.path_join("world.json")
	var json := FileAccess.open(manifest, FileAccess.WRITE)
	json.store_string(JSON.stringify({"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 2,
		"terrainMinM": 0, "terrainMaxM": 256, "cells": [
			{"x": 0, "z": 0, "height": "height.bin", "objects": "objects.bin", "proxy": "empty.bin"},
			{"x": 3, "z": 0, "height": "height.bin", "objects": "empty.bin", "proxy": "empty.bin"}]}))
	json.close()
	return manifest

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
