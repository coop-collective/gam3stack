// Opaque source triangles projected into a single canopy atlas tile.
// The Python baker supplies arrays of packed float32 (x, y, depth) and three sRGB bytes per triangle.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <vector>

#if defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#endif

void rasterize(int count, int pixels, const float* vertices, const std::uint8_t* colors, std::uint8_t* rgba) {
    std::vector<float> depth(pixels * pixels, -1e20f);
    for (int triangle = 0; triangle < count; ++triangle) {
        const float* p = vertices + triangle * 9;
        const float dx1 = p[3] - p[0], dy1 = p[4] - p[1];
        const float dx2 = p[6] - p[0], dy2 = p[7] - p[1];
        const float determinant = dx1 * dy2 - dx2 * dy1;
        if (std::abs(determinant) < 1e-8f) continue;

        const int left = std::max(0, int(std::ceil(std::min({p[0], p[3], p[6]}) - .5f)));
        const int right = std::min(pixels - 1, int(std::floor(std::max({p[0], p[3], p[6]}) - .5f)));
        const int top = std::max(0, int(std::ceil(std::min({p[1], p[4], p[7]}) - .5f)));
        const int bottom = std::min(pixels - 1, int(std::floor(std::max({p[1], p[4], p[7]}) - .5f)));
        for (int y = top; y <= bottom; ++y) {
            for (int x = left; x <= right; ++x) {
                const float u = x + .5f - p[0], v = y + .5f - p[1];
                const float a = (u * dy2 - v * dx2) / determinant;
                const float b = (dx1 * v - dy1 * u) / determinant;
                if (a < 0 || b < 0 || a + b > 1) continue;
                const float z = p[2] + a * (p[5] - p[2]) + b * (p[8] - p[2]);
                const int index = y * pixels + x;
                if (z <= depth[index]) continue;
                depth[index] = z;
                std::copy_n(colors + 3 * triangle, 3, rgba + 4 * index);
                rgba[4 * index + 3] = 255;
            }
        }
    }
}

int main(int argc, char** argv) {
    if (argc != 3) return 1;
    const int count = std::atoi(argv[1]), pixels = std::atoi(argv[2]);
    if (count < 1 || count > 10000000 || pixels < 1 || pixels > 512) return 1;
#if defined(_WIN32)
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    std::vector<float> vertices(std::size_t(count) * 9);
    std::vector<std::uint8_t> colors(std::size_t(count) * 3), rgba(pixels * pixels * 4);
    if (std::fread(vertices.data(), sizeof(float), vertices.size(), stdin) != vertices.size() ||
        std::fread(colors.data(), 1, colors.size(), stdin) != colors.size()) return 2;
    rasterize(count, pixels, vertices.data(), colors.data(), rgba.data());
    return std::fwrite(rgba.data(), 1, rgba.size(), stdout) == rgba.size() ? 0 : 3;
}
