extends RefCounted

# Runtime GLB imports can select a mip filter without supplying mip levels.
static func prepare(palette: Array, preserve_coverage: bool) -> int:
	var prepared := 0
	for entry in palette:
		var mesh := entry as Mesh
		if mesh == null:
			continue
		for surface in mesh.get_surface_count():
			var material := mesh.surface_get_material(surface) as BaseMaterial3D
			if material == null or material.transparency != BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR:
				continue
			if material.albedo_texture == null or material.albedo_color.a <= 0.0:
				continue
			var cutoff := material.alpha_scissor_threshold / material.albedo_color.a if preserve_coverage else 0.0
			var image := _mipmapped(material.albedo_texture.get_image(), cutoff)
			if image != null:
				material.albedo_texture = ImageTexture.create_from_image(image)
				material.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS
				prepared += 1
	return prepared

static func _mipmapped(image: Image, cutoff: float) -> Image:
	if image == null or image.is_empty() or image.has_mipmaps():
		return null
	if image.is_compressed() and image.decompress() != OK:
		return null
	image.convert(Image.FORMAT_RGBA8)
	image.fix_alpha_edges()
	if image.generate_mipmaps() != OK:
		return null
	if cutoff <= 0.0 or cutoff > 1.0:
		return image

	var bytes := image.get_data()
	var width := image.get_width()
	var height := image.get_height()
	var base_pixels := width * height
	var alpha_cut := ceili(cutoff * 255.0)
	var passing := 0
	for i in range(3, base_pixels * 4, 4):
		if bytes[i] >= alpha_cut:
			passing += 1
	if passing == 0 or passing == base_pixels:
		return image
	var coverage := float(passing) / base_pixels
	var histogram := PackedInt32Array()
	histogram.resize(256)
	for level in range(1, image.get_mipmap_count() + 1):
		width = maxi(1, width >> 1)
		height = maxi(1, height >> 1)
		var pixels := width * height
		var offset := image.get_mipmap_offset(level)
		var end := offset + pixels * 4
		histogram.fill(0)
		for i in range(offset + 3, end, 4):
			histogram[bytes[i]] += 1
		var scale := _coverage_scale(histogram, alpha_cut, coverage * pixels)
		# A tiny mip cannot represent the same fraction of covered texels.
		scale = lerpf(1.0, scale, minf(float(pixels) / 64.0, 1.0))
		for i in range(offset + 3, end, 4):
			bytes[i] = clampi(roundi(bytes[i] * scale), 0, 255)
	return Image.create_from_data(image.get_width(), image.get_height(), true, Image.FORMAT_RGBA8, bytes)

static func _coverage_scale(histogram: PackedInt32Array, cutoff: int, target: float) -> float:
	var passing := 0
	for alpha in range(255, 0, -1):
		var expanded := passing + histogram[alpha]
		if expanded >= target:
			var edge := alpha if expanded - target <= target - passing else alpha + 1
			return clampf((cutoff - 0.49) / edge, 0.7, 2.0)
		passing = expanded
	return 2.0
