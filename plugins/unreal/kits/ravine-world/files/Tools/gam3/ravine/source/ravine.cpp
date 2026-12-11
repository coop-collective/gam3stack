#include "medium-terrain.hpp"
#include "placement.hpp"
#include "rock-planting-columns.hpp"
#include "trails.hpp"

#include <algorithm>
#include <bitset>
#include <charconv>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>

namespace {

using namespace world_hierarchy;
namespace fs = std::filesystem;

constexpr int kGrid = 65;
constexpr double kTerrainMin = -24.0;
constexpr double kTerrainMax = 320.0;
constexpr double kWaterM = -0.8;
constexpr double kTau = 6.283185307179586;
constexpr double kStep = static_cast<double>(kFineCellM) / (kGrid - 1);
constexpr int kHorizonStride = 4;
constexpr double kButtressReach = 60.0;
constexpr double kCragSpacing = 224.0;
constexpr double kCragReach = 64.0;
constexpr double kRidgeSpacing = 416.0;
constexpr double kRidgeReach = 300.0;
constexpr double kOutcropReach = 88.0;
using LayerCounts = std::array<std::uint64_t, 7>;
using gam3::ravine::Trails;
// Enclosing horizontal radii of the stock meshes after palette normalization.
// Include close cards, rotated slope clumps, and the bank/ivy variants.
constexpr std::array<double,7> kTrailRadius{11.0,2.4,2.5,2.4,5.5,1.3,9.0};

struct TerrainEncoding {
  double minM = kTerrainMin;
  double maxM = kTerrainMax;

  double metresPerCode() const { return (maxM - minM) / 65535.0; }
  double decode(double code) const { return minM + code * metresPerCode(); }
  std::uint16_t encode(double metres) const {
    return static_cast<std::uint16_t>(std::lround((metres - minM) * 65535.0 / (maxM - minM)));
  }
};

double unit(std::uint32_t seed, Coord coord, std::uint32_t channel) {
  return static_cast<double>(hash(seed, coord, channel)) / 4294967296.0;
}

double smooth(double v) { return v * v * (3.0 - 2.0 * v); }

double band(double lo, double hi, double value) {
  return smooth(std::clamp((value - lo) / (hi - lo), 0.0, 1.0));
}

double between(double lo, double hi, double phase) { return lo + (hi - lo) * phase; }

double noise(std::uint32_t seed, double x, double z, double period, std::uint32_t channel) {
  const double u = x / period;
  const double v = z / period;
  const auto a = static_cast<int>(std::floor(u));
  const auto b = static_cast<int>(std::floor(v));
  const double fx = smooth(u - a);
  const double fz = smooth(v - b);
  return between(between(unit(seed, {a, b}, channel), unit(seed, {a + 1, b}, channel), fx),
                 between(unit(seed, {a, b + 1}, channel), unit(seed, {a + 1, b + 1}, channel), fx), fz);
}

struct HighlandTile {
  static constexpr int stride = 8;
  static constexpr int side = kFineCellM / stride + 1;
  std::array<float, side * side> lift{};

  // Allocated only on tiles where a bed's bench changes its original rise.
  std::vector<float> unbenchedLift;

  static double sample(const float* values, double x, double z) {
    const double col = std::clamp(x / stride, 0.0, double(side - 1));
    const double row = std::clamp(z / stride, 0.0, double(side - 1));
    const int i = std::min(int(col), side - 2), j = std::min(int(row), side - 2);
    const double u = col - i, v = row - j;
    const auto a = values[j * side + i], b = values[j * side + i + 1];
    const auto c = values[(j + 1) * side + i], d = values[(j + 1) * side + i + 1];
    return u + v <= 1.0 ? a + (b - a) * u + (c - a) * v
                        : d + (c - d) * (1.0 - u) + (b - d) * (1.0 - v);
  }
  double at(double x, double z) const { return sample(lift.data(), x, z); }

  double benchDisplacement(double x, double z) const {
    return at(x, z) - sample(unbenchedLift.data(), x, z);
  }
};

struct HighlandField {
  static constexpr int supportStep = 64;
  static constexpr int regionM = 4096;
  static constexpr int reach = 2000;
  // A range of at least 600 m whose R16 wet/dry rounding boundary agrees with the stock range.
  static constexpr double maximumM = 600.228289878875;

  struct Bed {
    double x, z, cs, sn, length, width, height, shoulder, fold, saddle, side;
  };
  bool shelfBands = false;
  std::map<Coord, HighlandTile> tiles;

  const HighlandTile* tile(Coord cell) const {
    const auto it = tiles.find(cell);
    return it == tiles.end() ? nullptr : &it->second;
  }

  double at(double x, double z) const {
    const Coord cell{int(std::floor(x / kFineCellM)), int(std::floor(z / kFineCellM))};
    const auto* field = tile(cell);
    return field ? field->at(x - cell.x * kFineCellM, z - cell.z * kFineCellM) : 0.0;
  }

  template <std::size_t N>
  static double quantile(std::array<double, N> values, double fraction) {
    std::sort(values.begin(), values.end());
    const double index = (N - 1) * fraction;
    const auto lower = std::size_t(index);
    return between(values[lower], values[std::min(lower + 1, N - 1)], index - lower);
  }

  template <class HeightAt>
  void build(std::uint32_t seed, int extent, HeightAt heightAt) {
    std::map<Coord, double> samples, means;
    const auto sample = [&](int x, int z) {
      auto [it, inserted] = samples.try_emplace({x, z}, 0.0);
      if (inserted) it->second = heightAt(x * supportStep, z * supportStep);
      return it->second;
    };
    const auto gridMean = [&](int x, int z) {
      auto [it, inserted] = means.try_emplace({x, z}, 0.0);
      if (inserted) {
        double sum = 0.0;
        for (int dz = -4; dz <= 4; dz++) {
          for (int dx = -4; dx <= 4; dx++) sum += sample(x + dx, z + dz);
        }
        it->second = sum / 81.0;
      }
      return it->second;
    };
    const auto support = [&](double x, double z) {
      const double gx = x / supportStep, gz = z / supportStep;
      const int i = int(std::floor(gx)), j = int(std::floor(gz));
      return between(between(gridMean(i, j), gridMean(i + 1, j), gx - i),
                     between(gridMean(i, j + 1), gridMean(i + 1, j + 1), gx - i), gz - j);
    };

    // Sample the finished source beyond the export boundary. The selected sites and
    // their support should agree when the same seed is exported at a different extent.
    const int first = floorDivide(-extent - reach, regionM), last = floorDivide(extent + reach, regionM);
    for (int rz = first; rz <= last; rz++) {
      for (int rx = first; rx <= last; rx++) {
        const int groupX = floorDivide(rx + 2, 4), groupZ = floorDivide(rz + 2, 4);
        const int key = rx + 2 - 4 * groupX + 4 * (rz + 2 - 4 * groupZ);
        const auto regionalSeed = seed ^ hash(0, {groupX, groupZ}, 0);
        const auto pick = [&](int property) {
          return static_cast<double>(hash(regionalSeed, {key, 520 + property}, 0)) / 4294967295.0;
        };
        if (pick(0) > .61) continue;

        struct Site {
          double x, z;
          std::array<double, 81> heights;
        };
        std::optional<Site> site;
        double best = 145.0;
        for (int k = 0; k < 12; k++) {
          const double x = regionM * (rx + .17 + .66 * pick(1 + 2 * k));
          const double z = regionM * (rz + .17 + .66 * pick(2 + 2 * k));
          if (std::abs(x) < 1450.0) continue;
          const int sx = int(std::floor(x / supportStep)), sz = int(std::floor(z / supportStep));
          std::array<double, 81> local{};
          std::array<double, 9> core{};
          for (int j = -4; j <= 4; j++) {
            for (int i = -4; i <= 4; i++) {
              const double h = sample(sx + i, sz + j);
              local[(j + 4) * 9 + (i + 4)] = h;
              if (std::abs(i) <= 1 && std::abs(j) <= 1) core[(j + 1) * 3 + (i + 1)] = h;
            }
          }
          const double score = .67 * quantile(local, .58) + .33 * quantile(core, .72);
          if (score > best) {
            best = score;
            site = Site{x, z, local};
          }
        }
        if (!site || std::abs(site->x) > extent + reach || std::abs(site->z) > extent + reach) continue;

        // Follow the principal direction of the existing upper shoulder.
        const double threshold = quantile(site->heights, .72);
        double n = 0, sx = 0, sz = 0, sxx = 0, szz = 0, sxz = 0;
        for (int z = 0; z < 9; z++) {
          for (int x = 0; x < 9; x++) {
            if (site->heights[z * 9 + x] < threshold) continue;
            n++;
            sx += x;
            sz += z;
            sxx += x * x;
            szz += z * z;
            sxz += x * z;
          }
        }
        const double heading = .5 * std::atan2(2 * (sxz - sx * sz / n), sxx - szz - (sx * sx - sz * sz) / n);
        const Bed bed{site->x, site->z, std::cos(heading), std::sin(heading), 900.0 + 500.0 * pick(25),
                      240.0 + 130.0 * pick(27), 210.0 + 55.0 * pick(26), support(site->x, site->z),
                      pick(29) * 6.28, (pick(31) - .5) * .7, pick(28) > .5 ? 1.0 : -1.0};
        addBed(bed, extent, support);
      }
    }
  }

  // Stratified dip: midslope soil shelves alternate with exposed, steeper risers.
  static double benchedRise(const Bed& bed, double along, double grade, double rise) {
    constexpr double spacing = 92.0;
    const double phase = 3.0 * bed.cs + 5.0 * bed.sn;
    const double dip = 5.0 * std::sin(along / 302.0 + phase) + 3.0 * std::sin(along / 241.0 - phase);
    const double layer = (rise + dip) / spacing;
    const double fraction = layer - std::floor(layer);
    const double step = spacing * (band(.30, .70, fraction) - fraction);
    const double continuity = .25 + .75 * band(-.76, .43,
        std::sin(along / 235.0 + phase) + .43 * std::sin(along / 107.0 - phase));
    const double heightFraction = rise / bed.height;
    const double mid = band(.10, .25, heightFraction) * (1.0 - band(.69, .90, heightFraction));
    return std::clamp(rise + step * (.78 * continuity) * band(1.0, 1.85, grade) * mid, 0.0, bed.height);
  }

  template <class SupportAt>
  void addBed(const Bed& bed, int extent, SupportAt support) {
    const int x0 = std::max(int(std::floor((bed.x - reach) / kFineCellM)), -extent / kFineCellM - 1);
    const int x1 = std::min(int(std::floor((bed.x + reach) / kFineCellM)), extent / kFineCellM);
    const int z0 = std::max(int(std::floor((bed.z - reach) / kFineCellM)), -extent / kFineCellM - 1);
    const int z1 = std::min(int(std::floor((bed.z + reach) / kFineCellM)), extent / kFineCellM);
    const double length = .85 * bed.length, width = .60 * bed.width;
    const auto bedRise = [&](double x, double z) {
      const double dx = x - bed.x, dz = z - bed.z;
      const double along = dx * bed.cs + dz * bed.sn;
      if (std::abs(along) >= length || std::abs(x) <= 620.0) return 0.0;
      const double across = (-dx * bed.sn + dz * bed.cs) * bed.side;
      const double offset = across - bed.width * (.26 * std::sin(2.5 * along / bed.length) +
              .09 * std::sin(7.0 * along / bed.length + bed.fold));
      if (offset <= -1.95 * width || offset >= .74 * width) return 0.0;
      const double shoulder = 1.0 - band(10.0, 35.0, bed.shoulder - support(x, z));
      if (shoulder <= 0.0) return 0.0;
      const double saddle = 1.0 - .33 * (1.0 - band(.06, .32, std::abs(along / bed.length - bed.saddle)));
      return bed.height * (1.0 - band(.50 * length, length, std::abs(along))) *
          band(-1.95 * width, -.15 * width, offset) * (1.0 - band(.14 * width, .74 * width, offset)) *
          saddle * shoulder * band(620.0, 1100.0, std::abs(x));
    };
    for (int cz = z0; cz <= z1; cz++) {
      for (int cx = x0; cx <= x1; cx++) {
        HighlandTile* patch = nullptr;
        for (int j = 0; j < HighlandTile::side; j++) {
          for (int i = 0; i < HighlandTile::side; i++) {
            const double x = cx * kFineCellM + i * HighlandTile::stride;
            const double z = cz * kFineCellM + j * HighlandTile::stride;
            const double originalRise = bedRise(x, z);
            if (originalRise <= 0.0) continue;
            double rise = originalRise;
            if (shelfBands && rise > .10 * bed.height && rise < .90 * bed.height) {
              const double dx = bedRise(x + 32.0, z) - bedRise(x - 32.0, z);
              const double dz = bedRise(x, z + 32.0) - bedRise(x, z - 32.0);
              const double grade = std::hypot(dx, dz) / 64.0;
              if (grade > 1.0) {
                const double along = (x - bed.x) * bed.cs + (z - bed.z) * bed.sn;
                rise = benchedRise(bed, along, grade, rise);
              }
            }
            if (!patch) patch = &tiles[{cx, cz}];
            const int node = j * HighlandTile::side + i;
            if (shelfBands) {
              // Overlapping beds each contribute their maximum. Capture the old
              // maxima before the first shaped sample diverges in this tile.
              if (patch->unbenchedLift.empty() && float(rise) != float(originalRise)) {
                patch->unbenchedLift.assign(patch->lift.begin(), patch->lift.end());
              }
              if (!patch->unbenchedLift.empty()) {
                auto& old = patch->unbenchedLift[node];
                old = std::max(old, static_cast<float>(originalRise));
              }
            }
            auto& cached = patch->lift[node];
            cached = std::max(cached, static_cast<float>(rise));
          }
        }
      }
    }
  }
};

struct Buttress {
  double x, z, width, depth, height, cs, sn;

  double rise(double atX, double atZ) const {
    const double dx = atX - x;
    const double dz = atZ - z;
    if (std::abs(dx) > kButtressReach || std::abs(dz) > kButtressReach) return 0.0;
    const double u = (cs * dx + sn * dz) / width;
    const double v = (-sn * dx + cs * dz) / depth;
    const double r = 0.61 * std::max(std::abs(u), std::abs(v)) + 0.39 * std::sqrt(u * u + v * v);
    return height * (0.18 * (1.0 - band(0.92, 1.24, r)) +
                     0.34 * (1.0 - band(0.67, 0.86, r)) +
                     0.34 * (1.0 - band(0.44, 0.57, r)) +
                     0.14 * (1.0 - band(0.25, 0.34, r)));
  }
};

struct Crag {
  // Intersect two sets of tilted joints and clip their outer corners. A shared
  // joint plane runs through both beds, leaving a shelf where the upper one retreats.
  struct Stack {
    double across, along, halfWidth, halfLength, height, shear, foundation;

    double surface(double u, double v, double ground) const {
      const double dz = v - along;
      const double dx = u - across - shear * dz;
      const auto edge = [&](double x, double z, double width, double length) {
        const double a = std::abs(x) - width;
        const double b = std::abs(z) - length;
        return std::max({a, b, (a + b + std::min(width, length) * 0.42) * 0.7071});
      };
      const double base = edge(dx, dz, halfWidth, halfLength);
      if (base >= 1.8) return ground;
      const double setback = halfWidth * 0.20;
      const double cap = edge(dx - setback, dz + shear * setback,
                              halfWidth * 0.66, halfLength * 0.74);
      const double bedding = foundation + 0.13 * (u - across) + 0.32 * shear * dz;
      const double ledge = between(std::max(ground, bedding + 0.46 * height), ground, band(-1.6, 1.8, base));
      return between(std::max(ledge, bedding + height), ledge, band(-1.3, 1.1, cap));
    }
  };

  double x, z;
  int side;
  double length, width, height, skew;
  std::array<Stack, 3> stacks;

  struct Influence {
    double rise, blend, planting;
  };

  double offset(double along) const { return skew * along + 9.0 * along * along; }

  double stackSurface(double atX, double atZ, double ground) const {
    const double along = atZ - z;
    const double inward = (atX - x) * side - offset(along / length);
    double result = ground;
    for (const auto& stack : stacks) result = std::max(result, stack.surface(inward, along, ground));
    return result;
  }

  Influence at(std::uint32_t seed, double atX, double atZ) const {
    const double along = (atZ - z) / length;
    if (std::abs(along) >= 1.0) return {};
    const double inward = (atX - x) * side - offset(along);
    if (inward <= -20.0 || inward >= width + 22.0) return {};

    // The face follows the creek, then turns and softens at either end of the ridge.
    const double ends = 1.0 - band(0.43, 1.0, std::abs(along));
    const double rear = 1.0 - band(width * 0.72, width + 22.0, inward);
    const double toe = band(-20.0, -11.0, inward);
    double wall = band(-4.0, 5.0, inward);
    double face = band(-6.0, -3.0, inward) * (1.0 - band(4.0, 8.0, inward));
    const double weathering = 1.0 - band(0.18, 0.29, std::abs(along));
    if (weathering > 0.0 && inward > -12.0 && inward < 15.0) {
      // Separate the narrow beds near the centre and fade them into the surrounding face.
      const double front = band(-12.0, -5.0, inward) * (1.0 - band(6.0, 15.0, inward));
      const double joints = noise(seed, x, atZ, 10.5, 97);
      const double fineJoints = noise(seed, atX, atZ, 5.5, 98);
      const double broken = inward + front * ((joints - 0.5) * 7.0 + (fineJoints - 0.5) * 2.4);
      const double lowerBed = band(-5.2, -1.7, broken);
      const double upperBed = band(1.3, 6.2, broken);
      const double lowerWeight = between(0.37, 0.51, joints);
      wall = between(wall, between(upperBed, lowerBed, lowerWeight), weathering);
      const double bedFace = band(-7.2, -4.0, broken) * (1.0 - band(5.0, 8.8, broken));
      face = between(face, bedFace, weathering);
    }
    const double shoulder = band(12.0, 19.0, inward);
    const double rise = height * ends * rear * (0.15 * toe + 0.65 * wall + 0.20 * shoulder);

    // Plant the apron and the lip above the face, with open rock between them.
    const double apron = toe * (1.0 - band(-9.0, -3.0, inward));
    const double lip = band(3.0, 8.0, inward) * (1.0 - band(15.0, 23.0, inward));
    return {rise, toe * rear * ends, ends * (std::max(apron, lip) - face)};
  }
};

struct Ridge {
  double x, z, halfLength, halfWidth, height, cs, sn, bend;
  double resistance = 1.0;

  struct Sample {
    double rise, edge;
  };

  Sample at(double atX, double atZ) const {
    const double dx = atX - x, dz = atZ - z;
    if (std::max(std::abs(dx), std::abs(dz)) > kRidgeReach) return {};
    const double u = cs * dx + sn * dz;
    const double v = -sn * dx + cs * dz;
    const double length = u / halfLength;
    const double a = std::abs(u) - halfLength;
    const double b = std::abs(v - bend * length * length) - halfWidth;
    // Clip the corners of each bed and leave two setbacks that can carry trees.
    const double edge = std::max({a, b, .707 * (a + b + .6 * halfWidth)});
    const double layered = height * (.24 * (1.0 - band(2.0, 36.0, edge)) +
                                     .34 * (1.0 - band(-17.0, -6.0, edge)) +
                                     .42 * (1.0 - band(-35.0, -24.0, edge)));
    if (resistance == 1.0) return {layered, edge};
    const double shoulder = .32 * height * (1.0 - band(-.93, .30, edge / halfWidth));
    return {between(shoulder, layered, resistance), edge};
  }
};

struct Outcrop {
  double x, z, length, width, bedding, height, cs, sn, shear, setback, jointPosition, jointSide;

  struct Sample { double ground, planting; };

  Sample at(double wx, double wz, double dx, double dz, double ground, double fracture, bool insetShelves) const {
    const double ox = wx - x, oz = wz - z;
    if (std::abs(ox) > kOutcropReach || std::abs(oz) > kOutcropReach) return {ground, 0.0};
    // Bent and offset joint planes break the outline while retaining long, recognizable faces.
    const double v = -sn * ox + cs * oz + .52 * dz;
    const double u = cs * ox + sn * oz + shear * v + .68 * dx;
    const auto joint = [](double a, double b, double l, double w) {
      return std::max({std::abs(a) - l, std::abs(b) - w,
                       .72 * a + .69 * b - .73 * l - .36 * w,
                       -.57 * a - .82 * b - .48 * l - .59 * w});
    };
    const double talus = joint(u, v, length + 7.0, width + 6.0);
    if (talus >= 16.0) return {ground, 0.0};
    const double outline = joint(u, v, length, width);
    // Differential weathering opens joints in some beds while adjacent
    // massive members retain their uninterrupted crown and ledges.
    const double soilBed = insetShelves ? fracture * (1.0 - band(.53, .68, jointSide)) : 0.0;
    fracture *= 1.0 - band(.46, .62, jointPosition);
    const double side = jointSide < .5 ? -v : v;
    const double along = u - length * between(-.04, .46, jointPosition) - (.26 + shear) * side;
    // A bedding joint is open from one side. A narrow rock rib remains on its
    // far side, and the rock column remains continuous at the sheltered back.
    const double jointTip = width * between(.12, .63, std::abs(2 * jointSide - 1));
    const double turn = std::max(0.0, side - .10 * width) * (.18 + .32 * jointPosition);
    const double chisel = between(2.3, 5.5, jointPosition);
    const double fissure = std::min(width * .245 - std::abs(along + turn), side + jointTip);
    const double lowerJoint = std::min(width * .22 - std::abs(along - chisel + .35 * turn), side - .13 * width);
    const double body = between(outline, std::max(outline, lowerJoint), fracture);
    const double capOutline = joint(u - .17 * length, v - setback * width, length * .76, width * .76);
    const double cap = between(capOutline, std::max(capOutline, fissure), fracture);
    const double brokenTop = std::min(width * .26 - std::abs(along + 1.6 * turn + .48 * chisel), side + jointTip + 2.6);
    const double upperOutline = std::max(cap, -.84 * u + .25 * v - .22 * length);
    const double split = between(upperOutline, std::max(upperOutline, brokenTop), fracture);
    // The lower bed projects on only the jointed flank. Its two angled end
    // planes terminate the lip before it can wrap the entire tower.
    const double bench = std::max({outline - between(4.5, 9.5, jointPosition),
                                    std::abs(along + 2.2) - length * .61, -side - jointTip});
    const double foot = 1.0 - band(-2.0, 16.0, talus);
    const double collar = fracture * (1.0 - band(-1.8, 2.0, bench));
    const double wall = 1.0 - band(-2.0, 3.5, body);
    const double upper = 1.0 - band(-1.9, 2.5, cap);
    const double summit = 1.0 - band(-2.0, 2.3, split);
    const double bed = bedding + .075 * u - .12 * v;
    const auto raise = [](double lower, double level, double weight) {
      return lower + weight * std::max(0.0, level - lower);
    };
    double y = raise(ground, bed + .18 * height, foot);
    y = raise(y, bed + between(.34, .48, jointSide) * height, collar);
    y = raise(y, bed + .61 * height, wall);
    y = raise(y, bed + .82 * height, upper);
    const double detached = fracture * band(1.5, 7.5, along) * band(-jointTip, width * .32, side);
    y = raise(y, bed + height * (1.0 - .14 * detached), summit);
    const auto lip = [](double edge) { return band(-9.0, -6.0, edge) * (1.0 - band(-3.6, -1.8, edge)); };
    const auto face = [](double edge) { return band(-2.9, -.9, edge) * (1.0 - band(1.9, 4.2, edge)); };
    const double shelf = std::max({fracture * lip(bench) * (1.0 - wall), lip(body) * (1.0 - upper), lip(cap) * (1.0 - summit), lip(split)});
    const double bare = std::max({fracture * face(bench) * (1.0 - wall), face(body) * (1.0 - upper), face(cap) * (1.0 - summit), face(split)});
    if (soilBed <= 0.0) return {y, .71 * shelf - .94 * bare};

    // A cross-joint interrupts the soil-bearing bed on one flank. Form its tread
    // through the existing middle face, retaining the original toe and cap.
    const double axis = u + .22 * (side - width);
    const double ends = std::abs(axis + .08 * length) - .87 * length;
    const double crossJoint = 1.65 - std::abs(axis - (.43 - .73 * jointPosition) * length);
    const double edge = std::max({.30 * width - side, ends, crossJoint});
    const double flank = soilBed * (1.0 - band(-.8, 1.8, edge));
    const double level = bed + between(.47, .54, jointPosition) * height;
    const double offset = y - level;
    const double reach = std::min(17.5, .19 * height);
    const double tread = flank * (1.0 - band(.68 * reach, reach, std::abs(offset)));
    const double seating = tread * band(.0, .14 * height, level - ground);
    y = std::max(ground, y - seating * offset);
    const double roots = seating * (1.0 - band(.52 * reach, .86 * reach, std::abs(offset)));
    return {y, between(.71 * shelf - .94 * bare, .81, roots)};
  }
};

struct Ravine {
  std::uint32_t seed;
  bool escarpments = false;
  bool canopyStrata = false;
  bool ridgeVegetation = false;
  bool karstOutcrops = false;
  bool fracturedOutcrops = false;
  bool insetShelves = false;
  bool branchValleys = false;
  TerrainEncoding terrain{};
  const HighlandField* highlands = nullptr;
  const std::map<Coord, double>* regionalStrata = nullptr;
  const Trails* trails = nullptr;
  bool meadows = false;

