#include "ravine_world.hpp"
#include "ravine_water.hpp"
#include "../../../source/medium-terrain.hpp"

#include <godot_cpp/classes/array_mesh.hpp>
#include <godot_cpp/classes/box_mesh.hpp>
#include <godot_cpp/classes/camera3d.hpp>
#include <godot_cpp/classes/collision_shape3d.hpp>
#include <godot_cpp/classes/concave_polygon_shape3d.hpp>
#include <godot_cpp/classes/cylinder_mesh.hpp>
#include <godot_cpp/classes/file_access.hpp>
#include <godot_cpp/classes/gltf_document.hpp>
#include <godot_cpp/classes/gltf_state.hpp>
#include <godot_cpp/classes/image.hpp>
#include <godot_cpp/classes/json.hpp>
#include <godot_cpp/classes/mesh_instance3d.hpp>
#include <godot_cpp/classes/multi_mesh.hpp>
#include <godot_cpp/classes/multi_mesh_instance3d.hpp>
#include <godot_cpp/classes/sphere_mesh.hpp>
#include <godot_cpp/classes/standard_material3d.hpp>
#include <godot_cpp/classes/static_body3d.hpp>
#include <godot_cpp/classes/viewport.hpp>
#include <godot_cpp/classes/worker_thread_pool.hpp>
#include <godot_cpp/core/class_db.hpp>
#include <godot_cpp/core/memory.hpp>
#include <godot_cpp/variant/callable_method_pointer.hpp>
#include <godot_cpp/variant/utility_functions.hpp>

#include <algorithm>
#include <limits>
#include <utility>

using namespace godot;
namespace {

using gam3::ravine::Key;

bool numeric(const Variant &value) {
    return value.get_type() == Variant::INT || value.get_type() == Variant::FLOAT;
}

bool int32_field(const Variant &value, int32_t &result) {
    if (!numeric(value)) {
        return false;
    }
    const double number = static_cast<double>(value);
    if (!std::isfinite(number) || std::trunc(number) != number ||
        number < std::numeric_limits<int32_t>::min() || number > std::numeric_limits<int32_t>::max()) {
        return false;
    }
    result = static_cast<int32_t>(number);
    return true;
}

bool read_medium_refinement(const Variant &value, std::vector<std::uint16_t> &codes) {
    if (value.get_type() != Variant::ARRAY) return false;
    const Array array = value;
    if (array.size() > 256) return false;
    codes.reserve(array.size());
    int previous_patch = -1;
    for (const Variant &entry : array) {
        int32_t code;
        if (!int32_field(entry, code) || code < 0 || code > 511 || code / 2 <= previous_patch) return false;
        previous_patch = code / 2;
        codes.push_back(static_cast<std::uint16_t>(code));
    }
    return true;
}

bool valid_cell(double x, double z) {
    return x >= std::numeric_limits<int32_t>::min() && x <= std::numeric_limits<int32_t>::max() &&
           z >= std::numeric_limits<int32_t>::min() && z <= std::numeric_limits<int32_t>::max();
}

bool pack_path(const Variant &value, String &result, const String &directory) {
    if (value.get_type() != Variant::STRING) {
        return false;
    }
    const String path = value;
    if (path.is_empty() || path.contains("\\") || path.contains(":") || path.begins_with("/")) {
        return false;
    }
    for (const String &part : path.split("/")) {
        if (part.is_empty() || part == "." || part == "..") {
            return false;
        }
    }
    result = directory.path_join(path);
    return true;
}

bool read_cover_atlas(const Dictionary &manifest, const char *field, const String &directory, Dictionary &cover) {
    if (!manifest.has(field)) {
        return true;
    }
    const Variant value = manifest[field];
    if (value.get_type() != Variant::DICTIONARY) {
        return false;
    }
    const Dictionary descriptor = value;
    String path;
    int32_t size;
    const Variant origin_value = descriptor.get("originM", Variant());
    const Variant texel = descriptor.get("texelM", Variant());
    if (!int32_field(descriptor.get("size", Variant()), size) || size < 1 || size > 2048 ||
        !pack_path(descriptor.get("file", Variant()), path, directory) ||
        origin_value.get_type() != Variant::ARRAY || !numeric(texel)) {
        return false;
    }
    const Array origin = origin_value;
    const float extent = static_cast<float>(static_cast<double>(texel) * size);
    if (origin.size() != 2 || !numeric(origin[0]) || !numeric(origin[1]) ||
        !std::isfinite(extent) || extent <= 0) {
        return false;
    }
    const Vector2 origin_m(static_cast<float>(origin[0]), static_cast<float>(origin[1]));
    const Ref<FileAccess> file = FileAccess::open(path, FileAccess::READ);
    const int64_t count = int64_t(size) * size;
    if (!origin_m.is_finite() || file.is_null() || file->get_length() != static_cast<uint64_t>(count)) {
        return false;
    }
    const PackedByteArray weights = file->get_buffer(count);
    if (weights.size() != count) {
        return false;
    }
    Ref<Image> image = Image::create_from_data(size, size, false, Image::FORMAT_R8, weights);
    if (image.is_null() || (size > 1 && image->generate_mipmaps() != OK)) {
        return false;
    }
    cover["image"] = image;
    cover["originM"] = origin_m;
    cover["extentM"] = extent;
    return true;
}

int64_t distance(Key a, Key b) {
    return std::max(std::abs(static_cast<int64_t>(a.x) - b.x), std::abs(static_cast<int64_t>(a.z) - b.z));
}

template <typename T>
void select_keys(const std::map<Key, T> &sources, Key focus, int radius, std::vector<Key> &wanted) {
    constexpr int32_t minimum = std::numeric_limits<int32_t>::min();
    constexpr int32_t maximum = std::numeric_limits<int32_t>::max();
    const auto lower_x = static_cast<int32_t>(std::max<int64_t>(minimum, static_cast<int64_t>(focus.x) - radius));
    const auto lower_z = static_cast<int32_t>(std::max<int64_t>(minimum, static_cast<int64_t>(focus.z) - radius));
    const auto upper_x = static_cast<int32_t>(std::min<int64_t>(maximum, static_cast<int64_t>(focus.x) + radius));
    const auto upper_z = static_cast<int32_t>(std::min<int64_t>(maximum, static_cast<int64_t>(focus.z) + radius));
    wanted.clear();
    auto row = sources.lower_bound({lower_x, minimum});
    while (row != sources.end() && row->first.x <= upper_x) {
        const int32_t x = row->first.x;
        const auto begin = sources.lower_bound({x, lower_z});
        const auto end = sources.upper_bound({x, upper_z});
        for (auto at = begin; at != end; ++at) {
            wanted.push_back(at->first);
        }
        row = sources.upper_bound({x, maximum});
    }
    std::sort(wanted.begin(), wanted.end(), [focus](Key a, Key b) {
        return std::make_tuple(distance(a, focus), a) < std::make_tuple(distance(b, focus), b);
    });
}

Ref<StandardMaterial3D> material(const Color &color, float roughness = 0.90f) {
    Ref<StandardMaterial3D> result;
    result.instantiate();
    result->set_albedo(color);
    result->set_roughness(roughness);
    return result;
}

void append_preview(const Ref<ArrayMesh> &dst, const Ref<PrimitiveMesh> &src, const Vector3 &offset,
                    const Color &color) {
    Array arrays = src->surface_get_arrays(0);
    PackedVector3Array vertices = arrays[Mesh::ARRAY_VERTEX];
    for (int64_t i = 0; i < vertices.size(); ++i) {
        vertices.set(i, vertices[i] + offset);
    }
    arrays[Mesh::ARRAY_VERTEX] = vertices;
    dst->add_surface_from_arrays(Mesh::PRIMITIVE_TRIANGLES, arrays);
    dst->surface_set_material(dst->get_surface_count() - 1, material(color));
}

void append_grass_preview(const Ref<ArrayMesh> &mesh) {
    PackedVector3Array vertices;
    PackedVector3Array normals;
    PackedColorArray colors;
    const Color root_color(.15f, .23f, .08f);
    const Color middle_color(.27f, .38f, .13f);
    const Color tip_color(.40f, .50f, .20f);
    for (int i = 0; i < 7; ++i) {
        const float yaw = i * 2.39996f;
        const Vector3 outward(std::cos(yaw), 0, std::sin(yaw));
        const Vector3 side(-outward.z, 0, outward.x);
        const float height = .22f + (i % 3) * .061f;
        const float spread = .05f + (i % 4) * .021f;
        const Vector3 base = outward * .033f;
        const Vector3 middle = base + outward * (spread * .42f) + Vector3(0, height * .6f, 0);
        const Vector3 tip = base + outward * spread + Vector3(0, height, 0);
        const Vector3 a = base - side * .019f;
        const Vector3 b = base + side * .019f;
        const Vector3 c = middle - side * .015f;
        const Vector3 d = middle + side * .015f;
        const Vector3 normal = (Vector3(0, 1, 0) - outward * .8f).normalized();
        const std::array<Vector3, 9> points{a, b, c, b, d, c, c, d, tip};
        const std::array<Color, 9> shades{root_color, root_color, middle_color, root_color, middle_color,
                                          middle_color, middle_color, middle_color, tip_color};
        for (std::size_t n = 0; n < points.size(); ++n) {
            vertices.append(points[n]);
            normals.append(normal);
            colors.append(shades[n]);
        }
    }
    Array arrays;
    arrays.resize(Mesh::ARRAY_MAX);
    arrays[Mesh::ARRAY_VERTEX] = vertices;
    arrays[Mesh::ARRAY_NORMAL] = normals;
    arrays[Mesh::ARRAY_COLOR] = colors;
    mesh->add_surface_from_arrays(Mesh::PRIMITIVE_TRIANGLES, arrays);
    Ref<StandardMaterial3D> grass = material(Color(1, 1, 1));
    grass->set_flag(BaseMaterial3D::FLAG_ALBEDO_FROM_VERTEX_COLOR, true);
    grass->set_cull_mode(BaseMaterial3D::CULL_DISABLED);
    mesh->surface_set_material(0, grass);
}

Vector3 terrain_vertex(const std::vector<float> &heights, int resolution, float step, int x, int z) {
    return Vector3(x * step, heights[static_cast<std::size_t>(z) * resolution + x], z * step);
}

void collect_surfaces(Node *node, const Transform3D &parent, const Ref<ArrayMesh> &output) {
    const Node3D *spatial = Object::cast_to<Node3D>(node);
    const Transform3D transform = spatial ? parent * spatial->get_transform() : parent;
    const MeshInstance3D *instance = Object::cast_to<MeshInstance3D>(node);
    if (instance && instance->get_mesh().is_valid()) {
        const Ref<Mesh> mesh = instance->get_mesh();
        const ArrayMesh *array_mesh = Object::cast_to<ArrayMesh>(mesh.ptr());
        const Basis tangent_basis = transform.basis;
        const real_t determinant = tangent_basis.determinant();
        if (std::abs(determinant) > .00000001) {
            const Basis normal_basis = tangent_basis.inverse().transposed();
            for (int surface = 0; surface < mesh->get_surface_count(); ++surface) {
                const auto primitive_type = array_mesh ? array_mesh->surface_get_primitive_type(surface) : Mesh::PRIMITIVE_TRIANGLES;
                Array arrays = mesh->surface_get_arrays(surface);
                PackedVector3Array vertices = arrays[Mesh::ARRAY_VERTEX];
                for (int64_t i = 0; i < vertices.size(); ++i) {
                    vertices.set(i, transform.xform(vertices[i]));
                }
                arrays[Mesh::ARRAY_VERTEX] = vertices;

                if (arrays[Mesh::ARRAY_NORMAL].get_type() != Variant::NIL) {
                    PackedVector3Array normals = arrays[Mesh::ARRAY_NORMAL];
                    for (int64_t i = 0; i < normals.size(); ++i) {
                        normals.set(i, normal_basis.xform(normals[i]).normalized());
                    }
                    arrays[Mesh::ARRAY_NORMAL] = normals;
                }
                if (arrays[Mesh::ARRAY_TANGENT].get_type() != Variant::NIL) {
                    PackedFloat32Array tangents = arrays[Mesh::ARRAY_TANGENT];
                    float *data = tangents.ptrw();
                    for (int64_t i = 0; i + 3 < tangents.size(); i += 4) {
                        const Vector3 tangent = tangent_basis.xform(Vector3(data[i], data[i + 1], data[i + 2])).normalized();
                        data[i] = tangent.x;
                        data[i + 1] = tangent.y;
                        data[i + 2] = tangent.z;
                        if (determinant < 0) {
                            data[i + 3] = -data[i + 3];
                        }
                    }
                    arrays[Mesh::ARRAY_TANGENT] = tangents;
                }

                // A mirrored indexed triangle surface needs the opposite front-face winding.
                if (determinant < 0 && primitive_type == Mesh::PRIMITIVE_TRIANGLES) {
                    PackedInt32Array indices;
                    if (arrays[Mesh::ARRAY_INDEX].get_type() != Variant::NIL) {
                        indices = arrays[Mesh::ARRAY_INDEX];
                    }
                    if (indices.is_empty()) {
                        indices.resize(vertices.size());
                        int32_t *data = indices.ptrw();
                        for (int64_t i = 0; i < indices.size(); ++i) {
                            data[i] = static_cast<int32_t>(i);
                        }
                    }
                    int32_t *data = indices.ptrw();
                    for (int64_t i = 0; i + 2 < indices.size(); i += 3) {
                        std::swap(data[i + 1], data[i + 2]);
                    }
                    arrays[Mesh::ARRAY_INDEX] = indices;
                }
                // The demonstration palette uses static meshes, with part transforms baked into the arrays.
                const int destination = output->get_surface_count();
                output->add_surface_from_arrays(primitive_type, arrays);
                if (destination < output->get_surface_count()) {
                    Ref<Material> source_material = instance->get_surface_override_material(surface);
                    output->surface_set_material(destination, source_material.is_valid() ? source_material : mesh->surface_get_material(surface));
                }
            }
        }
    }
    for (int i = 0; i < node->get_child_count(); ++i) {
        collect_surfaces(node->get_child(i), transform, output);
    }
}

} // namespace

