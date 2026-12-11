#define main ravine_export_main
#include "../../skills/vast-world-generation/source/ravine.cpp"
#undef main

#include <cassert>
#include <cstdio>

Ravine cliffProfile(double terrainMaxM) {
  return {42, true, true, true, true, true, true, true, {kTerrainMin, terrainMaxM}};
}

PackCell cliffTile(const Ravine& profile, Coord cell, const Surface& surface) {
  constexpr int radius = 64;
  const HabitatField habitat(profile.seed, radius / kFinePerStand);
  CliffRockLookup rocks(profile, habitat, radius);
  const int minX = floorDivide(cell.x, kFinePerStand) * kFinePerStand;
  const int minZ = floorDivide(cell.z, kFinePerStand) * kFinePerStand;
  Woodland woodland(profile, habitat, radius, minX, minZ, minX + kFinePerStand, minZ + kFinePerStand);
  return scatter(profile, habitat, cell, surface, true, &rocks, true, &woodland);
}

Instance cliffGroup(double terrainMaxM) {
  constexpr Coord cell{-28, -61};
  const Ravine profile = cliffProfile(terrainMaxM);
  const Surface surface(profile, cell);
  auto objects = cliffTile(profile, cell, surface);
  std::vector<float> coverageScales;
  coverageScales.reserve(objects.proxy.size());
  for (const auto& crown : objects.proxy) coverageScales.push_back(crown.scale);
  limitMediumCrownHeight(objects);
  const auto crowns = horizonCrowns(surface, objects.proxy, coverageScales, &objects.detail, true, true);
  const auto crown = std::find_if(crowns.begin(), crowns.end(), [](const Instance& value) {
    return int(value.x / 32) == 2 && int(value.z / 32) == 2;
  });
  assert(crown != crowns.end());
  return *crown;
}

int main() {
  std::fputs("Medium crown contact fixture, seed 42, cell (-28,-61), group (2,2)\n", stderr);
  const auto stock = cliffGroup(kTerrainMax);
  const auto highlands = cliffGroup(HighlandField::maximumM);
  // This cell has no highland lift. The wider encoding shifts the fitted medium
  // root gap from about 12.1 mm to 15.7 mm without changing the source ground.
  assert(std::abs(stock.x - 70.85f) < 1e-4f && std::abs(stock.z - 89.94f) < 1e-4f);
  assert(std::abs(highlands.x - stock.x) < 1e-4f && std::abs(highlands.z - stock.z) < 1e-4f);
  assert(std::abs(highlands.scale - stock.scale) < 1e-5f && stock.yaw == highlands.yaw);

  // The tempting 2 m move in this cliff cell passes the wider
  // fine contact tolerance but detaches the visible card from its medium terrain.
  constexpr Coord ledge{-47, -61};
  std::fputs("Medium footprint fixture, seed 42, cell (-47,-61), group (7,2)\n", stderr);
  const Ravine profile = cliffProfile(HighlandField::maximumM);
  const Surface surface(profile, ledge);
  const auto objects = cliffTile(profile, ledge, surface);
  const auto crown = std::find_if(objects.proxy.begin(), objects.proxy.end(), [](const Instance& value) {
    return int(value.x / kMediumGroupM) == 7 && int(value.z / kMediumGroupM) == 2;
  });
  assert(crown != objects.proxy.end());
  assert(std::abs(crown->x - 116.9366684f) < 1e-4f && std::abs(crown->z - 35.7633324f) < 1e-4f);
}
