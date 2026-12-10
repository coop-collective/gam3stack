"""Build ground-pivot close trees from the fetched CC0 Poly Haven sources.

Usage: python bake-ravine-close-trees.py SOURCES BASE_ART NEW_ART [--blender /path/to/blender]
Requires Python 3.10+, numpy, Pillow, Blender and a C++17 compiler. All work is staged
privately. The existing seven-slot palette and its relative art files are copied intact.
"""

import argparse
import runpy
import io
import json
import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
from types import SimpleNamespace

import numpy as np


def decimate_wood(source, output, budget):
    """Run inside Blender. Simplify the opaque trunk alone so its branches survive."""
    import bpy

    data = np.load(source)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bpy.data.meshes.new("Wood")
    mesh.from_pydata(data["positions"].tolist(), [], data["faces"].tolist())
    mesh.update()
    obj = bpy.data.objects.new("Wood", mesh)
    bpy.context.collection.objects.link(obj)
    ids = np.empty(len(mesh.loops), np.int32)
    mesh.loops.foreach_get("vertex_index", ids)
    uv = mesh.uv_layers.new(name="UVMap")
    uv.data.foreach_set("uv", np.ascontiguousarray(data["uv"][ids], np.float32).ravel())
    mesh.polygons.foreach_set("use_smooth", np.ones(len(mesh.polygons), bool))
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    modifier = obj.modifiers.new("Preserve primary branches", "DECIMATE")
    modifier.ratio = min(1, budget / len(mesh.polygons))
    modifier.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    mesh = obj.data
    mesh.calc_loop_triangles()
    pos = np.empty((len(mesh.vertices), 3), np.float32)
    mesh.vertices.foreach_get("co", pos.ravel())
    normal = np.empty_like(pos)
    mesh.vertices.foreach_get("normal", normal.ravel())
    indices = np.empty((len(mesh.loop_triangles), 3), np.int32)
    mesh.loop_triangles.foreach_get("vertices", indices.ravel())
    loops = np.empty_like(indices)
    mesh.loop_triangles.foreach_get("loops", loops.ravel())
    uv = np.empty((len(mesh.loops), 2), np.float32)
    mesh.uv_layers.active.data.foreach_get("uv", uv.ravel())
    # Index unique (position, normal, UV) tuples, preserving the UV discontinuities.
    corners = np.column_stack((pos[indices.ravel()], normal[indices.ravel()], uv[loops.ravel()]))
    verts, inverse = np.unique(corners, axis=0, return_inverse=True)
    faces = inverse.reshape(-1, 3)
    _, distinct = np.unique(np.sort(faces, axis=1), axis=0, return_index=True)
    np.savez(output, pos=verts[:, :3], normals=verts[:, 3:6], uv=verts[:, 6:], indices=faces[np.sort(distinct)].ravel())


def load_baker():
    path = Path(__file__).with_name("bake-ravine-cards.py")
    return SimpleNamespace(**runpy.run_path(str(path)))


def frame(key):
    # Different local orientations break up aligned planes through the crown.
    angle = (key * 2.399963229728653) % (2 * math.pi)
    tilt = .12 + .40 * math.sin(key * 1.733)
    c, s = math.cos(angle), math.sin(angle)
    a, b = math.cos(tilt), math.sin(tilt)
    return np.asarray([[c,0,s], [-b*s,a,b*c], [-a*s,-b,a*c]], np.float32)


