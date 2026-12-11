extends RefCounted

const SETTLE_LIMIT_USEC := 120 * 1000 * 1000
const MAX_TRAVEL_FRAMES := 4096

static func load_file(path: String, manifest: String) -> Dictionary:
	var file := FileAccess.open(path, FileAccess.READ) if not path.is_empty() else null
	if file == null:
		return _fail("--route requires a readable route JSON file")
	var data: Variant = JSON.parse_string(file.get_as_text())
	if not data is Dictionary or data.get("format") != "gam3-ravine-route-v1":
		return _fail("expected a gam3-ravine-route-v1 object")
	var pack_sha: Variant = data.get("packSha256")
	if not _is_sha256(pack_sha):
		return _fail("packSha256 must contain 64 hexadecimal digits")
	if data.has("manifestSha256"):
		var manifest_sha: Variant = data["manifestSha256"]
		if not _is_sha256(manifest_sha) or FileAccess.get_sha256(manifest) != manifest_sha:
			return _fail("manifestSha256 differs from the supplied world manifest")

	var sample_frames: Variant = data.get("sampleFrames", 8)
	if not _is_finite_number(sample_frames) or sample_frames < 1 or sample_frames > 120 \
			or floorf(sample_frames) != sample_frames:
		return _fail("sampleFrames must be an integer from 1 to 120")
	var stops: Variant = data.get("stops")
	if not stops is Array or stops.is_empty():
		return _fail("stops must be a nonempty array")

	var validated: Array[Dictionary] = []
	var ids := {}
	for stop in stops:
		if not stop is Dictionary or not stop.get("id") is String or stop["id"].is_empty():
			return _fail("stop %d requires a nonempty string id" % (validated.size() + 1))
		var id: String = stop["id"]
		if ids.has(id):
			return _fail("duplicate stop id %s" % id)
		var eye := _camera_position(stop.get("eye"))
		var target := _camera_position(stop.get("target"))
		var travel_frames: Variant = stop.get("travelFrames", 0)
		if not _is_finite_number(travel_frames) or travel_frames < 0 or travel_frames > MAX_TRAVEL_FRAMES \
				or floorf(travel_frames) != travel_frames or (validated.is_empty() and travel_frames != 0):
			return _fail("stop %s has invalid travelFrames" % id)
		var direction := target - eye
		if not direction.is_finite() or direction.is_zero_approx():
			return _fail("stop %s requires distinct, finite eye and target vectors" % id)
		ids[id] = true
		validated.append({"id": id, "eye": eye, "target": target, "travelFrames": int(travel_frames)})
	return {"packSha256": pack_sha, "sampleFrames": int(sample_frames), "stops": validated}

static func run(world: Node3D, camera: Camera3D, route: Dictionary, foliage_aa: String) -> Dictionary:
	var results: Array[Dictionary] = []
	var from_eye := Vector3.ZERO
	for stop in route["stops"]:
		var travel := {}
		if stop.get("travelFrames", 0) > 0:
			travel = await _run_travel(world, camera, from_eye, stop)
			if travel.is_empty():
				return {}
		var result := await _run_stop(world, camera, stop, route["sampleFrames"])
		if result.is_empty():
			return {}
		if not travel.is_empty():
			result["travel"] = travel
		results.append(result)
		from_eye = stop["eye"]
	var rendered := DisplayServer.get_name() != "headless"
	var size := camera.get_viewport().get_visible_rect().size
	return {
		"format": "gam3-ravine-route-result-v1",
		"engine": "godot",
		"renderer": RenderingServer.get_current_rendering_method() if rendered else "headless",
		"rendered": rendered,
		"renderDevice": RenderingServer.get_video_adapter_name() if rendered else "",
		"viewport": [int(size.x), int(size.y)] if rendered else null,
		"settings": {
			"grassBatches": "microcell" if world.get_fine_grass_microcells() else "cell",
			"shrubBatches": "quadrant" if world.get_fine_shrub_quadrants() else "cell",
			"fineRadius": world.get_fine_radius(),
			"viewRadius": world.get_view_radius(),
			"horizonRadius": world.get_horizon_radius(),
			"closeFoliage": world.get_close_foliage_enabled(),
			"foliageAA": foliage_aa,
		},
		"packSha256": route["packSha256"],
		"stops": results,
	}

static func _look_at(camera: Camera3D, eye: Vector3, target: Vector3) -> void:
	var direction := (target - eye).normalized()
	var up := Vector3.FORWARD if absf(direction.dot(Vector3.UP)) > 0.999 else Vector3.UP
	camera.look_at_from_position(eye, target, up)

