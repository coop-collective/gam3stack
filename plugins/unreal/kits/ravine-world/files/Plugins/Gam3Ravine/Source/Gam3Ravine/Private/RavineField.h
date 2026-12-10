#pragma once

#include "CoreMinimal.h"
#include "RavineWire.h"

namespace Gam3RavineField
{
// An eighth draw group shares canonical slot 2 and its fallback preview.
constexpr int32 BankShrubGroup=7;
constexpr int32 PlacementGroups=BankShrubGroup+1;
inline int32 GroupFor(const Gam3RavineWire::Record& R) { return R.BankShrub ? BankShrubGroup : int32(R.Palette); }
inline int32 SlotForGroup(int32 Group) { return Group==BankShrubGroup ? 2 : Group; }
struct FCellFiles
{
    FString Height, Objects, Proxy;
};
struct FHorizonLayout
{
    TArray<FVector2D> Vertices;
    TArray<int32> Indices;
};
struct FHorizonPageFile
{
    FString Path;
    uint16 ChildMask = 0;
};
struct FGroundCoverAtlas
{
    FString Path;
    int32 Size=0;
    FVector2D OriginM=FVector2D::ZeroVector;
    double TexelM=0;
};
struct FRavineField
{
    double CellM = 0, MinM = 0, MaxM = 0;
    int32 Grid = 0;
    bool AdaptiveMedium = false, SlopeGround = false, BankShrubs = false;
    TOptional<double> WaterCm;
    TOptional<FGroundCoverAtlas> GroundCover;
    TMap<FIntPoint, FCellFiles> Cells;
    TSharedPtr<const FHorizonLayout> HorizonLayout;
    TMap<FIntPoint,FHorizonPageFile> HorizonPages;
};

bool RelativePath(const FString& Path);
bool LoadField(const FString& Folder, FRavineField& Field, bool IncludeHorizon = false);
bool ReadBytes(const FString& Path, int32 Stride, int32 MaxCount, bool Exact, TArray<uint8>& Bytes);
TArray<uint8> DownsampleGroundCover(TConstArrayView<uint8> Source,int32 Size);
FTransform PlacementTransform(const Gam3RavineWire::Record& Record,uint8 PreviewMask);
bool VisitPlacements(const FString& Path, bool Fine, double CellM, int32 Limit, bool SlopeGround, bool BankShrubs,
                     TFunctionRef<void(const Gam3RavineWire::Record&)> Visit);
bool ReadGroups(const FString& Path, bool Fine, double CellM, int32 Limit, uint8 PreviewMask, TArray<FTransform> (&Groups)[PlacementGroups], bool SlopeGround=false, bool BankShrubs=false);
}
