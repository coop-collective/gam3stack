// Orthographic, two-sided albedo rasterizer for the close-tree bake.
// bake.py supplies little-endian packed vertices, textures and camera bases.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <vector>

namespace {

using Vec3 = std::array<float, 3>;
using ColorTable = std::array<float, 256>;
constexpr int kSamples = 4;
constexpr float kEmptyDepth = -1e10f;

struct Vertex {
  Vec3 position;
  float u, v;
};
using Triangle = std::array<Vertex, 3>;
struct View {
  Vec3 toEye, right, up;
};
static_assert(sizeof(Triangle) == 15 * sizeof(float) && sizeof(View) == 9 * sizeof(float));

struct Texture {
  std::uint32_t width, height;
  float cutoff;
  std::vector<std::uint8_t> pixels;
};
struct Sample {
  float depth = kEmptyDepth;
  Vec3 rgb{};
};
struct Projected {
  float x, y, depth;
};
struct Geometry {
  std::vector<Texture> textures;
  std::vector<Triangle> triangles;
  std::vector<std::uint32_t> materials;
};

template<class T>
void read(std::istream& input, T* destination, std::size_t count = 1) {
  if (!input.read(reinterpret_cast<char*>(destination), static_cast<std::streamsize>(sizeof(T) * count))) {
    throw std::runtime_error("Truncated raster input");
  }
}

Geometry loadGeometry(std::istream& input) {
  Geometry geometry;
  std::uint32_t count;
  read(input, &count);
  if (count != 2) throw std::runtime_error("Expected wood and leaf textures");
  geometry.textures.resize(count);
  for (Texture& texture : geometry.textures) {
    read(input, &texture.width);
    read(input, &texture.height);
    read(input, &texture.cutoff);
    texture.pixels.resize(std::size_t(texture.width) * texture.height * 4);
    read(input, texture.pixels.data(), texture.pixels.size());
  }
  read(input, &count);
  geometry.triangles.resize(count);
  geometry.materials.resize(count);
  read(input, geometry.triangles.data(), count);
  read(input, geometry.materials.data(), count);
  return geometry;
}

float dot(const Vec3& a, const Vec3& b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

ColorTable linearColorTable() {
  ColorTable table{};
  for (std::size_t i = 0; i < table.size(); ++i) {
    const float v = static_cast<float>(i) / 255.f;
    table[i] = v <= .04045f ? v / 12.92f : std::pow((v + .055f) / 1.055f, 2.4f);
  }
  return table;
}

float srgb(float v) {
  return v <= .0031308f ? 12.92f * v : 1.055f * std::pow(v, 1.f / 2.4f) - .055f;
}

struct TexelAxis {
  int first, second;
  float fraction;
};

TexelAxis texels(float uv, int size, bool clamp) {
  const float coordinate = (clamp ? std::clamp(uv, 0.f, 1.f) : uv - std::floor(uv)) * size - .5f;
  const int i = static_cast<int>(std::floor(coordinate));
  if (clamp) return {std::clamp(i, 0, size - 1), std::clamp(i + 1, 0, size - 1), coordinate - i};
  const int first = (i + size) % size;
  return {first, (first + 1) % size, coordinate - i};
}

bool sampleTexture(const Texture& texture, float u, float v, const ColorTable& linear, Vec3& result) {
  const bool masked = texture.cutoff > 0;  // The verified leaf atlas clamps, wood repeats.
  const auto x = texels(u, static_cast<int>(texture.width), masked);
  const auto y = texels(v, static_cast<int>(texture.height), masked);
  const std::array<std::size_t, 4> offsets{{
    4u * (y.first * texture.width + x.first), 4u * (y.first * texture.width + x.second),
    4u * (y.second * texture.width + x.first), 4u * (y.second * texture.width + x.second)
  }};
  const std::array<float, 4> weights{{
    (1 - x.fraction) * (1 - y.fraction), x.fraction * (1 - y.fraction),
    (1 - x.fraction) * y.fraction, x.fraction * y.fraction
  }};
  if (masked) {
    float alpha = 0;
    for (int i = 0; i < 4; ++i) alpha += weights[i] * texture.pixels[offsets[i] + 3];
    if (alpha < texture.cutoff * 255.f) return false;
  }
  result = {};
  for (int i = 0; i < 4; ++i) {
    for (int channel = 0; channel < 3; ++channel) {
      result[channel] += weights[i] * linear[texture.pixels[offsets[i] + channel]];
    }
  }
  return true;
}

void rasterize(const Triangle& triangle, const Texture& texture, const View& view, float width,
               int side, const ColorTable& linear, std::vector<Sample>& samples) {
  std::array<Projected, 3> screen{};
  for (int i = 0; i < 3; ++i) {
    Vec3 p = triangle[i].position;
    p[1] -= 5.f;  // Camera target in the 10 m, ground-pivot tree.
    screen[i] = {side * (.5f + dot(p, view.right) / width),
                 side * (.5f - dot(p, view.up) / width), dot(p, view.toEye)};
  }
  const auto& [a, b, c] = screen;
  const float bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y;
  const float determinant = bx * cy - by * cx;
  if (std::abs(determinant) < 1e-8f) return;
  const float inverse = 1.f / determinant;
  const int firstX = std::max(0, static_cast<int>(std::floor(std::min({a.x, b.x, c.x}))));
  const int lastX = std::min(side - 1, static_cast<int>(std::ceil(std::max({a.x, b.x, c.x}))));
  const int firstY = std::max(0, static_cast<int>(std::floor(std::min({a.y, b.y, c.y}))));
  const int lastY = std::min(side - 1, static_cast<int>(std::ceil(std::max({a.y, b.y, c.y}))));
  for (int row = firstY; row <= lastY; ++row) {
    for (int col = firstX; col <= lastX; ++col) {
      const float x = col + .5f - a.x, y = row + .5f - a.y;
      const float s = (x * cy - y * cx) * inverse, t = (y * bx - x * by) * inverse;
      if (s < 0 || t < 0 || s + t > 1) continue;
      const float depth = a.depth + s * (b.depth - a.depth) + t * (c.depth - a.depth);
      Sample& hit = samples[row * side + col];
      if (depth <= hit.depth) continue;
      const float u = triangle[0].u + s * (triangle[1].u - triangle[0].u) + t * (triangle[2].u - triangle[0].u);
      const float v = triangle[0].v + s * (triangle[1].v - triangle[0].v) + t * (triangle[2].v - triangle[0].v);
      Vec3 color;
      if (sampleTexture(texture, u, v, linear, color)) hit = {depth, color};
    }
  }
}

void writeView(std::ostream& output, const Geometry& geometry, const View& view, int pixels, float width,
               const ColorTable& linear) {
  const int side = pixels * kSamples;
  std::vector<Sample> samples(side * side);
  for (std::size_t i = 0; i < geometry.triangles.size(); ++i) {
    rasterize(geometry.triangles[i], geometry.textures.at(geometry.materials[i]), view, width, side, linear, samples);
  }
  std::vector<std::uint8_t> rgba(pixels * pixels * 4);
  for (int y = 0; y < pixels; ++y) {
    for (int x = 0; x < pixels; ++x) {
      int covered = 0;
      Vec3 sum{};
      for (int sy = 0; sy < kSamples; ++sy) {
        for (int sx = 0; sx < kSamples; ++sx) {
          const Sample& hit = samples[(y * kSamples + sy) * side + x * kSamples + sx];
          if (hit.depth == kEmptyDepth) continue;
          ++covered;
          for (int c = 0; c < 3; ++c) sum[c] += hit.rgb[c];
        }
      }
      if (!covered) continue;
      const int index = (y * pixels + x) * 4;
      rgba[index + 3] = static_cast<std::uint8_t>(std::lround(255.f * covered / (kSamples * kSamples)));
      for (int c = 0; c < 3; ++c) {
        rgba[index + c] = static_cast<std::uint8_t>(std::lround(255.f * std::clamp(srgb(sum[c] / covered), 0.f, 1.f)));
      }
    }
  }
  output.write(reinterpret_cast<const char*>(rgba.data()), static_cast<std::streamsize>(rgba.size()));
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 4) {
    std::cerr << "usage: raster GEOMETRY CAMERA_BASES OUTPUT_RGBA\n";
    return 2;
  }
  try {
    std::ifstream mesh(argv[1], std::ios::binary), cameras(argv[2], std::ios::binary);
    const auto geometry = loadGeometry(mesh);
    std::uint32_t pixels, count;
    float width;
    read(cameras, &pixels);
    read(cameras, &count);
    read(cameras, &width);
    if (pixels != 96 || (count != 64 && count != 128) || !std::isfinite(width) || width < 1) {
      throw std::runtime_error("Invalid octahedral camera header");
    }
    std::ofstream output(argv[3], std::ios::binary);
    output.exceptions(std::ios::failbit | std::ios::badbit);
    const auto linear = linearColorTable();
    for (std::uint32_t i = 0; i < count; ++i) {
      View view;
      read(cameras, &view);
      writeView(output, geometry, view, static_cast<int>(pixels), width, linear);
    }
    output.close();
  } catch (const std::exception& error) {
    std::cerr << "Raster failed: " << error.what() << '\n';
    return 1;
  }
  return 0;
}