static func _run_travel(world: Node3D, camera: Camera3D, from_eye: Vector3, stop: Dictionary) -> Dictionary:
	var tree := world.get_tree()
	var count: int = stop["travelFrames"]
	var destination: Vector3 = stop["eye"]
	var direction: Vector3 = stop["target"] - destination
	var frame_ms: Array[float] = []
	var min_terrain := 1 << 62
	var max_terrain := 0
	var pending_frames := 0
	var checked := 0
	var missing := 0
	var previous_tick := Time.get_ticks_usec()
	for frame in range(1, count + 1):
		var eye := destination if frame == count else from_eye.lerp(destination, float(frame) / count)
		_look_at(camera, eye, eye + direction)
		# The next process_frame follows a native streaming update at this pose.
		await tree.process_frame
		var tick := Time.get_ticks_usec()
		frame_ms.append((tick - previous_tick) / 1000.0)
		previous_tick = tick
		var stats: Dictionary = world.get_stats()
		if stats["failed_cells"] != 0 or stats["failed_horizon_pages"] != 0:
			return _fail("stop %s failed to stream during flight" % stop["id"])
		var coverage: Dictionary = world.get_observer_terrain(camera.global_position)
		checked += int(coverage["checked"])
		missing += int(coverage["missing"])
		var terrain: int = stats["fine_cells"] + stats["proxy_cells"] + stats["horizon_visible_cells"]
		min_terrain = mini(min_terrain, terrain)
		max_terrain = maxi(max_terrain, terrain)
		if stats["pending"]:
			pending_frames += 1
	return {"frameMs": frame_ms, "minTerrain": min_terrain, "maxTerrain": max_terrain, "pendingFrames": pending_frames,
		"observerTerrain": {"checked": checked, "missing": missing}}

static func _run_stop(world: Node3D, camera: Camera3D, stop: Dictionary, sample_frames: int) -> Dictionary:
	var tree := world.get_tree()
	var settled: Array[Dictionary] = []
	var started := Time.get_ticks_usec()
	var on_settled := func(stats: Dictionary) -> void:
		settled.append({"stats": stats, "time": Time.get_ticks_usec()})
	world.stream_settled.connect(on_settled, Object.CONNECT_ONE_SHOT)
	_look_at(camera, stop["eye"], stop["target"])
	# Refresh the settled edge even when the next camera is still in the same tile.
	world.set_view_radius(world.get_view_radius())
	while settled.is_empty():
		if Time.get_ticks_usec() - started >= SETTLE_LIMIT_USEC:
			world.stream_settled.disconnect(on_settled)
			return _fail("stop %s exceeded the streaming deadline" % stop["id"])
		await tree.process_frame
	var settle_usec := int(settled[0]["time"]) - started
	if settle_usec >= SETTLE_LIMIT_USEC:
		return _fail("stop %s exceeded the streaming deadline" % stop["id"])
	var stats: Dictionary = settled[0]["stats"]
	if stats["pending"] or stats["failed_cells"] != 0 or stats["failed_horizon_pages"] != 0:
		return _fail("stop %s has pending or failed native streams: %s" % [stop["id"], stats])
	if stop["id"] == "outside" and (stats["terrain_cells"] != 0 or stats["horizon_pages"] != 0):
		return _fail("the outside stop retained terrain cells or horizon pages")

	# process_frame fires before _process. Align to it before timing a whole frame.
	var frame_ms: Array[float] = []
	var previous_tick := Time.get_ticks_usec()
	for frame in range(sample_frames):
		await tree.process_frame
		var tick := Time.get_ticks_usec()
		frame_ms.append((tick - previous_tick) / 1000.0)
		previous_tick = tick
	if world.get_stats() != stats:
		return _fail("native stream counters changed while sampling stop %s" % stop["id"])
	var result := {
		"id": stop["id"],
		"fine": stats["fine_cells"],
		"medium": stats["proxy_cells"],
		"horizon": stats["horizon_visible_cells"],
		"close": stats["close_instances"],
		"fineGrassBatches": stats["fine_grass_batches"],
		"fineGrassInstances": stats["fine_grass_instances"],
		"fineInstances": stats["visible_fine_instances"],
		"mediumInstances": stats["visible_proxy_instances"],
		"horizonInstances": stats["horizon_instances"],
		"horizonPages": stats["horizon_pages"],
		"skylinePages": stats["skyline_pages"],
		"observerTerrain": world.get_observer_terrain(camera.global_position),
		"settleMs": settle_usec / 1000.0,
		"frameMs": frame_ms,
	}
	if stats.has("skyline_stands"):
		result["skylineStands"] = stats["skyline_stands"]
	return result

static func _camera_position(value: Variant) -> Vector3:
	if not value is Array or value.size() != 3:
		return Vector3.INF
	for coordinate in value:
		if not _is_finite_number(coordinate):
			return Vector3.INF
	return Vector3(value[0], value[1], value[2])

static func _is_finite_number(value: Variant) -> bool:
	return (value is float or value is int) and is_finite(float(value))

static func _is_sha256(value: Variant) -> bool:
	if not value is String or value.length() != 64:
		return false
	for digit in value:
		if not "0123456789abcdef".contains(digit):
			return false
	return true

static func _fail(message: String) -> Dictionary:
	push_error("Ravine route: " + message)
	return {}
