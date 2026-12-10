#include "ravine_world.hpp"

#include <godot_cpp/classes/array_mesh.hpp>
#include <godot_cpp/classes/file_access.hpp>
#include <godot_cpp/classes/mesh_instance3d.hpp>
#include <godot_cpp/classes/worker_thread_pool.hpp>
#include <godot_cpp/core/memory.hpp>
#include <godot_cpp/variant/callable_method_pointer.hpp>

#include <algorithm>

using namespace godot;
namespace {

using gam3::ravine::horizon_page_cells;

MeshInstance3D *page_surface(const Array &arrays, const char *name, const Ref<Material> &material) {
    Ref<ArrayMesh> mesh;
    mesh.instantiate();
    mesh->add_surface_from_arrays(Mesh::PRIMITIVE_TRIANGLES, arrays);
    MeshInstance3D *surface = memnew(MeshInstance3D);
    surface->set_name(name);
    surface->set_mesh(mesh);
    surface->set_material_override(material);
    surface->set_cast_shadows_setting(GeometryInstance3D::SHADOW_CASTING_SETTING_OFF);
    return surface;
}

} // namespace

void Gam3RavineWorld::read_horizon(String path, Vector2i coordinate) {
    Decoded decoded;
    const Ref<FileAccess> file = FileAccess::open(path, FileAccess::READ);
    if (file.is_null() || file->get_length() > std::numeric_limits<int32_t>::max()) {
        decoded.error = String("Invalid ravine horizon page: ") + path;
    } else {
        const uint64_t length = file->get_length();
        const PackedByteArray raw = file->get_buffer(length);
        const Key key{coordinate.x, coordinate.y};
        const bool valid = static_cast<uint64_t>(raw.size()) == length &&
            gam3::ravine::decode_horizon(raw.ptr(), static_cast<std::size_t>(raw.size()), horizon_.vertices.size(), key,
                                        cell_size_, terrain_minimum_, terrain_maximum_, decoded.horizon) &&
            decoded.horizon.size() == horizon_.pages.at(key).children &&
            std::all_of(decoded.horizon.begin(), decoded.horizon.end(), [this](const HorizonCell &cell) {
                return sources_.count(cell.key) > 0;
            });
        if (!valid) {
            decoded.error = String("Cannot decode ravine horizon page: ") + path;
        }
    }
    const std::lock_guard<std::mutex> lock(mailbox_mutex_);
    mailbox_.emplace(std::move(decoded));
}

void Gam3RavineWorld::schedule_horizon(Key key) {
    const Callable task = callable_mp(this, &Gam3RavineWorld::read_horizon)
                              .bind(horizon_.pages.at(key).path, Vector2i(key.x, key.z));
    const int64_t id = WorkerThreadPool::get_singleton()->add_task(task, false, "Read ravine horizon page");
    pending_ = Pending{id, key, Tier::Horizon};
    prefer_horizon_ = false;
}

bool Gam3RavineWorld::schedule_horizon() {
    for (Key key : wanted_horizon_) {
        if (!horizon_resident_.count(key) && !failed_horizon_.count(key)) {
            schedule_horizon(key);
            return true;
        }
    }
    return false;
}

void Gam3RavineWorld::activate_horizon(Key key, std::vector<HorizonCell> &&children) {
    Node3D *root = memnew(Node3D);
    root->set_name(String("Horizon_") + String::num_int64(key.x) + "_" + String::num_int64(key.z));
    const float page_size = cell_size_ * horizon_page_cells;
    root->set_position(Vector3(key.x * page_size, 0, key.z * page_size));
    add_child(root);
    horizon_resident_.emplace(key, HorizonPage{root, nullptr, std::move(children)});
    rebuild_horizon_page(key);
}

