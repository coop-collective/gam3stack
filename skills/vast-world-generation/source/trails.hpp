#pragma once

#include <algorithm>
#include <cmath>
#include <fstream>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace gam3::ravine {

struct TrailPoint {
  double x, z;
};
struct TrailBox {
  double west, south, east, north;
  bool near(double x, double z, double radius) const {
    return x >= west - radius && x <= east + radius && z >= south - radius && z <= north + radius;
  }
  bool meets(const TrailBox& other) const {
    return west <= other.east && east >= other.west && south <= other.north && north >= other.south;
  }
};

struct TrailSegment {
  TrailPoint a, b;
  double distance(double x, double z) const {
    const double dx = b.x - a.x, dz = b.z - a.z;
    const double squaredLength = dx * dx + dz * dz;
    if (squaredLength == 0) return std::hypot(x - a.x, z - a.z);
    const double t = std::clamp(((x - a.x) * dx + (z - a.z) * dz) / squaredLength, 0.0, 1.0);
    return std::hypot(x - (a.x + t * dx), z - (a.z + t * dz));
  }
};

class Trails {
public:
  // All fine, medium and horizon triangles fit in an 8 m square. Grade all
  // their vertices wherever the triangle can overlap the requested tread.
  static constexpr double meshMargin = 11.314, shoulder = 12.0;
  struct Path {
    std::string id;
    double width, grade;
    double cutLimit, fillLimit, cut = 0, fill = 0;
    std::vector<TrailPoint> points;
    std::vector<TrailSegment> segments;
    TrailBox box; // Includes the full earthwork.
    std::size_t group;
    double edgeDistance(double x, double z) const {
      double distance = std::numeric_limits<double>::infinity();
      for (const auto& segment : segments)
        distance = std::min(distance, segment.distance(x, z));
      return distance - width * .5;
    }
  };
  std::vector<Path> paths;

  static Trails read(const std::string& filename, double halfSize) {
    std::ifstream file(filename);
    if (!file) throw std::invalid_argument("cannot open terrain intent path file");
    Trails network;
    std::string line;
    while (std::getline(file, line)) {
      std::istringstream in(line);
      Path path{};
      std::size_t count;
      if (!(in >> path.id >> path.width >> path.grade >> path.cutLimit >> path.fillLimit >> count) ||
          path.id.empty() ||
          path.id.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789-") != std::string::npos ||
          !(path.width > 0 && path.width <= halfSize * 2) || !std::isfinite(path.grade) || path.grade < 0 ||
          count < 2 || !(path.cutLimit == -1 || (std::isfinite(path.cutLimit) && path.cutLimit >= 0)) ||
          !(path.fillLimit == -1 || (std::isfinite(path.fillLimit) && path.fillLimit >= 0)))
        throw std::invalid_argument("invalid planned trail");
      for (std::size_t i = 0; i < count; ++i) {
        TrailPoint p;
        if (!(in >> p.x >> p.z) || !(std::abs(p.x) <= halfSize && std::abs(p.z) <= halfSize))
          throw std::invalid_argument("trail waypoint outside dense pack: " + path.id);
        if (i) {
          const auto a = path.points.back();
          if (a.x == p.x && a.z == p.z) throw std::invalid_argument("empty trail segment: " + path.id);
          path.segments.push_back({a, p});
        }
        path.points.push_back(p);
        const double r = path.width * .5 + meshMargin + shoulder;
        if (!i)
          path.box = {p.x - r, p.z - r, p.x + r, p.z + r};
        else
          path.box = {std::min(path.box.west, p.x - r), std::min(path.box.south, p.z - r),
                      std::max(path.box.east, p.x + r), std::max(path.box.north, p.z + r)};
      }
      std::string extra;
      if (in >> extra) throw std::invalid_argument("unexpected trail waypoint data");
      path.group = network.paths.size();
      network.paths.push_back(std::move(path));
    }
    if (!file.eof() || network.paths.empty()) throw std::invalid_argument("empty or unreadable trail network");
    return network;
  }

