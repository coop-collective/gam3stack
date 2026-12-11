extends SceneTree

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	const extension_path = "res://addons/gam3_ravine/gam3_ravine.gdextension"
	if not GDExtensionManager.is_extension_loaded(extension_path):
		if GDExtensionManager.load_extension(extension_path) != GDExtensionManager.LOAD_STATUS_OK:
			_fail("Could not load the Godot ravine extension")
			return
	var args := OS.get_cmdline_user_args()
	var manifest_path := args[0] if not args.is_empty() else "res://ravine/world.json"
	var data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(manifest_path))
	var tiles: Array = data["cells"]
	var source: Dictionary = tiles[0]
	var destination: Dictionary = tiles.back()
	var world = ClassDB.instantiate("Gam3RavineWorld")
	world.set_view_radius(0)
	world.set_fine_radius(0)
	world.set_observer_path(NodePath("../Observer"))
	var observer := Node3D.new()
	observer.name = "Observer"
	root.add_child(observer)
	root.add_child(world)
	var stages: Array[bool] = []
	world.cell_changed.connect(func(_cell: Vector2i, fine: bool) -> void: stages.append(fine))
	_move_observer(observer, source, float(data["cellSizeM"]))
	if not world.load_manifest(manifest_path):
		_fail("Could not load the test world")
		return

	var stats: Dictionary = await world.stream_settled
	if not _check_live(world, source, stats, manifest_path, data):
		return
	if not await _check_collision(world, observer, source, manifest_path, data):
		return
	var first_name := "Cell_%d_%d" % [int(source["x"]), int(source["z"])]
	var expected_stages := [false, true, false, true]
	if data.has("horizon"):
		var size_m := float(data["cellSizeM"])
		var topology: Dictionary = data["horizon"]
		var page := _page_coordinate(source, int(topology["pageCells"]))
		var next := _other_child(tiles, source, page, int(topology["pageCells"]))
		if next.is_empty() or not _check_horizon_child(world, source, topology, size_m, false):
			_fail("Expected a hidden source child and an available second child in its horizon page")
			return
		var old_eye := observer.position
		_move_observer(observer, next, size_m)
		stats = await world.stream_settled
		if not _check_live(world, next, stats, manifest_path, data):
			return
		if world.has_node(first_name) or not _check_horizon_child(world, source, topology, size_m, true) or not _check_horizon_child(world, next, topology, size_m, false):
			_fail("Medium-to-horizon handoff did not restore only the evicted child's terrain")
			return
		await physics_frame
		if not _ray(world, old_eye).is_empty():
			_fail("Horizon cover retained terrain collision outside the fine tier")
			return
		expected_stages.append_array([false, true])
	_move_observer(observer, destination, float(data["cellSizeM"]))
	stats = await world.stream_settled
	if not _check_live(world, destination, stats, manifest_path, data):
		return
	if world.has_node(first_name):
		_fail("A distant fine cell stayed resident after the observer moved")
		return
	if stages != expected_stages:
		_fail("Coarse coverage did not commit before each fine replacement: %s" % str(stages))
		return
	print("GAM3_GODOT_RAVINE_SMOKE ", JSON.stringify(stats))
	quit()

func _page_coordinate(tile: Dictionary, page_cells: int) -> Vector2i:
	return Vector2i(floori(float(tile["x"]) / page_cells), floori(float(tile["z"]) / page_cells))

func _other_child(tiles: Array, source: Dictionary, page: Vector2i, page_cells: int) -> Dictionary:
	for tile in tiles:
		if _page_coordinate(tile, page_cells) == page and maxi(absi(int(tile["x"]) - int(source["x"])), absi(int(tile["z"]) - int(source["z"]))) > 1:
			return tile
	return {}

