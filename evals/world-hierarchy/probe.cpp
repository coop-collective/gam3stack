#include "../../skills/vast-world-generation/source/placement.hpp"

#include <algorithm>
#include <charconv>
#include <cstdlib>
#include <iostream>
#include <limits>
#include <set>
#include <stdexcept>
#include <string_view>
#include <system_error>
#include <utility>

namespace {

using namespace world_hierarchy;
using Cells = std::map<Coord, Cell>;
using ProxyPages = std::map<Coord, std::map<Coord, std::size_t>>;

constexpr int kCellCm = kFineCellM * 100;
constexpr int kBuildBudget = 2;

Cells bake(std::uint32_t seed, const HabitatField& field, int fineRadius, bool reverse) {
  std::vector<Coord> work;
  for (int z = -fineRadius; z < fineRadius; ++z) {
    for (int x = -fineRadius; x < fineRadius; ++x) work.push_back({x, z});
  }
  if (reverse) std::reverse(work.begin(), work.end());
  Cells cells;
  for (const Coord cell : work) cells.emplace(cell, generateCell(seed, field, cell));
  return cells;
}

ProxyPages bakeProxyPages(const Cells& cells) {
  ProxyPages pages;
  for (const auto& [coord, cell] : cells) pages[owner(coord, kFinePerStand)][coord] = cell.trees.size();
  return pages;
}

void verifyPlacement(const Cells& cells) {
  for (const auto& [coord, cell] : cells) {
    constexpr int stride = kSlotsPerCell + 2;
    const Coord corner{coord.x * kSlotsPerCell - 1, coord.z * kSlotsPerCell - 1};
    std::array<const Tree*, stride * stride> placements{};
    for (int dz = -1; dz <= 1; ++dz) {
      for (int dx = -1; dx <= 1; ++dx) {
        const auto neighbor = cells.find({coord.x + dx, coord.z + dz});
        if (neighbor == cells.end()) continue;
        for (const Tree& tree : neighbor->second.trees) {
          const int x = tree.anchor.x - corner.x;
          const int z = tree.anchor.z - corner.z;
          if (x < 0 || x >= stride || z < 0 || z >= stride) continue;
          if (placements[z * stride + x]) throw std::logic_error("duplicate tree anchor");
          placements[z * stride + x] = &tree;
        }
      }
    }
    for (const Tree& tree : cell.trees) {
      if (!(owner(tree.positionCm, kCellCm) == coord) || !(owner(tree.anchor, kSlotsPerCell) == coord)) {
        throw std::logic_error("tree has the wrong cell owner");
      }
      const int x = tree.anchor.x - corner.x;
      const int z = tree.anchor.z - corner.z;
      for (int dz = -1; dz <= 1; ++dz) {
        for (int dx = -1; dx <= 1; ++dx) {
          const Tree* other = placements[(z + dz) * stride + x + dx];
          if (other && other != &tree && closerThanSpacing(tree.positionCm, other->positionCm)) {
            throw std::logic_error("spacing constraint violated across a candidate boundary");
          }
        }
      }
    }
  }
}

int distance(Coord cell, Coord camera) {
  return std::max(std::abs(cell.x - camera.x), std::abs(cell.z - camera.z));
}

struct RouteStats {
  int maxBuilds = 0;
  std::size_t maxResidentCells = 0;
  std::size_t maxResidentTrees = 0;
  std::size_t fallbackCellTicks = 0;
  std::size_t restoredProxySlots = 0;
  std::size_t rebuiltFineCells = 0;
};

RouteStats replay(std::uint32_t seed, const HabitatField& field, const Cells& baked, const ProxyPages& coarse, int fineRadius) {
  // One cell hop per sample through and back across both coarse grid boundaries.
  const int start = -fineRadius + 1;
  const int end = fineRadius - 1;
  std::vector<Coord> route;
  for (int offset = start; offset <= end; ++offset) route.push_back({offset, offset});
  for (int offset = end; offset >= start; --offset) route.push_back({offset, offset});
  route.push_back({start, start});
  Cells ready;
  std::set<Coord> visited;
  RouteStats stats;
  std::size_t population = 0;
  for (const auto& entry : baked) population += entry.second.trees.size();
  for (const Coord eye : route) {
    for (auto it = ready.begin(); it != ready.end();) {
      if (distance(it->first, eye) > 2) {
        it = ready.erase(it);
        ++stats.restoredProxySlots;
      } else {
        ++it;
      }
    }

    std::vector<Coord> requests;
    for (int dz = -1; dz <= 1; ++dz) {
      for (int dx = -1; dx <= 1; ++dx) {
        const Coord coord{eye.x + dx, eye.z + dz};
        if (baked.count(coord) && !ready.count(coord)) requests.push_back(coord);
      }
    }
    std::sort(requests.begin(), requests.end(), [eye](Coord a, Coord b) {
      return std::make_tuple(distance(a, eye), a) < std::make_tuple(distance(b, eye), b);
    });
    const int builds = std::min(kBuildBudget, static_cast<int>(requests.size()));
    stats.maxBuilds = std::max(stats.maxBuilds, builds);
    stats.fallbackCellTicks += requests.size() - builds;
    for (int i = 0; i < builds; ++i) {
      const Coord cell = requests[i];
      auto generated = generateCell(seed, field, cell);
      if (generated.trees != baked.at(cell).trees) throw std::logic_error("runtime cell differs from its baked source");
      if (!visited.insert(cell).second) ++stats.rebuiltFineCells;
      ready.emplace(cell, std::move(generated));
    }

    // A page's child footprints are independently selectable. A ready fine cell replaces exactly one slot.
    std::size_t covered = 0;
    std::size_t residentTrees = 0;
    std::set<Coord> assigned;
    for (const auto& [stand, slots] : coarse) {
      for (const auto& [coord, sourcePopulation] : slots) {
        if (!(owner(coord, kFinePerStand) == stand) || !assigned.insert(coord).second) {
          throw std::logic_error("proxy slot has a duplicate or incorrect owner");
        }
        const auto selected = ready.find(coord);
        if (selected == ready.end()) covered += sourcePopulation;
        else {
          covered += selected->second.trees.size();
          residentTrees += selected->second.trees.size();
        }
      }
    }
    if (assigned.size() != baked.size() || covered != population) {
      throw std::logic_error("fine/proxy handoff changed source coverage");
    }
    stats.maxResidentCells = std::max(stats.maxResidentCells, ready.size());
    stats.maxResidentTrees = std::max(stats.maxResidentTrees, residentTrees);
  }
  return stats;
}

void printReport(std::uint32_t seed, int sizeM, const Cells& cells, const ProxyPages& pages, const RouteStats& route) {
  std::array<std::uint64_t, 3> slots{};
  std::array<std::uint64_t, 3> trees{};
  std::uint64_t digest = 14695981039346656037ULL;
  const auto track = [&digest](int field) {
    digest ^= static_cast<std::uint32_t>(field);
    digest *= 1099511628211ULL;
  };
  for (const auto& [coord, cell] : cells) {
    track(coord.x);
    track(coord.z);
    for (int i = 0; i < 3; ++i) {
      slots[i] += cell.habitatSlots[i];
      trees[i] += cell.habitatTrees[i];
    }
    for (const Tree& tree : cell.trees) {
      for (int data : {tree.anchor.x, tree.anchor.z, tree.positionCm.x, tree.positionCm.z, tree.species, tree.heightCm}) track(data);
    }
  }
  std::cout << "{\n  \"seed\": " << seed << ",\n  \"sizeM\": " << sizeM << ",\n  \"fineCellM\": " << kFineCellM
            << ",\n  \"standCellM\": " << kStandCellM << ",\n  \"fineCells\": " << cells.size()
            << ",\n  \"proxyPages\": " << pages.size() << ",\n  \"placementDigest\": \"" << digest << "\",\n";
  std::cout << "  \"placements\": " << trees[0] + trees[1] + trees[2] << ",\n  \"habitats\": {\n";
  const std::array<std::string_view, 3> names{"open", "edge", "forest"};
  for (int i = 0; i < 3; ++i) {
    constexpr int slotAreaM2 = (kSlotCm / 100) * (kSlotCm / 100);
    std::cout << "    \"" << names[i] << "\": {\"areaM2\": " << slots[i] * slotAreaM2
              << ", \"trees\": " << trees[i] << "}" << (i == 2 ? "\n" : ",\n");
  }
  std::cout << "  },\n  \"route\": {\"maxBuildsPerTick\": " << route.maxBuilds
            << ", \"maxResidentFineCells\": " << route.maxResidentCells << ", \"maxResidentFineTrees\": " << route.maxResidentTrees
            << ", \"fallbackCellTicks\": " << route.fallbackCellTicks << ", \"restoredProxySlots\": " << route.restoredProxySlots
            << ", \"rebuiltFineCells\": " << route.rebuiltFineCells << "}\n}\n";
}

void printPlacements(const Cells& cells) {
  std::cout << "cellX,cellZ,anchorX,anchorZ,xCm,zCm,species,heightCm\n";
  for (const auto& [coord, cell] : cells) {
    for (const Tree& tree : cell.trees) {
      std::cout << coord.x << ',' << coord.z << ',' << tree.anchor.x << ',' << tree.anchor.z << ','
                << tree.positionCm.x << ',' << tree.positionCm.z << ',' << tree.species << ',' << tree.heightCm << '\n';
    }
  }
}

}  // namespace