void Gam3RavineWorld::_bind_methods() {
    ClassDB::bind_method(D_METHOD("load_manifest", "path"), &Gam3RavineWorld::load_manifest);
    ClassDB::bind_method(D_METHOD("load_palette", "path"), &Gam3RavineWorld::load_palette);
    ClassDB::bind_method(D_METHOD("update_stream", "world_position"), &Gam3RavineWorld::update_stream);
    ClassDB::bind_method(D_METHOD("get_observer_terrain", "world_position"), &Gam3RavineWorld::get_observer_terrain);
    ClassDB::bind_method(D_METHOD("get_stats"), &Gam3RavineWorld::get_stats);
    ClassDB::bind_method(D_METHOD("get_moss_cover"), &Gam3RavineWorld::get_moss_cover);
    ClassDB::bind_method(D_METHOD("get_ground_cover"), &Gam3RavineWorld::get_ground_cover);
    ClassDB::bind_method(D_METHOD("get_views"), &Gam3RavineWorld::get_views);
    ClassDB::bind_method(D_METHOD("set_manifest_path", "path"), &Gam3RavineWorld::set_manifest_path);
    ClassDB::bind_method(D_METHOD("get_manifest_path"), &Gam3RavineWorld::get_manifest_path);
    ClassDB::bind_method(D_METHOD("set_observer_path", "path"), &Gam3RavineWorld::set_observer_path);
    ClassDB::bind_method(D_METHOD("get_observer_path"), &Gam3RavineWorld::get_observer_path);
    ClassDB::bind_method(D_METHOD("set_skyline_canopy_mesh", "mesh"), &Gam3RavineWorld::set_skyline_canopy_mesh);
    ClassDB::bind_method(D_METHOD("get_skyline_canopy_mesh"), &Gam3RavineWorld::get_skyline_canopy_mesh);
    ClassDB::bind_method(D_METHOD("set_mesh_palette", "palette"), &Gam3RavineWorld::set_mesh_palette);
    ClassDB::bind_method(D_METHOD("get_mesh_palette"), &Gam3RavineWorld::get_mesh_palette);
    ClassDB::bind_method(D_METHOD("set_bank_shrub_mesh", "mesh"), &Gam3RavineWorld::set_bank_shrub_mesh);
    ClassDB::bind_method(D_METHOD("get_bank_shrub_mesh"), &Gam3RavineWorld::get_bank_shrub_mesh);
    ClassDB::bind_method(D_METHOD("set_medium_bank_shrub_mesh", "mesh"), &Gam3RavineWorld::set_medium_bank_shrub_mesh);
    ClassDB::bind_method(D_METHOD("get_medium_bank_shrub_mesh"), &Gam3RavineWorld::get_medium_bank_shrub_mesh);
    ClassDB::bind_method(D_METHOD("set_ivy_mesh", "mesh"), &Gam3RavineWorld::set_ivy_mesh);
    ClassDB::bind_method(D_METHOD("get_ivy_mesh"), &Gam3RavineWorld::get_ivy_mesh);
    ClassDB::bind_method(D_METHOD("set_medium_ground_mesh", "mesh"), &Gam3RavineWorld::set_medium_ground_mesh);
    ClassDB::bind_method(D_METHOD("set_slope_ground_mesh", "mesh"), &Gam3RavineWorld::set_slope_ground_mesh);
    ClassDB::bind_method(D_METHOD("get_slope_ground_mesh"), &Gam3RavineWorld::get_slope_ground_mesh);
    ClassDB::bind_method(D_METHOD("get_medium_ground_mesh"), &Gam3RavineWorld::get_medium_ground_mesh);
    ClassDB::bind_method(D_METHOD("set_close_mesh_palette", "palette"), &Gam3RavineWorld::set_close_mesh_palette);
    ClassDB::bind_method(D_METHOD("get_close_mesh_palette"), &Gam3RavineWorld::get_close_mesh_palette);
    ClassDB::bind_method(D_METHOD("set_close_foliage_enabled", "enabled"), &Gam3RavineWorld::set_close_foliage_enabled);
    ClassDB::bind_method(D_METHOD("get_close_foliage_enabled"), &Gam3RavineWorld::get_close_foliage_enabled);
    ClassDB::bind_method(D_METHOD("set_close_foliage_limit", "limit"), &Gam3RavineWorld::set_close_foliage_limit);
    ClassDB::bind_method(D_METHOD("get_close_foliage_limit"), &Gam3RavineWorld::get_close_foliage_limit);
    ClassDB::bind_method(D_METHOD("set_ground_material", "material"), &Gam3RavineWorld::set_ground_material);
    ClassDB::bind_method(D_METHOD("get_ground_material"), &Gam3RavineWorld::get_ground_material);
    ClassDB::bind_method(D_METHOD("set_water_material", "material"), &Gam3RavineWorld::set_water_material);
    ClassDB::bind_method(D_METHOD("get_water_material"), &Gam3RavineWorld::get_water_material);
    ClassDB::bind_method(D_METHOD("set_fine_grass_microcells", "enabled"), &Gam3RavineWorld::set_fine_grass_microcells);
    ClassDB::bind_method(D_METHOD("get_fine_grass_microcells"), &Gam3RavineWorld::get_fine_grass_microcells);
    ClassDB::bind_method(D_METHOD("set_fine_shrub_quadrants", "enabled"), &Gam3RavineWorld::set_fine_shrub_quadrants);
    ClassDB::bind_method(D_METHOD("get_fine_shrub_quadrants"), &Gam3RavineWorld::get_fine_shrub_quadrants);
    ClassDB::bind_method(D_METHOD("set_fine_radius", "radius"), &Gam3RavineWorld::set_fine_radius);
    ClassDB::bind_method(D_METHOD("get_fine_radius"), &Gam3RavineWorld::get_fine_radius);
    ClassDB::bind_method(D_METHOD("set_view_radius", "radius"), &Gam3RavineWorld::set_view_radius);
    ClassDB::bind_method(D_METHOD("get_view_radius"), &Gam3RavineWorld::get_view_radius);
    ClassDB::bind_method(D_METHOD("set_horizon_radius", "radius"), &Gam3RavineWorld::set_horizon_radius);
    ClassDB::bind_method(D_METHOD("get_horizon_radius"), &Gam3RavineWorld::get_horizon_radius);
    ClassDB::bind_method(D_METHOD("set_ground_collision", "enabled"), &Gam3RavineWorld::set_ground_collision);
    ClassDB::bind_method(D_METHOD("get_ground_collision"), &Gam3RavineWorld::get_ground_collision);

    ADD_PROPERTY(PropertyInfo(Variant::STRING, "manifest_path", PROPERTY_HINT_FILE, "*.json"),
                 "set_manifest_path", "get_manifest_path");
    ADD_PROPERTY(PropertyInfo(Variant::NODE_PATH, "observer_path", PROPERTY_HINT_NODE_PATH_VALID_TYPES, "Node3D"),
                 "set_observer_path", "get_observer_path");
    ADD_PROPERTY(PropertyInfo(Variant::OBJECT, "skyline_canopy_mesh", PROPERTY_HINT_RESOURCE_TYPE, "Mesh"),
                 "set_skyline_canopy_mesh", "get_skyline_canopy_mesh");
    ADD_PROPERTY(PropertyInfo(Variant::ARRAY, "mesh_palette", PROPERTY_HINT_ARRAY_TYPE, "Mesh"),
                 "set_mesh_palette", "get_mesh_palette");
    ADD_PROPERTY(PropertyInfo(Variant::OBJECT, "bank_shrub_mesh", PROPERTY_HINT_RESOURCE_TYPE, "Mesh"),
                 "set_bank_shrub_mesh", "get_bank_shrub_mesh");
    ADD_PROPERTY(PropertyInfo(Variant::OBJECT, "medium_bank_shrub_mesh", PROPERTY_HINT_RESOURCE_TYPE, "Mesh"),
                 "set_medium_bank_shrub_mesh", "get_medium_bank_shrub_mesh");
    ADD_PROPERTY(PropertyInfo(Variant::OBJECT, "ivy_mesh", PROPERTY_HINT_RESOURCE_TYPE, "Mesh"),
                 "set_ivy_mesh", "get_ivy_mesh");
    ADD_PROPERTY(PropertyInfo(Variant::OBJECT, "slope_ground_mesh", PROPERTY_HINT_RESOURCE_TYPE, "Mesh"),
                 "set_slope_ground_mesh", "get_slope_ground_mesh");
    ADD_PROPERTY(PropertyInfo(Variant::OBJECT, "medium_ground_mesh", PROPERTY_HINT_RESOURCE_TYPE, "Mesh"),
                 "set_medium_ground_mesh", "get_medium_ground_mesh");
    ADD_PROPERTY(PropertyInfo(Variant::ARRAY, "close_mesh_palette", PROPERTY_HINT_ARRAY_TYPE, "Mesh"),
                 "set_close_mesh_palette", "get_close_mesh_palette");
    ADD_PROPERTY(PropertyInfo(Variant::BOOL, "close_foliage_enabled"), "set_close_foliage_enabled", "get_close_foliage_enabled");
    ADD_PROPERTY(PropertyInfo(Variant::INT, "close_foliage_limit", PROPERTY_HINT_RANGE, "0,128,1"),
                 "set_close_foliage_limit", "get_close_foliage_limit");
    ADD_PROPERTY(PropertyInfo(Variant::OBJECT, "ground_material", PROPERTY_HINT_RESOURCE_TYPE, "Material"),
                 "set_ground_material", "get_ground_material");
    ADD_PROPERTY(PropertyInfo(Variant::OBJECT, "water_material", PROPERTY_HINT_RESOURCE_TYPE, "Material"),
                 "set_water_material", "get_water_material");
    ADD_PROPERTY(PropertyInfo(Variant::BOOL, "fine_grass_microcells"), "set_fine_grass_microcells", "get_fine_grass_microcells");
    ADD_PROPERTY(PropertyInfo(Variant::BOOL, "fine_shrub_quadrants"), "set_fine_shrub_quadrants", "get_fine_shrub_quadrants");
    ADD_PROPERTY(PropertyInfo(Variant::INT, "fine_radius", PROPERTY_HINT_RANGE, "0,8,1,or_greater"),
                 "set_fine_radius", "get_fine_radius");
    ADD_PROPERTY(PropertyInfo(Variant::INT, "view_radius", PROPERTY_HINT_RANGE, "0,16,1,or_greater"),
                 "set_view_radius", "get_view_radius");
    ADD_PROPERTY(PropertyInfo(Variant::INT, "horizon_radius", PROPERTY_HINT_RANGE, "0,8,1"),
                 "set_horizon_radius", "get_horizon_radius");
    ADD_PROPERTY(PropertyInfo(Variant::BOOL, "ground_collision"), "set_ground_collision", "get_ground_collision");
    ADD_SIGNAL(MethodInfo("cell_changed", PropertyInfo(Variant::VECTOR2I, "cell"), PropertyInfo(Variant::BOOL, "fine")));
    ADD_SIGNAL(MethodInfo("stream_settled", PropertyInfo(Variant::DICTIONARY, "stats")));
}

