#if WITH_DEV_AUTOMATION_TESTS

#include "Gam3RavinePoints.h"
#include "Gam3RavinePalette.h"
#include "RavineField.h"
#include "PCGContext.h"
#include "PCGElement.h"
#include "Data/PCGBasePointData.h"
#include "Engine/StaticMesh.h"
#include "HAL/FileManager.h"
#include "Metadata/PCGMetadata.h"
#include "Misc/AutomationTest.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/ScopeExit.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRavineCoverAtlasTest, "Gam3.Ravine.CoverAtlases",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FRavineCoverAtlasTest::RunTest(const FString& Parameters)
{
    const FString Folder=FPaths::ProjectSavedDir()/FGuid::NewGuid().ToString(EGuidFormats::Digits);
    if (!IFileManager::Get().MakeDirectory(*Folder,true)) return false;
    ON_SCOPE_EXIT { IFileManager::Get().DeleteDirectory(*Folder,false,true); };
    TArray<uint8> Bytes={0,4,100,255};
    if (!FFileHelper::SaveArrayToFile(Bytes,*(Folder/TEXT("moss.r8")))) return false;
    const TCHAR* Header=TEXT(R"({"format":"gam3-ravine-v1","cellSizeM":128,"heightGridSize":65,"terrainMinM":-24,"terrainMaxM":192,"cells":[{"x":0,"z":0,"height":"h","objects":"o","proxy":"p"}])");
    const TCHAR* Moss=TEXT(R"(,"mossCover":{"file":"moss.r8","size":2,"originM":[-17,31],"texelM":2})");
    if (!FFileHelper::SaveStringToFile(FString(Header)+Moss+TEXT("}"),*(Folder/TEXT("world.json")))) return false;
    Gam3RavineField::FRavineField Field;
    if (!TestTrue(TEXT("Moss without ground cover"),Gam3RavineField::LoadField(Folder,Field) && Field.MossCover.IsSet() && !Field.GroundCover.IsSet())) return false;
    const auto& Atlas=Field.MossCover.GetValue();
    TestTrue(TEXT("Moss has its own mapping"),Atlas.OriginM==FVector2D(-17,31) && Atlas.Size==2 && Atlas.TexelM==2);
    Bytes.Pop();
    if (!FFileHelper::SaveArrayToFile(Bytes,*(Folder/TEXT("moss.r8")))) return false;
    AddExpectedError(TEXT("invalid mossCover metadata or R8 payload"),EAutomationExpectedErrorFlags::Contains,1);
    Gam3RavineField::FRavineField Broken;
    TestFalse(TEXT("Truncated moss rejects the pack"),Gam3RavineField::LoadField(Folder,Broken));
    return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRavineCellPointsTest, "Gam3.Ravine.CellPoints",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FRavineCellPointsTest::RunTest(const FString& Parameters)
{
    const FString Name = TEXT("Gam3RavineTest-") + FGuid::NewGuid().ToString(EGuidFormats::Digits);
    const FString Folder = FPaths::ProjectContentDir()/Name;
    if (!IFileManager::Get().MakeDirectory(*Folder,true)) return false;
    ON_SCOPE_EXIT { IFileManager::Get().DeleteDirectory(*Folder,false,true); };

    const TCHAR* Manifest = TEXT(R"({"format":"gam3-ravine-v1","cellSizeM":128,"heightGridSize":65,"mediumGround":"slope-v2","vineVariants":"ivy-v1","shrubVariants":"bank-v1","bankShrubSplitM":-2.5,"terrainMinM":-24,"terrainMaxM":192,"cells":[{"x":-1,"z":2,"height":"field.r16","objects":"fine","proxy":"coarse"}]})");
    TArray<uint8> Record = {0,0,160,63,0,0,32,192,0,0,128,66,0,0,128,63,0,0,0,63,4,0,0,0};
    TArray<uint8> Fine=Record;
    Record[20]=3;
    Fine.Append(Record);
    Record[20]=2; Record[21]=1;
    Fine.Append(Record);
    Record[20]=5; Fine.Append(Record);
    Record[21]=0;
    if (!FFileHelper::SaveStringToFile(Manifest,*(Folder/TEXT("world.json"))) ||
        !FFileHelper::SaveArrayToFile(Fine,*(Folder/TEXT("fine")))) return false;
    Gam3RavineWire::Record Decoded;
    for (int32 Slot=0; Slot<8; ++Slot)
    {
        Record[20]=uint8(Slot);
        TestEqual(TEXT("Fine wire palette"),Gam3RavineWire::ReadRecord(Record.GetData(),128,false,Decoded),Slot<6);
        TestEqual(TEXT("Medium wire palette"),Gam3RavineWire::ReadRecord(Record.GetData(),128,true,Decoded),
            Slot>0 && Slot<=6);
        TestEqual(TEXT("Horizon wire palette"),Gam3RavineWire::ReadHorizonCrown(Record.GetData(),128,Decoded),Slot==6);
    }
    TArray<uint8> Medium;
    for (int32 Slot : {1,2,3,4,5,6})
    {
        Record[20] = uint8(Slot);
        Record[21]=Slot==3 ? 248 : 0; // -8/128 radians in the slope-v2 ground record.
        Medium.Append(Record);
    }
    Record[20]=2; Record[21]=1;
    Medium.Append(Record);
    Record[20]=5; Medium.Append(Record);
    Record[20]=2;
    TestFalse(TEXT("Legacy fine rejects shrub species"),Gam3RavineWire::ReadRecord(Record.GetData(),128,false,Decoded,true));
    TestFalse(TEXT("Horizon rejects shrub species"),Gam3RavineWire::ReadHorizonCrown(Record.GetData(),128,Decoded));
    Record[21]=2;
    TestFalse(TEXT("Unassigned shrub species"),Gam3RavineWire::ReadRecord(Record.GetData(),128,false,Decoded,true,true));
    Record[20]=3; Record[21]=248;
    TestFalse(TEXT("Fine rejects pitch"),Gam3RavineWire::ReadRecord(Record.GetData(),128,false,Decoded,true));
    TestFalse(TEXT("Legacy medium rejects pitch"),Gam3RavineWire::ReadRecord(Record.GetData(),128,true,Decoded));
    Record[20]=6;
    TestFalse(TEXT("Horizon rejects pitch"),Gam3RavineWire::ReadHorizonCrown(Record.GetData(),128,Decoded));
    TestFalse(TEXT("Slope medium rejects pitch on other slots"),Gam3RavineWire::ReadRecord(Record.GetData(),128,true,Decoded,true));
    Record[20]=3; Record[22]=1;
    TestFalse(TEXT("Slope medium rejects reserved bits"),Gam3RavineWire::ReadRecord(Record.GetData(),128,true,Decoded,true));
    const FString MediumPath=Folder/TEXT("coarse");
    if (!FFileHelper::SaveArrayToFile(Medium,*MediumPath)) return false;
    TArray<FTransform> Groups[Gam3RavineField::PlacementGroups];
    if (!TestTrue(TEXT("Medium runtime accepts mixed placements"),Gam3RavineField::ReadGroups(MediumPath,false,128,8,0,Groups,true,true,{},true))) return false;
    for (int32 Slot : {1,2,3,4,5,6,7,9}) TestEqual(TEXT("Medium runtime keeps each layer"),Groups[Slot].Num(),1);

    // The fixture root is exactly -2.5 m. Test both sides and equality in each payload.
    for (bool FineBand : {false,true}) for (double SplitM : {-3.,-2.5,-2.})
    {
        TArray<FTransform> Split[Gam3RavineField::PlacementGroups];
        const bool Valid=Gam3RavineField::ReadGroups(FineBand ? Folder/TEXT("fine") : MediumPath,
            FineBand,128,8,0,Split,true,true,SplitM,true);
        if (!TestTrue(TEXT("Split records"),Valid)) return false;
        const int32 High=SplitM<=-2.5 ? 1 : 0;
        TestEqual(TEXT("Bank roots at or above cutoff"),Split[Gam3RavineField::HighBankShrubGroup].Num(),High);
        TestEqual(TEXT("Remaining bank roots"),Split[Gam3RavineField::BankShrubGroup].Num(),1-High);
    }
    auto* Base=LoadObject<UStaticMesh>(nullptr,TEXT("/Engine/BasicShapes/Cube.Cube"));
    auto* Clump=LoadObject<UStaticMesh>(nullptr,TEXT("/Engine/BasicShapes/Cone.Cone"));
    if (!TestNotNull(TEXT("Base fixture"),Base) || !TestNotNull(TEXT("Clump fixture"),Clump)) return false;
    auto* MediumShrub=LoadObject<UStaticMesh>(nullptr,TEXT("/Engine/BasicShapes/Cylinder.Cylinder"));
    if (!TestNotNull(TEXT("Medium shrub fixture"),MediumShrub)) return false;
    // Every availability combination, including a palette containing only the medium alternate.
    for (int32 Mask=0; Mask<8; ++Mask)
    {
        auto* P=NewObject<UGam3RavinePalette>();
        P->Meshes.SetNum(7);
        if (Mask & 1) P->Meshes[2]=Base;
        if (Mask & 2) P->BankShrubMesh=Clump;
        if (Mask & 4) P->MediumBankShrubMesh=MediumShrub;
        UStaticMesh* Ordinary=(Mask & 1) ? Base : nullptr;
        UStaticMesh* DetailedShrub=(Mask & 2) ? Clump : Ordinary;
        TestTrue(TEXT("Fine species fallback"),P->MeshForBand(2,false,false,true)==DetailedShrub);
        TestTrue(TEXT("Medium species fallback"),P->MeshForBand(2,true,false,true)==((Mask & 4) ? MediumShrub : DetailedShrub));
        TestTrue(TEXT("Ordinary shrubs ignore alternates"),P->MeshForBand(2,true)==Ordinary);
    }
    const FSoftObjectPath Override(TEXT("/Engine/BasicShapes/Sphere.Sphere"));
    for (int32 Pass=0; Pass<6; ++Pass)
    {
        auto* Settings=NewObject<UGam3RavinePointsSettings>();
        Settings->bUseExecutionCell=false;
        Settings->Cell=FIntPoint(-1,2);
        Settings->WorldDirectory=Name;
        Settings->bCanopyProxy=Pass==1;
        Settings->bAllMediumPlacements=Pass>=2;
        auto* Palette=NewObject<UGam3RavinePalette>(Settings);
        Palette->Meshes.Init(Base,7);
        Palette->MediumGroundMesh=Pass==3 ? nullptr : Clump;
        if (Pass==5) Palette->SlopeGroundMesh=LoadObject<UStaticMesh>(nullptr,TEXT("/Engine/BasicShapes/Cylinder.Cylinder"));
        if (Pass!=3) Palette->BankShrubMesh=Clump;
        if (Pass==0 || Pass>=4) Palette->MediumBankShrubMesh=MediumShrub;
        if (Pass!=3) Palette->IvyMesh=Clump;
        Settings->AuthoredPalette=Palette;
        if (Pass==4) Settings->MeshPalette[3]=TSoftObjectPtr<UStaticMesh>(Override);
        if (Pass==4) Settings->MeshPalette[2]=TSoftObjectPtr<UStaticMesh>(Override);
        if (Pass==4) Settings->MeshPalette[5]=TSoftObjectPtr<UStaticMesh>(Override);
        const TArray<int32> Expected=Pass==0 ? TArray<int32>{3,4,2,5} :
                                    Pass==1 ? TArray<int32>{6} : TArray<int32>{1,2,3,4,5,6,2,5};

        FPCGDataCollection Input;
        Input.TaggedData.Emplace_GetRef().Data = Settings;
        auto Element = Settings->GetElement();
        TUniquePtr<FPCGContext> Context(Element->Initialize(FPCGInitializeElementParams(&Input,nullptr,nullptr)));
        Context->InitializeSettings();
        Context->AsyncState.NumAvailableTasks = 1;
        while (!Element->Execute(Context.Get())) {}
        if (!TestEqual(TEXT("One output"),Context->OutputData.TaggedData.Num(),1)) return false;
        const auto* Points = Cast<UPCGBasePointData>(Context->OutputData.TaggedData[0].Data);
        if (!TestNotNull(TEXT("Point data"),Points) || !TestEqual(TEXT("Band point count"),Points->GetNumPoints(),Expected.Num())) return false;
        const FTransform& Pose = Points->GetConstTransformValueRange()[0];
        TestTrue(TEXT("Signed cell, metres and axes"),Pose.GetLocation().Equals(FVector(-12675,32000,-250),.001));
        TestTrue(TEXT("Authored scale"),Pose.GetScale3D().Equals(FVector(.5),.001));
        TestTrue(TEXT("Yaw follows converted basis"),FMath::IsNearlyEqual(Pose.Rotator().Yaw,-FMath::RadiansToDegrees(1.),.001));
        const auto* Layer = Points->Metadata->GetConstTypedAttribute<int32>(FName(TEXT("PaletteIndex")));
        const auto* High = Points->Metadata->GetConstTypedAttribute<bool>(FName(TEXT("BankShrubHigh")));
        const auto* Species = Points->Metadata->GetConstTypedAttribute<int32>(FName(TEXT("ShrubVariant")));
        const auto* Mesh = Points->Metadata->GetConstTypedAttribute<FSoftObjectPath>(FName(TEXT("Mesh")));
        const auto* VineSpecies=Points->Metadata->GetConstTypedAttribute<int32>(TEXT("VineVariant"));
        if (!TestNotNull(TEXT("Vine species metadata"),VineSpecies) || !TestNotNull(TEXT("Bank height metadata"),High) || !TestNotNull(TEXT("Shrub species metadata"),Species) || !TestNotNull(TEXT("Palette metadata"),Layer) || !TestNotNull(TEXT("Mesh path metadata"),Mesh)) return false;
        for (int32 I=0; I<Expected.Num(); ++I)
        {
            const auto Entry=Points->GetConstMetadataEntryValueRange()[I];
            const int32 Slot=Expected[I];
            FSoftObjectPath Asset(Base);
            const bool Ivy=Slot==5 && I==Expected.Num()-1;
            TestEqual(TEXT("Vine species"),VineSpecies->GetValueFromItemKey(Entry),Ivy ? 1 : 0);
            if (Ivy && Pass!=3) Asset=FSoftObjectPath(Clump);
            if (Slot==5 && Pass==4) Asset=Override;
            const bool BankShrub=Slot==2 && I==Expected.Num()-2;
            TestEqual(TEXT("Upper bank band"),High->GetValueFromItemKey(Entry),BankShrub);
            TestEqual(TEXT("Shrub species"),Species->GetValueFromItemKey(Entry),BankShrub ? 1 : 0);
            if (BankShrub && Pass!=3) Asset=FSoftObjectPath(Pass>=4 ? MediumShrub : Clump);
            if (Slot==2 && Pass==4) Asset=Override;
            if (Slot==3 && Pass==2) Asset=FSoftObjectPath(Clump);
            if (Slot==3 && Pass==4) Asset=Override;
            if (Slot==3 && Pass==5) Asset=FSoftObjectPath(Palette->SlopeGroundMesh.Get());
            if (Slot==3 && Pass>=2)
            {
                const double Pitch=-8./128.;
                const FVector Uphill(FMath::Sin(1.)*FMath::Cos(Pitch),FMath::Cos(1.)*FMath::Cos(Pitch),FMath::Sin(Pitch));
                const auto& Rotation=Points->GetConstTransformValueRange()[I].GetRotation();
                TestTrue(TEXT("PCG slope follows converted local +Z"),Rotation.GetAxisY().Equals(Uphill,1.e-6));
            }
            TestEqual(TEXT("Palette index"),Layer->GetValueFromItemKey(Entry),Slot);
            TestTrue(TEXT("Native mesh-selector path"),Mesh->GetValueFromItemKey(Entry)==Asset);
        }
    }
    return true;
}
#endif