  struct Relief {
    double height, planting;
    double underlying = 0.0;
  };

  std::vector<Ridge> ridges(double minX, double minZ, double maxX, double maxZ) const {
    std::vector<Ridge> values;
    if (!escarpments) return values;
    const auto index = [](double metres) { return static_cast<int>(std::floor(metres / kRidgeSpacing)); };
    for (int z = index(minZ - kRidgeReach); z <= index(maxZ + kRidgeReach); ++z) {
      for (int x = index(minX - kRidgeReach); x <= index(maxX + kRidgeReach); ++x) {
        const Coord key{x, z};
        const double cx = (x + between(.19, .81, unit(seed, key, 186))) * kRidgeSpacing;
        const double cz = (z + between(.19, .81, unit(seed, key, 187))) * kRidgeSpacing;
        if (cx < minX - kRidgeReach || cx > maxX + kRidgeReach ||
            cz < minZ - kRidgeReach || cz > maxZ + kRidgeReach || unit(seed, key, 188) < .16) continue;
        const double heading = between(.23, .88, unit(seed, key, 189));
        values.push_back({cx, cz, between(124.0, 190.0, unit(seed, key, 190)),
                         between(72.0, 104.0, unit(seed, key, 191)), between(119.0, 161.0, unit(seed, key, 192)),
                         std::cos(heading), std::sin(heading), between(-18.0, 18.0, unit(seed, key, 193))});
        if (regionalStrata) {
          const auto host = regionalStrata->find(key);
          if (host != regionalStrata->end()) values.back().resistance = host->second;
        }
      }
    }
    return values;
  }

  Relief plateau(double x, double z, double dx, double dz, const std::vector<Ridge>& ridges) const {
    // Rotate the strata away from the world grid and break the faces with
    // smaller joints. Continuous fields keep the same shelves across cells.
    const double u = .87 * x + .49 * z + 110.0 * (noise(seed, x, z, 290.0, 181) - .5);
    const double v = -.49 * x + .87 * z + 72.0 * (noise(seed, x, z, 225.0, 182) - .5);
    const double mass = .74 * noise(seed, u, v * 1.55, 724.0, 183) +
                        .26 * noise(seed, u, v, 212.0, 184) +
                        .044 * (noise(seed, x, z, 28.0, 185) - .5);
    const double foundation = -18.0 + 33.0 * band(.25, .36, mass) + 54.0 * band(.43, .52, mass) +
                                       45.0 * band(.60, .68, mass);
    Ridge::Sample crest{};
    for (const auto& ridge : ridges) {
      const auto sample = ridge.at(x + dx * 2.4, z + dz * 2.4);
      if (sample.rise > crest.rise) crest = sample;
    }
    const double exposed = std::max(0.0, crest.rise - .68 * std::max(0.0, foundation));
    double planting = 0.0;
    if (ridgeVegetation && exposed > 9.0) {
      // The rising bands are the exposed beds. Their setbacks can hold soil.
      const double edge = crest.edge;
      const double lowerFace = band(-19.0, -15.0, edge) * (1.0 - band(-8.0, -4.0, edge));
      const double upperFace = band(-37.0, -33.0, edge) * (1.0 - band(-26.0, -22.0, edge));
      const double shelf = band(-26.0, -22.0, edge) * (1.0 - band(-19.0, -16.0, edge));
      const double apron = band(-9.0, -5.0, edge) * (1.0 - band(1.0, 5.0, edge));
      const double runoff = .68 * noise(seed, x + .09 * crest.rise, z * .69, 30.0, 276) +
                            .32 * noise(seed, x, z, 108.0, 277);
      const double wet = band(.32, .72, runoff) * band(9.0, 30.0, exposed);
      planting = wet * (.64 * std::max(shelf, apron) - .91 * std::max(lowerFace, upperFace));
    }
    return {foundation + exposed, planting};
  }

  double channel(double z) const {
    return 76.0 * (noise(seed, 74.0, z, 206.0, 22) - 0.5) +
           30.0 * (noise(seed, -32.0, z, 81.0, 23) - 0.5);
  }

  struct CreekBend {
    double turn, offset;
  };

  CreekBend creekBend(double z) const {
    const double phase = z / 88.0 + 0.47 * noise(seed, 0, z, 113.0, 107) + unit(seed, {0, 0}, 108);
    const double turn = std::sin(kTau * phase);
    return {turn, turn * between(4.5, 8.2, noise(seed, 0, z, 78.0, 109))};
  }

  // Both ends of each horizon-length reach need a submerged terrain sample
  // in the same column. Ease only the bank that would otherwise pinch off.
  double crossingHalfWidth(double centreX, double z, double side) const {
    constexpr double step = kStep * kHorizonStride;
    const double row = std::floor(z / step);
    const auto crossing = [&](double reach) {
      const double middle = (reach + 0.5) * step;
      return step * std::round((channel(middle) + creekBend(middle).offset) / step);
    };
    const double before = side * crossing(row - 1.0), here = side * crossing(row);
    const double after = side * crossing(row + 1.0);
    const double edge = between(std::max(before, here), std::max(here, after), smooth(z / step - row));
    return edge - side * centreX + 0.95;
  }

  double creekBed(double across, double x, double z) const {
    const double gravel = noise(seed, x, z, 9.0, 39) - 0.5;
    const double terrace = 3.6 + 1.3 * gravel;
    const double valleyDistance = std::abs(across);
    if (valleyDistance >= 24.0) return terrace;
    const auto bend = creekBend(z);
    const double lateral = across - bend.offset;
    const double side = lateral < 0 ? -1.0 : 1.0;
    const double pointBar = band(-0.55, 0.78, -side * bend.turn);
    const double pool = band(0.35, 0.97, std::abs(bend.turn));
    const double naturalHalfWidth = 2.8 + 0.8 * noise(seed, side * 31.0, z, 16.0, 110) +
                                pool * between(3.6, 1.2, pointBar) + 0.8 * gravel;
    const double halfWidth = std::max(naturalHalfWidth, crossingHalfWidth(x - lateral, z, side));
    const double distance = std::abs(lateral);
    double surface;
    if (distance < halfWidth) {
      // Riffles connect the scoured pools at the outside of successive bends.
      const double fraction = distance / halfWidth;
      surface = kWaterM - (0.82 + 2.15 * pool) * (1.0 - fraction * fraction);
    } else {
      // On the inside bend a broad gravel apron emerges just above the water.
      // The opposite bank rises quickly to the wooded terrace.
      const double shore = distance - halfWidth;
      const double apron = between(1.7, 7.5, pointBar);
      const double lipHeight = between(2.9, 0.65, pointBar);
      surface = kWaterM + lipHeight * band(0, apron, shore) +
                (terrace - kWaterM - lipHeight) * band(apron, apron + 5.5, shore);
    }
    return between(surface, terrace, band(17.0, 24.0, valleyDistance));
  }

  std::vector<Buttress> buttresses(double minX, double minZ, double maxX, double maxZ) const {
    constexpr double spacing = 72.0;
    const auto index = [](double value) { return static_cast<int>(std::floor(value / spacing)); };
    std::vector<Buttress> result;
    for (int z = index(minZ - kButtressReach); z <= index(maxZ + kButtressReach); ++z) {
      for (int x = index(minX - kButtressReach); x <= index(maxX + kButtressReach); ++x) {
        const Coord key{x, z};
        const double cx = (x + between(0.18, 0.82, unit(seed, key, 71))) * spacing;
        const double cz = (z + between(0.18, 0.82, unit(seed, key, 72))) * spacing;
        const double offset = std::abs(cx - channel(cz));
        if (cx < minX - kButtressReach || cx > maxX + kButtressReach ||
            cz < minZ - kButtressReach || cz > maxZ + kButtressReach ||
            offset < 21.0 || unit(seed, key, 73) < 0.12) continue;
        const double width = between(23.0, 42.0, unit(seed, key, 74));
        const double depth = between(19.0, 34.0, unit(seed, key, 75));
        const double height = between(0.36, 1.06, unit(seed, key, 76)) * (width + depth * 0.72) *
                              between(0.83, 1.12, noise(seed, cx, cz, 185.0, 79));
        const double yaw = unit(seed, key, 77) * kTau;
        result.push_back({cx, cz, width, depth, height, std::cos(yaw), std::sin(yaw)});
      }
    }
    return result;
  }

  std::vector<Crag> crags(double minX, double minZ, double maxX, double maxZ) const {
    const auto first = static_cast<int>(std::floor((minZ - kCragReach) / kCragSpacing));
    const auto last = static_cast<int>(std::floor((maxZ + kCragReach) / kCragSpacing));
    std::vector<Crag> result;
    for (int section = first; section <= last; ++section) {
      // Stagger the two banks so the water keeps a clear route between crags.
      for (int side : {-1, 1}) {
        const Coord key{side, section};
        const double phase = side < 0 ? between(0.18, 0.40, unit(seed, key, 91))
                                      : between(0.60, 0.83, unit(seed, key, 91));
        const double z = (section + phase) * kCragSpacing;
        const double x = channel(z) + side * between(37.0, 59.0, unit(seed, key, 92));
        if (x < minX - kCragReach - 20.0 || x > maxX + kCragReach + 20.0 ||
            z < minZ - kCragReach || z > maxZ + kCragReach) continue;
        const double length = between(29.0, 49.0, unit(seed, key, 93));
        const double width = between(22.0, 36.0, unit(seed, key, 94));
        const double height = between(39.0, 63.0, unit(seed, key, 95));
        const double skew = between(-10.0, 10.0, unit(seed, key, 96));
        Crag crag{x, z, side, length, width, height, skew, {}};
        // The main stack stands behind the planted lip. Two narrower outcrops
        // flank it at different depths, breaking the skyline and exposing their sides.
        for (int i = 0; i < 3; ++i) {
          const Coord joint{side * (i + 1), section};
          const bool centre = i == 1;
          const double across = centre ? width * 0.95 : between(5.0, width * 0.59, unit(seed, joint, 99));
          const double along = (i - 1) * length * between(0.54, 0.64, unit(seed, joint, 100));
          const double halfWidth = centre ? width * 0.36 : between(6.0, 11.0, unit(seed, joint, 101));
          const double halfLength = length * (centre ? 0.32 : between(0.17, 0.25, unit(seed, joint, 102)));
          const double rise = height * (centre ? between(0.45, 0.68, unit(seed, joint, 103))
                                               : between(0.30, 0.65, unit(seed, joint, 103)));
          // Anchor beds in world elevation so a level shelf can cut across the sloping bank.
          const double anchorX = x + side * (across + crag.offset(along / length));
          const double anchorZ = z + along;
          const auto towers = buttresses(anchorX - 3.0, anchorZ - 3.0, anchorX + 3.0, anchorZ + 3.0);
          const auto terraces = ridges(anchorX - 7.0, anchorZ - 7.0, anchorX + 7.0, anchorZ + 7.0);
          const double foundation = relief(anchorX, anchorZ, towers, {crag}, terraces, false).height;
          crag.stacks[i] = {across, along, halfWidth, halfLength, rise,
                            between(-0.40, 0.40, unit(seed, joint, 104)), foundation};
        }
        result.push_back(crag);
      }
    }
    return result;
  }

  Relief relief(double x, double z, const std::vector<Buttress>& towers, const std::vector<Crag>& cragChain,
                const std::vector<Ridge>& terraces, bool includeStacks = true,
                const std::vector<Outcrop>& spires = {}) const {
    const double across = x - channel(z);
    const double distance = std::abs(across);
    const double bank = across < 0.0 ? -49.0 : 49.0;
    const double bend = noise(seed, bank, z, 82.0, 32);
    const double ledge = distance + (noise(seed, x, z, 59.0, 21) - 0.5) * 26.0;
    const double drainageNoise = noise(seed, x * .64 + bank, z, 57.0, 81);
    const double ravines = band(0.64, 0.92, drainageNoise);
    const double gully = ravines * band(19.0, 48.0, distance) * (1.0 - band(88.0, 175.0, distance));
    const double bluffStart = between(20.0, 42.0, bend);
    const double bluff = band(bluffStart, bluffStart + 32.0, ledge) * (15.0 + noise(seed, x, z, 108.0, 24) * 25.0);
    const double wallStart = between(51.0, 92.0, noise(seed, bank, z, 144.0, 30));
    const double wall = band(wallStart, wallStart + 45.0, ledge) * (15.0 + noise(seed, x, z, 124.0, 25) * 37.0);
    const double upland = band(93.0, 220.0, ledge) * (10.0 + noise(seed, x, z, 360.0, 28) * 79.0);
    const double reliefBand = band(12.0, 30.0, distance);
    const double debris = reliefBand * (3.4 * noise(seed, x, z, 8.0, 27) + 6.3 * noise(seed, x, z, 23.0, 26));
    const double dx = (noise(seed, x, z, 13.0, 82) - 0.5) * 5.2;
    const double dz = (noise(seed, x, z, 17.0, 83) - 0.5) * 5.8;
    double rock = 0;
    for (const auto& tower : towers) rock = std::max(rock, tower.rise(x + dx, z + dz));
    Crag::Influence crag{};
    const Crag* exposed = nullptr;
    for (const auto& formation : cragChain) {
      const auto at = formation.at(seed, x + dx * 0.65, z + dz * 0.65);
      if (at.rise > crag.rise) {
        crag = at;
        exposed = &formation;
      }
    }
    rock = std::max(crag.rise, rock * (1.0 - 0.76 * crag.blend));
    const double bed = creekBed(across, x, z);
    double ground = bed + bluff + wall + upland + reliefBand * rock + debris - 24.0 * gully;
    double planting = crag.planting * reliefBand;
    if (escarpments && distance > 65.0) {
      const double uplandBlend = band(65.0, 160.0, distance);
      // Preserve the water and its banks. Away from the central ravine,
      // replace most isolated rises with connected upland strata.
      const auto plateauSite = plateau(x, z, dx, dz, terraces);
      ground += uplandBlend * (plateauSite.height - upland - .65 * reliefBand * rock - .30 * wall);
      planting += plateauSite.planting * uplandBlend * (1.0 - std::abs(planting));
    }
    if (exposed && includeStacks) {
      ground = between(ground, exposed->stackSurface(x + dx * 0.65, z + dz * 0.65, ground), reliefBand);
    }
    const double underlying = ground;
    if (!spires.empty() && distance > 135.0 && gully == 0.0 && ground > kWaterM + 5.0) {
      // Fade outside the complete active gully before raising any rock near the valley.
      const double drainage = (1.0 - band(175.0, 198.0, distance)) * band(.54, .64, drainageNoise);
      const double upland = band(135.0, 180.0, distance) * (1.0 - drainage) *
                            band(kWaterM + 5.0, kWaterM + 20.0, ground);
      // Keep the contact and planting halo around valley drainage on the existing beds.
      const double fracture = fracturedOutcrops ? band(196.0, 220.0, distance) *
                              (1.0 - (1.0 - band(178.0, 208.0, distance)) * band(.36, .53, drainageNoise)) : 0.0;
      Outcrop::Sample highest{ground, 0.0};
      for (const auto& spire : spires) {
        const auto sample = spire.at(x, z, dx, dz, ground, fracture, insetShelves);
        if (sample.ground > highest.ground) highest = sample;
      }
      if (highest.ground > ground) {
        const double contact = band(0.0, 3.0, highest.ground - ground) * upland;
        ground = between(ground, highest.ground, upland);
        const double runoff = .34 + .66 * noise(seed, x + .08 * ground, z * .72, 33.0, 381);
        planting = between(planting, highest.planting * runoff, contact);
      }
    }
    return {std::clamp(ground, kTerrainMin, kTerrainMax), planting, std::clamp(underlying, kTerrainMin, kTerrainMax)};
  }

  Relief inciseValleys(Relief source, double x, double z) const {
    constexpr double protectedRadius = 580.0;
    const double distance = std::abs(x);
    if (!branchValleys || distance <= protectedRadius) return source;

    constexpr double spacing = 6100.0;
    constexpr double width = 1550.0;
    const bool east = x >= 0.0;
    // Address separate seeded drainage properties on either side of the creek.
    const auto pick = [&](int reach, int property) {
      return static_cast<double>(hash(seed, {reach, property}, 0)) / 4294967295.0;
    };
    const double bend = spacing * (.14 * std::sin(distance / 1530.0 + kTau * pick(east ? 0 : 1, 410)) +
                                   .05 * std::sin(distance / 590.0));
    const double along = z - (east ? .52 : -.42) * distance - bend;
    const int sector = static_cast<int>(std::floor(along / spacing));
    double weight = 0.0;
    for (int reach = sector - 1; reach <= sector + 1; ++reach) {
      const auto draw = [&](int property) { return pick(reach, property + (east ? 16 : 0)); };
      const double mouth = (reach + .25 + .50 * draw(411)) * spacing;
      const double offset = along - mouth - .11 * (draw(412) - .5) * std::min(distance, 12000.0);
      const double localWidth = width * (.80 + .42 * draw(413));
      const double strength = .77 + .25 * draw(414);
      const double trunk = 1.0 - band(.13 * localWidth, localWidth, std::abs(offset));
      const double branch = std::max(0.0, distance - (.65 + .80 * draw(415)) * 1000.0);
      const double spread = std::min(3300.0, branch * (.27 + .11 * draw(416)));
      const double arms = std::max(1.0 - band(.12 * localWidth, .62 * localWidth, std::abs(offset - spread)),
                                   1.0 - band(.10 * localWidth, .53 * localWidth, std::abs(offset + .83 * spread)));
      weight = std::max(weight, strength * std::max(trunk, .72 * band(0, 460, branch) * arms));
    }

    const double depth = 125.0 * band(.20, .92, weight) * band(protectedRadius, 950.0, distance);
    // Apply the same monotone cut to the outcrop and its foundation so
    // refinement retains the original relief ordering. Terrain below 5 m is untouched.
    const auto lower = [&](double h) {
      return h - std::min({depth, .72 * std::max(0.0, h - 5.0), 44.0 + .14 * (h - 56.0)});
    };
    return {lower(source.height), source.planting, lower(source.underlying)};
  }

  double existingGround(double x, double z) const {
    const auto towers = buttresses(x - 3.0, z - 3.0, x + 3.0, z + 3.0);
    const auto chain = crags(x - 3.0, z - 3.0, x + 3.0, z + 3.0);
    const auto terraces = ridges(x - 7.0, z - 7.0, x + 7.0, z + 7.0);
    return relief(x, z, towers, chain, terraces).height;
  }

  std::vector<Outcrop> outcrops(double minX, double minZ, double maxX, double maxZ) const {
    std::vector<Outcrop> result;
    if (!karstOutcrops) return result;
    constexpr double spacing = 464.0, reach = 242.0;
    const auto index = [](double metres) { return static_cast<int>(std::floor(metres / spacing)); };
    for (int gz = index(minZ - reach); gz <= index(maxZ + reach); ++gz) {
      for (int gx = index(minX - reach); gx <= index(maxX + reach); ++gx) {
        const Coord key{gx, gz};
        if (unit(seed, key, 320) > .64) continue;
        const double cx = (gx + between(.30, .70, unit(seed, key, 321))) * spacing;
        const double cz = (gz + between(.27, .73, unit(seed, key, 322))) * spacing;
        const double heading = between(-.89, 1.42, unit(seed, key, 323));
        const double cs = std::cos(heading), sn = std::sin(heading);
        const int count = 3 + static_cast<int>(3.0 * unit(seed, key, 324));
        const double separation = between(46.0, 61.0, unit(seed, key, 325));
        const double strength = between(.90, 1.09, unit(seed, key, 326));
        for (int i = 0; i < count; ++i) {
          const auto draw = [&](int channel) { return unit(seed, key, 328 + i * 10 + channel); };
          const double along = (i - .5 * (count - 1)) * separation + between(-8.0, 8.0, draw(0));
          const double across = between(-18.0, 18.0, draw(1));
          const double x = cx + cs * along - sn * across, z = cz + sn * along + cs * across;
          if (x < minX - kOutcropReach || x > maxX + kOutcropReach ||
              z < minZ - kOutcropReach || z > maxZ + kOutcropReach ||
              std::abs(x - channel(z)) < 135.0) continue;
          const double foundation = existingGround(x, z);
          const double rise = (i == count / 2 ? between(95.0, 134.0, draw(2)) : between(52.0, 110.0, draw(2))) * strength;
          const double height = std::min(rise, kTerrainMax - 9.0 - foundation);
          if (height < 35.0) continue;
          const double direction = heading + between(-.81, .81, draw(3));
          result.push_back({x, z, between(17.0, 33.0, draw(4)), between(13.0, 23.5, draw(5)),
                            foundation, height, std::cos(direction), std::sin(direction),
                            between(-.31, .31, draw(6)), between(-.32, .32, draw(7)), draw(8), draw(9)});
        }
      }
    }
    return result;
  }

  // Seeded open meadows with soft forest edges: 0 is forest, 1 is open meadow.
  double meadow(double x, double z) const {
    if (!meadows) return 0;
    const double broad = noise(seed, x, z, 420.0, 290);
    const double edge = noise(seed, x, z, 96.0, 291);
    return band(.55, .66, .78 * broad + .22 * edge);
  }

  double cover(double x, double z) const {
    const double grove = noise(seed, x, z, 51.0, 36);
    const double broad = noise(seed, x, z, 108.0, 37);
    // Keep sunlit gaps in the canopy while filling most sheltered banks and shelves.
    return band(0.21, 0.54, grove * 0.6 + broad * 0.4);
  }

  struct CellFormations {
    std::vector<Buttress> towers;
    std::vector<Crag> crags;
    std::vector<Ridge> ridges;
    std::vector<Outcrop> spires;
  };

  CellFormations cellFormations(Coord cell) const {
    const double x = cell.x * kFineCellM, z = cell.z * kFineCellM;
    const double endX = x + kFineCellM, endZ = z + kFineCellM;
    // Include the same domain warp halo when sampling both sides of a tile border.
    return {buttresses(x - 3.0, z - 3.0, endX + 3.0, endZ + 3.0),
            crags(x - 3.0, z - 3.0, endX + 3.0, endZ + 3.0),
            ridges(x - 7.0, z - 7.0, endX + 7.0, endZ + 7.0),
            outcrops(x, z, endX, endZ)};
  }

  Relief sourceRelief(const CellFormations& forms, double x, double z) const {
    return inciseValleys(relief(x, z, forms.towers, forms.crags, forms.ridges, true, forms.spires), x, z);
  }
};

// The outermost contributing 416 m anchor may support a spire or plant in a neighbouring
// cell. Build its materials from the original geology before any soft ridge can change a foundation.
constexpr int kRegionalSupportHalo = 6 * kFineCellM;

std::map<Coord, double> buildRegionalStrata(const Ravine& stock, int extent) {
  const auto keyOf = [](const Ridge& ridge) {
    return Coord{int(std::floor(ridge.x / kRidgeSpacing)), int(std::floor(ridge.z / kRidgeSpacing))};
  };
  const auto seed = stock.seed;
  const double margin = extent + 2 * kFineCellM;
  const double karstMargin = margin + kRidgeReach * 2 + 64.0;
  std::map<Coord, double> foundations;
  for (const auto& spire : stock.outcrops(-karstMargin, -karstMargin, karstMargin, karstMargin)) {
    for (const auto& ridge : stock.ridges(spire.x - 32, spire.z - 32, spire.x + 32, spire.z + 32)) {
      double support = 0.0;
      for (int dz : {-32, 0, 32}) for (int dx : {-32, 0, 32}) {
        support = std::max(support, ridge.at(spire.x + dx, spire.z + dz).rise / ridge.height);
      }
      if (support > .08) {
        auto& weight = foundations[keyOf(ridge)];
        weight = std::max(weight, band(.08, .38, support));
      }
    }
  }
  std::map<Coord, double> result;
  for (const auto& ridge : stock.ridges(-margin, -margin, margin, margin)) {
    const auto key = keyOf(ridge);
    const double x = ridge.x, z = ridge.z;
    const double u = .87 * x + .49 * z, v = -.49 * x + .87 * z;
    const double warped = v + 475.0 * (noise(seed, u, v, 2110.0, 571) - .5);
    const double belt = .8 * noise(seed, u * .62, warped * 1.55, 1770.0, 572) +
                        .2 * noise(seed, u, v, 3000.0, 573);
    const auto foundation = foundations.find(key);
    const double mass = stock.plateau(x, z, 0, 0, {}).height;
    const double highland = stock.highlands ? stock.highlands->at(x, z) : 0.0;
    const double strength = std::max({band(.36, .59, belt), 1.0 - band(720.0, 1220.0, std::abs(x)),
        band(4.0, 35.0, highland), band(147.0, 159.0, ridge.height), band(66.0, 104.0, mass),
        foundation == foundations.end() ? 0.0 : foundation->second});
    if (strength < 1.0) result.emplace(key, strength);
  }
  return result;
}

using RaisedSamples = std::bitset<kGrid * kGrid>;

struct Surface {
  std::array<std::uint16_t, kGrid * kGrid> height{};
  std::array<float, kGrid * kGrid> planting{};
  TerrainEncoding terrain;
  bool hasCliffPlanting = false;

