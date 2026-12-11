#include "Gam3RavineWorld.h"
#include "Gam3RavinePalette.h"
#include "Gam3RavineMaterialParameters.h"
#include "RavineField.h"
#include "RavineRoute.h"
#include "RavineClosePolicy.h"
#include "RavineHorizon.h"
#include "RavineHorizonWire.h"
#include "RavineSkyline.h"
#include "RavineCell.h"

#include "Async/Async.h"
#include "Camera/PlayerCameraManager.h"
#include "CollisionQueryParams.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/SceneComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/App.h"
#include "Misc/Paths.h"
#include "Misc/ScopeExit.h"
#include "ProceduralMeshComponent.h"
#include "UObject/ConstructorHelpers.h"
#include "UObject/StrongObjectPtr.h"
#if WITH_DEV_AUTOMATION_TESTS
#include "Misc/AutomationTest.h"
#endif

using namespace Gam3RavineField;

namespace
{
const FLinearColor Colors[] = {{.05f,.19f,.07f}, {.12f,.28f,.09f}, {.18f,.35f,.09f}, {.30f,.39f,.11f},
                              {.27f,.26f,.23f}, {.10f,.29f,.13f}, {.09f,.22f,.09f}, {.21f,.16f,.09f}, {.05f,.23f,.25f}};

struct FTreeBatch
{
    int32 Slot=0,First=0;
    UInstancedStaticMeshComponent* Base=nullptr;
    UInstancedStaticMeshComponent* Close=nullptr;
    UStaticMesh* CloseMesh=nullptr;
    TArray<FTransform> Poses;
    TArray<FPrimitiveInstanceId> BaseIds;
    TMap<int32,FPrimitiveInstanceId> CloseIds;
    void Promote(int32 I)
    {
        Base->RemoveInstanceById(BaseIds[I]);
        CloseIds.Add(I,Close->AddInstanceById(Poses[I],false));
    }
    void Restore(int32 I,FPrimitiveInstanceId CloseId)
    {
        Close->RemoveInstanceById(CloseId);
        BaseIds[I]=Base->AddInstanceById(Poses[I],false);
    }
};
struct FRepresentation
{
    bool Fine = false;
    TArray<USceneComponent*> Components;
    TArray<FTreeBatch> Trees;
    void Destroy()
    {
        for (auto& B:Trees) if (B.Close) B.Close->DestroyComponent();
        Trees.Reset();
        for (USceneComponent* Component : Components) Component->DestroyComponent();
        Components.Reset();
    }
};
struct FRequest
{
    FIntPoint Key;
    bool Fine = false;
    uint16 PreviewMask = 0;
    TFuture<FPrepared> Future;
    TOptional<FPrepared> Data;
    FRepresentation Stage;
    int32 Group = 0, Offset = 0;
};
struct FDesired { FIntPoint Key; double DistSq; bool Fine; };

template<class T> T* CellComponent(AGam3RavineWorld& Owner, const FVector& Origin)
{
    T* Component = NewObject<T>(&Owner);
    Owner.AddInstanceComponent(Component);
    Component->SetupAttachment(Owner.GetRootComponent());
    Component->SetRelativeLocation(Origin);
    Component->SetCanEverAffectNavigation(false);
    Component->SetVisibility(false);
    return Component;
}
}

struct FGam3RavineStream
{
    FRavineField Field;
    TUniquePtr<FRavineRoute> Route;
    FHorizonStream Horizon;
    FSkylineStream Skyline;
    bool HasSkyline=false;
    TMap<FIntPoint,int32> NearPageCounts;
    uint64 NearPageRevision=0;

    static FIntPoint PageOf(FIntPoint Cell)
    {
        return {Gam3RavineWire::PageCoordinate(Cell.X),Gam3RavineWire::PageCoordinate(Cell.Y)};
    }
    void ChangeNearOwner(FIntPoint Cell,int32 Delta)
    {
        if (!HasSkyline) return;
        const auto Page=PageOf(Cell);
        int32& Count=NearPageCounts.FindOrAdd(Page);
        Count+=Delta;
        if (Count==0) { NearPageCounts.Remove(Page); ++NearPageRevision; }
        else if (Count==1 && Delta>0) ++NearPageRevision;
    }
    TMap<FIntPoint, FRepresentation> Resident;
    TArray<FDesired> Desired;
    TMap<FIntPoint, bool> Demand;
    TSet<FIntPoint> FailedFine, FailedProxy;
    TUniquePtr<FRequest> Request;
    FIntPoint LastViewerCell = FIntPoint(MAX_int32,MAX_int32);
    FVector2D LastView = FVector2D(1e20,1e20);
    uint8 PreviewMask = 0;
    TStrongObjectPtr<UStaticMesh> MediumGround, BankShrub, MediumBankShrub, Ivy;
    TStrongObjectPtr<UMaterialInstanceDynamic> CoverMaterial;
    bool HasCloseTrees=false,CloseDirty=true;
    int32 LastCloseBudget=-1;
    FVector LastCloseView=FVector(1.e20);

