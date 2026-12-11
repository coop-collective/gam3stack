#include <metal_stdlib>
using namespace metal;

struct Vertex { packed_float3 position; packed_float2 uv; };
struct Crown { float x, y, z, yaw, scale; };
struct Camera {
    float4x4 viewProjection;
    float cutoff;
    uint frames;
    uint samples;
    float frameWidthM;
    float4 eye;
    float4 center;
    uint hemispheres;
    uint textureRepeat;
};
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
    constexpr sampler repeatBark(coord::normalized, address::repeat,
                                 filter::linear, mip_filter::linear);
    const float4 texel = camera.textureRepeat ? atlas.sample(repeatBark, in.uv) : atlas.sample(sampleAtlas, in.uv);
    if (texel.a < camera.cutoff) discard_fragment();
    return float4(texel.rgb, 1);
}

struct ImpostorIn {
    float4 position [[position]];
    float2 uv0, uv1, uv2;
    uint3 layers [[flat]];
    float3 weights [[flat]];
};

float3 horizontalRight(float3 toEye) {
    const float3 right = float3(toEye.z, 0, -toEye.x);
    const float squaredLength = dot(right, right);
    return squaredLength > 1e-10 ? right * rsqrt(squaredLength) : float3(1, 0, 0);
}

float3 frameDirection(uint2 frame, float last, float hemisphereSign) {
    const float2 oct = float2(frame) * (2 / last) - 1;
    const float x = (oct.x - oct.y) * 0.5;
    const float z = (oct.x + oct.y) * 0.5;
    return normalize(float3(x, hemisphereSign * max(0.0f, 1 - abs(x) - abs(z)), z));
}

float2 frameUV(float3 offset, uint2 frame, float last, float hemisphereSign) {
    const float3 eye = frameDirection(frame, last, hemisphereSign);
    const float3 right = horizontalRight(eye);
    return float2(dot(offset, right), -dot(offset, cross(eye, right))) + 0.5;
}

vertex ImpostorIn impostorVertex(uint index [[vertex_id]], uint id [[instance_id]],
                                 device const Crown *instances [[buffer(1)]],
                                 constant Camera &camera [[buffer(2)]]) {
    const Crown instance = instances[id];
    const float c = cos(instance.yaw), s = sin(instance.yaw);
    const float3 center = camera.center.xyz * instance.scale;
    const float3 pivot = float3(instance.x + c * center.x + s * center.z, instance.y + center.y,
                               instance.z - s * center.x + c * center.z);
    const float3 delta = camera.eye.xyz - pivot;
    const bool lower = delta.y < 0 && camera.hemispheres == 2;
    const float hemisphereSign = lower ? -1 : 1;
    const uint frameOffset = lower ? camera.frames * camera.frames : 0;
    const float elevation = lower ? delta.y : max(0.0f, delta.y);
    const float3 local = float3(c * delta.x - s * delta.z, elevation, s * delta.x + c * delta.z);
    const float3 eye = dot(local, local) > 1e-10 ? normalize(local) : float3(0, 0, 1);
    const float3 right = horizontalRight(eye);
    const float2 corner = float2(float(index & 1), float(index >> 1)) - 0.5;
    const float3 inPlane = right * corner.x + cross(eye, right) * corner.y;
    const float3 p = inPlane * (instance.scale * camera.frameWidthM);
    const float3 world = pivot + float3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
    const float last = float(camera.frames - 1);
    const float2 grid = clamp(0.5 + 0.5 * float2(eye.x + eye.z, eye.z - eye.x) /
                             dot(abs(eye), float3(1)), 0.0f, 1.0f) * last;
    const float4 position = camera.viewProjection * float4(world, 1);
    if (camera.samples == 1) {
        const uint2 frame = uint2(round(grid));
        return {position, frameUV(inPlane, frame, last, hemisphereSign), float2(0), float2(0),
                uint3(frameOffset + frame.y * camera.frames + frame.x, 0, 0), float3(1, 0, 0)};
    }
    // Interpolate across one grid triangle. Each texture slice is projected into its own view basis.
    const uint2 base = min(uint2(grid), uint2(camera.frames - 2));
    const float2 part = grid - float2(base);
    const bool upper = part.x + part.y > 1;
    const uint2 a = upper ? base + 1 : base;
    const uint2 b = base + uint2(1, 0), d = base + uint2(0, 1);
    const float3 weight = upper ? float3(part.x + part.y - 1, 1 - part.y, 1 - part.x) :
                                  float3(1 - part.x - part.y, part.x, part.y);
    return {position, frameUV(inPlane, a, last, hemisphereSign), frameUV(inPlane, b, last, hemisphereSign),
            frameUV(inPlane, d, last, hemisphereSign),
            frameOffset + uint3(a.y * camera.frames + a.x, b.y * camera.frames + b.x, d.y * camera.frames + d.x),
            weight};
}

fragment float4 impostorFragment(ImpostorIn in [[stage_in]], texture2d_array<float> frames [[texture(0)]],
                                 constant Camera &camera [[buffer(0)]]) {
    constexpr sampler sampleFrame(coord::normalized, address::clamp_to_zero,
                                  filter::linear, mip_filter::linear);
    const float4 first = frames.sample(sampleFrame, in.uv0, in.layers.x);
    float4 filtered = first;
    if (camera.samples != 1) {
        const float4 second = frames.sample(sampleFrame, in.uv1, in.layers.y);
        const float4 third = frames.sample(sampleFrame, in.uv2, in.layers.z);
        const float3 visibleWeights = in.weights * float3(first.a, second.a, third.a);
        filtered.a = dot(visibleWeights, float3(1));
        filtered.rgb = (first.rgb * visibleWeights.x + second.rgb * visibleWeights.y +
                        third.rgb * visibleWeights.z) / max(filtered.a, 1e-5);
    }
    if (filtered.a < camera.cutoff) discard_fragment();
    return float4(filtered.rgb, 1);
}