  Surface(const Ravine& profile, Coord cell, RaisedSamples* raised = nullptr) : terrain(profile.terrain) {
    const double originX = cell.x * kFineCellM;
    const double originZ = cell.z * kFineCellM;
    const auto forms = profile.cellFormations(cell);
    const auto* highland = profile.highlands ? profile.highlands->tile(cell) : nullptr;
    const auto* trails = profile.trails && profile.trails->nearCell(originX+64,originZ+64,64) ? profile.trails : nullptr;
    hasCliffPlanting = !forms.crags.empty();
    for (int z = 0; z < kGrid; ++z) {
      for (int x = 0; x < kGrid; ++x) {
        const double px = originX + x * kStep, pz = originZ + z * kStep;
        auto point = profile.sourceRelief(forms, px, pz);
        if (highland) {
          const double lift = highland->at(x * kStep, z * kStep);
          point.height += lift;
          point.underlying += lift;
        }
        const int i = z * kGrid + x;
        if (trails) {
          point.height = trails->ground(px,pz,point.height);
          point.underlying = std::min(point.underlying,point.height);
        }
        height[i] = terrain.encode(point.height);
        if (raised && point.height > point.underlying) {
          raised->set(i, height[i] > terrain.encode(point.underlying));
        }
        planting[i] = static_cast<float>(point.planting);
      }
    }
    if (profile.ridgeVegetation && !hasCliffPlanting) {
      hasCliffPlanting = std::any_of(planting.begin(), planting.end(), [](float weight) { return weight != 0; });
    }
  }

  struct Sample {
    double y, dx, dz, planting;
    double slope() const { return std::sqrt(dx * dx + dz * dz); }
  };

  Sample at(double x, double z) const {
    const double u = std::clamp(x / kStep, 0.0, static_cast<double>(kGrid - 1));
    const double v = std::clamp(z / kStep, 0.0, static_cast<double>(kGrid - 1));
    const int col = std::min(static_cast<int>(u), kGrid - 2);
    const int row = std::min(static_cast<int>(v), kGrid - 2);
    const double fx = u - col;
    const double fz = v - row;
    const auto i = row * kGrid + col;
    const double a = height[i];
    const double b = height[i + 1];
    const double c = height[i + kGrid];
    const double d = height[i + kGrid + 1];
    const double metre = terrain.metresPerCode();
    const bool lower = fx + fz <= 1.0;
    double habitat = 0.0;
    if (hasCliffPlanting) {
      const double pa = planting[i];
      const double pb = planting[i + 1];
      const double pc = planting[i + kGrid];
      const double pd = planting[i + kGrid + 1];
      habitat = lower ? pa + (pb - pa) * fx + (pc - pa) * fz
                      : pd + (pc - pd) * (1.0 - fx) + (pb - pd) * (1.0 - fz);
    }
    if (lower) {
      return {terrain.decode(a + (b - a) * fx + (c - a) * fz),
              (b - a) * metre / kStep, (c - a) * metre / kStep, habitat};
    }
    return {terrain.decode(d + (c - d) * (1.0 - fx) + (b - d) * (1.0 - fz)),
            (d - c) * metre / kStep, (d - b) * metre / kStep, habitat};
  }
};

enum class ShrubSite { ordinary, bank, shelf, rock };

struct Instance {
  float x;
  float y;
  float z;
  float yaw;
  float scale;
  std::uint32_t palette;
  int pitchUnits = 0;
  ShrubSite shrubSite = ShrubSite::ordinary;
  bool wallIvy = false;
};

struct RavineAnchor {
  double x, z, dist;
  Surface::Sample ground;
  Candidate candidate;
  double a, b, yaw, rockGroup, downhill;

  std::optional<Instance> rock(Coord cell) const {
    const double grade = ground.slope();
    const double openFace = std::max(0.0, -ground.planting);
    const double shingle = dist < 17.0 ? (1.0 - band(0.55, 1.6, std::abs(ground.y - kWaterM))) *
                                         (1.0 - band(0.35, 0.9, grade)) : 0.0;
    if (!((grade > 1.0 && a < (0.12 + 0.45 * rockGroup) * (1.0 - 0.70 * openFace)) ||
          (dist < 12.0 && a < 0.10) || a < 0.012 || a < 0.40 * shingle)) return {};
    const double scale = between(between(0.18, grade > 1.38 ? 2.15 : 1.02, b),
                                 between(0.065, 0.27, b), shingle);
    const double burial = 6.0 * scale * between(0.19, 0.40, band(0.6, 1.8, grade));
    const double heading = grade > 0.84 ? downhill + between(-0.42, 0.42, a) : yaw;
    return Instance{static_cast<float>(x - cell.x * kFineCellM), static_cast<float>(ground.y - burial),
                    static_cast<float>(z - cell.z * kFineCellM), static_cast<float>(heading),
                    static_cast<float>(scale), 4};
  }
};

RavineAnchor anchorOnSurface(const Ravine& profile, const HabitatField& habitat, Coord cell,
                             const Surface& surface, int ix, int iz) {
  const Coord key{cell.x * kSlotsPerCell + ix, cell.z * kSlotsPerCell + iz};
  const auto candidate = candidateAt(profile.seed, habitat, key);
  const double x = candidate.positionCm.x / 100.0, z = candidate.positionCm.z / 100.0;
  const double across = x - profile.channel(z);
  const double dist = std::abs(across) < 24.0 ? std::abs(across - profile.creekBend(z).offset) : std::abs(across);
  const auto ground = surface.at(x - cell.x * kFineCellM, z - cell.z * kFineCellM);
  return {x, z, dist, ground, candidate, unit(profile.seed, key, 45), unit(profile.seed, key, 46),
          unit(profile.seed, key, 61) * kTau, noise(profile.seed, x, z, 19.0, 63), std::atan2(-ground.dx, -ground.dz)};
}

struct LedgeColony {
  std::size_t rock, rimEnd;
  std::size_t growthBegin = 0, growthEnd = 0;
};

struct PackCell {
  std::vector<Instance> detail;
  std::vector<Instance> proxy;
  std::vector<LedgeColony> ledges;
  LayerCounts counts{};
};

bool trailBlocks(const Trails& trails, Coord cell, const Instance& p) {
  const double x = double(cell.x*kFineCellM)+p.x, z = double(cell.z*kFineCellM)+p.z;
  return trails.touches(x,z,kTrailRadius[p.palette]*p.scale);
}

void clearTrailBatch(const Trails* trails, Coord cell, std::vector<Instance>& batch, std::size_t first = 0) {
  if (!trails) return;
  batch.erase(std::remove_if(batch.begin()+first,batch.end(),[&](const Instance& p) {
    return trailBlocks(*trails,cell,p);
  }),batch.end());
}

void clearTrailDetail(const Trails& trails, Coord cell, PackCell& data) {
  std::vector<bool> keep(data.detail.size());
  for (std::size_t i=0; i<keep.size(); ++i) keep[i] = !trailBlocks(trails,cell,data.detail[i]);
  for (const auto& ledge : data.ledges) if (!keep[ledge.rock]) {
    std::fill(keep.begin()+ledge.rock,keep.begin()+ledge.rimEnd,false);
    std::fill(keep.begin()+ledge.growthBegin,keep.begin()+ledge.growthEnd,false);
  }
  std::vector<std::size_t> offsets(keep.size()+1);
  data.counts.fill(0);
  for (std::size_t i=0; i<keep.size(); ++i) {
    offsets[i+1] = offsets[i]+keep[i];
    if (!keep[i]) continue;
    ++data.counts[data.detail[i].palette];
    data.detail[offsets[i]] = data.detail[i];
  }
  data.detail.resize(offsets.back());
  data.ledges.erase(std::remove_if(data.ledges.begin(),data.ledges.end(),
      [&](const LedgeColony& ledge) { return !keep[ledge.rock]; }),data.ledges.end());
  for (auto& ledge : data.ledges)
    ledge = {offsets[ledge.rock],offsets[ledge.rimEnd],offsets[ledge.growthBegin],offsets[ledge.growthEnd]};
  clearTrailBatch(&trails,cell,data.proxy);
  data.counts[6] = data.proxy.size();
}

constexpr int kMediumGroupM = 16;
constexpr int kMediumGroupsPerSide = kFineCellM / kMediumGroupM;
constexpr float kMediumCrownScaleLimit = 2.6F;
constexpr double kEmergentScaleMin = 2.18, kEmergentScaleMax = 2.65;
using CanopyGroups = std::array<std::vector<Instance>, kMediumGroupsPerSide * kMediumGroupsPerSide>;

double canopyScale(std::uint32_t seed, Coord cell, int ix, int iz, const RavineAnchor& plant) {
  constexpr int standSlots = 8;  // Four-metre anchor lattice, 32 m per stand.
  constexpr int standsPerCell = kSlotsPerCell / standSlots;
  const Coord stand{cell.x * standsPerCell + ix / standSlots, cell.z * standsPerCell + iz / standSlots};
  const double age = band(.26, .76, .70 * noise(seed, plant.x, plant.z, 88.0, 215) +
                                         .30 * noise(seed, plant.x, plant.z, 216.0, 216));
  // Choose only an interior anchor in each stand. This leaves at least 24 m
  // between emergent candidates in adjacent stands, even near cell edges.
  const auto choice = hash(seed, stand, 217) & 3U;
  const int chosenX = 3 + (choice & 1U), chosenZ = 3 + (choice >> 1U);
  if (ix % standSlots == chosenX && iz % standSlots == chosenZ && plant.ground.slope() < .95 &&
      (age > .40 || plant.dist < 44.0)) {
    return between(kEmergentScaleMin, kEmergentScaleMax, plant.b);
  }
  return between(.70, 1.59, plant.b) * between(.83, 1.27, age);
}

double fineCanopyScale(const Ravine& profile, Coord cell, int ix, int iz, const RavineAnchor& plant, double cover) {
  const double forestBias = plant.candidate.habitat == Habitat::Forest ? 1.0 : .80;
  if (plant.dist <= 6.5 || plant.ground.y <= kWaterM + .45 || plant.ground.slope() >= 1.28 + .13 * cover ||
      plant.a >= (.06 + .64 * cover) * forestBias) return 0;
  // Meadows keep a few solitary trees; the same rule thins every tier that samples the fine canopy.
  if (const double open = profile.meadow(plant.x, plant.z);
      open > 0 && unit(profile.seed, {cell.x * kSlotsPerCell + ix, cell.z * kSlotsPerCell + iz}, 292) < .965 * open) return 0;
  const double scale = profile.canopyStrata ? canopyScale(profile.seed, cell, ix, iz, plant) : between(.63, 1.78, plant.b);
  if (profile.trails && profile.trails->touches(plant.x,plant.z,kTrailRadius[0]*scale)) return 0;
  return scale;
}

// A page and its one-cell halo contain every crown that can shade its undergrowth.
// Sample the same accepted canopy stems and radii as the fine tier, including
// the neighbors across page boundaries. Storage is independent of world size.
struct Woodland {
  static constexpr int step = 4;
  int x0, z0, cols;
  std::vector<float> shade;

  Woodland(const Ravine& profile, const HabitatField& habitat, int radius, int minX, int minZ, int maxX, int maxZ)
      : x0(minX * kFineCellM), z0(minZ * kFineCellM), cols((maxX-minX) * kFineCellM / step),
        shade(cols * (maxZ-minZ) * kFineCellM / step) {
    const int rows = (maxZ-minZ) * kFineCellM / step;
    for (int cz = std::max(-radius,minZ-1); cz < std::min(radius,maxZ+1); ++cz) {
      for (int cx = std::max(-radius,minX-1); cx < std::min(radius,maxX+1); ++cx) {
        const Coord cell{cx,cz};
        const Surface surface(profile,cell);
        // The largest stock crown reaches less than 20 m.
        const int beginX = cx < minX ? kSlotsPerCell-5 : 0, endX = cx >= maxX ? 5 : kSlotsPerCell;
        const int beginZ = cz < minZ ? kSlotsPerCell-5 : 0, endZ = cz >= maxZ ? 5 : kSlotsPerCell;
        for (int iz = beginZ; iz < endZ; ++iz) for (int ix = beginX; ix < endX; ++ix) {
          const auto p = anchorOnSurface(profile,habitat,cell,surface,ix,iz);
          const double cover = std::clamp(profile.cover(p.x,p.z) + .26 * p.ground.planting,0.0,1.0);
          const double r = 7.3 * fineCanopyScale(profile,cell,ix,iz,p,cover);
          if (r <= 0) continue;
          const double x = p.x - x0, z = p.z - z0;
          const int left = std::max(0,static_cast<int>(std::ceil((x-r)/step-.5)));
          const int top = std::max(0,static_cast<int>(std::ceil((z-r)/step-.5)));
          const int right = std::min(cols-1,static_cast<int>(std::floor((x+r)/step-.5)));
          const int bottom = std::min(rows-1,static_cast<int>(std::floor((z+r)/step-.5)));
          for (int row = top; row <= bottom; ++row) for (int col = left; col <= right; ++col) {
            const double dx = (col+.5)*step-x, dz = (row+.5)*step-z;
            shade[row*cols+col] += static_cast<float>(std::max(0.0,1.0-(dx*dx+dz*dz)/(r*r)));
          }
        }
      }
    }
  }

  struct Site { double influence, openness, moisture, regrowth; };
  Site at(const Ravine& profile, double x, double z, const Surface::Sample& ground, double distance) const {
    const double grade = ground.slope();
    const double influence = band(128,170,std::abs(x)) * band(65,112,distance) * band(8,16,ground.y-kWaterM) *
                             (1-band(.8,1.6,grade)) * (1-band(.04,.30,std::abs(ground.planting)));
    const int index = static_cast<int>((z-z0)/step)*cols + static_cast<int>((x-x0)/step);
    const double openness = 1-band(.45,3.8,shade[index]);
    // A sheltered, gently draining site holds more water than a steep sunward face.
    const double moisture = band(.28,.79,.53*noise(profile.seed,x,z,73.0,278) +
      .30*(1-band(.12,1.25,grade)) + .17*(.5+.5*std::clamp(ground.dz,-1.0,1.0)));
    // Openings at different stages of regrowth leave both clearings and dense thickets.
    const double regrowth = band(.34,.67,noise(profile.seed,x,z,47.0,279));
    return {influence,openness,moisture,regrowth};
  }
};

struct CanopyBin {
  bool fineInner = false, fineOuter = false;
  int mediumInner = 0, mediumOuter = 0;
};

// Visit the 2 m sample centres inside this crown and classify its compact (60% radius) interior.
template<class Visitor>
void visitCanopyDisk(float x, float z, float radius, Visitor visit) {
  constexpr int bins = kFineCellM / 2;
  const int firstX = std::max(0, static_cast<int>(std::ceil((x - radius - 1) / 2)));
  const int lastX = std::min(bins - 1, static_cast<int>(std::floor((x + radius - 1) / 2)));
  const int firstZ = std::max(0, static_cast<int>(std::ceil((z - radius - 1) / 2)));
  const int lastZ = std::min(bins - 1, static_cast<int>(std::floor((z + radius - 1) / 2)));
  const float outer2 = radius * radius, inner2 = 0.36F * outer2;
  for (int row = firstZ; row <= lastZ; ++row) {
    const float dz = row * 2 + 1 - z;
    for (int col = firstX; col <= lastX; ++col) {
      const float dx = col * 2 + 1 - x;
      const float d2 = dx * dx + dz * dz;
      if (d2 <= outer2) visit(row * bins + col, d2 <= inner2);
    }
  }
}

struct CrownContact { double fine, far; };

template<class FarHeight>
std::optional<CrownContact> crownFootContact(const Surface& surface, const FarHeight& farHeight,
                                            const Instance& crown, double x, double z);

float cappedMediumCrownScale(const Instance& crown, float highestBranch) {
  return std::clamp((highestBranch - crown.y) * 0.10F, 0.45F, crown.scale);
}

void fitMediumCrowns(const Surface& surface, const CanopyGroups& fine, std::vector<Instance>& medium) {
  constexpr int bins = kFineCellM / 2;
  std::array<CanopyBin, bins * bins> occupancy{};
  for (const auto& group : fine) {
    for (const Instance& tree : group) {
      visitCanopyDisk(tree.x, tree.z, 7.3F * tree.scale, [&](int i, bool inner) {
        occupancy[i].fineOuter = true;
        occupancy[i].fineInner |= inner;
      });
    }
  }
  const auto stamp = [&](const Instance& crown, int amount) {
    visitCanopyDisk(crown.x, crown.z, 6.1F * crown.scale, [&](int i, bool inner) {
      occupancy[i].mediumOuter += amount;
      if (inner) occupancy[i].mediumInner += amount;
    });
  };
  for (const Instance& crown : medium) stamp(crown, 1);

  constexpr std::array<Coord, 9> offsets{{{0,0}, {-2,0}, {2,0}, {0,-2}, {0,2},
                                           {-2,-2}, {2,-2}, {-2,2}, {2,2}}};
  constexpr double stockRootGap = 0.015;
  // Allow the extra half-step of rounding in ground contact on a wider R16 grid.
  const double addedStep = surface.terrain.metresPerCode() - TerrainEncoding{}.metresPerCode();
  const double maxRootGap = stockRootGap + 0.5 * std::max(0.0, addedStep);
  const auto lowestMediumGround = [&](double x, double z) {
    constexpr int patchesPerSide = 16;
    constexpr int cellsPerPatch = (kGrid - 1) / patchesPerSide;
    const int col = std::min(int(x / kStep) / cellsPerPatch, patchesPerSide - 1) * cellsPerPatch;
    const int row = std::min(int(z / kStep) / cellsPerPatch, patchesPerSide - 1) * cellsPerPatch;
    // Every possible triangle in this adaptive patch lies at or above its lowest source vertex.
    auto lowest = surface.height[row * kGrid + col];
    for (int iz = row; iz <= row + cellsPerPatch; iz++) {
      for (int ix = col; ix <= col + cellsPerPatch; ix++) {
        lowest = std::min(lowest, surface.height[iz * kGrid + ix]);
      }
    }
    return surface.terrain.decode(lowest);
  };
  const auto supported = [&](const Instance& crown, float x, float z) {
    const auto contact = crownFootContact(surface, lowestMediumGround, crown, x, z);
    return contact && contact->far <= 2.0;
  };
  struct Shift {
    float x, z;
    int score = std::numeric_limits<int>::max();
  };
  // Only stock choices affect the row-major coverage state. Extra moves must
  // earn their own improvement and cannot change the placement of later crowns.
  for (Instance& crown : medium) {
    const int gx = static_cast<int>(crown.x) / kMediumGroupM, gz = static_cast<int>(crown.z) / kMediumGroupM;
    const auto& group = fine[gz * kMediumGroupsPerSide + gx];
    if (crown.scale > kMediumCrownScaleLimit || group.size() < 2) continue;
    stamp(crown, -1);
    Shift stock{crown.x, crown.z}, extra{crown.x, crown.z};
    for (const Coord offset : offsets) {
      const float x = std::clamp(crown.x + offset.x, gx * kMediumGroupM + 0.01F, (gx + 1) * kMediumGroupM - 0.01F);
      const float z = std::clamp(crown.z + offset.z, gz * kMediumGroupM + 0.01F, (gz + 1) * kMediumGroupM - 0.01F);
      const double burial = surface.at(x, z).y - crown.y;
      if (burial < -maxRootGap || burial > 2.0) continue;
      const bool needsExtra = burial < -stockRootGap;
      int score = 0;
      visitCanopyDisk(x, z, 6.1F * crown.scale, [&](int i, bool inner) {
        const auto& bin = occupancy[i];
        // Only this crown's marginal coverage counts. Reward filling fine canopy and charge spill.
        if (!bin.mediumOuter) score += bin.fineOuter ? -3 : 4;
        if (inner && !bin.mediumInner) score += bin.fineInner ? -8 : 5;
      });
      auto& choice = needsExtra ? extra : stock;
      if (score >= choice.score) continue;
      if (needsExtra) {
        float top = -std::numeric_limits<float>::infinity();
        for (const Instance& tree : group) top = std::max(top, tree.y + 12.0F * tree.scale);
        auto capped = crown;
        capped.scale = cappedMediumCrownScale(crown, top);
        if (!supported(crown, x, z) || !supported(capped, x, z)) continue;
      }
      choice = {x, z, score};
    }
    crown.x = stock.x;
    crown.z = stock.z;
    stamp(crown, 1);
    if (extra.score < stock.score) {
      crown.x = extra.x;
      crown.z = extra.z;
    }
  }
}

struct LedgeFit {
  Instance rock{};
  // A badly buried heel can outweigh the open air beneath the tip.
  double score = -1.0;

  void consider(const Surface& surface, double x, double z, double scale) {
    const auto lip = surface.at(x, z);
    const double grade = lip.slope();
    if (std::abs(lip.planting) < 0.10 || grade < 1.7) return;
    const double nx = -lip.dx / grade, nz = -lip.dz / grade;
    const auto probe = [&](double lateral, double forward) -> std::optional<Surface::Sample> {
      const double sx = x + scale * (forward * nx + lateral * nz);
      const double sz = z + scale * (forward * nz - lateral * nx);
      if (sx < 0 || sx > kFineCellM || sz < 0 || sz > kFineCellM) return {};
      return surface.at(sx, sz);
    };

    // The prepared six-metre rock has a tall -Z heel and a low +Z tip.
    const auto heel = probe(0, -2.6), tip = probe(0, 2.3);
    const auto left = probe(-1.6, -1.5), right = probe(1.6, -1.5);
    if (!heel || !tip || !left || !right) return;
    const double pivot = lip.y - 6.0 * scale * 0.32;
    const double clearance = (pivot - tip->y) / scale;
    const double heelDepth = (heel->y - pivot) / scale;
    // Seat the heel across its width on a shelf and leave open air under the projecting tip.
    if (heel->slope() > 1.5 || heelDepth < 4.5 || clearance < 1.0 ||
        std::min(left->y, right->y) < pivot + 3.6 * scale) return;
    const double fit = std::min(clearance, 5.0) - std::abs(heelDepth - 6.0);
    if (fit <= score) return;
    score = fit;
    rock = {static_cast<float>(x), static_cast<float>(pivot), static_cast<float>(z),
            static_cast<float>(std::atan2(nx, nz)), static_cast<float>(scale), 4};
  }
};

// Slot 5 is two metres high. Its free runner ends at the pivot, while the root
// lies 0.74 m uphill and 1.78 m above it in the prepared mesh.
constexpr double kVineRootAcross = 0.015, kVineRootBack = 0.744;

std::optional<Instance> fitVine(const Surface& surface, double rootX, double rootY, double rootZ,
                                double heading, double scale, bool cascade) {
  const double fx = std::sin(heading), fz = std::cos(heading);
  const double x = rootX + scale * (kVineRootBack * fx - kVineRootAcross * fz);
  const double z = rootZ + scale * (kVineRootBack * fz + kVineRootAcross * fx);
  const double y = rootY - 1.81 * scale;
  if (x < 0 || x >= kFineCellM || z < 0 || z >= kFineCellM) return {};
  // The same exported terrain triangles must clear the tip and the lower foliage.
  // A short hillside plant may trail into the soil below its visible upper leaves.
  const double toeClearance = (y - surface.at(x, z).y) / scale;
  if (y < kWaterM || toeClearance < (cascade ? 0.20 : -1.0)) return {};
  if (cascade && y + 0.8 * scale < surface.at(x - 0.06 * scale * fx, z - 0.06 * scale * fz).y + 0.25 * scale) return {};
  return Instance{static_cast<float>(x), static_cast<float>(y), static_cast<float>(z),
                  static_cast<float>(heading), static_cast<float>(scale), 5};
}

bool addVine(PackCell& data, const std::optional<Instance>& vine) {
  if (!vine) return false;
  data.detail.push_back(*vine);
  ++data.counts[5];
  return true;
}

struct PlantRoot { double x, y, z; };

PlantRoot plantedRoot(const Instance& vine) {
  const double fx = std::sin(vine.yaw), fz = std::cos(vine.yaw);
  return {vine.x + vine.scale * (kVineRootAcross * fz - kVineRootBack * fx),
          vine.y + 1.782 * vine.scale,
          vine.z - vine.scale * (kVineRootAcross * fx + kVineRootBack * fz)};
}

// Standard Rock Face 01 rim landmarks, in metres from its planted pivot.
constexpr std::array<PlantRoot, 7> kRockRim{{
  {-2.45, 1.40, 2.83}, {-1.75, 1.22, 2.65}, {-1.11, 1.07, 2.76}, {-0.52, 0.99, 2.67},
  {0.12, 0.76, 2.77}, {0.78, 0.95, 2.73}, {1.42, 0.99, 2.82}
}};

// Raycast contacts on the upper surface of the same asset. Offset rows put
// taller ferns at the lip and smaller plants behind them.
constexpr std::array<PlantRoot, 8> kRockTop{{
  {-2.25, 1.984, 1.25}, {-1.25, 1.901, 1.50}, {-.25, 1.464, 1.75}, {.75, 2.221, 1.25},
  {-1.75, 1.209, 2.70}, {-.75, .970, 2.80}, {.25, .793, 2.70}, {1.25, 1.019, 2.70}
}};

// Exposed landings between the stock ledge's fern sockets and its rear wall.
constexpr std::array<PlantRoot, 6> kRockShrubRoot{{
  {-2.50, 1.659, 2.00}, {-1.00, 1.444, 2.00}, {.25, 1.349, 2.00}, {1.75, 1.721, 2.00},
  {-1.25, 3.446, .25}, {1.25, 2.687, .50}
}};

PlantRoot onRock(const Instance& rock, PlantRoot root) {
  const double fx = std::sin(rock.yaw), fz = std::cos(rock.yaw);
  return {rock.x + rock.scale * (root.x * fz + root.z * fx),
          rock.y + root.y * rock.scale,
          rock.z + rock.scale * (root.z * fz - root.x * fx)};
}

std::optional<Instance> fitRockVine(const Surface& surface, const Instance& rock, int socket,
                                    double heading, double scale) {
  const auto [x, y, z] = onRock(rock, kRockRim[socket]);
  if (x < 0 || x >= kFineCellM || z < 0 || z >= kFineCellM || surface.at(x, z).y > y) return {};
  return fitVine(surface, x, y, z, heading, scale, true);
}

// A convex interior of the closed, six-metre Rock Face. The sloping roof and
// floor avoid its thin nose and open space beneath an overhanging heel.
struct Boulder {
  Instance rock;
  double fx, fz;
  unsigned occupied = 0;

