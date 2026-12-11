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
	if not _write_model(dir.path_join("bank.glb"), 1.0) or not _write_model(dir.path_join("medium-bank.glb"), 2.0):
		_fail("Could not write the bank shrub models")
		return
	var heights := PackedByteArray()
	heights.resize(65 * 65 * 2)
	FileAccess.open(dir.path_join("tile.r16"), FileAccess.WRITE).store_buffer(heights)
	_write_records(dir.path_join("fine.bin"), [2, BANK_SHRUB, 2, BANK_SHRUB, BANK_SHRUB, BANK_SHRUB, 3])
	_write_records(dir.path_join("medium.bin"), [BANK_SHRUB, 2, 2, 2, BANK_SHRUB, BANK_SHRUB, 0xE003])
	var data := {"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 65,
		"terrainMinM": 0, "terrainMaxM": 256, "shrubVariants": "bank-v1", "bankShrubSplitM": 9, "mediumGround": "slope-v2",
		"cells": [{"x": 0, "z": 0, "height": "tile.r16", "proxy": "medium.bin", "objects": "fine.bin"}]}
	var manifest := dir.path_join("world.json")
	FileAccess.open(manifest, FileAccess.WRITE).store_string(JSON.stringify(data))
	var palette := {"models": [null, null, null, null, null, null, null]}
	var palette_path := dir.path_join("palette.json")
	var observer := Node3D.new()
	observer.name = "Observer"
	root.add_child(observer)
	var world = ClassDB.instantiate("Gam3RavineWorld")
	world.set_observer_path("../Observer")
	world.set_view_radius(2)
	world.set_fine_radius(0)
	root.add_child(world)
	for variants in [
		{"bankShrubModel": "bank.glb", "mediumBankShrubModel": "medium-bank.glb"},
		{"bankShrubModel": "bank.glb"}, {"mediumBankShrubModel": "medium-bank.glb"}, {}
	]:
		palette.erase("bankShrubModel")
		palette.erase("mediumBankShrubModel")
		palette.merge(variants)
		FileAccess.open(palette_path, FileAccess.WRITE).store_string(JSON.stringify(palette))
		observer.position = Vector3(320, 2, 64)
		if not world.load_palette(palette_path) or not world.load_manifest(manifest):
			_fail("Could not load the mixed shrub fixture")
			return
		var fine_mesh: Mesh = world.get_bank_shrub_mesh()
		var medium_mesh: Mesh = world.get_medium_bank_shrub_mesh()
		if (fine_mesh != null) != variants.has("bankShrubModel") or (medium_mesh != null) != variants.has("mediumBankShrubModel"):
			_fail("Wrong optional mesh after loading palette")
			return
		if (fine_mesh and fine_mesh.get_aabb().size.x != 1.0) or (medium_mesh and medium_mesh.get_aabb().size.x != 2.0):
			_fail("Bank shrub GLBs were assigned to the wrong tiers")
			return
		if not medium_mesh:
			medium_mesh = fine_mesh
		var state: Dictionary = await world.stream_settled
		var medium: Node3D = world.get_node("Cell_0_0/Coarse")
		if state["visible_proxy_instances"] != 7 or not _matches(medium, 3, 1, 2, medium_mesh):
			_fail("Wrong medium shrub mesh, batch, or count")
			return
		observer.position.x = 64
		state = await world.stream_settled
		if state["visible_fine_instances"] != 7 or medium.visible or not _matches(world.get_node("Cell_0_0/Fine"), 2, 2, 2, fine_mesh):
			_fail("Wrong fine shrub mesh, batch, or count")
			return
		observer.position.x = 320
		await world.stream_settled
		if world.has_node("Cell_0_0/Fine") or not _matches(medium, 3, 1, 2, medium_mesh):
			_fail("Demotion did not restore the resident mixed medium batch")
			return
	for split in [null, "9", true]:
		if split == null:
			data.erase("bankShrubSplitM")
		else:
			data["bankShrubSplitM"] = split
		FileAccess.open(manifest, FileAccess.WRITE).store_string(JSON.stringify(data))
		if not world.load_manifest(manifest):
			_fail("Could not reload a pack without a numeric split")
			return
		await world.stream_settled
		if not _matches(world.get_node("Cell_0_0/Coarse"), 3, 3, 0, null):
			_fail("An omitted or nonnumeric split separated the bank shrubs")
			return
	data["bankShrubSplitM"] = 9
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

func _matches(owner: Node3D, common_count: int, low_count: int, high_count: int, expected_bank: Mesh) -> bool:
	var common := owner.get_node_or_null("Layer_2") as MultiMeshInstance3D
	var high := owner.get_node_or_null("Layer_2_Bank_High") as MultiMeshInstance3D
	var bank := owner.get_node_or_null("Layer_2_Bank") as MultiMeshInstance3D
	if not owner.is_visible_in_tree() or not common or not bank:
		return false
	if (high != null) != (high_count > 0):
		return false
	if high and (high.multimesh.instance_count != high_count or high.multimesh.mesh != bank.multimesh.mesh):
		return false
	return (common.multimesh.instance_count == common_count
		and bank.multimesh.instance_count == low_count
		and bank.multimesh.mesh == (expected_bank if expected_bank else common.multimesh.mesh))

func _write_model(path: String, width: float) -> bool:
	var model := MeshInstance3D.new()
	var box := BoxMesh.new()
	box.size = Vector3(width, 1, 1)
	model.mesh = box
	var gltf := GLTFDocument.new()
	var state := GLTFState.new()
	var ok := gltf.append_from_scene(model, state) == OK and gltf.write_to_filesystem(state, path) == OK
	model.free()
	return ok

func _write_records(path: String, words: Array) -> void:
	var records := FileAccess.open(path, FileAccess.WRITE)
	for index in words.size():
		for value in [32.0 + index, 8.0 + 0.25 * index, 64.0, .3, 1.0]:
			records.store_float(value)
		records.store_32(words[index])

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