void Gam3RavineWorld::set_fine_radius(int radius) {
    fine_radius_ = std::max(0, radius);
    focus_.reset();
}

void Gam3RavineWorld::set_view_radius(int radius) {
    view_radius_ = std::max(0, radius);
    focus_.reset();
}

void Gam3RavineWorld::set_horizon_radius(int radius) {
    horizon_radius_ = std::clamp(radius, 0, 8);
    focus_.reset();
}

bool Gam3RavineWorld::parse_horizon(const Variant &value, const String &directory, float cell_size,
                                   const std::map<Key, Source> &sources, HorizonLayout &layout) {
    if (value.get_type() == Variant::NIL) {
        return true;
    }
    if (value.get_type() != Variant::DICTIONARY) {
        return false;
    }
    const Dictionary descriptor = value;
    const Variant vertices = descriptor.get("vertices", Variant());
    const Variant indices = descriptor.get("indices", Variant());
    const Variant pages = descriptor.get("pages", Variant());
    int32_t page_cells;
    if (!int32_field(descriptor.get("pageCells", Variant()), page_cells) || page_cells != gam3::ravine::horizon_page_cells ||
        vertices.get_type() != Variant::ARRAY || indices.get_type() != Variant::ARRAY ||
        pages.get_type() != Variant::ARRAY) {
        return false;
    }
    const Array positions = vertices;
    const Array triangles = indices;
    if (positions.size() < 3 || positions.size() > 65536 || triangles.is_empty() || triangles.size() % 3 != 0 ||
        triangles.size() > positions.size() * 6 || Array(pages).is_empty()) {
        return false;
    }
    for (const Variant &position : positions) {
        if (position.get_type() != Variant::ARRAY) {
            return false;
        }
        const Array point = position;
        if (point.size() != 2 || !numeric(point[0]) || !numeric(point[1])) {
            return false;
        }
        const float x = static_cast<float>(point[0]);
        const float z = static_cast<float>(point[1]);
        if (!std::isfinite(x) || x < 0 || x > cell_size || !std::isfinite(z) || z < 0 || z > cell_size) {
            return false;
        }
        layout.vertices.emplace_back(x, z);
    }
    for (const Variant &index : triangles) {
        int32_t vertex;
        if (!int32_field(index, vertex) || vertex < 0 || vertex >= positions.size()) {
            return false;
        }
        layout.indices.push_back(vertex);
    }
    for (std::size_t i = 0; i < layout.indices.size(); i += 3) {
        const Vector2 a = layout.vertices[layout.indices[i]];
        const Vector2 b = layout.vertices[layout.indices[i + 1]];
        const Vector2 c = layout.vertices[layout.indices[i + 2]];
        const real_t area = (b - a).cross(c - a);
        if (area == 0) {
            return false;
        }
        // Godot renders clockwise triangles, so clockwise top faces have positive X/Z area.
        if (area < 0) {
            std::swap(layout.indices[i + 1], layout.indices[i + 2]);
        }
    }
    for (const Variant &value_page : Array(pages)) {
        if (value_page.get_type() != Variant::DICTIONARY) {
            return false;
        }
        const Dictionary page = value_page;
        Key key;
        HorizonSource source;
        if (!int32_field(page.get("x", Variant()), key.x) || !int32_field(page.get("z", Variant()), key.z) ||
            !pack_path(page.get("data", Variant()), source.path, directory) || !layout.pages.emplace(key, source).second) {
            return false;
        }
    }
    for (const auto &[key, source] : sources) {
        const auto page = layout.pages.find(gam3::ravine::horizon_key(key));
        if (page != layout.pages.end()) {
            constexpr int side = gam3::ravine::horizon_page_cells;
            const Vector2i local(key.x - page->first.x * side, key.z - page->first.z * side);
            page->second.lower = page->second.lower.min(local);
            page->second.upper = page->second.upper.max(local + Vector2i(1, 1));
            ++page->second.children;
        }
    }
    return std::all_of(layout.pages.begin(), layout.pages.end(), [](const auto &page) {
        return page.second.children > 0;
    });
}

