#include "Gam3RavinePoints.h"
#include "Gam3RavinePalette.h"
#include "RavineField.h"

#include "PCGContext.h"
#include "PCGElement.h"
#include "Data/PCGBasePointData.h"
#include "Engine/StaticMesh.h"
#include "Grid/PCGPartitionActor.h"
#include "HAL/FileManager.h"
#include "Metadata/PCGMetadata.h"
#include "Misc/Paths.h"
#include "Misc/ScopeLock.h"

using namespace Gam3RavineField;

namespace
{
// A partitioned graph reads the same index for many cells. Retain only the most recent immutable index.
TSharedPtr<const FRavineField> OpenIndex(const FString& Folder, int32 Revision)
{
    static FCriticalSection Mutex;
    static FString CachedFolder;
    static FDateTime CachedTime;
    static int32 CachedRevision = 0;
    static TSharedPtr<const FRavineField> Cached;
    FScopeLock Guard(&Mutex);
    const FDateTime Time = IFileManager::Get().GetTimeStamp(*(Folder / TEXT("world.json")));
    if (Cached && Folder == CachedFolder && Time == CachedTime && Revision == CachedRevision) return Cached;
    auto Field = MakeShared<FRavineField>();
    if (!LoadField(Folder,*Field)) return nullptr;
    CachedFolder = Folder;
    CachedTime = Time;
    CachedRevision = Revision;
    Cached = Field;
    return Cached;
}

class FRavinePointsElement final : public IPCGElement
{
protected:
    virtual bool IsCacheable(const UPCGSettings*) const override { return false; }
    virtual bool ShouldComputeFullOutputDataCrc(FPCGContext*) const override { return true; }

