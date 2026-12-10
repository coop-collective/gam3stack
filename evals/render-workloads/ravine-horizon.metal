#include <metal_stdlib>
using namespace metal;

struct Vertex { packed_float3 position; packed_float2 uv; };
struct Crown { float x, y, z, yaw, scale; };
struct Camera { float4x4 viewProjection; float cutoff; };
struct FragmentIn { float4 position [[position]]; float2 uv; };

vertex float4 terrainVertex(uint index [[vertex_id]], device const packed_float3 *points [[buffer(0)]],
                            constant Camera &camera [[buffer(2)]]) {
    return camera.viewProjection * float4(float3(points[index]), 1);
}

fragment float4 terrainFragment() {
    return float4(0.19, 0.21, 0.16, 0);
}

vertex FragmentIn crownVertex(uint index [[vertex_id]], uint id [[instance_id]],
                              device const Vertex *vertices [[buffer(0)]],
                              device const Crown *instances [[buffer(1)]],
                              constant Camera &camera [[buffer(2)]]) {
    const Crown instance = instances[id];
    const float3 p = float3(vertices[index].position) * instance.scale;
    const float c = cos(instance.yaw), s = sin(instance.yaw);
    const float3 world = float3(instance.x + c * p.x + s * p.z, instance.y + p.y,
                                instance.z - s * p.x + c * p.z);
    return { camera.viewProjection * float4(world, 1), float2(vertices[index].uv) };
}

fragment float4 crownFragment(FragmentIn in [[stage_in]], texture2d<float> atlas [[texture(0)]],
                              constant Camera &camera [[buffer(0)]]) {
    constexpr sampler sampleAtlas(coord::normalized, address::clamp_to_edge,
                                  filter::linear, mip_filter::linear);
    const float4 texel = atlas.sample(sampleAtlas, in.uv);
    if (texel.a < camera.cutoff) discard_fragment();
    return float4(texel.rgb, 1);
}
