#pragma once

#include "CoreMinimal.h"

namespace Gam3RavineField
{
struct FCellFiles
{
    FString Height, Objects, Proxy;
};
struct FRavineField
{
    double CellM = 0, MinM = 0, MaxM = 0;
    int32 Grid = 0;
    TOptional<double> WaterCm;
    TMap<FIntPoint, FCellFiles> Cells;
};

bool RelativePath(const FString& Path);
bool LoadField(const FString& Folder, FRavineField& Field);
bool ReadBytes(const FString& Path, int32 Stride, int32 MaxCount, bool Exact, TArray<uint8>& Bytes);
bool ReadGroups(const FString& Path, bool Fine, double CellM, int32 Limit, uint8 PreviewMask, TArray<FTransform> (&Groups)[7]);
}
