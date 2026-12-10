"""Close the prepared Rock Face 01 scan and apply the final palette's cliff material."""

import argparse
import json
import math
import sys
import tempfile
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector, geometry
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree


def cliff_material(color_map, normal_map):
    material = bpy.data.materials.new("Ravine cliff rock")
    material.use_nodes = True
    material.use_backface_culling = True
    graph = material.node_tree
    shader = graph.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.92
    with tempfile.TemporaryDirectory(prefix="gam3-rock-maps-") as scratch:
        for role, path in (("color", color_map), ("normal", normal_map)):
            image = bpy.data.images.load(str(path), check_existing=False)
            if role == "normal":
                image.colorspace_settings.name = "Non-Color"
            width, height = image.size
            if max(width, height) > 1024:
                scale = 1024 / max(width, height)
                image.scale(max(1, round(width * scale)), max(1, round(height * scale)))
                image.filepath_raw = str(Path(scratch) / f"{role}.jpg")
                image.file_format = "JPEG"
                image.save(quality=94)
                image.reload()
            image.pack()
            texture = graph.nodes.new("ShaderNodeTexImage")
            texture.image = image
            if role == "color":
                graph.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
            else:
                normal = graph.nodes.new("ShaderNodeNormalMap")
                graph.links.new(texture.outputs["Color"], normal.inputs["Color"])
                graph.links.new(normal.outputs["Normal"], shader.inputs["Normal"])
    return material


def build_rock(source_object, color_map, normal_map):
    """Sample a normalized metre-scale scan in world space. Return a linked, ground-pivoted rock."""
    source = source_object.data
    source.calc_loop_triangles()
    # Work in the pack's Y-up axes. The raised heel points to -Z and the low nose to +Z.
    world = [source_object.matrix_world @ vertex.co for vertex in source.vertices]
    points = [Vector((p.x, p.z, -p.y)) for p in world]
    normal = Vector((0, 0.69, 0.72)).normalized()
    along = Vector((0, -normal.z, normal.y))
    positions = [Vector((p.x, along.dot(p))) for p in points]
    hull = [positions[i] for i in geometry.convex_hull_2d(positions)]
    front = BVHTree.FromPolygons(points, [tri.vertices[:] for tri in source.loop_triangles], all_triangles=True)
    nearest = KDTree(len(points))
    for i, p in enumerate(positions):
        nearest.insert((p.x, p.y, 0), i)
    nearest.balance()

    def scan_point(x, t):
        base = Vector((x, 0, 0)) + along * t
        hit = front.ray_cast(base + 30 * normal, -normal, 60)[0]
        if hit is not None:
            return hit
        # Bridge the holes between scanned fragments at nearby sample depths.
        neighbours = nearest.find_n((x, t, 0), 5)
        weights = [1 / max(0.02, distance) ** 2 for _, _, distance in neighbours]
        depth = sum(weight * normal.dot(points[i]) for weight, (_, i, _) in zip(weights, neighbours))
        return base + normal * (depth / sum(weights))

    columns, rows = 16, 15
    scan_min_x, scan_max_x = min(p.x for p in points), max(p.x for p in points)
    min_z, max_z = min(p.z for p in points), max(p.z for p in points)
    height = max(p.y for p in points)
    upper, lower, bed_uv = [], [], []
    for i in range(columns):
        x = scan_min_x + 0.07 + (scan_max_x - scan_min_x - 0.14) * i / (columns - 1)
        span = [a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x)
                for a, b in zip(hull, hull[1:] + hull[:1])
                if min(a.x, b.x) <= x <= max(a.x, b.x) and abs(a.x - b.x) > 1e-6]
        for j in range(rows):
            u = j / (rows - 1)
            t = min(span) + (max(span) - min(span)) * u
            point = scan_point(x, t)
            y = min(height, point.y + 0.96 * max(0, 1 - point.y / height) ** 1.4)
            z = max(min_z, min(max_z, point.z))
            upper.append((x, y, z))
            bed_uv.append(((x + 0.17) / 19 + 0.24, (t + 0.11) / 19 + 0.16))
            depth = (1.45 + 0.46 * math.sin(math.pi * u) +
                     0.29 * math.sin(0.74 * x + 0.25 * t) + 0.16 * math.cos(0.43 * x - 0.62 * t))
            thickness = min(depth, y) / normal.y
            lower.append((x, y - thickness * normal.y, z - thickness * normal.z))

    count = len(upper)
    rim = (list(range(0, count, rows)) + list(range(count - rows + 1, count)) +
           list(range(count - rows - 1, 0, -rows)) + list(range(rows - 2, 0, -1)))
    vertices = upper + lower
    for i in rim:
        x, y, z = upper[i]
        _, underside_y, underside_z = lower[i]
        vertices.append((x * 1.014, y + 0.35 * (underside_y - y),
                         z + 0.35 * (underside_z - z) + 0.03 * (z - 0.5)))
    # Fit the thickened heel inside the same +Z/-Z footprint used by terrain support probes.
    first_z, last_z = min(p[2] for p in vertices), max(p[2] for p in vertices)
    vertices = [(x, y, min_z + (z - first_z) * (max_z - min_z) / (last_z - first_z)) for x, y, z in vertices]

    faces, uvs = [], []

    def quad(a, b, c, d, uv, flip=False):
        for triangle in (((a, b, d), (b, c, d)) if flip else ((a, b, c), (a, c, d))):
            faces.append(triangle)
            uvs.append([uv(i) for i in triangle])

    for i in range(columns - 1):
        for j in range(rows - 1):
            a = i * rows + j
            b, c, d = a + 1, a + rows + 1, a + rows
            quad(a, b, c, d, bed_uv.__getitem__, (i + j) % 2)
            quad(d + count, c + count, b + count, a + count, lambda v: bed_uv[v - count], (i + j) % 2)
    for k, i in enumerate(rim):
        next_k = (k + 1) % len(rim)
        j = rim[next_k]
        edge = Vector(vertices[j]) - Vector(vertices[i])
        axis = 0 if abs(edge.x) > abs(edge.z) else 2

        def side_uv(v):
            return (vertices[v][axis] / 15 + 0.52, vertices[v][1] / 15 + 0.14)

        bevel_i, bevel_j = 2 * count + k, 2 * count + next_k
        quad(i, j, bevel_j, bevel_i, side_uv)
        quad(bevel_i, bevel_j, j + count, i + count, side_uv)

    mesh = bpy.data.meshes.new("Rock Face 01 shelf")
    mesh.from_pydata([(x, -z, y) for x, y, z in vertices], [], faces)
    layer = mesh.uv_layers.new(name="Rock UV")
    for face, corners in zip(mesh.polygons, uvs):
        for loop, uv in zip(face.loop_indices, corners):
            layer.data[loop].uv = uv
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    # Smooth the sampled slopes, preserving sharp ledge lips and the planting surface.
    crease_angle = math.radians(40)
    for face in bm.faces:
        face.smooth = True
    for edge in bm.edges:
        edge.smooth = edge.calc_face_angle(0) <= crease_angle
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(cliff_material(color_map, normal_map))
    rock = bpy.data.objects.new("Rock Face 01 closed shelf", mesh)
    rock["gam3_closed_rock"] = 1
    bpy.context.collection.objects.link(rock)
    return rock


