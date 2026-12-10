extends Node3D

@onready var world = $World
@onready var camera: Camera3D = $Camera3D

var views: Array

func _ready() -> void:
	var args := OS.get_cmdline_user_args()
	var manifest := _argument(args, "--manifest", "res://ravine/world.json")
	var palette := _argument(args, "--palette", "")
	var capture := _argument(args, "--capture", "")
	if not capture.is_empty():
		if DisplayServer.get_name() == "headless":
			push_error("Capturing a Godot frame requires a graphics backend")
			get_tree().quit(1)
			return
		RenderingServer.render_loop_enabled = false
	if not palette.is_empty() and not world.load_palette(palette):
		get_tree().quit(1)
		return
	if not world.load_manifest(manifest):
		get_tree().quit(1)
		return
	views = world.get_views()
	if views.is_empty():
		camera.look_at_from_position(Vector3(64, 65, -32), Vector3(0, 20, 65))
	else:
		_select_view(_argument(args, "--view", "0").to_int())
	var stats: Dictionary = await world.stream_settled
	print("GAM3_GODOT_RAVINE ", JSON.stringify(stats))
	if int(stats["terrain_cells"]) == 0 or int(stats["failed_cells"]) != 0:
		get_tree().quit(1)
		return
	if not capture.is_empty():
		RenderingServer.render_loop_enabled = true
		await RenderingServer.frame_post_draw
		var status := get_viewport().get_texture().get_image().save_png(capture)
		get_tree().quit(0 if status == OK else 1)
	elif args.has("--quit-ready"):
		get_tree().quit()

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
	if event is InputEventKey and event.pressed and not event.echo:
		_select_view(int(event.keycode) - KEY_1)
