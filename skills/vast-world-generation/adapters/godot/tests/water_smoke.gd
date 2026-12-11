extends SceneTree

const EXTENSION := "res://addons/gam3_ravine/gam3_ravine.gdextension"
const WATER_Y := 0.015

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or not DirAccess.dir_exists_absolute(args[0]):
		_fail("Pass a private fixture directory")
		return
	if not GDExtensionManager.is_extension_loaded(EXTENSION):
		if GDExtensionManager.load_extension(EXTENSION) != GDExtensionManager.LOAD_STATUS_OK:
			_fail("Could not load the Godot ravine extension")
			return
	var fixture := _write_fixture(args[0])
	var world = ClassDB.instantiate("Gam3RavineWorld")
	world.set_view_radius(2)
	world.set_fine_radius(0)
	world.set_observer_path(NodePath("../Observer"))
	var observer := Node3D.new()
	observer.name = "Observer"
	observer.position = Vector3(2, 5, 2)
	root.add_child(observer)
	root.add_child(world)
	if not world.load_manifest(fixture):
		_fail("Could not open the wet fixture")
		return
	var stats: Dictionary = await world.stream_settled
	if stats["terrain_cells"] != 3 or stats["failed_cells"] != 0:
		_fail("Expected all three fixture tiles to load")
		return
	var west: MeshInstance3D = world.get_node_or_null("Cell_-1_0/Water")
	var east: MeshInstance3D = world.get_node_or_null("Cell_0_0/Water")
	if west == null or east == null or world.has_node("Cell_1_0/Water"):
		_fail("Water appeared outside the two wet tiles")
		return
	var west_edge := _check_water(west, 8.0, 4.0)
	var east_edge := _check_water(east, 2.0, 0.0)
	var expected := {Vector2(0, 2): true, Vector2(2, 0): true}
	if west_edge != expected or east_edge != expected:
		_fail("Shared water edge or bed depth differs from the clipped terrain")
		return
	if not world.load_manifest(args[0].path_join("dry.json")):
		_fail("Could not reopen the fixture without a water level")
		return
	await world.stream_settled
	if world.has_node("Cell_-1_0/Water") or world.has_node("Cell_0_0/Water"):
		_fail("Water survived reloading a pack without waterM")
		return
	print("GAM3_GODOT_RAVINE_WATER_SMOKE")
	quit()

func _write_fixture(directory: String) -> String:
	var shapes := [[0, 0, 65535, 65535], [0, 65535, 65535, 65535], [65535, 65535, 65535, 65535]]
	var cells: Array[Dictionary] = []
	for i in shapes.size():
		var name := "height-%d.r16" % i
		var file := FileAccess.open(directory.path_join(name), FileAccess.WRITE)
		for sample in shapes[i]:
			file.store_16(sample)
		file.close()
		cells.append({"x": i - 1, "z": 0, "height": name, "objects": "empty.bin", "proxy": "empty.bin"})
	FileAccess.open(directory.path_join("empty.bin"), FileAccess.WRITE).close()
	var manifest := {"format": "gam3-ravine-v1", "cellSizeM": 4, "heightGridSize": 2,
		"terrainMinM": -2, "terrainMaxM": 2, "cells": cells}
	FileAccess.open(directory.path_join("dry.json"), FileAccess.WRITE).store_string(JSON.stringify(manifest))
	manifest["waterM"] = 0
	var fixture := directory.path_join("wet.json")
	FileAccess.open(fixture, FileAccess.WRITE).store_string(JSON.stringify(manifest))
	return fixture

func _check_water(node: MeshInstance3D, expected_area: float, edge_x: float) -> Dictionary:
	var arrays := node.mesh.surface_get_arrays(0)
	var points: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
	if not arrays[Mesh.ARRAY_TEX_UV2] is PackedVector2Array:
		return {}
	var depths: PackedVector2Array = arrays[Mesh.ARRAY_TEX_UV2]
	if depths.size() != points.size():
		return {}
	var indices: PackedInt32Array = arrays[Mesh.ARRAY_INDEX] if arrays[Mesh.ARRAY_INDEX] != null else PackedInt32Array(range(points.size()))
	var area := 0.0
	for i in range(0, indices.size(), 3):
		var a := points[indices[i]]
		var b := points[indices[i + 1]]
		var c := points[indices[i + 2]]
		var twice_area := -(b - a).cross(c - a).y
		if twice_area <= 0:
			return {}
		area += twice_area * 0.5
	if not is_equal_approx(area, expected_area):
		return {}
	var edge := {}
	for i in points.size():
		var p := points[i]
		if not is_equal_approx(p.y, WATER_Y) or depths[i].x < 0:
			return {}
		if p.x == edge_x:
			edge[Vector2(p.z, depths[i].x)] = true
	return edge

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
