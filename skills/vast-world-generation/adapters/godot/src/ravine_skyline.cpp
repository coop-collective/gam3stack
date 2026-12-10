#include "ravine_world.hpp"

#include <godot_cpp/classes/file_access.hpp>

#include <algorithm>
#include <bitset>

using namespace godot;

bool Gam3RavineWorld::read_skyline(const String &path, const HorizonLayout &horizon, float cell_size,
                                   float minimum, float maximum, std::map<Key, SkylinePage> &pages, bool &has_stands) {
    const Ref<FileAccess> file = FileAccess::open(path, FileAccess::READ);
    if (file.is_null()) {
        return false;
    }
    const PackedByteArray header = file->get_buffer(8);
    has_stands = header.size() == 8 && std::memcmp(header.ptr(), "G3S2", 4) == 0;
    if (header.size() != 8 || (!has_stands && std::memcmp(header.ptr(), "G3S1", 4) != 0) ||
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
        SkylinePage decoded{std::move(arrays), {}};
        if (has_stands) {
            const PackedByteArray count_bytes = file->get_buffer(4);
            if (count_bytes.size() != 4) return false;
            const uint32_t count = gam3::ravine::read_u32(count_bytes.ptr());
            if (count > 64) return false;
            if (count) {
                const auto records = file->get_buffer(count * 24);
                if (records.size() != count * 24) return false;
                std::bitset<64> squares;
                decoded.stands.reserve(count);
                for (uint32_t i = 0; i < count; ++i) {
                    const auto *r = records.ptr() + i * 24;
                    const float x = gam3::ravine::read_f32(r), y = gam3::ravine::read_f32(r + 4), z = gam3::ravine::read_f32(r + 8);
                    const float yaw = gam3::ravine::read_f32(r + 12), width = gam3::ravine::read_f32(r + 16), height = gam3::ravine::read_f32(r + 20);
                    if (!(x >= bounds.lower.x * cell_size && x < bounds.upper.x * cell_size &&
                          z >= bounds.lower.y * cell_size && z < bounds.upper.y * cell_size &&
                          y >= minimum && y <= maximum && std::isfinite(yaw) &&
                          width > 0 && width <= 16 && height > 0 && height <= 16)) return false;
                    const unsigned square = static_cast<unsigned>(z / 64) * 8 + static_cast<unsigned>(x / 64);
                    if (squares.test(square)) return false;
                    squares.set(square);
                    decoded.stands.emplace_back(Basis(Vector3(0, 1, 0), yaw).scaled(Vector3(width, height, width)), Vector3(x, y, z));
                }
            }
        }
        pages.emplace(key, std::move(decoded));
    }
    return file->get_position() == file->get_length();
}

void Gam3RavineWorld::install_skyline(std::map<Key, SkylinePage> &pages) {
    for (const auto &[key, node] : skyline_) {
        remove_child(node.terrain);
        node.terrain->queue_free();
    }
    skyline_.clear();
    visible_skyline_pages_ = 0;
    visible_skyline_stands_ = 0;
    const float width = cell_size_ * gam3::ravine::horizon_page_cells;
    for (auto &[key, page] : pages) {
        MeshInstance3D *node = page_surface(page.terrain, "Skyline", ground_surface_material());
        node->set_name(String("Skyline_") + String::num_int64(key.x) + "_" + String::num_int64(key.z));
        node->set_position(Vector3(key.x * width, 0, key.z * width));
        node->hide();
        add_child(node);
        Ref<MultiMesh> multi;
        if (!page.stands.empty()) {
            multi.instantiate();
            multi->set_transform_format(MultiMesh::TRANSFORM_3D);
            multi->set_instance_count(static_cast<int>(page.stands.size()));
            auto *batch = memnew(MultiMeshInstance3D);
            batch->set_name("CanopyStands");
            batch->set_multimesh(multi);
            batch->set_cast_shadows_setting(GeometryInstance3D::SHADOW_CASTING_SETTING_OFF);
            node->add_child(batch);
        }
        auto &draw = skyline_.emplace(key, SkylineDraw{node, multi, std::move(page.stands)}).first->second;
        configure_skyline_batch(draw);
    }
}

void Gam3RavineWorld::set_mesh_palette(const Array &palette) {
    mesh_palette_ = palette;
    refresh_skyline_mesh();
}

void Gam3RavineWorld::set_skyline_canopy_mesh(const Ref<Mesh> &mesh) {
    skyline_canopy_mesh_ = mesh;
    refresh_skyline_mesh();
}

void Gam3RavineWorld::refresh_skyline_mesh() {
    for (auto &[key, draw] : skyline_) configure_skyline_batch(draw);
}

void Gam3RavineWorld::configure_skyline_batch(SkylineDraw &draw) {
    if (draw.stands.is_null()) return;
    const Ref<Mesh> mesh = skyline_canopy_mesh_.is_valid() ? skyline_canopy_mesh_ : mesh_for(gam3::ravine::horizon_palette, Tier::Horizon);
    const AABB art = mesh->get_aabb();
    draw.stands->set_mesh(mesh);
    if (art.size.y <= 0) return;
    const real_t scale = 10.0 / art.size.y;
    const Vector3 pivot(art.get_center().x, art.position.y, art.get_center().z);
    const Transform3D normalized(Basis().scaled(Vector3(scale, scale, scale)), -pivot * scale);
    AABB bounds;
    for (std::size_t i = 0; i < draw.placements.size(); ++i) {
        const Transform3D transform = draw.placements[i] * normalized;
        draw.stands->set_instance_transform(i, transform);
        const AABB instance = transform.xform(art);
        bounds = i ? bounds.merge(instance) : instance;
    }
    draw.stands->set_custom_aabb(bounds);
}

void Gam3RavineWorld::set_ground_material(const Ref<Material> &material) {
    ground_material_ = material;
    for (const auto &[key, node] : skyline_) {
        node.terrain->set_material_override(ground_surface_material());
    }
}