bool Gam3RavineWorld::load_manifest(const String &path) {
    const Ref<FileAccess> file = FileAccess::open(path, FileAccess::READ);
    if (file.is_null()) {
        UtilityFunctions::push_error("Ravine cannot open manifest: ", path);
        return false;
    }

    const Variant parsed = JSON::parse_string(file->get_as_text());
    if (parsed.get_type() != Variant::DICTIONARY) {
        UtilityFunctions::push_error("Ravine manifest must contain a JSON object: ", path);
        return false;
    }
    const Dictionary data = parsed;
    const Variant size = data.get("cellSizeM", Variant());
    const Variant min = data.get("terrainMinM", Variant());
    const Variant max = data.get("terrainMaxM", Variant());
    const Variant cells = data.get("cells", Variant());
    int32_t resolution;
    if (data.get("format", Variant()) != String("gam3-ravine-v1") || !numeric(size) || !numeric(min) ||
        !numeric(max) || !int32_field(data.get("heightGridSize", Variant()), resolution) || resolution < 2 ||
        cells.get_type() != Variant::ARRAY) {
        UtilityFunctions::push_error("Ravine manifest has an unsupported format or missing fields: ", path);
        return false;
    }
    const float cell_size = static_cast<float>(size);
    const float terrain_minimum = static_cast<float>(min);
    const float terrain_maximum = static_cast<float>(max);
    if (!std::isfinite(cell_size) || cell_size <= 0 || !std::isfinite(terrain_minimum) ||
        !std::isfinite(terrain_maximum - terrain_minimum) || terrain_maximum <= terrain_minimum) {
        UtilityFunctions::push_error("Ravine manifest has invalid terrain dimensions: ", path);
        return false;
    }
    // Each quad contributes six indexed vertices. Godot's mesh indices use signed 32-bit storage.
    const int64_t intervals = static_cast<int64_t>(resolution) - 1;
    if (intervals > (std::numeric_limits<int32_t>::max() / 6) / intervals) {
        UtilityFunctions::push_error("Ravine grid exceeds mesh index capacity: ", path);
        return false;
    }

    const String directory = path.get_base_dir();
    const bool adaptive_medium = data.get("mediumTerrain", Variant()) == String("adaptive-v1") &&
                                 gam3::ravine::MediumTerrain::supported(resolution);
    std::map<Key, Source> sources;
    for (const Variant &value : Array(cells)) {
        if (value.get_type() != Variant::DICTIONARY) {
            UtilityFunctions::push_error("Ravine cell must contain a JSON object: ", path);
            return false;
        }
        const Dictionary cell = value;
        Key key;
        Source source;
        if (cell.has("mediumRefinement") &&
            (!adaptive_medium || resolution != 65 || static_cast<double>(size) != 128.0 ||
             !read_medium_refinement(cell["mediumRefinement"], source.medium_refinement))) {
            UtilityFunctions::push_error("Ravine cell has invalid mediumRefinement: ", path);
            return false;
        }
        if (!int32_field(cell.get("x", Variant()), key.x) || !int32_field(cell.get("z", Variant()), key.z) ||
            !pack_path(cell.get("height", Variant()), source.height, directory) ||
            !pack_path(cell.get("objects", Variant()), source.objects, directory) ||
            !pack_path(cell.get("proxy", Variant()), source.proxy, directory) ||
            !sources.emplace(key, std::move(source)).second) {
            UtilityFunctions::push_error("Ravine cell has invalid coordinates, unsafe paths, or a duplicate key: ", path);
            return false;
        }
    }
    if (sources.empty()) {
        UtilityFunctions::push_error("Ravine manifest has no cells: ", path);
        return false;
    }
    Dictionary ground_cover;
    if (!read_cover_atlas(data, "groundCover", directory, ground_cover)) {
        UtilityFunctions::push_error("Ravine manifest has an invalid ground cover atlas: ", path);
        return false;
    }
    Dictionary moss_cover;
    if (!read_cover_atlas(data, "mossCover", directory, moss_cover)) {
        UtilityFunctions::push_error("Ravine manifest has an invalid moss cover atlas: ", path);
        return false;
    }
    HorizonLayout horizon;
    if (!parse_horizon(data.get("horizon", Variant()), directory, cell_size, sources, horizon)) {
        UtilityFunctions::push_error("Ravine manifest has invalid horizon topology or page paths: ", path);
        return false;
    }

    std::map<Key, SkylinePage> skyline_arrays;
    bool has_skyline_canopy = false;
    if (data.has("skyline")) {
        const Variant descriptor = data["skyline"];
        String skyline_path;
        if (descriptor.get_type() != Variant::DICTIONARY || horizon.pages.empty() ||
            !pack_path(Dictionary(descriptor).get("data", Variant()), skyline_path, directory) ||
            !read_skyline(skyline_path, horizon, cell_size, terrain_minimum, terrain_maximum, skyline_arrays, has_skyline_canopy)) {
            UtilityFunctions::push_error("Ravine manifest has invalid skyline data: ", path);
            return false;
        }
    }

    focus_.reset();
    finish_pending(true);
    for (const auto &[key, chunk] : resident_) {
        remove_child(chunk.root);
        chunk.root->queue_free();
    }
    for (const auto &[key, page] : horizon_resident_) {
        remove_child(page.root);
        page.root->queue_free();
    }
    horizon_resident_.clear();
    wanted_horizon_.clear();
    failed_horizon_.clear();
    horizon_ = std::move(horizon);
    prefer_horizon_ = false;
    resident_.clear();
    close_visible_.clear();
    close_observer_.reset();
    close_dirty_ = false;
    wanted_.clear();
    failed_cover_.clear();
    failed_fine_.clear();
    ground_cover_ = ground_cover;
    moss_cover_ = moss_cover;
    sources_ = std::move(sources);
    manifest_path_ = path;
    cell_size_ = cell_size;
    pack_grass_microcells_ = fine_grass_microcells_;
    pack_shrub_quadrants_ = fine_shrub_quadrants_;
    has_skyline_canopy_ = has_skyline_canopy;
    install_skyline(skyline_arrays);
    resolution_ = resolution;
    ivy_vines_ = data.get("vineVariants", Variant()) == String("ivy-v1");
    bank_shrubs_ = data.get("shrubVariants", Variant()) == String("bank-v1");
    const Variant split = data.get("bankShrubSplitM", Variant());
    bank_shrub_split_ = bank_shrubs_ && numeric(split) && std::isfinite(static_cast<double>(split))
        ? static_cast<double>(split) : gam3::ravine::no_bank_shrub_split;
    slope_ground_ = data.get("mediumGround", Variant()) == String("slope-v2");
    adaptive_medium_ = adaptive_medium;
    terrain_minimum_ = terrain_minimum;
    terrain_maximum_ = terrain_maximum;
    const Variant water = data.get("waterM", Variant());
    water_.reset();
    if (numeric(water) && std::isfinite(static_cast<float>(water))) {
        water_ = static_cast<float>(water);
    }
    const Variant views = data.get("views", Variant());
    views_ = views.get_type() == Variant::ARRAY ? Array(views) : Array();
    return true;
}

