#include "RavineSkyline.h"
#include "RavineHorizonWire.h"
#include "Gam3RavineWorld.h"
#include "Async/Async.h"
#include "ProceduralMeshComponent.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#if WITH_DEV_AUTOMATION_TESTS
#include "Misc/AutomationTest.h"
#endif

namespace Gam3RavineField
{
namespace
{
constexpr int32 PageM=512;
constexpr int32 MaxVertices=2048,MaxIndices=8192;
uint16 U16(const uint8* P) { return uint16(P[0]) | uint16(P[1])<<8; }
int32 I32(const uint8* P)
{
    const uint32 Bits=Gam3RavineWire::ReadU32(P);
    int32 V;
    FMemory::Memcpy(&V,&Bits,sizeof(V));
    return V;
}
int32 BlockCoordinate(int32 Page) { return Page/2-(Page%2<0); }
FIntPoint BlockFor(FIntPoint K) { return {BlockCoordinate(K.X),BlockCoordinate(K.Y)}; }
bool ShouldDrawPage(FIntPoint K,FIntPoint Viewer,bool Inside,TFunctionRef<bool(FIntPoint)> HasLocalOwner)
{
    return Inside && FMath::Max(FMath::Abs(int64(K.X)-Viewer.X),FMath::Abs(int64(K.Y)-Viewer.Y))>=2 && !HasLocalOwner(K);
}
}

bool ReadSkyline(const FString& Path,FRavineField& Field,bool KeepGeometry)
{
    const int32 Count=Field.HorizonPages.Num();
    if (!Field.HorizonLayout || Count<1 || Field.CellM*4!=PageM) return false;
    for (const auto& Cell:Field.Cells)
    {
        const FIntPoint Owner(Gam3RavineWire::PageCoordinate(Cell.Key.X),Gam3RavineWire::PageCoordinate(Cell.Key.Y));
        if (!Field.HorizonPages.Contains(Owner)) return false;
    }
    const int64 Limit=8+int64(Count)*(12+6*MaxVertices+2*MaxIndices+4+64*24);
    TArray<uint8> Bytes;
    if (!ReadBytes(Path,1,int32(FMath::Min<int64>(MAX_int32,Limit)),false,Bytes) || Bytes.Num()<8 ||
        Gam3RavineWire::ReadU32(Bytes.GetData()+4)!=uint32(Count)) return false;
    const bool HasStands=FMemory::Memcmp(Bytes.GetData(),"G3S2",4)==0;
    if (!HasStands && FMemory::Memcmp(Bytes.GetData(),"G3S1",4)) return false;
    auto Result=MakeShared<FSkylineData>();
    Result->HasStands=HasStands;
    TSet<FIntPoint> Seen;
    int32 Offset=8;
    for (int32 PageIndex=0; PageIndex<Count; ++PageIndex)
    {
        if (Bytes.Num()-Offset<12) return false;
        const uint8* P=Bytes.GetData()+Offset;
        const FIntPoint Key(I32(P),I32(P+4));
        const int32 V=U16(P+8),I=U16(P+10);
        Offset+=12;
        const auto* File=Field.HorizonPages.Find(Key);
        if (!File || Seen.Contains(Key) || V<3 || V>MaxVertices ||
            I<3 || I>MaxIndices || I%3 || Bytes.Num()-Offset<6*V+2*I) return false;
        Seen.Add(Key);
        // Partial pages span only the rectangular extent of their indexed children.
        constexpr int32 Children=Gam3RavineWire::PageWidth,ChildM=PageM/Children;
        FIntPoint Min(PageM,PageM),Max(0,0);
        for (int32 Child=0; Child<Children*Children; ++Child)
        {
            if (!(File->ChildMask & (1u<<Child))) continue;
            const int32 X=(Child%Children)*ChildM,Z=(Child/Children)*ChildM;
            Min.X=FMath::Min(Min.X,X); Min.Y=FMath::Min(Min.Y,Z);
            Max.X=FMath::Max(Max.X,X+ChildM); Max.Y=FMath::Max(Max.Y,Z+ChildM);
        }
        TSet<uint32> Coordinates;
        Coordinates.Reserve(V);
        FSkylinePage Page;
        Page.Key=Key;
        Page.Vertices.Reserve(V);
        for (int32 N=0; N<V; ++N,Offset+=6)
        {
            P=Bytes.GetData()+Offset;
            FSkylineVertex Vertex{U16(P),U16(P+2),U16(P+4)};
            const uint32 Point=(uint32(Vertex.X)<<16)|Vertex.Z;
            if ((Vertex.X&1) || (Vertex.Z&1) || Vertex.X<Min.X || Vertex.X>Max.X ||
                Vertex.Z<Min.Y || Vertex.Z>Max.Y || Coordinates.Contains(Point)) return false;
            Coordinates.Add(Point);
            Page.Vertices.Add(Vertex);
        }
        if (KeepGeometry) Page.Indices.Reserve(I);
        for (int32 N=0; N<I; N+=3,Offset+=6)
        {
            P=Bytes.GetData()+Offset;
            const uint16 A=U16(P),B=U16(P+2),C=U16(P+4);
            if (A>=V || B>=V || C>=V) return false;
            const auto& Va=Page.Vertices[A]; const auto& Vb=Page.Vertices[B]; const auto& Vc=Page.Vertices[C];
            if ((Vb.X-Va.X)*(Vc.Z-Va.Z)-(Vb.Z-Va.Z)*(Vc.X-Va.X)>=0) return false;
            if (KeepGeometry) Page.Indices.Append({A,B,C});
        }
        if (HasStands)
        {
            if (Bytes.Num()-Offset<4) return false;
            const uint32 N=Gam3RavineWire::ReadU32(Bytes.GetData()+Offset);
            Offset+=4;
            if (N>64 || Bytes.Num()-Offset<int32(N)*24) return false;
            uint64 Squares=0;
            for (uint32 J=0; J<N; ++J,Offset+=24)
            {
                P=Bytes.GetData()+Offset;
                const float X=Gam3RavineWire::ReadFloat(P),Y=Gam3RavineWire::ReadFloat(P+4),Z=Gam3RavineWire::ReadFloat(P+8);
                const float Yaw=Gam3RavineWire::ReadFloat(P+12),W=Gam3RavineWire::ReadFloat(P+16),H=Gam3RavineWire::ReadFloat(P+20);
                if (!(X>=Min.X && X<Max.X && Z>=Min.Y && Z<Max.Y && Y>=Field.MinM && Y<=Field.MaxM &&
                    FMath::IsFinite(Yaw) && W>0 && W<=16 && H>0 && H<=16)) return false;
                const uint64 Bit=uint64(1)<<(int32(Z/64)*8+int32(X/64));
                if (Squares&Bit) return false;
                Squares|=Bit;
                if (KeepGeometry)
                {
                    FTransform T=PlacementTransform({X,Y,Z,Yaw,1,6},0);
                    T.SetScale3D(FVector(W,W,H));
                    Page.Stands.Add(T);
                }
            }
        }
        if (KeepGeometry) Result->Pages.Add(MoveTemp(Page));
    }
    if (Offset!=Bytes.Num()) return false;
    if (KeepGeometry) Field.Skyline=MoveTemp(Result);
    return true;
}

namespace
{
struct FReadyPage { FIntPoint Key; FProcMeshSection Mesh; TArray<FTransform> Stands; };
struct FReadyBlock { FIntPoint Key; TArray<FReadyPage> Pages; };
TArray<FReadyBlock> BuildBlocks(const FSkylineData& Data,double MinM,double MaxM,TOptional<double> Water)
{
    TArray<FReadyBlock> Blocks;
    TMap<FIntPoint,int32> Lookup;
    for (const FSkylinePage& Page:Data.Pages)
    {
        const auto Key=BlockFor(Page.Key);
        int32* Found=Lookup.Find(Key);
        if (!Found)
        {
            auto& Block=Blocks.AddDefaulted_GetRef(); Block.Key=Key;
            Found=&Lookup.Add(Key,Blocks.Num()-1);
        }
        auto& Section=Blocks[*Found].Pages.AddDefaulted_GetRef();
        Section.Key=Page.Key;
        Section.Stands=Page.Stands;
        auto& Mesh=Section.Mesh;
        const FVector2D Origin((Page.Key.X-2*Key.X)*PageM,(Page.Key.Y-2*Key.Y)*PageM);
        Mesh.ProcVertexBuffer.Reserve(Page.Vertices.Num());
        for (const auto& V:Page.Vertices)
        {
            const FVector2D XY=Origin+FVector2D(V.X,V.Z);
            const double H=MinM+(MaxM-MinM)*(double(V.Height)/65535.);
            auto& Out=Mesh.ProcVertexBuffer.AddDefaulted_GetRef();
            Out.Position=FVector(XY.X*100.,XY.Y*100.,H*100.);
            Out.UV0=FVector2D(V.X,V.Z)/PageM;
            Out.UV1=XY;
            Out.UV2={H,Water ? 1.-FMath::SmoothStep(0.,240.,H*100.-Water.GetValue()) : 0.};
            Out.Normal=FVector::ZeroVector;
            Mesh.SectionLocalBox+=Out.Position;
        }
        Mesh.ProcIndexBuffer.Append(Page.Indices);
        for (int32 I=0; I<Page.Indices.Num(); I+=3)
        {
            auto& A=Mesh.ProcVertexBuffer[Page.Indices[I]];
            auto& B=Mesh.ProcVertexBuffer[Page.Indices[I+1]];
            auto& C=Mesh.ProcVertexBuffer[Page.Indices[I+2]];
            const auto N=FVector::CrossProduct(C.Position-A.Position,B.Position-A.Position);
            A.Normal+=N; B.Normal+=N; C.Normal+=N;
        }
        for (auto& V:Mesh.ProcVertexBuffer)
        {
            V.Normal=V.Normal.GetSafeNormal(UE_SMALL_NUMBER,FVector::UpVector);
            V.UV3={-V.Normal.X/FMath::Max(V.Normal.Z,1.e-6),-V.Normal.Y/FMath::Max(V.Normal.Z,1.e-6)};
            V.Tangent=FProcMeshTangent(FVector(1,0,V.UV3.X).GetSafeNormal(),false);
        }
        Mesh.bEnableCollision=false;
    }
    return Blocks;
}
struct FPageDraw
{
    FIntPoint Key;
    UInstancedStaticMeshComponent* Stands;
    int32 Count;
};
struct FBlock { UProceduralMeshComponent* Mesh; TArray<FPageDraw> Pages; };
}
struct FSkylineState
{
    TFuture<TArray<FReadyBlock>> Build;
    TArray<FReadyBlock> Prepared;
    TArray<FBlock> Resident;
    FIntPoint LastPage=FIntPoint::ZeroValue;
    uint64 Revision=0;
    bool LastInside=false,HasStands=false;
    int32 Visible=0,VisibleStands=0;
};

FSkylineStream::FSkylineStream():State(MakePimpl<FSkylineState>()) {}
FSkylineStream::~FSkylineStream()=default;
void FSkylineStream::Start(FRavineField& Field)
{
    if (!Field.Skyline) return;
    State->HasStands=Field.Skyline->HasStands;
    State->Build=Async(EAsyncExecution::ThreadPool,[Data=MoveTemp(Field.Skyline),Min=Field.MinM,Max=Field.MaxM,Water=Field.WaterCm]()
    { return BuildBlocks(*Data,Min,Max,Water); });
}
void FSkylineStream::Tick(AGam3RavineWorld& Owner,UMaterialInterface* Material,UStaticMesh* Canopy,
    UMaterialInterface* CanopyMaterial,bool PreviewCanopy,FIntPoint Viewer,bool Inside,
    uint64 Version,TFunctionRef<bool(FIntPoint)> HasLocalOwner)
{
    auto& S=*State;
    if (S.Build.IsValid())
    {
        if (!S.Build.IsReady()) return;
        S.Prepared=S.Build.Consume();
    }
    bool Added=false;
    if (Inside && !S.Prepared.IsEmpty())
    {
        // Register at most four sections per tick; vertices and bounds stay fixed during handoffs.
        auto Block=S.Prepared.Pop(EAllowShrinking::No);
        auto* Mesh=NewObject<UProceduralMeshComponent>(&Owner);
        Owner.AddInstanceComponent(Mesh); Mesh->SetupAttachment(Owner.GetRootComponent());
        const FVector2D Origin(Block.Key.X*(2.*PageM),Block.Key.Y*(2.*PageM));
        Mesh->SetRelativeLocation({Origin.X*100.,Origin.Y*100.,0});
        Mesh->SetCustomPrimitiveDataFloat(0,Origin.X); Mesh->SetCustomPrimitiveDataFloat(1,Origin.Y);
        Mesh->SetCastShadow(false); Mesh->SetVisibleInRayTracing(false);
        Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision); Mesh->SetCanEverAffectNavigation(false);
        auto& Entry=S.Resident.AddDefaulted_GetRef(); Entry.Mesh=Mesh;
        FTransform ArtBasis=FTransform::Identity;
        if (Canopy)
        {
            if (PreviewCanopy) ArtBasis=PlacementTransform({0,0,0,0,1,6},1u<<6);
            else
            {
                const FBox Box=Canopy->GetBoundingBox();
                if (Box.IsValid && Box.GetSize().Z>UE_SMALL_NUMBER)
                {
                    const double Scale=1000./Box.GetSize().Z;
                    const FVector Pivot(Box.GetCenter().X,Box.GetCenter().Y,Box.Min.Z);
                    ArtBasis=FTransform(FQuat::Identity,-Pivot*Scale,FVector(Scale));
                }
            }
        }
        for (auto& Page:Block.Pages)
        {
            UInstancedStaticMeshComponent* Batch=nullptr;
            if (Canopy && !Page.Stands.IsEmpty())
            {
                Batch=NewObject<UInstancedStaticMeshComponent>(&Owner);
                Owner.AddInstanceComponent(Batch); Batch->SetupAttachment(Owner.GetRootComponent());
                Batch->SetRelativeLocation({Page.Key.X*(100.*PageM),Page.Key.Y*(100.*PageM),0});
                Batch->SetStaticMesh(Canopy);
                if (CanopyMaterial) Batch->SetMaterial(0,CanopyMaterial);
                Batch->SetCastShadow(false); Batch->SetVisibleInRayTracing(false);
                Batch->SetCollisionEnabled(ECollisionEnabled::NoCollision); Batch->SetCanEverAffectNavigation(false);
                Batch->SetVisibility(false);
                for (auto& Stand:Page.Stands) Stand=ArtBasis*Stand;
                Batch->AddInstances(Page.Stands,false,false,false);
                Batch->RegisterComponent();
            }
            const int32 I=Entry.Pages.Add({Page.Key,Batch,Page.Stands.Num()});
            Page.Mesh.bSectionVisible=false;
            Mesh->SetMaterial(I,Material); Mesh->SetProcMeshSection(I,Page.Mesh);
        }
        Mesh->RegisterComponent(); Added=true;
    }
    if (!Added && S.LastPage==Viewer && S.LastInside==Inside && S.Revision==Version) return;
    S.LastPage=Viewer; S.LastInside=Inside; S.Revision=Version; S.Visible=0; S.VisibleStands=0;
    for (auto& Block:S.Resident)
    {
        for (int32 I=0; I<Block.Pages.Num(); ++I)
        {
            const auto& Page=Block.Pages[I];
            const bool Show=ShouldDrawPage(Page.Key,Viewer,Inside,HasLocalOwner);
            if (Block.Mesh->IsMeshSectionVisible(I)!=Show) Block.Mesh->SetMeshSectionVisible(I,Show);
            if (Page.Stands && Page.Stands->IsVisible()!=Show) Page.Stands->SetVisibility(Show);
            if (Show) { ++S.Visible; S.VisibleStands+=Page.Count; }
        }
    }
}
bool FSkylineStream::Ready() const { return !State->Build.IsValid() && State->Prepared.IsEmpty(); }
int32 FSkylineStream::VisiblePages() const { return State->Visible; }
TOptional<int32> FSkylineStream::VisibleStands() const { return State->HasStands ? TOptional<int32>(State->VisibleStands) : TOptional<int32>(); }
void FSkylineStream::Clear()
{
    if (State->Build.IsValid()) State->Build.Wait();
    for (auto& Block:State->Resident)
    {
        for (auto& Page:Block.Pages) if (Page.Stands) Page.Stands->DestroyComponent();
        Block.Mesh->DestroyComponent();
    }
    State->Resident.Reset(); State->Prepared.Reset(); State->Visible=0; State->VisibleStands=0; State->HasStands=false;
}

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRavineSkylineVisibilityTest,"Gam3.Ravine.SkylineVisibility",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)
bool FRavineSkylineVisibilityTest::RunTest(const FString&)
{
    const FIntPoint Page(-3,-2);
    TSet<FIntPoint> Owned;
    auto HasOwner=[&](FIntPoint K){ return Owned.Contains(K); };
    TestTrue(TEXT("Two signed pages away"),ShouldDrawPage(Page,{-1,-2},true,HasOwner));
    TestFalse(TEXT("Inside diagonal inner band"),ShouldDrawPage(Page,{-2,-1},true,HasOwner));
    TestFalse(TEXT("Observer outside pack"),ShouldDrawPage(Page,{0,0},false,HasOwner));
    Owned.Add(Page);
    TestFalse(TEXT("Published local geometry takes precedence"),ShouldDrawPage(Page,{0,0},true,HasOwner));
    Owned.Remove(Page);
    TestTrue(TEXT("Eviction restores skyline"),ShouldDrawPage(Page,{0,0},true,HasOwner));
    TestTrue(TEXT("Block origin floors signed pages"),BlockFor(Page)==FIntPoint(-2,-1));
    return true;
}
#endif
}