def bake_palette(directory):
    root = directory.resolve(strict=True)

    def local_file(name):
        if not isinstance(name, str) or not name or Path(name).is_absolute():
            raise ValueError(f"Expected a relative palette file in {root}")
        path = (root / name).resolve(strict=True)
        if not path.is_relative_to(root) or not path.is_file():
            raise ValueError(f"Palette file must be within {root}: {name}")
        return path

    palette = json.loads(local_file("palette.json").read_text())
    models = palette["models"]
    path = local_file(models[4])
    if path.suffix.lower() != ".glb":
        raise ValueError("Rock palette slot 4 requires a GLB")
    if any(isinstance(name, str) and (root / name).resolve() == path
           for slot, name in enumerate(models) if slot != 4):
        raise ValueError("Rock GLB is also assigned to another model slot")
    cliff = palette["surfaces"]["cliff"]
    color, normal = local_file(cliff["color"]), local_file(cliff["normal"])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if len(meshes) != 1 or not meshes[0].data.polygons:
        raise ValueError("Expected one prepared Rock Face 01 mesh in palette slot 4")
    source = meshes[0]
    if source.get("gam3_closed_rock") == 1:
        # A repeated bake can refresh the material after rebuilding cliff textures.
        rock = source
        rock.data.materials.clear()
        rock.data.materials.append(cliff_material(color, normal))
    else:
        rock = build_rock(source, color, normal)
    bpy.ops.object.select_all(action="DESELECT")
    rock.select_set(True)
    bpy.context.view_layer.objects.active = rock
    with tempfile.TemporaryDirectory(prefix=".rock-bake-", dir=path.parent) as scratch:
        staged = Path(scratch) / "rock.glb"
        result = bpy.ops.export_scene.gltf(filepath=str(staged), export_format="GLB", use_selection=True,
                                           export_animations=False, export_tangents=True, export_extras=True)
        if "FINISHED" not in result:
            raise RuntimeError("Blender could not export the closed rock")
        staged.replace(path)
    print(f"GAM3ART: closed rock {len(rock.data.polygons)} triangles, {path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("palette", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    bake_palette(args.palette)