namespace {

Ref<Mesh> import_palette_model(const Variant &model, const String &directory, const char *field) {
    String source;
    if (!pack_path(model, source, directory)) {
        UtilityFunctions::push_error("Invalid model path in ravine palette field ", field);
        return {};
    }
    Ref<GLTFDocument> document;
    document.instantiate();
    Ref<GLTFState> state;
    state.instantiate();
    if (document->append_from_file(source, state) != OK) {
        UtilityFunctions::push_error("Cannot import ravine GLB: ", source);
        return {};
    }
    Node *root = document->generate_scene(state);
    if (!root) {
        UtilityFunctions::push_error("Ravine GLB has no scene: ", source);
        return {};
    }
    Ref<ArrayMesh> mesh;
    mesh.instantiate();
    collect_surfaces(root, Transform3D(), mesh);
    memdelete(root);
    if (mesh->get_surface_count() == 0) {
        UtilityFunctions::push_error("Ravine GLB has no static mesh surfaces: ", source);
        return {};
    }
    return mesh;
}

bool import_optional_model(const Dictionary &data, const String &directory, const char *field, Ref<Mesh> &mesh) {
    const Variant model = data.get(field, Variant());
    if (model.get_type() == Variant::NIL) {
        return true;
    }
    mesh = import_palette_model(model, directory, field);
    return mesh.is_valid();
}

bool import_mesh_palette(const Variant &models, const String &directory, const char *field, Array &loaded) {
    if (models.get_type() != Variant::ARRAY || Array(models).size() != gam3::ravine::palette_size) {
        UtilityFunctions::push_error("Ravine palette requires seven entries for ", field);
        return false;
    }
    for (const Variant &model : Array(models)) {
        if (model.get_type() == Variant::NIL) {
            loaded.append(Variant());
            continue;
        }
        const Ref<Mesh> mesh = import_palette_model(model, directory, field);
        if (mesh.is_null()) {
            return false;
        }
        loaded.append(mesh);
    }
    return true;
}

} // namespace

bool Gam3RavineWorld::load_palette(const String &path) {
    const Ref<FileAccess> file = FileAccess::open(path, FileAccess::READ);
    const Variant parsed = file.is_valid() ? JSON::parse_string(file->get_as_text()) : Variant();
    if (parsed.get_type() != Variant::DICTIONARY) {
        UtilityFunctions::push_error("Ravine palette requires a readable JSON object: ", path);
        return false;
    }
    const Dictionary data = parsed;
    const String directory = path.get_base_dir();
    Array loaded;
    Array close;
    if (!import_mesh_palette(data.get("models", Variant()), directory, "models", loaded) ||
        (data.has("closeModels") && !import_mesh_palette(data["closeModels"], directory, "closeModels", close))) {
        return false;
    }
    Ref<Mesh> medium_ground, slope_ground, bank_shrub, medium_bank_shrub, ivy, skyline_canopy;
    if (!import_optional_model(data, directory, "mediumGroundModel", medium_ground) ||
        !import_optional_model(data, directory, "slopeGroundModel", slope_ground) ||
        !import_optional_model(data, directory, "bankShrubModel", bank_shrub) ||
        !import_optional_model(data, directory, "mediumBankShrubModel", medium_bank_shrub) ||
        !import_optional_model(data, directory, "ivyModel", ivy) ||
        !import_optional_model(data, directory, "skylineCanopyModel", skyline_canopy)) {
        return false;
    }
    ivy_mesh_ = ivy;
    medium_bank_shrub_mesh_ = medium_bank_shrub;
    bank_shrub_mesh_ = bank_shrub;
    medium_ground_mesh_ = medium_ground;
    slope_ground_mesh_ = slope_ground;
    mesh_palette_ = loaded;
    close_mesh_palette_ = close;
    set_skyline_canopy_mesh(skyline_canopy);
    return true;
}

void Gam3RavineWorld::_ready() {
    if (!manifest_path_.is_empty() && sources_.empty()) {
        load_manifest(manifest_path_);
    }
}

void Gam3RavineWorld::_exit_tree() {
    focus_.reset();
    finish_pending(true);
}

void Gam3RavineWorld::_process(double) {
    Node3D *observer = nullptr;
    if (!observer_path_.is_empty()) {
        observer = Object::cast_to<Node3D>(get_node_or_null(observer_path_));
    } else if (Viewport *viewport = get_viewport()) {
        observer = viewport->get_camera_3d();
    }
    if (observer) {
        update_stream(observer->get_global_position());
    }
}

void Gam3RavineWorld::rebuild_wanted(Key focus) {
    const bool refresh_skyline = !skyline_.empty() && (!focus_ ||
        distance(gam3::ravine::horizon_key(*focus_), gam3::ravine::horizon_key(focus)) != 0 ||
        sources_.count(*focus_) != sources_.count(focus));
    focus_ = focus;
    if (refresh_skyline) {
        for (const auto &[key, node] : skyline_) {
            update_skyline_page(key);
        }
    }
    settled_ = false;
    select_keys(sources_, focus, view_radius_, wanted_);
    select_keys(horizon_.pages, gam3::ravine::horizon_key(focus), horizon_radius_, wanted_horizon_);
}

void Gam3RavineWorld::update_skyline_page(Key key) {
    const auto item = skyline_.find(key);
    if (item == skyline_.end()) {
        return;
    }
    bool show = focus_ && sources_.count(*focus_) && !horizon_resident_.count(key) &&
                distance(key, gam3::ravine::horizon_key(*focus_)) >= 2;
    // A stale near owner may outlive the horizon page during a long camera move.
    // Even one such child owns the page in preference to the sparse surface.
    constexpr int side = gam3::ravine::horizon_page_cells;
    for (int z = 0; show && z < side; ++z) {
        for (int x = 0; show && x < side; ++x) {
            show = !resident_.count({key.x * side + x, key.z * side + z});
        }
    }
    if (show != item->second.terrain->is_visible()) {
        item->second.terrain->set_visible(show);
        if (item->second.stands.is_valid()) {
            const int count = item->second.stands->get_instance_count();
            visible_skyline_stands_ += show ? count : -count;
        }
        visible_skyline_pages_ += show ? 1 : -1;
    }
}

bool Gam3RavineWorld::evict_one(Key focus) {
    const int64_t fine_radius = std::min(fine_radius_, view_radius_);
    for (auto it = resident_.begin(); it != resident_.end(); ++it) {
        Resident &chunk = it->second;
        const int64_t rings = distance(it->first, focus);
        if (rings > static_cast<int64_t>(view_radius_) + 1) {
            const Key page = gam3::ravine::horizon_key(it->first);
            if (distance(page, gam3::ravine::horizon_key(focus)) <= horizon_radius_ && horizon_.pages.count(page) &&
                !horizon_resident_.count(page) && !failed_horizon_.count(page)) {
                schedule_horizon(page);
                return true;
            }
            Node3D *old = chunk.root;
            close_dirty_ = close_dirty_ || !chunk.close.empty();
            resident_.erase(it);
            rebuild_horizon_page(page);
            remove_child(old);
            old->queue_free();
            return true;
        }
        if (chunk.fine && rings > fine_radius + 1) {
            chunk.cover->show();
            chunk.root->remove_child(chunk.fine);
            chunk.fine->queue_free();
            chunk.fine = nullptr;
            chunk.fine_count = 0;
            chunk.fine_grass_batches = 0;
            chunk.fine_grass_instances = 0;
            close_dirty_ = close_dirty_ || !chunk.close.empty();
            chunk.close.clear();
            return true;
        }
    }
    return false;
}

