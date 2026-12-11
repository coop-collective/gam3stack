#pragma once

#include "RavineField.h"
#include "ProceduralMeshComponent.h"

namespace Gam3RavineField
{
struct FPrepared
{
    bool Valid = false;
    FProcMeshSection Water;
    TArray<FVector> Vertices, Normals;
    TArray<FVector2D> UVs, HorizontalM, HeightAndWetness, Gradient;
    TArray<int32> Indices;
    TArray<FTransform> Groups[PlacementGroups];
};

FPrepared PrepareCell(const FCellFiles& Files, bool Fine, int32 Grid, double CellM, double MinM, double MaxM,
                      int32 Limit, uint16 PreviewMask, bool Vegetation, TOptional<double> WaterCm, bool AdaptiveMedium, bool SlopeGround=false, bool BankShrubs=false, TOptional<double> BankShrubSplitM={}, bool IvyVines=false);
}