    TOptional<FDesired> NextCell(FIntPoint ViewerCell) const
    {
        // Only a published fine cell provides collision under the viewer. Keep its proxy live while upgrading.
        const bool* Wanted=Demand.Find(ViewerCell);
        const auto* UnderViewer=Resident.Find(ViewerCell);
        if (Wanted && *Wanted && (!UnderViewer || !UnderViewer->Fine) && !FailedFine.Contains(ViewerCell))
            return FDesired{ViewerCell,0.,true};
        if (!Desired.IsEmpty())
        {
            const auto& First=Desired[0];
            if (First.Fine && !Resident.Contains(First.Key) && !FailedFine.Contains(First.Key)) return First;
        }
        for (const auto& D:Desired)
            if (!Resident.Contains(D.Key) && !FailedProxy.Contains(D.Key)) return FDesired{D.Key,D.DistSq,false};
        for (const auto& D:Desired)
        {
            const auto* Old=Resident.Find(D.Key);
            if ((!Old || Old->Fine!=D.Fine) && !(D.Fine ? FailedFine : FailedProxy).Contains(D.Key)) return D;
        }
        return {};
    }

    uint16 PreviewForBand(bool Fine) const
    {
        uint16 Mask=PreviewMask;
        if ((Mask & (1u<<2)) && !(Fine ? BankShrub.IsValid() : MediumBankShrub.IsValid()))
            Mask |= uint8(1u<<BankShrubGroup);
        if ((Mask & (1u<<5)) && !Ivy.IsValid()) Mask |= uint16(1u<<IvyGroup);
        if (!Fine && MediumGround.IsValid()) Mask &= ~uint8(1u<<3);
        return Mask;
    }
};