bool Gam3RavineWorld::evict_horizon(Key center) {
    const Key page_focus = gam3::ravine::horizon_key(center);
    for (auto it = horizon_resident_.begin(); it != horizon_resident_.end(); ++it) {
        if (distance(it->first, page_focus) > static_cast<int64_t>(horizon_radius_) + 1) {
            remove_child(it->second.root);
            it->second.root->queue_free();
            const Key page = it->first;
            horizon_resident_.erase(it);
            update_skyline_page(page);
            return true;
        }
    }
    return false;
}

void Gam3RavineWorld::update_stream(const Vector3 &world_position) {
    if (sources_.empty() || !is_inside_tree()) {
        return;
    }
    const Vector3 local = to_local(world_position);
    const double x = std::floor(static_cast<double>(local.x) / cell_size_);
    const double z = std::floor(static_cast<double>(local.z) / cell_size_);
    if (!valid_cell(x, z)) {
        return;
    }
    const Key focus{static_cast<int32_t>(x), static_cast<int32_t>(z)};
    if (!focus_ || focus.x != focus_->x || focus.z != focus_->z) {
        rebuild_wanted(focus);
    }
    update_close_foliage(local);
    if (pending_) {
        finish_pending(false);
        return;
    }
    if (evict_one(focus) || evict_horizon(focus)) {
        return;
    }
    if (prefer_horizon_ && schedule_horizon()) {
        return;
    }

    const int64_t fine_radius = std::min(fine_radius_, view_radius_);
    for (const Key &key : wanted_) {
        const auto it = resident_.find(key);
        if (it == resident_.end()) {
            if (!failed_cover_.count(key)) {
                schedule(key, false);
                return;
            }
        } else if (distance(key, focus) <= fine_radius && !it->second.fine && !failed_fine_.count(key)) {
            schedule(key, true);
            return;
        }
    }
    if (schedule_horizon()) {
        return;
    }
    if (!settled_) {
        settled_ = true;
        emit_signal("stream_settled", get_stats());
    }
}

void Gam3RavineWorld::read_cell(String height, String objects, bool slope_ground, bool bank_shrubs,
                               double bank_shrub_split, bool ivy_vines) {
    Decoded decoded;
    if (!height.is_empty()) {
        const Ref<FileAccess> file = FileAccess::open(height, FileAccess::READ);
        const auto width = static_cast<uint64_t>(resolution_);
        const auto bytes = width * width * 2;
        if (file.is_null() || file->get_length() != bytes) {
            decoded.error = String("Invalid ravine height grid: ") + height;
        } else {
            const PackedByteArray raw = file->get_buffer(bytes);
            const auto size = static_cast<std::size_t>(raw.size());
            if (!gam3::ravine::decode_heights(raw.ptr(), size, resolution_, terrain_minimum_, terrain_maximum_, decoded.heights)) {
                decoded.error = String("Cannot decode ravine heights: ") + height;
            }
        }
    }
    if (decoded.error.is_empty()) {
        const Ref<FileAccess> file = FileAccess::open(objects, FileAccess::READ);
        if (file.is_null() || file->get_length() > std::numeric_limits<int32_t>::max() ||
            file->get_length() % gam3::ravine::record_size != 0) {
            decoded.error = String("Invalid ravine placement file: ") + objects;
        } else {
            const auto length = file->get_length();
            const PackedByteArray raw = file->get_buffer(length);
            const auto size = static_cast<std::size_t>(raw.size());
            auto *pitch = slope_ground ? &decoded.ground_pitch : nullptr;
            if (size != length || !gam3::ravine::decode_placements(raw.ptr(), size, cell_size_, decoded.batches,
                                                                   pitch, bank_shrubs, bank_shrub_split, ivy_vines,
                                                                   height.is_empty() && pack_grass_microcells_,
                                                                   height.is_empty() && pack_shrub_quadrants_)) {
                decoded.error = String("Cannot decode ravine placements: ") + objects;
            }
        }
    }
    const std::lock_guard<std::mutex> lock(mailbox_mutex_);
    mailbox_.emplace(std::move(decoded));
}

void Gam3RavineWorld::schedule(Key key, bool fine) {
    const Source &source = sources_.at(key);
    const Callable task = callable_mp(this, &Gam3RavineWorld::read_cell).bind(
        fine ? String() : source.height, fine ? source.objects : source.proxy,
        !fine && slope_ground_, bank_shrubs_, bank_shrub_split_, ivy_vines_);
    const int64_t id = WorkerThreadPool::get_singleton()->add_task(task, false, "Read ravine cell");
    pending_ = Pending{id, key, fine ? Tier::Fine : Tier::Cover};
    prefer_horizon_ = true;
}

void Gam3RavineWorld::finish_pending(bool wait) {
    if (!pending_) {
        return;
    }
    WorkerThreadPool *pool = WorkerThreadPool::get_singleton();
    const Pending request = *pending_;
    if (!wait && !pool->is_task_completed(request.task)) {
        return;
    }
    pool->wait_for_task_completion(request.task);
    pending_.reset();
    std::optional<Decoded> decoded;
    {
        const std::lock_guard<std::mutex> lock(mailbox_mutex_);
        decoded.swap(mailbox_);
    }
    if (request.tier == Tier::Horizon) {
        if (!focus_ || distance(request.key, gam3::ravine::horizon_key(*focus_)) > horizon_radius_) {
            return;
        }
        if (!decoded || !decoded->error.is_empty()) {
            UtilityFunctions::push_error(decoded ? decoded->error : String("Ravine worker did not return a horizon page"));
            failed_horizon_.insert(request.key);
        } else {
            activate_horizon(request.key, std::move(decoded->horizon));
        }
        return;
    }
    const bool fine = request.tier == Tier::Fine;
    const int radius = fine ? std::min(fine_radius_, view_radius_) : view_radius_;
    if (!focus_ || distance(request.key, *focus_) > radius) {
        return;
    }
    if (!decoded || !decoded->error.is_empty()) {
        UtilityFunctions::push_error(decoded ? decoded->error : String("Ravine worker did not return a cell"));
        (fine ? failed_fine_ : failed_cover_).insert(request.key);
        return;
    }
    activate(request, std::move(*decoded));
}

void Gam3RavineWorld::activate(Pending request, Decoded &&decoded) {
    const bool is_fine = request.tier == Tier::Fine;
    if (is_fine) {
        const auto it = resident_.find(request.key);
        if (it == resident_.end()) {
            return;
        }
        Resident &chunk = it->second;
        int64_t count = 0;
        Node3D *fine = make_batches(decoded.batches, count, request.tier, &chunk);
        fine->set_name("Fine");
        if (adaptive_medium_) {
            add_terrain(fine, chunk.heights, request.key);
        }
        if (ground_collision_) {
            add_collision(fine, chunk.heights);
        }
        chunk.root->add_child(fine);
        chunk.fine = fine;
        chunk.fine_count = count;
        chunk.cover->hide();
    } else {
        Node3D *root = memnew(Node3D);
        root->set_name(String("Cell_") + String::num_int64(request.key.x) + "_" + String::num_int64(request.key.z));
        root->set_position(Vector3(request.key.x * cell_size_, 0, request.key.z * cell_size_));
        int64_t count = 0;
        Node3D *cover = make_batches(decoded.batches, count, request.tier, nullptr, decoded.ground_pitch);
        cover->set_name("Coarse");
        if (adaptive_medium_) {
            add_terrain(cover, decoded.heights, request.key, &decoded.batches);
        } else {
            add_terrain(root, decoded.heights, request.key);
        }
        root->add_child(cover);
        add_child(root);
        Resident chunk{root, cover, nullptr, std::move(decoded.heights), count, 0};
        resident_.emplace(request.key, std::move(chunk));
        rebuild_horizon_page(gam3::ravine::horizon_key(request.key));
    }
    emit_signal("cell_changed", Vector2i(request.key.x, request.key.z), is_fine);
}