  bool contains(double x, double y, double z) const {
    const double dx = x - rock.x, dz = z - rock.z;
    const double scale = rock.scale;
    if (dx * dx + dz * dz > 13.0 * scale * scale) return false;
    const double across = dx * fz - dz * fx, along = dx * fx + dz * fz, up = y - rock.y;
    return std::abs(across) < 2.6 * scale && along > -1.1 * scale && along < 2.45 * scale &&
           up > 0.50 * scale && up + 1.8 * along > 0.50 * scale && up + 1.12 * along < 3.0 * scale;
  }

  bool moveToRim(const Surface& surface, Coord key, std::uint32_t seed, Instance& vine) {
    const int first = static_cast<int>(unit(seed, key, 123) * kRockRim.size());
    const double heading = rock.yaw + between(-0.15, 0.15, unit(seed, key, 45));
    for (int offset : {0, 3, 5}) {
      const int socket = (first + offset) % kRockRim.size();
      const unsigned bit = 1U << socket;
      if (occupied & bit) continue;
      if (const auto fit = fitRockVine(surface, rock, socket, heading, vine.scale)) {
        vine = *fit;
        occupied |= bit;
        return true;
      }
    }
    return false;
  }
};

struct BoulderField {
  std::vector<Boulder> rocks;
  std::array<std::vector<std::size_t>, kMediumGroupsPerSide * kMediumGroupsPerSide> nearby;

  static int bin(double p) {
    return std::clamp(static_cast<int>(p / kMediumGroupM), 0, kMediumGroupsPerSide - 1);
  }

  explicit BoulderField(const PackCell& data) {
    rocks.reserve(data.counts[4]);
    for (const Instance& rock : data.detail) {
      if (rock.palette != 4) continue;
      const auto index = rocks.size();
      rocks.push_back({rock, std::sin(rock.yaw), std::cos(rock.yaw)});
      // The containing prism reaches at most hypot(2.6, 2.45) metres from the pivot.
      const double reach = 3.6 * rock.scale;
      for (int z = bin(rock.z - reach); z <= bin(rock.z + reach); ++z) {
        for (int x = bin(rock.x - reach); x <= bin(rock.x + reach); ++x) {
          nearby[z * kMediumGroupsPerSide + x].push_back(index);
        }
      }
    }
  }

  const std::vector<std::size_t>& at(double x, double z) const {
    return nearby[bin(z) * kMediumGroupsPerSide + bin(x)];
  }

  bool contains(double x, double y, double z) const {
    for (const auto index : at(x, z)) {
      if (rocks[index].contains(x, y, z)) return true;
    }
    return false;
  }
};

void growLedgeFerns(const Surface& surface, const BoulderField& rocks, const Instance& rock,
                    PackCell& data, std::uint32_t seed, Coord key) {
  for (std::size_t i = 0; i < kRockTop.size(); ++i) {
    if (unit(seed, key, 193 + i) < .16) continue;
    const auto socket = kRockTop[i];
    const auto [x, y, z] = onRock(rock, socket);
    if (std::min(x, z) < 0 || std::max(x, z) >= kFineCellM ||
        y < surface.at(x, z).y + .24 * rock.scale || rocks.contains(x, y + .18 * rock.scale, z)) continue;
    const double variety = unit(seed, key, 201 + i);
    const double scale = rock.scale * (socket.z >= 2.5 ? between(.77, 1.12, variety) : between(.39, .82, variety));
    const double yaw = kTau * unit(seed, key, 209 + i);
    data.detail.push_back({static_cast<float>(x), static_cast<float>(y - .04 * scale), static_cast<float>(z),
                           static_cast<float>(yaw), static_cast<float>(scale), 2});
    ++data.counts[2];
  }
}

void uncoverBoulderVines(PackCell& data, const Surface& surface, std::uint32_t seed, Coord cell) {
  BoulderField field(data);
  for (Instance& vine : data.detail) {
    if (vine.palette != 5 || vine.scale > 2.0F) continue;
    const auto [x, y, z] = plantedRoot(vine);
    const Coord key{cell.x * kSlotsPerCell + static_cast<int>(x / 4), cell.z * kSlotsPerCell + static_cast<int>(z / 4)};
    for (const auto index : field.at(x, z)) {
      auto& boulder = field.rocks[index];
      if (boulder.contains(x, y, z) && boulder.moveToRim(surface, key, seed, vine)) break;
    }
  }
}

void growLedgeVines(const Surface& surface, const Instance& ledge, PackCell& data,
                    std::uint32_t seed, Coord key) {
  // Root a broken colony on the shallow rim and leave most of each projecting nose exposed.
  if (unit(seed, key, 107) > 0.90) return;
  const int first = static_cast<int>(unit(seed, key, 108) * (kRockRim.size() - 2));
  for (int i = first; i < first + 3; ++i) {
    const double scale = ledge.scale * between(1.15, 1.95, unit(seed, key, 109 + i));
    const double heading = ledge.yaw + between(-0.18, 0.18, unit(seed, key, 116 + i));
    addVine(data, fitRockVine(surface, ledge, i, heading, scale));
  }
}

template <class Visitor>
void visitRockLedges(std::uint32_t seed, Coord cell, const Surface& surface, Visitor visit) {
  if (!surface.hasCliffPlanting) return;
  constexpr int spacing = 24;
  const int originZ = cell.z * kFineCellM;
  const int first = floorDivide(originZ, spacing);
  const int last = floorDivide(originZ + kFineCellM - 1, spacing);
  for (int row = first; row <= last; ++row) {
    const Coord key{cell.x, row};
    const double centreZ = row * spacing + between(10.5, 13.5, unit(seed, key, 105)) - originZ;
    if (centreZ < 0 || centreZ >= kFineCellM) continue;
    const double scale = between(1.65, 2.55, unit(seed, key, 106));
    LedgeFit best;
    for (double dz : {0.0, -3.0, 3.0}) {
      const double z = centreZ + dz;
      if (z < 0 || z >= kFineCellM) continue;
      for (double x = kStep; x < kFineCellM; x += kStep) best.consider(surface, x, z, scale);
    }
    if (best.rock.scale > 0) visit(best.rock, key);
  }
}

void placeRockLedges(std::uint32_t seed, Coord cell, const Surface& surface, PackCell& data) {
  visitRockLedges(seed, cell, surface, [&](const Instance& rock, Coord key) {
    const auto index = data.detail.size();
    data.detail.push_back(rock);
    ++data.counts[4];
    growLedgeVines(surface, rock, data, seed, key);
    data.ledges.push_back({index, data.detail.size()});
  });
}

// Cache only rocks queried by shelf candidates. A large rock close to a tile
// edge may cover roots in the next tile even though its pivot is outside it.
class CliffRockLookup {
 public:
  CliffRockLookup(const Ravine& profile, const HabitatField& habitat, int radius)
      : profile(profile), habitat(habitat), radius(radius) {}

  bool blocks(Coord cell, double x, double z, double ground, double scale, const Instance* support = nullptr) {
    constexpr double reach = 15.0;
    const int minX = std::max(-radius, cell.x - (x < reach));
    const int maxX = std::min(radius - 1, cell.x + (x > kFineCellM - reach));
    const int minZ = std::max(-radius, cell.z - (z < reach));
    const int maxZ = std::min(radius - 1, cell.z + (z > kFineCellM - reach));
    for (int cz = minZ; cz <= maxZ; ++cz) {
      for (int cx = minX; cx <= maxX; ++cx) {
        const double px = x + (cell.x - cx) * kFineCellM, pz = z + (cell.z - cz) * kFineCellM;
        for (const auto& boulder : rocks({cx, cz})) {
          if (support && cx == cell.x && cz == cell.z && boulder.rock.x == support->x &&
              boulder.rock.z == support->z && boulder.rock.y == support->y &&
              boulder.rock.yaw == support->yaw && boulder.rock.scale == support->scale) continue;
          if (blocksStem(boulder, px, pz, ground, scale)) return true;
        }
      }
    }
    return false;
  }

 private:
  const Ravine& profile;
  const HabitatField& habitat;
  int radius;
  std::map<std::pair<int, int>, std::vector<Boulder>> cached;

  const std::vector<Boulder>& rocks(Coord cell) {
    auto [at, fresh] = cached.try_emplace({cell.x, cell.z});
    auto& result = at->second;
    if (!fresh) return result;
    const Surface surface(profile, cell);
    const auto retain = [&](const Instance& rock) {
      result.push_back({rock, std::sin(rock.yaw), std::cos(rock.yaw)});
    };
    for (int iz = 0; iz < kSlotsPerCell; ++iz) {
      for (int ix = 0; ix < kSlotsPerCell; ++ix) {
        if (const auto rock = anchorOnSurface(profile, habitat, cell, surface, ix, iz).rock(cell)) retain(*rock);
      }
    }
    visitRockLedges(profile.seed, cell, surface, [&](const Instance& rock, Coord) { retain(rock); });
    return result;
  }

  static bool blocksStem(const Boulder& boulder, double x, double z, double ground, double scale) {
    using namespace gam3::ravine;
    const auto& rock = boulder.rock;
    const double dx = (x - rock.x) / rock.scale, dz = (z - rock.z) / rock.scale;
    const double col = (dx*boulder.fz - dz*boulder.fx - kRockColumnMinX) / kRockColumnStep;
    const double row = (dx*boulder.fx + dz*boulder.fz - kRockColumnMinZ) / kRockColumnStep;
    if (col < 0 || col >= kRockColumns || row < 0 || row >= kRockRows) return false;
    const auto column = kRockColumnsByRow[static_cast<int>(row)*kRockColumns + static_cast<int>(col)];
    const double foot = (ground + .025 - rock.y) * 100 / rock.scale;
    const double stemTop = (ground + .55 * scale - rock.y) * 100 / rock.scale;
    return column.floorCm <= column.roofCm && foot <= column.roofCm && stemTop >= column.floorCm;
  }
};

void growLedgeShrubs(const Surface& surface, CliffRockLookup& rocks, const Instance& rock,
                    PackCell& data, std::uint32_t seed, Coord cell, Coord key) {
  const auto first = static_cast<std::size_t>(unit(seed, key, 231) * kRockShrubRoot.size());
  const int limit = unit(seed, key, 232) < .54 ? 2 : 3;
  int planted = 0;
  for (std::size_t step = 0; step < kRockShrubRoot.size() && planted < limit; ++step) {
    const auto i = (first + step) % kRockShrubRoot.size();
    const auto [x, y, z] = onRock(rock, kRockShrubRoot[i]);
    const double scale = rock.scale * between(.63, 1.02, unit(seed, key, 233 + i));
    if (std::min(x, z) < 0 || std::max(x, z) >= kFineCellM || y < kWaterM + 14.0 ||
        y < surface.at(x, z).y + .30 * rock.scale || rocks.blocks(cell, x, z, y, scale, &rock)) continue;
    const double yaw = kTau * unit(seed, key, 239 + i);
    data.detail.push_back({static_cast<float>(x), static_cast<float>(y - .025 * scale), static_cast<float>(z),
                           static_cast<float>(yaw), static_cast<float>(scale), 2, 0, ShrubSite::rock});
    ++data.counts[2];
    ++planted;
  }
}

template <class Visitor>
void visitTerrainEdges(Visitor edge) {
  const double diagonal = std::sqrt(.5);
  for (int row = 0; row < kGrid - 1; ++row) {
    for (int col = 0; col < kGrid - 1; ++col) {
      const double x = col * kStep, z = row * kStep;
      if (row > 0) edge(x + kStep * .5, z, 0, 1);
      if (col > 0) edge(x, z + kStep * .5, 1, 0);
      edge(x + kStep * .5, z + kStep * .5, diagonal, diagonal);
    }
  }
}

void placeCliffVines(const Surface& surface, PackCell& data, std::uint32_t seed, Coord cell, CliffRockLookup* cliffRocks) {
  if (!surface.hasCliffPlanting) return;

  // Reserve the pockets that already have a runner growing from them.
  constexpr int pocketM = 2;
  constexpr int pockets = kFineCellM / pocketM;
  std::array<bool, pockets * pockets> rooted{};
  const BoulderField rocks(data);
  const auto pocket = [](double x, double z) {
    return std::clamp(static_cast<int>(x / pocketM), 0, pockets - 1) +
      pockets * std::clamp(static_cast<int>(z / pocketM), 0, pockets - 1);
  };
  for (const Instance& vine : data.detail) {
    if (vine.palette != 5 || vine.scale < 1.6F) continue;
    const auto root = plantedRoot(vine);
    rooted[pocket(root.x, root.z)] = true;
  }

  const auto place = [&](PlantRoot root, double heading, double preferredScale, bool rockRim) {
    const int bin = pocket(root.x, root.z);
    if (rooted[bin] || root.y <= kWaterM + 4.5 || std::min(root.x, root.z) <= 0 ||
        std::max(root.x, root.z) >= kFineCellM || rocks.contains(root.x, root.y, root.z)) return false;
    for (double turn : {0.0, .38, -.38}) {
      const double axis = heading + turn;
      for (double scale : {preferredScale, preferredScale * .81, preferredScale * .65}) {
        const auto vine = fitVine(surface, root.x, root.y, root.z, axis, scale, true);
        if (!vine) continue;
        const auto contact = plantedRoot(*vine);
        const double clearance = (vine->y - surface.at(vine->x, vine->z).y) / scale;
        // The prepared main runner passes just to the side of its lowest tip at mid-height.
        const double middleX = vine->x - .05 * scale * std::cos(axis);
        const double middleZ = vine->z + .05 * scale * std::sin(axis);
        const double middleY = vine->y + .89 * scale;
        if ((!rockRim && clearance > 2.2) || middleY < surface.at(middleX, middleZ).y ||
            rocks.contains(contact.x, contact.y, contact.z) ||
            rocks.contains(vine->x, vine->y, vine->z) || rocks.contains(middleX, middleY, middleZ)) continue;
        addVine(data, vine);
        rooted[bin] = true;
        return true;
      }
    }
    return false;
  };

  // Extend the hanging growth where the stock colonies left room on the rim.
  for (auto& colony : data.ledges) {
    const Instance rock = data.detail[colony.rock];
    colony.growthBegin = data.detail.size();
    const Coord key{cell.x * kFineCellM + static_cast<int>(rock.x),
                    cell.z * kFineCellM + static_cast<int>(rock.z)};
    int growth = 0;
    // A runner can hang high above the ground when a rock lip supports it.
    for (int socket : {3, 4, 2, 5, 1, 6, 0}) {
      const auto root = onRock(rock, kRockRim[socket]);
      const double heading = rock.yaw + between(-.16, .16, unit(seed, key, 157 + socket));
      const double preferredScale = std::min(5.35, rock.scale * between(1.7, 2.4, unit(seed, key, 164 + socket)));
      if (surface.at(root.x, root.z).y <= root.y && place(root, heading, preferredScale, true) && ++growth == 2) break;
    }
    growLedgeFerns(surface, rocks, rock, data, seed, key);
    if (cliffRocks) growLedgeShrubs(surface, *cliffRocks, rock, data, seed, cell, key);
    colony.growthEnd = data.detail.size();
  }

  const auto edge = [&](double x, double z, double nx, double nz) {
    // The two samples lie on opposite sides of an edge in the exported triangulation.
    constexpr double probe = 0.28;
    const auto a = surface.at(x - probe * nx, z - probe * nz);
    const auto b = surface.at(x + probe * nx, z + probe * nz);
    const bool positive = a.slope() < b.slope();
    const auto& shelf = positive ? a : b;
    const auto& face = positive ? b : a;
    if (shelf.slope() > 1.6 || face.slope() < 2.8 ||
        (face.planting > -.10 && shelf.planting < .10)) return;
    const double side = positive ? 1 : -1;
    const double dx = -face.dx / face.slope(), dz = -face.dz / face.slope();
    if (side * (dx * nx + dz * nz) < .4) return;

    const Coord key{cell.x * kFineCellM + static_cast<int>(x),
                    cell.z * kFineCellM + static_cast<int>(z)};
    if (noise(seed, key.x, key.z, 8.0, 150) < .44 || unit(seed, key, 151) < .25) return;
    const double colony = std::atan2(dx, dz);
    for (int i = 0; i < 2; ++i) {
      // Keep each soil contact just behind the break in slope. Root the long and
      // shorter shoots at separate points while keeping their crowns together.
      const double along = between(.22, .63, unit(seed, key, 152 + i)) * (i ? -1 : 1);
      const double rootX = x - side * (probe * nx - along * nz);
      const double rootZ = z - side * (probe * nz + along * nx);
      const auto root = surface.at(rootX, rootZ);
      if (root.slope() > 1.65) continue;
      const double heading = colony + between(-.22, .22, unit(seed, key, 154 + i));
      const double preferredScale = between(2.90, 4.65, unit(seed, key, 156)) * (i ? .68 : 1.0);
      place({rootX, root.y, rootZ}, heading, preferredScale, false);
    }
  };

  visitTerrainEdges(edge);
}

void placeShelfShrubs(const Surface& surface, PackCell& data, std::uint32_t seed, Coord cell, CliffRockLookup& rocks) {
  if (!surface.hasCliffPlanting) return;
  constexpr int pocketM = 2, side = kFineCellM / pocketM;
  std::array<bool, side * side> planted{};
  const auto edge = [&](double x, double z, double nx, double nz) {
    constexpr double probe = .29;
    const auto a = surface.at(x - probe * nx, z - probe * nz);
    const auto b = surface.at(x + probe * nx, z + probe * nz);
    const bool positive = a.slope() < b.slope();
    const auto& shelf = positive ? a : b;
    const auto& face = positive ? b : a;
    const double direction = positive ? 1.0 : -1.0;
    if (shelf.y < kWaterM + 14.6 || shelf.slope() > 1.12 || face.slope() < 1.62 ||
        std::max(std::abs(shelf.planting), std::abs(face.planting)) < .095 ||
        -direction * (face.dx * nx + face.dz * nz) < 1.05) return;
    const Coord key{cell.x * kFineCellM + static_cast<int>(x), cell.z * kFineCellM + static_cast<int>(z)};
    const double patch = band(.26, .66, noise(seed, key.x, key.z, 10.0, 246));
    if (unit(seed, key, 247) >= patch) return;
    const double tangent = between(-.60, .60, unit(seed, key, 248));
    const double scale = between(1.10, 2.4, .65 * unit(seed, key, 249) + .35 * patch);
    for (double shift : {0.0, .55, -.55, 1.05, -1.05, 1.48, -1.48}) {
      for (double back : {.48, .88, 1.26, 1.62}) {
        const double px = x - direction * nx * back - nz * (tangent + shift);
        const double pz = z - direction * nz * back + nx * (tangent + shift);
        if (std::min(px, pz) < 0 || std::max(px, pz) >= kFineCellM) continue;
        const auto bin = (static_cast<int>(pz) / pocketM) * side + static_cast<int>(px) / pocketM;
        if (planted[bin]) continue;
        const auto root = surface.at(px, pz);
        if (root.slope() > 1.18 || std::abs(root.y - shelf.y) > .75 || rocks.blocks(cell, px, pz, root.y, scale)) continue;
        const double yaw = kTau * unit(seed, key, 250);
        data.detail.push_back({static_cast<float>(px), static_cast<float>(root.y - .025), static_cast<float>(pz),
                               static_cast<float>(yaw), static_cast<float>(scale), 2, 0, ShrubSite::shelf});
        ++data.counts[2];
        planted[bin] = true;
        return;
      }
    }
  };
  visitTerrainEdges(edge);
}

template <class HeightAt>
bool ivyClearsFace(const Instance& vine, HeightAt heightAt, bool ledge) {
  // Sample the core of each tier and the shoulders of the widening runners.
  constexpr std::array<PlantRoot, 4> rows{{
    {.31, 1.57, -.25}, {.47, 1.20, -.14}, {.47, .78, -.06}, {.27, .36, .04}
  }};
  int visible = 0;
  for (const auto& row : rows) {
    for (int side : {-1, 0, 1}) {
      const auto [x, y, z] = onRock(vine, {side * row.x, row.y, row.z});
      if (std::min(x, z) < 0 || std::max(x, z) >= kFineCellM) return false;
      const double gap = (y - heightAt(x, z)) / vine.scale;
      if (gap >= -.055) ++visible;
      if (!side && (gap < -.08 || (!ledge && gap > 2.0))) return false;
    }
  }
  return visible >= 9;
}

void placeWallIvy(const Surface& surface, PackCell& data, std::uint32_t seed, Coord cell, CliffRockLookup& rocks) {
  if (!surface.hasCliffPlanting) return;
  constexpr int pocketM = 4, side = kFineCellM / pocketM;
  std::array<bool, side * side> occupied{};
  const auto fine = [&](double x, double z) { return surface.at(x, z).y; };
  const auto place = [&](PlantRoot root, double yaw, double scale, const Instance* rock) {
    if (root.y < kWaterM + 10 || std::min(root.x, root.z) < 0 || std::max(root.x, root.z) >= kFineCellM) return false;
    const auto bin = (static_cast<int>(root.z) / pocketM) * side + static_cast<int>(root.x) / pocketM;
    if (occupied[bin] || rocks.blocks(cell, root.x, root.z, root.y, .25, rock)) return false;
    for (double size : {scale, .78 * scale}) {
      auto vine = fitVine(surface, root.x, root.y, root.z, yaw, size, true);
      if (!vine || !ivyClearsFace(*vine, fine, rock != nullptr)) continue;
      vine->wallIvy = true;
      addVine(data, vine);
      occupied[bin] = true;
      return true;
    }
    return false;
  };

  for (const auto& ledge : data.ledges) {
    const Instance rock = data.detail[ledge.rock];
    const Coord key{cell.x * kFineCellM + static_cast<int>(rock.x), cell.z * kFineCellM + static_cast<int>(rock.z)};
    int placed = 0;
    for (int socket : {2, 5, 4, 0, 6}) {
      const auto root = onRock(rock, kRockRim[socket]);
      if (surface.at(root.x, root.z).y > root.y) continue;
      const double span = std::min(4.2, rock.scale * between(1.55, 2.0, unit(seed, key, 252 + socket)));
      if (place(root, rock.yaw, span, &rock) && ++placed == 2) break;
    }
  }

  visitTerrainEdges([&](double x, double z, double nx, double nz) {
    constexpr double probe = .29;
    const auto a = surface.at(x - probe * nx, z - probe * nz);
    const auto b = surface.at(x + probe * nx, z + probe * nz);
    const bool positive = a.slope() < b.slope();
    const auto& shelf = positive ? a : b;
    const auto& face = positive ? b : a;
    const double direction = positive ? 1.0 : -1.0;
    if (shelf.y < kWaterM + 10 || shelf.slope() > 1.38 || face.slope() < 2.35 ||
        std::max(std::abs(shelf.planting), std::abs(face.planting)) < .115 ||
        -direction * (face.dx*nx + face.dz*nz) < 1.12) return;
    const Coord key{cell.x * kFineCellM + static_cast<int>(x), cell.z * kFineCellM + static_cast<int>(z)};
    const double patch = band(.18, .66, noise(seed, key.x, key.z, 15.0, 261));
    if (unit(seed, key, 262) > patch * .92) return;
    const double yaw = std::atan2(-face.dx, -face.dz) + between(-.20, .20, unit(seed, key, 263));
    const double scale = between(1.75, 4.15, .55 * patch + .45 * unit(seed, key, 264));
    for (double shift : {0.0, .63, -.63}) {
      const double px = x - direction * probe * nx - shift * nz;
      const double pz = z - direction * probe * nz + shift * nx;
      const auto root = surface.at(px, pz);
      if (root.slope() < 1.42 && place({px, root.y, pz}, yaw, scale, nullptr)) return;
    }
  });

  // Creepers also start on the face itself where wetter patches form narrow strips.
  // Each candidate still has to clear the measured rock and fit the downhill triangles.
  for (int iz = 0; iz < side; ++iz) {
    for (int ix = 0; ix < side; ++ix) {
      if (occupied[iz * side + ix]) continue;
      const Coord key{cell.x * side + ix, cell.z * side + iz};
      const double x = ix * pocketM + between(.35, 3.65, unit(seed, key, 265));
      const double z = iz * pocketM + between(.35, 3.65, unit(seed, key, 266));
      const auto root = surface.at(x, z);
      if (root.y < kWaterM + 14.0 || root.planting > -.16 || root.slope() < 2.55) continue;
      const double drift = 4.8 * noise(seed, x, z, 12.0, 267);
      const double seep = band(.4, .75, noise(seed, x + drift, z * .40, 7.0, 268));
      if (unit(seed, key, 269) >= seep) continue;
      const double yaw = std::atan2(-root.dx, -root.dz);
      const double scale = between(1.6, 3.45, .65 * seep + .35 * unit(seed, key, 270));
      place({x, root.y, z}, yaw, scale, nullptr);
    }
  }
}

PackCell scatter(const Ravine& profile, const HabitatField& habitat, Coord cell, const Surface& surface,
                 bool bankThickets, CliffRockLookup* cliffRocks, bool wallIvy, const Woodland* woodland = nullptr) {
  PackCell data;
  CanopyGroups crownGroups;
  const double originX = cell.x * kFineCellM;
  const double originZ = cell.z * kFineCellM;

  auto add = [&](std::uint32_t palette, double x, double y, double z, double scale, double yaw,
                 ShrubSite shrubSite = ShrubSite::ordinary) {
    const double localX = x - originX;
    const double localZ = z - originZ;
    const Instance value{static_cast<float>(localX), static_cast<float>(y),
                         static_cast<float>(localZ), static_cast<float>(yaw),
                         static_cast<float>(scale), palette, 0, shrubSite};
    data.detail.push_back(value);
    ++data.counts[palette];
    if (palette == 0) {
      const int ix = static_cast<int>(localX) / kMediumGroupM;
      const int iz = static_cast<int>(localZ) / kMediumGroupM;
      crownGroups[iz * kMediumGroupsPerSide + ix].push_back(value);
    }
  };

  // Reuse stable, seam-safe four-metre anchors. Bank and canopy rules set the ravine's own population.
  for (int iz = 0; iz < kSlotsPerCell; ++iz) {
    for (int ix = 0; ix < kSlotsPerCell; ++ix) {
      const Coord key{cell.x * kSlotsPerCell + ix, cell.z * kSlotsPerCell + iz};
      const auto anchor = anchorOnSurface(profile, habitat, cell, surface, ix, iz);
      const auto& [x, z, dist, ground, candidate, a, b, yaw, rockGroup, downhill] = anchor;
      const double grade = ground.slope();
      const double cover = std::clamp(profile.cover(x, z) + 0.26 * ground.planting, 0.0, 1.0);
      const double treeScale = fineCanopyScale(profile,cell,ix,iz,anchor,cover);
      if (treeScale > 0) add(0, x, ground.y - 0.15, z, treeScale, yaw);
      double saplingChance = .19 + .49 * cover;
      if (woodland) {
        const auto site = woodland->at(profile,x,z,ground,dist);
        const double saplings = .395 + (.055 + .27*site.regrowth)*site.openness + .10*site.moisture;
        saplingChance = between(saplingChance,saplings,site.influence);
      }
      saplingChance *= 1 - .99 * profile.meadow(x, z);
      if (dist > 5.0 && grade < 1.82 && (candidate.priority % 1024U) / 1024.0 < saplingChance) {
        const double sx = originX + ix * 4 + between(0.3, 3.7, unit(profile.seed, key, 47));
        const double sz = originZ + iz * 4 + between(0.3, 3.7, unit(profile.seed, key, 48));
        const auto ledge = surface.at(sx - originX, sz - originZ);
        if (ledge.y > kWaterM + 0.25 && ledge.slope() < 1.74) {
          add(1, sx, ledge.y - 0.08, sz, between(0.43, 1.48, a), yaw);
        }
      }
      if (const auto rock = anchor.rock(cell)) {
        data.detail.push_back(*rock);
        ++data.counts[4];
      }
      bool cascade = false;
      if (grade > 1.75 && cover > 0.26 && rockGroup > 0.40 && b < 0.60) {
        const double heading = downhill + between(-0.18, 0.18, a);
        const double scale = between(2.25, 4.00, 0.60 * rockGroup + 0.40 * a);
        const double sx = x - originX, sz = z - originZ;
        // Step uphill from the face to find a shoulder with room for the rooted spray.
        for (double back : {0.65, 0.25, 0.0}) {
          const double rx = sx - back * scale * std::sin(heading);
          const double rz = sz - back * scale * std::cos(heading);
          const double hx = rx - 0.75 * scale * std::sin(heading);
          const double hz = rz - 0.75 * scale * std::cos(heading);
          if (std::min({rx, rz, hx, hz}) < 0 || std::max({rx, rz, hx, hz}) >= kFineCellM) continue;
          const double ry = surface.at(rx, rz).y;
          if (surface.at(hx, hz).y - ry < 1.1 * scale &&
              addVine(data, fitVine(surface, rx, ry, rz, heading, scale, true))) {
            cascade = true;
            break;
          }
        }
      }
      if (!cascade && ground.y > kWaterM + 0.35 && grade > 1.10 && grade < 3.2 &&
          cover > 0.39 && b < 0.22 + 0.33 * rockGroup) {
        const double scale = between(0.58, 2.0, cover * between(0.52, 1.0, a));
        const double heading = downhill + between(-0.35, 0.35, a);
        addVine(data, fitVine(surface, x - originX, ground.y, z - originZ, heading, scale, false));
      }
    }
  }

  uncoverBoulderVines(data, surface, profile.seed, cell);

  // Two nested ground-cover lattices. Slopes and the wet channel reject implausible tufts.
  for (int iz = 0; iz < kFineCellM; ++iz) {
    for (int ix = 0; ix < kFineCellM; ++ix) {
      const Coord key{cell.x * kFineCellM + ix, cell.z * kFineCellM + iz};
      const double a = unit(profile.seed, key, 51);
      const double x = originX + ix + between(0.04, 0.96, unit(profile.seed, key, 52));
      const double z = originZ + iz + between(0.04, 0.96, unit(profile.seed, key, 53));
      const auto ground = surface.at(x - originX, z - originZ);
      const double wetHeight = ground.y - kWaterM;
      if (wetHeight < 0.08) continue;
      const double grade = ground.slope();
      const double cover = std::clamp(profile.cover(x, z) + 0.26 * ground.planting, 0.0, 1.0);
      const double dampBank = band(0.08, 0.7, wetHeight) * (1.0 - band(3.5, 8.0, wetHeight));
      const bool freshGravel = wetHeight < 1.25 && std::abs(x - profile.channel(z)) < 24.0;
      const double bankGrowth = freshGravel ? between(0.22, 1.0, band(0.12, 1.25, wetHeight)) : 1.0;
      const double thicket = noise(profile.seed, x, z, 8.5, 62);
      const double rockyLedge = band(0.55, 1.44, grade) * (1.0 - band(1.7, 2.2, grade)) * thicket;
      const double yaw = unit(profile.seed, key, 61) * kTau;
      double grassChance = bankGrowth * (0.12 + cover * 0.52 + thicket * 0.26 + dampBank * 0.32);
      double shrubThreshold = 0.96 - cover * 0.13 - thicket * 0.08 - dampBank * 0.27 - rockyLedge * 0.23;
      if (woodland) {
        const auto site = woodland->at(profile,x,z,ground,std::abs(x-profile.channel(z)));
        const double grass = .515 + (-.175 + .42*site.regrowth)*site.openness + .11*site.moisture + .11*thicket;
        // Fern colonies persist below moist crowns; open regrowth carries more saplings and grass.
        const double shrubs = .065 + (.045 + .14*site.regrowth)*site.openness +
                              .09*(1-site.openness)*site.moisture + .085*thicket;
        grassChance = between(grassChance,grass,site.influence);
        shrubThreshold = between(shrubThreshold,1-shrubs,site.influence);
      }
      if (const double open = profile.meadow(x, z); open > 0) {
        // Meadow sward: dense grass, few shrubs.
        grassChance = between(grassChance, .93 * bankGrowth, open);
        shrubThreshold = between(shrubThreshold, .985, open);
      }
      if (grade < 1.56 + 0.32 * dampBank && a < grassChance) {
        add(3, x, ground.y - 0.035, z, between(0.54, 1.58 + 0.68 * dampBank, unit(profile.seed, key, 55)), yaw);
      }
      if (grade < 1.70 + 0.29 * dampBank && a > shrubThreshold &&
          ix % 2 == 0 && iz % 2 == 0) {
        add(2, x, ground.y - 0.05, z, between(0.54, 1.78 + 0.55 * dampBank, unit(profile.seed, key, 56)), yaw);
      }
      if (bankThickets && ix % 2 != 0 && iz % 2 != 0 && wetHeight > .24 && wetHeight < 8.5 && grade < 1.28) {
        const double distance = std::abs(x - profile.channel(z) - profile.creekBend(z).offset);
        const double moisture = band(.24, 1.25, wetHeight) * (1.0 - band(4.6, 8.5, wetHeight));
        const double terrace = 1.0 - band(19.0, 43.0, distance);
        const double colony = band(.30, .72, noise(profile.seed, x, z, 12.0, 224));
        const double chance = moisture * terrace * colony * between(.36, 1.0, cover);
        if (unit(profile.seed, key, 225) < chance) {
          const double vigor = .6 * unit(profile.seed, key, 226) + .4 * colony;
          add(2, x, ground.y - .025, z, between(.72, 1.93, vigor), yaw, ShrubSite::bank);
        }
      }
    }
  }

  placeRockLedges(profile.seed, cell, surface, data);
  placeCliffVines(surface, data, profile.seed, cell, cliffRocks);
  if (cliffRocks) placeShelfShrubs(surface, data, profile.seed, cell, *cliffRocks);
  if (wallIvy && cliffRocks) placeWallIvy(surface, data, profile.seed, cell, *cliffRocks);

  for (const auto& group : crownGroups) {
    if (group.empty()) continue;
    const auto& top = *std::max_element(group.begin(), group.end(), [](const Instance& a, const Instance& b) {
      return a.y + 12.0F * a.scale < b.y + 12.0F * b.scale;
    });
    if (top.scale >= kEmergentScaleMin) {
      // The medium asset is 10 m tall at scale one. Hold the source root
      // and top when that tree supplies the highest point in its group.
      data.proxy.push_back({top.x, top.y, top.z, top.yaw, top.scale * 1.2F, 6});
      ++data.counts[6];
      continue;
    }
    double x = 0.0;
    double z = 0.0;
    for (const auto& instance : group) {
      x += instance.x;
      z += instance.z;
    }
    x /= static_cast<double>(group.size());
    z /= static_cast<double>(group.size());
    // Each 16 m cluster is independently owned by this tile for exact fine/proxy handoff.
    data.proxy.push_back({static_cast<float>(x), static_cast<float>(surface.at(x, z).y), static_cast<float>(z),
                          top.yaw, std::clamp(top.scale * static_cast<float>(std::sqrt(group.size())), 0.45F, kMediumCrownScaleLimit), 6});
    ++data.counts[6];
  }
  fitMediumCrowns(surface, crownGroups, data.proxy);
  return data;
}

// Evaluate the medium triangles that will hold the retained plants.
struct MediumGround {
  const Surface& fine;
  gam3::ravine::MediumTerrain mesh{kGrid, kFineCellM};

