#pragma once

#include "horizon.hpp"

#include <godot_cpp/classes/material.hpp>
#include <godot_cpp/classes/mesh.hpp>
#include <godot_cpp/classes/mesh_instance3d.hpp>
#include <godot_cpp/classes/multi_mesh.hpp>
#include <godot_cpp/classes/multi_mesh_instance3d.hpp>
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
    godot::Dictionary get_observer_terrain(const godot::Vector3 &world_position) const;
    godot::Dictionary get_moss_cover() const { return moss_cover_.duplicate(); }
    godot::Dictionary get_ground_cover() const { return ground_cover_.duplicate(); }
    godot::Array get_views() const { return views_; }

    void set_manifest_path(const godot::String &path) { manifest_path_ = path; }
    godot::String get_manifest_path() const { return manifest_path_; }
    void set_observer_path(const godot::NodePath &path) { observer_path_ = path; }
    godot::NodePath get_observer_path() const { return observer_path_; }
    void set_mesh_palette(const godot::Array &palette);
    void set_skyline_canopy_mesh(const godot::Ref<godot::Mesh> &mesh);
    godot::Ref<godot::Mesh> get_skyline_canopy_mesh() const { return skyline_canopy_mesh_; }
    godot::Array get_mesh_palette() const { return mesh_palette_; }
    void set_bank_shrub_mesh(const godot::Ref<godot::Mesh> &mesh) { bank_shrub_mesh_ = mesh; }
    godot::Ref<godot::Mesh> get_bank_shrub_mesh() const { return bank_shrub_mesh_; }
    void set_medium_bank_shrub_mesh(const godot::Ref<godot::Mesh> &mesh) { medium_bank_shrub_mesh_ = mesh; }
    godot::Ref<godot::Mesh> get_medium_bank_shrub_mesh() const { return medium_bank_shrub_mesh_; }
    void set_ivy_mesh(const godot::Ref<godot::Mesh> &mesh) { ivy_mesh_ = mesh; }
    godot::Ref<godot::Mesh> get_ivy_mesh() const { return ivy_mesh_; }
    void set_slope_ground_mesh(const godot::Ref<godot::Mesh> &mesh) { slope_ground_mesh_ = mesh; }
    godot::Ref<godot::Mesh> get_slope_ground_mesh() const { return slope_ground_mesh_; }
    void set_medium_ground_mesh(const godot::Ref<godot::Mesh> &mesh) { medium_ground_mesh_ = mesh; }
    godot::Ref<godot::Mesh> get_medium_ground_mesh() const { return medium_ground_mesh_; }
    void set_close_mesh_palette(const godot::Array &palette) { close_mesh_palette_ = palette; }
    godot::Array get_close_mesh_palette() const { return close_mesh_palette_; }
    void set_close_foliage_enabled(bool enabled);
    bool get_close_foliage_enabled() const { return close_foliage_enabled_; }
    void set_close_foliage_limit(int limit);
    int get_close_foliage_limit() const { return close_foliage_limit_; }
    void set_ground_material(const godot::Ref<godot::Material> &material);
    godot::Ref<godot::Material> get_ground_material() const { return ground_material_; }
    void set_water_material(const godot::Ref<godot::Material> &material) { water_material_ = material; }
    godot::Ref<godot::Material> get_water_material() const { return water_material_; }
    void set_fine_grass_microcells(bool enabled) { fine_grass_microcells_ = enabled; }
    bool get_fine_grass_microcells() const { return fine_grass_microcells_; }
    void set_fine_shrub_quadrants(bool enabled) { fine_shrub_quadrants_ = enabled; }
    bool get_fine_shrub_quadrants() const { return fine_shrub_quadrants_; }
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
    using Placement = gam3::ravine::Placement;
    using Batches = gam3::ravine::Batches;
    using HorizonCell = gam3::ravine::HorizonCell;

    enum class Tier { Cover, Fine, Horizon };
    static constexpr int close_bucket_axis = 8;
    static constexpr float close_enter_m = 18;
    static constexpr float close_exit_m = 23;

    struct Source {
        godot::String height;
        godot::String objects;
        godot::String proxy;
        std::vector<std::uint16_t> medium_refinement;
    };
    struct Decoded {
        Batches batches;
        std::vector<std::int8_t> ground_pitch;
        std::vector<float> heights;
        std::vector<HorizonCell> horizon;
        godot::String error;
    };
    struct Pending {
        int64_t task;
        Key key;
        Tier tier;
    };
    struct CloseLayer {
        godot::Ref<godot::Mesh> mesh;
        godot::Ref<godot::MultiMesh> cards;
        godot::MultiMeshInstance3D *full = nullptr;
        std::vector<Placement> trees;
        std::vector<uint32_t> card_to_tree;
        std::vector<uint32_t> tree_to_card;
        std::array<std::vector<uint32_t>, close_bucket_axis * close_bucket_axis> buckets;
        uint32_t visible_cards = 0;
    };
    struct CloseIdentity {
        Key tile;
        std::size_t slot;
        uint32_t index;

        bool operator<(const CloseIdentity &other) const {
            return std::tie(tile, slot, index) < std::tie(other.tile, other.slot, other.index);
        }
    };
    struct Resident {
        godot::Node3D *root;
        godot::Node3D *cover;
        godot::Node3D *fine = nullptr;
        std::vector<float> heights;
        int64_t proxy_count = 0;
        int64_t fine_count = 0;
        int64_t fine_grass_instances = 0;
        int fine_grass_batches = 0;
        std::map<std::size_t, CloseLayer> close;
    };
    struct HorizonSource {
        godot::String path;
        std::size_t children = 0;
        godot::Vector2i lower{gam3::ravine::horizon_page_cells, gam3::ravine::horizon_page_cells};
        godot::Vector2i upper{0, 0}; // Exclusive child-cell bounds in page-local coordinates.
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

    static godot::MeshInstance3D *page_surface(const godot::Array &arrays, const char *name, const godot::Ref<godot::Material> &material);
    struct SkylinePage {
        godot::Array terrain;
        std::vector<godot::Transform3D> stands;
    };
    struct SkylineDraw {
        godot::MeshInstance3D *terrain;
        godot::Ref<godot::MultiMesh> stands;
        std::vector<godot::Transform3D> placements;
    };
    void refresh_skyline_mesh();
    void configure_skyline_batch(SkylineDraw &draw);
    static bool read_skyline(const godot::String &path, const HorizonLayout &horizon, float cell_size,
                             float minimum, float maximum, std::map<Key, SkylinePage> &arrays, bool &has_stands);
    void install_skyline(std::map<Key, SkylinePage> &arrays);
    void update_skyline_page(Key key);
    static bool parse_horizon(const godot::Variant &value, const godot::String &directory, float cell_size,
                              const std::map<Key, Source> &sources, HorizonLayout &layout);
    void read_cell(godot::String height, godot::String objects, bool slope_ground, bool bank_shrubs, double bank_shrub_split, bool ivy_vines);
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
    godot::Node3D *make_batches(const Batches &batches, int64_t &count, Tier tier, Resident *fine = nullptr,
                                const std::vector<std::int8_t> &ground_pitch = {});
    static godot::Transform3D placement_transform(const Placement &placement, float pitch = 0);
    void register_close_layer(Resident &tile, std::size_t slot, const std::vector<Placement> &trees,
                              const godot::Ref<godot::MultiMesh> &cards);
    int close_bucket(float position) const;
    void update_close_foliage(const godot::Vector3 &local);
    bool set_close_card_visible(const CloseIdentity &identity, bool visible);
    void update_close_batch(Key key, std::size_t slot, const std::vector<CloseIdentity> &selected);
    godot::Ref<godot::Mesh> mesh_for(std::size_t batch_id, Tier tier);
    godot::Ref<godot::Material> ground_surface_material();
    godot::Ref<godot::Material> water_surface_material();
    void add_terrain(godot::Node3D *root, const std::vector<float> &heights, Key key,
                     const Batches *medium = nullptr);
    void add_collision(godot::Node3D *root, const std::vector<float> &heights) const;

    godot::String manifest_path_;
    godot::NodePath observer_path_;
    godot::Array mesh_palette_;
    godot::Array close_mesh_palette_;
    godot::Ref<godot::Mesh> medium_ground_mesh_;
    godot::Ref<godot::Mesh> slope_ground_mesh_;
    godot::Ref<godot::Mesh> bank_shrub_mesh_;
    godot::Ref<godot::Mesh> medium_bank_shrub_mesh_;
    godot::Ref<godot::Mesh> ivy_mesh_;
    godot::Array views_;
    godot::Dictionary ground_cover_;
    godot::Dictionary moss_cover_;
    godot::Ref<godot::Material> ground_material_;
    godot::Ref<godot::Material> water_material_;
    godot::Ref<godot::Material> fallback_ground_;
    godot::Ref<godot::Material> fallback_water_;
    std::array<godot::Ref<godot::Mesh>, gam3::ravine::palette_size> fallback_meshes_;
    bool fine_grass_microcells_ = false;
    bool pack_grass_microcells_ = false;
    bool fine_shrub_quadrants_ = false;
    bool pack_shrub_quadrants_ = false;
    int fine_radius_ = 1;
    int view_radius_ = 3;
    int horizon_radius_ = 6;
    bool ground_collision_ = true;
    bool adaptive_medium_ = false;
    bool slope_ground_ = false;
    bool bank_shrubs_ = false;
    bool ivy_vines_ = false;
    double bank_shrub_split_ = gam3::ravine::no_bank_shrub_split;
    bool settled_ = false;
    bool close_foliage_enabled_ = true;
    bool close_dirty_ = false;
    int close_foliage_limit_ = 24;
    std::optional<godot::Vector3> close_observer_;
    std::vector<CloseIdentity> close_visible_;
    float cell_size_ = 128;
    int resolution_ = 65;
    float terrain_minimum_ = -24;
    float terrain_maximum_ = 192;
    std::optional<float> water_;
    std::map<Key, Source> sources_;
    std::map<Key, Resident> resident_;
    HorizonLayout horizon_;
    std::map<Key, SkylineDraw> skyline_;
    godot::Ref<godot::Mesh> skyline_canopy_mesh_;
    bool has_skyline_canopy_ = false;
    int64_t visible_skyline_stands_ = 0;
    int64_t visible_skyline_pages_ = 0;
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