func _check_horizon_child(world: Node3D, child: Dictionary, topology: Dictionary, size_m: float, visible: bool) -> bool:
	var page_cells := int(topology["pageCells"])
	var page := _page_coordinate(child, page_cells)
	var horizon: MeshInstance3D = world.get_node_or_null("Horizon_%d_%d/Batches/Terrain" % [page.x, page.y])
	if horizon == null:
		return false
	var mesh := horizon.mesh
	var native_vertices: PackedVector3Array = mesh.surface_get_arrays(0)[Mesh.ARRAY_VERTEX]
	var x := (int(child["x"]) - page.x * page_cells) * size_m
	var z := (int(child["z"]) - page.y * page_cells) * size_m
	for p in native_vertices:
		if p.x > x and p.x < x + size_m and p.z > z and p.z < z + size_m:
			return visible
	return not visible

func _move_observer(observer: Node3D, tile: Dictionary, cell_size: float) -> void:
	observer.position = Vector3((int(tile["x"]) + 0.5) * cell_size, 25, (int(tile["z"]) + 0.5) * cell_size)

func _check_live(world: Node3D, tile: Dictionary, stats: Dictionary, manifest_path: String, data: Dictionary) -> bool:
	if int(stats["terrain_cells"]) != 1 or int(stats["fine_cells"]) != 1 or int(stats["failed_cells"]) != 0:
		_fail("Expected exactly one live fine tile: %s" % stats)
		return false
	var directory := manifest_path.get_base_dir()
	var source_instances := int(FileAccess.get_file_as_bytes(directory.path_join(tile["objects"])).size() / 24.0)
	if int(stats["visible_fine_instances"]) != source_instances or int(stats["visible_proxy_instances"]) != 0:
		_fail("Fine instance ownership differs from packed tile: %s" % stats)
		return false
	var cell: Node3D = world.get_node("Cell_%d_%d" % [int(tile["x"]), int(tile["z"])])
	var grid := int(data["heightGridSize"])
	var intervals := grid - 1
	var adaptive: bool = data.get("mediumTerrain", "") == "adaptive-v1" and intervals >= 32 and intervals <= 4096 and (intervals & (intervals - 1)) == 0
	var surface: MeshInstance3D = cell.get_node_or_null("Fine/Terrain" if adaptive else "Terrain")
	if adaptive:
		var retained: MeshInstance3D = cell.get_node_or_null("Coarse/Terrain")
		if retained == null or retained.is_visible_in_tree() or cell.has_node("Terrain"):
			_fail("Adaptive medium terrain did not hand ownership to the fine surface")
			return false
	if surface == null or surface.mesh.surface_get_array_len(0) != grid * grid:
		_fail("Terrain mesh vertex count differs from the native height grid")
		return false
	if cell.get_node("Coarse").visible or not cell.get_node("Fine").visible:
		_fail("Coarse cover remained visible after committing fine geometry")
		return false
	return true

func _check_collision(world: Node3D, observer: Node3D, tile: Dictionary, manifest_path: String, data: Dictionary) -> bool:
	await physics_frame
	var contact := _ray(world, observer.global_position)
	if contact.is_empty():
		_fail("No contact with active terrain")
		return false
	var heights := FileAccess.get_file_as_bytes(manifest_path.get_base_dir().path_join(tile["height"]))
	var grid := int(data["heightGridSize"])
	var row := int((grid - 1) * 0.5)
	var offset := (row * grid + row) * 2
	var packed := heights.decode_u16(offset)
	var expected := lerpf(float(data["terrainMinM"]), float(data["terrainMaxM"]), packed / 65535.0)
	if absf(contact["position"].y - expected) > 0.02:
		_fail("Rendered height grid and streamed terrain collision disagree: %s vs %s" % [contact["position"].y, expected])
		return false
	return true

func _ray(world: Node3D, midpoint: Vector3) -> Dictionary:
	var query := PhysicsRayQueryParameters3D.create(midpoint + Vector3(0, 1000, 0), midpoint - Vector3(0, 1000, 0))
	return world.get_world_3d().direct_space_state.intersect_ray(query)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
