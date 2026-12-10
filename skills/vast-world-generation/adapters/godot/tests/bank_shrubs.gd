extends SceneTree

const BANK_SHRUB := 0x102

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
	var ok := gltf.append_from_scene(model, gltf_state) == OK and gltf.write_to_filesystem(gltf_state, dir.path_join("bank.glb")) == OK
	model.free()
	if not ok:
		_fail("Could not write the bank shrub model")
		return
	var heights := PackedByteArray()
	heights.resize(65 * 65 * 2)
	FileAccess.open(dir.path_join("tile.r16"), FileAccess.WRITE).store_buffer(heights)
	_write_records(dir.path_join("fine.bin"), [2, BANK_SHRUB, 2, BANK_SHRUB, BANK_SHRUB, BANK_SHRUB, 3])
	_write_records(dir.path_join("medium.bin"), [BANK_SHRUB, 2, 2, 2, 0xE003])
	var data := {"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 65,
		"terrainMinM": 0, "terrainMaxM": 256, "shrubVariants": "bank-v1", "mediumGround": "slope-v2",
		"cells": [{"x": 0, "z": 0, "height": "tile.r16", "proxy": "medium.bin", "objects": "fine.bin"}]}
	var manifest := dir.path_join("world.json")
	FileAccess.open(manifest, FileAccess.WRITE).store_string(JSON.stringify(data))
	var palette := {"models": [null, null, null, null, null, null, null], "bankShrubModel": "bank.glb"}
	var palette_path := dir.path_join("palette.json")
	var observer := Node3D.new()
	observer.name = "Observer"
	root.add_child(observer)
	var world = ClassDB.instantiate("Gam3RavineWorld")
	world.set_observer_path("../Observer")
	world.set_view_radius(2)
	world.set_fine_radius(0)
	root.add_child(world)
	for alternate in [true, false]:
		FileAccess.open(palette_path, FileAccess.WRITE).store_string(JSON.stringify(palette))
		observer.position = Vector3(320, 2, 64)
		if not world.load_palette(palette_path) or not world.load_manifest(manifest):
			_fail("Could not load the mixed shrub fixture")
			return
		var state: Dictionary = await world.stream_settled
		var medium: Node3D = world.get_node("Cell_0_0/Coarse")
		if state["visible_proxy_instances"] != 5 or not _matches(medium, 3, 1, alternate):
			_fail("Wrong medium shrub mesh, batch, or count")
			return
		observer.position.x = 64
		state = await world.stream_settled
		if state["visible_fine_instances"] != 7 or medium.visible or not _matches(world.get_node("Cell_0_0/Fine"), 2, 4, alternate):
			_fail("Wrong fine shrub mesh, batch, or count")
			return
		observer.position.x = 320
		await world.stream_settled
		if world.has_node("Cell_0_0/Fine") or not _matches(medium, 3, 1, alternate):
			_fail("Demotion did not restore the resident mixed medium batch")
			return
		palette.erase("bankShrubModel")
	data.erase("shrubVariants")
	FileAccess.open(manifest, FileAccess.WRITE).store_string(JSON.stringify(data))
	if not world.load_manifest(manifest):
		_fail("Could not reload the legacy fixture")
		return
	var failed: Dictionary = await world.stream_settled
	if failed["failed_cells"] != 1 or failed["terrain_cells"] != 0:
		_fail("The legacy reader accepted a tagged shrub")
		return
	print("GAM3_GODOT_BANK_SHRUBS_OK")
	quit()

func _matches(owner: Node3D, common_count: int, bank_count: int, different_mesh: bool) -> bool:
	var common := owner.get_node_or_null("Layer_2") as MultiMeshInstance3D
	var bank := owner.get_node_or_null("Layer_2_Bank") as MultiMeshInstance3D
	if not owner.is_visible_in_tree() or not common or not bank:
		return false
	return (common.multimesh.instance_count == common_count
		and bank.multimesh.instance_count == bank_count
		and (bank.multimesh.mesh != common.multimesh.mesh) == different_mesh)

func _write_records(path: String, words: Array) -> void:
	var records := FileAccess.open(path, FileAccess.WRITE)
	for index in words.size():
		for value in [32.0 + index, 0.0, 64.0, .3, 1.0]:
			records.store_float(value)
		records.store_32(words[index])

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
