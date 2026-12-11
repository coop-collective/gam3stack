#include "Gam3RavineImportCommandlet.h"
#include "Gam3RavinePalette.h"
#include "Gam3RavinePoints.h"
#include "RavineTerrainMaterial.h"
#include "AssetCompilingManager.h"
#include "AssetImportTask.h"
#include "AssetRegistry/AssetRegistryModule.h"
#include "AssetToolsModule.h"
#include "Data/PCGBasePointData.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "FileHelpers.h"
#include "HAL/FileManager.h"
#include "Json.h"
#include "Materials/Material.h"
#include "MeshDescription.h"
#include "Metadata/PCGMetadata.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "PCGContext.h"
#include "PCGElement.h"
#include "UObject/Package.h"
#include "UObject/StrongObjectPtr.h"

namespace
{
const TCHAR* SlotNames[]={TEXT("Canopy"),TEXT("Subcanopy"),TEXT("Shrub"),TEXT("Ground"),TEXT("Rock"),TEXT("Vine"),TEXT("CanopyProxy")};
const double HeightCm[]={1200,400,120,35,600,200,1000};
const TCHAR* SurfaceNames[]={TEXT("forestFloor"),TEXT("cliff"),TEXT("riverbed")};
const TCHAR* ChannelNames[]={TEXT("color"),TEXT("normal"),TEXT("orm")};

TSharedPtr<FJsonObject> ReadJson(const FString& File)
{
    FString Text;
    TSharedPtr<FJsonObject> Root;
    if (!FFileHelper::LoadFileToString(Text,*File) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text),Root)) return nullptr;
    return Root;
}

bool ResolveInput(const FString& Base,const FString& Relative,const TCHAR* Extension,FString& File)
{
    File=FPaths::ConvertRelativePathToFull(Base/Relative);
    return FPaths::IsRelative(Relative) && FPaths::IsUnderDirectory(File,Base) &&
        (!Extension || FPaths::GetExtension(File).Equals(Extension,ESearchCase::IgnoreCase)) && FPaths::FileExists(File);
}

bool ReadPalette(const FString& Filename,FString (&Meshes)[7],FString (&Close)[7],FString (&Alternates)[6],FRavineSurface (&Surfaces)[3],bool& HasSurfaces)
{
    const auto Json=ReadJson(Filename);
    const TArray<TSharedPtr<FJsonValue>>* Models=nullptr;
    if (!Json || !Json->TryGetArrayField(TEXT("models"),Models) || Models->Num()!=7) return false;
    const FString Base=FPaths::GetPath(Filename);
    for (int32 I=0; I<7; ++I)
    {
        FString Path;
        if (!(*Models)[I]->TryGetString(Path) || !ResolveInput(Base,Path,TEXT("glb"),Meshes[I])) return false;
    }
    if (Json->HasField(TEXT("closeModels")))
    {
        const TArray<TSharedPtr<FJsonValue>>* Entries=nullptr;
        if (!Json->TryGetArrayField(TEXT("closeModels"),Entries) || Entries->Num()!=7) return false;
        for (int32 I=0; I<7; ++I)
        {
            const auto& Entry=(*Entries)[I];
            if (Entry->IsNull()) continue;
            FString Path;
            if (!Entry->TryGetString(Path) || !ResolveInput(Base,Path,TEXT("glb"),Close[I])) return false;
        }
    }
    const TCHAR* AlternateFields[]={TEXT("mediumGroundModel"),TEXT("slopeGroundModel"),TEXT("bankShrubModel"),TEXT("mediumBankShrubModel"),TEXT("ivyModel"),TEXT("skylineCanopyModel")};
    for (int32 I=0; I<UE_ARRAY_COUNT(AlternateFields); ++I)
    {
        const auto Model=Json->TryGetField(AlternateFields[I]);
        if (!Model.IsValid() || Model->IsNull()) continue;
        FString Path;
        if (Model->Type!=EJson::String || !Model->TryGetString(Path) ||
            !ResolveInput(Base,Path,TEXT("glb"),Alternates[I])) return false;
    }
    HasSurfaces=Json->HasField(TEXT("surfaces"));
    if (!HasSurfaces) return true;
    const TSharedPtr<FJsonObject>* Set=nullptr;
    if (!Json->TryGetObjectField(TEXT("surfaces"),Set)) return false;
    const double Defaults[]={3,4,2};
    for (int32 S=0; S<3; ++S)
    {
        const TSharedPtr<FJsonObject>* Obj=nullptr;
        if (!(*Set)->TryGetObjectField(SurfaceNames[S],Obj)) return false;
        Surfaces[S].TileM=Defaults[S];
        if ((*Obj)->HasField(TEXT("tileM")) && !(*Obj)->TryGetNumberField(TEXT("tileM"),Surfaces[S].TileM)) return false;
        if (!FMath::IsFinite(Surfaces[S].TileM) || Surfaces[S].TileM<=0) return false;
        for (int32 C=0; C<3; ++C)
        {
            FString Rel;
            if (!(*Obj)->TryGetStringField(ChannelNames[C],Rel) ||
                !ResolveInput(Base,Rel,TEXT("jpg"),Surfaces[S].Paths[C])) return false;
        }
    }
    return true;
}