  MediumGround(const Surface& surface, const std::vector<Instance>& medium) : fine(surface) {
    mesh.mark_shore([&](int x, int z) { return vertex(x, z) <= kWaterM; });
    for (const Instance& plant : medium) mesh.mark_landmark(plant.x, plant.z, plant.scale, plant.palette);
  }

  std::vector<unsigned> refineOutcrops(const Ravine& profile, Coord cell, const RaisedSamples& raised) {
    if (raised.none()) return {};
    constexpr int columns = 16, stride = (kGrid - 1) / columns;
    constexpr int patches = columns * columns;
    std::array<bool, patches> eligible{}, protectedArea{};
    std::array<double, kGrid> creek{};
    for (int z = 0; z < kGrid; ++z) creek[z] = profile.channel(cell.z * kFineCellM + z * kStep);
    for (int patch = 0; patch < patches; ++patch) {
      const int x0 = patch % columns * stride, z0 = patch / columns * stride;
      double steepest = 0.0;
      bool lifted = false;
      for (int z = z0; z <= z0 + stride; ++z) {
        for (int x = x0; x <= x0 + stride; ++x) {
          const double h = vertex(x, z);
          if (h <= kWaterM || std::abs(cell.x * kFineCellM + x * kStep - creek[z]) <= 135.0) protectedArea[patch] = true;
          lifted |= raised[z * kGrid + x];
          if (x < x0 + stride) steepest = std::max(steepest, std::abs(h - vertex(x + 1, z)));
          if (z < z0 + stride) steepest = std::max(steepest, std::abs(h - vertex(x, z + 1)));
        }
      }
      eligible[patch] = lifted && steepest >= 1.6 * kStep;
    }
    const auto exceedsTolerance = [&](int patch, const gam3::ravine::MediumTerrain& plan) {
      const int x0 = patch % columns * stride, z0 = patch / columns * stride;
      for (int z = z0; z <= z0 + stride; ++z) {
        for (int x = x0; x <= x0 + stride; ++x) {
          const double y = plan.sample(x * kStep, z * kStep, [&](int cx, int cz) { return vertex(cx, cz); });
          if (std::abs(y - vertex(x, z)) > 8.0) return true;
        }
      }
      return false;
    };
    std::array<unsigned, patches> levels{};
    const auto original = mesh;
    for (int patch = 0; patch < patches; ++patch) {
      // Marking a patch can also split the fans along its four shared edges.
      if (protectedArea[patch] ||
          (patch % columns > 0 && protectedArea[patch - 1]) ||
          (patch % columns + 1 < columns && protectedArea[patch + 1]) ||
          (patch >= columns && protectedArea[patch - columns]) ||
          (patch + columns < patches && protectedArea[patch + columns])) eligible[patch] = false;
      if (eligible[patch] && exceedsTolerance(patch, original)) {
        levels[patch] = 1;
        mesh.mark_refinement(patch, false);
      }
    }
    const auto half = mesh;
    std::vector<unsigned> codes;
    for (int patch = 0; patch < patches; ++patch) {
      if (eligible[patch] && exceedsTolerance(patch, half)) {
        levels[patch] = 2;
        mesh.mark_refinement(patch, true);
      }
      if (levels[patch]) codes.push_back(2 * patch + levels[patch] - 1);
    }
    return codes;
  }

  double vertex(int x, int z) const {
    return fine.terrain.decode(fine.height[z * kGrid + x]);
  }

