#include "RavineWater.h"
#if WITH_DEV_AUTOMATION_TESTS
#include "Misc/AutomationTest.h"
#endif

namespace Gam3RavineField
{
FProcMeshSection ClipWater(int32 VertexCount, TConstArrayView<int32> TerrainIndices,
    TFunctionRef<FVector(int32)> Position, FVector2D TileOriginCm, double TileWidthCm, double WaterCm)
{
    FProcMeshSection Result;
    TArray<int32> WetVertices;
    WetVertices.Init(INDEX_NONE, VertexCount);
    TMap<uint64,uint32> Crossings;
    auto AddVertex = [&](const FVector& Ground)
    {
        FProcMeshVertex& V = Result.ProcVertexBuffer.AddDefaulted_GetRef();
        V.Position = FVector(Ground.X, Ground.Y, WaterCm + 1.5);
        V.Normal = FVector::UpVector;
        V.UV0 = (FVector2D(Ground.X, Ground.Y) - TileOriginCm) / TileWidthCm;
        V.UV1 = FVector2D((WaterCm - Ground.Z) * .01, 0.);
        Result.SectionLocalBox += V.Position;
        return Result.ProcVertexBuffer.Num()-1;
    };
    for (int32 I=0; I<TerrainIndices.Num(); I+=3)
    {
        const int32* Id = TerrainIndices.GetData()+I;
        const FVector P[] = {Position(Id[0]),Position(Id[1]),Position(Id[2])};
        if (FMath::Min3(P[0].Z,P[1].Z,P[2].Z) >= WaterCm) continue;
        uint32 Polygon[4];
        int32 Count = 0;
        for (int32 A=0; A<3; ++A)
        {
            const int32 B = (A+1)%3;
            const bool StartWet = P[A].Z <= WaterCm;
            if (StartWet)
            {
                int32& Index = WetVertices[Id[A]];
                if (Index == INDEX_NONE) Index = AddVertex(P[A]);
                Polygon[Count++] = Index;
            }
            if (StartWet == (P[B].Z <= WaterCm)) continue;
            // Use the same wet endpoint first even when the neighbouring triangle reverses the edge.
            const int32 Low = StartWet ? A : B, High = StartWet ? B : A;
            if (P[Low].Z == WaterCm) continue;
            const uint64 Edge = (uint64(Id[Low]) << 32) | uint32(Id[High]);
            if (const uint32* Existing = Crossings.Find(Edge)) Polygon[Count++] = *Existing;
            else
            {
                const double T = (WaterCm-P[Low].Z)/(P[High].Z-P[Low].Z);
                FVector Shore = P[Low]+(P[High]-P[Low])*T;
                Shore.Z = WaterCm;
                Polygon[Count++] = Crossings.Add(Edge,AddVertex(Shore));
            }
        }
        for (int32 J=1; J+1<Count; ++J)
            Result.ProcIndexBuffer.Append({Polygon[0],Polygon[J],Polygon[J+1]});
    }
    return Result;
}

#if WITH_DEV_AUTOMATION_TESTS
IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRavineWaterTest,"Gam3.Ravine.WaterClip",
    EAutomationTestFlags::EditorContext|EAutomationTestFlags::EngineFilter)

bool FRavineWaterTest::RunTest(const FString&)
{
    const FVector2D Origin(12800.,25600.);
    const TArray<int32> Indices={0,2,1,1,2,3};
    const FVector Local[]={{0,0,-100},{200,0,100},{0,200,-100},{200,200,100}};
    auto Pos=[&](int32 I){return Local[I]+FVector(Origin.X,Origin.Y,0);};
    const auto Water=ClipWater(4,Indices,Pos,Origin,200.,0.);
    TestEqual(TEXT("Half-square uses three triangles"),Water.ProcIndexBuffer.Num(),9);
    TestEqual(TEXT("Adjacent faces reuse the diagonal crossing"),Water.ProcVertexBuffer.Num(),5);
    double AreaCm2=0.;
    for (int32 I=0; I<Water.ProcIndexBuffer.Num(); I+=3)
    {
        const FVector& A=Water.ProcVertexBuffer[Water.ProcIndexBuffer[I]].Position;
        const FVector& B=Water.ProcVertexBuffer[Water.ProcIndexBuffer[I+1]].Position;
        const FVector& C=Water.ProcVertexBuffer[Water.ProcIndexBuffer[I+2]].Position;
        AreaCm2+=FVector::CrossProduct(C-A,B-A).Z*.5;
    }
    TestEqual(TEXT("Water covers exactly half the source square with upward winding"),AreaCm2,20000.);
    for (const auto& V:Water.ProcVertexBuffer)
    {
        TestEqual(TEXT("Water sits above the level"),V.Position.Z,1.5);
        TestEqual(TEXT("Depth runs from one metre to zero at the shore"),V.UV1.X,1.-2.*V.UV0.X);
    }
    const auto Dry=ClipWater(4,Indices,Pos,Origin,200.,-100.);
    TestTrue(TEXT("Vertices exactly at the level have no water area on dry banks"),Dry.ProcIndexBuffer.IsEmpty());
    return true;
}
#endif
}