template<class T> T* ImportOne(const FString& File,const FString& Destination)
{
    TStrongObjectPtr<UAssetImportTask> Task(NewObject<UAssetImportTask>());
    Task->Filename=File;
    Task->DestinationPath=Destination;
    Task->bAutomated=true;
    Task->bAsync=false;
    Task->bSave=false;
    FAssetToolsModule::GetModule().Get().ImportAssetTasks({Task.Get()});
    T* Found=nullptr;
    for (UObject* Object:Task->GetObjects())
    {
        if (auto* Typed=Cast<T>(Object))
        {
            if (Found && Typed!=Found) return nullptr;
            Found=Typed;
        }
    }
    return Found;
}

// glTF node transforms can be baked or stripped by the selected import pipeline.
// Establish the ground pivot and contract height from the actual imported vertices.
bool NormalizeMesh(UStaticMesh* Mesh,int32 Slot)
{
    auto* Source=Mesh->GetMeshDescription(0);
    if (!Source) return false;
    FBox Bounds(ForceInit);
    const FVector Scale=Mesh->GetSourceModel(0).BuildSettings.BuildScale3D;
    auto V=Source->GetVertexPositions();
    for (const auto Id:Source->Vertices().GetElementIDs()) Bounds+=FVector(V[Id])*Scale;
    if (!Bounds.IsValid || Bounds.GetSize().Z<=UE_SMALL_NUMBER) return false;
    // The vine's asymmetric upper root and hanging tip use the authored horizontal origin.
    const FVector Pivot=Slot==5 ? FVector(0.,0.,Bounds.Min.Z) : FVector(Bounds.GetCenter().X,Bounds.GetCenter().Y,Bounds.Min.Z);
    const double Factor=HeightCm[Slot]/Bounds.GetSize().Z;
    if (Pivot.IsNearlyZero(.01) && FMath::IsNearlyEqual(Factor,1.,.00001)) return true;
    for (int32 Lod=0; Lod<Mesh->GetNumSourceModels(); ++Lod)
    {
        auto* Desc=Mesh->GetMeshDescription(Lod);
        if (!Desc) continue;
        auto Positions=Desc->GetVertexPositions();
        auto& Build=Mesh->GetSourceModel(Lod).BuildSettings;
        for (const auto Id:Desc->Vertices().GetElementIDs())
            Positions[Id]=FVector3f((FVector(Positions[Id])*Build.BuildScale3D-Pivot)*Factor);
        Build.BuildScale3D=FVector::OneVector;
        Mesh->CommitMeshDescription(Lod);
    }
    Mesh->Build(true);
    Mesh->MarkPackageDirty();
    return true;
}

