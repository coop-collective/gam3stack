#include "../../skills/vast-world-generation/source/medium-terrain.hpp"

#include <algorithm>
#include <array>
#include <cassert>
#include <cmath>
#include <cstdio>
#include <map>
#include <utility>

int main(int argc, char**) {
  using gam3::ravine::MediumTerrain;
  constexpr int samples = 65, last = samples - 1;
  constexpr double cell = 128;
  assert(MediumTerrain::supported(samples));
  assert(!MediumTerrain::supported(64));
  assert(MediumTerrain::supported(4097));
  assert(!MediumTerrain::supported(4098));

  const auto elevation = [](int x, int z) {
    return 0.03 * x * x - 0.06 * z + 0.48 * ((x * 17 + z * 13) % 11);
  };

  MediumTerrain base(samples, cell);
  int baseCount = 0;
  base.triangles([&](int, int, int) { ++baseCount; });
  assert(baseCount == 824);

  MediumTerrain adaptive(samples, cell);
  adaptive.mark_shore([](int x, int z) { return x + 2 * z < 45; });
  adaptive.mark_landmark(67.0, 76.0, 2.0, 4);
  adaptive.mark_landmark(120.0, 23.0, 2.5, 5);
  if (argc > 1) {
    adaptive.mark_refinement(9 * 16 + 8, false); // Already fine around the rock.
    adaptive.mark_refinement(12 * 16 + 8, false);
    adaptive.mark_refinement(12 * 16 + 9, true);
  }
  assert(std::abs(adaptive.sample(0, cell, elevation) - elevation(0, last)) < 1e-9);
  assert(std::abs(adaptive.sample(cell, cell, elevation) - elevation(last, last)) < 1e-9);

  using Edge = std::pair<int, int>;
  std::map<Edge, int> edges;
  int triangleCount = 0, landmarkTriangles = 0, halfPatchTriangles = 0, finePatchTriangles = 0, twiceArea = 0;
  adaptive.triangles([&](int a, int b, int c) {
    std::array<int, 3> vertex{a, b, c};
    std::array<int, 3> x{}, z{};
    std::array<double, 3> y{};
    for (int i = 0; i < 3; ++i) {
      assert(vertex[i] >= 0 && vertex[i] < samples * samples);
      const auto endpoints = std::minmax(vertex[i], vertex[(i + 1) % 3]);
      ++edges[{endpoints.first, endpoints.second}];
      x[i] = vertex[i] % samples;
      z[i] = vertex[i] / samples;
      y[i] = elevation(x[i], z[i]);
    }
    const int area = (z[1] - z[0]) * (x[2] - x[0]) - (x[1] - x[0]) * (z[2] - z[0]);
    assert(area > 0);
    twiceArea += area;
    const auto interior = [](const auto& points) {
      return cell / last * (0.2 * points[0] + 0.3 * points[1] + 0.5 * points[2]);
    };
    const double expected = 0.2 * y[0] + 0.3 * y[1] + 0.5 * y[2];
    assert(std::abs(adaptive.sample(interior(x), interior(z), elevation) - expected) < 1e-9);
    // The original grid's [32,36] × [36,40] patch contains the rock.
    if (std::all_of(x.begin(), x.end(), [](int v) { return v >= 32 && v <= 36; }) &&
        std::all_of(z.begin(), z.end(), [](int v) { return v >= 36 && v <= 40; })) {
      assert(area == 1);
      ++landmarkTriangles;
    }
    if (std::all_of(z.begin(), z.end(), [](int v) { return v >= 48 && v <= 52; })) {
      if (std::all_of(x.begin(), x.end(), [](int v) { return v >= 32 && v <= 36; })) ++halfPatchTriangles;
      if (std::all_of(x.begin(), x.end(), [](int v) { return v >= 36 && v <= 40; })) ++finePatchTriangles;
    }
    ++triangleCount;
    std::printf("%d %d %d\n", a, b, c);
  });
  assert(triangleCount > baseCount && triangleCount < 2 * last * last);
  assert(twiceArea == 2 * last * last);
  assert(landmarkTriangles == 32);
  if (argc > 1) {
    assert(halfPatchTriangles == 14);
    assert(finePatchTriangles == 32);
  }

  int boundaryEdges = 0;
  for (const auto& [edge, uses] : edges) {
    const int ax = edge.first % samples, bx = edge.second % samples;
    const int az = edge.first / samples, bz = edge.second / samples;
    const bool boundary = (ax == bx && (ax == 0 || ax == last)) || (az == bz && (az == 0 || az == last));
    assert(uses == (boundary ? 1 : 2));
    if (!boundary) continue;
    assert(std::abs(ax - bx) + std::abs(az - bz) == 1);
    ++boundaryEdges;
  }
  assert(boundaryEdges == 4 * last);

  // The maximum grid uses a 256-sample coarse stride. Counting only the
  // perimeter and centres exercises it without allocating a full heightfield.
  MediumTerrain largest(4097, cell);
  int largestCount = 0;
  largest.triangles([&](int, int, int) { ++largestCount; });
  assert(largestCount > baseCount && largestCount < 20000);
}