namespace
{
bool BindCoverAtlas(AGam3RavineWorld& Owner,FGam3RavineStream& Stream,UMaterialInterface* Base,
    const TOptional<FCoverAtlas>& Descriptor,FName TextureName,FName MappingName)
{
    if (!Descriptor || !Base || !FApp::CanEverRender()) return true;
    UTexture* DefaultTexture=nullptr;
    FLinearColor DefaultMapping;
    if (!Base->GetTextureParameterValue(TextureName,DefaultTexture) || !Base->GetVectorParameterValue(MappingName,DefaultMapping))
        return true;

    const auto& Atlas=Descriptor.GetValue();
    TArray<uint8> Bytes;
    if (!ReadBytes(Atlas.Path,1,Atlas.Size*Atlas.Size,true,Bytes)) return false;
    auto* Texture=UTexture2D::CreateTransient(Atlas.Size,Atlas.Size,PF_G8);
    if (!Texture) return false;
    Texture->SRGB=false;
    Texture->CompressionSettings=TC_Masks;
    Texture->NeverStream=true;
    Texture->Filter=TF_Trilinear;
    Texture->AddressX=Texture->AddressY=TA_Clamp;
    auto& Mips=Texture->GetPlatformData()->Mips;
    auto* Mip=&Mips[0];
    int32 Size=Atlas.Size;
    for (;;)
    {
        Mip->BulkData.Lock(LOCK_READ_WRITE);
        FMemory::Memcpy(Mip->BulkData.Realloc(Bytes.Num()),Bytes.GetData(),Bytes.Num());
        Mip->BulkData.Unlock();
        if (Size==1) break;
        Bytes=DownsampleCover(Bytes,Size);
        Size/=2;
        Mip=new FTexture2DMipMap(Size,Size,1);
        Mips.Add(Mip);
    }
    Texture->UpdateResource();

    if (!Stream.CoverMaterial.IsValid())
        Stream.CoverMaterial.Reset(UMaterialInstanceDynamic::Create(Base,&Owner));
    auto* Material=Stream.CoverMaterial.Get();
    if (!Material) return false;
    Material->SetTextureParameterValue(TextureName,Texture);
    // For a pack without water, every rendered elevation is at least two metres above this value.
    const double WaterM=Stream.Field.WaterCm ? Stream.Field.WaterCm.GetValue()*.01 : Stream.Field.MinM-2.;
    Material->SetVectorParameterValue(MappingName,FLinearColor(Atlas.OriginM.X,Atlas.OriginM.Y,1./(Atlas.Size*Atlas.TexelM),WaterM));
    return true;
}

void UpdateCloseTrees(AGam3RavineWorld& Owner,FGam3RavineStream& S,const FVector& EyeCm,int32 Budget)
{
    if (!S.CloseDirty && Budget==S.LastCloseBudget && S.LastCloseView.Equals(EyeCm,1.)) return;
    S.LastCloseView=EyeCm;
    S.LastCloseBudget=Budget;
    S.CloseDirty=false;
    const double Width=S.Field.CellM*100.;
    Gam3RavineClose::Selection Selected(Budget);
    // Position metadata lives only with the eligible, published fine batches. Visit cells inside the exit radius.
    const int32 X0=FMath::FloorToInt((EyeCm.X-Gam3RavineClose::ExitCm)/Width);
    const int32 X1=FMath::FloorToInt((EyeCm.X+Gam3RavineClose::ExitCm)/Width);
    const int32 Y0=FMath::FloorToInt((EyeCm.Y-Gam3RavineClose::ExitCm)/Width);
    const int32 Y1=FMath::FloorToInt((EyeCm.Y+Gam3RavineClose::ExitCm)/Width);
    if (Selected.Limit>0)
    {
        for (int32 Y=Y0; Y<=Y1; ++Y) for (int32 X=X0; X<=X1; ++X)
        {
            const auto* Cell=S.Resident.Find({X,Y});
            if (!Cell) continue;
            for (const auto& B:Cell->Trees) for (int32 I=0; I<B.Poses.Num(); ++I)
            {
                const FTransform& T=B.Poses[I];
                const FVector P=T.GetTranslation();
                const double Height=(B.Slot==0 ? 1200. : 400.)*T.GetScale3D().Z;
                const double D=Gam3RavineClose::SpanDistanceSq(EyeCm.X-X*Width,EyeCm.Y-Y*Width,EyeCm.Z,P.X,P.Y,P.Z,Height);
                Selected.Consider({X,Y,B.Slot,B.First+I},D,B.CloseIds.Contains(I));
            }
        }
    }
    // Stable instance IDs survive removal from the middle of a batch. Each tree has one live owner.
    TArray<FTreeBatch*,TInlineAllocator<Gam3RavineClose::MaxTrees>> Vacated;
    for (auto& Cell:S.Resident) for (auto& B:Cell.Value.Trees)
    {
        for (auto It=B.CloseIds.CreateIterator(); It; ++It)
        {
            const int32 I=It.Key();
            if (Selected.Contains({Cell.Key.X,Cell.Key.Y,B.Slot,B.First+I})) continue;
            B.Restore(I,It.Value());
            It.RemoveCurrent();
        }
        if (B.Close && B.CloseIds.IsEmpty()) Vacated.Add(&B);
    }
    for (int32 N=0; N<Selected.Count; ++N)
    {
        const auto& K=Selected.Best[N].Tree;
        auto& Cell=S.Resident.FindChecked({K.X,K.Z});
        for (auto& B:Cell.Trees)
        {
            const int32 I=K.Ordinal-B.First;
            if (B.Slot!=K.Slot || !B.Poses.IsValidIndex(I)) continue;
            if (B.CloseIds.Contains(I)) break;
            if (!B.Close)
            {
                B.Close=CellComponent<UInstancedStaticMeshComponent>(Owner,{K.X*Width,K.Z*Width,0});
                B.Close->SetStaticMesh(B.CloseMesh);
                B.Close->SetCollisionEnabled(ECollisionEnabled::NoCollision);
                B.Close->SetRemoveSwap();
                B.Close->SetVisibility(true);
                B.Close->RegisterComponent();
            }
            B.Promote(I);
            break;
        }
    }
    for (FTreeBatch* B:Vacated) if (B->CloseIds.IsEmpty())
    {
        B->Close->DestroyComponent();
        B->Close=nullptr;
    }
}
}

AGam3RavineWorld::AGam3RavineWorld()
{
    PrimaryActorTick.bCanEverTick = true;
    SetRootComponent(CreateDefaultSubobject<USceneComponent>(TEXT("RavineOrigin")));
#if WITH_EDITORONLY_DATA
    bIsSpatiallyLoaded = false;
#endif
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Cone(TEXT("/Engine/BasicShapes/Cone.Cone"));
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Sphere(TEXT("/Engine/BasicShapes/Sphere.Sphere"));
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Cube(TEXT("/Engine/BasicShapes/Cube.Cube"));
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Cylinder(TEXT("/Engine/BasicShapes/Cylinder.Cylinder"));
    static ConstructorHelpers::FObjectFinder<UMaterialInterface> Base(TEXT("/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial"));
    PreviewMeshes = {Cone.Object, Cone.Object, Sphere.Object, Cone.Object, Cube.Object, Cylinder.Object, Sphere.Object};
    PreviewBase = Base.Object;
    Palette.SetNum(7);
}
AGam3RavineWorld::~AGam3RavineWorld() = default;

void AGam3RavineWorld::ConfigureAcceptanceRoute(const FString& Path)
{
    RoutePath = Path;
}