void Gam3RavineWorld::rebuild_horizon_page(Key key) {
    const auto found = horizon_resident_.find(key);
    if (found == horizon_resident_.end()) {
        return;
    }
    HorizonPage &page = found->second;
    std::vector<const HorizonCell *> visible;
    for (const HorizonCell &child : page.children) {
        if (!resident_.count(child.key)) {
            visible.push_back(&child);
        }
    }
    const auto point_count = static_cast<int64_t>(horizon_.vertices.size());
    const auto index_count = static_cast<int64_t>(horizon_.indices.size());
    PackedVector3Array vertices;
    PackedVector3Array normals;
    PackedVector2Array uv;
    PackedColorArray colors;
    PackedInt32Array indices;
    PackedVector3Array wet_vertices;
    PackedVector3Array wet_normals;
    Batches batches;
    auto &crowns = batches[gam3::ravine::horizon_palette];
    vertices.resize(point_count * visible.size());
    normals.resize(vertices.size());
    uv.resize(vertices.size());
    colors.resize(vertices.size());
    indices.resize(index_count * visible.size());
    Vector3 *points = vertices.ptrw();
    Vector3 *up = normals.ptrw();
    Vector2 *texture = uv.ptrw();
    Color *shade = colors.ptrw();
    int32_t *triangle = indices.ptrw();
    const Vector3 page_origin = page.root->get_position();
    for (std::size_t tile = 0; tile < visible.size(); ++tile) {
        const HorizonCell &child = *visible[tile];
        const float x = (static_cast<int64_t>(child.key.x) - static_cast<int64_t>(key.x) * horizon_page_cells) * cell_size_;
        const float z = (static_cast<int64_t>(child.key.z) - static_cast<int64_t>(key.z) * horizon_page_cells) * cell_size_;
        const auto base = static_cast<int32_t>(tile * point_count);
        for (int64_t i = 0; i < point_count; ++i) {
            const Vector2 offset = horizon_.vertices[i];
            points[base + i] = Vector3(x + offset.x, child.heights[i], z + offset.y);
            up[base + i] = Vector3();
            texture[base + i] = Vector2(page_origin.x + x + offset.x, page_origin.z + z + offset.y) * .25f;
        }
        for (int64_t i = 0; i < index_count; i += 3) {
            const int32_t a = base + horizon_.indices[i];
            const int32_t b = base + horizon_.indices[i + 1];
            const int32_t c = base + horizon_.indices[i + 2];
            const Vector3 normal = (points[c] - points[a]).cross(points[b] - points[a]);
            for (const int32_t index : {a, b, c}) {
                up[index] += normal;
                *triangle++ = index;
            }
        }
        for (int64_t i = 0; i < point_count; ++i) {
            const Vector3 n = up[base + i].normalized();
            up[base + i] = n;
            const float steep = std::clamp((.85f - static_cast<float>(n.y)) * 2.2f, 0.0f, 1.0f);
            shade[base + i] = Color(.27f, .33f, .20f).lerp(Color(.40f, .36f, .29f), steep);
        }
        for (auto crown : child.crowns) {
            crown.x += x;
            crown.z += z;
            crowns.push_back(crown);
        }
        if (water_ && std::any_of(child.heights.begin(), child.heights.end(), [this](float h) { return h < *water_; })) {
            const Vector3 a(x, *water_, z);
            const Vector3 b(x + cell_size_, *water_, z);
            const Vector3 c(x, *water_, z + cell_size_);
            const Vector3 d(x + cell_size_, *water_, z + cell_size_);
            for (const Vector3 &point : {a, b, c, b, d, c}) {
                wet_vertices.append(point);
                wet_normals.append(Vector3(0, 1, 0));
            }
        }
    }

    int64_t crown_count = 0;
    Node3D *draw = make_batches(batches, crown_count);
    if (!vertices.is_empty()) {
        Array arrays;
        arrays.resize(Mesh::ARRAY_MAX);
        arrays[Mesh::ARRAY_VERTEX] = vertices;
        arrays[Mesh::ARRAY_NORMAL] = normals;
        arrays[Mesh::ARRAY_TEX_UV] = uv;
        arrays[Mesh::ARRAY_COLOR] = colors;
        arrays[Mesh::ARRAY_INDEX] = indices;
        draw->add_child(page_surface(arrays, "Terrain", ground_surface_material()));
    }
    if (!wet_vertices.is_empty()) {
        Array water;
        water.resize(Mesh::ARRAY_MAX);
        water[Mesh::ARRAY_VERTEX] = wet_vertices;
        water[Mesh::ARRAY_NORMAL] = wet_normals;
        draw->add_child(page_surface(water, "Water", water_surface_material()));
    }
    if (page.draw) {
        page.root->remove_child(page.draw);
        page.draw->queue_free();
    }
    draw->set_name("Batches");
    page.root->add_child(draw);
    page.draw = draw;
    page.visible_cells = static_cast<int64_t>(visible.size());
    page.visible_crowns = crown_count;
}
