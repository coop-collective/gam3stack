#include "../src/horizon.hpp"

#include <algorithm>
#include <iostream>

using namespace gam3::ravine;

int main() {
    const std::uint8_t grid[] = {0, 0, 255, 255, 0, 0, 0, 0};
    std::vector<float> heights;
    if (!decode_heights(grid, sizeof(grid), 2, -24.0f, 192.0f, heights) ||
        heights != std::vector<float>{-24, 192, -24, -24} || decode_heights(grid, 7, 2, -24, 192, heights)) {
        return 1;
    }

    // x=0.5, y=-1, z=128, yaw=0, scale=2, palette=6; all fields are little-endian.
    const std::uint8_t record[] = {
        0, 0, 0, 63, 0, 0, 128, 191, 0, 0, 0, 67, 0, 0, 0, 0, 0, 0, 0, 64, 6, 0, 0, 0,
    };
    Batches batches;
    if (!decode_placements(record, sizeof(record), 128, batches) || batches[6].size() != 1) {
        return 2;
    }
    const Placement &p = batches[6][0];
    if (p.x != 0.5f || p.y != -1 || p.z != 128 || p.yaw != 0 || p.scale != 2 ||
        decode_placements(record, sizeof(record), 127, batches) ||
        decode_placements(record, sizeof(record) - 1, 128, batches)) {
        return 3;
    }

    std::uint8_t invalid[sizeof(record)];
    std::copy_n(record, sizeof(record), invalid);
    invalid[20] = 7;
    if (decode_placements(invalid, sizeof(invalid), 128, batches)) {
        return 4;
    }
    std::copy_n(record, sizeof(record), invalid);
    invalid[14] = 192;
    invalid[15] = 127;
    if (decode_placements(invalid, sizeof(invalid), 128, batches)) {
        return 5;
    }

    // Only a marked medium ground word can use bits 8..15. Signed end points
    // must decode portably; a legacy/fine reader must reject every tagged word.
    std::uint8_t ground[sizeof(record)];
    std::copy_n(record, sizeof(record), ground);
    ground[20] = 3;
    std::vector<std::int8_t> ground_pitch;
    for (const int pitch : {-128, -1, 0, 1, 127}) {
        ground[21] = static_cast<std::uint8_t>(pitch);
        if (!decode_placements(ground, sizeof(ground), 128, batches, &ground_pitch) ||
            ground_pitch.back() != pitch || (pitch != 0 && decode_placements(ground, sizeof(ground), 128, batches))) {
            return 8;
        }
    }
    for (const int slot : {0, 1, 2, 4, 5, 6, 7}) {
        ground[20] = static_cast<std::uint8_t>(slot);
        if (decode_placements(ground, sizeof(ground), 128, batches, &ground_pitch)) {
            return 9;
        }
    }
    ground[20] = 3;
    ground[22] = 1;
    if (decode_placements(ground, sizeof(ground), 128, batches, &ground_pitch)) {
        return 10;
    }

    std::uint8_t shrub[sizeof(record)];
    std::copy_n(record, sizeof(record), shrub);
    shrub[20] = 2;
    shrub[21] = 1;
    Batches mixed;
    if (!decode_placements(shrub, sizeof(shrub), 128, mixed, nullptr, true) ||
        !mixed[2].empty() || mixed[bank_shrub_batch].size() != 1 ||
        decode_placements(shrub, sizeof(shrub), 128, mixed)) {
        return 12;
    }
    // The two thresholds round to the same float. The manifest retains double precision.
    Batches split;
    if (!decode_placements(shrub, sizeof(shrub), 128, split, nullptr, true, -1.0) ||
        !decode_placements(shrub, sizeof(shrub), 128, split, nullptr, true, -0.999999999) ||
        split[high_bank_shrub_batch].size() != 1 || split[bank_shrub_batch].size() != 1) {
        return 16;
    }
    shrub[21] = 0;
    if (!decode_placements(shrub, sizeof(shrub), 128, mixed, nullptr, true, -2.0) || mixed[2].size() != 1) {
        return 13;
    }
    for (const std::uint32_t bad : {7u, 0x101u, 0x202u, 0x10102u, 0x1000102u}) {
        for (int byte = 0; byte < 4; ++byte) {
            shrub[20 + byte] = static_cast<std::uint8_t>(bad >> (byte * 8));
        }
        if (decode_placements(shrub, sizeof(shrub), 128, mixed, &ground_pitch, true)) {
            return 14;
        }
    }

    std::uint8_t ivy[sizeof(record)];
    std::copy_n(record, sizeof(record), ivy);
    ivy[20] = 5;
    ivy[21] = 1;
    Batches vines;
    if (decode_placements(ivy, sizeof(ivy), 128, vines, &ground_pitch, true) ||
        !decode_placements(ivy, sizeof(ivy), 128, vines, nullptr, false, no_bank_shrub_split, true) ||
        vines[ivy_batch].size() != 1 || !vines[5].empty()) {
        return 17;
    }
    for (const std::uint32_t bad : {0x205u, 0x10105u, 0x1000105u}) {
        for (int byte = 0; byte < 4; ++byte) {
            ivy[20 + byte] = static_cast<std::uint8_t>(bad >> (byte * 8));
        }
        if (decode_placements(ivy, sizeof(ivy), 128, vines, &ground_pitch, true, no_bank_shrub_split, true)) {
            return 18;
        }
    }

    std::vector<std::uint8_t> page{
        'G', '3', 'H', '1', 1, 0, 0, 0,
        255, 255, 255, 255, 252, 255, 255, 255, 1, 0, 0, 0,
        0, 0, 255, 255, 0, 0,
    };
    page.insert(page.end(), std::begin(record), std::end(record));
    std::vector<HorizonCell> horizon;
    if (!decode_horizon(page.data(), page.size(), 3, {-1, -1}, 128, -24, 192, horizon) ||
        horizon.size() != 1 || horizon[0].key.x != -1 || horizon[0].key.z != -4 ||
        horizon[0].heights != std::vector<float>{-24, 192, -24} || horizon[0].crowns.size() != 1 ||
        horizon[0].crowns[0].x != 0.5f || decode_horizon(page.data(), page.size(), 3, {0, -1}, 128, -24, 192, horizon) ||
        decode_horizon(page.data(), page.size() - 1, 3, {-1, -1}, 128, -24, 192, horizon)) {
        return 6;
    }
    page[page.size() - 4] = 5;
    if (decode_horizon(page.data(), page.size(), 3, {-1, -1}, 128, -24, 192, horizon)) {
        return 7;
    }
    page[page.size() - 4] = 6;
    page[page.size() - 3] = 1;
    if (decode_horizon(page.data(), page.size(), 3, {-1, -1}, 128, -24, 192, horizon)) {
        return 11;
    }
    page[page.size() - 4] = 5;
    if (decode_horizon(page.data(), page.size(), 3, {-1, -1}, 128, -24, 192, horizon)) {
        return 19;
    }
    page[page.size() - 4] = 2;
    if (decode_horizon(page.data(), page.size(), 3, {-1, -1}, 128, -24, 192, horizon)) {
        return 15;
    }
    std::cout << "Godot ravine packed-data checks passed\n";
}
