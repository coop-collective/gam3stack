#define main ravine_export_main
#include "../../skills/vast-world-generation/source/ravine.cpp"
#undef main

#include <cassert>
#include <cstdio>

int main() {
  constexpr Coord cell{17, 59};
  constexpr int seed = 42, radius = 64;
  std::fputs("Medium bench card fixture, seed 42, cell (17,59), group (5,3)\n", stderr);
  HighlandField highlands;
  highlands.shelfBands = true;
  const Ravine profile{seed, true, true, true, true, true, true, true,
                       {kTerrainMin, HighlandField::maximumM}, &highlands};
  buildHighlands(highlands, profile, radius * kFineCellM);
  const auto* tile = highlands.tile(cell);
  assert(tile && !tile->unbenchedLift.empty());
  const HabitatField habitat(seed, radius / kFinePerStand);
  CliffRockLookup rocks(profile, habitat, radius);
  const int minX = floorDivide(cell.x, kFinePerStand) * kFinePerStand;
  const int minZ = floorDivide(cell.z, kFinePerStand) * kFinePerStand;
  Woodland woodland(profile, habitat, radius, minX, minZ, minX + kFinePerStand, minZ + kFinePerStand);
  RaisedSamples raised;
  const Surface surface(profile, cell, &raised);
  auto objects = scatter(profile, habitat, cell, surface, true, &rocks, true, &woodland);
  limitMediumCrownHeight(objects);
  addMediumLedges(objects);
  MediumGround ground(surface, objects.proxy);
  ground.refineOutcrops(profile, cell, raised);

  const auto stem = std::find_if(objects.proxy.begin(), objects.proxy.end(), [](const Instance& p) {
    return p.palette == 6 && int(p.x / kMediumGroupM) == 5 && int(p.z / kMediumGroupM) == 3;
  });
  assert(stem != objects.proxy.end());
  std::vector<Instance> one{*stem};
  const auto mediumHeight = [&](double x, double z) { return ground.at(x, z); };
  const auto before = crownFootContact(surface, mediumHeight, *stem, stem->x, stem->z);
  assert(before && before->far > 9.0 && before->fine > 3.0);

  HighlandTile unchanged = *tile;
  unchanged.unbenchedLift.assign(unchanged.lift.begin(), unchanged.lift.end());
  seatBenchCards(unchanged, ground, one);
  assert(one.front().yaw == stem->yaw);

  seatBenchCards(*tile, ground, one);
  const auto& seated = one.front();
  assert(seated.x == stem->x && seated.y == stem->y && seated.z == stem->z && seated.scale == stem->scale);
  assert(std::abs(seated.yaw - stem->yaw - 40.0 * kTau / 360.0) < 1e-6);
  const auto after = crownFootContact(surface, mediumHeight, seated, seated.x, seated.z);
  assert(after && after->fine <= 2.0 && after->far <= 2.0);
  const float yaw = seated.yaw;
  seatBenchCards(*tile, ground, one);
  assert(one.front().yaw == yaw);
}
