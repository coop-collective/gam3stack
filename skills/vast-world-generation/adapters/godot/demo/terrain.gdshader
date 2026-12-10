shader_type spatial;
render_mode diffuse_burley;

uniform sampler2D floor_color : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D floor_normal : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D floor_orm : filter_linear_mipmap, repeat_enable;
uniform sampler2D cliff_color : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D cliff_normal : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D cliff_orm : filter_linear_mipmap, repeat_enable;
uniform sampler2D bed_color : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D bed_normal : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D bed_orm : filter_linear_mipmap, repeat_enable;
uniform bool floor_has_maps = false;
uniform bool cliff_has_maps = false;
uniform bool bed_has_maps = false;
uniform float floor_tile_m = 3.0;
uniform float cliff_tile_m = 4.0;
uniform float bed_tile_m = 2.0;
uniform float water_level_m = -0.8;
uniform bool has_water = false;
uniform bool has_cover = false;
uniform sampler2D cover_map : filter_linear_mipmap, repeat_disable;
uniform vec2 cover_origin_m;
uniform float cover_extent_m = 1.0;
uniform bool has_moss_cover = false;
uniform sampler2D moss_cover_map : filter_linear_mipmap, repeat_disable;
uniform vec2 moss_cover_origin_m;
uniform float moss_cover_extent_m = 1.0;

varying vec3 world_position;
varying vec3 world_normal;
varying float pack_height_m;

void vertex() {
	world_position = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	world_normal = MODEL_NORMAL_MATRIX * NORMAL;
	pack_height_m = VERTEX.y;
}

float hash_tile(vec2 p) {
	vec3 h = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
	h += dot(h, h.yzx + 33.33);
	return fract((h.x + h.y) * h.z);
}

float value_noise(vec2 p) {
	vec2 cell = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash_tile(cell), hash_tile(cell + vec2(1, 0)), f.x),
		mix(hash_tile(cell + vec2(0, 1)), hash_tile(cell + vec2(1, 1)), f.x), f.y);
}

vec3 triplanar(sampler2D surface, vec3 p, vec3 w) {
	return texture(surface, p.zy).rgb * w.x
		+ texture(surface, p.xz).rgb * w.y
		+ texture(surface, p.xy).rgb * w.z;
}

vec3 triplanar_bump(sampler2D surface, vec3 p, vec3 w) {
	vec2 x = texture(surface, p.zy).rg * 2.0 - 1.0;
	vec2 y = texture(surface, p.xz).rg * 2.0 - 1.0;
	vec2 z = texture(surface, p.xy).rg * 2.0 - 1.0;
	return vec3(0.0, x.y, x.x) * w.x + vec3(y.x, 0.0, y.y) * w.y + vec3(z.x, z.y, 0.0) * w.z;
}

