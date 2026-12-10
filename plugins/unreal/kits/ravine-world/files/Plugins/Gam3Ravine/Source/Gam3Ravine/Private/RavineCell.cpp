#include "RavineCell.h"
#include "RavineMediumTerrain.h"
#include "RavineWater.h"

namespace Gam3RavineField
{
FPrepared PrepareCell(const FCellFiles& Files, bool Fine, int32 Grid, double CellM, double MinM, double MaxM,
                      int32 Limit, uint16 PreviewMask, bool Vegetation, TOptional<double> WaterCm, bool AdaptiveMedium, bool SlopeGround, bool BankShrubs, TOptional<double> BankShrubSplitM, bool IvyVines)
{
    FPrepared Out;
    TArray<uint8> Heights;
    if (!ReadBytes(Files.Height,2,Grid*Grid,true,Heights)) return Out;
    TOptional<gam3::ravine::MediumTerrain> Plan;
    if (!Fine && AdaptiveMedium)
    {
        if (!gam3::ravine::MediumTerrain::supported(Grid)) return Out;
        Plan.Emplace(Grid,CellM);
        for (uint16 Code : Files.MediumRefinement) Plan->mark_refinement(Code/2, (Code&1)!=0);
    }
    if (Plan || Vegetation)
    {
        // Landmark support uses authored metres and scale even when another renderer owns the foliage.
        const bool Valid=VisitPlacements(Fine ? Files.Objects : Files.Proxy,Fine,CellM,Limit,SlopeGround,BankShrubs,IvyVines,[&](const Gam3RavineWire::Record& R)
        {
            if (Plan && !R.Ivy) Plan->mark_landmark(R.X,R.Z,R.Scale,R.Palette);
            if (Vegetation) Out.Groups[GroupFor(R,BankShrubSplitM)].Add(PlacementTransform(R,PreviewMask));
        });
        if (!Valid) return Out;
    }
    const double Step = CellM*100 / (Grid-1);
    auto Sample = [&](int32 X, int32 Z) { return Gam3RavineWire::HeightCm(&Heights[(Z*Grid+X)*2],MinM,MaxM); };
    double LowestCm = TNumericLimits<double>::Max();
    auto AddVertex = [&](int32 X,int32 Z)
    {
        const int32 X0 = FMath::Max(X-1,0), X1 = FMath::Min(X+1,Grid-1);
        const int32 Z0 = FMath::Max(Z-1,0), Z1 = FMath::Min(Z+1,Grid-1);
        const double Dx = (Sample(X1,Z)-Sample(X0,Z))/((X1-X0)*Step);
        const double Dz = (Sample(X,Z1)-Sample(X,Z0))/((Z1-Z0)*Step);
        const double Elevation = Sample(X,Z);
        LowestCm = FMath::Min(LowestCm,Elevation);
        const int32 Index = Out.Vertices.Emplace(X*Step,Z*Step,Elevation);
        Out.Normals.Add(FVector(-Dx,-Dz,1).GetSafeNormal());
        Out.UVs.Emplace(double(X)/(Grid-1),double(Z)/(Grid-1));
        Out.HorizontalM.Emplace(X*Step*.01,Z*Step*.01);
        const double Wet = WaterCm ? 1.-FMath::SmoothStep(0.,240.,Elevation-WaterCm.GetValue()) : 0.;
        Out.HeightAndWetness.Emplace(Elevation*.01,Wet);
        Out.Gradient.Emplace(Dx,Dz);
        return Index;
    };
    if (Plan)
    {
        if (WaterCm) Plan->mark_shore([&](int32 X,int32 Z){ return Sample(X,Z)<=WaterCm.GetValue(); });
        TArray<int32> Remap;
        Remap.Init(INDEX_NONE,Grid*Grid);
        auto Compact = [&](int32 Source)
        {
            int32& Mapped=Remap[Source];
            if (Mapped==INDEX_NONE) Mapped=AddVertex(Source%Grid,Source/Grid);
            return Mapped;
        };
        // Portable (x,z) maps to UE (x,y). The source already winds clockwise on this plane.
        Plan->triangles([&](int32 A,int32 B,int32 C){ Out.Indices.Append({Compact(A),Compact(B),Compact(C)}); });
    }
    else
    {
        Out.Indices.Reserve(6*(Grid-1)*(Grid-1));
        for (int32 Z=0; Z<Grid; ++Z)
            for (int32 X=0; X<Grid; ++X)
            {
                const int32 I=AddVertex(X,Z);
                if (X+1<Grid && Z+1<Grid)
                    Out.Indices.Append({I,I+Grid,I+1,I+1,I+Grid,I+Grid+1});
            }
    }
    if (WaterCm && LowestCm < WaterCm.GetValue())
        Out.Water=ClipWater(Out.Vertices.Num(),Out.Indices,[&](int32 I){return Out.Vertices[I];},
                            FVector2D::ZeroVector,CellM*100.,WaterCm.GetValue());
    Out.Valid=true;
    return Out;
}
}
