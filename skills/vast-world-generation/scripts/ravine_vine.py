"""Author a planted cliff vine using Poly Haven's periwinkle scan atlas in Blender."""

import math
import random

import bpy
from mathutils import Vector


# Scan landmarks on a 512-unit square, from petiole to leaf tip, and half-width.
LEAVES = (
    ((103, 76), (191, 88), 24),
    ((298, 44), (386, 63), 21),
    ((389, 148), (290, 167), 26),
    ((279, 366), (383, 357), 27),
)


def build_vine(material, height):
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
    mesh.from_pydata([p * scale for p in vertices], [], faces)
    mesh.update()
    uv = mesh.uv_layers.new(name="Scan atlas")
    for loop in mesh.loops:
        uv.data[loop.index].uv = textures[loop.vertex_index]
    mesh.materials.append(material)
    obj = bpy.data.objects.new("Cliff vine", mesh)
    bpy.context.collection.objects.link(obj)
    return obj