void AGam3RavineWorld::BeginPlay()
{
    Super::BeginPlay();
    Stream = MakePimpl<FGam3RavineStream>();
    if (!RelativePath(WorldDirectory) || !LoadField(FPaths::ProjectContentDir()/WorldDirectory, Stream->Field,true))
    {
        UE_LOG(LogTemp, Error, TEXT("Gam3Ravine: invalid or missing manifest in Content/%s"), *WorldDirectory);
        if (!RoutePath.IsEmpty()) FRavineRoute::ReportError(TEXT("Invalid or missing ravine manifest"));
        SetActorTickEnabled(false);
        return;
    }
    if (AuthoredPalette)
    {
        Palette.SetNum(7);
        if (!Palette[2] || Palette[2] == AuthoredPalette->MeshForBand(2,false))
        {
            Stream->BankShrub.Reset(AuthoredPalette->MeshForBand(2,false,false,true));
            Stream->MediumBankShrub.Reset(AuthoredPalette->MeshForBand(2,true,false,true));
        }
        if (!Palette[5] || Palette[5] == AuthoredPalette->MeshForBand(5,false))
            Stream->Ivy.Reset(AuthoredPalette->IvyMesh.Get());
        if (!Palette[3] || Palette[3] == AuthoredPalette->MeshForBand(3,false))
            Stream->MediumGround.Reset(AuthoredPalette->MeshForBand(3,true,Stream->Field.SlopeGround));
        for (int32 Slot=0; Slot<7; ++Slot)
        {
            if (!Palette[Slot] && AuthoredPalette->Meshes.IsValidIndex(Slot)) Palette[Slot] = AuthoredPalette->Meshes[Slot];
        }
        for (int32 Slot=0; Slot<2; ++Slot)
            Stream->HasCloseTrees|=AuthoredPalette->CloseMeshes.IsValidIndex(Slot) && AuthoredPalette->CloseMeshes[Slot] &&
                AuthoredPalette->Meshes.IsValidIndex(Slot) && Palette[Slot] && AuthoredPalette->Meshes[Slot]==Palette[Slot];
        if (!TerrainMaterial) TerrainMaterial = AuthoredPalette->TerrainMaterial;
    }
    for (int32 I=0; I<7; ++I)
    {
        if (!Palette.IsValidIndex(I) || !Palette[I])
        {
            if (!PreviewMeshes[I])
            {
                UE_LOG(LogTemp, Error, TEXT("Gam3Ravine: missing preview and project mesh for slot %d"), I);
                if (!RoutePath.IsEmpty()) FRavineRoute::ReportError(TEXT("Missing ravine palette mesh"));
                SetActorTickEnabled(false);
                return;
            }
            Stream->PreviewMask |= uint8(1u<<I);
        }
    }
    for (const FLinearColor& Color : Colors)
    {
        auto* Mat = PreviewBase ? UMaterialInstanceDynamic::Create(PreviewBase,this) : nullptr;
        if (Mat) Mat->SetVectorParameterValue(TEXT("Color"), Color);
        PreviewMaterials.Add(Mat);
    }
    auto* BaseTerrain=TerrainMaterial ? TerrainMaterial.Get() : PreviewMaterials[7].Get();
    if (!BindCoverAtlas(*this,*Stream,BaseTerrain,Stream->Field.GroundCover,Gam3RavineMaterial::CoverTexture,Gam3RavineMaterial::CoverMapping) ||
        !BindCoverAtlas(*this,*Stream,BaseTerrain,Stream->Field.MossCover,Gam3RavineMaterial::MossTexture,Gam3RavineMaterial::MossMapping))
    {
        UE_LOG(LogTemp,Error,TEXT("Gam3Ravine: could not load a declared terrain cover atlas in %s"),*WorldDirectory);
        if (!RoutePath.IsEmpty()) FRavineRoute::ReportError(TEXT("Invalid ravine terrain cover atlas"));
        SetActorTickEnabled(false);
        return;
    }
    Stream->HasSkyline=Stream->Field.Skyline.IsValid();
    Stream->Skyline.Start(Stream->Field);
    UE_LOG(LogTemp, Display, TEXT("Gam3Ravine: indexed %d cells"), Stream->Field.Cells.Num());
    if (!RoutePath.IsEmpty())
    {
        Stream->Route = MakeUnique<FRavineRoute>();
        Stream->Route->Start(RoutePath, FPaths::ProjectContentDir()/WorldDirectory/TEXT("world.json"));
    }
}

