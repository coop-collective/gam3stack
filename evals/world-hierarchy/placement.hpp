#pragma once

#include <array>
#include <cstdint>
#include <map>
#include <tuple>
#include <vector>

namespace world_hierarchy {

struct Coord {
  int x;
  int z;

  friend bool operator<(Coord a, Coord b) { return std::tie(a.x, a.z) < std::tie(b.x, b.z); }
  friend bool operator==(Coord a, Coord b) { return a.x == b.x && a.z == b.z; }
};

constexpr int kFineCellM = 128;
constexpr int kFinePerStand = 4;
constexpr int kStandCellM = kFineCellM * kFinePerStand;
constexpr int kSlotCm = 400;
constexpr int kSlotsPerCell = kFineCellM * 100 / kSlotCm;
constexpr int kSpacingCm = 300;
constexpr int kMinFine = -kFinePerStand;
constexpr int kMaxFine = kFinePerStand - 1;

inline int floorDivide(int value, int divisor) {
  const int quotient = value / divisor;
  return value % divisor < 0 ? quotient - 1 : quotient;
}

inline Coord owner(Coord cell, int side) {
  return {floorDivide(cell.x, side), floorDivide(cell.z, side)};
}

inline std::uint32_t mix(std::uint32_t value) {
  value = (value ^ (value >> 16U)) * 0x7feb352dU;
  value = (value ^ (value >> 15U)) * 0x846ca68bU;
  return value ^ (value >> 16U);
}

inline std::uint32_t hash(std::uint32_t seed, Coord at, std::uint32_t channel) {
  return mix(seed ^ (static_cast<std::uint32_t>(at.x) * 0x9e3779b1U) ^
             (static_cast<std::uint32_t>(at.z) * 0x85ebca77U) ^ (channel * 0xc2b2ae3dU));
}

enum class Habitat : int { Open, Edge, Forest };

class HabitatField {
 public:
  explicit HabitatField(std::uint32_t seed) {
    // Adjacent stands read the same corner controls. The pilot includes one coarse cell of halo.
    for (int z = -2; z <= 2; ++z) {
      for (int x = -2; x <= 2; ++x) {
        controls_.emplace(Coord{x, z}, static_cast<int>(hash(seed, {x, z}, 11) % 1024U));
      }
    }
  }

  Habitat habitatAt(Coord positionCm) const {
    constexpr int side = kStandCellM * 100;
    const Coord stand = owner(positionCm, side);
    const int u = positionCm.x - stand.x * side;
    const int v = positionCm.z - stand.z * side;
    const auto interpolate = [](int a, int b, int phase) {
      return (a * (side - phase) + b * phase) / side;
    };
    const int south = interpolate(controls_.at(stand), controls_.at({stand.x + 1, stand.z}), u);
    const int north = interpolate(controls_.at({stand.x, stand.z + 1}), controls_.at({stand.x + 1, stand.z + 1}), u);
    const int cover = interpolate(south, north, v);
    if (cover >= 500) return Habitat::Forest;
    if (cover >= 400) return Habitat::Edge;
    return Habitat::Open;
  }

 private:
  std::map<Coord, int> controls_;
};

struct Candidate {
  Coord anchor;
  Coord positionCm;
  Habitat habitat;
  std::uint32_t priority;
  bool eligible;
};

struct Tree {
  Coord anchor;
  Coord positionCm;
  int species;
  int heightCm;

  friend bool operator==(const Tree& a, const Tree& b) {
    return std::tie(a.anchor, a.positionCm, a.species, a.heightCm) ==
           std::tie(b.anchor, b.positionCm, b.species, b.heightCm);
  }
};

struct Cell {
  std::array<int, 3> habitatSlots{};
  std::array<int, 3> habitatTrees{};
  std::vector<Tree> trees;
};

inline Candidate candidateAt(std::uint32_t seed, const HabitatField& field, Coord anchor) {
  constexpr std::array<std::uint32_t, 3> thresholds{20, 250, 670};
  const Coord position{anchor.x * kSlotCm + 25 + static_cast<int>(hash(seed, anchor, 1) % 350U),
                       anchor.z * kSlotCm + 25 + static_cast<int>(hash(seed, anchor, 2) % 350U)};
  const Habitat habitat = field.habitatAt(position);
  const bool eligible = hash(seed, anchor, 3) % 1024U < thresholds[static_cast<int>(habitat)];
  return {anchor, position, habitat, hash(seed, anchor, 4), eligible};
}

inline bool closerThanSpacing(Coord a, Coord b) {
  const int dx = a.x - b.x;
  const int dz = a.z - b.z;
  // Compare small differences so square arithmetic stays in range for distant cells.
  return dx > -kSpacingCm && dx < kSpacingCm && dz > -kSpacingCm && dz < kSpacingCm &&
         dx * dx + dz * dz < kSpacingCm * kSpacingCm;
}

inline bool isWinner(const Candidate& candidate, const std::array<Candidate, (kSlotsPerCell + 2) * (kSlotsPerCell + 2)>& halo,
                     int x, int z) {
  constexpr int stride = kSlotsPerCell + 2;
  for (int dz = -1; dz <= 1; ++dz) {
    for (int dx = -1; dx <= 1; ++dx) {
      const Candidate& other = halo[(z + dz) * stride + x + dx];
      if (other.eligible && std::tie(other.priority, other.anchor) > std::tie(candidate.priority, candidate.anchor) &&
          closerThanSpacing(candidate.positionCm, other.positionCm)) {
        return false;
      }
    }
  }
  return true;
}

inline Cell generateCell(std::uint32_t seed, const HabitatField& field, Coord cell) {
  constexpr int stride = kSlotsPerCell + 2;
  std::array<Candidate, stride * stride> halo{};
  const Coord start{cell.x * kSlotsPerCell - 1, cell.z * kSlotsPerCell - 1};
  for (int z = 0; z < stride; ++z) {
    for (int x = 0; x < stride; ++x) {
      halo[z * stride + x] = candidateAt(seed, field, {start.x + x, start.z + z});
    }
  }

  Cell output;
  for (int z = 1; z <= kSlotsPerCell; ++z) {
    for (int x = 1; x <= kSlotsPerCell; ++x) {
      const Candidate& candidate = halo[z * stride + x];
      const int habitat = static_cast<int>(candidate.habitat);
      ++output.habitatSlots[habitat];
      if (!candidate.eligible || !isWinner(candidate, halo, x, z)) continue;
      ++output.habitatTrees[habitat];
      const int species = habitat * 2 + static_cast<int>(hash(seed, candidate.anchor, 5) % 2U);
      const int heightCm = 500 + static_cast<int>(hash(seed, candidate.anchor, 6) % (700U + 350U * habitat));
      output.trees.push_back({candidate.anchor, candidate.positionCm, species, heightCm});
    }
  }
  return output;
}

}  // namespace world_hierarchy
