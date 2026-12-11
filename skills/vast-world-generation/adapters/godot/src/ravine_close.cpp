#include "ravine_world.hpp"

#include <godot_cpp/core/memory.hpp>

#include <algorithm>
#include <cmath>
#include <numeric>
#include <queue>
#include <utility>

using namespace godot;

void Gam3RavineWorld::set_close_foliage_enabled(bool enabled) {
    close_foliage_enabled_ = enabled;
    close_dirty_ = true;
}

void Gam3RavineWorld::set_close_foliage_limit(int limit) {
    close_foliage_limit_ = std::clamp(limit, 0, 128);
    close_dirty_ = true;
}

int Gam3RavineWorld::close_bucket(float position) const {
    const float fraction = std::clamp(position / cell_size_, 0.0f, 1.0f);
    return std::min(close_bucket_axis - 1, static_cast<int>(fraction * close_bucket_axis));
}

void Gam3RavineWorld::register_close_layer(Resident &tile, std::size_t slot, const std::vector<Placement> &trees,
                                           const Ref<MultiMesh> &cards) {
    const Ref<Mesh> mesh(close_mesh_palette_[slot]);
    if (mesh.is_null()) {
        return;
    }
    CloseLayer &layer = tile.close[slot];
    layer.mesh = mesh;
    layer.cards = cards;
    layer.trees = trees;
    layer.visible_cards = static_cast<uint32_t>(trees.size());
    layer.tree_to_card.resize(trees.size());
    std::iota(layer.tree_to_card.begin(), layer.tree_to_card.end(), 0U);
    layer.card_to_tree = layer.tree_to_card;
    for (uint32_t i = 0; i < layer.visible_cards; ++i) {
        const Placement &tree = trees[i];
        layer.buckets[close_bucket(tree.z) * close_bucket_axis + close_bucket(tree.x)].push_back(i);
    }
    close_dirty_ = true;
}

bool Gam3RavineWorld::set_close_card_visible(const CloseIdentity &identity, bool visible) {
    const auto tile = resident_.find(identity.tile);
    if (tile == resident_.end() || !tile->second.fine) {
        return false;
    }
    const auto found = tile->second.close.find(identity.slot);
    if (found == tile->second.close.end()) {
        return false;
    }
    CloseLayer &layer = found->second;
    const uint32_t card = layer.tree_to_card[identity.index];
    if ((card < layer.visible_cards) == visible) {
        return false;
    }
    // Compact visible cards into a prefix without reading back or rebuilding the transform buffer.
    const uint32_t boundary = visible ? layer.visible_cards++ : --layer.visible_cards;
    if (card != boundary) {
        const uint32_t neighbor = layer.card_to_tree[boundary];
        layer.cards->set_instance_transform(card, placement_transform(layer.trees[neighbor]));
        layer.cards->set_instance_transform(boundary, placement_transform(layer.trees[identity.index]));
        std::swap(layer.card_to_tree[card], layer.card_to_tree[boundary]);
        std::swap(layer.tree_to_card[identity.index], layer.tree_to_card[neighbor]);
    }
    return true;
}

void Gam3RavineWorld::update_close_batch(Key key, std::size_t slot, const std::vector<CloseIdentity> &selected) {
    Resident &tile = resident_.at(key);
    CloseLayer &layer = tile.close.at(slot);
    std::vector<uint32_t> indices;
    for (const CloseIdentity &candidate : selected) {
        if (candidate.tile.x == key.x && candidate.tile.z == key.z && candidate.slot == slot) {
            indices.push_back(candidate.index);
        }
    }
    layer.cards->set_visible_instance_count(layer.visible_cards);
    if (indices.empty()) {
        if (layer.full) {
            layer.full->hide();
        }
        return;
    }
    Ref<MultiMesh> full;
    if (layer.full) {
        full = layer.full->get_multimesh();
    } else {
        full.instantiate();
        full->set_transform_format(MultiMesh::TRANSFORM_3D);
        full->set_mesh(layer.mesh);
        layer.full = memnew(MultiMeshInstance3D);
        layer.full->set_name(String("Close_") + String::num_int64(slot));
        layer.full->set_multimesh(full);
        tile.fine->add_child(layer.full);
    }
    const auto count = static_cast<int32_t>(indices.size());
    if (full->get_instance_count() != count) {
        full->set_instance_count(count);
    }
    const AABB mesh_bounds = layer.mesh->get_aabb();
    AABB bounds;
    for (int32_t i = 0; i < count; ++i) {
        const Transform3D transform = placement_transform(layer.trees[indices[i]]);
        full->set_instance_transform(i, transform);
        const AABB transformed = transform.xform(mesh_bounds);
        bounds = i == 0 ? transformed : bounds.merge(transformed);
    }
    full->set_custom_aabb(bounds.grow(.65f));
    layer.full->show();
}