  double at(double x, double z) const {
    return mesh.sample(x, z, [&](int col, int row) { return vertex(col, row); });
  }
};

void limitMediumCrownHeight(PackCell& cell) {
  std::array<float, kMediumGroupsPerSide * kMediumGroupsPerSide> top{};
  top.fill(-std::numeric_limits<float>::infinity());
  const auto group = [](const Instance& plant) {
    return static_cast<int>(plant.z) / kMediumGroupM * kMediumGroupsPerSide +
           static_cast<int>(plant.x) / kMediumGroupM;
  };
  for (const auto& plant : cell.detail) {
    if (plant.palette != 0) continue;
    auto& height = top[group(plant)];
    height = std::max(height, plant.y + 12.0F * plant.scale);
  }
  for (auto& crown : cell.proxy) {
    const float highestBranch = top[group(crown)];
    crown.scale = cappedMediumCrownScale(crown, highestBranch);
  }
}

bool dryBankBin(const MediumGround& ground, int x, int z) {
  // The 2 m bin centre lies on the fine triangle diagonal.
  const double y = .5 * (ground.vertex(x + 1, z) + ground.vertex(x, z + 1));
  return y > kWaterM && y <= kWaterM + 4.0;
}

void placeBankFerns(PackCell& cell, const MediumGround& ground, std::size_t firstFern,
                    const std::vector<const Instance*>& candidates) {
  if (candidates.empty() || firstFern == cell.proxy.size()) return;
  constexpr int bins = kFineCellM / 2, pockets = kFineCellM / 8;
  std::array<std::uint8_t, bins * bins> weight{}, cover{};
  std::array<int, pockets * pockets> pocketCount{};
  for (int z = 0; z < bins; ++z)
    for (int x = 0; x < bins; ++x) weight[z * bins + x] = dryBankBin(ground, x, z);
  for (const auto& p : cell.detail) {
    if (p.palette != 3) continue;
    auto& w = weight[(static_cast<int>(p.z) / 2) * bins + static_cast<int>(p.x) / 2];
    if (w) w = 2;
  }
  const auto pocket = [&](const Instance& p) {
    return (static_cast<int>(p.z) / 8) * pockets + static_cast<int>(p.x) / 8;
  };
  const auto disk = [&](const Instance& p, auto visit) {
    visitCanopyDisk(p.x, p.z, 1.22F * p.scale, [&](int i, bool) { visit(i); });
  };
  const auto track = [&](const Instance& p, int delta) {
    pocketCount[pocket(p)] += delta;
    disk(p, [&](int i) { cover[i] += delta; });
  };
  const auto uncovered = [&](const Instance& p) {
    int score = 0;
    disk(p, [&](int i) { if (!cover[i]) score += weight[i]; });
    return score;
  };

  // Move an existing budgeted fern only when its replacement covers more dry bank.
  // Neither the number of ferns nor their summed scale-squared can rise.
  for (auto i = firstFern; i < cell.proxy.size(); ++i) track(cell.proxy[i], 1);
  for (auto pass = firstFern; pass < cell.proxy.size(); ++pass) {
    const Instance* replacement = nullptr;
    std::size_t target = firstFern;
    int bestGain = 0;
    for (auto i = firstFern; i < cell.proxy.size(); ++i) {
      const auto& old = cell.proxy[i];
      track(old, -1);
      const int original = uncovered(old);
      for (const auto* p : candidates) {
        if (p->scale > old.scale || pocketCount[pocket(*p)]) continue;
        const int gain = uncovered(*p) - original;
        if (gain > bestGain) { bestGain = gain; target = i; replacement = p; }
      }
      track(old, 1);
    }
    if (!replacement) break;
    track(cell.proxy[target], -1);
    cell.proxy[target] = *replacement;
    track(*replacement, 1);
  }
}

void addMediumUnderstory(const Surface& surface, const MediumGround& coarse, PackCell& data,
                         std::uint32_t seed, Coord cell, bool woodland = false) {
  constexpr int diskColumns = kFineCellM / 2;
  std::array<bool, diskColumns * diskColumns> denseCrown{};
  for (const auto& crown : data.proxy) {
    if (crown.palette != 6) continue;
    visitCanopyDisk(crown.x, crown.z, 6.1F * crown.scale,
                    [&](int index, bool inner) { denseCrown[index] |= inner; });
  }
  struct Choice {
    const Instance* plant = nullptr;
    double score = -1.0;
  };
  std::array<std::array<Choice, 2>, kMediumGroupsPerSide * kMediumGroupsPerSide> choices{};
  std::array<double, kMediumGroupsPerSide * kMediumGroupsPerSide> shrubFootprint{};
  std::vector<const Instance*> bankFerns;
  for (const auto& plant : data.detail) {
    if ((plant.palette != 1 && plant.palette != 2) || plant.shrubSite != ShrubSite::ordinary) continue;
    const auto ground = surface.at(plant.x, plant.z);
    if (plant.y > ground.y) continue;  // Ledge colonies carry their own rooted ferns into medium.
    const int x = static_cast<int>(plant.x), z = static_cast<int>(plant.z);
    const double height = (plant.palette == 1 ? 4.0 : 1.2) * plant.scale;
    const double burial = coarse.at(plant.x, plant.z) - plant.y;
    if (burial < -0.13 * height || burial > 0.22 * height) continue;
    if (plant.palette == 2 && dryBankBin(coarse, x / 2, z / 2)) bankFerns.push_back(&plant);

    const Coord key{cell.x * kFineCellM + x, cell.z * kFineCellM + z};
    const bool gap = !denseCrown[(z / 2) * diskColumns + (x / 2)];
    const double lowBank = 1.0 - band(3.0, 8.0, plant.y - kWaterM);
    const double grade = ground.slope();
    const double shoulder = band(0.52, 1.0, grade);
    const double score = plant.scale * (1.0 + 0.55 * lowBank + 0.23 * shoulder + (gap ? 0.38 : 0.0))
                       + unit(seed, key, 178 + plant.palette) * 0.08;
    const int group = (z / kMediumGroupM) * kMediumGroupsPerSide + (x / kMediumGroupM);
    if (woodland && plant.palette == 2) shrubFootprint[group] += plant.scale * plant.scale;
    Choice& best = choices[group][plant.palette - 1];
    if (score > best.score) best = {&plant, score};
  }

  // Preserve bank selection and the common ceiling of 40 ordinary understory records.
  // Upland succession gives every 32 m thicket a shrub and a sapling, then keeps
  // the strongest two additional saplings in each 64 m area.
  woodland = woodland && bankFerns.empty();
  const auto consider = [](std::array<Choice,2>& best, Choice choice) {
    if (choice.score > best[0].score) {
      best[1] = best[0]; best[0] = choice;
    } else if (choice.score > best[1].score) best[1] = choice;
  };
  const auto append = [&](int side, int slot) {
    constexpr int regions = kFineCellM / 64;
    std::array<std::array<Choice,2>,regions*regions> extra{};
    for (int z = 0; z < kMediumGroupsPerSide; z += side) {
      for (int x = 0; x < kMediumGroupsPerSide; x += side) {
        std::array<Choice, 2> best{};
        for (int dz = 0; dz < side; ++dz) {
          for (int dx = 0; dx < side; ++dx) {
            const int group = (z+dz)*kMediumGroupsPerSide + x+dx;
            auto choice = choices[group][slot-1];
            if (woodland && slot == 2) choice.score *= 1 + .55*band(2,24,shrubFootprint[group]);
            consider(best,choice);
          }
        }
        if (best[0].plant) data.proxy.push_back(*best[0].plant);
        if (woodland && slot == 1) {
          consider(extra[(z*kMediumGroupM/64)*regions + x*kMediumGroupM/64],best[1]);
        } else if (!woodland && best[1].plant) data.proxy.push_back(*best[1].plant);
      }
    }
    if (woodland && slot == 1) {
      for (const auto& region : extra) for (const auto choice : region) {
        if (choice.plant) data.proxy.push_back(*choice.plant);
      }
    }
  };
  append(2, 1);
  const auto firstFern = data.proxy.size();
  append(woodland ? 2 : 4, 2);
  placeBankFerns(data, coarse, firstFern, bankFerns);
}

void addMediumBankShrubs(const MediumGround& ground, PackCell& data, Coord cell, CliffRockLookup* cliffRocks) {
  constexpr int pocketM = 8, side = kFineCellM / pocketM;
  struct Candidate {
    const Instance* plant = nullptr;
    double y = 0.0, score = -1.0;
  };
  std::array<std::array<Candidate, 2>, side * side> pockets{};
  for (const auto& plant : data.detail) {
    const bool bank = plant.shrubSite == ShrubSite::bank;
    if (!bank && plant.shrubSite != ShrubSite::shelf) continue;
    const double y = ground.at(plant.x, plant.z);
    const double error = std::abs(y - plant.y);
    if (error > .40 || (bank && (y < kWaterM + .23 || y > kWaterM + 8.5))) continue;
    if (!bank && cliffRocks && cliffRocks->blocks(cell, plant.x, plant.z, y, plant.scale)) continue;
    const auto x = static_cast<int>(plant.x) / pocketM;
    const auto z = static_cast<int>(plant.z) / pocketM;
    auto& choices = pockets[z * side + x];
    const Candidate candidate{&plant, y, plant.scale - 1.6 * error};
    if (candidate.score > choices[0].score) {
      choices[1] = choices[0];
      choices[0] = candidate;
    } else if (candidate.score > choices[1].score) {
      choices[1] = candidate;
    }
  }
  for (const auto& choices : pockets) {
    for (const auto& choice : choices) {
      if (!choice.plant) continue;
      Instance instance = *choice.plant;
      instance.y = static_cast<float>(choice.y - .025);
      data.proxy.push_back(instance);
    }
  }
}

void addMediumWallIvy(const MediumGround& ground, PackCell& data) {
  constexpr int pocketM = 8, side = kFineCellM / pocketM;
  std::array<const Instance*, side * side> patches{};
  const auto medium = [&](double x, double z) { return ground.at(x, z); };
  for (const auto& vine : data.detail) {
    if (!vine.wallIvy) continue;
    const auto root = plantedRoot(vine);
    const double original = ground.fine.at(root.x, root.z).y;
    const bool rock = root.y > original + .12;
    const double height = medium(root.x, root.z);
    if (rock ? height > root.y : (height < root.y - .01 || std::abs(height - original) > .13)) continue;
    if (!ivyClearsFace(vine, medium, rock)) continue;
    const auto bin = (static_cast<int>(root.z) / pocketM) * side + static_cast<int>(root.x) / pocketM;
    if (!patches[bin] || patches[bin]->scale < vine.scale) patches[bin] = &vine;
  }
  for (const auto* fit : patches) if (fit) data.proxy.push_back(*fit);
}

std::optional<Instance> fitGroundClump(const MediumGround& ground, const Instance& plant, double scale, double angle) {
  constexpr double acrossM = 1.95, alongM = .38;
  const double px = plant.x, pz = plant.z, y = ground.at(px, pz);
  const double edge = std::hypot(acrossM, alongM) * scale;
  if (std::min(px, pz) < edge || std::max(px, pz) > kFineCellM - edge ||
      y <= kWaterM + .18 || std::abs(y - plant.y) > .40) return {};
  const double dx = ground.at(px + .45, pz) - ground.at(px - .45, pz);
  const double dz = ground.at(px, pz + .45) - ground.at(px, pz - .45);
  const double yaw = std::hypot(dx, dz) > .022 ? std::atan2(dx, dz) : angle;
  const double fx = std::sin(yaw), fz = std::cos(yaw);

  // Align the ribbon to the contour and seat its base beneath the root strip.
  double low = y, high = y;
  for (int column = -3; column <= 3; ++column) {
    const double a = column * (acrossM / 3);
    for (double b : {-alongM, 0.0, alongM}) {
      const double h = ground.at(px + scale * (a * fz + b * fx), pz + scale * (b * fz - a * fx));
      low = std::min(low, h);
      high = std::max(high, h);
    }
  }
  const double seatedY = low - .025 * scale;
  if (seatedY <= kWaterM + .08 || high - low > .29 * scale) return {};
  return Instance{plant.x, static_cast<float>(seatedY), plant.z, static_cast<float>(yaw), static_cast<float>(scale), 3};
}

std::optional<Instance> fitSlopeClump(const MediumGround& ground, const Instance& plant, double scale, double angle,
                                      bool reverse) {
  constexpr double acrossM = 1.95, alongM = 1.40, probeM = .8;
  const double px = plant.x, pz = plant.z, y = ground.at(px, pz);
  const double edge = (std::hypot(acrossM, alongM) + .35) * scale;
  if (std::min(px, pz) < edge || std::max(px, pz) > kFineCellM - edge ||
      y <= kWaterM + .18 || std::abs(y - plant.y) > .40) return {};
  const double dx = ground.at(px + probeM, pz) - ground.at(px - probeM, pz);
  const double dz = ground.at(px, pz + probeM) - ground.at(px, pz - probeM);
  const double rise = std::hypot(dx, dz);
  const double yaw = rise > .04 ? std::atan2(dx, dz) : angle;
  const int pitchUnits = rise > .04 ? std::min(127, static_cast<int>(std::lround(128 * std::atan2(rise, 2 * probeM)))) : 0;
  const double pitch = pitchUnits / 128.0;
  const double fx = std::sin(yaw), fz = std::cos(yaw), slope = std::sin(pitch), span = std::cos(pitch);

  // Compare the quantized root plane to the actual stitched medium mesh.
  // Crossing a terrain break would put one side in the air or bury the other.
  double low = y, high = y;
  for (int column = -3; column <= 3; ++column) {
    const double a = column * (acrossM / 3) * scale;
    for (int row = -3; row <= 3; ++row) {
      const double localZ = row * (alongM / 3) * scale;
      const double b = localZ * span;
      const double h = ground.at(px + a * fz + b * fx, pz + b * fz - a * fx);
      if (h <= kWaterM + .10) return {};
      const double residual = h - localZ * slope;
      low = std::min(low, residual);
      high = std::max(high, residual);
      if (high - low > .24 * scale) return {};
    }
  }
  // A half turn with opposite pitch retains the fitted plane and varies the silhouette.
  return Instance{plant.x, static_cast<float>(low - .025 * scale), plant.z, static_cast<float>(yaw + (reverse ? kTau * .5 : 0)),
                  static_cast<float>(scale), 3, reverse ? -pitchUnits : pitchUnits};
}

void addMediumGround(const MediumGround& ground, PackCell& data, std::uint32_t seed, Coord cell, bool sloped) {
  constexpr int patchSize = 4, columns = kFineCellM / patchSize;
  struct Patch {
    int count = 0;
    std::array<const Instance*, 4> anchors{};
  };
  std::array<Patch, columns * columns> patches{};
  for (const auto& plant : data.detail) {
    if (plant.palette != 3) continue;
    const int x = static_cast<int>(plant.x), z = static_cast<int>(plant.z);
    auto& patch = patches[(z / patchSize) * columns + (x / patchSize)];
    ++patch.count;
    const auto quadrant = (z % patchSize / 2) * 2 + (x % patchSize / 2);
    auto& best = patch.anchors[quadrant];
    if (!best || plant.scale > best->scale) best = &plant;
  }

  // Try the four 4 m areas within each 8 m parent. Two surviving clumps per
  // parent bound the vertex cost while keeping cover distributed along banks.
  for (int z = 0; z < columns; z += 2) {
    for (int x = 0; x < columns; x += 2) {
      const Coord parent{cell.x * columns + x, cell.z * columns + z};
      const int start = static_cast<int>(unit(seed, parent, 220) * 4);
      int placed = 0;
      for (int i = 0; i < 4 && placed < 2; ++i) {
        const int corner = (start + i) % 4, bx = x + corner % 2, bz = z + corner / 2;
        const auto& patch = patches[bz * columns + bx];
        if (patch.count < 3) continue;
        const Coord key{cell.x * columns + bx, cell.z * columns + bz};
        const int first = static_cast<int>(unit(seed, key, 217) * patch.anchors.size());
        const double scale = between(.69, 1.23, patch.count / 16.0) * between(.86, 1.14, unit(seed, key, 218));
        const double angle = kTau * unit(seed, key, 219);
        const bool reverse = sloped && unit(seed, key, 221) >= .5;
        for (std::size_t j = 0; j < patch.anchors.size(); ++j) {
          const auto* plant = patch.anchors[(first + j) % patch.anchors.size()];
          if (!plant) continue;
          const auto clump = sloped ? fitSlopeClump(ground, *plant, scale, angle, reverse) :
            fitGroundClump(ground, *plant, scale, angle);
          if (!clump) continue;
          data.proxy.push_back(*clump);
          ++placed;
          break;
        }
      }
    }
  }
}

void addMediumLedges(PackCell& data) {
  for (const auto& colony : data.ledges) {
    data.proxy.insert(data.proxy.end(), data.detail.begin() + colony.rock, data.detail.begin() + colony.rimEnd);
    data.proxy.insert(data.proxy.end(), data.detail.begin() + colony.growthBegin, data.detail.begin() + colony.growthEnd);
  }
}

void writeUnsigned(std::ostream& output, std::uint32_t value, unsigned bytes) {
  for (unsigned i = 0; i < bytes; ++i) output.put(static_cast<char>((value >> (i * 8U)) & 0xffU));
}

void writeFloat(std::ostream& output, float value) {
  static_assert(sizeof(float) == 4 && std::numeric_limits<float>::is_iec559, "IEEE-754 float required");
  std::uint32_t bits = 0;
  std::memcpy(&bits, &value, sizeof(bits));
  writeUnsigned(output, bits, 4);
}

std::ofstream openOutput(const fs::path& file) {
  std::ofstream output;
  output.exceptions(std::ios::failbit | std::ios::badbit);
  output.open(file, std::ios::binary);
  return output;
}

void writeInstance(std::ostream& output, const Instance& instance) {
  for (float value : {instance.x, instance.y, instance.z, instance.yaw, instance.scale}) writeFloat(output, value);
  const auto pitch = static_cast<std::uint32_t>(static_cast<std::uint8_t>(instance.pitchUnits));
  const auto variant = instance.shrubSite != ShrubSite::ordinary || instance.wallIvy ? 1U : pitch;
  writeUnsigned(output, instance.palette | (variant << 8), 4);
}

void writeInstances(const fs::path& file, const std::vector<Instance>& source) {
  auto output = openOutput(file);
  for (const auto& instance : source) writeInstance(output, instance);
  output.close();
}

void writeCounts(std::ostream& output, const LayerCounts& counts) {
  output << '[';
  for (std::size_t i = 0; i < counts.size(); ++i) output << (i == 0 ? "" : ",") << counts[i];
  output << ']';
}

constexpr int kSkylineStandM = 64;
constexpr int kSkylinePageM = kFinePerStand * kFineCellM;
constexpr int kSkylineColumns = kSkylinePageM / kSkylineStandM;

int skylineBlock(double x, double z) {
  return static_cast<int>(z / kSkylineStandM) * kSkylineColumns + static_cast<int>(x / kSkylineStandM);
}

std::uint32_t readWord(std::istream& input) {
  unsigned char bytes[4];
  input.read(reinterpret_cast<char*>(bytes), sizeof(bytes));
  return std::uint32_t(bytes[0]) | (std::uint32_t(bytes[1]) << 8) |
         (std::uint32_t(bytes[2]) << 16) | (std::uint32_t(bytes[3]) << 24);
}

float readFloat(std::istream& input) {
  const auto bits = readWord(input);
  float value;
  std::memcpy(&value, &bits, sizeof(value));
  return value;
}

template <class Ground>
unsigned writeSkylineCanopy(std::ostream& output, const fs::path& directory, Coord page, std::size_t heightCount,
                            const Ground& ground, const Trails* trails = nullptr) {
  // Reuse the published crowns one page at a time to keep exporter memory
  // independent of the total forest population.
  const auto path = directory / "horizon" / (std::to_string(page.x) + "_" + std::to_string(page.z) + ".bin");
  std::ifstream input;
  input.exceptions(std::ios::failbit | std::ios::badbit);
  input.open(path, std::ios::binary);
  char magic[4];
  input.read(magic, sizeof(magic));
  const unsigned children = readWord(input);
  if (std::string_view(magic, 4) != "G3H1" || children > kFinePerStand * kFinePerStand)
    throw std::runtime_error("invalid written horizon page for skyline canopy");
  struct Stand {
    double area = 0, top = 0;
    float x = 0, y = 0, z = 0, yaw = 0, sourceScale = 0;
  };
  std::array<Stand, kSkylineColumns * kSkylineColumns> stands{};
  const auto toPage = [](float local, int offset) {
    const float end = static_cast<float>(offset + kFineCellM);
    return std::min(local + static_cast<float>(offset), std::nextafter(end, 0.0F));
  };
  for (unsigned child = 0; child < children; ++child) {
    const int x = static_cast<std::int32_t>(readWord(input)) - page.x * kFinePerStand;
    const int z = static_cast<std::int32_t>(readWord(input)) - page.z * kFinePerStand;
    const unsigned crowns = readWord(input);
    if (x < 0 || x >= kFinePerStand || z < 0 || z >= kFinePerStand || crowns > 16)
      throw std::runtime_error("invalid written horizon child for skyline canopy");
    input.seekg(static_cast<std::streamoff>(heightCount * 2), std::ios::cur);
    for (unsigned i = 0; i < crowns; ++i) {
      const float localX = toPage(readFloat(input), x * kFineCellM);
      const float parentBase = readFloat(input);
      const float localZ = toPage(readFloat(input), z * kFineCellM);
      const float yaw = readFloat(input), scale = readFloat(input);
      readWord(input); // Palette word. Horizon children contain only canopy records.
      const int block = skylineBlock(localX, localZ);
      const float base = static_cast<float>(ground(block, localX, localZ));
      const double top = parentBase + 10.0 * scale, height = top - base;
      // Exclude crowns the sparse triangles would bury or have to stretch
      // into unsupported tall shapes, and leave the river surface clear.
      if (base <= kWaterM + .20 || height < 5.5 * scale || height > 15.0 * scale) continue;
      auto& stand = stands[block];
      if (stand.area == 0 || top > stand.top) {
        stand.top = top;
        stand.x = localX;
        stand.y = base;
        stand.z = localZ;
        stand.yaw = yaw;
        stand.sourceScale = scale;
      }
      stand.area += double(scale) * scale;
    }
  }
  const auto widthOf = [&](const Stand& stand) {
    const float desired = static_cast<float>(std::min(1.67 * stand.sourceScale, std::sqrt(stand.area)));
    if (!trails) return desired;
    const double radius = desired*kTrailRadius[6];
    const double x = double(page.x*kSkylinePageM)+stand.x, z = double(page.z*kSkylinePageM)+stand.z;
    const double available = trails->clearRadius(x,z,radius);
    // The selected parent is already clear. Limit only the added group width.
    return available < radius ? std::nextafter(static_cast<float>(available/kTrailRadius[6]),0.F) : desired;
  };
  const auto populated = [&](const Stand& stand) { return stand.area > 0 && widthOf(stand) > 0; };
  const auto count = static_cast<unsigned>(std::count_if(stands.begin(), stands.end(), populated));
  writeUnsigned(output, count, 4);
  for (const auto& stand : stands) {
    if (!populated(stand)) continue;
    const float widthScale = widthOf(stand);
    const float heightScale = static_cast<float>((stand.top - stand.y) / 10);
    for (const float value : {stand.x, stand.y, stand.z, stand.yaw, widthScale, heightScale}) writeFloat(output, value);
  }
  return count;
}

std::uint64_t writeSkyline(const fs::path& directory, int radius, bool preservePeaks, std::size_t canopyHeightCount,
                           const TerrainEncoding& terrain, const Trails* trails = nullptr) {
  constexpr int pageCells = kFinePerStand;
  constexpr int coarseStep = kSkylineStandM, mediumStep = 16, detailedStep = 8;
  constexpr int edgeStep = kFineCellM / (kGrid - 1);
  const int first = floorDivide(-radius, pageCells), last = floorDivide(radius - 1, pageCells);
  auto output = openOutput(directory / "skyline.bin");
  output.write(canopyHeightCount ? "G3S2" : "G3S1", 4);
  writeUnsigned(output, static_cast<std::uint32_t>(last - first + 1) * (last - first + 1), 4);
  std::uint64_t totalStands = 0;

  for (int pz = first; pz <= last; ++pz) {
    for (int px = first; px <= last; ++px) {
      const int startX = px * pageCells, startZ = pz * pageCells;
      const int minX = std::max(0, -radius - startX), maxX = std::min(pageCells, radius - startX);
      const int minZ = std::max(0, -radius - startZ), maxZ = std::min(pageCells, radius - startZ);
      const int left = minX * kFineCellM, right = maxX * kFineCellM;
      const int top = minZ * kFineCellM, bottom = maxZ * kFineCellM;
      std::array<std::array<unsigned char, kGrid * kGrid * 2>, pageCells * pageCells> heightTiles;
      for (int z = minZ; z < maxZ; ++z) {
        for (int x = minX; x < maxX; ++x) {
          const auto name = std::to_string(startX + x) + "_" + std::to_string(startZ + z) + ".r16";
          std::ifstream input(directory / "cells" / name, std::ios::binary);
          auto& tile = heightTiles[z * pageCells + x];
          if (!input.read(reinterpret_cast<char*>(tile.data()), tile.size())) {
            throw std::runtime_error("cannot sample skyline height tile " + name);
          }
        }
      }
      const auto heightAt = [&](Coord p) {
        const int cellX = std::min(p.x / kFineCellM, maxX - 1);
        const int cellZ = std::min(p.z / kFineCellM, maxZ - 1);
        const auto& tile = heightTiles[cellZ * pageCells + cellX];
        const int col = (p.x - cellX * kFineCellM) / edgeStep, row = (p.z - cellZ * kFineCellM) / edgeStep;
        const int offset = (row * kGrid + col) * 2;
        return std::uint32_t(tile[offset]) | (std::uint32_t(tile[offset + 1]) << 8);
      };

      constexpr int blockColumns = kSkylineColumns;
      std::array<int, blockColumns * blockColumns> spacing;
      spacing.fill(coarseStep);
      const auto blockIndex = [](int x, int z) { return z / coarseStep * blockColumns + x / coarseStep; };
      if (preservePeaks) {
        const double heightStep = terrain.metresPerCode();
        const auto upwardError = [&](int x, int z, int span) {
          const double a = heightAt({x, z}), b = heightAt({x + span, z});
          const double c = heightAt({x, z + span}), d = heightAt({x + span, z + span});
          double error = 0;
          for (int dz = 0; dz <= span; dz += edgeStep) {
            for (int dx = 0; dx <= span; dx += edgeStep) {
              const double u = double(dx) / span, v = double(dz) / span;
              const double plane = dx + dz <= span ? a + (b - a) * u + (c - a) * v
                                                     : d + (c - d) * (1 - u) + (b - d) * (1 - v);
              error = std::max(error, heightAt({x + dx, z + dz}) - plane);
            }
          }
          return error * heightStep;
        };
        struct CrestBlock { int x, z; double error; };
        std::vector<CrestBlock> crests;
        for (int z = top; z < bottom; z += coarseStep) {
          for (int x = left; x < right; x += coarseStep) {
            const double error = upwardError(x, z, coarseStep);
            if (error >= 20.0) crests.push_back({x, z, error});
          }
        }
        std::stable_sort(crests.begin(), crests.end(), [](const auto& a, const auto& b) { return a.error > b.error; });
        // A full coarse page has at most 1,184 triangles with its fine boundary.
        // Charge each refinement for its extra faces and up to four stitched
        // neighbors. This stays inside the existing G3S1 page limits.
        constexpr auto extraFaces = [](int span) {
          const int intervals = coarseStep / span;
          return 2 * intervals * intervals - 2 + 4 * (intervals + 1);
        };
        int budget = 1500;
        for (const auto& crest : crests) {
          if (budget < extraFaces(mediumStep)) break;
          int step = mediumStep;
          if (budget >= extraFaces(detailedStep)) {
            double error = 0;
            for (int z = crest.z; z < crest.z + coarseStep; z += mediumStep)
              for (int x = crest.x; x < crest.x + coarseStep; x += mediumStep)
                error = std::max(error, upwardError(x, z, mediumStep));
            if (error >= 13.0) step = detailedStep;
          }
          spacing[blockIndex(crest.x, crest.z)] = step;
          budget -= extraFaces(step);
        }
      }

      constexpr int rowSize = kSkylinePageM / edgeStep + 1;
      std::vector<int> lookup(rowSize * rowSize, -1);
      std::vector<Coord> vertices;
      std::vector<std::uint16_t> indices;
      const auto vertex = [&](Coord p) {
        auto& index = lookup[(p.z / edgeStep) * rowSize + p.x / edgeStep];
        if (index < 0) {
          index = static_cast<int>(vertices.size());
          vertices.push_back(p);
        }
        return static_cast<std::uint16_t>(index);
      };
      const auto triangle = [&](Coord a, Coord b, Coord c) {
        const std::array<Coord, 3> corners{a, b, c};
        std::vector<Coord> boundary;
        for (int i = 0; i < 3; ++i) {
          const auto p = corners[i], q = corners[(i + 1) % 3];
          boundary.push_back(p);
          const int length = std::abs(q.x - p.x) + std::abs(q.z - p.z);
          int edge = length;
          if (p.x == q.x) {
            const int z = std::min(p.z, q.z);
            if (p.x == left || p.x == right) edge = edgeStep;
            else if (p.x % coarseStep == 0)
              edge = std::min(spacing[blockIndex(p.x - 1, z)], spacing[blockIndex(p.x, z)]);
          } else if (p.z == q.z) {
            const int x = std::min(p.x, q.x);
            if (p.z == top || p.z == bottom) edge = edgeStep;
            else if (p.z % coarseStep == 0)
              edge = std::min(spacing[blockIndex(x, p.z - 1)], spacing[blockIndex(x, p.z)]);
          }
          const int steps = length / edge;
          for (int j = 1; j < steps; ++j) {
            boundary.push_back({p.x + (q.x - p.x) * j / steps, p.z + (q.z - p.z) * j / steps});
          }
        }
        if (boundary.size() == 3) {
          indices.insert(indices.end(), {vertex(a), vertex(b), vertex(c)});
          return;
        }
        // Fan an edge triangle from an interior height sample, keeping each
        // 2 m border segment shared by the neighboring streamed terrain.
        const int width = std::max({a.x, b.x, c.x}) - std::min({a.x, b.x, c.x});
        // At an 8 m step, rounding both coordinates down can land on the diagonal.
        const int round = width == detailedStep ? (3 * edgeStep) / 2 : 0;
        const auto center = vertex({(a.x + b.x + c.x + round) / (3 * edgeStep) * edgeStep,
                                    (a.z + b.z + c.z + round) / (3 * edgeStep) * edgeStep});
        for (std::size_t i = 0; i < boundary.size(); ++i) {
          indices.insert(indices.end(), {center, vertex(boundary[i]), vertex(boundary[(i + 1) % boundary.size()])});
        }
      };
      std::array<std::pair<std::size_t, std::size_t>, kSkylineColumns * kSkylineColumns> blockTriangles{};
      for (int z = top; z < bottom; z += coarseStep) {
        for (int x = left; x < right; x += coarseStep) {
          const auto block = blockIndex(x, z);
          const int step = spacing[block];
          const auto firstIndex = indices.size();
          for (int dz = z; dz < z + coarseStep; dz += step) {
            for (int dx = x; dx < x + coarseStep; dx += step) {
              const Coord a{dx, dz}, b{dx + step, dz}, c{dx, dz + step}, d{dx + step, dz + step};
              triangle(a, c, b);
              triangle(c, d, b);
            }
          }
          if (canopyHeightCount) blockTriangles[block] = {firstIndex, indices.size()};
        }
      }
      if (vertices.size() > 2048 || indices.size() > 8192) throw std::runtime_error("skyline page exceeds G3S1 limits");
      writeUnsigned(output, static_cast<std::uint32_t>(px), 4);
      writeUnsigned(output, static_cast<std::uint32_t>(pz), 4);
      writeUnsigned(output, static_cast<std::uint32_t>(vertices.size()), 2);
      writeUnsigned(output, static_cast<std::uint32_t>(indices.size()), 2);
      for (const auto p : vertices) {
        writeUnsigned(output, p.x, 2);
        writeUnsigned(output, p.z, 2);
        writeUnsigned(output, heightAt(p), 2);
      }
      for (const auto index : indices) writeUnsigned(output, index, 2);
      if (canopyHeightCount) {
        const auto ground = [&](int block, double x, double z) {
          const auto [firstIndex, lastIndex] = blockTriangles[block];
          for (auto i = firstIndex; i < lastIndex; i += 3) {
            const auto a = vertices[indices[i]], b = vertices[indices[i + 1]], c = vertices[indices[i + 2]];
            const double abX = b.x - a.x, abZ = b.z - a.z, acX = c.x - a.x, acZ = c.z - a.z;
            const double area = abX * acZ - abZ * acX;
            const double u = ((x - a.x) * acZ - (z - a.z) * acX) / area;
            const double v = (abX * (z - a.z) - abZ * (x - a.x)) / area;
            if (u < -1e-8 || v < -1e-8 || u + v > 1 + 1e-8) continue;
            const double h = (1 - u - v) * heightAt(a) + u * heightAt(b) + v * heightAt(c);
            return terrain.decode(h);
          }
          throw std::runtime_error("skyline canopy centre has no supporting terrain");
        };
        totalStands += writeSkylineCanopy(output, directory, {px, pz}, canopyHeightCount, ground,trails);
      }
    }
  }
  output.close();
  return totalStands;
}

struct HorizonTopology {
  std::vector<Coord> vertices;
  std::vector<std::uint16_t> indices;
};

HorizonTopology makeHorizonTopology() {
  constexpr int last = kGrid - 1;
  constexpr int stride = kHorizonStride;
  constexpr auto missing = std::numeric_limits<std::uint16_t>::max();
  static_assert(kGrid * kGrid < missing && last % stride == 0);
  std::array<std::uint16_t, kGrid * kGrid> ids;
  ids.fill(missing);
  HorizonTopology result;
  const auto vertex = [&](int x, int z) {
    auto& id = ids[z * kGrid + x];
    if (id == missing) {
      id = static_cast<std::uint16_t>(result.vertices.size());
      result.vertices.push_back({x, z});
    }
    return id;
  };

  for (int z = 0; z < last; z += stride) {
    for (int x = 0; x < last; x += stride) {
      const bool west = x == 0;
      const bool east = x + stride == last;
      const bool north = z == 0;
      const bool south = z + stride == last;
      if (!(west || east || north || south)) {
        const auto a = vertex(x, z), b = vertex(x + stride, z);
        const auto c = vertex(x, z + stride), d = vertex(x + stride, z + stride);
        result.indices.insert(result.indices.end(), {a, c, b, c, d, b});
        continue;
      }
      // Densify only the outer edge. Each border retains every original height and triangle edge.
      std::vector<std::uint16_t> boundary;
      for (int i = 0; i < stride; i += west ? 1 : stride) boundary.push_back(vertex(x, z + i));
      for (int i = 0; i < stride; i += south ? 1 : stride) boundary.push_back(vertex(x + i, z + stride));
      for (int i = 0; i < stride; i += east ? 1 : stride) boundary.push_back(vertex(x + stride, z + stride - i));
      for (int i = 0; i < stride; i += north ? 1 : stride) boundary.push_back(vertex(x + stride - i, z));
      const auto center = vertex(x + stride / 2, z + stride / 2);
      for (std::size_t i = 0; i < boundary.size(); ++i) {
        result.indices.insert(result.indices.end(), {center, boundary[i], boundary[(i + 1) % boundary.size()]});
      }
    }
  }
  return result;
}

// A group has at most one parent in each of its four 16 m quadrants.
// Fit projected inner (60% radius) and outer crown disks on a 4 m stencil.
// The 16 m margin includes the parents' overhang beyond the owned 32 m group.
Instance fitHorizonCrown(const Surface& surface, const std::array<const Instance*, 4>& parents,
                         const Instance& original, double parentTop, double parentAreaScale) {
  constexpr int width = 16;
  constexpr double outerRadius = 6.1, innerRadius = 0.60 * outerRadius;
  const int originX = static_cast<int>(original.x) / 32 * 32;
  const int originZ = static_cast<int>(original.z) / 32 * 32;
  std::array<int, width * width> innerWeight{}, outerWeight{};
  int missingCore = 0;
  for (int row = 0; row < width; ++row) {
    for (int col = 0; col < width; ++col) {
      const double x = originX - 14 + col * 4, z = originZ - 14 + row * 4;
      bool inner = false, outer = false;
      for (const Instance* parent : parents) {
        const double dx = x - parent->x, dz = z - parent->z, d2 = dx * dx + dz * dz;
        const double r = outerRadius * parent->scale;
        inner |= d2 <= 0.36 * r * r;
        outer |= d2 <= r * r;
      }
      const bool core = col >= 4 && col < 12 && row >= 4 && row < 12;
      const double dx = x - original.x, dz = z - original.z, r = innerRadius * original.scale;
      if (core && inner && dx * dx + dz * dz > r * r) ++missingCore;
      // Cost change when covering a sample. Prefer missed inner canopy in the group's core
      // and charge outer spill. Constants common to all candidates cancel.
      const int i = row * width + col;
      innerWeight[i] = inner ? (core ? -69 : -29) : 20;
      outerWeight[i] = outer ? -13 : 19;
    }
  }
  if (missingCore < 10) return original; // Less than 160 m² of missing parent interior.

  constexpr std::array<Coord, 9> offsets{{{0,0}, {-3,0}, {3,0}, {0,-3}, {0,3},
                                          {-3,-3}, {3,-3}, {-3,3}, {3,3}}};
  const double oldTop = original.y + 10.0 * original.scale;
  const double limit = std::max<double>(original.scale, std::min(4.7, parentAreaScale));
  double best = std::numeric_limits<double>::infinity();
  Instance result = original;
  for (const Coord offset : offsets) {
    const double x = std::clamp(original.x + double(offset.x), originX + 0.01, originX + 31.99);
    const double z = std::clamp(original.z + double(offset.z), originZ + 0.01, originZ + 31.99);
    const double ground = surface.at(x, z).y;
    std::array<float, width * width> squaredDistance{};
    for (int row = 0; row < width; ++row) {
      const double dz = originZ - 14 + row * 4 - z;
      for (int col = 0; col < width; ++col) {
        const double dx = originX - 14 + col * 4 - x;
        squaredDistance[row * width + col] = static_cast<float>(dx * dx + dz * dz);
      }
    }
    double previous = 0;
    for (double multiplier : {1.0, 1.04, 1.08, 1.12}) {
      const double scale = std::min(limit, original.scale * multiplier);
      if (scale == previous) continue;
      previous = scale;
      const double y = std::min(ground, parentTop - 10 * scale);
      if (y + 10 * scale < oldTop - 0.01) continue;
      const double r = outerRadius * scale;
      const float outer2 = static_cast<float>(r*r), inner2 = static_cast<float>(0.36*r*r);
      int mismatch = 0;
      for (int i = 0; i < width * width; ++i) {
        mismatch += (squaredDistance[i] <= inner2 ? innerWeight[i] : 0) +
                    (squaredDistance[i] <= outer2 ? outerWeight[i] : 0);
      }
      const double score = mismatch + 7.0 * std::max(0.0, parentTop - (y + 10 * scale));
      if (score < best) {
        best = score;
        result = {static_cast<float>(x), static_cast<float>(y), static_cast<float>(z), original.yaw,
                  static_cast<float>(scale), 6};
      }
    }
  }
  return result;
}

// Opaque basal-row samples (metres) on the starter palette's 10 m canopy
// cards. The visible feet are offset from the instance pivot. A footprint
// crossing the tile edge needs terrain from its neighbour, so leave it alone.
template<class FarHeight>
std::optional<CrownContact> crownFootContact(const Surface& surface, const FarHeight& farHeight,
                                            const Instance& crown, double x, double z) {
  constexpr std::array<std::array<double, 2>, 7> feet{{
    {-1.54397, -2.47390}, {-1.54397, -1.91377}, {-.72373, -1.49368}, {-.62724, -4.48103},
    {.53074, -4.48103}, {1.54397, -3.40745}, {1.54397, -2.10048}
  }};
  const double cosine = std::cos(double(crown.yaw)) * crown.scale, sine = std::sin(double(crown.yaw)) * crown.scale;
  const double y = crown.y + .03906 * crown.scale;
  CrownContact contact{std::numeric_limits<double>::infinity(), std::numeric_limits<double>::infinity()};
  for (const auto& [dx, dz] : feet) {
    const double px = x + dx * cosine + dz * sine, pz = z + dz * cosine - dx * sine;
    if (px < 0 || px > kFineCellM || pz < 0 || pz > kFineCellM) return std::nullopt;
    contact.fine = std::min(contact.fine, y - surface.at(px, pz).y);
    contact.far = std::min(contact.far, y - farHeight(px, pz));
  }
  return contact;
}

// Turn only the medium card. The seven opaque basal samples must reach both
// fine and streamed medium soil, without changing its root, height or width.
void seatBenchCards(const HighlandTile& tile, const MediumGround& ground, std::vector<Instance>& proxies) {
  for (auto& crown : proxies) {
    if (crown.palette != 6) continue;
    bool reshaped = std::abs(tile.benchDisplacement(crown.x, crown.z)) >= 1.0;
    const auto existing = crownFootContact(ground.fine, [&](double x, double z) {
      reshaped |= std::abs(tile.benchDisplacement(x, z)) >= 1.0;
      return ground.at(x, z);
    }, crown, crown.x, crown.z);
    if (!reshaped || !existing || existing->far <= 2.0) continue;
    const auto mediumHeight = [&](double x, double z) { return ground.at(x, z); };
    const float original = crown.yaw;
    bool seated = false;
    for (int degrees = 5; degrees <= 45 && !seated; degrees += 5) {
      for (const int sign : {1, -1}) {
        auto trial = crown;
        trial.yaw = static_cast<float>(original + sign * degrees * (kTau / 360.0));
        const auto foot = crownFootContact(ground.fine, mediumHeight, trial, trial.x, trial.z);
        if (foot && foot->fine <= 2.0 && foot->far <= 2.0) {
          crown.yaw = trial.yaw;
          seated = true;
          break;
        }
      }
    }
  }
}

// Relocate a buried crown or visibly unsupported feet into the inner canopy
// of a real tree on the same shelf and in the same 32 m group.
void seatHorizonCrown(const Surface& surface, const std::array<const Instance*, 4>& parents,
                      const std::vector<Instance>& detail, Instance& crown, bool fracturedOutcrops, bool insetShelves) {
  static_assert(kGrid == 65 && kHorizonStride == 4 && kFineCellM == 128);
  // An unmarked medium mesh has the same 8 m diagonals and stitched 2 m
  // boundary fans as makeHorizonTopology, including the four tile corners.
  static const gam3::ravine::MediumTerrain horizon(kGrid, kFineCellM);
  const auto farHeight = [&](double x, double z) {
    const double raw = horizon.sample(x, z, [&](int ix, int iz) { return double(surface.height[iz * kGrid + ix]); });
    return surface.terrain.decode(raw);
  };
  const double top = crown.y + 10.0 * crown.scale;
  const double oldFar = farHeight(crown.x, crown.z);
  const double oldClearance = top - std::max(surface.at(crown.x, crown.z).y, oldFar);
  const bool buried = oldClearance <= 0;
  if (!buried) {
    if (crown.y - oldFar <= 2.0) return;
    const auto foot = crownFootContact(surface, farHeight, crown, crown.x, crown.z);
    if (!foot || foot->far <= 2.0) return;
  }
  constexpr int groupM = 32;
  const int x0 = static_cast<int>(crown.x) / groupM * groupM;
  const int z0 = static_cast<int>(crown.z) / groupM * groupM;
  const auto inside = [&](double x, double z) { return x >= x0 && x < x0 + groupM && z >= z0 && z < z0 + groupM; };
  const double targetClearance = std::clamp(2.2 * crown.scale, 2.0, 6.0);
  const double clearance = buried ? targetClearance : std::min(oldClearance, targetClearance);
  const double maxShift = buried ? std::min(8.0, 6.1 * crown.scale) : std::min(7.0, .5 * 6.1 * crown.scale);
  double best = std::numeric_limits<double>::infinity();
  float bestX = crown.x, bestZ = crown.z;
  // A thin pocket can seat the stem while its walls bury the canopy.
  const auto exposedUpperCrown = [&](const Instance& pose, double cx, double cz) {
    int exposed = 0;
    for (int dz : {-1, 0, 1}) for (int dx : {-1, 0, 1}) {
      if (!dx && !dz) continue;
      const double reach = 3.6 * pose.scale / std::hypot(dx, dz);
      const double x = cx + dx * reach, z = cz + dz * reach;
      if (x < 0 || x > kFineCellM || z < 0 || z > kFineCellM) continue;
      exposed += pose.y + 7.5 * pose.scale > std::max(surface.at(x, z).y, farHeight(x, z));
    }
    return exposed;
  };
  int originalExposure = 0;
  const auto consider = [&](const Instance& stem, double radius, bool outer = false) {
    const double shelf = surface.at(stem.x, stem.z).y;
    const double reach = outer ? std::min(6.0, radius * stem.scale) : std::min(4.0, .60 * radius * stem.scale);
    if (outer && std::abs(stem.y - shelf) > 2.0) return;
    const int steps = outer ? 12 : 8;
    for (int iz = -steps; iz <= steps; ++iz) {
      for (int ix = -steps; ix <= steps; ++ix) {
        const double dx = .5 * ix, dz = .5 * iz, offset = std::hypot(dx, dz);
        const float x = static_cast<float>(stem.x + dx), z = static_cast<float>(stem.z + dz);
        if (offset > reach || !inside(x, z)) continue;
        const double shift = std::hypot(double(x) - crown.x, double(z) - crown.z);
        if (shift > maxShift) continue;
        const double fine = surface.at(x, z).y, far = farHeight(x, z);
        const double shelfChange = std::abs(fine - shelf);
        if (shelfChange > 2.0 || top - std::max(fine, far) < clearance) continue;
        const double cost = shift + .6 * offset + .1 * shelfChange;
        if (cost >= best) continue;
        if (buried) {
          if (crown.y > std::min(fine, far) + .01) continue;
          if (outer) {
            const auto foot = crownFootContact(surface, farHeight, crown, x, z);
            if (!foot || foot->fine > -.10 || foot->far > -.25 ||
                exposedUpperCrown(crown, x, z) <= originalExposure) continue;
          }
        } else {
          if (crown.y - fine > .02 || crown.y - far > 2.0) continue;
          const auto foot = crownFootContact(surface, farHeight, crown, x, z);
          if (!foot || foot->fine > -.10 || foot->far > -.25) continue;
        }
        best = cost;
        bestX = x;
        bestZ = z;
      }
    }
  };
  for (const Instance* parent : parents) if (parent) consider(*parent, 6.1);
  for (const Instance& tree : detail) {
    if (tree.palette == 0 && inside(tree.x, tree.z)) consider(tree, 7.3);
  }
  if (fracturedOutcrops && buried && !std::isfinite(best)) {
    // A cleft can put the merged centre on another wall. Prefer an intact
    // crown on a real source stem. Only refit its base if that cannot work.
    Instance chosen = crown;
    enum class StemFit { intact, rooted, overlapping };
    const auto considerStem = [&](const Instance& stem, double modelHeight, StemFit fit) {
      const double shift = std::hypot(double(stem.x) - crown.x, double(stem.z) - crown.z);
      const double radius = 6.1 * crown.scale;
      const double stemRadius = 6.1 * stem.scale;
      // Last resort on a broken stand: keep the exact pose on a contributing
      // stem whose disk still overlaps, within the half-diagonal of this group.
      const double reach = fit == StemFit::overlapping
        ? std::min(std::sqrt(.5) * groupM, radius + stemRadius)
        : std::min(.5 * groupM, std::max(radius, .6 * radius + stemRadius));
      if (shift > reach) return;
      const double fine = surface.at(stem.x, stem.z).y, far = farHeight(stem.x, stem.z);
      const double minClearance = std::clamp(1.25 * crown.scale, 2.0, 6.0);
      if (std::abs(stem.y - fine) > 2.0 || top - std::max(fine, far) < minClearance) return;
      double topDifference = std::abs(top - (stem.y + modelHeight * stem.scale));
      Instance pose = crown;
      if (fit == StemFit::rooted) {
        // A smaller rooted tree may stand beneath the top-bearing parent.
        // Keep that parent's top and limit both root depth and footprint growth.
        for (const Instance* parent : parents) {
          if (!parent) continue;
          const double distance = std::hypot(double(stem.x) - parent->x, double(stem.z) - parent->z);
          if (distance <= 6.1 * parent->scale)
            topDifference = std::min(topDifference, std::abs(top - (parent->y + 10.0 * parent->scale)));
        }
        pose.y = static_cast<float>(std::min({double(crown.y), double(stem.y), fine, far}) - .75);
        pose.scale = static_cast<float>((top - pose.y) / 10.0);
        if (std::abs(pose.y - fine) > 2.0 || pose.scale > std::min(4.7, 1.2 * crown.scale)) return;
        pose.yaw = stem.yaw;
      }
      if (topDifference > .25 * modelHeight * stem.scale || pose.y > std::min(fine, far) + .01) return;
      const auto foot = crownFootContact(surface, farHeight, pose, stem.x, stem.z);
      if (!foot || foot->fine > -.10 || foot->far > -.25) return;
      const int exposed = exposedUpperCrown(pose, stem.x, stem.z);
      if (fit == StemFit::overlapping && exposed <= originalExposure) return;
      const double cost = (8 - exposed) * 8.0 + topDifference + std::abs(fine - far) + shift + (crown.y - pose.y);
      if (cost < best) { best = cost; bestX = stem.x; bestZ = stem.z; chosen = pose; }
    };
    for (const auto fit : {StemFit::intact, StemFit::rooted, StemFit::overlapping}) {
      if (fit == StemFit::overlapping) originalExposure = exposedUpperCrown(crown, crown.x, crown.z);
      for (const Instance* parent : parents) if (parent) considerStem(*parent, 10.0, fit);
      for (const Instance& tree : detail) {
        if (tree.palette == 0 && inside(tree.x, tree.z)) considerStem(tree, 12.0, fit);
      }
      if (std::isfinite(best)) break;
    }
    if (insetShelves && !std::isfinite(best)) {
      // When the near and horizon surfaces diverge at a rooted tree, its outer
      // canopy can still support the exact distant pose on the same shelf.
      for (const Instance& tree : detail) {
        if (tree.palette == 0 && inside(tree.x, tree.z)) consider(tree, 7.3, true);
      }
    }
    crown = chosen;
  }
  crown.x = bestX;
  crown.z = bestZ;
}

std::vector<Instance> horizonCrowns(const Surface& surface, const std::vector<Instance>& proxies,
                                   const std::vector<float>& coverageScales, const std::vector<Instance>* detail,
                                   bool fracturedOutcrops, bool insetShelves) {
  constexpr int groupM = 32;
  constexpr int columns = kFineCellM / groupM;
  struct Group {
    double x = 0, z = 0, cover = 0;
    const Instance* top = nullptr;
    std::array<const Instance*, 4> parents{};
    unsigned count = 0;
  };
  std::array<Group, columns * columns> groups{};
  for (std::size_t i = 0; i < proxies.size(); ++i) {
    const auto& proxy = proxies[i];
    auto& group = groups[(static_cast<int>(proxy.z) / groupM) * columns + static_cast<int>(proxy.x) / groupM];
    if (group.count < group.parents.size()) group.parents[group.count] = &proxy;
    ++group.count;
    const float scale = coverageScales.empty() ? proxy.scale : coverageScales[i];
    const double cover = scale * scale;
    group.x += proxy.x * cover;
    group.z += proxy.z * cover;
    group.cover += cover;
    if (!group.top || proxy.y + 10 * proxy.scale > group.top->y + 10 * group.top->scale) group.top = &proxy;
  }
  std::vector<Instance> result;
  for (const auto& group : groups) {
    if (!group.top) continue;
    const auto& top = *group.top;
    if (top.scale > kMediumCrownScaleLimit) {
      const float scale = std::min(1.12F * top.scale, static_cast<float>(std::sqrt(group.cover)));
      const float base = top.y + 10.0F * (top.scale - scale);
      result.push_back({top.x, base, top.z, top.yaw, scale, 6});
      continue;
    }
    double x = between(group.x / group.cover, top.x, 0.25);
    double z = between(group.z / group.cover, top.z, 0.25);
    const double scale = std::clamp(std::sqrt(group.cover), 0.45, 4.2);
    // Preserve crown height when merging more horizontal coverage, and keep the stem in the ground.
    const double base = top.y + 10 * top.scale - 10 * scale;
    double y = std::min(surface.at(x, z).y, base);
    if (!coverageScales.empty() && base - y > .5) {
      // A cliff or gully can leave the combined centre well below its parent.
      // Anchor to the parent in that case so the visible top survives.
      x = top.x;
      z = top.z;
      y = base;
    }
    Instance crown{static_cast<float>(x), static_cast<float>(y), static_cast<float>(z), top.yaw,
                   static_cast<float>(scale), 6};
    if (group.count == group.parents.size()) {
      crown = fitHorizonCrown(surface, group.parents, crown, top.y + 10.0 * top.scale, std::sqrt(group.cover));
    }
    result.push_back(crown);
  }
  if (detail) {
    for (Instance& crown : result) {
      const auto& group = groups[(static_cast<int>(crown.z) / groupM) * columns + static_cast<int>(crown.x) / groupM];
      seatHorizonCrown(surface, group.parents, *detail, crown, fracturedOutcrops, insetShelves);
    }
  }
  return result;
}

struct TerrainAtlasGrid {
  int texelM, size, originM;

