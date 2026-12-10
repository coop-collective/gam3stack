extends Node3D

const TERRAIN_SHADER := preload("res://terrain.gdshader")
const CREEK_SHADER := preload("res://creek.gdshader")
const FOLIAGE_MIPMAPS := preload("res://foliage_mipmaps.gd")
const RAVINE_ROUTE := preload("res://ravine_route.gd")

@onready var world = $World
@onready var camera: Camera3D = $Camera3D

var views: Array
var _route_active := false

func _ready() -> void:
	var args := OS.get_cmdline_user_args()
	var manifest := _argument(args, "--manifest", "res://ravine/world.json")
	var palette := _argument(args, "--palette", "")
	var capture := _argument(args, "--capture", "")
	var route: Dictionary
	_route_active = args.has("--route")
	if _route_active:
		if args.has("--capture"):
			push_error("--route and --capture require separate preview runs")
			get_tree().quit(1)
			return
		route = RAVINE_ROUTE.load_file(_argument(args, "--route", ""), manifest)
		if route.is_empty():
			get_tree().quit(1)
			return
	var foliage_aa := _argument(args, "--foliage-aa", "mipmaps")
	var close_foliage := _argument(args, "--close-foliage", "on")
	if foliage_aa not in ["mipmaps", "coverage", "off"]:
		push_error("--foliage-aa expects mipmaps, coverage, or off")
		get_tree().quit(1)
		return
	if close_foliage not in ["on", "off"]:
		push_error("--close-foliage expects on or off")
		get_tree().quit(1)
		return
	var grass_batches := _argument(args, "--grass-batches", "" if args.has("--grass-batches") else "cell")
	if grass_batches not in ["cell", "microcell"]:
		push_error("--grass-batches expects cell or microcell")
		get_tree().quit(1)
		return
	var shrub_batches := _argument(args, "--shrub-batches", "" if args.has("--shrub-batches") else "cell")
	if shrub_batches not in ["cell", "quadrant"]:
		push_error("--shrub-batches expects cell or quadrant")
		get_tree().quit(1)
		return
	world.set_fine_grass_microcells(grass_batches == "microcell")
	world.set_fine_shrub_quadrants(shrub_batches == "quadrant")
	world.set_close_foliage_enabled(close_foliage == "on")
	if not capture.is_empty():
		if DisplayServer.get_name() == "headless":
			push_error("Capturing a Godot frame requires a graphics backend")
			get_tree().quit(1)
			return
		RenderingServer.render_loop_enabled = false
	if not palette.is_empty() and not world.load_palette(palette):
		get_tree().quit(1)
		return
	if foliage_aa != "off" and not palette.is_empty():
		var meshes: Array = world.get_mesh_palette() + world.get_close_mesh_palette()
		meshes.append(world.get_medium_ground_mesh())
		meshes.append(world.get_slope_ground_mesh())
		meshes.append(world.get_ivy_mesh())
		meshes.append(world.get_bank_shrub_mesh())
		meshes.append(world.get_medium_bank_shrub_mesh())
		meshes.append(world.get_skyline_canopy_mesh())
		var prepared := FOLIAGE_MIPMAPS.prepare(meshes, foliage_aa == "coverage")
		print("GAM3_GODOT_FOLIAGE ", JSON.stringify({"mode": foliage_aa, "generated_mipmaps": prepared}))
	if not world.load_manifest(manifest):
		get_tree().quit(1)
		return
	_configure_surfaces(manifest, palette, capture.is_empty())
	if _route_active:
		var result := await RAVINE_ROUTE.run(world, camera, route, foliage_aa)
		if not result.is_empty():
			print("GAM3_RAVINE_ROUTE ", JSON.stringify(result))
		get_tree().quit(1 if result.is_empty() else 0)
		return
	views = world.get_views()
	if views.is_empty():
		camera.look_at_from_position(Vector3(64, 65, -32), Vector3(0, 20, 65))
	else:
		_select_view(_argument(args, "--view", "0").to_int())
	var stats: Dictionary = await world.stream_settled
	print("GAM3_GODOT_RAVINE ", JSON.stringify(stats))
	if int(stats["terrain_cells"]) == 0 or int(stats["failed_cells"]) != 0 or int(stats["failed_horizon_pages"]) != 0:
		get_tree().quit(1)
		return
	if not capture.is_empty():
		RenderingServer.render_loop_enabled = true
		await RenderingServer.frame_post_draw
		var status := get_viewport().get_texture().get_image().save_png(capture)
		get_tree().quit(0 if status == OK else 1)
	elif args.has("--quit-ready"):
		get_tree().quit()

