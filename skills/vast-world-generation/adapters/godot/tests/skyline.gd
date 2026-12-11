extends SceneTree

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or not DirAccess.dir_exists_absolute(args[0]):
		_fail("Supply a private fixture directory")
		return
	var dir: String = args[0]
	var data := _write_pack(dir)
	var path := dir.path_join("world.json")
	_write_json(path, data)
	var observer := Node3D.new()
	observer.name = "Observer"
	observer.position = Vector3(64, 40, 64)
	root.add_child(observer)
	var world = ClassDB.instantiate("Gam3RavineWorld")
	world.set_observer_path("../Observer")
	world.set_view_radius(0)
	world.set_fine_radius(0)
	world.set_horizon_radius(0)
	root.add_child(world)
	if not world.load_manifest(path):
		_fail("Valid skyline pack was rejected")
		return
	var material := StandardMaterial3D.new()
	world.set_ground_material(material)
	await world.stream_settled
	var far_page := world.get_node("Skyline_2_0") as MeshInstance3D
	var mesh := far_page.mesh
	var a := mesh.surface_get_arrays(0)
	var vertices: PackedVector3Array = a[Mesh.ARRAY_VERTEX]
	var normals: PackedVector3Array = a[Mesh.ARRAY_NORMAL]
	var uv: PackedVector2Array = a[Mesh.ARRAY_TEX_UV]
	if far_page.position != Vector3(1024, 0, 0) or vertices[2] != Vector3(128, 256, 0) \
			or uv[2] != Vector2(288, 0) or normals[0].y <= 0 or a[Mesh.ARRAY_INDEX] != PackedInt32Array([0, 2, 1]) \
			or far_page.cast_shadow != GeometryInstance3D.SHADOW_CASTING_SETTING_OFF or far_page.get_child_count() != 0 \
			or far_page.material_override != material or not far_page.visible or world.get_node("Skyline_1_0").visible \
			or world.get_stats()["skyline_pages"] != 1:
		_fail("Unexpected skyline geometry, material or near-band ownership")
		return
	var settled: Array[Dictionary] = []
	world.stream_settled.connect(func(stats: Dictionary): settled.append(stats), Object.CONNECT_ONE_SHOT)
	observer.position.x += 1024
	world.update_stream(observer.global_position)
	# Check every published ownership state during near eviction and horizon handoff.
	while settled.is_empty():
		await process_frame
		if far_page.visible or (world.get_node("Skyline_0_0").visible and
				(world.has_node("Cell_0_0") or world.has_node("Horizon_0_0"))):
			_fail("A skyline page overlapped a live owner")
			return
	if not world.get_node("Skyline_0_0").visible or world.get_stats()["skyline_pages"] != 1:
		_fail("Evicted page did not return to skyline")
		return
	observer.position.x = 8192
	await world.stream_settled
	if world.get_stats()["skyline_pages"] != 0:
		_fail("Outside observer retained skyline terrain")
		return
	var original := FileAccess.get_file_as_bytes(dir.path_join("skyline.bin"))
	for mutation in ["magic", "short", "trailing", "coordinate", "partial max", "partial min", "repeated XZ", "index", "winding", "duplicate", "page count"]:
		var bad := original.duplicate()
		match mutation:
			"magic": bad[0] = 0
			"short": bad.resize(bad.size()-1)
			"trailing": bad.append(0)
			"coordinate": bad.encode_u16(20, 1)
			"partial max": bad.encode_u16(32, 130)
			"partial min": bad.encode_u16(56, 254)
			"repeated XZ":
				# The fourth vertex shares XZ with vertex 2 but has a different height.
				# The referenced triangle remains upward and nondegenerate.
				bad = bad.slice(0, 38) + bad.slice(32, 38) + bad.slice(38)
				bad.encode_u16(16, 4)
				bad.encode_u16(42, 32767)
				bad.encode_u16(48, 3)
			"index": bad.encode_u16(38, 3)
			"winding":
				bad.encode_u16(40, 2)
				bad.encode_u16(42, 1)
			"duplicate": bad.encode_s32(44, 0)
			"page count": bad.encode_u32(4, 2)
		FileAccess.open(dir.path_join("skyline.bin"), FileAccess.WRITE).store_buffer(bad)
		if world.load_manifest(path) or world.get_node("Skyline_2_0") != far_page:
			_fail("Malformed skyline replaced the live pack: " + mutation)
			return
	FileAccess.open(dir.path_join("skyline.bin"), FileAccess.WRITE).store_buffer(original)
	var unsafe := data.duplicate(true)
	unsafe["skyline"]["data"] = "../skyline.bin"
	_write_json(path, unsafe)
	if world.load_manifest(path):
		_fail("Unsafe skyline file accepted")
		return
	var no_horizon := data.duplicate(true)
	no_horizon.erase("horizon")
	_write_json(path, no_horizon)
	if world.load_manifest(path):
		_fail("Skyline with missing horizon accepted")
		return
	data.erase("skyline")
	_write_json(path, data)
	if not world.load_manifest(path) or world.has_node("Skyline_2_0"):
		_fail("Legacy pack did not replace skyline")
		return
	_write_json(path, _write_pack(dir, true))
	observer.position.x = 64
	if not world.load_manifest(path):
		_fail("Valid canopy stands rejected")
		return
	await world.stream_settled
	far_page = world.get_node("Skyline_2_0")
	var batch := far_page.get_node("CanopyStands") as MultiMeshInstance3D
	if batch.cast_shadow != GeometryInstance3D.SHADOW_CASTING_SETTING_OFF or batch.multimesh.instance_count != 2 \
			or world.get_stats()["skyline_stands"] != 2 or not batch.is_visible_in_tree() \
			or not is_equal_approx(batch.multimesh.custom_aabb.end.y, 261):
		_fail("Skyline canopy did not inherit page ownership, height, or shadow settings")
		return
	var valid := FileAccess.get_file_as_bytes(dir.path_join("skyline.bin"))
	for mutation in ["short count", "too many", "duplicate square", "partial bound", "nonfinite", "zero height"]:
		var bad := valid.duplicate()
		match mutation:
			"short count": bad.resize(46)
			"too many": bad.encode_u32(44, 65)
			"duplicate square": bad.encode_float(bad.size()-24, 1)
			"partial bound": bad.encode_float(bad.size()-24, 128)
			"nonfinite": bad.encode_float(bad.size()-12, NAN)
			"zero height": bad.encode_float(bad.size()-4, 0)
		FileAccess.open(dir.path_join("skyline.bin"), FileAccess.WRITE).store_buffer(bad)
		if world.load_manifest(path) or far_page != world.get_node("Skyline_2_0"):
			_fail("Malformed canopy replaced its live page: " + mutation)
			return
	observer.position.x = 8192
	await world.stream_settled
	if batch.is_visible_in_tree() or world.get_stats()["skyline_stands"] != 0:
		_fail("Outside observer retained skyline canopy")
		return
	print("GAM3_GODOT_SKYLINE_FIXTURE")
	quit()

