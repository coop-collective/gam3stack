#pragma once

#include "CoreMinimal.h"
#include "ProceduralMeshComponent.h"

namespace Gam3RavineField
{
// Positions and tile origin use the same component-local centimetres as the rendered terrain.
// Water UV0 covers the child tile. UV1.x is bed depth in metres before the 1.5 cm surface lift.
FProcMeshSection ClipWater(int32 VertexCount, TConstArrayView<int32> TerrainIndices,
    TFunctionRef<FVector(int32)> Position, FVector2D TileOriginCm, double TileWidthCm, double WaterCm);
}
