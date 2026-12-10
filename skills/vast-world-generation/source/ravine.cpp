#include "placement.hpp"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <numeric>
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
constexpr double kTerrainMax = 192.0;
constexpr double kWaterM = -0.8;
constexpr double kTau = 6.283185307179586;
constexpr double kStep = static_cast<double>(kFineCellM) / (kGrid - 1);
using LayerCounts = std::array<std::uint64_t, 7>;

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

struct Ravine {
  std::uint32_t seed;

  double channel(double z) const {
    return 76.0 * (noise(seed, 74.0, z, 206.0, 22) - 0.5) +
           30.0 * (noise(seed, -32.0, z, 81.0, 23) - 0.5);
  }

  double relief(double x, double z) const {
    const double across = x - channel(z);
    const double distance = std::abs(across);
    const double bank = across < 0.0 ? -49.0 : 49.0;
    const double bend = noise(seed, bank, z, 82.0, 32);
    const double ledge = distance + (noise(seed, x, z, 43.0, 21) - 0.5) * 23.0;
    const double roughness = 2.6 * noise(seed, x, z, 9.0, 27) + 4.7 * noise(seed, x, z, 27.0, 26);
    const double bluffStart = between(24.0, 39.0, bend);
    const double bluff = band(bluffStart, bluffStart + 22.0, ledge) * (24.0 + noise(seed, x, z, 102.0, 24) * 30.0);
    const double wallStart = between(49.0, 76.0, noise(seed, bank, z, 142.0, 30));
    const double wall = band(wallStart, wallStart + 25.0, ledge) * (18.0 + noise(seed, x, z, 122.0, 25) * 39.0);
    const double ridge = band(89.0, 213.0, ledge) * (18.0 + noise(seed, x, z, 210.0, 28) * 52.0);
    const double pillars = band(24.0, 44.0, ledge) * band(0.66, 0.93, noise(seed, x, z, 62.0, 33)) * 39.0;
    // Alternate undercut banks with shallow gravel bars while keeping a connected low channel.
    const double toe = between(0.9, 4.6, noise(seed, bank, z, 64.0, 38));
    const double bar = between(7.0, 14.0, bend);
    const double bed = between(-3.6, 3.6, band(toe, bar, distance)) +
                       (noise(seed, x, z, 9.0, 39) - 0.5) * 1.3 * band(0.0, 6.0, distance);
    return std::clamp(bed + bluff + wall + ridge + pillars + roughness * band(10.0, 24.0, distance),
                      kTerrainMin, kTerrainMax);
  }

  double slope(double x, double z) const {
    const double dx = (relief(x + 1.0, z) - relief(x - 1.0, z)) * 0.5;
    const double dz = (relief(x, z + 1.0) - relief(x, z - 1.0)) * 0.5;
    return std::sqrt(dx * dx + dz * dz);
  }

  double cover(double x, double z) const {
    const double grove = noise(seed, x, z, 51.0, 36);
    const double broad = noise(seed, x, z, 108.0, 37);
    // Keep sunlit gaps in the canopy while filling most sheltered banks and shelves.
    return band(0.21, 0.54, grove * 0.6 + broad * 0.4);
  }
};

struct Surface {
  std::array<std::uint16_t, kGrid * kGrid> height{};

  Surface(const Ravine& profile, Coord cell) {
    for (int z = 0; z < kGrid; ++z) {
      for (int x = 0; x < kGrid; ++x) {
        const double y = profile.relief(cell.x * kFineCellM + x * kStep, cell.z * kFineCellM + z * kStep);
        height[z * kGrid + x] = static_cast<std::uint16_t>(std::lround((y - kTerrainMin) * 65535.0 / (kTerrainMax - kTerrainMin)));
      }
    }
  }

