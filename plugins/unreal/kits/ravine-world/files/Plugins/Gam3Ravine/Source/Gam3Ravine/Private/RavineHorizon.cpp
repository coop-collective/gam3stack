#include "RavineHorizon.h"
#include "Gam3RavineWorld.h"
#include "RavineField.h"
#include "RavineHorizonWire.h"
#include "RavineWater.h"
#include "Async/Async.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "ProceduralMeshComponent.h"
#if WITH_DEV_AUTOMATION_TESTS
#include "Misc/AutomationTest.h"
#endif

namespace Gam3RavineField
{
namespace
{
FIntPoint PageKey(FIntPoint Cell)
{
    return {Gam3RavineWire::PageCoordinate(Cell.X),Gam3RavineWire::PageCoordinate(Cell.Y)};
}
int ChildSlot(FIntPoint Key) { return (uint32(Key.X)&3u)+4*(uint32(Key.Y)&3u); }

struct FChildGeometry
{
    FIntPoint Key;
    TArray<uint32> TerrainIndices,WaterIndices;
    TArray<FTransform> Crowns;
};
struct FPageGeometry
{
    FProcMeshSection Terrain,Water;
    TArray<FChildGeometry> Children;
    bool Valid=false;
};

void AppendSection(const FProcMeshSection& Child,FProcMeshSection& Page,TArray<uint32>& Indices)
{
    const int32 Base=Page.ProcVertexBuffer.Num();
    Page.ProcVertexBuffer.Append(Child.ProcVertexBuffer);
    Page.SectionLocalBox+=Child.SectionLocalBox;
    Indices.Reserve(Child.ProcIndexBuffer.Num());
    for (uint32 I:Child.ProcIndexBuffer) Indices.Add(Base+I);
}

FPageGeometry ReadPage(FIntPoint Page,const FHorizonPageFile& File,const FHorizonLayout& Layout,
    double CellM,double MinM,double MaxM,TOptional<double> WaterCm,uint8 PreviewMask,bool ReadCrowns)
{
    FPageGeometry Result;
    TArray<uint8> Bytes;
    if (!ReadBytes(File.Path,1,Gam3RavineWire::MaxPageBytes,false,Bytes)) return Result;
    Result.Valid=Gam3RavineWire::ReadHorizonPage(Bytes.GetData(),Bytes.Num(),Page.X,Page.Y,Layout.Vertices.Num(),CellM,File.ChildMask,
        [&](const Gam3RavineWire::HorizonChild& Child)
        {
            auto& Section=Result.Children.AddDefaulted_GetRef();
            Section.Key={Child.X,Child.Z};
            const FVector2D Origin((uint32(Child.X)&3u)*CellM,(uint32(Child.Z)&3u)*CellM);
            FProcMeshSection Mesh;
            Mesh.ProcVertexBuffer.SetNum(Layout.Vertices.Num());
            double Lowest=TNumericLimits<double>::Max();
            for (int32 I=0; I<Layout.Vertices.Num(); ++I)
            {
                const auto XY=Layout.Vertices[I];
                const double H=Gam3RavineWire::HeightCm(Child.Heights+2*I,MinM,MaxM);
                const double Wet=WaterCm ? 1.-FMath::SmoothStep(0.,240.,H-WaterCm.GetValue()) : 0.;
                Lowest=FMath::Min(Lowest,H);
                auto& V=Mesh.ProcVertexBuffer[I];
                V.Position=FVector((Origin.X+XY.X)*100.,(Origin.Y+XY.Y)*100.,H);
                Mesh.SectionLocalBox+=V.Position;
                V.UV0=XY/CellM;
                V.UV1=Origin+XY;
                V.UV2={H*.01,Wet};
                V.Normal=FVector::ZeroVector;
            }
            Mesh.ProcIndexBuffer.Append(Layout.Indices);
            for (int32 I=0; I<Layout.Indices.Num(); I+=3)
            {
                auto& A=Mesh.ProcVertexBuffer[Layout.Indices[I]];
                auto& B=Mesh.ProcVertexBuffer[Layout.Indices[I+1]];
                auto& C=Mesh.ProcVertexBuffer[Layout.Indices[I+2]];
                const FVector N=FVector::CrossProduct(C.Position-A.Position,B.Position-A.Position);
                A.Normal+=N; B.Normal+=N; C.Normal+=N;
            }
            for (auto& V:Mesh.ProcVertexBuffer)
            {
                V.Normal=V.Normal.GetSafeNormal(UE_SMALL_NUMBER,FVector::UpVector);
                V.UV3={-V.Normal.X/FMath::Max(V.Normal.Z,1.e-6),-V.Normal.Y/FMath::Max(V.Normal.Z,1.e-6)};
                V.Tangent=FProcMeshTangent(FVector(1,0,V.UV3.X).GetSafeNormal(),false);
            }
            AppendSection(Mesh,Result.Terrain,Section.TerrainIndices);
            if (WaterCm && Lowest<WaterCm.GetValue())
            {
                const auto Water=ClipWater(Mesh.ProcVertexBuffer.Num(),Layout.Indices,
                    [&](int32 I){return Mesh.ProcVertexBuffer[I].Position;},Origin*100.,CellM*100.,WaterCm.GetValue());
                AppendSection(Water,Result.Water,Section.WaterIndices);
            }
            if (ReadCrowns)
            {
                Section.Crowns.Reserve(Child.CrownCount);
                for (uint32 J=0; J<Child.CrownCount; ++J)
                {
                    Gam3RavineWire::Record Crown;
                    Gam3RavineWire::ReadHorizonCrown(Child.Crowns+J*Gam3RavineWire::RecordBytes,CellM,Crown);
                    FTransform Pose=PlacementTransform(Crown,PreviewMask);
                    Pose.AddToTranslation(FVector(Origin.X*100.,Origin.Y*100.,0));
                    Section.Crowns.Add(Pose);
                }
            }
        });
    return Result;
}
struct FResidentPage
{
    UProceduralMeshComponent* Terrain=nullptr;
    UInstancedStaticMeshComponent* CrownBatch=nullptr;
    TArray<FTransform> Crowns[16];
    uint16 Visible=0;
    uint16 Children=0;
    TArray<uint32> TerrainIndices[16],WaterIndices[16];
    void UpdateSurface()
    {
        Terrain->SetVisibility(Visible!=0);
        // The vertex pool and page bounds stay fixed. Rebuild only active child indices,
        // with one draw per surface material even on pages containing all 16 children.
        for (int32 I=0; I<Terrain->GetNumSections(); ++I)
        {
            auto* Section=Terrain->GetProcMeshSection(I);
            auto& Indices=Section->ProcIndexBuffer;
            Indices.Reset();
            const auto& ChildIndices=I==0 ? TerrainIndices : WaterIndices;
            for (int32 S=0; S<16; ++S) if (Visible&(1u<<S)) Indices.Append(ChildIndices[S]);
            Section->bSectionVisible=!Indices.IsEmpty();
            // Procedural mesh render resources expect a valid index buffer even for a hidden section.
            if (!Section->bSectionVisible)
            {
                for (const auto& Child:ChildIndices)
                {
                    if (Child.IsEmpty()) continue;
                    Indices.Append(Child.GetData(),3);
                    break;
                }
            }
        }
        Terrain->MarkRenderStateDirty();
    }
    void UpdateCrowns()
    {
        if (!CrownBatch) return;
        TArray<FTransform> Shown;
        for (int32 S=0; S<16; ++S) if (Visible&(1u<<S)) Shown.Append(Crowns[S]);
        CrownBatch->ClearInstances();
        if (!Shown.IsEmpty()) CrownBatch->AddInstances(Shown,false,false,false);
    }
    void Destroy()
    {
        if (CrownBatch) CrownBatch->DestroyComponent();
        if (Terrain) Terrain->DestroyComponent();
    }
};

template<class T> T* PageComponent(AGam3RavineWorld& Owner,FVector Origin)
{
    auto* Component=NewObject<T>(&Owner);
    Owner.AddInstanceComponent(Component);
    Component->SetupAttachment(Owner.GetRootComponent());
    Component->SetRelativeLocation(Origin);
    Component->SetCastShadow(false);
    Component->SetVisibleInRayTracing(false);
    Component->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Component->SetCanEverAffectNavigation(false);
    return Component;
}

struct FPageDemand { FIntPoint Key; double Distance; };
}

struct FHorizonState
{
    TArray<FPageDemand> Desired;
    TSet<FIntPoint> Demand,Failed;
    TMap<FIntPoint,FResidentPage> Resident;
    uint64 Revision=0;
    FIntPoint Pending;
    TFuture<FPageGeometry> Read;
};

FHorizonStream::FHorizonStream():State(MakePimpl<FHorizonState>()) {}
FHorizonStream::~FHorizonStream()=default;

void FHorizonStream::UpdateDemand(const FRavineField& Field,FVector2D View,double RadiusM,int32 Cap)
{
    auto& S=*State;
    S.Desired.Reset();
    S.Demand.Reset();
    if (!Field.HorizonLayout || RadiusM<=0 || Cap<=0) return;
    const double Width=Field.CellM*Gam3RavineWire::PageWidth;
    const double Radius=FMath::Min(RadiusM,12.*Width);
    const FIntPoint Center(FMath::FloorToInt(View.X/Width),FMath::FloorToInt(View.Y/Width));
    const int32 Span=FMath::CeilToInt(Radius/Width)+1;
    for (int32 Y=-Span; Y<=Span; ++Y) for (int32 X=-Span; X<=Span; ++X)
    {
        FIntPoint Page(Center.X+X,Center.Y+Y);
        if (!Field.HorizonPages.Contains(Page)) continue;
        const FVector2D Min(Page.X*Width,Page.Y*Width);
        const FVector2D Nearest(FMath::Clamp(View.X,Min.X,Min.X+Width),FMath::Clamp(View.Y,Min.Y,Min.Y+Width));
        const double Dist=FVector2D::DistSquared(View,Nearest);
        if (Dist<=Radius*Radius) S.Desired.Add({Page,Dist});
    }
    S.Desired.Sort([](const FPageDemand& A,const FPageDemand& B)
    {
        if (A.Distance!=B.Distance) return A.Distance<B.Distance;
        if (A.Key.X!=B.Key.X) return A.Key.X<B.Key.X;
        return A.Key.Y<B.Key.Y;
    });
    S.Desired.SetNum(FMath::Min(S.Desired.Num(),FMath::Min(Cap,256)));
    for (const auto& D:S.Desired) S.Demand.Add(D.Key);
}

void FHorizonStream::Tick(AGam3RavineWorld& Owner,const FRavineField& Field,TFunctionRef<bool(FIntPoint)> IsCovered,
    UStaticMesh* Crowns,UMaterialInterface* CrownMaterial,UMaterialInterface* Terrain,UMaterialInterface* Water,uint8 PreviewMask)
{
    auto& S=*State;
    for (auto It=S.Resident.CreateIterator(); It; ++It)
    {
        if (S.Demand.Contains(It.Key())) continue;
        It.Value().Destroy();
        It.RemoveCurrent();
        ++S.Revision;
        break;
    }
    if (!S.Read.IsValid())
    {
        for (const FPageDemand& D:S.Desired)
        {
            if (S.Resident.Contains(D.Key) || S.Failed.Contains(D.Key)) continue;
            S.Pending=D.Key;
            S.Read=Async(EAsyncExecution::ThreadPool,[Page=D.Key,File=Field.HorizonPages[D.Key],Layout=Field.HorizonLayout,
                Size=Field.CellM,Min=Field.MinM,Max=Field.MaxM,WaterCm=Field.WaterCm,PreviewMask,ReadCrowns=Crowns!=nullptr]()
                { return ReadPage(Page,File,*Layout,Size,Min,Max,WaterCm,PreviewMask,ReadCrowns); });
            break;
        }
        return;
    }
    if (!S.Read.IsReady()) return;
    auto Geometry=S.Read.Consume();
    if (!S.Demand.Contains(S.Pending)) return;
    if (!Geometry.Valid)
    {
        UE_LOG(LogTemp,Warning,TEXT("Gam3Ravine: invalid horizon page %d,%d"),S.Pending.X,S.Pending.Y);
        S.Failed.Add(S.Pending);
        return;
    }
    const double Width=4.*Field.CellM;
    const FVector Origin(S.Pending.X*Width*100.,S.Pending.Y*Width*100.,0);
    FResidentPage& P=S.Resident.Add(S.Pending);
    ++S.Revision;
    P.Terrain=PageComponent<UProceduralMeshComponent>(Owner,Origin);
    P.Terrain->SetCustomPrimitiveDataFloat(0,S.Pending.X*Width);
    P.Terrain->SetCustomPrimitiveDataFloat(1,S.Pending.Y*Width);
    bool AnyCrowns=false;
    for (auto& Child:Geometry.Children)
    {
        const int32 Slot=ChildSlot(Child.Key);
        const uint16 Bit=uint16(1u<<Slot);
        P.Children|=Bit;
        if (!IsCovered(Child.Key)) P.Visible|=Bit;
        P.TerrainIndices[Slot]=MoveTemp(Child.TerrainIndices);
        P.WaterIndices[Slot]=MoveTemp(Child.WaterIndices);
        P.Crowns[Slot]=MoveTemp(Child.Crowns);
        AnyCrowns|=!P.Crowns[Slot].IsEmpty();
    }
    P.Terrain->SetMaterial(0,Terrain);
    P.Terrain->SetProcMeshSection(0,Geometry.Terrain);
    if (!Geometry.Water.ProcVertexBuffer.IsEmpty())
    {
        P.Terrain->SetMaterial(1,Water);
        P.Terrain->SetProcMeshSection(1,Geometry.Water);
    }
    P.UpdateSurface();
    P.Terrain->RegisterComponent();
    if (AnyCrowns)
    {
        P.CrownBatch=PageComponent<UInstancedStaticMeshComponent>(Owner,Origin);
        P.CrownBatch->SetStaticMesh(Crowns);
        if (CrownMaterial) P.CrownBatch->SetMaterial(0,CrownMaterial);
        P.UpdateCrowns();
        P.CrownBatch->RegisterComponent();
    }
    UE_LOG(LogTemp,Verbose,TEXT("Gam3Ravine: activated horizon page %d,%d (%d pages)"),S.Pending.X,S.Pending.Y,S.Resident.Num());
}

void FHorizonStream::SetCovered(FIntPoint Key,bool Covered)
{
    auto* P=State->Resident.Find(PageKey(Key));
    const int32 Slot=ChildSlot(Key);
    const uint16 Bit=uint16(1u<<Slot);
    if (!P || !(P->Children&Bit) || bool(P->Visible&Bit)==!Covered) return;
    if (Covered) P->Visible&=~Bit; else P->Visible|=Bit;
    P->UpdateSurface();
    if (!P->Crowns[Slot].IsEmpty()) P->UpdateCrowns();
}

bool FHorizonStream::HasPublishedPage(FIntPoint Key) const { return State->Resident.Contains(Key); }
uint64 FHorizonStream::PageRevision() const { return State->Revision; }

bool FHorizonStream::HasVisibleChild(FIntPoint Child) const
{
    const auto* Page=State->Resident.Find(PageKey(Child));
    return Page && (Page->Visible & (1u<<ChildSlot(Child)))!=0;
}

bool FHorizonStream::WaitingForReplacement(FIntPoint Child) const
{
    const auto Page=PageKey(Child);
    return State->Demand.Contains(Page) && !State->Failed.Contains(Page) && !State->Resident.Contains(Page);
}

bool FHorizonStream::GetRouteStatus(int32& VisibleChildren, int32& ResidentPages, bool& Failed) const
{
    VisibleChildren = 0;
    ResidentPages = State->Resident.Num();
    bool Settled = !State->Read.IsValid() && ResidentPages == State->Demand.Num();
    for (const auto& Page : State->Resident)
    {
        VisibleChildren += FMath::CountBits(static_cast<uint32>(Page.Value.Visible));
        Settled &= State->Demand.Contains(Page.Key);
    }
    for (FIntPoint Key : State->Demand) Failed |= State->Failed.Contains(Key);
    return Settled;
}

void FHorizonStream::Clear()
{
    if (State->Read.IsValid()) State->Read.Wait();
    for (auto& Page:State->Resident) Page.Value.Destroy();
    State->Resident.Reset();
}
#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRavineHorizonMaskTest,"Gam3.Ravine.HorizonMask",
    EAutomationTestFlags::EditorContext|EAutomationTestFlags::EngineFilter)