  TerrainAtlasGrid(int worldSizeM, int initialTexelM) : texelM(initialTexelM), originM(-worldSizeM / 2) {
    while ((worldSizeM + texelM - 1) / texelM > 2048) texelM *= 2;
    size = (worldSizeM + texelM - 1) / texelM;
  }

  void describe(std::ostream& manifest, std::string_view field, std::string_view file) const {
    manifest << ",\n  \"" << field << "\":{\"file\":\"" << file << "\",\"size\":" << size
             << ",\"originM\":[" << originM << ',' << originM << "],\"texelM\":" << texelM << '}';
  }

  void clearTread(const Trails* trails, std::vector<std::uint8_t>& values) const {
    if (!trails) return;
    for (int z=0; z<size; ++z) for (int x=0; x<size; ++x) {
      // Include the footprint of the base-level bilinear filter.
      if (trails->touches(originM+(x+.5)*texelM,originM+(z+.5)*texelM,std::sqrt(2.)*texelM))
        values[std::size_t(z)*size+x] = 0;
    }
  }
};

struct GroundCoverAtlas : TerrainAtlasGrid {
  std::vector<float> biomass;

  explicit GroundCoverAtlas(int worldSizeM) : TerrainAtlasGrid(worldSizeM, 4),
      biomass(static_cast<std::size_t>(size) * size) {}

  void add(Coord cell, const std::vector<Instance>& detail) {
    const double x0 = cell.x * kFineCellM - originM, z0 = cell.z * kFineCellM - originM;
    for (const auto& p : detail) {
      if ((p.palette != 2 && p.palette != 3) || p.shrubSite == ShrubSite::rock) continue;
      const auto x = static_cast<int>((x0 + p.x) / texelM), z = static_cast<int>((z0 + p.z) / texelM);
      // Match the grass asset's planar scale and give a lower soil-color influence to shrub crowns.
      biomass[static_cast<std::size_t>(z) * size + x] += (p.palette == 3 ? .13F : .48F) * p.scale * p.scale;
    }
  }

  void write(const fs::path& output, const Trails* trails = nullptr) const {
    const double texelArea = double(texelM) * texelM;
    std::vector<std::uint8_t> mask;
    mask.reserve(biomass.size());
    for (const float area : biomass) {
      mask.push_back(static_cast<std::uint8_t>(std::lround(255 * band(.025, .225, area / texelArea))));
    }
    clearTread(trails,mask);
    auto file = openOutput(output / "ground-cover.r8");
    file.write(reinterpret_cast<const char*>(mask.data()), static_cast<std::streamsize>(mask.size()));
    file.close();
  }
};

struct MossCoverAtlas : TerrainAtlasGrid {
  std::vector<std::uint8_t> mask;

  explicit MossCoverAtlas(int worldSizeM) : TerrainAtlasGrid(worldSizeM, 2),
      mask(static_cast<std::size_t>(size) * size) {}

  void add(std::uint32_t seed, Coord cell, const Surface& surface) {
    if (!surface.hasCliffPlanting) return;
    const int x0 = cell.x * kFineCellM, z0 = cell.z * kFineCellM;
    for (int z = 1; z < kFineCellM; z += 2) {
      for (int x = 1; x < kFineCellM; x += 2) {
        const auto face = surface.at(x, z);
        const double exposedRock = band(.04, .39, -face.planting) * band(.82, 1.85, face.slope());
        if (exposedRock == 0.0 || face.y <= kWaterM + 4.0) continue;
        const double wx = x0 + x, wz = z0 + z;
        // Longer variations across the cliff bind smaller patches into irregular runoff bands.
        const double drift = 3.8 * (noise(seed, wx, wz, 19.0, 273) - .5);
        const double seams = noise(seed, wx + drift + .04 * face.y, wz * .62, 7.2, 274);
        const double humidity = noise(seed, wx, wz, 24.0, 275);
        const double growth = band(.35, .72, .72 * seams + .28 * humidity);
        const double aboveWater = band(kWaterM + 4.0, kWaterM + 14.0, face.y);
        const double intensity = exposedRock * aboveWater * growth;
        const int col = (x0 + x - originM) / texelM, row = (z0 + z - originM) / texelM;
        auto& weight = mask[static_cast<std::size_t>(row) * size + col];
        weight = std::max(weight, static_cast<std::uint8_t>(std::lround(255.0 * intensity)));
      }
    }
  }