func _write_pack(dir: String, stands := false) -> Dictionary:
	FileAccess.open(dir.path_join("height"), FileAccess.WRITE).store_64(0)
	FileAccess.open(dir.path_join("empty"), FileAccess.WRITE)
	var s := FileAccess.open(dir.path_join("skyline.bin"), FileAccess.WRITE)
	s.store_buffer(("G3S2" if stands else "G3S1").to_ascii_buffer())
	s.store_32(3)
	var pages := []
	var cells := []
	for x in 3:
		var page_path := str(x) + ".horizon"
		var h := FileAccess.open(dir.path_join(page_path), FileAccess.WRITE)
		h.store_buffer("G3H1".to_ascii_buffer())
		var local_x := 256 if x == 1 else 0
		var local_z := 128 if x == 1 else 0
		var child_x := x * 4 + (local_x >> 7)
		var child_z := local_z >> 7
		for value in [1, child_x, child_z, 0]: h.store_32(value)
		for value in [0, 0, 65535]: h.store_16(value)
		s.store_32(x)
		s.store_32(0)
		s.store_16(3)
		s.store_16(3)
		for value in [local_x, local_z, 0, local_x, local_z+128, 0, local_x+128, local_z, 65535, 0, 1, 2]:
			s.store_16(value)
		if stands:
			s.store_32(x)
			for i in x:
				for value in [local_x + 64 * i, 256, local_z, .4, 3, .5]:
					s.store_float(value)
		pages.append({"x":x,"z":0,"data":page_path})
		cells.append({"x":child_x,"z":child_z,"height":"height","proxy":"empty","objects":"empty"})
	return {"format":"gam3-ravine-v1","cellSizeM":128,"heightGridSize":2,"terrainMinM":0,"terrainMaxM":256,
		"cells":cells,"skyline":{"data":"skyline.bin"},"horizon":{"pageCells":4,"vertices":[[0,0],[0,128],[128,0]],
		"indices":[0,1,2],"pages":pages}}

func _write_json(path: String, data: Dictionary):
	FileAccess.open(path, FileAccess.WRITE).store_string(JSON.stringify(data))

func _fail(message: String):
	push_error(message)
	quit(1)