int main(int argc, char** argv) {
  try {
    std::uint32_t seed = 42;
    int sizeM = 2 * kStandCellM;
    bool reverse = false;
    bool placements = false;
    for (int i = 1; i < argc; ++i) {
      const std::string_view flag(argv[i]);
      if (flag == "--reverse") reverse = true;
      else if (flag == "--placements") placements = true;
      else if (flag == "--seed" && i + 1 < argc) {
        const std::string_view value(argv[++i]);
        const auto parsed = std::from_chars(value.data(), value.data() + value.size(), seed);
        if (parsed.ec != std::errc{} || parsed.ptr != value.data() + value.size()) throw std::invalid_argument("seed must be uint32");
      } else if (flag == "--size-m" && i + 1 < argc) {
        const std::string_view value(argv[++i]);
        const auto parsed = std::from_chars(value.data(), value.data() + value.size(), sizeM);
        if (parsed.ec != std::errc{} || parsed.ptr != value.data() + value.size() || sizeM <= 0 ||
            sizeM % (2 * kStandCellM) != 0 || sizeM > std::numeric_limits<int>::max() / 100) {
          throw std::invalid_argument("size-m must be a positive multiple of 1024 in signed centimetre range");
        }
      } else {
        throw std::invalid_argument("usage: world-hierarchy [--seed N] [--size-m N] [--reverse] [--placements]");
      }
    }
    const int fineRadius = sizeM / (2 * kFineCellM);
    const HabitatField field(seed, sizeM / (2 * kStandCellM));
    const auto baked = bake(seed, field, fineRadius, reverse);
    verifyPlacement(baked);
    if (placements) printPlacements(baked);
    else {
      const auto coarse = bakeProxyPages(baked);
      printReport(seed, sizeM, baked, coarse, replay(seed, field, baked, coarse, fineRadius));
    }
  } catch (const std::exception& error) {
    std::cerr << "world-hierarchy: " << error.what() << '\n';
    return 1;
  }
}