func _configure_surfaces(manifest: String, palette: String, animated: bool) -> void:
	var terrain := ShaderMaterial.new()
	terrain.shader = TERRAIN_SHADER
	_bind_cover(terrain, world.get_ground_cover(), "cover")
	_bind_cover(terrain, world.get_moss_cover(), "moss_cover")
	var world_data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(manifest))
	if world_data.get("horizon") is Dictionary:
		camera.far = 4300.0
	if world_data.has("skyline"):
		var layout: Dictionary = world_data["horizon"]
		var pages: Array = layout["pages"]
		var first := Vector2i(pages[0]["x"], pages[0]["z"])
		var lower := first
		var upper := first
		for page in pages:
			var key := Vector2i(page["x"], page["z"])
			lower = lower.min(key)
			upper = upper.max(key)
		var page_size := float(layout["pageCells"]) * float(world_data["cellSizeM"])
		var span := Vector2(upper) - Vector2(lower) + Vector2.ONE
		camera.far = maxf(camera.far, (span.length() + 1.0) * page_size)
		$Environment.environment.fog_density = 0.00015
	var water_height: Variant = world_data.get("waterM")
	if (water_height is float or water_height is int) and is_finite(float(water_height)):
		terrain.set_shader_parameter("has_water", true)
		terrain.set_shader_parameter("water_level_m", float(water_height))

	var layers: Array[String] = []
	if not palette.is_empty():
		var data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(palette))
		var surfaces: Variant = data.get("surfaces")
		if surfaces is Dictionary:
			var directory := palette.get_base_dir()
			for entry in [["forestFloor", "floor", 3.0], ["cliff", "cliff", 4.0], ["riverbed", "bed", 2.0]]:
				if _bind_surface(terrain, directory, surfaces.get(entry[0]), entry[1], entry[2]):
					layers.append(entry[0])
	print("GAM3_GODOT_SURFACES ", JSON.stringify(layers))
	world.set_ground_material(terrain)
	var creek := ShaderMaterial.new()
	creek.shader = CREEK_SHADER
	creek.set_shader_parameter("flow", animated)
	world.set_water_material(creek)

func _bind_cover(material: ShaderMaterial, cover: Dictionary, prefix: String) -> void:
	if not cover.is_empty():
		material.set_shader_parameter(prefix + "_map", ImageTexture.create_from_image(cover["image"]))
		material.set_shader_parameter(prefix + "_origin_m", cover["originM"])
		material.set_shader_parameter(prefix + "_extent_m", cover["extentM"])
		material.set_shader_parameter("has_" + prefix, true)

func _bind_surface(material: ShaderMaterial, directory: String, source: Variant, slot: String, default_tile: float) -> bool:
	if source == null:
		return false
	if not source is Dictionary:
		push_warning("Invalid ravine surface for %s" % slot)
		return false
	var color := _surface_texture(directory, source.get("color"), false)
	var normal := _surface_texture(directory, source.get("normal"), true)
	var orm := _surface_texture(directory, source.get("orm"), false)
	if color == null or normal == null or orm == null:
		push_warning("Incomplete ravine surface for %s. Using its procedural material." % slot)
		return false
	var tile: Variant = source.get("tileM", default_tile)
	var tile_size := default_tile
	if (tile is float or tile is int) and is_finite(float(tile)) and float(tile) > 0.0:
		tile_size = float(tile)
	material.set_shader_parameter(slot + "_color", color)
	material.set_shader_parameter(slot + "_normal", normal)
	material.set_shader_parameter(slot + "_orm", orm)
	material.set_shader_parameter(slot + "_tile_m", tile_size)
	material.set_shader_parameter(slot + "_has_maps", true)
	return true

func _surface_texture(directory: String, file: Variant, normal: bool) -> Texture2D:
	if not file is String or file.is_empty() or not file.is_relative_path() or file.contains("\\") or file.contains(":"):
		return null
	for part in file.split("/"):
		if part in ["", ".", ".."]:
			return null
	var path := directory.path_join(file)
	if path.begins_with("res://") and ResourceLoader.exists(path, "Texture2D"):
		return load(path) as Texture2D
	if not FileAccess.file_exists(path):
		return null
	var image := Image.load_from_file(path)
	if image == null or image.is_empty():
		return null
	image.generate_mipmaps(normal)
	return ImageTexture.create_from_image(image)

func _argument(args: PackedStringArray, flag: String, fallback: String) -> String:
	var index := args.find(flag)
	return args[index + 1] if index >= 0 and index + 1 < args.size() else fallback

func _select_view(index: int) -> void:
	if index < 0 or index >= views.size():
		return
	var entry: Dictionary = views[index]
	var eye: Array = entry["eye"]
	var target: Array = entry["target"]
	camera.look_at_from_position(Vector3(eye[0], eye[1], eye[2]), Vector3(target[0], target[1], target[2]))

func _unhandled_key_input(event: InputEvent) -> void:
	if not _route_active and event is InputEventKey and event.pressed and not event.echo:
		_select_view(int(event.keycode) - KEY_1)