Dictionary Gam3RavineWorld::get_observer_terrain(const Vector3 &world_position) const {
    int checked = 0;
    int missing = 0;
    if (is_inside_tree() && !sources_.empty()) {
        const Vector3 local = to_local(world_position);
        const double cx = std::floor(static_cast<double>(local.x) / cell_size_);
        const double cz = std::floor(static_cast<double>(local.z) / cell_size_);
        for (int dz = -1; dz <= 1; ++dz) {
            for (int dx = -1; dx <= 1; ++dx) {
                if (!valid_cell(cx + dx, cz + dz)) {
                    continue;
                }
                const Key key{static_cast<int32_t>(cx + dx), static_cast<int32_t>(cz + dz)};
                if (!sources_.count(key)) {
                    continue;
                }
                ++checked;
                if (resident_.count(key)) {
                    continue;
                }
                const auto page = horizon_resident_.find(gam3::ravine::horizon_key(key));
                if (page == horizon_resident_.end() || !page->second.draw ||
                    std::none_of(page->second.children.begin(), page->second.children.end(),
                                 [key](const HorizonCell &cell) { return cell.key.x == key.x && cell.key.z == key.z; })) {
                    ++missing;
                }
            }
        }
    }
    Dictionary result;
    result["checked"] = checked;
    result["missing"] = missing;
    return result;
}

Dictionary Gam3RavineWorld::get_stats() const {
    Dictionary result;
    int64_t fine = 0;
    int64_t fine_grass_batches = 0;
    int64_t fine_grass_instances = 0;
    int64_t visible_proxy_instances = 0;
    int64_t visible_fine_instances = 0;
    int64_t resident_proxy_instances = 0;
    int64_t close_instances = 0;
    for (const auto &[key, chunk] : resident_) {
        resident_proxy_instances += chunk.proxy_count;
        if (chunk.fine) {
            ++fine;
            visible_fine_instances += chunk.fine_count;
            fine_grass_instances += chunk.fine_grass_instances;
            fine_grass_batches += chunk.fine_grass_batches;
            for (const auto &[slot, layer] : chunk.close) {
                close_instances += static_cast<int64_t>(layer.trees.size()) - layer.visible_cards;
            }
        } else {
            visible_proxy_instances += chunk.proxy_count;
        }
    }
    result["terrain_cells"] = static_cast<int64_t>(resident_.size());
    result["fine_cells"] = fine;
    result["proxy_cells"] = static_cast<int64_t>(resident_.size()) - fine;
    result["visible_fine_instances"] = visible_fine_instances;
    result["fine_grass_batches"] = fine_grass_batches;
    result["fine_grass_instances"] = fine_grass_instances;
    result["close_instances"] = close_instances;
    result["visible_proxy_instances"] = visible_proxy_instances;
    result["resident_proxy_instances"] = resident_proxy_instances;
    result["pending"] = pending_.has_value();
    result["failed_cells"] = static_cast<int64_t>(failed_cover_.size() + failed_fine_.size());
    int64_t horizon_cells = 0;
    int64_t horizon_crowns = 0;
    int64_t horizon_resident_cells = 0;
    for (const auto &[key, page] : horizon_resident_) {
        horizon_cells += page.visible_cells;
        horizon_crowns += page.visible_crowns;
        horizon_resident_cells += static_cast<int64_t>(page.children.size());
    }
    result["skyline_pages"] = visible_skyline_pages_;
    if (has_skyline_canopy_) result["skyline_stands"] = visible_skyline_stands_;
    result["horizon_pages"] = static_cast<int64_t>(horizon_resident_.size());
    result["horizon_resident_cells"] = horizon_resident_cells;
    result["horizon_visible_cells"] = horizon_cells;
    result["horizon_instances"] = horizon_crowns;
    result["failed_horizon_pages"] = static_cast<int64_t>(failed_horizon_.size());
    return result;
}

Ref<Mesh> Gam3RavineWorld::mesh_for(std::size_t batch_id, Tier tier) {
    const auto slot = gam3::ravine::palette_slot(batch_id);
    if (batch_id == gam3::ravine::ivy_batch && ivy_mesh_.is_valid()) {
        return ivy_mesh_;
    }
    if (batch_id == gam3::ravine::bank_shrub_batch || batch_id == gam3::ravine::high_bank_shrub_batch) {
        if (tier == Tier::Cover && medium_bank_shrub_mesh_.is_valid()) {
            return medium_bank_shrub_mesh_;
        }
        if (bank_shrub_mesh_.is_valid()) {
            return bank_shrub_mesh_;
        }
    }
    if (tier == Tier::Cover && slot == 3) {
        if (slope_ground_ && slope_ground_mesh_.is_valid()) {
            return slope_ground_mesh_;
        }
        if (medium_ground_mesh_.is_valid()) {
            return medium_ground_mesh_;
        }
    }
    if (slot < static_cast<std::size_t>(mesh_palette_.size())) {
        const Variant item = mesh_palette_[slot];
        const Ref<Mesh> mesh(item);
        if (mesh.is_valid()) {
            return mesh;
        }
    }
    if (fallback_meshes_[slot].is_valid()) {
        return fallback_meshes_[slot];
    }
    Ref<ArrayMesh> result;
    result.instantiate();
    if (slot == 0 || slot == 1 || slot == 6) {
        const float scale = slot == 0 ? 1.0f : slot == 1 ? 0.34f : 0.88f;
        if (slot != 6) {
            Ref<CylinderMesh> trunk;
            trunk.instantiate();
            trunk->set_height(7.0f * scale);
            trunk->set_top_radius(.16f * scale);
            trunk->set_bottom_radius(.28f * scale);
            trunk->set_radial_segments(6);
            trunk->set_rings(0);
            append_preview(result, trunk, Vector3(0, 3.5f * scale, 0), Color(.30f, .19f, .11f));
        }
        Ref<SphereMesh> crown;
        crown.instantiate();
        crown->set_radius((slot == 6 ? 4.9f : 2.8f) * scale);
        crown->set_height(6.0f * scale);
        crown->set_radial_segments(8);
        crown->set_rings(3);
        append_preview(result, crown, Vector3(0, 9.0f * scale, 0), Color(.19f, .36f, .16f));
    } else if (slot == 3) {
        append_grass_preview(result);
    } else if (slot == 4) {
        Ref<BoxMesh> rock;
        rock.instantiate();
        rock->set_size(Vector3(5.0f, 6.0f, 4.0f));
        append_preview(result, rock, Vector3(0, 3, 0), Color(.35f, .32f, .27f));
    } else {
        const float height = slot == 2 ? 1.2f : 2.0f;
        Ref<SphereMesh> plant;
        plant.instantiate();
        plant->set_radius(slot == 2 ? .64f : .22f);
        plant->set_height(height);
        plant->set_radial_segments(6);
        plant->set_rings(2);
        append_preview(result, plant, Vector3(0, height * .5f, 0), Color(.22f, .33f, .10f));
    }
    fallback_meshes_[slot] = result;
    return result;
}

Transform3D Gam3RavineWorld::placement_transform(const Placement &placement, float pitch) {
    Basis basis(Vector3(0, 1, 0), placement.yaw);
    if (pitch != 0) {
        // A positive pitch raises the model's +Z edge, around its local +X contour axis.
        basis = basis * Basis(Vector3(1, 0, 0), -pitch);
    }
    return Transform3D(basis.scaled(Vector3(placement.scale, placement.scale, placement.scale)),
                       Vector3(placement.x, placement.y, placement.z));
}

