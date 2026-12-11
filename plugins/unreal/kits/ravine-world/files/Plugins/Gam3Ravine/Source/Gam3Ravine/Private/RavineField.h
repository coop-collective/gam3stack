#pragma once

#include "CoreMinimal.h"
#include "RavineWire.h"

namespace Gam3RavineField
{
constexpr int32 BankShrubGroup=7;
constexpr int32 HighBankShrubGroup=8;
constexpr int32 IvyGroup=9;
constexpr int32 PlacementGroups=IvyGroup+1;

// The high group changes instance bounds. Both groups share the bank mesh and its preview bit.
inline int32 MeshGroupFor(int32 Group) { return Group==HighBankShrubGroup ? BankShrubGroup : Group; }
inline int32 SlotForGroup(int32 Group)
{
    if (Group==IvyGroup) return 5;
    return MeshGroupFor(Group)==BankShrubGroup ? 2 : Group;
}
inline int32 GroupFor(const Gam3RavineWire::Record& R, TOptional<double> SplitM)
{
    if (R.Ivy) return IvyGroup;
    if (!R.BankShrub) return int32(R.Palette);
    return SplitM.IsSet() && R.Y>=SplitM.GetValue() ? HighBankShrubGroup : BankShrubGroup;
}
struct FCellFiles
{
    FString Height, Objects, Proxy;
    TArray<uint16> MediumRefinement;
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
struct FCoverAtlas
{
    FString Path;
    int32 Size=0;
    FVector2D OriginM=FVector2D::ZeroVector;
    double TexelM=0;
};
struct FSkylineData;
struct FRavineField
{
    double CellM = 0, MinM = 0, MaxM = 0;
    int32 Grid = 0;
    bool AdaptiveMedium = false, SlopeGround = false, BankShrubs = false, IvyVines = false;
    TOptional<double> WaterCm, BankShrubSplitM;
    TOptional<FCoverAtlas> GroundCover, MossCover;
    TMap<FIntPoint, FCellFiles> Cells;
    TSharedPtr<const FHorizonLayout> HorizonLayout;
    TMap<FIntPoint,FHorizonPageFile> HorizonPages;
    TSharedPtr<const FSkylineData> Skyline;
};

bool RelativePath(const FString& Path);
bool LoadField(const FString& Folder, FRavineField& Field, bool IncludeHorizon = false);
bool ReadBytes(const FString& Path, int32 Stride, int32 MaxCount, bool Exact, TArray<uint8>& Bytes);
TArray<uint8> DownsampleCover(TConstArrayView<uint8> Source,int32 Size);
FTransform PlacementTransform(const Gam3RavineWire::Record& Record,uint16 PreviewMask);
bool VisitPlacements(const FString& Path, bool Fine, double CellM, int32 Limit, bool SlopeGround, bool BankShrubs, bool IvyVines,
                     TFunctionRef<void(const Gam3RavineWire::Record&)> Visit);
bool ReadGroups(const FString& Path, bool Fine, double CellM, int32 Limit, uint16 PreviewMask, TArray<FTransform> (&Groups)[PlacementGroups], bool SlopeGround=false, bool BankShrubs=false, TOptional<double> BankShrubSplitM={}, bool IvyVines=false);
}