bool FRavineHorizonMaskTest::RunTest(const FString& Parameters)
{
    FResidentPage Page;
    Page.Terrain=NewObject<UProceduralMeshComponent>();
    FProcMeshSection Surface;
    Surface.ProcVertexBuffer.SetNum(6);
    Surface.ProcIndexBuffer={0,1,2,3,4,5};
    Page.Terrain->SetProcMeshSection(0,Surface);
    Page.Terrain->SetProcMeshSection(1,Surface);
    Page.TerrainIndices[0]={0,1,2}; Page.TerrainIndices[1]={3,4,5};
    Page.WaterIndices[1]={3,4,5};
    Page.Visible=3;
    Page.UpdateSurface();
    const auto* Land=Page.Terrain->GetProcMeshSection(0);
    const auto* Water=Page.Terrain->GetProcMeshSection(1);
    TestEqual(TEXT("One terrain section draws both children"),Land->ProcIndexBuffer.Num(),6);
    Page.Visible=1;
    Page.UpdateSurface();
    TestEqual(TEXT("Published child removed from terrain"),Land->ProcIndexBuffer.Num(),3);
    TestFalse(TEXT("Covered water section hidden"),Water->bSectionVisible);
    Page.Visible=0;
    Page.UpdateSurface();
    TestFalse(TEXT("Completely covered page hidden"),Page.Terrain->IsVisible());
    Page.Visible=2;
    Page.UpdateSurface();
    TestTrue(TEXT("Eviction restores the second terrain triangle"),Land->bSectionVisible && Land->ProcIndexBuffer[0]==3);
    TestTrue(TEXT("Eviction restores its water"),Water->bSectionVisible && Water->ProcIndexBuffer[0]==3);
    return true;
}
#endif

}
