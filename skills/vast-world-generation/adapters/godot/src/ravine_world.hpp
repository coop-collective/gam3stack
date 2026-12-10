#pragma once

#include "horizon.hpp"

#include <godot_cpp/classes/material.hpp>
#include <godot_cpp/classes/mesh.hpp>
#include <godot_cpp/classes/node3d.hpp>
#include <godot_cpp/variant/array.hpp>
#include <godot_cpp/variant/dictionary.hpp>
#include <godot_cpp/variant/node_path.hpp>
#include <godot_cpp/variant/vector2.hpp>
#include <godot_cpp/variant/vector2i.hpp>

#include <map>
#include <mutex>
#include <optional>
#include <set>

class Gam3RavineWorld : public godot::Node3D {
    GDCLASS(Gam3RavineWorld, godot::Node3D)

public:
    void _ready() override;
    void _exit_tree() override;
    void _process(double delta) override;

    bool load_manifest(const godot::String &path);
    bool load_palette(const godot::String &path);
    void update_stream(const godot::Vector3 &world_position);
    godot::Dictionary get_stats() const;
    godot::Array get_views() const { return views_; }

    void set_manifest_path(const godot::String &path) { manifest_path_ = path; }
    godot::String get_manifest_path() const { return manifest_path_; }
    void set_observer_path(const godot::NodePath &path) { observer_path_ = path; }
    godot::NodePath get_observer_path() const { return observer_path_; }
    void set_mesh_palette(const godot::Array &palette) { mesh_palette_ = palette; }
    godot::Array get_mesh_palette() const { return mesh_palette_; }
    void set_ground_material(const godot::Ref<godot::Material> &material) { ground_material_ = material; }
    godot::Ref<godot::Material> get_ground_material() const { return ground_material_; }
    void set_water_material(const godot::Ref<godot::Material> &material) { water_material_ = material; }
    godot::Ref<godot::Material> get_water_material() const { return water_material_; }
    void set_fine_radius(int radius);
    int get_fine_radius() const { return fine_radius_; }
    void set_view_radius(int radius);
    int get_view_radius() const { return view_radius_; }
    void set_horizon_radius(int radius);
    int get_horizon_radius() const { return horizon_radius_; }
    void set_ground_collision(bool enabled) { ground_collision_ = enabled; }
    bool get_ground_collision() const { return ground_collision_; }

protected:
    static void _bind_methods();

private:
    using Key = gam3::ravine::Key;
    using Batches = gam3::ravine::Batches;
    using HorizonCell = gam3::ravine::HorizonCell;

    enum class Tier { Cover, Fine, Horizon };

    struct Source {
        godot::String height;
        godot::String objects;
        godot::String proxy;
    };
    struct Decoded {
        Batches batches;
        std::vector<float> heights;
        std::vector<HorizonCell> horizon;
        godot::String error;
    };
    struct Pending {
        int64_t task;
        Key key;
        Tier tier;
    };
    struct Resident {
        godot::Node3D *root;
        godot::Node3D *cover;
        godot::Node3D *fine = nullptr;
        std::vector<float> heights;
        int64_t proxy_count = 0;
        int64_t fine_count = 0;
    };
    struct HorizonSource {
        godot::String path;
        std::size_t children = 0;
    };
    struct HorizonLayout {
        std::vector<godot::Vector2> vertices;
        std::vector<int32_t> indices;
        std::map<Key, HorizonSource> pages;
    };
    struct HorizonPage {
        godot::Node3D *root;
        godot::Node3D *draw = nullptr;
        std::vector<HorizonCell> children;
        int64_t visible_cells = 0;
        int64_t visible_crowns = 0;
    };

    static bool parse_horizon(const godot::Variant &value, const godot::String &directory, float cell_size,
                              const std::map<Key, Source> &sources, HorizonLayout &layout);
    void read_cell(godot::String height, godot::String objects);
    void schedule(Key key, bool fine);
    void read_horizon(godot::String path, godot::Vector2i coordinate);
    void schedule_horizon(Key key);
    bool schedule_horizon();
    void activate_horizon(Key key, std::vector<HorizonCell> &&children);
    void rebuild_horizon_page(Key key);
    void finish_pending(bool wait);
    void rebuild_wanted(Key focus);
    bool evict_one(Key focus);
    bool evict_horizon(Key focus);
    void activate(Pending request, Decoded &&decoded);
    godot::Node3D *make_batches(const Batches &batches, int64_t &count);
    godot::Ref<godot::Mesh> mesh_for(std::size_t slot);
    godot::Ref<godot::Material> ground_surface_material();
    godot::Ref<godot::Material> water_surface_material();
    void add_terrain(godot::Node3D *root, const std::vector<float> &heights, Key key);
    void add_collision(godot::Node3D *root, const std::vector<float> &heights) const;

    godot::String manifest_path_;
    godot::NodePath observer_path_;
    godot::Array mesh_palette_;
    godot::Array views_;
    godot::Ref<godot::Material> ground_material_;
    godot::Ref<godot::Material> water_material_;
    godot::Ref<godot::Material> fallback_ground_;
    godot::Ref<godot::Material> fallback_water_;
    std::array<godot::Ref<godot::Mesh>, gam3::ravine::palette_size> fallback_meshes_;
    int fine_radius_ = 1;
    int view_radius_ = 3;
    int horizon_radius_ = 6;
    bool ground_collision_ = true;
    bool settled_ = false;
    float cell_size_ = 128;
    int resolution_ = 65;
    float terrain_minimum_ = -24;
    float terrain_maximum_ = 192;
    std::optional<float> water_;
    std::map<Key, Source> sources_;
    std::map<Key, Resident> resident_;
    HorizonLayout horizon_;
    std::map<Key, HorizonPage> horizon_resident_;
    std::set<Key> failed_cover_;
    std::set<Key> failed_fine_;
    std::set<Key> failed_horizon_;
    std::optional<Key> focus_;
    std::vector<Key> wanted_;
    std::vector<Key> wanted_horizon_;
    bool prefer_horizon_ = false;
    std::optional<Pending> pending_;
    std::mutex mailbox_mutex_;
    std::optional<Decoded> mailbox_;
};
