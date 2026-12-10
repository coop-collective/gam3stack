#include "Gam3RavineWorld.h"
#include "Gam3RavinePalette.h"
#include "RavineField.h"
#include "RavineHorizon.h"
#include "RavineWire.h"

#include "Async/Async.h"
#include "Camera/PlayerCameraManager.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/SceneComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/Paths.h"
#include "ProceduralMeshComponent.h"
#include "UObject/ConstructorHelpers.h"

using namespace Gam3RavineField;

namespace
{
struct FPrepared
{
    bool Valid = false;
    double LowestCm = TNumericLimits<double>::Max();
    TArray<FVector> Vertices, Normals;
    TArray<FVector2D> UVs, HorizontalM, HeightAndWetness, Gradient;
    TArray<int32> Indices;
    TArray<FTransform> Groups[7];
};

const FLinearColor Colors[] = {{.05f,.19f,.07f}, {.12f,.28f,.09f}, {.18f,.35f,.09f}, {.30f,.39f,.11f},
                              {.27f,.26f,.23f}, {.10f,.29f,.13f}, {.09f,.22f,.09f}, {.21f,.16f,.09f}, {.05f,.23f,.25f}};

FPrepared Prepare(const FCellFiles& Files, bool Fine, int32 Grid, double CellM, double MinM, double MaxM,
                  int32 Limit, uint8 PreviewMask, bool Vegetation, TOptional<double> WaterCm)
{
    FPrepared Out;
    TArray<uint8> H;
    if (!ReadBytes(Files.Height, 2, Grid*Grid, true, H) ||
        (Vegetation && !ReadGroups(Fine ? Files.Objects : Files.Proxy,Fine,CellM,Limit,PreviewMask,Out.Groups))) return Out;
    const double Step = CellM*100 / (Grid-1);
    auto Sample = [&](int32 X, int32 Z) { return Gam3RavineWire::HeightCm(&H[(Z*Grid+X)*2], MinM, MaxM); };
    Out.Indices.Reserve(6*(Grid-1)*(Grid-1));
    for (int32 Z=0; Z<Grid; ++Z)
    {
        for (int32 X=0; X<Grid; ++X)
        {
            const int32 I = Z*Grid+X;
            const int32 X0 = FMath::Max(X-1,0), X1 = FMath::Min(X+1,Grid-1);
            const int32 Z0 = FMath::Max(Z-1,0), Z1 = FMath::Min(Z+1,Grid-1);
            const double Dx = (Sample(X1,Z)-Sample(X0,Z))/((X1-X0)*Step);
            const double Dz = (Sample(X,Z1)-Sample(X,Z0))/((Z1-Z0)*Step);
            const double Elevation = Sample(X,Z);
            Out.LowestCm = FMath::Min(Out.LowestCm,Elevation);
            Out.Vertices.Emplace(X*Step, Z*Step, Elevation);
            Out.Normals.Add(FVector(-Dx,-Dz,1).GetSafeNormal());
            Out.UVs.Emplace(double(X)/(Grid-1),double(Z)/(Grid-1));
            Out.HorizontalM.Emplace(X*Step*.01, Z*Step*.01);
            const double Wet = WaterCm.IsSet() ? 1.-FMath::SmoothStep(0.,240.,Elevation-WaterCm.GetValue()) : 0.;
            Out.HeightAndWetness.Emplace(Elevation*.01,Wet);
            Out.Gradient.Emplace(Dx,Dz);
            if (X+1<Grid && Z+1<Grid)
            {
                Out.Indices.Append({I,I+Grid,I+1, I+1,I+Grid,I+Grid+1});
            }
        }
    }
    Out.Valid = true;
    return Out;
}
struct FRepresentation
{
    bool Fine = false;
    TArray<USceneComponent*> Components;
    void Destroy()
    {
        for (USceneComponent* Component : Components) Component->DestroyComponent();
        Components.Reset();
    }
};
struct FRequest
{
    FIntPoint Key;
    bool Fine = false;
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
    FHorizonStream Horizon;
    TMap<FIntPoint, FRepresentation> Resident;
    TArray<FDesired> Desired;
    TMap<FIntPoint, bool> Demand;
    TSet<FIntPoint> FailedFine, FailedProxy;
    TUniquePtr<FRequest> Request;
    FVector2D LastView = FVector2D(1e20,1e20);
    uint8 PreviewMask = 0;
};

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

void AGam3RavineWorld::BeginPlay()
{
    Super::BeginPlay();
    Stream = MakePimpl<FGam3RavineStream>();
    if (!RelativePath(WorldDirectory) || !LoadField(FPaths::ProjectContentDir()/WorldDirectory, Stream->Field,true))
    {
        UE_LOG(LogTemp, Error, TEXT("Gam3Ravine: invalid or missing manifest in Content/%s"), *WorldDirectory);
        SetActorTickEnabled(false);
        return;
    }
    if (AuthoredPalette)
    {
        Palette.SetNum(7);
        for (int32 Slot=0; Slot<7; ++Slot)
        {
            if (!Palette[Slot] && AuthoredPalette->Meshes.IsValidIndex(Slot)) Palette[Slot] = AuthoredPalette->Meshes[Slot];
        }
        if (!TerrainMaterial) TerrainMaterial = AuthoredPalette->TerrainMaterial;
    }
    for (int32 I=0; I<7; ++I)
    {
        if (!Palette.IsValidIndex(I) || !Palette[I])
        {
            if (!PreviewMeshes[I])
            {
                UE_LOG(LogTemp, Error, TEXT("Gam3Ravine: missing preview and project mesh for slot %d"), I);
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
    UE_LOG(LogTemp, Display, TEXT("Gam3Ravine: indexed %d cells"), Stream->Field.Cells.Num());
}

void AGam3RavineWorld::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    APlayerController* PC = GetWorld()->GetFirstPlayerController();
    if (!PC || !PC->PlayerCameraManager || !Stream) return;
    auto& S = *Stream;
    const FVector Local = GetActorTransform().InverseTransformPosition(PC->PlayerCameraManager->GetCameraLocation())/100.;
    const FVector2D View(Local.X, Local.Y);
    const double Size = S.Field.CellM;
    if (FVector2D::DistSquared(View,S.LastView) >= 1.)
    {
        S.LastView = View;
        S.Horizon.UpdateDemand(S.Field,View,HorizonRadiusM,MaxResidentHorizonPages);
        S.Desired.Reset();
        S.Demand.Reset();
        // Limit index lookups independently of the size of the manifest.
        const double Radius = FMath::Clamp(double(ProxyRadiusM), 0., 32.*Size);
        const double Fine = FMath::Clamp(double(FineRadiusM), 0., Radius);
        const int32 CX = FMath::FloorToInt(View.X/Size), CZ = FMath::FloorToInt(View.Y/Size);
        const int32 Span = FMath::CeilToInt(Radius/Size)+1;
        for (int32 DZ=-Span; DZ<=Span; ++DZ)
        {
            for (int32 DX=-Span; DX<=Span; ++DX)
            {
                const FIntPoint Key(CX+DX,CZ+DZ);
                if (!S.Field.Cells.Contains(Key)) continue;
                const double MinX = double(Key.X)*Size, MinZ = double(Key.Y)*Size;
                const FVector2D Closest(FMath::Clamp(View.X,MinX,MinX+Size),FMath::Clamp(View.Y,MinZ,MinZ+Size));
                const double D = FVector2D::DistSquared(View,Closest);
                if (D <= Radius*Radius) S.Desired.Add({Key,D,D<=Fine*Fine});
            }
        }
        S.Desired.Sort([](const FDesired& A,const FDesired& B)
        {
            if (A.DistSq != B.DistSq) return A.DistSq < B.DistSq;
            if (A.Key.X != B.Key.X) return A.Key.X < B.Key.X;
            return A.Key.Y < B.Key.Y;
        });
        S.Desired.SetNum(FMath::Min(S.Desired.Num(),FMath::Clamp(MaxResidentCells,1,512)));
        for (const auto& D : S.Desired) S.Demand.Add(D.Key,D.Fine);
    }
    const bool PreviewCrown=(S.PreviewMask & (1u<<6))!=0;
    S.Horizon.Tick(*this,S.Field,[&](FIntPoint Key){return S.Resident.Contains(Key);},
        bRenderPackedVegetation ? (PreviewCrown ? PreviewMeshes[6].Get() : Palette[6].Get()) : nullptr,
        PreviewCrown ? PreviewMaterials[6].Get() : nullptr,TerrainMaterial ? TerrainMaterial.Get() : PreviewMaterials[7].Get(),
        WaterMaterial ? WaterMaterial.Get() : PreviewMaterials[8].Get(),S.PreviewMask);
    // A teleport may evict the entire old window. Retire at most one cell this frame.
    for (auto It=S.Resident.CreateIterator(); It; ++It)
    {
        if (S.Demand.Contains(It.Key()) || S.Horizon.WaitingForReplacement(It.Key())) continue;
        S.Horizon.SetCovered(It.Key(),false);
        It.Value().Destroy();
        It.RemoveCurrent();
        break;
    }
    if (!S.Request)
    {
        TOptional<FDesired> Next;
        // Give the arrival cell its collision first, then cover the whole view with inexpensive proxies.
        if (!S.Desired.IsEmpty())
        {
            const auto& First = S.Desired[0];
            if (First.Fine && !S.Resident.Contains(First.Key) && !S.FailedFine.Contains(First.Key)) Next = First;
        }
        for (const auto& D : S.Desired)
        {
            if (Next.IsSet()) break;
            if (!S.Resident.Contains(D.Key) && !S.FailedProxy.Contains(D.Key)) Next = FDesired{D.Key,D.DistSq,false};
        }
        for (const auto& D : S.Desired)
        {
            if (Next.IsSet()) break;
            auto* Old = S.Resident.Find(D.Key);
            if ((!Old || Old->Fine != D.Fine) && !(D.Fine ? S.FailedFine : S.FailedProxy).Contains(D.Key)) Next = D;
        }
        if (Next.IsSet())
        {
            auto& R = *(S.Request = MakeUnique<FRequest>());
            R.Key = Next->Key;
            R.Stage.Fine = R.Fine = Next->Fine;
            R.Future = Async(EAsyncExecution::ThreadPool, [Files=S.Field.Cells[R.Key], Fine=R.Fine,
                Grid=S.Field.Grid, CellM=Size, MinM=S.Field.MinM, MaxM=S.Field.MaxM,
                Limit=FMath::Clamp(MaxRecordsPerCell,1,1000000), Mask=S.PreviewMask, Vegetation=bRenderPackedVegetation, Water=S.Field.WaterCm]()
            {
                return Prepare(Files,Fine,Grid,CellM,MinM,MaxM,Limit,Mask,Vegetation,Water);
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
        Surface->SetMaterial(0,TerrainMaterial ? TerrainMaterial : PreviewMaterials[7]);
        Surface->CreateMeshSection_LinearColor(0,R.Data->Vertices,R.Data->Indices,R.Data->Normals,R.Data->UVs,
            R.Data->HorizontalM,R.Data->HeightAndWetness,R.Data->Gradient,{}, {},R.Fine);
        if (S.Field.WaterCm.IsSet() && R.Data->LowestCm < S.Field.WaterCm.GetValue())
        {
            const double Z = S.Field.WaterCm.GetValue(), W = Size*100.;
            const TArray<FVector> Water = {{0,0,Z},{W,0,Z},{0,W,Z},{W,W,Z}};
            const TArray<FVector> Up = {FVector::UpVector,FVector::UpVector,FVector::UpVector,FVector::UpVector};
            Surface->SetMaterial(1,WaterMaterial ? WaterMaterial : PreviewMaterials[8]);
            Surface->CreateMeshSection_LinearColor(1,Water,{0,2,1,1,2,3},Up,{{0,0},{1,0},{0,1},{1,1}}, {},{},false);
        }
        Surface->RegisterComponent();
        R.Stage.Components.Add(Surface);
        return;
    }
    const int32 Budget = FMath::Clamp(InstancesPerTick,1,16384);
    for (; R.Group < 7; ++R.Group)
    {
        const auto& Transforms = R.Data->Groups[R.Group];
        if (R.Offset == Transforms.Num()) { R.Offset=0; continue; }
        auto* Batch = CellComponent<UInstancedStaticMeshComponent>(*this,Origin);
        const bool Preview = (S.PreviewMask & (1u<<R.Group)) != 0;
        Batch->SetStaticMesh(Preview ? PreviewMeshes[R.Group] : Palette[R.Group]);
        if (Preview && PreviewMaterials[R.Group]) Batch->SetMaterial(0,PreviewMaterials[R.Group]);
        Batch->SetCollisionEnabled(ECollisionEnabled::NoCollision);
        Batch->SetCastShadow(R.Group != 3 && R.Group != 6);
        const int32 Count = FMath::Min(Budget,Transforms.Num()-R.Offset);
        TArray<FTransform> Slice(Transforms.GetData()+R.Offset,Count);
        Batch->AddInstances(Slice,false,false,false);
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
    S.Resident.Add(R.Key,MoveTemp(R.Stage));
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

void AGam3RavineWorld::EndPlay(const EEndPlayReason::Type Reason)
{
    if (Stream)
    {
        if (Stream->Request)
        {
            Stream->Request->Stage.Destroy();
            if (Stream->Request->Future.IsValid()) Stream->Request->Future.Wait();
        }
        Stream->Horizon.Clear();
        for (auto& Entry : Stream->Resident) Entry.Value.Destroy();
        Stream.Reset();
    }
    Super::EndPlay(Reason);
}