  template <class Height> void prepare(Height height, double quantum, double water, double halfSize) {
    groups.resize(paths.size());
    // Overlapping earthwork bounds share one continuous grade, including at
    // junctions. A separated path can use its own grade limit.
    for (std::size_t i = 0; i < paths.size(); ++i)
      for (std::size_t j = 0; j < i; ++j) {
        if (paths[i].group == paths[j].group || !paths[i].box.meets(paths[j].box)) continue;
        const auto old = paths[i].group, joined = paths[j].group;
        for (auto& path : paths)
          if (path.group == old) path.group = joined;
      }
    for (const auto& path : paths) {
      auto& group = groups[path.group];
      // A stitched 8 m fan face can amplify a Lipschitz bound by at most
      // hypot(1,1+sqrt(2)). Reserve two R16 codes/metre for rounding.
      group.slope = std::min(group.slope, .375 * std::max(0., path.grade - 2 * quantum));
      for (const auto& segment : path.segments) {
        const auto& a = segment.a;
        const auto& b = segment.b;
        const int steps = std::max(1, static_cast<int>(std::ceil(std::hypot(b.x - a.x, b.z - a.z) / 8.)));
        for (int i = 0; i <= steps; ++i) {
          const double t = double(i) / steps, x = a.x + t * (b.x - a.x), z = a.z + t * (b.z - a.z);
          const double y = height(x, z);
          group.samples.push_back({x, z, y});
          group.ceiling = std::max(group.ceiling, y);
        }
        // Keep every existing wet triangle intact at all three streamed LODs.
        const double guard = path.width * .5 + shoulder + 2 * meshMargin;
        const int west = std::max(-halfSize, 2 * std::floor((std::min(a.x, b.x) - guard) / 2));
        const int east = std::min(halfSize, 2 * std::ceil((std::max(a.x, b.x) + guard) / 2));
        const int south = std::max(-halfSize, 2 * std::floor((std::min(a.z, b.z) - guard) / 2));
        const int north = std::min(halfSize, 2 * std::ceil((std::max(a.z, b.z) + guard) / 2));
        for (int z = south; z <= north; z += 2) {
          int rowWest = west, rowEast = east;
          if (a.z != b.z) {
            const double t0 = std::clamp((z - guard - a.z) / (b.z - a.z), 0., 1.);
            const double t1 = std::clamp((z + guard - a.z) / (b.z - a.z), 0., 1.);
            const double x0 = a.x + t0 * (b.x - a.x), x1 = a.x + t1 * (b.x - a.x);
            rowWest = std::max(west, int(2 * std::floor((std::min(x0, x1) - guard) / 2)));
            rowEast = std::min(east, int(2 * std::ceil((std::max(x0, x1) + guard) / 2)));
          }
          for (int x = rowWest; x <= rowEast; x += 2)
            if (segment.distance(x, z) <= guard && height(x, z) <= water + quantum)
              throw std::invalid_argument("trail earthwork reaches water: " + path.id);
        }
      }
    }
    for (auto& group : groups) {
      if (!group.samples.empty()) group.index(0, group.samples.size());
    }
  }

  bool touches(double x, double z, double radius) const {
    for (const auto& path : paths)
      if (path.box.near(x, z, radius) && path.edgeDistance(x, z) <= radius) return true;
    return false;
  }

  bool nearCell(double x, double z, double radius) const {
    for (const auto& path : paths)
      if (path.box.near(x, z, radius)) return true;
    return false;
  }

  void recordEarthwork(double x, double z, double change) {
    for (auto& path : paths) {
      if (!path.box.near(x, z, 0) || path.edgeDistance(x, z) > meshMargin + shoulder) continue;
      path.cut = std::max(path.cut, -change);
      path.fill = std::max(path.fill, change);
    }
  }

