shader_type spatial;
render_mode blend_mix, specular_schlick_ggx;

uniform sampler2D scene_depth : hint_depth_texture, filter_nearest, repeat_disable;
uniform vec4 shallow_color : source_color = vec4(0.27, 0.42, 0.33, 1.0);
uniform vec4 deep_color : source_color = vec4(0.063, 0.19, 0.14, 1.0);
uniform vec4 reflection_color : source_color = vec4(0.37, 0.54, 0.60, 1.0);
uniform bool flow = true;

varying vec3 world_position;

void vertex() {
	world_position = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	vec2 p = world_position.xz;
	float phase = flow ? TIME : 1.6;
	float large_wave = dot(p, vec2(0.87, 2.57)) + 0.62 * sin(dot(p, vec2(0.73, 0.37))) - phase * 1.65;
	float cross_wave = dot(p, vec2(-3.1, 1.31)) + 0.54 * sin(dot(p, vec2(0.77, 0.41))) - phase * 1.2;
	float fine_wave = dot(p, vec2(4.17, 6.01)) + 0.81 * sin(dot(p, vec2(1.02, -0.57))) - phase * 2.8;
	float swell = 0.83 + 0.22 * sin(p.x * 0.61 + p.y * 0.21) * cos(p.y * 0.55 - phase * 0.31);
	vec2 slope = vec2(0.043, 0.074) * cos(large_wave) * swell
		+ vec2(-0.057, 0.036) * cos(cross_wave) + vec2(0.028, 0.039) * cos(fine_wave);
	vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));
	NORMAL = normalize(mat3(VIEW_MATRIX) * normal);

	float depth = texture(scene_depth, SCREEN_UV).r;
#if CURRENT_RENDERER == RENDERER_COMPATIBILITY
	vec3 ndc = vec3(SCREEN_UV, depth) * 2.0 - 1.0;
#else
	vec3 ndc = vec3(SCREEN_UV * 2.0 - 1.0, depth);
#endif
	vec4 behind = INV_PROJECTION_MATRIX * vec4(ndc, 1.0);
	// Absorb more light along longer viewing rays through the creek.
	float travel = max(0.0, VERTEX.z - behind.z / behind.w) / max(abs(VIEW.z), 0.1);
	float absorbed = 1.0 - exp(-travel * 0.36);
	float fresnel = pow(1.0 - max(dot(NORMAL, VIEW), 0.0), 4.0);

	ALBEDO = mix(shallow_color.rgb, deep_color.rgb, absorbed);
	ROUGHNESS = mix(0.14, 0.29, pow(0.5 + 0.5 * sin(fine_wave), 2.0));
	SPECULAR = 0.65;
	EMISSION = reflection_color.rgb * fresnel * (0.32 + 0.10 * cos(cross_wave));
	ALPHA = clamp(0.12 + absorbed * 0.57 + fresnel * 0.27, 0.0, 0.96);
}