// Run the actual native element against the pack and check all per-slot counts
// and selected loaded asset paths, for both detail bands.
bool ValidateCell(const FString& WorldDirectory,UGam3RavinePalette* Palette)
{
    const FString Content=FPaths::ConvertRelativePathToFull(FPaths::ProjectContentDir());
    FString File;
    if (!ResolveInput(Content,WorldDirectory/TEXT("world.json"),TEXT("json"),File)) return false;
    const auto Manifest=ReadJson(File);
    const TArray<TSharedPtr<FJsonValue>>* Cells=nullptr;
    if (!Manifest || !Manifest->TryGetArrayField(TEXT("cells"),Cells) || Cells->IsEmpty()) return false;
    const TSharedPtr<FJsonObject>* Cell=nullptr;
    if (!(*Cells)[0]->TryGetObject(Cell)) return false;
    const TArray<TSharedPtr<FJsonValue>>* Counts=nullptr;
    FIntPoint Key;
    if (!(*Cell)->TryGetNumberField(TEXT("x"),Key.X) || !(*Cell)->TryGetNumberField(TEXT("z"),Key.Y) ||
        !(*Cell)->TryGetArrayField(TEXT("counts"),Counts) || Counts->Num()!=7) return false;
    FString Proxy,ProxyFile;
    if (!(*Cell)->TryGetStringField(TEXT("proxy"),Proxy) ||
        !ResolveInput(Content/WorldDirectory,Proxy,nullptr,ProxyFile)) return false;
    FString GroundMode;
    const bool SlopeGround=Manifest->TryGetStringField(TEXT("mediumGround"),GroundMode) &&
        GroundMode.Equals(TEXT("slope-v2"),ESearchCase::CaseSensitive);
    const int64 MediumBytes=IFileManager::Get().FileSize(*ProxyFile);
    for (int32 Pass=0; Pass<3; ++Pass)
    {
        int32 Seen[7]{};
        TStrongObjectPtr<UGam3RavinePointsSettings> S(NewObject<UGam3RavinePointsSettings>());
        S->bUseExecutionCell=false;
        S->Cell=Key;
        S->WorldDirectory=WorldDirectory;
        S->bCanopyProxy=Pass==1;
        S->bAllMediumPlacements=Pass==2;
        S->AuthoredPalette=Palette;
        FPCGDataCollection Input;
        Input.TaggedData.Emplace_GetRef().Data=S.Get();
        auto Element=S->GetElement();
        TUniquePtr<FPCGContext> Context(Element->Initialize(FPCGInitializeElementParams(&Input,nullptr,nullptr)));
        Context->InitializeSettings();
        Context->AsyncState.NumAvailableTasks=1;
        while (!Element->Execute(Context.Get())) {}
        if (Context->OutputData.TaggedData.Num()!=1) return false;
        const auto* Points=Cast<UPCGBasePointData>(Context->OutputData.TaggedData[0].Data);
        if (!Points) return false;
        auto* Layer=Points->Metadata->GetConstTypedAttribute<int32>(TEXT("PaletteIndex"));
        auto* Mesh=Points->Metadata->GetConstTypedAttribute<FSoftObjectPath>(TEXT("Mesh"));
        auto* Variant=Points->Metadata->GetConstTypedAttribute<int32>(TEXT("ShrubVariant"));
        const auto* VineVariant=Points->Metadata->GetConstTypedAttribute<int32>(TEXT("VineVariant"));
        if (!Layer || !Mesh || !Variant) return false;
        const auto Entries=Points->GetConstMetadataEntryValueRange();
        for (int32 I=0; I<Points->GetNumPoints(); ++I)
        {
            const auto Entry=Entries[I];
            int32 Slot=Layer->GetValueFromItemKey(Entry);
            const int32 Species=Variant->GetValueFromItemKey(Entry);
            const int32 Vine=VineVariant ? VineVariant->GetValueFromItemKey(Entry) : 0;
            if ((Vine!=0 && !(Slot==5 && Vine==1)) || (Species!=0 && !(Slot==2 && Species==1)) || Slot<0 || Slot>6 || (Pass==0 && Slot==6) || (Pass==1 && Slot!=6) || (Pass==2 && Slot==0) ||
                Mesh->GetValueFromItemKey(Entry)!=FSoftObjectPath(Palette->MeshForBand(Slot,Pass!=0,SlopeGround,Species==1,Vine==1))) return false;
            ++Seen[Slot];
        }
        UE_LOG(LogTemp,Display,TEXT("Ravine PCG cell (%d,%d) %s: %d points"),Key.X,Key.Y,Pass==0 ? TEXT("fine") : Pass==1 ? TEXT("canopy") : TEXT("medium"),Points->GetNumPoints());
        if (Pass==2 && int64(Points->GetNumPoints())*24!=MediumBytes) return false;
        // Cell counts describe fine slots 0–5 and canopy slot 6, even when runtime medium foliage includes other layers.
        const int32 FirstSlot=Pass ? 6 : 0;
        const int32 EndSlot=Pass ? 7 : 6;
        for (int32 Slot=FirstSlot; Slot<EndSlot; ++Slot)
        {
            int32 Expected;
            if (!(*Counts)[Slot]->TryGetNumber(Expected) || Seen[Slot]!=Expected) return false;
        }
    }
    return true;
}