  void checkEarthwork() const {
    for (const auto& path : paths) {
      if (path.cutLimit >= 0 && path.cut > path.cutLimit)
        throw std::invalid_argument("trail exceeds maxCutM: " + path.id + " requires " +
                                    std::to_string(path.cut) + " m");
      if (path.fillLimit >= 0 && path.fill > path.fillLimit)
        throw std::invalid_argument("trail exceeds maxFillM: " + path.id + " requires " +
                                    std::to_string(path.fill) + " m");
    }
  }

  double clearRadius(double x, double z, double requested) const {
    for (const auto& path : paths)
      if (path.box.near(x, z, requested)) requested = std::min(requested, path.edgeDistance(x, z));
    return std::max(0., requested);
  }

  double ground(double x, double z, double original) const {
    double nearest = meshMargin + shoulder;
    const Group* group = nullptr;
    for (const auto& path : paths)
      if (path.box.near(x, z, 0)) {
        const double distance = path.edgeDistance(x, z);
        if (distance < nearest) {
          nearest = distance;
          group = &groups[path.group];
        }
      }
    if (!group) return original;
    // The lower envelope of cones limits the slope in every direction, also
    // at hairpins and joins. Samples follow the original profile every 8 m.
    double graded = group->ceiling;
    group->query(0, x, z, graded);
    const double t = std::clamp((nearest - meshMargin) / shoulder, 0., 1.);
    return graded + (original - graded) * t * t * (3. - 2. * t);
  }

private:
  struct Sample {
    double x, z, height;
  };
  struct Group {
    std::vector<Sample> samples;
    double slope = std::numeric_limits<double>::infinity();
    double ceiling = -std::numeric_limits<double>::infinity();
    struct Node {
      TrailBox box;
      double lowest;
      std::size_t first, count, left = 0, right = 0;
    };
    std::vector<Node> nodes;
    std::size_t index(std::size_t first, std::size_t end) {
      const auto& p = samples[first];
      Node node{{p.x, p.z, p.x, p.z}, p.height, first, end - first};
      for (std::size_t i = first + 1; i < end; ++i) {
        const auto& s = samples[i];
        node.box = {std::min(node.box.west, s.x), std::min(node.box.south, s.z), std::max(node.box.east, s.x),
                    std::max(node.box.north, s.z)};
        node.lowest = std::min(node.lowest, s.height);
      }
      const auto id = nodes.size();
      nodes.push_back(node);
      if (node.count > 8) {
        const bool splitX = node.box.east - node.box.west >= node.box.north - node.box.south;
        const auto mid = first + node.count / 2;
        std::nth_element(samples.begin() + first, samples.begin() + mid, samples.begin() + end,
                         [=](const Sample& a, const Sample& b) { return splitX ? a.x < b.x : a.z < b.z; });
        const auto left = index(first, mid), right = index(mid, end);
        nodes[id].left = left;
        nodes[id].right = right;
      }
      return id;
    }
    double lowerBound(const Node& node, double x, double z) const {
      const double dx = std::max({0., node.box.west - x, x - node.box.east});
      const double dz = std::max({0., node.box.south - z, z - node.box.north});
      return node.lowest + slope * std::hypot(dx, dz);
    }
    void query(std::size_t id, double x, double z, double& best) const {
      const auto& node = nodes[id];
      if (lowerBound(node, x, z) >= best) return;
      if (slope == 0) {
        best = node.lowest;
        return;
      }
      if (node.left) {
        const auto closer = lowerBound(nodes[node.left], x, z) < lowerBound(nodes[node.right], x, z);
        query(closer ? node.left : node.right, x, z, best);
        query(closer ? node.right : node.left, x, z, best);
      } else {
        for (std::size_t i = node.first; i < node.first + node.count; ++i)
          best = std::min(best, samples[i].height + slope * std::hypot(x - samples[i].x, z - samples[i].z));
      }
    }
  };
  std::vector<Group> groups;
};

} // namespace gam3::ravine