void Gam3RavineWorld::update_close_foliage(const Vector3 &local) {
    const bool enabled = close_foliage_enabled_ && close_foliage_limit_ > 0 && !close_mesh_palette_.is_empty() &&
                         std::isfinite(local.y);
    if (!enabled && close_visible_.empty()) {
        return;
    }
    if (!close_dirty_ && close_observer_ == local) {
        return;
    }
    close_observer_ = local;
    close_dirty_ = false;
    using Candidate = std::pair<double, CloseIdentity>;
    std::priority_queue<Candidate> nearest;
    if (enabled) {
        for (const auto &[key, tile] : resident_) {
            const float x = local.x - key.x * cell_size_;
            const float z = local.z - key.z * cell_size_;
            if (tile.close.empty() || x < -close_exit_m || z < -close_exit_m ||
                x > cell_size_ + close_exit_m || z > cell_size_ + close_exit_m) {
                continue;
            }
            const int min_x = close_bucket(x - close_exit_m);
            const int min_z = close_bucket(z - close_exit_m);
            const int max_x = close_bucket(x + close_exit_m);
            const int max_z = close_bucket(z + close_exit_m);
            for (const auto &[slot, layer] : tile.close) {
                const AABB model = layer.mesh->get_aabb();
                for (int bz = min_z; bz <= max_z; ++bz) {
                    for (int bx = min_x; bx <= max_x; ++bx) {
                        for (uint32_t i : layer.buckets[bz * close_bucket_axis + bx]) {
                            const Placement &tree = layer.trees[i];
                            const double bottom = tree.y + model.position.y * tree.scale;
                            const double top = bottom + model.size.y * tree.scale;
                            const double dx = tree.x - x;
                            const double dy = std::max({bottom - local.y, static_cast<double>(local.y) - top, 0.0});
                            const double dz = tree.z - z;
                            const double distance = dx * dx + dy * dy + dz * dz;
                            const bool active = layer.tree_to_card[i] >= layer.visible_cards;
                            const float range = active ? close_exit_m : close_enter_m;
                            if (distance > range * range) {
                                continue;
                            }
                            const Candidate candidate{distance, {key, slot, i}};
                            if (nearest.size() < static_cast<std::size_t>(close_foliage_limit_)) {
                                nearest.push(candidate);
                            } else if (candidate < nearest.top()) {
                                nearest.pop();
                                nearest.push(candidate);
                            }
                        }
                    }
                }
            }
        }
    }
    std::vector<CloseIdentity> next;
    while (!nearest.empty()) {
        next.push_back(nearest.top().second);
        nearest.pop();
    }
    std::sort(next.begin(), next.end());
    std::set<std::pair<Key, std::size_t>> changed;
    for (const CloseIdentity &tree : close_visible_) {
        if (!std::binary_search(next.begin(), next.end(), tree) && set_close_card_visible(tree, true)) {
            changed.emplace(tree.tile, tree.slot);
        }
    }
    for (const CloseIdentity &tree : next) {
        if (!std::binary_search(close_visible_.begin(), close_visible_.end(), tree) && set_close_card_visible(tree, false)) {
            changed.emplace(tree.tile, tree.slot);
        }
    }
    for (const auto &[tile, slot] : changed) {
        update_close_batch(tile, slot, next);
    }
    close_visible_ = std::move(next);
}