void AGam3RavineWorld::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    APlayerController* PC = GetWorld()->GetFirstPlayerController();
    // Record what this tick published for the current player view before setting the next route pose.
    ON_SCOPE_EXIT { if (Stream && Stream->Route) Stream->Route->Tick(*this, PC); };
    if (!PC || !PC->PlayerCameraManager || !Stream) return;
    auto& S = *Stream;
    const FVector Local = GetActorTransform().InverseTransformPosition(PC->PlayerCameraManager->GetCameraLocation())/100.;
    const FVector2D View(Local.X, Local.Y);
    const double Size = S.Field.CellM;
    const FIntPoint ViewerCell(FMath::FloorToInt(View.X/Size),FMath::FloorToInt(View.Y/Size));
    if (S.LastViewerCell!=ViewerCell || FVector2D::DistSquared(View,S.LastView) >= 1.)
    {
        S.LastView = View;
        S.LastViewerCell=ViewerCell;
        S.Horizon.UpdateDemand(S.Field,View,HorizonRadiusM,MaxResidentHorizonPages);
        S.Desired.Reset();
        S.Demand.Reset();
        // Limit index lookups independently of the size of the manifest.
        const double Radius = FMath::Clamp(double(ProxyRadiusM), 0., 32.*Size);
        const double Fine = FMath::Clamp(double(FineRadiusM), 0., Radius);
        const int32 Span = FMath::CeilToInt(Radius/Size)+1;
        for (int32 DZ=-Span; DZ<=Span; ++DZ)
        {
            for (int32 DX=-Span; DX<=Span; ++DX)
            {
                const FIntPoint Key=ViewerCell+FIntPoint(DX,DZ);
                if (!S.Field.Cells.Contains(Key)) continue;
                const double MinX = double(Key.X)*Size, MinZ = double(Key.Y)*Size;
                const FVector2D Closest(FMath::Clamp(View.X,MinX,MinX+Size),FMath::Clamp(View.Y,MinZ,MinZ+Size));
                const double D = FVector2D::DistSquared(View,Closest);
                if (D <= Radius*Radius) S.Desired.Add({Key,D,D<=Fine*Fine});
            }
        }
        S.Desired.Sort([ViewerCell](const FDesired& A,const FDesired& B)
        {
            if (A.DistSq != B.DistSq) return A.DistSq < B.DistSq;
            if ((A.Key==ViewerCell)!=(B.Key==ViewerCell)) return A.Key==ViewerCell;
            if (A.Key.X != B.Key.X) return A.Key.X < B.Key.X;
            return A.Key.Y < B.Key.Y;
        });
        S.Desired.SetNum(FMath::Min(S.Desired.Num(),FMath::Clamp(MaxResidentCells,1,512)));
        for (const auto& D : S.Desired) S.Demand.Add(D.Key,D.Fine);
    }
    UMaterialInterface* GroundMaterial=S.CoverMaterial.IsValid() ? S.CoverMaterial.Get() :
        (TerrainMaterial ? TerrainMaterial.Get() : PreviewMaterials[7].Get());
    const bool PreviewCrown=(S.PreviewMask & (1u<<6))!=0;
    UStaticMesh* Crown=bRenderPackedVegetation ? (PreviewCrown ? PreviewMeshes[6].Get() : Palette[6].Get()) : nullptr;
    UStaticMesh* SkylineCanopy=bRenderPackedVegetation && AuthoredPalette && AuthoredPalette->SkylineCanopyMesh ?
        AuthoredPalette->SkylineCanopyMesh.Get() : Crown;
    const bool PreviewCanopy=PreviewCrown && SkylineCanopy==Crown;
    // Reconcile after all near/horizon publications and before the route samples this tick.
    ON_SCOPE_EXIT
    {
        if (S.HasSkyline) S.Skyline.Tick(*this,GroundMaterial,SkylineCanopy,
            PreviewCanopy ? PreviewMaterials[6].Get() : nullptr,PreviewCanopy,S.PageOf(ViewerCell),S.Field.Cells.Contains(ViewerCell),
            S.NearPageRevision+S.Horizon.PageRevision(),[&](FIntPoint Page)
            { return S.NearPageCounts.Contains(Page) || S.Horizon.HasPublishedPage(Page); });
    };
    S.Horizon.Tick(*this,S.Field,[&](FIntPoint Key){return S.Resident.Contains(Key);},
        Crown,
        PreviewCrown ? PreviewMaterials[6].Get() : nullptr,GroundMaterial,
        WaterMaterial ? WaterMaterial.Get() : PreviewMaterials[8].Get(),S.PreviewMask);
    // A teleport may evict the entire old window. Retire at most one cell this frame.
    for (auto It=S.Resident.CreateIterator(); It; ++It)
    {
        if (S.Demand.Contains(It.Key()) || S.Horizon.WaitingForReplacement(It.Key())) continue;
        S.ChangeNearOwner(It.Key(),-1);
        S.Horizon.SetCovered(It.Key(),false);
        It.Value().Destroy();
        It.RemoveCurrent();
        S.CloseDirty=true;
        break;
    }
    if (S.HasCloseTrees) UpdateCloseTrees(*this,S,Local*100.,bRenderPackedVegetation ? MaxCloseTrees : 0);
    if (!S.Request)
    {
        const TOptional<FDesired> Next=S.NextCell(ViewerCell);
        if (Next.IsSet())
        {
            auto& R = *(S.Request = MakeUnique<FRequest>());
            R.Key = Next->Key;
            R.Stage.Fine = R.Fine = Next->Fine;
            R.PreviewMask=S.PreviewForBand(R.Fine);
            R.Future = Async(EAsyncExecution::ThreadPool, [Files=S.Field.Cells[R.Key], Fine=R.Fine,
                Grid=S.Field.Grid, CellM=Size, MinM=S.Field.MinM, MaxM=S.Field.MaxM,
                Limit=FMath::Clamp(MaxRecordsPerCell,1,1000000), Mask=R.PreviewMask, Vegetation=bRenderPackedVegetation, Water=S.Field.WaterCm,
                Adaptive=S.Field.AdaptiveMedium, SlopeGround=S.Field.SlopeGround, BankShrubs=S.Field.BankShrubs, SplitM=S.Field.BankShrubSplitM, IvyVines=S.Field.IvyVines]()
            {
                return PrepareCell(Files,Fine,Grid,CellM,MinM,MaxM,Limit,Mask,Vegetation,Water,Adaptive,SlopeGround,BankShrubs,SplitM,IvyVines);
            });
        }
        return;
    }
    auto& R = *S.Request;
    if (!R.Data.IsSet() && !R.Future.IsReady()) return;
    const bool* Wanted = S.Demand.Find(R.Key);
    if (!Wanted || (R.Fine && !*Wanted) || (!R.Fine && *Wanted && S.Resident.Contains(R.Key)))
    {
        R.Stage.Destroy();
        S.Request.Reset();
        return;
    }
    const FVector Origin(R.Key.X*Size*100.,R.Key.Y*Size*100.,0);
    if (!R.Data.IsSet())
    {
        R.Data.Emplace(R.Future.Consume());
        if (!R.Data->Valid)
        {
            UE_LOG(LogTemp,Error,TEXT("Gam3Ravine: invalid %s cell %d,%d or record limit exceeded"),
                R.Fine ? TEXT("fine") : TEXT("proxy"), R.Key.X,R.Key.Y);
            (R.Fine ? S.FailedFine : S.FailedProxy).Add(R.Key);
            S.Request.Reset();
            return;
        }
        auto* Surface = CellComponent<UProceduralMeshComponent>(*this,Origin);
        Surface->SetCollisionEnabled(ECollisionEnabled::NoCollision);
        Surface->SetCollisionResponseToAllChannels(ECR_Block);
        Surface->SetCollisionObjectType(ECC_WorldStatic);
        Surface->SetCustomPrimitiveDataFloat(0,R.Key.X*Size);
        Surface->SetCustomPrimitiveDataFloat(1,R.Key.Y*Size);
        Surface->SetMaterial(0,GroundMaterial);
        Surface->CreateMeshSection_LinearColor(0,R.Data->Vertices,R.Data->Indices,R.Data->Normals,R.Data->UVs,
            R.Data->HorizontalM,R.Data->HeightAndWetness,R.Data->Gradient,{}, {},R.Fine);
        if (!R.Data->Water.ProcIndexBuffer.IsEmpty())
        {
            Surface->SetMaterial(1,WaterMaterial ? WaterMaterial : PreviewMaterials[8]);
            Surface->SetProcMeshSection(1,R.Data->Water);
        }
        Surface->RegisterComponent();
        R.Stage.Components.Add(Surface);
        return;
    }
    const int32 Budget = FMath::Clamp(InstancesPerTick,1,16384);
    for (; R.Group < PlacementGroups; ++R.Group)
    {
        const auto& Transforms = R.Data->Groups[R.Group];
        if (R.Offset == Transforms.Num()) { R.Offset=0; continue; }
        auto* Batch = CellComponent<UInstancedStaticMeshComponent>(*this,Origin);
        const int32 Slot=SlotForGroup(R.Group);
        const int32 MeshGroup=MeshGroupFor(R.Group);
        UStaticMesh* Mesh = !R.Fine && R.Group == 3 ? S.MediumGround.Get() : nullptr;
        if (MeshGroup==BankShrubGroup) Mesh=R.Fine ? S.BankShrub.Get() : S.MediumBankShrub.Get();
        if (MeshGroup==IvyGroup) Mesh=S.Ivy.Get();
        const bool Preview = (R.PreviewMask & (1u<<MeshGroup)) != 0;
        if (!Mesh) Mesh = Preview ? PreviewMeshes[Slot].Get() : Palette[Slot].Get();
        Batch->SetStaticMesh(Mesh);
        if (Preview && PreviewMaterials[Slot]) Batch->SetMaterial(0,PreviewMaterials[Slot]);
        Batch->SetCollisionEnabled(ECollisionEnabled::NoCollision);
        Batch->SetCastShadow(R.Group != 3 && R.Group != 6);
        const int32 Count = FMath::Min(Budget,Transforms.Num()-R.Offset);
        TArray<FTransform> Slice(Transforms.GetData()+R.Offset,Count);
        const bool TrackClose=S.HasCloseTrees && R.Fine && R.Group<2 && !Preview && AuthoredPalette &&
            AuthoredPalette->CloseMeshes.IsValidIndex(R.Group) && AuthoredPalette->CloseMeshes[R.Group] &&
            AuthoredPalette->Meshes.IsValidIndex(R.Group) && AuthoredPalette->Meshes[R.Group]==Palette[R.Group];
        if (TrackClose)
        {
            auto& B=R.Stage.Trees.AddDefaulted_GetRef();
            B.Base=Batch; B.Slot=R.Group; B.First=R.Offset; B.CloseMesh=AuthoredPalette->CloseMeshes[R.Group];
            B.Poses=MoveTemp(Slice);
            Batch->SetRemoveSwap();
            B.BaseIds=Batch->AddInstancesById(B.Poses,false,false);
        }
        else Batch->AddInstances(Slice,false,false,false);
        Batch->RegisterComponent();
        R.Stage.Components.Add(Batch);
        R.Offset += Count;
        return;
    }
    // Commit one complete representation. The incumbent stayed visible throughout IO and component preparation.
    for (auto* Component : R.Stage.Components) Component->SetVisibility(true);
    if (R.Fine)
    {
        CastChecked<UProceduralMeshComponent>(R.Stage.Components[0])->SetCollisionEnabled(ECollisionEnabled::QueryAndPhysics);
    }
    if (auto* Old = S.Resident.Find(R.Key)) Old->Destroy();
    else S.ChangeNearOwner(R.Key,1);
    S.Resident.Add(R.Key,MoveTemp(R.Stage));
    S.CloseDirty=true;
    S.Horizon.SetCovered(R.Key,true);
    UE_LOG(LogTemp,Verbose,TEXT("Gam3Ravine: activated %s %d,%d (%d resident)"),
        R.Fine ? TEXT("fine") : TEXT("proxy"),R.Key.X,R.Key.Y,S.Resident.Num());
    S.Request.Reset();
}