int32 Fail(const FString& Reason)
{
    UE_LOG(LogTemp,Error,TEXT("Gam3RavineImport: %s"),*Reason);
    return 1;
}
}

UGam3RavineImportCommandlet::UGam3RavineImportCommandlet()
{
    IsClient=false; IsServer=false; IsEditor=true; LogToConsole=true;
}

int32 UGam3RavineImportCommandlet::Main(const FString& Params)
{
    FString Source,Destination,WorldDirectory;
    if (!FParse::Value(*Params,TEXT("Palette="),Source) || !FParse::Value(*Params,TEXT("Destination="),Destination))
        return Fail(TEXT("Supply -Palette=/path/palette.json -Destination=/Game/NewRavineArt. Optional -WorldDirectory=RavineWorld verifies one generated cell."));
    Source=FPaths::ConvertRelativePathToFull(Source);
    const bool CheckPCG=FParse::Value(*Params,TEXT("WorldDirectory="),WorldDirectory);
    if (!Destination.StartsWith(TEXT("/Game/")) || !FPackageName::IsValidLongPackageName(Destination) ||
        IFileManager::Get().DirectoryExists(*FPackageName::LongPackageNameToFilename(Destination)))
        return Fail(TEXT("Destination must be a new project content folder under /Game/."));
    FString Models[7],CloseModels[7],Alternates[6];
    FRavineSurface Surfaces[3];
    bool HasSurfaces=false;
    if (!ReadPalette(Source,Models,CloseModels,Alternates,Surfaces,HasSurfaces)) return Fail(FString(TEXT("Invalid models or surface maps in "))+Source);
    TStrongObjectPtr<UGam3RavinePalette> Palette(NewObject<UGam3RavinePalette>(
        CreatePackage(*(Destination/TEXT("DA_RavinePalette"))),TEXT("DA_RavinePalette"),RF_Public|RF_Standalone));
    for (int32 I=0; I<7; ++I)
    {
        auto* Mesh=ImportOne<UStaticMesh>(Models[I],Destination/TEXT("Models")/SlotNames[I]);
        if (!Mesh) return Fail(FString(TEXT("Expected one static mesh in "))+Models[I]);
        FAssetCompilingManager::Get().FinishAllCompilation();
        if (!NormalizeMesh(Mesh,I)) return Fail(FString(TEXT("Invalid mesh geometry: "))+Models[I]);
        Palette->Meshes.Add(Mesh);
        UStaticMesh* Close=nullptr;
        if (!CloseModels[I].IsEmpty())
        {
            Close=ImportOne<UStaticMesh>(CloseModels[I],Destination/TEXT("CloseModels")/SlotNames[I]);
            if (!Close) return Fail(FString(TEXT("Expected one close static mesh in "))+CloseModels[I]);
            FAssetCompilingManager::Get().FinishAllCompilation();
            if (!NormalizeMesh(Close,I)) return Fail(FString(TEXT("Invalid close geometry: "))+CloseModels[I]);
        }
        Palette->CloseMeshes.Add(Close);
    }
    const int32 AlternateSlots[]={3,3,2,2,5,6};
    const TCHAR* AlternateFolders[]={TEXT("MediumModels/Ground"),TEXT("MediumModels/SlopeGround"),TEXT("Models/BankShrub"),TEXT("MediumModels/BankShrub"),TEXT("Models/Ivy"),TEXT("Models/SkylineCanopy")};
    for (int32 I=0; I<UE_ARRAY_COUNT(AlternateFolders); ++I)
    {
        if (Alternates[I].IsEmpty()) continue;
        auto* Mesh=ImportOne<UStaticMesh>(Alternates[I],Destination/AlternateFolders[I]);
        if (!Mesh) return Fail(FString(TEXT("Expected one alternate mesh in "))+Alternates[I]);
        FAssetCompilingManager::Get().FinishAllCompilation();
        if (!NormalizeMesh(Mesh,AlternateSlots[I])) return Fail(FString(TEXT("Invalid alternate geometry: "))+Alternates[I]);
        if (I==0) Palette->MediumGroundMesh=Mesh;
        else if (I==1) Palette->SlopeGroundMesh=Mesh;
        else if (I==2) Palette->BankShrubMesh=Mesh;
        else if (I==3) Palette->MediumBankShrubMesh=Mesh;
        else if (I==4) Palette->IvyMesh=Mesh;
        else Palette->SkylineCanopyMesh=Mesh;
    }
    if (HasSurfaces)
    {
        for (int32 S=0; S<3; ++S) for (int32 C=0; C<3; ++C)
        {
            auto* T=ImportOne<UTexture2D>(Surfaces[S].Paths[C],Destination/TEXT("Surfaces")/SurfaceNames[S]/ChannelNames[C]);
            if (!T) return Fail(FString(TEXT("Texture import failed: "))+Surfaces[S].Paths[C]);
            T->CompressionSettings=C==0 ? TC_Default : C==1 ? TC_Normalmap : TC_Masks;
            T->SRGB=C==0;
            T->bFlipGreenChannel=C==1;
            T->PostEditChange();
            T->MarkPackageDirty();
            Surfaces[S].Maps[C]=T;
        }
        Palette->TerrainMaterial=CreateRavineTerrainMaterial(Destination,Surfaces);
        if (!Palette->TerrainMaterial) return Fail(TEXT("Terrain material creation failed."));
    }
    if (CheckPCG && !ValidateCell(WorldDirectory,Palette.Get())) return Fail(TEXT("Native PCG cell validation failed."));
    FAssetRegistryModule::AssetCreated(Palette.Get());
    Palette->MarkPackageDirty();
    FAssetCompilingManager::Get().FinishAllCompilation();
    TArray<UPackage*> Packages;
    UEditorLoadingAndSavingUtils::GetDirtyContentPackages(Packages);
    Packages.RemoveAll([&](UPackage* Package){return !Package->GetName().StartsWith(Destination+TEXT("/"));});
    if (Packages.IsEmpty() || !UEditorLoadingAndSavingUtils::SavePackages(Packages,true)) return Fail(TEXT("Saving imported packages failed."));
    UE_LOG(LogTemp,Display,TEXT("Saved ravine project palette %s (%d packages)"),*Palette->GetPathName(),Packages.Num());
    return 0;
}
