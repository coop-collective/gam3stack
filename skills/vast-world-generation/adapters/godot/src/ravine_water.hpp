#pragma once

#include <godot_cpp/classes/array_mesh.hpp>
#include <godot_cpp/classes/material.hpp>
#include <godot_cpp/classes/mesh_instance3d.hpp>
#include <godot_cpp/core/memory.hpp>

#include <array>
#include <vector>

namespace gam3::ravine {

class WaterSurface {
    struct Sample {
        godot::Vector3 bed;
        godot::Vector2 uv;
    };

    float level_m_;
    std::vector<Sample> samples_;

public:
    explicit WaterSurface(float level_m) : level_m_(level_m) {}

    bool empty() const { return samples_.empty(); }

    void add_triangle(const godot::Vector3 &a, const godot::Vector3 &b, const godot::Vector3 &c,
                      const godot::Vector2 &cell_origin, float cell_size) {
        if (a.y >= level_m_ && b.y >= level_m_ && c.y >= level_m_) {
            return;
        }
        const std::array<godot::Vector3, 3> triangle{a, b, c};
        std::array<godot::Vector3, 4> wet;
        std::size_t count = 0;
        for (std::size_t i = 0; i < triangle.size(); ++i) {
            const auto &from = triangle[i];
            const auto &to = triangle[(i + 1) % triangle.size()];
            const bool from_wet = from.y <= level_m_;
            const bool to_wet = to.y <= level_m_;
            if (from_wet) {
                wet[count++] = from;
            }
            if (from_wet == to_wet) {
                continue;
            }
            // Interpolate from wet to dry on both cells sharing an edge.
            const auto &low = from_wet ? from : to;
            const auto &high = from_wet ? to : from;
            if (low.y < level_m_) {
                const auto t = (level_m_ - low.y) / (high.y - low.y);
                wet[count++] = godot::Vector3(low.x + (high.x - low.x) * t, level_m_, low.z + (high.z - low.z) * t);
            }
        }
        for (std::size_t i = 1; i + 1 < count; ++i) {
            for (const auto &bed : {wet[0], wet[i], wet[i + 1]}) {
                samples_.push_back({bed, (godot::Vector2(bed.x, bed.z) - cell_origin) / cell_size});
            }
        }
    }

    void attach(godot::Node3D *root, const godot::Ref<godot::Material> &material) const {
        using namespace godot;
        if (empty()) {
            return;
        }
        PackedVector3Array points, normals;
        PackedVector2Array uv, depth;
        const auto count = static_cast<int64_t>(samples_.size());
        points.resize(count);
        normals.resize(count);
        uv.resize(count);
        depth.resize(count);
        auto *point = points.ptrw();
        auto *normal = normals.ptrw();
        auto *texcoord = uv.ptrw();
        auto *column = depth.ptrw();
        for (const auto &sample : samples_) {
            *point++ = Vector3(sample.bed.x, level_m_ + .015f, sample.bed.z);
            *normal++ = Vector3(0, 1, 0);
            *texcoord++ = sample.uv;
            *column++ = Vector2(level_m_ - sample.bed.y, 0);
        }
        Array arrays;
        arrays.resize(Mesh::ARRAY_MAX);
        arrays[Mesh::ARRAY_VERTEX] = points;
        arrays[Mesh::ARRAY_NORMAL] = normals;
        arrays[Mesh::ARRAY_TEX_UV] = uv;
        arrays[Mesh::ARRAY_TEX_UV2] = depth;
        Ref<ArrayMesh> mesh;
        mesh.instantiate();
        mesh->add_surface_from_arrays(Mesh::PRIMITIVE_TRIANGLES, arrays);
        auto *surface = memnew(MeshInstance3D);
        surface->set_name("Water");
        surface->set_mesh(mesh);
        surface->set_material_override(material);
        surface->set_cast_shadows_setting(GeometryInstance3D::SHADOW_CASTING_SETTING_OFF);
        root->add_child(surface);
    }
};

} // namespace gam3::ravine