def leaf_clusters(source, colors, resolution, rasterizer):
    from PIL import Image, ImageFilter

    lower, upper = source.min(axis=(0,1)), source.max(axis=(0,1))
    centres = source.mean(axis=1)
    cell_size = (upper-lower).max()/resolution
    cells = np.floor((centres-lower)/cell_size).astype(np.int32)
    shape = cells.max(axis=0)+1
    keys = (cells[:,0]*shape[1]+cells[:,1])*shape[2]+cells[:,2]
    order = keys.argsort(kind="stable")
    bounds = np.r_[0, np.flatnonzero(np.diff(keys[order]))+1, len(order)]
    # Reserve three orientations per occupied volume. Only nonempty cards are emitted.
    atlas_px = 2048
    columns = math.ceil(math.sqrt(3*(len(bounds)-1)))
    stride = atlas_px//columns
    pixels = stride-8
    if pixels<24:
        raise ValueError("Too many crown clusters for the atlas.")
    atlas = np.zeros((atlas_px,atlas_px,4), np.uint8)
    vertices, normals, uvs, indices = [], [], [], []
    cards = 0
    tree_center = .5*(lower+upper)
    for bi in range(len(bounds)-1):
        group = order[bounds[bi]:bounds[bi+1]]
        axes = frame(int(keys[group[0]]))
        geometry = source[group]
        reference = centres[group].mean(axis=0)
        local = (geometry-reference) @ axes.T
        normal = np.cross(local[:,1]-local[:,0],local[:,2]-local[:,0])
        major = np.abs(normal).argmax(axis=1)
        for axis in range(3):
            chosen = major==axis
            if not np.any(chosen):
                continue
            u, v = (axis+1)%3, (axis+2)%3
            tris = local[chosen]
            lo, hi = tris.min(axis=(0,1)), tris.max(axis=(0,1))
            if hi[u]-lo[u]<1e-6 or hi[v]-lo[v]<1e-6:
                continue
            # Preserve each cluster's aspect ratio and local depth; project only its own triangles.
            proj = np.stack(((tris[:,:,u]-lo[u])/(hi[u]-lo[u])*pixels,
                             (hi[v]-tris[:,:,v])/(hi[v]-lo[v])*pixels, tris[:,:,axis]),axis=-1)
            payload = np.ascontiguousarray(proj,np.float32).tobytes()+colors[group[chosen]].tobytes()
            reply = subprocess.run([rasterizer,str(len(tris)),str(pixels)],input=payload,stdout=subprocess.PIPE,check=True)
            tile = np.frombuffer(reply.stdout,np.uint8).reshape(pixels,pixels,4)
            ys,xs = np.nonzero(tile[:,:,3])
            if not len(xs):
                continue
            # Bleed the boundary RGB across transparent texels inside the padded tile.
            padded = np.pad(tile,((4,4),(4,4),(0,0)))
            transparent = padded[:,:,3]==0
            bleed = np.asarray(Image.fromarray(padded[:,:,:3]).filter(ImageFilter.MaxFilter(7)))
            padded[:,:,:3][transparent] = bleed[transparent]
            col, row = cards%columns,cards//columns
            ax, ay = col*stride, row*stride
            atlas[ay:ay+stride,ax:ax+stride] = padded
            left,right = max(0,int(xs.min())-1), min(pixels,int(xs.max())+2)
            top,bottom = max(0,int(ys.min())-1), min(pixels,int(ys.max())+2)
            d = np.average(tris[:,:,axis].mean(axis=1),weights=np.maximum(np.abs(normal[chosen,axis]),1e-12))
            base = len(vertices)
            for x,y in ((left,bottom),(right,bottom),(right,top),(left,top)):
                point = np.zeros(3,np.float32)
                point[axis] = d
                point[u] = lo[u]+(hi[u]-lo[u])*x/pixels
                point[v] = hi[v]-(hi[v]-lo[v])*y/pixels
                world = reference+point@axes
                vertices.append(world)
                direction = .65*(world-tree_center)+.35*(world-reference)
                direction[1] += .08*(upper[1]-lower[1])
                normals.append(direction/max(np.linalg.norm(direction),1e-8))
                uvs.append(((ax+4+x)/atlas_px,(ay+4+y)/atlas_px))
            indices.extend([base,base+1,base+2,base,base+2,base+3])
            cards+=1
    if not cards:
        raise ValueError("Crown produced no visible cards.")
    output = io.BytesIO()
    Image.fromarray(atlas).save(output,format="PNG",compress_level=5)
    return (np.asarray(vertices),np.asarray(normals),np.asarray(uvs),np.asarray(indices)),output.getvalue(),len(bounds)-1


def glb_bounds(file):
    data = file.read_bytes()
    if data[:4]!=b"glTF":
        raise ValueError(f"Expected a GLB: {file}")
    size = struct.unpack_from("<I",data,12)[0]
    model = json.loads(data[20:20+size])
    nodes = model["nodes"]
    if len(nodes)!=1 or set(nodes[0]) & {"matrix","translation","rotation","scale"}:
        raise ValueError(f"Base tree needs the normalized identity node from the card baker: {file}")
    attrs = [model["accessors"][p["attributes"]["POSITION"]] for p in model["meshes"][nodes[0]["mesh"]]["primitives"]]
    return np.min([a["min"] for a in attrs],axis=0),np.max([a["max"] for a in attrs],axis=0)


