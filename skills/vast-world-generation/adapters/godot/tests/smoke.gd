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
	if not _check_live(world, source, stats, manifest_path, int(data["heightGridSize"])):
		return
	if not await _check_collision(world, observer, source, manifest_path, data):
		return
	var first_name := "Cell_%d_%d" % [int(source["x"]), int(source["z"])]
	_move_observer(observer, destination, float(data["cellSizeM"]))
	stats = await world.stream_settled
	if not _check_live(world, destination, stats, manifest_path, int(data["heightGridSize"])):
		return
	if world.has_node(first_name):
		_fail("A distant fine cell stayed resident after the observer moved")
		return
	if stages != [false, true, false, true]:
		_fail("Coarse coverage did not commit before each fine replacement: %s" % str(stages))
		return
	print("GAM3_GODOT_RAVINE_SMOKE ", JSON.stringify(stats))
	quit()

func _move_observer(observer: Node3D, tile: Dictionary, cell_size: float) -> void:
	observer.position = Vector3((int(tile["x"]) + 0.5) * cell_size, 25, (int(tile["z"]) + 0.5) * cell_size)

func _check_live(world: Node3D, tile: Dictionary, stats: Dictionary, manifest_path: String, grid: int) -> bool:
	if int(stats["terrain_cells"]) != 1 or int(stats["fine_cells"]) != 1 or int(stats["failed_cells"]) != 0:
		_fail("Expected exactly one live fine tile: %s" % stats)
		return false
	var directory := manifest_path.get_base_dir()
	var source_instances := int(FileAccess.get_file_as_bytes(directory.path_join(tile["objects"])).size() / 24.0)
	if int(stats["visible_fine_instances"]) != source_instances or int(stats["visible_proxy_instances"]) != 0:
		_fail("Fine instance ownership differs from packed tile: %s" % stats)
		return false
	var cell: Node3D = world.get_node("Cell_%d_%d" % [int(tile["x"]), int(tile["z"])])
	var surface: MeshInstance3D = cell.get_node("Terrain")
	if surface.mesh.surface_get_array_len(0) != grid * grid:
		_fail("Terrain mesh vertex count differs from the native height grid")
		return false
	if cell.get_node("Coarse").visible or not cell.get_node("Fine").visible:
		_fail("Coarse cover remained visible after committing fine geometry")
		return false
	return true

func _check_collision(world: Node3D, observer: Node3D, tile: Dictionary, manifest_path: String, data: Dictionary) -> bool:
	await physics_frame
	var midpoint := observer.global_position
	var query := PhysicsRayQueryParameters3D.create(midpoint + Vector3(0, 1000, 0), midpoint - Vector3(0, 1000, 0))
	var contact: Dictionary = world.get_world_3d().direct_space_state.intersect_ray(query)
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

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
