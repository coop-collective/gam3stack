#pragma once

#include "pack.hpp"

#include <algorithm>
#include <utility>

namespace gam3::ravine {

constexpr int32_t horizon_page_cells = 4;
constexpr std::size_t horizon_palette = 6;

inline int32_t horizon_coordinate(int32_t coordinate) {
    return coordinate / horizon_page_cells - (coordinate % horizon_page_cells < 0 ? 1 : 0);
}

inline Key horizon_key(Key child) {
    return {horizon_coordinate(child.x), horizon_coordinate(child.z)};
}

struct HorizonCell {
    Key key;
    std::vector<float> heights;
    std::vector<Placement> crowns;
};

inline int32_t read_i32(const std::uint8_t *p) {
    const auto value = read_u32(p);
    const int64_t signed_value = value <= std::numeric_limits<int32_t>::max() ? value :
        static_cast<int64_t>(value) - 0x100000000LL;
    return static_cast<int32_t>(signed_value);
}

inline bool decode_horizon(const std::uint8_t *bytes, std::size_t size, std::size_t vertices, Key page,
                           float cell_size, float minimum, float maximum, std::vector<HorizonCell> &cells) {
    if (size < 8 || std::memcmp(bytes, "G3H1", 4) != 0 || vertices < 3 || vertices > 65536) {
        return false;
    }
    const auto count = read_u32(bytes + 4);
    if (count == 0 || count > horizon_page_cells * horizon_page_cells) {
        return false;
    }
    const std::size_t stride = 12 + vertices * 2;
    std::size_t offset = 8;
    std::vector<HorizonCell> decoded;
    decoded.reserve(count);
    for (std::uint32_t i = 0; i < count; ++i) {
        if (size - offset < stride) {
            return false;
        }
        const auto *start = bytes + offset;
        const Key key{read_i32(start), read_i32(start + 4)};
        const Key owner = horizon_key(key);
        const auto objects = read_u32(start + 8);
        offset += stride;
        if (owner.x != page.x || owner.z != page.z || objects > (size - offset) / record_size ||
            std::any_of(decoded.begin(), decoded.end(), [key](const HorizonCell &other) {
                return key.x == other.key.x && key.z == other.key.z;
            })) {
            return false;
        }

        HorizonCell cell{key, {}, {}};
        cell.heights.reserve(vertices);
        for (std::size_t j = 0; j < vertices; ++j) {
            cell.heights.push_back(minimum + (maximum - minimum) * (read_u16(start + 12 + j * 2) / 65535.0f));
        }
        Batches batches;
        const auto placement_bytes = static_cast<std::size_t>(objects) * record_size;
        if (!decode_placements(bytes + offset, placement_bytes, cell_size, batches) ||
            batches[horizon_palette].size() != objects) {
            return false;
        }
        cell.crowns = std::move(batches[horizon_palette]);
        decoded.push_back(std::move(cell));
        offset += placement_bytes;
    }
    if (offset != size) {
        return false;
    }
    cells = std::move(decoded);
    return true;
}

} // namespace gam3::ravine
