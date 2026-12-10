#define main ravine_export_main
#include "../../skills/vast-world-generation/source/ravine.cpp"
#undef main

#include <cassert>
#include <cstdio>

int main() {
  // Native terrain and packed source poses from the seed-42 cliff at (26, -31).
  std::fprintf(stderr, "Inset crown fixture, seed 42, cell (26,-31)\n");
  Ravine profile{42};
  profile.escarpments = true;
  profile.canopyStrata = true;
  profile.ridgeVegetation = true;
  profile.karstOutcrops = true;
  profile.fracturedOutcrops = true;
  profile.insetShelves = true;
  const Surface surface(profile, {26, -31});
  const std::vector<Instance> detail{
    {118.589996f, 105.571045f, 10.3000002f, .997790873f, .741481125f, 0},
    {97.1200027f, 62.2914772f, 20.8099995f, 2.87243342f, 1.15450108f, 0},
    {105.889999f, 56.4784355f, 27.1599998f, 4.14534283f, .622030854f, 0},
    {127.400002f, 50.858429f, 30.9200001f, 2.57630444f, 1.19918525f, 0},
  };
  const std::array<Instance, 3> medium{{
    {118.589996f, 105.721039f, 10.3000002f, .997790873f, .741481125f, 6},
    {99.5050049f, 59.5320015f, 21.9850006f, 2.87243342f, 1.63271105f, 6},
    {127.400002f, 51.0084305f, 30.9200001f, 2.57630444f, 1.19918525f, 6},
  }};
  const std::array<const Instance*, 4> parents{&medium[0], &medium[1], &medium[2], nullptr};
  const Instance original{118.589996f, 91.5636826f, 10.3000002f, .997790873f, 2.15721703f, 6};
  Instance crown = original;
  seatHorizonCrown(surface, parents, detail, crown, true, true);

  const gam3::ravine::MediumTerrain horizon(kGrid, kFineCellM);
  const auto farHeight = [&](double x, double z) {
    const auto raw = horizon.sample(x, z, [&](int column, int row) { return double(surface.height[row * kGrid + column]); });
    return kTerrainMin + raw * ((kTerrainMax - kTerrainMin) / 65535.0);
  };
  const auto clearance = [&](const Instance& pose) {
    return pose.y + 10.0 * pose.scale - std::max(surface.at(pose.x, pose.z).y, farHeight(pose.x, pose.z));
  };
  const auto foot = crownFootContact(surface, farHeight, crown, crown.x, crown.z);
  const double shift = std::hypot(crown.x - detail[0].x, crown.z - detail[0].z);
  assert(clearance(original) < -11.0 && clearance(crown) > 4.7);
  assert(shift > 4.0 && shift <= 7.3 * detail[0].scale);
  assert(std::floor(crown.x / 32) == std::floor(original.x / 32));
  assert(std::floor(crown.z / 32) == std::floor(original.z / 32));
  assert(crown.y == original.y && crown.scale == original.scale && crown.yaw == original.yaw);
  assert(foot && foot->fine <= -.10 && foot->far <= -.25);
}