  double at(double x, double z) const {
    const double u = std::clamp(x / kStep, 0.0, static_cast<double>(kGrid - 1));
    const double v = std::clamp(z / kStep, 0.0, static_cast<double>(kGrid - 1));
    const int col = std::min(static_cast<int>(u), kGrid - 2);
    const int row = std::min(static_cast<int>(v), kGrid - 2);
    const double fx = u - col;
    const double fz = v - row;
    const double a = height[row * kGrid + col];
    const double b = height[row * kGrid + col + 1];
    const double c = height[(row + 1) * kGrid + col];
    const double d = height[(row + 1) * kGrid + col + 1];
    const double sample = fx + fz <= 1.0 ? a + (b - a) * fx + (c - a) * fz :
                          d + (c - d) * (1.0 - fx) + (b - d) * (1.0 - fz);
    return kTerrainMin + sample * (kTerrainMax - kTerrainMin) / 65535.0;
  }
};

struct Instance {
  float x;
  float y;
  float z;
  float yaw;
  float scale;
  std::uint32_t palette;
};

struct PackCell {
  std::vector<Instance> detail;
  std::vector<Instance> proxy;
  LayerCounts counts{};
};

PackCell scatter(const Ravine& profile, const HabitatField& habitat, Coord cell, const Surface& surface) {
  PackCell data;
  constexpr int groupSide = kFineCellM / 16;
  std::array<std::vector<Instance>, groupSide * groupSide> crownGroups;
  const double originX = cell.x * kFineCellM;
  const double originZ = cell.z * kFineCellM;

  auto add = [&](std::uint32_t palette, Coord key, double x, double z, double scale, double offset) {
    const double localX = x - originX;
    const double localZ = z - originZ;
    const Instance value{static_cast<float>(localX), static_cast<float>(surface.at(localX, localZ) + offset),
                         static_cast<float>(localZ), static_cast<float>(unit(profile.seed, key, 61) * kTau),
                         static_cast<float>(scale), palette};
    data.detail.push_back(value);
    ++data.counts[palette];
    if (palette == 0) {
      const int ix = static_cast<int>(localX) / 16;
      const int iz = static_cast<int>(localZ) / 16;
      crownGroups[iz * groupSide + ix].push_back(value);
    }
  };

  // Reuse stable, seam-safe four-metre anchors. Bank and canopy rules set the ravine's own population.
  for (int iz = 0; iz < kSlotsPerCell; ++iz) {
    for (int ix = 0; ix < kSlotsPerCell; ++ix) {
      const Coord key{cell.x * kSlotsPerCell + ix, cell.z * kSlotsPerCell + iz};
      const auto candidate = candidateAt(profile.seed, habitat, key);
      const double x = candidate.positionCm.x / 100.0;
      const double z = candidate.positionCm.z / 100.0;
      const double dist = std::abs(x - profile.channel(z));
      const double grade = profile.slope(x, z);
      const double cover = profile.cover(x, z);
      const double forestBias = candidate.habitat == Habitat::Forest ? 1.0 : 0.80;
      const double a = unit(profile.seed, key, 45);
      const double b = unit(profile.seed, key, 46);
      if (dist > 7.0 && surface.at(x - originX, z - originZ) > kWaterM + 0.45 &&
          grade < 1.18 && a < (0.05 + 0.59 * cover) * forestBias) {
        add(0, key, x, z, between(0.65, 1.8, b), -0.14);
      }
      if (dist > 6.5 && grade < 1.37 && (candidate.priority % 1024U) / 1024.0 < 0.17 + 0.45 * cover) {
        const double sx = originX + ix * 4 + between(0.3, 3.7, unit(profile.seed, key, 47));
        const double sz = originZ + iz * 4 + between(0.3, 3.7, unit(profile.seed, key, 48));
        if (surface.at(sx - originX, sz - originZ) > kWaterM + 0.25 && profile.slope(sx, sz) < 1.58) {
          add(1, key, sx, sz, between(0.46, 1.45, a), -0.08);
        }
      }
      const double rockGroup = noise(profile.seed, x, z, 19.0, 63);
      if ((grade > 0.9 && a < 0.19 + 0.49 * rockGroup) || (dist < 12.0 && a < 0.08) || a < 0.012) {
        const double scale = between(0.20, grade > 1.4 ? 2.45 : 1.05, b);
        const double burial = 6.0 * scale * between(0.19, 0.40, band(0.6, 1.8, grade));
        add(4, key, x, z, scale, -burial);
        if (grade > 1.0 && cover > 0.44 && b < 0.62) {
          add(5, key, x, z, between(0.6, 2.4, cover), 0.08);
        }
      }
    }
  }

  // Two nested ground-cover lattices. Slopes and the wet channel reject implausible tufts.
  for (int iz = 0; iz < kFineCellM; ++iz) {
    for (int ix = 0; ix < kFineCellM; ++ix) {
      const Coord key{cell.x * kFineCellM + ix, cell.z * kFineCellM + iz};
      const double a = unit(profile.seed, key, 51);
      const double x = originX + ix + between(0.04, 0.96, unit(profile.seed, key, 52));
      const double z = originZ + iz + between(0.04, 0.96, unit(profile.seed, key, 53));
      const double wetHeight = surface.at(x - originX, z - originZ) - kWaterM;
      if (wetHeight < 0.08) continue;
      const double grade = profile.slope(x, z);
      const double cover = profile.cover(x, z);
      const double dampBank = band(0.08, 0.7, wetHeight) * (1.0 - band(3.5, 8.0, wetHeight));
      const double thicket = noise(profile.seed, x, z, 8.5, 62);
      if (grade < 1.43 + 0.25 * dampBank && a < 0.12 + cover * 0.50 + thicket * 0.26 + dampBank * 0.29) {
        add(3, key, x, z, between(0.54, 1.55 + 0.65 * dampBank, unit(profile.seed, key, 55)), -0.035);
      }
      if (grade < 1.35 + 0.28 * dampBank && a > 0.96 - cover * 0.13 - thicket * 0.08 - dampBank * 0.24 &&
          ix % 2 == 0 && iz % 2 == 0) {
        add(2, key, x, z, between(0.54, 1.78 + 0.55 * dampBank, unit(profile.seed, key, 56)), -0.05);
      }
    }
  }

  for (const auto& group : crownGroups) {
    if (group.empty()) continue;
    const auto& top = *std::max_element(group.begin(), group.end(), [](const Instance& a, const Instance& b) {
      return a.y + 12.0F * a.scale < b.y + 12.0F * b.scale;
    });
    double x = 0.0;
    double z = 0.0;
    for (const auto& instance : group) {
      x += instance.x;
      z += instance.z;
    }
    x /= static_cast<double>(group.size());
    z /= static_cast<double>(group.size());
    // Each 16 m cluster is independently owned by this tile for exact fine/proxy handoff.
    data.proxy.push_back({static_cast<float>(x), static_cast<float>(surface.at(x, z)), static_cast<float>(z),
                          top.yaw, std::clamp(top.scale * static_cast<float>(std::sqrt(group.size())), 0.45F, 2.6F), 6});
    ++data.counts[6];
  }
  return data;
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

void writeInstances(const fs::path& file, const std::vector<Instance>& source) {
  auto output = openOutput(file);
  for (const auto& instance : source) {
    for (float value : {instance.x, instance.y, instance.z, instance.yaw, instance.scale}) writeFloat(output, value);
    writeUnsigned(output, instance.palette, 4);
  }
  output.close();
}

void writeCounts(std::ostream& output, const LayerCounts& counts) {
  output << '[';
  for (std::size_t i = 0; i < counts.size(); ++i) output << (i == 0 ? "" : ",") << counts[i];
  output << ']';
}

void generate(const fs::path& output, std::uint32_t seed, int sizeM) {
  if (!fs::create_directories(output)) throw std::runtime_error("output directory already exists");
  fs::create_directory(output / "cells");
  const Ravine profile{seed};
  const int radius = sizeM / (2 * kFineCellM);
  const HabitatField habitat(seed, (radius + kFinePerStand - 1) / kFinePerStand);
  LayerCounts totals{};
  std::vector<std::string> manifestCells;
  for (int z = -radius; z < radius; ++z) {
    for (int x = -radius; x < radius; ++x) {
      const Coord cell{x, z};
      const Surface surface(profile, cell);
      const PackCell objects = scatter(profile, habitat, cell, surface);
      const auto name = std::string("cells/") + std::to_string(x) + "_" + std::to_string(z);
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
      entry << '}';
      manifestCells.push_back(entry.str());
    }
  }
  auto manifest = openOutput(output / "world.json");
  manifest << "{\n  \"format\":\"gam3-ravine-v1\",\n  \"seed\":" << seed << ",\n  \"sizeM\":" << sizeM
           << ",\n  \"cellSizeM\":" << kFineCellM << ",\n  \"heightGridSize\":" << kGrid
           << ",\n  \"terrainMinM\":" << kTerrainMin << ",\n  \"terrainMaxM\":" << kTerrainMax
           << ",\n  \"waterM\":" << kWaterM << ",\n  \"palette\":[\"canopy\",\"subcanopy\",\"shrub\",\"ground\",\"rock\",\"vine\",\"canopy-proxy\"],\n  \"counts\":";
  writeCounts(manifest, totals);
  manifest << ",\n  \"views\":[";
  const auto view = [&](std::string_view name, double x, double z, double eyeOffset, double tx, double tz, double ty) {
    manifest << "{\"name\":\"" << name << "\",\"eye\":[" << x << ',' << std::max(kWaterM, profile.relief(x, z)) + eyeOffset << ',' << z
             << "],\"target\":[" << tx << ',' << profile.relief(tx, tz) + ty << ',' << tz << "]}";
  };
  view("Creek and understory", profile.channel(-61), -61, 3.1, profile.channel(27), 27, 16);
  manifest << ',';
  view("Rock ledge", profile.channel(-24) + 50, -24, 23.3, profile.channel(72) - 63, 72, 12);
  manifest << ',';
  view("Ravine overlook", profile.channel(-184) + 76, -184, 56, profile.channel(70), 70, 36);
  manifest << "],\n  \"cells\":[\n";
  for (std::size_t index = 0; index < manifestCells.size(); ++index) {
    manifest << manifestCells[index] << (index + 1 == manifestCells.size() ? "\n" : ",\n");
  }
  manifest << "  ]\n}\n";
  manifest.close();
  const auto fine = std::accumulate(totals.begin(), totals.begin() + 6, std::uint64_t{0});
  std::cout << "GAM3RAVINE: " << manifestCells.size() << " cells, " << fine << " detailed instances, "
            << totals[6] << " coarse instances, " << (output / "world.json") << '\n';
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
    constexpr auto usage = "usage: ravine NEW_DIRECTORY [--seed N] [--size-m N]";
    if (argc < 2) throw std::invalid_argument(usage);
    std::uint32_t seed = 42;
    int sizeM = 512;
    for (int i = 2; i < argc; ++i) {
      const std::string_view flag(argv[i]);
      if (i + 1 >= argc) throw std::invalid_argument(usage);
      if (flag == "--seed") seed = number<std::uint32_t>(argv[++i]);
      else if (flag == "--size-m") sizeM = number<int>(argv[++i]);
      else throw std::invalid_argument(usage);
    }
    if (sizeM < 512 || sizeM % (2 * kFineCellM) != 0 || sizeM > std::numeric_limits<int>::max() / 100) {
      throw std::invalid_argument("size-m must be a multiple of 256 from 512 in signed centimetre range");
    }
    generate(argv[1], seed, sizeM);
  } catch (const std::exception& error) {
    std::cerr << "GAM3RAVINE: failed: " << error.what() << '\n';
    return 1;
  }
}