Node3D *Gam3RavineWorld::make_batches(const Batches &batches, int64_t &count, Tier tier, Resident *fine,
                                      const std::vector<std::int8_t> &ground_pitch) {
    Node3D *node = memnew(Node3D);
    for (std::size_t batch_id = 0; batch_id < batches.size(); ++batch_id) {
        const auto &placements = batches[batch_id];
        if (placements.empty()) {
            continue;
        }
        const auto slot = gam3::ravine::palette_slot(batch_id);
        const Ref<Mesh> mesh = mesh_for(batch_id, tier);
        const AABB mesh_bounds = mesh->get_aabb();
        Ref<MultiMesh> multi;
        multi.instantiate();
        multi->set_transform_format(MultiMesh::TRANSFORM_3D);
        multi->set_mesh(mesh);
        multi->set_instance_count(static_cast<int32_t>(placements.size()));
        PackedFloat32Array buffer;
        buffer.resize(static_cast<int64_t>(placements.size()) * 12);
        float *dst = buffer.ptrw();
        AABB bounds;
        bool first = true;
        const bool pitched = slot == 3 && !ground_pitch.empty();
        for (std::size_t i = 0; i < placements.size(); ++i) {
            const float pitch = pitched ? ground_pitch[i] / 128.0f : 0;
            const Transform3D transform = placement_transform(placements[i], pitch);
            for (int row = 0; row < 3; ++row) {
                for (int col = 0; col < 3; ++col) {
                    *dst++ = transform.basis.rows[row][col];
                }
                *dst++ = transform.origin[row];
            }
            const AABB bounds_this = transform.xform(mesh_bounds);
            bounds = first ? bounds_this : bounds.merge(bounds_this);
            first = false;
        }
        multi->set_buffer(buffer);
        multi->set_custom_aabb(bounds.grow(.65f));
        MultiMeshInstance3D *batch = memnew(MultiMeshInstance3D);
        if (batch_id >= gam3::ravine::first_shrub_quadrant) {
            batch->set_name(String("Layer_2_Shrub_") + String::num_int64(batch_id - gam3::ravine::first_shrub_quadrant));
        } else if (batch_id >= gam3::ravine::first_grass_microcell) {
            batch->set_name(String("Layer_3_Grass_") + String::num_int64(batch_id - gam3::ravine::first_grass_microcell));
        } else if (batch_id == gam3::ravine::ivy_batch) {
            batch->set_name("Layer_5_Ivy");
        } else if (slot == 2 && batch_id != slot) {
            batch->set_name(batch_id == gam3::ravine::high_bank_shrub_batch ? "Layer_2_Bank_High" : "Layer_2_Bank");
        } else {
            batch->set_name(String("Layer_") + String::num_int64(slot));
        }
        batch->set_multimesh(multi);
        if (slot == 3 || slot == 6) {
            batch->set_cast_shadows_setting(GeometryInstance3D::SHADOW_CASTING_SETTING_OFF);
        }
        node->add_child(batch);
        if (fine && slot == 3) {
            ++fine->fine_grass_batches;
            fine->fine_grass_instances += static_cast<int64_t>(placements.size());
        }
        if (fine && slot < 2 && slot < static_cast<std::size_t>(close_mesh_palette_.size())) {
            register_close_layer(*fine, slot, placements, multi);
        }
        count += static_cast<int64_t>(placements.size());
    }
    return node;
}

Ref<Material> Gam3RavineWorld::ground_surface_material() {
    if (ground_material_.is_valid()) {
        return ground_material_;
    }
    if (fallback_ground_.is_null()) {
        Ref<StandardMaterial3D> native = material(Color(1, 1, 1));
        native->set_flag(BaseMaterial3D::FLAG_ALBEDO_FROM_VERTEX_COLOR, true);
        fallback_ground_ = native;
    }
    return fallback_ground_;
}

Ref<Material> Gam3RavineWorld::water_surface_material() {
    if (water_material_.is_valid()) {
        return water_material_;
    }
    if (fallback_water_.is_null()) {
        fallback_water_ = material(Color(.063f, .18f, .19f), .22f);
    }
    return fallback_water_;
}

void Gam3RavineWorld::add_terrain(Node3D *root, const std::vector<float> &heights, Key key,
                                  const Batches *medium) {
    const int n = resolution_;
    const float step = cell_size_ / (n - 1);
    const auto at = [n, &heights](int x, int z) {
        return heights[static_cast<std::size_t>(z) * n + x];
    };

    PackedInt32Array triangles;
    std::vector<int32_t> samples;
    if (medium) {
        gam3::ravine::MediumTerrain topology(n, cell_size_);
        for (const std::uint16_t code : sources_.at(key).medium_refinement) {
            topology.mark_refinement(code / 2, (code & 1) != 0);
        }
        if (water_) {
            topology.mark_shore([&](int x, int z) { return at(x, z) <= *water_; });
        }
        // The exporter fits ivy after adding terrain, rock and ordinary vine refinement.
        for (unsigned slot : {4u, 5u}) {
            for (const auto &p : (*medium)[slot]) {
                topology.mark_landmark(p.x, p.z, p.scale, slot);
            }
        }
        std::vector<int32_t> remap(heights.size(), -1);
        const auto compact = [&](int sample) {
            auto &index = remap[sample];
            if (index < 0) {
                index = static_cast<int32_t>(samples.size());
                samples.push_back(sample);
            }
            return index;
        };
        topology.triangles([&](int a, int b, int c) {
            // Godot draws clockwise top faces.
            triangles.append(compact(a));
            triangles.append(compact(c));
            triangles.append(compact(b));
        });
    } else {
        triangles.resize(static_cast<int64_t>(n - 1) * (n - 1) * 6);
        auto *index = triangles.ptrw();
        for (int z = 0; z < n - 1; ++z) {
            for (int x = 0; x < n - 1; ++x) {
                const int i = z * n + x;
                for (int vertex : {i, i + 1, i + n, i + 1, i + n + 1, i + n}) {
                    *index++ = vertex;
                }
            }
        }
    }
    const auto count = static_cast<int64_t>(medium ? samples.size() : heights.size());
    PackedVector3Array points, normals;
    PackedVector2Array uv;
    PackedColorArray colors;
    points.resize(count);
    normals.resize(count);
    uv.resize(count);
    colors.resize(count);
    auto *p = points.ptrw();
    auto *normal = normals.ptrw();
    auto *texcoord = uv.ptrw();
    auto *shade = colors.ptrw();
    for (int64_t vertex = 0; vertex < count; ++vertex) {
        const int id = medium ? samples[vertex] : static_cast<int>(vertex);
        const int x = id % n, z = id / n;
        const int left = std::max(0, x - 1), right = std::min(n - 1, x + 1);
        const int back = std::max(0, z - 1), front = std::min(n - 1, z + 1);
        const Vector3 up = Vector3((at(left, z) - at(right, z)) / (step * (right - left)), 1,
                                   (at(x, back) - at(x, front)) / (step * (front - back))).normalized();
        p[vertex] = terrain_vertex(heights, n, step, x, z);
        normal[vertex] = up;
        texcoord[vertex] = Vector2((key.x * cell_size_ + x * step) * .25f,
                                   (key.z * cell_size_ + z * step) * .25f);
        const float steep = std::clamp((.85f - static_cast<float>(up.y)) * 2.2f, 0.0f, 1.0f);
        shade[vertex] = Color(.27f, .33f, .20f).lerp(Color(.40f, .36f, .29f), steep);
    }
    gam3::ravine::WaterSurface water(water_.value_or(0));
    const bool wet_cell = water_ && std::any_of(heights.begin(), heights.end(), [this](float h) { return h < *water_; });
    if (wet_cell) {
        const int32_t *indices = triangles.ptr();
        for (int64_t i = 0; i < triangles.size(); i += 3) {
            water.add_triangle(p[indices[i]], p[indices[i + 1]], p[indices[i + 2]], Vector2(), cell_size_);
        }
    }
    Array arrays;
    arrays.resize(Mesh::ARRAY_MAX);
    arrays[Mesh::ARRAY_VERTEX] = points;
    arrays[Mesh::ARRAY_NORMAL] = normals;
    arrays[Mesh::ARRAY_TEX_UV] = uv;
    arrays[Mesh::ARRAY_COLOR] = colors;
    arrays[Mesh::ARRAY_INDEX] = triangles;
    Ref<ArrayMesh> mesh;
    mesh.instantiate();
    mesh->add_surface_from_arrays(Mesh::PRIMITIVE_TRIANGLES, arrays);
    MeshInstance3D *surface = memnew(MeshInstance3D);
    surface->set_name("Terrain");
    surface->set_mesh(mesh);
    surface->set_material_override(ground_surface_material());
    root->add_child(surface);

    if (wet_cell) {
        water.attach(root, water_surface_material());
    }
}

void Gam3RavineWorld::add_collision(Node3D *root, const std::vector<float> &heights) const {
    const int n = resolution_;
    const float step = cell_size_ / (n - 1);
    PackedVector3Array faces;
    faces.resize(static_cast<int64_t>(n - 1) * (n - 1) * 6);
    Vector3 *out = faces.ptrw();
    for (int z = 0; z < n - 1; ++z) {
        for (int x = 0; x < n - 1; ++x) {
            const Vector3 a = terrain_vertex(heights, n, step, x, z);
            const Vector3 b = terrain_vertex(heights, n, step, x + 1, z);
            const Vector3 c = terrain_vertex(heights, n, step, x, z + 1);
            const Vector3 d = terrain_vertex(heights, n, step, x + 1, z + 1);
            for (const Vector3 &v : {a, b, c, b, d, c}) {
                *out++ = v;
            }
        }
    }
    Ref<ConcavePolygonShape3D> shape;
    shape.instantiate();
    shape->set_faces(faces);
    StaticBody3D *body = memnew(StaticBody3D);
    CollisionShape3D *collision = memnew(CollisionShape3D);
    collision->set_shape(shape);
    body->add_child(collision);
    root->add_child(body);
}
