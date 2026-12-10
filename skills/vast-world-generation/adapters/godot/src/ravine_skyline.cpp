#include "ravine_world.hpp"

#include <godot_cpp/classes/file_access.hpp>

#include <algorithm>
#include <bitset>

using namespace godot;

bool Gam3RavineWorld::read_skyline(const String &path, const HorizonLayout &horizon, float cell_size,
                                   float minimum, float maximum, std::map<Key, Array> &pages) {
    const Ref<FileAccess> file = FileAccess::open(path, FileAccess::READ);
    if (file.is_null()) {
        return false;
    }
    const PackedByteArray header = file->get_buffer(8);
    if (header.size() != 8 || std::memcmp(header.ptr(), "G3S1", 4) != 0 ||
        gam3::ravine::read_u32(header.ptr() + 4) != horizon.pages.size()) {
        return false;
    }

    const auto page_size = cell_size * gam3::ravine::horizon_page_cells;
    for (std::size_t page = 0; page < horizon.pages.size(); ++page) {
        const PackedByteArray descriptor = file->get_buffer(12);
        if (descriptor.size() != 12) {
            return false;
        }
        const auto *d = descriptor.ptr();
        const Key key{gam3::ravine::read_i32(d), gam3::ravine::read_i32(d + 4)};
        const int nv = gam3::ravine::read_u16(d + 8);
        const int ni = gam3::ravine::read_u16(d + 10);
        const auto expected = horizon.pages.find(key);
        if (expected == horizon.pages.end() || pages.count(key) || nv < 3 || nv > 2048 ||
            ni < 3 || ni > 8192 || ni % 3) {
            return false;
        }
        const int length = nv * 6 + ni * 2;
        const PackedByteArray bytes = file->get_buffer(length);
        if (bytes.size() != length) {
            return false;
        }
        PackedVector3Array positions, normals;
        PackedVector2Array uv;
        PackedColorArray colors;
        PackedInt32Array indices;
        positions.resize(nv);
        normals.resize(nv);
        uv.resize(nv);
        colors.resize(nv);
        indices.resize(ni);
        const auto &bounds = expected->second;
        // Even page coordinates span 257 distinct positions on each axis.
        constexpr unsigned axis = 257;
        std::bitset<axis * axis> occupied;
        const auto *p = bytes.ptr();
        for (int i = 0; i < nv; ++i, p += 6) {
            const unsigned x = gam3::ravine::read_u16(p), z = gam3::ravine::read_u16(p + 2);
            if (x > 512 || z > 512 || ((x | z) & 1) ||
                x < bounds.lower.x * cell_size || x > bounds.upper.x * cell_size ||
                z < bounds.lower.y * cell_size || z > bounds.upper.y * cell_size) {
                return false;
            }
            const unsigned position = (z / 2) * axis + x / 2;
            if (occupied.test(position)) {
                return false;
            }
            occupied.set(position);
            const float h = minimum + (maximum - minimum) * (gam3::ravine::read_u16(p + 4) / 65535.0f);
            positions.set(i, Vector3(x, h, z));
            uv.set(i, Vector2(key.x * page_size + x, key.z * page_size + z) * .25f);
        }
        for (int i = 0; i < ni; i += 3, p += 6) {
            const int a = gam3::ravine::read_u16(p), b = gam3::ravine::read_u16(p + 2),
                      c = gam3::ravine::read_u16(p + 4);
            if (a >= nv || b >= nv || c >= nv) {
                return false;
            }
            const Vector3 normal = (positions[b] - positions[a]).cross(positions[c] - positions[a]);
            if (normal.y <= 0) {
                return false;
            }
            // G3S1 is upward right-handed. Godot's clockwise top faces reverse the triangle.
            indices.set(i, a);
            indices.set(i + 1, c);
            indices.set(i + 2, b);
            for (int index : {a, b, c}) {
                normals.set(index, normals[index] + normal);
            }
        }
        for (int i = 0; i < nv; ++i) {
            const Vector3 n = normals[i].normalized();
            normals.set(i, n);
            const float steep = std::clamp((.85f - static_cast<float>(n.y)) * 2.2f, 0.0f, 1.0f);
            colors.set(i, Color(.27f, .33f, .20f).lerp(Color(.40f, .36f, .29f), steep));
        }
        Array arrays;
        arrays.resize(Mesh::ARRAY_MAX);
        arrays[Mesh::ARRAY_VERTEX] = positions;
        arrays[Mesh::ARRAY_NORMAL] = normals;
        arrays[Mesh::ARRAY_TEX_UV] = uv;
        arrays[Mesh::ARRAY_COLOR] = colors;
        arrays[Mesh::ARRAY_INDEX] = indices;
        pages.emplace(key, std::move(arrays));
    }
    return file->get_position() == file->get_length();
}

void Gam3RavineWorld::install_skyline(const std::map<Key, Array> &pages) {
    for (const auto &[key, node] : skyline_) {
        remove_child(node);
        node->queue_free();
    }
    skyline_.clear();
    visible_skyline_pages_ = 0;
    const float width = cell_size_ * gam3::ravine::horizon_page_cells;
    for (const auto &[key, arrays] : pages) {
        MeshInstance3D *node = page_surface(arrays, "Skyline", ground_surface_material());
        node->set_name(String("Skyline_") + String::num_int64(key.x) + "_" + String::num_int64(key.z));
        node->set_position(Vector3(key.x * width, 0, key.z * width));
        node->hide();
        add_child(node);
        skyline_.emplace(key, node);
    }
}

void Gam3RavineWorld::set_ground_material(const Ref<Material> &material) {
    ground_material_ = material;
    for (const auto &[key, node] : skyline_) {
        node->set_material_override(ground_surface_material());
    }
}