bool AGam3RavineWorld::IsFineTerrainReady(const FVector& WorldPosition) const
{
    if (!Stream || Stream->Field.CellM <= 0) return false;
    const FVector P = GetActorTransform().InverseTransformPosition(WorldPosition)/(100.*Stream->Field.CellM);
    const FRepresentation* Cell = Stream->Resident.Find(FIntPoint(FMath::FloorToInt(P.X),FMath::FloorToInt(P.Y)));
    return Cell && Cell->Fine;
}

FRavineRouteStatus AGam3RavineWorld::GetRouteStatus(const FVector& Eye) const
{
    FRavineRouteStatus Out;
    if (!Stream) return Out;
    const auto& S = *Stream;
    const FVector Local = GetActorTransform().InverseTransformPosition(Eye);
    const FVector2D View(Local.X / 100., Local.Y / 100.);
    const FIntPoint Center(FMath::FloorToInt(View.X/S.Field.CellM),FMath::FloorToInt(View.Y/S.Field.CellM));
    for (int32 Y=-1; Y<=1; ++Y) for (int32 X=-1; X<=1; ++X)
    {
        const auto Key=Center+FIntPoint(X,Y);
        if (!S.Field.Cells.Contains(Key)) continue;
        ++Out.ObserverChecked;
        if (!S.Resident.Contains(Key) && !S.Horizon.HasVisibleChild(Key)) ++Out.ObserverMissing;
    }
    if (const auto* Viewer=S.Resident.Find(Center); Viewer && Viewer->Fine)
    {
        const auto& Transform=GetActorTransform();
        const FVector Top=Transform.TransformPosition({Local.X,Local.Y,(S.Field.MaxM+1.)*100.});
        const FVector Bottom=Transform.TransformPosition({Local.X,Local.Y,(S.Field.MinM-1.)*100.});
        auto* Surface=CastChecked<UProceduralMeshComponent>(Viewer->Components[0]);
        FHitResult Hit;
        Out.ViewerCollision=Surface->LineTraceComponent(Hit,Top,Bottom,FCollisionQueryParams(NAME_None,true));
    }
    Out.Settled = FVector2D::DistSquared(View,S.LastView) < 1. && !S.Request && S.Resident.Num() == S.Demand.Num();
    if (S.HasCloseTrees) Out.Settled &= !S.CloseDirty && S.LastCloseView.Equals(Local,1.);
    for (const auto& Cell : S.Resident)
    {
        const bool* Wanted = S.Demand.Find(Cell.Key);
        Out.Settled &= Wanted && *Wanted == Cell.Value.Fine;
        if (Cell.Value.Fine) ++Out.Fine; else ++Out.Medium;
        for (const auto& Tree : Cell.Value.Trees) Out.Close += Tree.CloseIds.Num();
    }
    for (const auto& D : S.Demand) Out.Failed |= (D.Value ? S.FailedFine : S.FailedProxy).Contains(D.Key);
    Out.SkylinePages=S.Skyline.VisiblePages();
    Out.SkylineStands=S.Skyline.VisibleStands();
    if (S.Field.Cells.Contains(Center)) Out.Settled &= S.Skyline.Ready();
    Out.Settled &= S.Horizon.GetRouteStatus(Out.Horizon, Out.Pages, Out.Failed);
    return Out;
}