def ground_wood_base(positions, normals, blend_height, foot_scale):
    # These measurements use the normalized, metre-scale mesh. Count each basal
    # position once so split normals and UV seams cannot bias the planting center.
    base_y = positions[:, 1].min()
    height = positions[:, 1] - base_y
    foot = np.unique(positions[height < .08][:, [0, 2]], axis=0)
    center = np.median(foot, axis=0)
    lower = height < blend_height
    y = height[lower, None]
    xz = positions[lower][:, [0, 2]] - center

    def smooth_ramp(span):
        t = np.clip(y / span, 0, 1)
        return t * t * (3 - 2*t), 6*t*(1 - t) / span

    # Keep the crown's established origin. Bring just the bole back to that
    # origin at ground level and taper the canopy scan's wide, shallow flange.
    bend, bend_dy = smooth_ramp(blend_height)
    foot_blend, foot_dy = smooth_ramp(.35)
    radius = foot_scale + (1 - foot_scale) * foot_blend
    positions[np.ix_(lower, [0, 2])] = radius * xz + bend * center

    # Inverse-transpose of (X',Z') = radius(y) * (xz-center) + bend(y) * center,
    # Y'=Y. Transform each source normal independently, retaining authored seams.
    dxz_dy = (1 - foot_scale) * foot_dy * xz + bend_dy * center
    n = normals[lower]
    n[:, [0, 2]] /= radius
    n[:, 1] -= np.sum(n[:, [0, 2]] * dxz_dy, axis=1)
    normals[lower] = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-8)


def export_tree(path,parts,bark_images,leaf_png,bounds,slot,source,clusters):
    blob,views,accessors = bytearray(),[],[]
    def view(data):
        blob.extend(bytes(-len(blob)%4))
        n=len(views)
        views.append({"buffer":0,"byteOffset":len(blob),"byteLength":len(data)})
        blob.extend(data)
        return n
    def attr(array,kind,component,bbox=False):
        value={"bufferView":view(array.tobytes()),"count":len(array),"type":kind,"componentType":component}
        if bbox:
            value.update(min=array.min(axis=0).tolist(),max=array.max(axis=0).tolist())
        accessors.append(value)
        return len(accessors)-1

    # Fit both parts together, using the existing mid model's ground origin and exact outer dimensions.
    vmin = np.min([p[0].min(axis=0) for p in parts],axis=0)
    vmax = np.max([p[0].max(axis=0) for p in parts],axis=0)
    scale=(bounds[1]-bounds[0])/(vmax-vmin)
    primitives=[]
    for i,(pos,normal,uv,indices) in enumerate(parts):
        coords=np.asarray((pos-vmin)*scale+bounds[0],"<f4")
        normal=normal/scale
        normal/=np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1e-8)
        if i == 0:
            blend_height, foot_scale = {"island_tree_02": (4.0, .52), "tree_small_02": (1.2, 1.0)}[source]
            ground_wood_base(coords, normal, blend_height, foot_scale)
        attrs={"POSITION":attr(coords,"VEC3",5126,True),"NORMAL":attr(np.asarray(normal,"<f4"),"VEC3",5126),
               "TEXCOORD_0":attr(np.asarray(uv,"<f4"),"VEC2",5126)}
        if indices.max()>65535:
            raise ValueError("Close tree exceeds uint16 index budget.")
        primitives.append({"attributes":attrs,"indices":attr(np.asarray(indices,"<u2"),"SCALAR",5123),"material":i})
    images=[{"bufferView":view(b),"mimeType":"image/jpeg"} for b in bark_images]
    images.append({"bufferView":view(leaf_png),"mimeType":"image/png"})
    blob.extend(bytes(-len(blob)%4))
    gltf={"asset":{"version":"2.0","generator":"gam3stack close tree baker"},
          "extras":{"paletteIndex":slot,"source":source,"heightM":float(bounds[1][1]-bounds[0][1]),"pivot":"ground-center","leafClusters":clusters},
          "scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"name":path.stem,"mesh":0}],
          "meshes":[{"primitives":primitives}],
          "materials":[{"name":"Primary wood","doubleSided":True,"normalTexture":{"index":1},"pbrMetallicRoughness":{"baseColorTexture":{"index":0},"metallicRoughnessTexture":{"index":2},"metallicFactor":0}},
                       {"name":"Local leaf and twig clusters","alphaMode":"MASK","alphaCutoff":.35,"doubleSided":True,
                        "pbrMetallicRoughness":{"baseColorTexture":{"index":3},"roughnessFactor":1,"metallicFactor":0}}],
          "images":images,"textures":[{"source":n,"sampler":int(n==3)} for n in range(4)],
          "samplers":[{"magFilter":9729,"minFilter":9987,"wrapS":w,"wrapT":w} for w in (10497,33071)],
          "buffers":[{"byteLength":len(blob)}],"bufferViews":views,"accessors":accessors}
    header=json.dumps(gltf,separators=(",",":")).encode()
    header+=b" "*(-len(header)%4)
    with path.open("wb") as target:
        target.write(struct.pack("<4sIIII",b"glTF",2,28+len(header)+len(blob),len(header),0x4e4f534a))
        target.write(header)
        target.write(struct.pack("<II",len(blob),0x004e4942))
        target.write(blob)


