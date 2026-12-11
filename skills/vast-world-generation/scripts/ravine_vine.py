"""Author a planted cliff vine using Poly Haven's periwinkle scan atlas in Blender."""

import math
import random

import bpy
import numpy as np
from mathutils import Vector


# Scan landmarks on a 512-unit square, from petiole to leaf tip, and half-width.
LEAVES = (
    ((103, 76), (191, 88), 24),
    ((298, 44), (386, 63), 21),
    ((389, 148), (290, 167), 26),
    ((279, 366), (383, 357), 27),
)


def build_vine(material, height, fine=False):
    rng = random.Random(53)
    vertices, textures, faces = [], [], []

    def vertex(position, pixel):
        vertices.append(position)
        textures.append((pixel[0] / 512, 1 - pixel[1] / 512))
        return len(vertices) - 1

    def stem(path, radius):
        # A triangular section stays visible from either side of a cliff.
        previous = []
        for i, position in enumerate(path):
            t = i / (len(path) - 1)
            ring = []
            r = radius * (1 - .74 * t)
            for side in range(3):
                angle = math.tau * side / 3
                offset = Vector((math.cos(angle) * r, math.sin(angle) * r, 0))
                ring.append(vertex(position + offset, (25 + side * 9, 70 + 310 * t)))
            if previous:
                for s in range(3):
                    n = (s + 1) % 3
                    faces.append((previous[n], previous[s], ring[s], ring[n]))
            previous = ring

    def leaf(position, side, size, lift=0):
        # Fold the two halves around the midrib and vary their angle to the wall.
        root, tip, half_width = rng.choice(LEAVES)
        uv_root, uv_tip = Vector(root), Vector(tip)
        uv_axis = (uv_tip - uv_root).normalized()
        uv_side = Vector((-uv_axis.y, uv_axis.x)) * half_width
        axis = Vector((side * rng.uniform(.55, .97), rng.uniform(-.72, .19),
                       rng.uniform(-.93, -.11) + lift)).normalized()
        side_axis = Vector((-axis.z, rng.uniform(-.66, .66), axis.x)).normalized()
        side_axis = (side_axis - axis * axis.dot(side_axis)).normalized()
        ridge = axis.cross(side_axis)
        flip = ridge.y > 0
        if flip:
            ridge.negate()
        width = size * .30
        ids = []
        for along, offset in ((0, -1), (0, 0), (0, 1), (1, -1), (1, 0), (1, 1)):
            p = position + axis * (along * size) + side_axis * (offset * width) - ridge * (abs(offset) * .23 * width)
            ids.append(vertex(p, uv_root.lerp(uv_tip, along) + uv_side * offset))
        for a, b, c, d in ((0, 3, 4, 1), (1, 4, 5, 2)):
            quad = (ids[a], ids[b], ids[c], ids[d])
            faces.append(quad[::-1] if flip else quad)

    # Blender +Y is uphill (glTF -Z). The central strand terminates at ground-center.
    # The crown creeps over the ledge behind the hanging shoots.
    anchor = Vector((.015, .76, 1.82))
    crown = [anchor, Vector((-.07, .59, 2)), Vector((-.1, .40, 1.91)), Vector((0, .27, 1.80))]
    stem(crown, .021)
    # Root index, lateral spread, height of free tip, shoot depth, leaf count.
    for root, spread, tip_height, depth, count in (
            (3, .0, 0, 0, 9), (3, -.30, .36, -.05, 6), (2, .32, .67, .06, 6),
            (1, -.46, 1.08, .15, 5), (0, .48, 1.19, .21, 5)):
        start = crown[root]
        path = []
        for step in range(5):
            t = step / 4
            bend = math.sin(math.pi * t)
            path.append(Vector((start.x * (1 - t) + spread * t + .075 * bend * math.sin(5 * t + root),
                                start.y * (1 - t) + depth * t - .14 * bend,
                                start.z + (tip_height - start.z) * t)))
        stem(path, .015 if tip_height else .019)
        if fine and tip_height == 0:
            main = path
            retained = len(vertices), len(faces)
        for i in range(count):
            # Leave bare stem below and gaps between the thinner bunches.
            t = .035 + .82 * (i / (count - 1)) ** 1.34 + rng.uniform(-.018, .018)
            j = min(3, int(t * 4))
            position = path[j].lerp(path[j + 1], t * 4 - j)
            size = rng.uniform(.17, .27) * (1 - .55 * t)
            leaf(position, -1 if (i + root) % 2 else 1, size)

    # A short spray over the lip gives the runners a common rooted crown.
    # Alternate pairs on these twigs and leave the lower tendrils unpaired.
    for root, side, run in ((anchor, -1, .31), (crown[1], 1, .34), (crown[2], -1, .26)):
        elbow = root + Vector((side * run * .45, -.04, -.03))
        tip = root + Vector((side * run, -.12, -.15))
        stem([root, elbow, tip], .012)
        for at in (.19, .70):
            base = elbow.lerp(tip, at)
            for leaf_side in (-1, 1):
                leaf(base, leaf_side, rng.uniform(.155, .24), lift=.65)

    mesh = bpy.data.meshes.new("Cliff vine")
    scale = height / max(p.z for p in vertices)
    if fine:
        positions, textures, faces = _fine_strands(vertices, textures, faces, crown, main, retained, height)
    else:
        positions = [p * scale for p in vertices]
    mesh.from_pydata(positions, [], faces)
    mesh.update()
    uv = mesh.uv_layers.new(name="Scan atlas")
    for loop in mesh.loops:
        uv.data[loop.index].uv = textures[loop.vertex_index]
    mesh.materials.append(material)
    obj = bpy.data.objects.new("Cliff vine", mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def _fine_strands(stock_vertices, stock_uvs, stock_faces, crown, main, retained, height):
    """Grow finer cutout leaves around the original planted stem and central runner."""
    # Lay out the runners in glTF metres: Y up, +Z out of the wall, tip at the origin.
    scale = 2 / max(point.z for point in stock_vertices)

    def to_gltf(point):
        return np.array((point.x, point.z, -point.y)) * scale

    stock = np.array([to_gltf(point) for point in stock_vertices])
    keep_vertices, keep_faces = retained
    positions = list(stock[:keep_vertices])
    textures = list(stock_uvs[:keep_vertices])
    faces = list(stock_faces[:keep_faces])
    paths = {"main": np.array([to_gltf(point) for point in main])}
    rng = np.random.default_rng(181)

    def normalized(vector):
        return vector / np.linalg.norm(vector)

    def quad(points, pixels):
        start = len(positions)
        positions.extend(points)
        textures.extend((u / 512, 1 - v / 512) for u, v in pixels)
        faces.extend(((start, start + 1, start + 2), (start, start + 2, start + 3)))

    def stem(name, points, radius):
        path = paths[name] = np.array(points)
        previous = None
        for i, point in enumerate(path):
            t = i / (len(path) - 1)
            r = radius * (1 - .72 * t)
            ring = [point + r * np.array((math.cos(angle), 0, math.sin(angle)))
                    for angle in (0, math.tau / 3, 2 * math.tau / 3)]
            y = 70 + 310 * t
            if previous is not None:
                for side in range(3):
                    other = (side + 1) % 3
                    x = 25 + 6 * side
                    quad((previous[side], ring[side], ring[other], previous[other]),
                         ((x, previous_y), (x, y), (x + 6, y), (x + 6, previous_y)))
            previous, previous_y = ring, y

    def at(name, t):
        path = paths[name]
        step = t * (len(path) - 1)
        i = min(len(path) - 2, int(step))
        return path[i] + (path[i + 1] - path[i]) * (step - i)

    def leaf(name, t, side, size, lift=0):
        base = at(name, t)
        axis = normalized(np.array((side * rng.uniform(.54, 1), rng.uniform(-.87, -.16) + lift,
                                    rng.uniform(-.26, .65))))
        across = np.array((-axis[1], axis[0], rng.uniform(-.46, .46)))
        across = normalized(across - axis * np.dot(axis, across))
        width = size * rng.uniform(.245, .31)
        root, tip, half_width = LEAVES[rng.integers(len(LEAVES))]
        root, tip = np.array(root), np.array(tip)
        along = normalized(tip - root)
        uv_side = half_width * np.array((-along[1], along[0]))
        points = [base - width * across, base + size * axis - width * across,
                  base + size * axis + width * across, base + width * across]
        pixels = [root - uv_side, tip - uv_side, tip + uv_side, root + uv_side]
        if np.dot(np.cross(axis, across), (0, .45, 1)) < 0:
            points.reverse()
            pixels.reverse()
        quad(points, pixels)

    anchor, high, mid, _ = map(to_gltf, crown)
    stem("left lip", (high, (-.25, 1.87, -.43), (-.39, 1.74, -.26), (-.435, 1.56, -.16)), .011)
    stem("right lip", (anchor, (.22, 1.84, -.57), (.37, 1.74, -.41), (.445, 1.58, -.23)), .012)
    stem("middle lip", (mid, (.075, 1.89, -.34), (.23, 1.72, -.21)), .010)
    stem("high lip", (high, (.035, 1.94, -.53), (.15, 1.89, -.42)), .009)
    stem("left long", (at("left lip", .74), (-.405, 1.44, -.12), (-.345, .99, .035),
                       (-.405, .50, .11), (-.36, .19, .065)), .0125)
    stem("right long", (at("right lip", .83), (.38, 1.31, -.105), (.31, .88, .025),
                        (.35, .49, .06), (.32, .30, .075)), .0115)
    stem("middle fall", (at("middle lip", .82), (.19, 1.46, -.11), (.155, 1.12, .018), (.21, .79, .08)), .0095)
    stem("left fork", (at("left long", .30), (-.25, 1.29, -.04), (-.18, 1.03, .04), (-.20, .76, .087)), .008)

    for name in ("left lip", "right lip", "middle lip", "high lip"):
        for t in (.12, .26, .43, .60, .76, .92):
            for side in (-1, 1):
                leaf(name, t + rng.uniform(-.025, .025), side, rng.uniform(.110, .171), rng.uniform(.55, 1.05))
    # Bare internodes near the free ends keep the tips distinct against rock.
    for name, nodes in (
            ("main", (.035, .064, .095, .14, .23, .28, .39, .43, .52, .66, .68, .81, .88)),
            ("left long", (.03, .08, .12, .19, .25, .28, .35, .43, .51, .58, .68, .84)),
            ("right long", (.025, .08, .14, .22, .27, .33, .42, .49, .54, .64, .80, .85)),
            ("middle fall", (.06, .13, .22, .30, .38, .55, .64, .77, .83)),
            ("left fork", (.04, .12, .25, .35, .46, .53, .69, .85))):
        for i, t in enumerate(nodes):
            size = rng.uniform(.107, .158) * (1 - .66 * t)
            side = 1 if i % 2 == 0 else -1
            leaf(name, t, side, size)
            if i in (0, 2, 4, 6) and t < .5:
                leaf(name, t + .018, -side, size * .85)

    # Fit only the new growth to the stock envelope. The planted rim, the roll
    # over the ledge, and the entire central stem retain their original geometry.
    points = np.array(positions)
    growth = points[keep_vertices:]
    for axis, sign in ((0, -1), (0, 1), (2, 1)):
        side = growth[:, axis] * sign > 0
        growth[side, axis] *= max(stock[:, axis] * sign) / max(growth[side, axis] * sign)
    above = growth[:, 1] > 1.87
    growth[above, 1] = 1.87 + (growth[above, 1] - 1.87) * (.13 / (max(growth[:, 1]) - 1.87))
    original_scale = height / max(point.z for point in stock_vertices)
    original = [point * original_scale for point in stock_vertices[:keep_vertices]]
    shoots = [Vector((x, -z, y)) * (height / 2) for x, y, z in growth]
    return original + shoots, textures, faces