  void write(const fs::path& output) const {
    auto file = openOutput(output / "moss-cover.r8");
    file.write(reinterpret_cast<const char*>(mask.data()), static_cast<std::streamsize>(mask.size()));
    file.close();
  }
};

void buildHighlands(HighlandField& highlands, const Ravine& profile, int extent) {
  constexpr int step = HighlandField::supportStep;
  constexpr int perSide = kFineCellM / step;
  const TerrainEncoding stock;
  std::map<Coord, std::array<float, perSide * perSide>> heights;
  highlands.build(profile.seed, extent, [&](int x, int z) {
    const Coord cell{floorDivide(x, kFineCellM), floorDivide(z, kFineCellM)};
    const int originX = cell.x * kFineCellM, originZ = cell.z * kFineCellM;
    auto [it, inserted] = heights.try_emplace(cell);
    if (inserted) {
      const auto forms = profile.cellFormations(cell);
      for (int row = 0; row < perSide; row++) {
        for (int col = 0; col < perSide; col++) {
          const auto point = profile.sourceRelief(forms, originX + col * step, originZ + row * step);
          it->second[row * perSide + col] = static_cast<float>(stock.decode(stock.encode(point.height)));
        }
      }
    }
    return it->second[((z - originZ) / step) * perSide + (x - originX) / step];
  });
}

void generate(const fs::path& output, std::uint32_t seed, int sizeM, bool mediumFoliage, bool mediumGround,
              bool groundCover, bool slopeGround, bool bankThickets, bool cliffThickets, bool wallIvy, bool mossCliffs,
              bool skyline, bool skylineCanopy, bool escarpments, bool canopyStrata, bool ridgeVegetation,
              bool woodlandSuccession, bool karstOutcrops, bool fracturedOutcrops, bool insetShelves, bool branchValleys,
              bool highlandRidges, bool highlandBenches, bool regionalStrata, Trails* trails = nullptr, bool meadows = false) {
  if (fs::exists(output)) throw std::runtime_error("output directory already exists");
  HighlandField highlands;
  highlands.shelfBands = highlandBenches;
  const TerrainEncoding encoding{kTerrainMin, highlandRidges ? HighlandField::maximumM : kTerrainMax};
  Ravine profile{seed, escarpments, canopyStrata, ridgeVegetation, karstOutcrops, fracturedOutcrops, insetShelves,
                      branchValleys, encoding, highlandRidges ? &highlands : nullptr};
  profile.meadows = meadows;
  if (highlandRidges) {
    const int halo = regionalStrata ? kRegionalSupportHalo : 0;
    buildHighlands(highlands, profile, sizeM / 2 + halo);
  }
  std::map<Coord, double> strata;
  if (regionalStrata) {
    strata = buildRegionalStrata(profile, sizeM / 2);
    profile.regionalStrata = &strata;
  }
  const int radius = sizeM / (2 * kFineCellM);
  if (trails) {
    std::map<Coord,Surface> originals;
    trails->prepare([&](double x,double z) {
      const Coord cell{std::min(radius-1,int(std::floor(x/kFineCellM))),
                       std::min(radius-1,int(std::floor(z/kFineCellM)))};
      const auto [it, inserted] = originals.try_emplace(cell,profile,cell);
      return it->second.at(x-cell.x*kFineCellM,z-cell.z*kFineCellM).y;
    },encoding.metresPerCode(),kWaterM,sizeM/2);
    profile.trails = trails;
    // The water check sampled every 2 m vertex within the earthwork and its
    // guard area. Compare the actual R16 codes before publishing any cells.
    for (const auto& [cell,stock] : originals) {
      const Surface graded(profile,cell);
      for (int z=0; z<kGrid; ++z) for (int x=0; x<kGrid; ++x) {
        const int i = z*kGrid+x, codes = static_cast<int>(graded.height[i])-stock.height[i];
        if (codes) trails->recordEarthwork(cell.x*kFineCellM+x*kStep,cell.z*kFineCellM+z*kStep,
                                           codes*encoding.metresPerCode());
      }
    }
    trails->checkEarthwork();
  }
  if (!fs::create_directories(output)) throw std::runtime_error("output directory already exists");
  fs::create_directory(output / "cells");
  const HabitatField habitat(seed, (radius + kFinePerStand - 1) / kFinePerStand);
  std::optional<CliffRockLookup> cliffRocks;
  if (cliffThickets) cliffRocks.emplace(profile, habitat, radius);
  auto* shelfRocks = cliffRocks ? &*cliffRocks : nullptr;
  LayerCounts totals{};
  std::optional<GroundCoverAtlas> cover;
  if (groundCover) cover.emplace(sizeM);
  std::optional<MossCoverAtlas> moss;
  if (mossCliffs) moss.emplace(sizeM);
  std::vector<std::string> manifestCells;
  std::vector<std::string> manifestPages;
  const bool useHorizon = sizeM > 512;
  const auto topology = useHorizon ? makeHorizonTopology() : HorizonTopology{};
  // Align pages on the signed world grid. Keeping one output page open bounds exporter memory.
  const int pageCells = useHorizon ? kFinePerStand : 1;
  const int firstPage = floorDivide(-radius, pageCells);
  const int lastPage = floorDivide(radius - 1, pageCells);
  std::uint64_t horizonTotal = 0, understoryTotal = 0, ledgeTotal = 0, groundTotal = 0;
  if (useHorizon) fs::create_directory(output / "horizon");
  for (int pageZ = firstPage; pageZ <= lastPage; ++pageZ) {
    for (int pageX = firstPage; pageX <= lastPage; ++pageX) {
      const int minX = std::max(-radius, pageX * pageCells);
      const int minZ = std::max(-radius, pageZ * pageCells);
      const int maxX = std::min(radius, (pageX + 1) * pageCells);
      const int maxZ = std::min(radius, (pageZ + 1) * pageCells);
      std::optional<Woodland> woodland;
      if (woodlandSuccession) woodland.emplace(profile,habitat,radius,minX,minZ,maxX,maxZ);
      std::ofstream page;
      if (useHorizon) {
        const auto filename = "horizon/" + std::to_string(pageX) + "_" + std::to_string(pageZ) + ".bin";
        page = openOutput(output / filename);
        page.write("G3H1", 4);
        writeUnsigned(page, (maxX - minX) * (maxZ - minZ), 4);
        std::ostringstream entry;
        entry << "      {\"x\":" << pageX << ",\"z\":" << pageZ << ",\"data\":\"" << filename << "\"}";
        manifestPages.push_back(entry.str());
      }
      for (int z = minZ; z < maxZ; ++z) {
        for (int x = minX; x < maxX; ++x) {
          const Coord cell{x, z};
          RaisedSamples raised;
          const Surface surface(profile, cell, karstOutcrops ? &raised : nullptr);
          if (moss) moss->add(seed, cell, surface);
          const auto* upland = woodland && (x < -1 || x > 0) ? &*woodland : nullptr;
          PackCell objects = scatter(profile, habitat, cell, surface, bankThickets, shelfRocks, wallIvy, upland);
          // The stock horizon cards can extend beyond their root cell. Include
          // their largest footprint when selecting cells for the clearance pass.
          const Trails* localTrails = trails && trails->nearCell((x+.5)*kFineCellM,(z+.5)*kFineCellM,
                                                                  kFineCellM+64) ? trails : nullptr;
          if (localTrails) clearTrailDetail(*localTrails,cell,objects);
          if (cover) cover->add(cell, objects.detail);
          std::vector<float> coverageScales;
          if (canopyStrata) {
            // The untrimmed scales estimate the stand footprint. Actual medium
            // crown heights govern the horizon top after the height cap.
            if (useHorizon) {
              coverageScales.reserve(objects.proxy.size());
              for (const auto& crown : objects.proxy) coverageScales.push_back(crown.scale);
            }
            limitMediumCrownHeight(objects);
          }
          auto crowns = useHorizon ? horizonCrowns(surface, objects.proxy, coverageScales,
              karstOutcrops ? &objects.detail : nullptr, fracturedOutcrops, insetShelves) : std::vector<Instance>{};
          clearTrailBatch(localTrails,cell,crowns);
          std::vector<unsigned> refinement;
          if (mediumFoliage) {
            if (!canopyStrata) limitMediumCrownHeight(objects);
            addMediumLedges(objects);
            clearTrailBatch(localTrails,cell,objects.proxy,objects.counts[6]);
            ledgeTotal += objects.proxy.size() - objects.counts[6];
            MediumGround ground(surface, objects.proxy);
            if (karstOutcrops) refinement = ground.refineOutcrops(profile, cell, raised);
            const auto count = objects.proxy.size();
            addMediumUnderstory(surface, ground, objects, seed, cell, upland != nullptr);
            if (bankThickets) addMediumBankShrubs(ground, objects, cell, shelfRocks);
            clearTrailBatch(localTrails,cell,objects.proxy,count);
            understoryTotal += objects.proxy.size() - count;
            if (wallIvy) {
              const auto prior = objects.proxy.size();
              addMediumWallIvy(ground, objects);
              clearTrailBatch(localTrails,cell,objects.proxy,prior);
              ledgeTotal += objects.proxy.size() - prior;
            }
            if (mediumGround) {
              const auto prior = objects.proxy.size();
              addMediumGround(ground, objects, seed, cell, slopeGround);
              clearTrailBatch(localTrails,cell,objects.proxy,prior);
              groundTotal += objects.proxy.size() - prior;
            }
            if (highlandBenches) {
              const auto* tile = highlands.tile(cell);
              if (tile && !tile->unbenchedLift.empty()) seatBenchCards(*tile, ground, objects.proxy);
              // Bench seating only rotates crown yaw. The circular clearance
              // bound already covers every yaw, so the canopy count stays valid.
            }
          }
          const auto name = "cells/" + std::to_string(x) + "_" + std::to_string(z);
          auto height = openOutput(output / (name + ".r16"));
          for (const auto value : surface.height) writeUnsigned(height, value, 2);
          height.close();
          writeInstances(output / (name + ".instances"), objects.detail);
          writeInstances(output / (name + ".proxy"), objects.proxy);
          for (std::size_t i = 0; i < totals.size(); ++i) totals[i] += objects.counts[i];
          std::ostringstream entry;
          entry << "    {\"x\":" << x << ",\"z\":" << z << ",\"height\":\"" << name
                << ".r16\",\"objects\":\"" << name << ".instances\",\"proxy\":\"" << name << ".proxy\",\"counts\":";
          writeCounts(entry, objects.counts);
          if (!refinement.empty()) {
            entry << ",\"mediumRefinement\":[";
            for (std::size_t i = 0; i < refinement.size(); ++i) entry << (i ? "," : "") << refinement[i];
            entry << ']';
          }
          entry << '}';
          manifestCells.push_back(entry.str());
          if (!useHorizon) continue;
          writeUnsigned(page, static_cast<std::uint32_t>(x), 4);
          writeUnsigned(page, static_cast<std::uint32_t>(z), 4);
          writeUnsigned(page, static_cast<std::uint32_t>(crowns.size()), 4);
          for (const auto at : topology.vertices) writeUnsigned(page, surface.height[at.z * kGrid + at.x], 2);
          for (const auto& crown : crowns) writeInstance(page, crown);
          horizonTotal += crowns.size();
        }
      }
      if (useHorizon) page.close();
    }
  }
  if (cover) cover->write(output,trails);
  if (moss) { moss->clearTread(trails,moss->mask); moss->write(output); }
  const auto skylineStands = skyline && useHorizon
    ? writeSkyline(output, radius, karstOutcrops, skylineCanopy ? topology.vertices.size() : 0, profile.terrain,trails)
    : 0;
  auto manifest = openOutput(output / "world.json");
  manifest << "{\n  \"format\":\"gam3-ravine-v1\",\n  \"seed\":" << seed << ",\n  \"sizeM\":" << sizeM
           << ",\n  \"cellSizeM\":" << kFineCellM << ",\n  \"heightGridSize\":" << kGrid
           << ",\n  \"terrainMinM\":";
  const auto manifestPrecision = manifest.precision(std::numeric_limits<double>::max_digits10);
  manifest << profile.terrain.minM << ",\n  \"terrainMaxM\":" << profile.terrain.maxM;
  manifest.precision(manifestPrecision);
  manifest << ",\n  \"waterM\":" << kWaterM << ",\n  \"palette\":[\"canopy\",\"subcanopy\",\"shrub\",\"ground\",\"rock\",\"vine\",\"canopy-proxy\"],\n  \"counts\":";
  writeCounts(manifest, totals);
  if (trails) {
    const auto precision = manifest.precision(std::numeric_limits<double>::max_digits10);
    manifest << ",\n  \"trails\":{\"version\":1,\"paths\":[";
    for (std::size_t i=0; i<trails->paths.size(); ++i) {
      const auto& path = trails->paths[i];
      manifest << (i ? "," : "") << "{\"id\":\"" << path.id << "\",\"widthM\":" << path.width
               << ",\"maxGrade\":" << path.grade << ",\"cutM\":" << path.cut << ",\"fillM\":" << path.fill;
      if (path.cutLimit >= 0) manifest << ",\"maxCutM\":" << path.cutLimit;
      if (path.fillLimit >= 0) manifest << ",\"maxFillM\":" << path.fillLimit;
      manifest << ",\"waypointsM\":[";
      for (std::size_t j=0; j<path.points.size(); ++j)
        manifest << (j ? "," : "") << '[' << path.points[j].x << ',' << path.points[j].z << ']';
      manifest << "]}";
    }
    manifest << "]}";
    manifest.precision(precision);
  }
  if (mediumFoliage) manifest << ",\n  \"mediumTerrain\":\"adaptive-v1\"";
  if (mediumGround) manifest << ",\n  \"mediumGround\":\"" << (slopeGround ? "slope-v2" : "clumps-v1") << '"';
  if (bankThickets) manifest << ",\n  \"shrubVariants\":\"bank-v1\"";
  if (cliffThickets) manifest << ",\n  \"bankShrubSplitM\":" << kWaterM + 12.0;
  if (wallIvy) manifest << ",\n  \"vineVariants\":\"ivy-v1\"";
  if (escarpments) manifest << ",\n  \"relief\":\"escarpments-v2\"";
  if (branchValleys) manifest << ",\n  \"branchValleys\":\"incised-v1\"";
  if (regionalStrata) manifest << ",\n  \"regionalStrata\":\"belted-v1\"";
  if (highlandRidges) manifest << ",\n  \"highlandRidges\":\"supported-v1\"";
  if (highlandBenches) manifest << ",\n  \"highlandBenches\":\"shelves-v1\"";
  if (canopyStrata) manifest << ",\n  \"canopyProfile\":\"strata-v1\"";
  if (insetShelves) manifest << ",\n  \"karstShelves\":\"inset-v1\"";
  if (fracturedOutcrops) manifest << ",\n  \"karstFractures\":\"joints-v1\"";
  if (karstOutcrops) manifest << ",\n  \"karstProfile\":\"outcrops-v1\"";
  if (ridgeVegetation) manifest << ",\n  \"ridgeVegetation\":\"strata-v1\"";
  if (woodlandSuccession) manifest << ",\n  \"woodlandSuccession\":\"woodland-v1\"";
  if (meadows) manifest << ",\n  \"meadows\":\"glades-v1\"";
  if (cover) cover->describe(manifest, "groundCover", "ground-cover.r8");
  if (moss) moss->describe(manifest, "mossCover", "moss-cover.r8");
  if (skyline && useHorizon) manifest << ",\n  \"skyline\":{\"data\":\"skyline.bin\"}";
  manifest << ",\n  \"views\":[";
  const auto cameraGround = [&](double x, double z) {
    const auto towers = profile.buttresses(x - 3.0, z - 3.0, x + 3.0, z + 3.0);
    const auto crags = profile.crags(x - 3.0, z - 3.0, x + 3.0, z + 3.0);
    const auto ridges = profile.ridges(x - 7.0, z - 7.0, x + 7.0, z + 7.0);
    const auto spires = profile.outcrops(x, z, x, z);
    const double original = profile.inciseValleys(profile.relief(x, z, towers, crags, ridges, true, spires), x, z).height +
           (profile.highlands ? profile.highlands->at(x, z) : 0.0);
    return trails ? trails->ground(x,z,original) : original;
  };
  const auto view = [&](std::string_view name, double x, double z, double eyeOffset, double tx, double tz, double ty) {
    manifest << "{\"name\":\"" << name << "\",\"eye\":[" << x << ',' << std::max(kWaterM, cameraGround(x, z)) + eyeOffset << ',' << z
             << "],\"target\":[" << tx << ',' << cameraGround(tx, tz) + ty << ',' << tz << "]}";
  };
  view("Creek and understory", profile.channel(-61), -61, 3.1, profile.channel(27), 27, 16);
  manifest << ',';
  view("Rock ledge", profile.channel(-24) + 46, -24, 35, profile.channel(72) - 63, 72, 12);
  manifest << ',';
  view("Ravine overlook", profile.channel(-184) + 76, -184, 56, profile.channel(70), 70, 36);
  if (useHorizon) {
    manifest << ',';
    view("Horizon ridge", profile.channel(-sizeM * .30) + sizeM * .10, -sizeM * .30, 120,
         profile.channel(sizeM * .26), sizeM * .26, 74);
    manifest << ',';
    view("Horizon along the creek", profile.channel(-sizeM * .30) + std::min(102.0, sizeM * .10), -sizeM * .30, 59,
         profile.channel(sizeM * .26), sizeM * .26, 58.6);
  }
  const double creek = profile.channel(-61);
  manifest << ",{\"name\":\"Creek trunk and crown\",\"eye\":[" << creek << ',' << kWaterM + 3.6
           << ",-61],\"target\":[" << creek + 9.3682 << ',' << kWaterM + 9.0 << ",-57.64]}";
  const auto reviewCrags = profile.crags(-96.0, 0.0, 96.0, kCragSpacing * 0.5);
  const auto cliff = std::find_if(reviewCrags.begin(), reviewCrags.end(),
                                  [](const Crag& crag) { return crag.side < 0 && crag.z > 0.0; });
  if (cliff != reviewCrags.end()) {
    const double eyeZ = cliff->z - 39.0;
    manifest << ',';
    view("Cliff face and shelves", profile.channel(eyeZ) + 17.0, eyeZ, 34.0,
         cliff->x - 4.0, cliff->z, -10.0);
  }
  if (karstOutcrops) {
    const double edge = sizeM * .5 - 16.0;
    const double search = std::min(960.0, edge);
    const auto landmarks = profile.outcrops(-search, -search, search, search);
    const Outcrop* hero = nullptr;
    double best = -std::numeric_limits<double>::infinity();
    for (const auto& peak : landmarks) {
      if (std::max(std::abs(peak.x), std::abs(peak.z)) > search ||
          std::abs(peak.x - profile.channel(peak.z)) < 168.0) continue;
      const double rise = cameraGround(peak.x, peak.z) - peak.bedding;
      if (rise < 35.0) continue;
      const auto companions = std::count_if(landmarks.begin(), landmarks.end(), [&](const Outcrop& other) {
        return &other != &peak && std::hypot(peak.x - other.x, peak.z - other.z) < 90.0;
      });
      const double score = 72.0 * std::min<std::ptrdiff_t>(2, companions) + .38 * rise -
                           std::hypot(peak.x, peak.z);
      if (score > best) { hero = &peak; best = score; }
    }
    if (hero) {
      double eyeX = 0.0, eyeZ = 0.0;
      best = -std::numeric_limits<double>::infinity();
      const double summit = cameraGround(hero->x, hero->z);
      const double targetY = summit - .27 * hero->height;
      constexpr double eyeHeight = 18.0;
      for (int i = 0; i < 16; ++i) {
        const double angle = i * kTau / 16.0;
        const double dx = std::cos(angle), dz = std::sin(angle);
        const double x = hero->x + 118.0 * dx, z = hero->z + 118.0 * dz;
        if (std::max(std::abs(x), std::abs(z)) > edge) continue;
        const double y = cameraGround(x, z) + eyeHeight;
        double clearance = 24.0;
        for (int j = 1; j <= 4; ++j) {
          const double t = j / 5.0;
          clearance = std::min(clearance, between(y, targetY, t) -
              cameraGround(between(x, hero->x, t), between(z, hero->z, t)));
        }
        const double side = std::abs(dx * hero->sn - dz * hero->cs);
        const double score = clearance + 16.0 * side - .35 * std::abs(targetY - y - 38.0) - 8.0 * profile.cover(x, z);
        if (score > best) { best = score; eyeX = x; eyeZ = z; }
      }
      if (std::isfinite(best)) {
        manifest << ',';
        view("Karst pillars and planted shelves", eyeX, eyeZ, eyeHeight, hero->x, hero->z, targetY - summit);
      }
    }
  }
  manifest << "],\n  \"cells\":[\n";
  for (std::size_t index = 0; index < manifestCells.size(); ++index) {
    manifest << manifestCells[index] << (index + 1 == manifestCells.size() ? "\n" : ",\n");
  }
  manifest << "  ]";
  if (useHorizon) {
    manifest << ",\n  \"horizon\":{\n    \"pageCells\":" << pageCells << ",\n    \"vertices\":[";
    for (std::size_t i = 0; i < topology.vertices.size(); ++i) {
      const auto at = topology.vertices[i];
      manifest << (i == 0 ? "" : ",") << '[' << at.x * kStep << ',' << at.z * kStep << ']';
    }
    manifest << "],\n    \"indices\":[";
    for (std::size_t i = 0; i < topology.indices.size(); ++i) {
      manifest << (i == 0 ? "" : ",") << topology.indices[i];
    }
    manifest << "],\n    \"pages\":[\n";
    for (std::size_t i = 0; i < manifestPages.size(); ++i) {
      manifest << manifestPages[i] << (i + 1 == manifestPages.size() ? "\n" : ",\n");
    }
    manifest << "    ]\n  }";
  }
  manifest << "\n}\n";
  manifest.close();
  const auto fine = std::accumulate(totals.begin(), totals.begin() + 6, std::uint64_t{0});
  std::cout << "GAM3RAVINE: " << manifestCells.size() << " cells, " << fine << " detailed instances, "
            << totals[6] + understoryTotal + ledgeTotal + groundTotal << " coarse instances, ";
  if (mediumFoliage) std::cout << understoryTotal << " medium understory and " << ledgeTotal << " cliff instances, ";
  if (mediumGround) std::cout << groundTotal << " medium ground clumps, ";
  if (useHorizon) std::cout << manifestPages.size() << " horizon pages, " << horizonTotal << " horizon crowns, ";
  if (skylineCanopy && useHorizon) std::cout << skylineStands << " skyline stands, ";
  std::cout << (output / "world.json") << '\n';
}

template <typename Value>
Value number(std::string_view text) {
  Value value{};
  const auto parsed = std::from_chars(text.data(), text.data() + text.size(), value);
  if (parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size()) throw std::invalid_argument("invalid integer");
  return value;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    constexpr auto usage = "usage: ravine NEW_DIRECTORY [--seed N] [--size-m N] [--medium-foliage] [--medium-ground] [--ground-cover] [--slope-ground] [--bank-thickets] [--cliff-thickets] [--wall-ivy] [--moss-cliffs] [--skyline] [--skyline-canopy] [--escarpments] [--canopy-strata] [--ridge-vegetation] [--woodland-succession] [--karst-outcrops] [--fractured-outcrops] [--inset-shelves] [--branch-valleys] [--highland-ridges] [--highland-benches] [--regional-strata] [--meadows]";
    if (argc < 2) throw std::invalid_argument(usage);
    std::uint32_t seed = 42;
    int sizeM = 512;
    std::string trailFile;
    bool mediumFoliage = false, mediumGround = false, groundCover = false, slopeGround = false, bankThickets = false;
    bool cliffThickets = false, wallIvy = false, mossCliffs = false, skyline = false, escarpments = false, canopyStrata = false;
    bool skylineCanopy = false;
    bool meadows = false;
    bool ridgeVegetation = false, woodlandSuccession = false, karstOutcrops = false, fracturedOutcrops = false, insetShelves = false;
    bool branchValleys = false, highlandRidges = false, highlandBenches = false, regionalStrata = false;
    for (int i = 2; i < argc; ++i) {
      const std::string_view flag(argv[i]);
      if (flag == "--medium-foliage") {
        mediumFoliage = true;
        continue;
      }
      if (flag == "--medium-ground") {
        mediumGround = true;
        continue;
      }
      if (flag == "--ground-cover") {
        groundCover = true;
        continue;
      }
      if (flag == "--slope-ground") {
        slopeGround = true;
        continue;
      }
      if (flag == "--bank-thickets") {
        bankThickets = true;
        continue;
      }
      if (flag == "--cliff-thickets") {
        cliffThickets = true;
        continue;
      }
      if (flag == "--wall-ivy") {
        wallIvy = true;
        continue;
      }
      if (flag == "--moss-cliffs") {
        mossCliffs = true;
        continue;
      }
      if (flag == "--skyline") {
        skyline = true;
        continue;
      }
      if (flag == "--skyline-canopy") {
        skylineCanopy = true;
        continue;
      }
      if (flag == "--escarpments") {
        escarpments = true;
        continue;
      }
      if (flag == "--branch-valleys") {
        branchValleys = true;
        continue;
      }
      if (flag == "--highland-ridges") {
        highlandRidges = true;
        continue;
      }
      if (flag == "--regional-strata") {
        regionalStrata = true;
        continue;
      }
      if (flag == "--highland-benches") {
        highlandBenches = true;
        continue;
      }
      if (flag == "--canopy-strata") {
        canopyStrata = true;
        continue;
      }
      if (flag == "--inset-shelves") {
        insetShelves = true;
        continue;
      }
      if (flag == "--fractured-outcrops") {
        fracturedOutcrops = true;
        continue;
      }
      if (flag == "--karst-outcrops") {
        karstOutcrops = true;
        continue;
      }
      if (flag == "--ridge-vegetation") {
        ridgeVegetation = true;
        continue;
      }
      if (flag == "--meadows") {
        meadows = true;
        continue;
      }
      if (flag == "--woodland-succession") {
        woodlandSuccession = true;
        continue;
      }
      if (i + 1 >= argc) throw std::invalid_argument(usage);
      if (flag == "--seed") seed = number<std::uint32_t>(argv[++i]);
      else if (flag == "--size-m") sizeM = number<int>(argv[++i]);
      else if (flag == "--trail-file") trailFile = argv[++i];
      else throw std::invalid_argument(usage);
    }
    if (sizeM < 512 || sizeM % (2 * kFineCellM) != 0 || sizeM > std::numeric_limits<int>::max() / 100) {
      throw std::invalid_argument("size-m must be a multiple of 256 from 512 in signed centimetre range");
    }
    highlandRidges |= highlandBenches;
    fracturedOutcrops |= insetShelves;
    karstOutcrops |= fracturedOutcrops;
    ridgeVegetation |= karstOutcrops;
    escarpments |= ridgeVegetation || regionalStrata;
    skyline |= skylineCanopy;
    mossCliffs |= skyline || ridgeVegetation;
    wallIvy |= mossCliffs;
    cliffThickets |= wallIvy;
    bankThickets |= cliffThickets;
    slopeGround |= bankThickets;
    groundCover |= slopeGround;
    mediumGround |= groundCover;
    mediumFoliage |= mediumGround || woodlandSuccession;
    std::optional<Trails> trails;
    if (!trailFile.empty()) trails = Trails::read(trailFile,sizeM/2);
    generate(argv[1], seed, sizeM, mediumFoliage, mediumGround, groundCover, slopeGround, bankThickets, cliffThickets,
             wallIvy, mossCliffs, skyline, skylineCanopy, escarpments, canopyStrata, ridgeVegetation,
             woodlandSuccession, karstOutcrops, fracturedOutcrops, insetShelves, branchValleys, highlandRidges, highlandBenches, regionalStrata,
             trails ? &*trails : nullptr, meadows);
  } catch (const std::exception& error) {
    std::cerr << "GAM3RAVINE: failed: " << error.what() << '\n';
    return 1;
  }
  return 0;
}
