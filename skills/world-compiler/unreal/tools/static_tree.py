"""Rewrites a Fab tree made as a skeletal Nanite assembly (USD, point-instanced branches) into a static one, which PCG can spawn.

usage: static_tree.py SOURCE.usd OUT.usdc     Run it with the engine's Python and USD (see README.md). Only OUT is written.
Geometry, material subsets and branch placement are copied; skeletons, skin weights and animation are left behind."""
import sys

from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade

source, target = sys.argv[1:3]
old, new = Usd.Stage.Open(source), Usd.Stage.CreateNew(target)
UsdGeom.SetStageUpAxis(new, UsdGeom.GetStageUpAxis(old))
UsdGeom.SetStageMetersPerUnit(new, UsdGeom.GetStageMetersPerUnit(old))
top = next(p for p in old.GetPseudoRoot().GetChildren())
root = new.DefinePrim("/" + top.GetName(), "Xform")
new.SetDefaultPrim(root)
root.AddAppliedSchema("NaniteAssemblyRootAPI")
root.CreateAttribute("unreal:naniteAssembly:meshType", Sdf.ValueTypeNames.Token, False, Sdf.VariabilityUniform).Set("staticMesh")
materials, count = {}, [0, 0]


def material(name):
    if name not in materials:
        m = UsdShade.Material.Define(new, f"{root.GetPath()}/Materials/{name}")
        shader = UsdShade.Shader.Define(new, m.GetPath().AppendChild("Surface"))
        shader.CreateIdAttr("UsdPreviewSurface")
        shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(.1, .1, .1))
        m.CreateSurfaceOutput().ConnectToSource(shader.ConnectableAPI(), "surface")
        materials[name] = m
    return materials[name]


def copy(prim, path):
    a, b = UsdGeom.Mesh(prim), UsdGeom.Mesh.Define(new, path)
    b.CreatePointsAttr(a.GetPointsAttr().Get()); b.CreateFaceVertexCountsAttr(a.GetFaceVertexCountsAttr().Get()); b.CreateFaceVertexIndicesAttr(a.GetFaceVertexIndicesAttr().Get())
    b.CreateSubdivisionSchemeAttr("none"); b.CreateDoubleSidedAttr(True); b.CreateOrientationAttr(a.GetOrientationAttr().Get())
    if a.GetNormalsAttr().HasAuthoredValue():
        b.CreateNormalsAttr(a.GetNormalsAttr().Get()); b.SetNormalsInterpolation(a.GetNormalsInterpolation())
    for var in UsdGeom.PrimvarsAPI(prim).GetPrimvars():
        kind = var.GetTypeName()
        if not var.HasValue() or kind not in (Sdf.ValueTypeNames.TexCoord2fArray, Sdf.ValueTypeNames.Float2Array, Sdf.ValueTypeNames.Color3fArray, Sdf.ValueTypeNames.Normal3fArray):
            continue
        made = UsdGeom.PrimvarsAPI(b).CreatePrimvar(var.GetPrimvarName(), kind, var.GetInterpolation())
        made.Set(var.Get())
        if var.IsIndexed():
            made.SetIndices(var.GetIndices())
    subsets = [c for c in prim.GetChildren() if c.IsA(UsdGeom.Subset)]
    for s in subsets:
        out = UsdGeom.Subset.Define(new, f"{path}/{s.GetName()}")
        out.CreateElementTypeAttr("face"); out.CreateFamilyNameAttr("materialBind"); out.CreateIndicesAttr(UsdGeom.Subset(s).GetIndicesAttr().Get())
        UsdShade.MaterialBindingAPI.Apply(out.GetPrim()).Bind(material(s.GetName()))
    if not subsets:
        bound = UsdShade.MaterialBindingAPI(prim).ComputeBoundMaterial()[0]
        UsdShade.MaterialBindingAPI.Apply(b.GetPrim()).Bind(material(bound.GetPrim().GetName().replace("_Material", "") if bound else "Bark"))
    count[0] += sum(n - 2 for n in b.GetFaceVertexCountsAttr().Get())


instancer = next((p for p in Usd.PrimRange(top) if p.IsA(UsdGeom.PointInstancer)), None)
if instancer:
    a, b = UsdGeom.PointInstancer(instancer), UsdGeom.PointInstancer.Define(new, f"{root.GetPath()}/Branches")
    ways = []
    for k, target_ in enumerate(a.GetPrototypesRel().GetTargets()):
        holder = old.GetPrimAtPath(target_)
        meshes = [p for p in Usd.PrimRange(holder) if p.IsA(UsdGeom.Mesh)]
        path = f"{b.GetPath()}/Prototypes/{holder.GetName()}"
        new.DefinePrim(path, "Xform")
        for i, m in enumerate(meshes):
            copy(m, f"{path}/{m.GetName()}_{i}")
        ways.append(Sdf.Path(path))
    b.CreatePrototypesRel().SetTargets(ways)
    for make, read in ((b.CreateProtoIndicesAttr, a.GetProtoIndicesAttr), (b.CreatePositionsAttr, a.GetPositionsAttr), (b.CreateOrientationsAttr, a.GetOrientationsAttr), (b.CreateScalesAttr, a.GetScalesAttr)):
        if read().HasAuthoredValue():
            make(read().Get())
    count[1] = len(a.GetProtoIndicesAttr().Get())
for i, m in enumerate(p for p in Usd.PrimRange(top) if p.IsA(UsdGeom.Mesh) and not (instancer and p.GetPath().HasPrefix(instancer.GetPath()))):
    copy(m, f"{root.GetPath()}/Trunk_{i}")
new.GetRootLayer().Save()
print(f"{target}: {count[0]} unique triangles, {count[1]} branches, materials {sorted(materials)}")
