#define main ravine_export_main
#include "../../skills/vast-world-generation/source/ravine.cpp"
#undef main

#include <cassert>
#include <cstdio>

std::array<std::uint16_t, kGrid * kGrid> activeRidge(int halfExtent) {
  constexpr int seed = 42;
  constexpr Coord inland{11, 7}, creek{0, 0};
  HighlandField highlands;
  highlands.shelfBands = true;
  const TerrainEncoding encoding{kTerrainMin, HighlandField::maximumM};
  const Ravine original{seed, true, true, true, true, true, true, true, encoding, &highlands};
  buildHighlands(highlands, original, halfExtent + kRegionalSupportHalo);
  const auto strata = buildRegionalStrata(original, halfExtent);
  auto regional = original;
  regional.regionalStrata = &strata;

  const auto before = Surface(original, inland).height;
  const auto after = Surface(regional, inland).height;
  constexpr int lowerShoulder = 35 * kGrid + 2;
  assert(encoding.decode(before[lowerShoulder]) - encoding.decode(after[lowerShoulder]) > 50.0);
  assert(Surface(original, creek).height == Surface(regional, creek).height);
  return after;
}

int main() {
  std::fputs("Regional strata fixture, seed 42, inland cell (11,7) and creek cell (0,0)\n", stderr);
  const auto small = activeRidge(1536);
  const auto large = activeRidge(2560);
  assert(small == large);
}