def bake_tree(source,base_model,output,slot,resolution,budget,baker,blender,rasterizer,tmp):
    gltf,primitives,accessor=baker.read_source(source)
    trunk=[p for p in primitives if gltf["materials"][p["material"]]["name"] in (source.name,source.name+"_trunk")]
    if len(trunk)!=1:
        raise ValueError(f"Expected one primary wood material in {source}")
    root=trunk[0]
    attrs=root["attributes"]
    material=gltf["materials"][root["material"]]
    pbr=material["pbrMetallicRoughness"]
    textures=[pbr["baseColorTexture"],material["normalTexture"],pbr["metallicRoughnessTexture"]]
    if any(t.get("texCoord",0)!=0 or "extensions" in t for t in textures):
        raise ValueError("Expected one untransformed UV set for the wood textures.")
    bark_images=[]
    for t in textures:
        image=gltf["textures"][t["index"]]["source"]
        bark_images.append((source/gltf["images"][image]["uri"]).read_bytes())
    np.savez(tmp/"wood-in.npz",positions=accessor(attrs["POSITION"]),uv=accessor(attrs["TEXCOORD_0"]),
             faces=accessor(root["indices"]).reshape(-1,3))
    subprocess.run([blender,"--background","--factory-startup","--python-exit-code","1","--python",str(Path(__file__).resolve()),
                    "--","--decimate-wood",str(tmp/"wood-in.npz"),str(tmp/"wood-out.npz"),str(budget)],check=True)
    with np.load(tmp/"wood-out.npz") as data:
        wood=tuple(data[key] for key in ("pos","normals","uv","indices"))
    positions,colors=baker.load_triangles(source,lambda name:name!=material["name"])
    leaves,png,clusters=leaf_clusters(positions,colors,resolution,rasterizer)
    bounds=glb_bounds(base_model)
    if abs(bounds[0][1])>.001 or abs(bounds[1][1]-(12,4)[slot])>.01:
        raise ValueError(f"Unexpected base tree pivot or height: {base_model}")
    export_tree(output,[wood,leaves],bark_images,png,bounds,slot,source.name,clusters)
    print(f"{output.name}: {len(wood[3])//3} opaque wood + {len(leaves[3])//3} masked triangles, "
          f"{clusters} spatial clusters, {output.stat().st_size:,} bytes",flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ("sources","base_art","output"):
        parser.add_argument(name,type=Path)
    parser.add_argument("--blender",default=os.environ.get("BLENDER") or shutil.which("blender"))
    args=parser.parse_args()
    if not args.blender:
        parser.error("Blender is required; set --blender or BLENDER.")
    if args.output.exists() or args.output.resolve().is_relative_to(args.base_art.resolve()):
        parser.error("Choose a new output directory outside the base palette.")
    palette=json.loads((args.base_art/"palette.json").read_text())
    if len(palette["models"])!=7:
        parser.error("The base palette needs seven model slots.")
    args.output.parent.mkdir(parents=True,exist_ok=True)
    baker=load_baker()
    with tempfile.TemporaryDirectory(prefix=".close-tree-",dir=args.output.parent) as temp:
        tmp=Path(temp)
        stage=tmp/"art"
        shutil.copytree(args.base_art,stage)
        rasterizer=baker.compile_rasterizer(tmp)
        close=list(palette.get("closeModels",[None]*7))
        if len(close)!=7:
            raise ValueError("Expected seven closeModels entries")
        for slot,source,label,resolution,budget in [(0,"island_tree_02","canopy",10,3000),(1,"tree_small_02","subcanopy",8,1700)]:
            base=(args.base_art/palette["models"][slot]).resolve()
            if not base.is_relative_to(args.base_art.resolve()):
                raise ValueError(f"Invalid base tree path: {base}")
            stem=label+"-close"
            close[slot]=stem+".glb"
            suffix=2
            while (stage/close[slot]).exists():
                close[slot]=f"{stem}-{suffix}.glb"
                suffix+=1
            bake_tree(args.sources/source,base,stage/close[slot],slot,resolution,budget,baker,args.blender,rasterizer,tmp)
        palette["closeModels"]=close
        (stage/"palette.json").write_text(json.dumps(palette,indent=2)+"\n")
        stage.rename(args.output)


if __name__=="__main__":
    if "--" in sys.argv and sys.argv[sys.argv.index("--")+1:][:1]==["--decimate-wood"]:
        source,output,budget=sys.argv[sys.argv.index("--")+2:]
        decimate_wood(source,output,int(budget))
    else:
        main()
