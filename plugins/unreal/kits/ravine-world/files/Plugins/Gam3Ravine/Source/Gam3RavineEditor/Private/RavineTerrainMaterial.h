#pragma once
#include "CoreMinimal.h"

class UMaterial;
class UTexture2D;
struct FRavineSurface
{
    FString Paths[3];
    UTexture2D* Maps[3]{};
    double TileM = 1;
};

UMaterial* CreateRavineTerrainMaterial(const FString& Destination, const FRavineSurface (&Surfaces)[3]);