// Compatibility expects sRGB fragment albedo; Forward+ and Mobile expect linear albedo.
vec3 cover_linear(vec3 c) {
	return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

vec3 cover_srgb(vec3 c) {
	return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void fragment() {
	vec3 p = world_position;
	vec3 n = normalize(world_normal);
	vec3 projection = pow(abs(n), vec3(4.0));
	projection /= projection.x + projection.y + projection.z;

	float regime = value_noise(p.xz * 0.11);
	float grain = value_noise(p.xz * 2.2 + p.y * vec2(0.6, 1.2));
	float mineral = value_noise(vec2(dot(p.xz, vec2(0.41, 0.25)), p.y * 1.9));
	float height_above_water = p.y - water_level_m;
	float bank = has_water ? 1.0 - smoothstep(0.10, 1.45, height_above_water + (regime - 0.5) * 0.60) : 0.0;
	float cliff = smoothstep(0.20, 0.65, 1.0 - n.y + (regime - 0.5) * 0.24) * (1.0 - bank);
	float forest = 1.0 - bank - cliff;

	vec3 floor_rgb = mix(vec3(0.13, 0.105, 0.061), vec3(0.27, 0.32, 0.13), 0.72 * regime + 0.28 * grain);
	vec3 cliff_rgb = mix(vec3(0.22, 0.21, 0.17), vec3(0.46, 0.43, 0.36), 0.65 * mineral + 0.35 * grain);
	vec3 bed_rgb = mix(vec3(0.18, 0.16, 0.12), vec3(0.47, 0.40, 0.28), grain);
	vec3 floor_properties = vec3(1.0, 0.88, 0.0);
	vec3 cliff_properties = vec3(1.0, 0.78, 0.0);
	vec3 bed_properties = vec3(1.0, 0.68, 0.0);
	vec3 bump = vec3(0.0);
	if (floor_has_maps && forest > 0.01) {
		vec3 uv = p / floor_tile_m;
		floor_rgb = triplanar(floor_color, uv, projection);
		floor_properties = triplanar(floor_orm, uv, projection);
		bump += triplanar_bump(floor_normal, uv, projection) * forest;
	}
	if (cliff_has_maps && cliff > 0.01) {
		vec3 uv = p / cliff_tile_m;
		cliff_rgb = triplanar(cliff_color, uv, projection);
		cliff_properties = triplanar(cliff_orm, uv, projection);
		bump += triplanar_bump(cliff_normal, uv, projection) * cliff;
	}
	if (bed_has_maps && bank > 0.01) {
		vec3 uv = p / bed_tile_m;
		bed_rgb = triplanar(bed_color, uv, projection);
		bed_properties = triplanar(bed_orm, uv, projection);
		bump += triplanar_bump(bed_normal, uv, projection) * bank;
	}

	vec3 properties = forest * floor_properties + cliff * cliff_properties + bank * bed_properties;
	float wetness = has_water ? 1.0 - smoothstep(-0.85, 0.6, height_above_water) : 0.0;
	float moss_noise = value_noise(p.xz * 0.58 + p.y * vec2(-0.39, 0.53));
	float moss = smoothstep(0.48, 0.72, 0.56 * moss_noise + 0.30 * regime + 0.14 * grain)
		* smoothstep(0.12, 0.66, n.y) * (1.0 - bank) * 0.68;
	vec3 surface = forest * floor_rgb + cliff * cliff_rgb + bank * bed_rgb;
	vec3 moss_rgb = mix(vec3(0.12, 0.17, 0.065), vec3(0.30, 0.34, 0.14), grain);
	// Project the three texture slopes onto the terrain's tangent plane.
	bump -= n * dot(n, bump);
	NORMAL = normalize(mat3(VIEW_MATRIX) * (n + bump * 0.55));
	ALBEDO = mix(surface, moss_rgb, moss) * mix(0.74, 1.15, regime) * mix(1.0, 0.64, wetness);
	if (has_cover) {
		// All three terrain tiers store pack XZ * 0.25 in UV, independent of node transforms.
		vec2 cover_uv = clamp((UV * 4.0 - cover_origin_m) / cover_extent_m, vec2(0.0), vec2(1.0));
		float dry = has_water ? smoothstep(0.04, 0.85, pack_height_m - water_level_m) : 1.0;
		float weight = 0.80 * texture(cover_map, cover_uv).r * smoothstep(0.30, 0.68, n.y) * dry;
		if (weight > 0.0) {
			vec3 base = OUTPUT_IS_SRGB ? cover_linear(ALBEDO) : ALBEDO;
			float detail = clamp(dot(base, vec3(0.2126, 0.7152, 0.0722)) / 0.19, 0.53, 1.5);
			vec3 meadow = mix(vec3(0.052, 0.105, 0.027), vec3(0.13, 0.20, 0.067), grain);
			vec3 covered = mix(base, meadow * detail, weight);
			ALBEDO = OUTPUT_IS_SRGB ? cover_srgb(covered) : covered;
		}
	}
	if (has_moss_cover) {
		vec2 moss_uv = clamp((UV * 4.0 - moss_cover_origin_m) / moss_cover_extent_m, vec2(0.0), vec2(1.0));
		float slope = 1.0 - n.y;
		float weight = 0.85 * texture(moss_cover_map, moss_uv).r * smoothstep(0.35, 0.72, slope);
		if (weight > 0.0) {
			vec3 base = OUTPUT_IS_SRGB ? cover_linear(ALBEDO) : ALBEDO;
			vec3 tinted = base * vec3(0.39, 0.60, 0.26) + vec3(0.018, 0.035, 0.008);
			vec3 covered = mix(base, tinted, weight);
			ALBEDO = OUTPUT_IS_SRGB ? cover_srgb(covered) : covered;
		}
	}
	AO = mix(0.7, 1.0, properties.r);
	ROUGHNESS = clamp(properties.g, 0.35, 1.0) * mix(1.0, 0.67, wetness);
	METALLIC = properties.b;
	SPECULAR = 0.32;
}