void AGam3RavineWorld::EndPlay(const EEndPlayReason::Type Reason)
{
    if (Stream)
    {
        if (Stream->Route) Stream->Route->Stop();
        if (Stream->Request)
        {
            Stream->Request->Stage.Destroy();
            if (Stream->Request->Future.IsValid()) Stream->Request->Future.Wait();
        }
        Stream->Skyline.Clear();
        Stream->Horizon.Clear();
        for (auto& Entry : Stream->Resident) Entry.Value.Destroy();
        Stream.Reset();
    }
    Super::EndPlay(Reason);
}


#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRavineViewerPriorityTest,"Gam3.Ravine.ViewerCellPriority",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FRavineViewerPriorityTest::RunTest(const FString& Parameters)
{
    FGam3RavineStream S;
    const FIntPoint Viewer(-1,0), Neighbor(-2,0), Background(3,1);
    S.Desired={{Neighbor,0.,true},{Viewer,0.,true},{Background,100.,false}};
    for (const auto& D:S.Desired) S.Demand.Add(D.Key,D.Fine);
    S.Resident.Add(Neighbor).Fine=true;
    S.Resident.Add(Viewer).Fine=false;
    auto Expect=[&](const TCHAR* Name,FIntPoint Key,bool Fine)
    {
        const auto Next=S.NextCell(Viewer);
        TestTrue(Name,Next.IsSet() && Next->Key==Key && Next->Fine==Fine);
    };
    Expect(TEXT("Occupied proxy upgrades before missing background"),Viewer,true);
    S.FailedFine.Add(Viewer);
    Expect(TEXT("Failed viewer fine allows pending background"),Background,false);
    S.FailedFine.Reset();
    S.Resident.Remove(Viewer);
    Expect(TEXT("Absent signed viewer gets fine"),Viewer,true);
    S.Resident.Add(Viewer).Fine=true;
    Expect(TEXT("Published fine resumes distance-ordered proxies"),Background,false);
    S.Resident.Add(Background).Fine=false;
    TestFalse(TEXT("No request after every demand is satisfied"),S.NextCell(Viewer).IsSet());
    return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRavineBankPreviewTest,"Gam3.Ravine.BankShrubPreview",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FRavineBankPreviewTest::RunTest(const FString& Parameters)
{
    FGam3RavineStream Stream;
    Stream.PreviewMask=1u<<2;
    Stream.MediumBankShrub.Reset(NewObject<UStaticMesh>());
    const Gam3RavineWire::Record Bank{0,0,0,0,1,2,0,true};
    const auto Fine=PlacementTransform(Bank,Stream.PreviewForBand(true));
    const auto Medium=PlacementTransform(Bank,Stream.PreviewForBand(false));
    TestTrue(TEXT("Only fine uses centered preview mesh"),Fine.GetLocation().Equals(FVector(0,0,60)));
    TestTrue(TEXT("Medium mesh keeps its authored pivot and size"),
             Medium.GetLocation().IsNearlyZero() && Medium.GetScale3D().Equals(FVector::OneVector));
    TestTrue(TEXT("Ordinary shrubs still use preview"),(Stream.PreviewForBand(false) & (1u<<2))!=0);
    return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRavineCloseOwnershipTest,"Gam3.Ravine.CloseOwnership",
    EAutomationTestFlags::EditorContext|EAutomationTestFlags::EngineFilter)

bool FRavineCloseOwnershipTest::RunTest(const FString& Parameters)
{
    FTreeBatch B;
    B.Base=NewObject<UInstancedStaticMeshComponent>();
    B.Close=NewObject<UInstancedStaticMeshComponent>();
    auto* Cube=LoadObject<UStaticMesh>(nullptr,TEXT("/Engine/BasicShapes/Cube.Cube"));
    if (!Cube) return false;
    for (auto* Batch:{B.Base,B.Close})
    {
        Batch->SetStaticMesh(Cube);
        Batch->SetCanEverAffectNavigation(false);
        Batch->SetRemoveSwap();
    }
    for (int32 I=0; I<4; ++I) B.Poses.Emplace(FVector(37*I,0,10));
    B.BaseIds=B.Base->AddInstancesById(B.Poses,false,false);
    B.Promote(1);
    B.Promote(3);
    TestEqual(TEXT("Two baseline instances remain"),B.Base->GetInstanceCount(),2);
    TestEqual(TEXT("Two close owners"),B.Close->GetInstanceCount(),2);
    B.Restore(1,B.CloseIds.FindChecked(1));
    B.CloseIds.Remove(1);
    TestEqual(TEXT("Restored one ordinary tree"),B.Base->GetInstanceCount(),3);
    TestEqual(TEXT("One close owner remains"),B.Close->GetInstanceCount(),1);
    for (int32 I=0; I<4; ++I)
    {
        const auto* Batch=I==3 ? B.Close : B.Base;
        const auto Id=I==3 ? B.CloseIds.FindChecked(I) : B.BaseIds[I];
        FTransform Pose;
        TestTrue(TEXT("Stable ID still resolves to the original transform"),Batch->GetInstanceTransform(Batch->GetInstanceIndexForId(Id),Pose) && Pose.Equals(B.Poses[I]));
    }
    return true;
}
#endif
