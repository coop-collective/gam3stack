#include "../src/pack.hpp"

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
    std::cout << "Godot ravine packed-data checks passed\n";
}
