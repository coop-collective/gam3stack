// CPU raster for measure-ravine-depth.py. Its private tile stream contains one line of signed
// cell coordinates followed by the 65 x 65 little-endian R16 samples for each cell.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <vector>

namespace {
constexpr int grid = 65;
constexpr double near_clip = 0.12;

struct Vec {
    double x, y, z;
};

Vec operator+(Vec a, Vec b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
Vec operator-(Vec a, Vec b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
Vec operator*(Vec a, double s) { return {a.x * s, a.y * s, a.z * s}; }
double dot(Vec a, Vec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
Vec normalize(Vec a) { return a * (1 / std::sqrt(dot(a, a))); }
Vec cross(Vec a, Vec b) {
    return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
double edge(Vec a, Vec b, double x, double y) {
    return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
}

struct Raster {
    Vec eye, forward, right, up;
    int width, height;
    double lens;
    std::vector<float> inverse_depth;
    std::vector<float> grade_squared;
    std::array<Vec, grid * grid> camera, screen;
    std::array<double, grid * grid> elevation;

    Raster(Vec position, Vec target, double fov, int width, int height)
        : eye(position), forward(normalize(target - position)),
          right(normalize(cross(forward, {0, 1, 0}))), up(cross(right, forward)),
          width(width), height(height), lens(height / 2.0 / std::tan(fov * std::acos(-1.0) / 360.0)),
          inverse_depth(width * height), grade_squared(width * height) {}

    Vec project(Vec p) const {
        return {width / 2.0 + lens * p.x / p.z, height / 2.0 - lens * p.y / p.z, 1 / p.z};
    }

    void draw(Vec a, Vec b, Vec c, float grade) {
        // Restrict the loop to pixel centers inside the viewport and triangle bounds.
        double min_x = std::max(0.0, std::ceil(std::min({a.x, b.x, c.x}) - 0.5));
        double max_x = std::min(width - 1.0, std::floor(std::max({a.x, b.x, c.x}) - 0.5));
        double min_y = std::max(0.0, std::ceil(std::min({a.y, b.y, c.y}) - 0.5));
        double max_y = std::min(height - 1.0, std::floor(std::max({a.y, b.y, c.y}) - 0.5));
        if (min_x > max_x || min_y > max_y) return;
        double area = edge(a, b, c.x, c.y);
        if (std::abs(area) < 1e-15) return;
        for (int y = static_cast<int>(min_y); y <= max_y; ++y) {
            for (int x = static_cast<int>(min_x); x <= max_x; ++x) {
                double wa = edge(b, c, x + 0.5, y + 0.5) / area;
                double wb = edge(c, a, x + 0.5, y + 0.5) / area;
                double wc = 1 - wa - wb;
                if (std::min({wa, wb, wc}) < -1e-10) continue;
                float depth = static_cast<float>(wa * a.z + wb * b.z + wc * c.z);
                const int pixel = y * width + x;
                if (depth > inverse_depth[pixel]) {
                    inverse_depth[pixel] = depth;
                    grade_squared[pixel] = grade;
                }
            }
        }
    }

    void triangle(int a, int b, int c, float grade) {
        if (std::min({camera[a].z, camera[b].z, camera[c].z}) >= near_clip) {
            draw(screen[a], screen[b], screen[c], grade);
            return;
        }
        if (std::max({camera[a].z, camera[b].z, camera[c].z}) < near_clip) return;
        // Clip crossing edges in camera space before the perspective divide.
        std::array<Vec, 4> polygon;
        int count = 0;
        std::array<int, 4> indices{a, b, c, a};
        for (int i = 0; i < 3; ++i) {
            Vec p = camera[indices[i]], q = camera[indices[i + 1]];
            if (p.z >= near_clip) polygon[count++] = project(p);
            if ((p.z >= near_clip) != (q.z >= near_clip)) {
                double t = (near_clip - p.z) / (q.z - p.z);
                polygon[count++] = project(p + (q - p) * t);
            }
        }
        for (int i = 1; i + 1 < count; ++i) draw(polygon[0], polygon[i], polygon[i + 1], grade);
    }

    void tile(int x, int z, const std::array<uint8_t, grid * grid * 2>& bytes,
              double low, double high) {
        for (int j = 0; j < grid; ++j) {
            for (int i = 0; i < grid; ++i) {
                int k = j * grid + i;
                int sample = bytes[2 * k] | (bytes[2 * k + 1] << 8);
                elevation[k] = low + sample * (high - low) / 65535;
                Vec p = {x * 128.0 + 2 * i, elevation[k], z * 128.0 + 2 * j};
                p = p - eye;
                camera[k] = {dot(p, right), dot(p, up), dot(p, forward)};
                if (camera[k].z >= near_clip) screen[k] = project(camera[k]);
            }
        }
        const auto slopeSquared = [&](int corner, int across, int along) {
            const double dx = (elevation[across] - elevation[corner]) * .5;
            const double dz = (elevation[along] - elevation[corner]) * .5;
            return static_cast<float>(dx * dx + dz * dz);
        };
        for (int j = 0; j < grid - 1; ++j) {
            for (int i = 0; i < grid - 1; ++i) {
                int k = j * grid + i;
                triangle(k, k + grid, k + 1, slopeSquared(k, k + 1, k + grid));
                triangle(k + grid, k + grid + 1, k + 1, slopeSquared(k + grid + 1, k + grid, k + 1));
            }
        }
    }
};
} // namespace

int main(int argc, char** argv) {
    if (argc != 3) return 1;
    double low, high, fov;
    Vec eye, target;
    int width, height;
    if (!(std::cin >> width >> height >> low >> high >> fov >> eye.x >> eye.y >> eye.z
                   >> target.x >> target.y >> target.z)) return 1;
    if (width < 1 || width > 4096 || height < 1 || height > 4096) return 1;
    Raster raster(eye, target, fov, width, height);
    std::ifstream tiles(argv[1], std::ios::binary);
    if (!tiles) return 1;
    std::array<uint8_t, grid * grid * 2> bytes;
    while (tiles.peek() != std::char_traits<char>::eof()) {
        int x, z;
        if (!(tiles >> x >> z) || tiles.get() != '\n' ||
            !tiles.read(reinterpret_cast<char*>(bytes.data()), bytes.size())) return 1;
        raster.tile(x, z, bytes, low, high);
    }
    for (int i = 0; i < width * height; ++i) {
        if (raster.inverse_depth[i] > 0) raster.inverse_depth[i] = 1 / raster.inverse_depth[i];
        raster.grade_squared[i] = std::sqrt(raster.grade_squared[i]);
    }
    // Python reads the native float32 output on the same host.
    static_assert(sizeof(float) == 4);
    std::ofstream output(argv[2], std::ios::binary);
    output.write(reinterpret_cast<char*>(raster.inverse_depth.data()),
                 raster.inverse_depth.size() * sizeof(float));
    output.write(reinterpret_cast<char*>(raster.grade_squared.data()),
                 raster.grade_squared.size() * sizeof(float));
    output.close();
    return output ? 0 : 1;
}
