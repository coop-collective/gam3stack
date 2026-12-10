#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace gam3::ravine {

// A stitched medium mesh over the original samples. A standard 128 m tile
// uses 8 m patches, reduced to 4 m at water and 2 m around cliff assets.
class MediumTerrain {
public:
  static bool supported(int samples) {
    const int last = samples - 1;
    return last >= 32 && last <= 4096 && (last & (last - 1)) == 0;
  }

  MediumTerrain(int samples, double cellM)
      : last_(supported(samples) ? samples - 1 : 0), stride_(std::max(2, last_ / 16)),
        columns_(last_ / stride_), step_(last_ ? cellM / last_ : 0),
        spans_(columns_ * columns_, static_cast<std::uint16_t>(stride_)) {}

  template <class Wet>
  void mark_shore(Wet wet) {
    for (int z = 0; z < columns_; ++z) {
      for (int x = 0; x < columns_; ++x) {
        const int sx = x * stride_, sz = z * stride_;
        const bool submerged = wet(sx, sz);
        bool crossing = false;
        for (int row = 0; row <= stride_ && !crossing; ++row) {
          for (int col = 0; col <= stride_; ++col) {
            if (static_cast<bool>(wet(sx + col, sz + row)) != submerged) {
              crossing = true;
              break;
            }
          }
        }
        auto& size = spans_[z * columns_ + x];
        if (crossing) size = std::min(size, static_cast<std::uint16_t>(stride_ / 2));
      }
    }
  }

  void mark_landmark(double x, double z, double scale, unsigned slot) {
    if (columns_ == 0 || (slot != 4 && slot != 5)) return;
    const double radius = scale * (slot == 4 ? 3.25 : 0.85);
    const double width = stride_ * step_;
    const auto block = [&](double coordinate) {
      return static_cast<int>(std::clamp(std::floor(coordinate / width), 0.0, double(columns_ - 1)));
    };
    const int x0 = block(x - radius), x1 = block(x + radius);
    const int z0 = block(z - radius), z1 = block(z + radius);
    for (int iz = z0; iz <= z1; ++iz) {
      for (int ix = x0; ix <= x1; ++ix) spans_[iz * columns_ + ix] = 1;
    }
  }

  // Karst patch codes address the standard 16 × 16 layout on a 128 m tile.
  void mark_refinement(unsigned patch, bool fine) {
    if (last_ == 64 && step_ == 2.0 && patch < spans_.size()) {
      spans_[patch] = std::min(spans_[patch], static_cast<std::uint16_t>(fine ? 1 : 2));
    }
  }

  // Indices refer to the original row-major grid, with upward-facing winding
  // in right-handed Y-up coordinates.
  template <class Emit>
  void triangles(Emit emit) const {
    for (int row = 0; row < columns_; ++row) {
      for (int col = 0; col < columns_; ++col) {
        const int size = span(col, row);
        for (int z = row * stride_; z < (row + 1) * stride_; z += size) {
          for (int x = col * stride_; x < (col + 1) * stride_; x += size) {
            const auto edge = edges(col, row, x, z, size);
            const auto at = [&](int dx, int dz) { return (z + dz) * (last_ + 1) + x + dx; };
            if (edge.unstitched(size)) {
              emit(at(0, 0), at(0, size), at(size, 0));
              emit(at(0, size), at(size, size), at(size, 0));
            } else {
              const int centre = at(size / 2, size / 2);
              for (int n = 0; n < size; n += edge.west) emit(centre, at(0, n), at(0, n + edge.west));
              for (int n = 0; n < size; n += edge.north) emit(centre, at(n, size), at(n + edge.north, size));
              for (int n = size; n > 0; n -= edge.east) emit(centre, at(size, n), at(size, n - edge.east));
              for (int n = size; n > 0; n -= edge.south) emit(centre, at(n, 0), at(n - edge.south, 0));
            }
          }
        }
      }
    }
  }

  template <class Height>
  double sample(double x, double z, Height height) const {
    const double u = std::clamp(x / step_, 0.0, double(last_));
    const double v = std::clamp(z / step_, 0.0, double(last_));
    const int col = std::min(static_cast<int>(u) / stride_, columns_ - 1);
    const int row = std::min(static_cast<int>(v) / stride_, columns_ - 1);
    const int px = col * stride_, pz = row * stride_;
    const int size = span(col, row);
    const int sx = px + size * std::min(static_cast<int>(u - px) / size, stride_ / size - 1);
    const int sz = pz + size * std::min(static_cast<int>(v - pz) / size, stride_ / size - 1);
    const auto edge = edges(col, row, sx, sz, size);
    if (edge.unstitched(size)) {
      const double fx = (u - sx) / size, fz = (v - sz) / size;
      const double a = height(sx, sz), b = height(sx + size, sz);
      const double c = height(sx, sz + size), d = height(sx + size, sz + size);
      return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz
                          : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
    }

    // Intersect the centre-to-sample ray with the perimeter of the subpatch.
    // Its two adjacent edge samples and the centre form the rendered triangle.
    const int half = size / 2;
    const int cx = sx + half, cz = sz + half;
    const double dx = u - cx, dz = v - cz;
    const double distance = std::max(std::abs(dx), std::abs(dz));
    const double centre = height(cx, cz);
    if (distance == 0) return centre;
    const double fraction = distance / half;
    if (std::abs(dx) >= std::abs(dz)) {
      const int xEdge = dx < 0 ? sx : sx + size;
      const int step = dx < 0 ? edge.west : edge.east;
      const double along = std::clamp(cz + dz / fraction - sz, 0.0, double(size));
      const int first = std::min(static_cast<int>(along) / step * step, size - step);
      return blend(centre, blend(height(xEdge, sz + first), height(xEdge, sz + first + step),
                                 (along - first) / step), fraction);
    }
    const int zEdge = dz < 0 ? sz : sz + size;
    const int step = dz < 0 ? edge.south : edge.north;
    const double along = std::clamp(cx + dx / fraction - sx, 0.0, double(size));
    const int first = std::min(static_cast<int>(along) / step * step, size - step);
    return blend(centre, blend(height(sx + first, zEdge), height(sx + first + step, zEdge),
                               (along - first) / step), fraction);
  }

private:
  struct Edges {
    int west, north, east, south;
    bool unstitched(int size) const {
      return west == size && north == size && east == size && south == size;
    }
  };

  int span(int x, int z) const {
    if (x < 0 || z < 0 || x >= columns_ || z >= columns_) return 1;
    return spans_[z * columns_ + x];
  }

  Edges edges(int col, int row, int x, int z, int size) const {
    const int px = col * stride_, pz = row * stride_;
    return {
      x == px ? std::min(size, span(col - 1, row)) : size,
      z + size == pz + stride_ ? std::min(size, span(col, row + 1)) : size,
      x + size == px + stride_ ? std::min(size, span(col + 1, row)) : size,
      z == pz ? std::min(size, span(col, row - 1)) : size,
    };
  }

  static double blend(double a, double b, double fraction) { return a + (b - a) * fraction; }

  int last_, stride_, columns_;
  double step_;
  std::vector<std::uint16_t> spans_;
};

}  // namespace gam3::ravine
