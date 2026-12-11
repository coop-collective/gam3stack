extends SceneTree

const IVY := 0x105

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
	var dir := args[0]
	var model := MeshInstance3D.new()
	model.mesh = BoxMesh.new()
	var gltf := GLTFDocument.new()
	var gltf_state := GLTFState.new()
	var saved := gltf.append_from_scene(model, gltf_state) == OK and gltf.write_to_filesystem(gltf_state, dir.path_join("ivy.glb")) == OK
	model.free()
	if not saved:
		_fail("Could not write the ivy GLB")
		return
	var heights := PackedByteArray()
	heights.resize(65 * 65 * 2)
	FileAccess.open(dir.path_join("tile.r16"), FileAccess.WRITE).store_buffer(heights)
	var data := {"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 65,
		"terrainMinM": 0, "terrainMaxM": 256, "vineVariants": "ivy-v1", "mediumTerrain": "adaptive-v1",
		"cells": [{"x": 0, "z": 0, "height": "tile.r16", "proxy": "medium.bin", "objects": "fine.bin"}]}
	var manifest := dir.path_join("world.json")
	FileAccess.open(manifest, FileAccess.WRITE).store_string(JSON.stringify(data))
	var observer := Node3D.new()
	observer.name = "Observer"
	observer.position = Vector3(320, 2, 64)
	root.add_child(observer)
	var world = ClassDB.instantiate("Gam3RavineWorld")
	world.set_observer_path("../Observer")
	world.set_view_radius(2)
	world.set_fine_radius(0)
	root.add_child(world)
	_write(dir.path_join("medium.bin"), [5])
	_write(dir.path_join("fine.bin"), [5, IVY])
	if not world.load_manifest(manifest):
		_fail("Could not load ordinary vine control")
		return
	await world.stream_settled
	var baseline := _terrain_arrays(world)
	_write(dir.path_join("medium.bin"), [5, IVY, IVY])
	for dedicated in [true, false]:
		var palette := {"models": [null, null, null, null, null, null, null]}
		if dedicated:
			palette["ivyModel"] = "ivy.glb"
		var palette_path := dir.path_join("palette.json")
		FileAccess.open(palette_path, FileAccess.WRITE).store_string(JSON.stringify(palette))
		if not world.load_palette(palette_path) or not world.load_manifest(manifest):
			_fail("Could not load mixed vine pack and palette")
			return
		await world.stream_settled
		var medium := world.get_node("Cell_0_0/Coarse") as Node3D
		var mesh: Mesh = world.get_ivy_mesh()
		if (mesh != null) != dedicated or not _matches(medium, 2, mesh):
			_fail("Incorrect medium ivy mesh or count")
			return
		var actual := _terrain_arrays(world)
		if baseline[Mesh.ARRAY_INDEX] != actual[Mesh.ARRAY_INDEX] or baseline[Mesh.ARRAY_VERTEX] != actual[Mesh.ARRAY_VERTEX]:
			_fail("Tagged ivy changed the stitched medium terrain")
			return
		observer.position.x = 64
		await world.stream_settled
		if medium.visible or not _matches(world.get_node("Cell_0_0/Fine"), 1, mesh):
			_fail("Incorrect fine ivy mesh or count")
			return
		observer.position.x = 320
		await world.stream_settled
		if world.has_node("Cell_0_0/Fine") or not _matches(medium, 2, mesh):
			_fail("Incorrect ivy after demotion")
			return
	data["vineVariants"] = "ivy-v2"
	FileAccess.open(manifest, FileAccess.WRITE).store_string(JSON.stringify(data))
	if not world.load_manifest(manifest):
		_fail("Could not load legacy vine manifest")
		return
	var stats: Dictionary = await world.stream_settled
	if stats["failed_cells"] != 1 or stats["terrain_cells"] != 0:
		_fail("Tagged ivy was accepted without the exact variant marker")
		return
	print("GAM3_GODOT_WALL_IVY_OK")
	quit()

func _terrain_arrays(world: Node) -> Array:
	var terrain := world.get_node("Cell_0_0/Coarse/Terrain") as MeshInstance3D
	return terrain.mesh.surface_get_arrays(0)

func _matches(owner: Node3D, count: int, expected: Mesh) -> bool:
	var vine := owner.get_node_or_null("Layer_5") as MultiMeshInstance3D
	var ivy := owner.get_node_or_null("Layer_5_Ivy") as MultiMeshInstance3D
	if not owner.is_visible_in_tree() or not vine or not ivy:
		return false
	return (ivy.multimesh.instance_count == count and vine.multimesh.instance_count == 1
		and ivy.multimesh.mesh == (expected if expected else vine.multimesh.mesh))

func _write(path: String, words: Array) -> void:
	var file := FileAccess.open(path, FileAccess.WRITE)
	for i in words.size():
		for v in [16.0 + 40.0 * i, 32.0, 24.0, 0.23, 2.0]:
			file.store_float(v)
		file.store_32(words[i])

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