    virtual bool ExecuteInternal(FPCGContext* Context) const override
    {
        const auto* Settings = Context->GetInputSettings<UGam3RavinePointsSettings>();
        const auto Index = RelativePath(Settings->WorldDirectory)
            ? OpenIndex(FPaths::ProjectContentDir()/Settings->WorldDirectory, Settings->PackRevision) : nullptr;
        if (!Index)
        {
            PCGE_LOG(Error,GraphAndLog,NSLOCTEXT("Gam3Ravine","MissingIndex","Ravine world.json is missing or invalid."));
            return true;
        }
        FIntPoint Key = Settings->Cell;
        const double Width = Index->CellM*100.;
        FBox Clip(ForceInit);
        if (Settings->bUseExecutionCell)
        {
            if (!Context->ExecutionSource.IsValid()) return true;
            const auto& Execution = Context->ExecutionSource->GetExecutionState();
            const auto* Partition = Execution.GetTypedTarget<APCGPartitionActor>();
            if (Partition && !Partition->IsUsing2DGrid())
            {
                PCGE_LOG(Error,GraphAndLog,NSLOCTEXT("Gam3Ravine","WrongGrid3D","Ravine data has one owner per XY footprint. Enable the 2D PCG grid."));
                return true;
            }
            Clip = Execution.GetBounds();
            if (!Clip.IsValid) return true;
            const FBox Bounds = Partition ? Partition->GetFixedBounds() : Clip;
            const FVector Min = Bounds.Min;
            Key = FIntPoint(FMath::RoundToInt(Min.X/Width), FMath::RoundToInt(Min.Y/Width));
            if (!Bounds.IsValid || FMath::Abs(Min.X-Key.X*Width) > 1. || FMath::Abs(Min.Y-Key.Y*Width) > 1. ||
                FMath::Abs(Bounds.GetSize().X-Width) > 1. || FMath::Abs(Bounds.GetSize().Y-Width) > 1.)
            {
                PCGE_LOG(Error,GraphAndLog,NSLOCTEXT("Gam3Ravine","WrongGrid","Ravine Cell Points requires a 2D execution cell aligned to one pack cell, or an explicit cell coordinate."));
                return true;
            }
        }
        const FCellFiles* Files = Index->Cells.Find(Key);
        if (!Files) return true;
        TArray<FTransform> Groups[PlacementGroups];
        const bool Fine = !Settings->bCanopyProxy && !Settings->bAllMediumPlacements;
        if (!ReadGroups(Fine ? Files->Objects : Files->Proxy,Fine,Index->CellM,150000,0,Groups,Index->SlopeGround,Index->BankShrubs,Index->BankShrubSplitM,Index->IvyVines))
        {
            PCGE_LOG(Error,GraphAndLog,NSLOCTEXT("Gam3Ravine","BadCell","Invalid ravine instance payload or cell exceeds 150,000 records."));
            return true;
        }

        const FVector Origin(Key.X*Width,Key.Y*Width,0);
        const int32 FirstGroup = Settings->bCanopyProxy ? 6 : 0;
        const int32 EndGroup = Settings->bCanopyProxy ? 7 : PlacementGroups;
        int32 Count = 0;
        for (int32 GroupIndex=FirstGroup; GroupIndex<EndGroup; ++GroupIndex)
        {
            auto& Group = Groups[GroupIndex];
            if (Clip.IsValid)
            {
                Group.RemoveAll([&](const FTransform& T)
                {
                    const FVector P = T.GetTranslation()+Origin;
                    return P.X < Clip.Min.X || P.Y < Clip.Min.Y || P.X >= Clip.Max.X || P.Y >= Clip.Max.Y;
                });
            }
            Count += Group.Num();
        }
        auto* Points = FPCGContext::NewPointData_AnyThread(Context);
        Points->SetNumPoints(Count);
        Points->AllocateProperties(EPCGPointNativeProperties::Transform | EPCGPointNativeProperties::Seed | EPCGPointNativeProperties::MetadataEntry);
        auto Transforms = Points->GetTransformValueRange(false);
        auto Seeds = Points->GetSeedValueRange(false);
        auto Entries = Points->GetMetadataEntryValueRange(false);
        auto* Layer = Points->Metadata->CreateAttribute<int32>(FName(TEXT("PaletteIndex")),0,false,false);
        auto* Species = Points->Metadata->CreateAttribute<int32>(FName(TEXT("ShrubVariant")),0,false,false);
        auto* VineSpecies=Index->IvyVines
            ? Points->Metadata->CreateAttribute<int32>(FName(TEXT("VineVariant")),0,false,false) : nullptr;
        auto* High=Index->BankShrubSplitM.IsSet()
            ? Points->Metadata->CreateAttribute<bool>(FName(TEXT("BankShrubHigh")),false,false,false) : nullptr;
        auto* Mesh = Points->Metadata->CreateAttribute<FSoftObjectPath>(FName(TEXT("Mesh")),FSoftObjectPath(),false,false);
        int32 I = 0;
        for (int32 GroupIndex=FirstGroup; GroupIndex<EndGroup; ++GroupIndex)
        {
            if (Groups[GroupIndex].IsEmpty()) continue;
            const int32 Slot=SlotForGroup(GroupIndex);
            const bool BankShrub=MeshGroupFor(GroupIndex)==BankShrubGroup;
            FSoftObjectPath Asset = Settings->MeshPalette.IsValidIndex(Slot)
                ? Settings->MeshPalette[Slot].ToSoftObjectPath() : FSoftObjectPath();
            if (const auto* Palette = Settings->AuthoredPalette.Get())
            {
                if (Asset.IsNull() || Asset == FSoftObjectPath(Palette->MeshForBand(Slot,false)))
                    Asset = FSoftObjectPath(Palette->MeshForBand(Slot,!Fine,Index->SlopeGround,BankShrub,GroupIndex==IvyGroup));
            }
            if (Asset.IsNull())
            {
                PCGE_LOG(Warning,GraphAndLog,FText::Format(NSLOCTEXT("Gam3Ravine","EmptySlot","Ravine palette slot {0} has points and no mesh."),FText::AsNumber(Slot)));
            }
            for (const auto& Local : Groups[GroupIndex])
            {
                Transforms[I] = Local;
                Transforms[I].AddToTranslation(Origin);
                Seeds[I] = int32(HashCombineFast(GetTypeHash(Key),HashCombineFast(GetTypeHash(Local.GetLocation()),uint32(Slot))));
                Entries[I] = Points->Metadata->AddEntry();
                Layer->SetValue(Entries[I],Slot);
                if (BankShrub) Species->SetValue(Entries[I],1);
                if (VineSpecies && GroupIndex==IvyGroup) VineSpecies->SetValue(Entries[I],1);
                if (High && GroupIndex==HighBankShrubGroup) High->SetValue(Entries[I],true);
                Mesh->SetValue(Entries[I],Asset);
                ++I;
            }
        }
        auto& Output = Context->OutputData.TaggedData.Emplace_GetRef();
        Output.Pin = PCGPinConstants::DefaultOutputLabel;
        Output.Data = Points;
        return true;
    }
};
}

UGam3RavinePointsSettings::UGam3RavinePointsSettings() { MeshPalette.SetNum(7); }

FPCGElementPtr UGam3RavinePointsSettings::CreateElement() const { return MakeShared<FRavinePointsElement>(); }
