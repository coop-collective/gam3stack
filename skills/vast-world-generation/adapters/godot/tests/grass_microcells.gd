extends SceneTree

# The last two points share bin 15. The pack accepts positions on the outer edge.
const GRASS := [
	[Vector3(0, -4, 0), 0.0, 0.5],
	[Vector3(31.75, 5, 32), 0.5, 2.0],
	[Vector3(32, -1, 31.75), 1.5, 1.0],
	[Vector3(106, 20, 120), -0.5, 1.5],
	[Vector3(128, 2, 128), 0.75, 2.5],
]
const GRASS_BINS := [0, 4, 1, 15, 15]
const SHRUBS := [
	[Vector3(10, 2, 10), 0.9, 0.75],
	[Vector3(63.75, -2, 64), -0.25, 1.25],
	[Vector3(64, 1, 63.75), 1.25, 0.5],
	[Vector3(125, 8, 70), 0.5, 2.0],
	[Vector3(128, 0, 128), 0.75, 1.5],
]
const SHRUB_BINS := [0, 2, 1, 3, 3]

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or not DirAccess.dir_exists_absolute(args[0]):
		_fail("Pass a private fixture directory after --")
		return
	var manifest := _write_fixture(args[0])
	var world = ClassDB.instantiate("Gam3RavineWorld")
	var observer := Node3D.new()
	observer.name = "Observer"
	root.add_child(observer)
	var grass := BoxMesh.new()
	grass.size = Vector3(2, 0.75, 1)
	var shrub := BoxMesh.new()
	shrub.size = Vector3(1.25, 2, 3)
	var bank := SphereMesh.new()
	world.mesh_palette = [null, null, shrub, grass, null, null, null]
	world.bank_shrub_mesh = bank
	world.close_mesh_palette = [grass, null, null, null, null, null, null]
	world.observer_path = NodePath("../Observer")
	world.view_radius = 2
	world.fine_radius = 0
	root.add_child(world)
	if world.fine_grass_microcells or world.fine_shrub_quadrants:
		_fail("Fresh worlds must use whole-cell grass and shrub batches")
		return
	for toggles in [[false, false], [true, false], [false, true], [true, true]]:
		var split_grass: bool = toggles[0]
		var split_shrubs: bool = toggles[1]
		world.fine_grass_microcells = split_grass
		world.fine_shrub_quadrants = split_shrubs
		observer.position = Vector3(-64, 0, 64)
		if not world.load_manifest(manifest):
			_fail("Could not load grass fixture")
			return
		var stats: Dictionary = await world.stream_settled
		var fine: Node3D = world.get_node("Cell_-1_0/Fine")
		var coarse: Node3D = world.get_node("Cell_-1_0/Coarse")
		var bank_batch := fine.get_node("Layer_2_Bank") as MultiMeshInstance3D
		if stats["close_instances"] != 1 or stats["visible_fine_instances"] != GRASS.size() + SHRUBS.size() + 2 \
				or stats["fine_grass_instances"] != GRASS.size() or stats["fine_grass_batches"] != (4 if split_grass else 1) \
				or coarse.visible or not _check_layers(fine, grass, 3, split_grass) \
				or not _check_layers(fine, shrub, 2, split_shrubs) or bank_batch.multimesh.mesh != bank \
				or bank_batch.multimesh.instance_count != 1:
			_fail("Fine foliage publication or ownership mismatch: %s" % stats)
			return
		observer.position.x += 256
		stats = await world.stream_settled
		var medium := coarse.get_node("Layer_3") as MultiMeshInstance3D
		var medium_shrub := coarse.get_node("Layer_2") as MultiMeshInstance3D
		if not coarse.visible or medium.multimesh.instance_count != 2 or world.has_node("Cell_-1_0/Fine") \
				or stats["fine_grass_batches"] != 0 or stats["fine_grass_instances"] != 0 \
				or medium_shrub.multimesh.instance_count != 2 or medium_shrub.multimesh.mesh != shrub:
			_fail("Demotion did not restore the original medium foliage batches: %s" % stats)
			return
	print("GAM3_GODOT_GRASS_MICROCELLS_OK")
	quit()

func _check_layers(fine: Node3D, mesh: Mesh, slot: int, split: bool) -> bool:
	var poses := GRASS if slot == 3 else SHRUBS
	var bins := GRASS_BINS if slot == 3 else SHRUB_BINS
	var base := "Layer_%d" % slot
	var prefix := base + ("_Grass_" if slot == 3 else "_Shrub_")
	var shadow := GeometryInstance3D.SHADOW_CASTING_SETTING_OFF if slot == 3 else GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	var bounds := {}
	var counts := {}
	for i in poses.size():
		var index: int = bins[i] if split else 0
		var t := Transform3D(Basis(Vector3.UP, poses[i][1]).scaled(Vector3.ONE * poses[i][2]), poses[i][0])
		var tuft := t * mesh.get_aabb()
		bounds[index] = (bounds[index] as AABB).merge(tuft) if bounds.has(index) else tuft
		counts[index] = counts.get(index, 0) + 1
	var found := 0
	for child in fine.get_children():
		if child.name != base and not String(child.name).begins_with(prefix):
			continue
		found += 1
		var batch := child as MultiMeshInstance3D
		var index := String(child.name).get_slice("_", 3).to_int() if split else 0
		var expected_name := prefix + str(index) if split else base
		if batch.name != expected_name or not counts.has(index) or not batch.is_visible_in_tree() \
				or batch.cast_shadow != shadow \
				or batch.multimesh.mesh != mesh or batch.multimesh.instance_count != counts[index] \
				or not batch.multimesh.custom_aabb.is_equal_approx((bounds[index] as AABB).grow(0.65)):
			return false
	return found == counts.size()

func _write_fixture(directory: String) -> String:
	FileAccess.open(directory.path_join("height.bin"), FileAccess.WRITE).store_64(0)
	var packed := FileAccess.open(directory.path_join("fine.bin"), FileAccess.WRITE)
	for tuft in GRASS:
		_record(packed, tuft, 3)
	for shrub in SHRUBS:
		_record(packed, shrub, 2)
	_record(packed, SHRUBS.front(), 0x102)
	_record(packed, [Vector3(64, 0, 64), 0.0, 1.0], 0)
	packed.close()
	packed = FileAccess.open(directory.path_join("medium.bin"), FileAccess.WRITE)
	_record(packed, GRASS.front(), 3)
	_record(packed, GRASS.back(), 3)
	_record(packed, SHRUBS.front(), 2)
	_record(packed, SHRUBS.back(), 2)
	packed.close()
	var manifest := directory.path_join("world.json")
	FileAccess.open(manifest, FileAccess.WRITE).store_string(JSON.stringify({
		"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 2,
		"terrainMinM": 0, "terrainMaxM": 256, "shrubVariants": "bank-v1",
		"cells": [{"x": -1, "z": 0, "height": "height.bin", "objects": "fine.bin", "proxy": "medium.bin"}]
	}))
	return manifest

func _record(file: FileAccess, placement: Array, slot: int) -> void:
	var p: Vector3 = placement[0]
	for value in [p.x, p.y, p.z, placement[1], placement[2]]:
		file.store_float(value)
	file.store_32(slot)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
