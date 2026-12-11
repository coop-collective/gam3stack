extends SceneTree

const PREFIX := "GAM3_RAVINE_ROUTE "

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var args := OS.get_cmdline_user_args()
	if args.size() != 1 or not DirAccess.dir_exists_absolute(args[0]):
		_fail("Pass a private fixture directory after --")
		return
	var directory: String = args[0]
	var manifest := directory.path_join("world.json")
	var route_path := directory.path_join("route.json")
	_write_fixture(directory, manifest)
	var cold = ClassDB.instantiate("Gam3RavineWorld")
	root.add_child(cold)
	if not cold.load_manifest(manifest) or cold.get_observer_terrain(Vector3(64, 20, 64)) != {"checked": 1, "missing": 1}:
		_fail("A manifest cell with no published terrain must register as missing")
		return
	cold.free()
	var sha := FileAccess.get_sha256(manifest)
	var creek := {"id": "creek", "eye": [64, 20, 64], "target": [64, 10, 32]}
	var same_cell := {"id": "same-cell", "travelFrames": 3, "eye": [85, 20, 64], "target": [85, 10, 64]}
	var outside := {"id": "outside", "eye": [10240, 20, 64], "target": [64, 10, 64]}
	var back := creek.duplicate()
	back["id"] = "return"
	var route := {
		"format": "gam3-ravine-route-v1", "packSha256": "f".repeat(64), "manifestSha256": sha,
		"stops": [creek, same_cell, outside, back],
	}
	var run := _run_preview(manifest, route_path, route)
	if run["exit"] != 0 or run["results"].size() != 1:
		_fail("Expected one successful preview route: %s" % run["output"])
		return
	var result: Dictionary = run["results"][0]
	if result["format"] != "gam3-ravine-route-result-v1" or result["engine"] != "godot" \
			or result["renderer"] != "headless" or result["rendered"] or result["packSha256"] != route["packSha256"]:
		_fail("Unexpected headless route metadata: %s" % result)
		return
	var stops: Array = result["stops"]
	if stops.size() != route["stops"].size():
		_fail("The route did not report every stop")
		return
	for index in range(stops.size()):
		var stop: Dictionary = stops[index]
		var resident := int(index != 2)
		if stop["id"] != route["stops"][index]["id"] or stop["fine"] != resident or stop["medium"] != resident \
				or stop["horizon"] != 0 or stop["close"] != 0 or stop["fineInstances"] != resident * 2 \
				or stop["mediumInstances"] != resident or stop["frameMs"].size() != 8 \
				or stop["observerTerrain"]["checked"] != resident or stop["observerTerrain"]["missing"] != 0:
			_fail("Wrong settled ownership or sample count at stop %d: %s" % [index, stop])
			return

	var travel_coverage: Dictionary = stops[1]["travel"]["observerTerrain"]
	if travel_coverage["checked"] != 3 or travel_coverage["missing"] != 0:
		_fail("Travel must accumulate the three camera-neighborhood checks")
		return

	route["manifestSha256"] = "0".repeat(64)
	if not _check_failure(_run_preview(manifest, route_path, route), "manifestSha256 differs"):
		return
	route["manifestSha256"] = sha
	route["sampleFrames"] = 2.5
	if not _check_failure(_run_preview(manifest, route_path, route), "sampleFrames must be an integer"):
		return
	route["sampleFrames"] = 1
	route["stops"] = [creek]
	run = _run_preview(manifest, route_path, route)
	if run["exit"] != 0 or run["results"].size() != 1 or run["results"][0]["stops"][0]["frameMs"].size() != 1:
		_fail("The route did not honor its custom frame count: %s" % run["output"])
		return
	route["stops"] = [{"id": "outside", "eye": creek["eye"], "target": creek["target"]}]
	if not _check_failure(_run_preview(manifest, route_path, route), "outside stop retained terrain cells"):
		return
	route["stops"] = [creek]
	FileAccess.open(directory.path_join("fine.bin"), FileAccess.WRITE).store_8(0)
	if not _check_failure(_run_preview(manifest, route_path, route), "failed native streams"):
		return
	print("GAM3_GODOT_ROUTE_SMOKE")
	quit()

func _run_preview(manifest: String, route_path: String, route: Dictionary) -> Dictionary:
	FileAccess.open(route_path, FileAccess.WRITE).store_string(JSON.stringify(route))
	var output: Array = []
	var exit := OS.execute(OS.get_executable_path(), ["--headless", "--path", ProjectSettings.globalize_path("res://"),
		"--log-file", route_path.get_base_dir().path_join("preview.log"),
		"--", "--manifest", manifest, "--route", route_path], output, true)
	var results: Array = []
	var log_text: String = output[0]
	for line in log_text.split("\n"):
		if line.begins_with(PREFIX):
			results.append(JSON.parse_string(line.trim_prefix(PREFIX)))
	return {"exit": exit, "results": results, "output": log_text}

func _check_failure(run: Dictionary, message: String) -> bool:
	if run["exit"] != 0 and run["results"].is_empty() and run["output"].contains(message):
		return true
	_fail("Expected preview failure containing '%s': %s" % [message, run["output"]])
	return false

func _write_fixture(directory: String, manifest: String) -> void:
	FileAccess.open(directory.path_join("height.bin"), FileAccess.WRITE).store_64(0)
	var instances := FileAccess.open(directory.path_join("fine.bin"), FileAccess.WRITE)
	_write_placement(instances, 48.0, 0)
	_write_placement(instances, 64.0, 3)
	instances.close()
	var proxy := FileAccess.open(directory.path_join("proxy.bin"), FileAccess.WRITE)
	_write_placement(proxy, 48.0, 6)
	proxy.close()
	FileAccess.open(manifest, FileAccess.WRITE).store_string(JSON.stringify({
		"format": "gam3-ravine-v1", "cellSizeM": 128, "heightGridSize": 2,
		"terrainMinM": 0, "terrainMaxM": 256, "cells": [
			{"x": 0, "z": 0, "height": "height.bin", "objects": "fine.bin", "proxy": "proxy.bin"},
			{"x": 2, "z": 0, "height": "height.bin", "objects": "fine.bin", "proxy": "proxy.bin"},
		],
	}))

func _write_placement(file: FileAccess, x: float, palette: int) -> void:
	for value in [x, 0.0, 64.0, 0.0, 1.0]:
		file.store_float(value)
	file.store_32(palette)

func _fail(message: String) -> void:
	push_error(message)
	quit(1)
