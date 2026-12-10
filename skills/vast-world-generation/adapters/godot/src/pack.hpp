#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <tuple>
#include <vector>

namespace gam3::ravine {

constexpr std::size_t palette_size = 7;
constexpr std::size_t record_size = 24;

struct Key {
    std::int32_t x;
    std::int32_t z;

    bool operator<(const Key &other) const {
        return std::tie(x, z) < std::tie(other.x, other.z);
    }
};

struct Placement {
    float x;
    float y;
    float z;
    float yaw;
    float scale;
};

// Bank shrubs share wire slot 2 and can use separate low and high render bounds.
constexpr std::size_t bank_shrub_batch = palette_size;
constexpr std::size_t high_bank_shrub_batch = bank_shrub_batch + 1;
constexpr std::size_t ivy_batch = high_bank_shrub_batch + 1;
constexpr double no_bank_shrub_split = std::numeric_limits<double>::infinity();
constexpr int grass_grid_axis = 4;
constexpr int shrub_grid_axis = 2;
constexpr std::size_t first_grass_microcell = ivy_batch + 1;
constexpr std::size_t first_shrub_quadrant = first_grass_microcell + grass_grid_axis * grass_grid_axis;
using Batches = std::array<std::vector<Placement>, first_shrub_quadrant + shrub_grid_axis * shrub_grid_axis>;

constexpr std::size_t palette_slot(std::size_t batch) {
    if (batch >= first_shrub_quadrant) return 2;
    if (batch >= first_grass_microcell) return 3;
    if (batch == ivy_batch) return 5;
    if (batch == bank_shrub_batch || batch == high_bank_shrub_batch) return 2;
    return batch;
}

inline std::uint16_t read_u16(const std::uint8_t *p) {
    return static_cast<std::uint16_t>(p[0] | (static_cast<std::uint16_t>(p[1]) << 8));
}

inline std::uint32_t read_u32(const std::uint8_t *p) {
    return static_cast<std::uint32_t>(p[0]) | (static_cast<std::uint32_t>(p[1]) << 8) |
           (static_cast<std::uint32_t>(p[2]) << 16) | (static_cast<std::uint32_t>(p[3]) << 24);
}

inline float read_f32(const std::uint8_t *p) {
    static_assert(sizeof(float) == 4 && std::numeric_limits<float>::is_iec559);
    const auto bits = read_u32(p);
    float result;
    std::memcpy(&result, &bits, sizeof(result));
    return result;
}

inline bool decode_heights(const std::uint8_t *bytes, std::size_t size, int resolution, float minimum,
                           float maximum, std::vector<float> &heights) {
    if (resolution < 2 || !std::isfinite(minimum) || !std::isfinite(maximum) || maximum <= minimum) {
        return false;
    }
    const auto width = static_cast<std::size_t>(resolution);
    if (size % 2 != 0 || size / 2 / width != width || size / 2 % width != 0) {
        return false;
    }
    const float range = maximum - minimum;
    heights.resize(size / 2);
    for (std::size_t i = 0; i < heights.size(); ++i) {
        heights[i] = minimum + range * (read_u16(bytes + i * 2) / 65535.0f);
    }
    return true;
}

inline bool decode_placements(const std::uint8_t *bytes, std::size_t size, float cell_size, Batches &batches,
                              std::vector<std::int8_t> *ground_pitch = nullptr, bool bank_shrubs = false,
                              double bank_shrub_split = no_bank_shrub_split, bool ivy_vines = false,
                              bool fine_grass_microcells = false, bool fine_shrub_quadrants = false) {
    if (size % record_size != 0 || !std::isfinite(cell_size) || cell_size <= 0) {
        return false;
    }
    const auto grid_index = [cell_size](const Placement &p, int columns) {
        // Positions on the inclusive outer edge belong to the last bin.
        const auto axis = [cell_size, columns](float position) {
            return std::min(columns - 1, static_cast<int>((static_cast<double>(position) / cell_size) * columns));
        };
        return axis(p.z) * columns + axis(p.x);
    };
    for (std::size_t i = 0; i < size; i += record_size) {
        const auto *record = bytes + i;
        const Placement p{read_f32(record), read_f32(record + 4), read_f32(record + 8),
                          read_f32(record + 12), read_f32(record + 16)};
        const auto word = read_u32(record + 20);
        // Only slope-v2 medium ground accepts a pitch byte in bits 8..15.
        const bool pitched_ground = ground_pitch && (word & 0xffff00ffu) == 3u;
        const bool bank_shrub = bank_shrubs && word == 0x00000102u;
        const bool ivy = ivy_vines && word == 0x00000105u;
        const auto id = bank_shrub || ivy || pitched_ground ? record[20] : word;
        if (id >= palette_size || !std::isfinite(p.x) || !std::isfinite(p.y) || !std::isfinite(p.z) ||
            !std::isfinite(p.yaw) || !std::isfinite(p.scale) || p.scale <= 0 ||
            p.x < 0 || p.x > cell_size || p.z < 0 || p.z > cell_size) {
            return false;
        }
        if (pitched_ground) {
            const int byte = record[21];
            ground_pitch->push_back(static_cast<std::int8_t>(byte < 128 ? byte : byte - 256));
        }
        auto batch = static_cast<std::size_t>(id);
        if (bank_shrub) {
            batch = p.y >= bank_shrub_split ? high_bank_shrub_batch : bank_shrub_batch;
        } else if (fine_grass_microcells && id == 3) {
            batch = first_grass_microcell + grid_index(p, grass_grid_axis);
        } else if (fine_shrub_quadrants && id == 2) {
            batch = first_shrub_quadrant + grid_index(p, shrub_grid_axis);
        } else if (ivy) {
            batch = ivy_batch;
        }
        batches[batch].push_back(p);
    }
    return true;
}

} // namespace gam3::ravine
