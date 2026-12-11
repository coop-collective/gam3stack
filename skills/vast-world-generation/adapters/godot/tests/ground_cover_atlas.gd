extends SceneTree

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
	var directory := args[0]
	var atlas := {"file": "cover.r8", "size": 2, "originM": [-8.5, 10.0], "texelM": 4.0}
	var path := directory.path_join("world.json")
	var manifest := {"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 2,
		"terrainMinM": 0, "terrainMaxM": 10, "cells": [
		{"x": 0, "z": 0, "height": "tile.r16", "proxy": "empty.bin", "objects": "empty.bin"}],
		"groundCover": atlas}
	var weights := PackedByteArray([0, 64, 128, 255])
	var data_path := directory.path_join("cover.r8")
	FileAccess.open(data_path, FileAccess.WRITE).store_buffer(weights)
	var world = ClassDB.instantiate("Gam3RavineWorld")
	root.add_child(world)
	if not _load(world, path, manifest):
		_fail("Valid 2x2 atlas was rejected")
		return
	var cover: Dictionary = world.get_ground_cover()
	var image: Image = cover["image"]
	if cover["originM"] != Vector2(-8.5, 10) or cover["extentM"] != 8 or image.get_size() != Vector2i(2, 2):
		_fail("Atlas coordinates or size differ from the descriptor")
		return
	if image.get_format() != Image.FORMAT_R8 or image.get_data().slice(0, 4) != weights or image.get_mipmap_count() != 1:
		_fail("Expected row-major, linear R8 texels with one mip")
		return
	if absi(image.get_data()[4] - 112) > 1:
		_fail("Expected the mip to average all four linear weights")
		return
	for edit in [{"file": "../cover.r8"}, {"file": "missing.r8"}, {"size": 1.5}, {"size": 2049},
			{"texelM": 0}, {"originM": [true, 9]}]:
		manifest["groundCover"] = atlas.merged(edit, true)
		if _load(world, path, manifest) or world.get_ground_cover()["image"] != image:
			_fail("Invalid descriptor replaced the active atlas: %s" % str(edit))
			return
	manifest["groundCover"] = atlas
	for length in [3, 5]:
		var invalid := PackedByteArray()
		invalid.resize(length)
		FileAccess.open(data_path, FileAccess.WRITE).store_buffer(invalid)
		if _load(world, path, manifest) or world.get_ground_cover()["image"] != image:
			_fail("An invalid payload length replaced the active atlas")
			return
	manifest["groundCover"] = atlas.merged({"size": 1}, true)
	FileAccess.open(data_path, FileAccess.WRITE).store_buffer(PackedByteArray([173]))
	if not _load(world, path, manifest) or world.get_ground_cover()["image"].get_data() != PackedByteArray([173]):
		_fail("A one-texel atlas did not preserve its linear weight")
		return
	manifest.erase("groundCover")
	if not _load(world, path, manifest) or not world.get_ground_cover().is_empty():
		_fail("Reloading a legacy manifest retained an atlas")
		return
	var moss := {"file": "moss.r8", "size": 2, "originM": [17.0, -11.5], "texelM": 2.0}
	var moss_path := directory.path_join("moss.r8")
	var moss_weights := PackedByteArray([255, 128, 32, 0])
	FileAccess.open(moss_path, FileAccess.WRITE).store_buffer(moss_weights)
	manifest["groundCover"] = atlas.merged({"size": 1}, true)
	manifest["mossCover"] = moss
	if not _load(world, path, manifest):
		_fail("Could not load independent ground and moss atlases")
		return
	var moss_cover: Dictionary = world.get_moss_cover()
	var moss_image: Image = moss_cover["image"]
	var ground_image: Image = world.get_ground_cover()["image"]
	if moss_cover["originM"] != Vector2(17, -11.5) or moss_cover["extentM"] != 4 or moss_image.get_format() != Image.FORMAT_R8:
		_fail("Moss atlas coordinates or format differ from its descriptor")
		return
	if moss_image.get_data().slice(0, 4) != moss_weights or moss_image.get_mipmap_count() != 1 or ground_image.get_data() != PackedByteArray([173]):
		_fail("Independent moss and meadow samples or moss mip levels differ")
		return
	for invalid in [null, moss.merged({"file": "../moss.r8"}, true), moss.merged({"size": 2049}, true), moss.merged({"size": 1}, true)]:
		manifest["mossCover"] = invalid
		if _load(world, path, manifest) or world.get_moss_cover()["image"] != moss_image or world.get_ground_cover()["image"] != ground_image:
			_fail("An invalid moss descriptor or payload replaced the active pack")
			return
	manifest.erase("groundCover")
	manifest["mossCover"] = moss
	if not _load(world, path, manifest) or not world.get_ground_cover().is_empty() or world.get_moss_cover().is_empty():
		_fail("A standalone moss atlas did not load independently")
		return
	manifest.erase("mossCover")
	if not _load(world, path, manifest) or not world.get_moss_cover().is_empty():
		_fail("Legacy reload retained the moss atlas")
		return
	print("GAM3_GODOT_GROUND_COVER_ATLAS_OK")
	quit()

func _load(world: Node3D, path: String, manifest: Dictionary) -> bool:
	FileAccess.open(path, FileAccess.WRITE).store_string(JSON.stringify(manifest))
	return world.load_manifest(path)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
