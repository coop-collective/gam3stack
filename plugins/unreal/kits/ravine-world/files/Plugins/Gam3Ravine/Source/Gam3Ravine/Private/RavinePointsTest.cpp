#if WITH_DEV_AUTOMATION_TESTS

#include "Gam3RavinePoints.h"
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

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FRavineCellPointsTest, "Gam3.Ravine.CellPoints",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FRavineCellPointsTest::RunTest(const FString& Parameters)
{
    const FString Name = TEXT("Gam3RavineTest-") + FGuid::NewGuid().ToString(EGuidFormats::Digits);
    const FString Folder = FPaths::ProjectContentDir()/Name;
    if (!IFileManager::Get().MakeDirectory(*Folder,true)) return false;
    ON_SCOPE_EXIT { IFileManager::Get().DeleteDirectory(*Folder,false,true); };

    const TCHAR* Manifest = TEXT(R"({"format":"gam3-ravine-v1","cellSizeM":128,"heightGridSize":65,"terrainMinM":-24,"terrainMaxM":192,"cells":[{"x":-1,"z":2,"height":"field.r16","objects":"fine","proxy":"coarse"}]})");
    TArray<uint8> Record = {0,0,160,63,0,0,32,192,0,0,128,66,0,0,128,63,0,0,0,63,4,0,0,0};
    if (!FFileHelper::SaveStringToFile(Manifest,*(Folder/TEXT("world.json"))) ||
        !FFileHelper::SaveArrayToFile(Record,*(Folder/TEXT("fine")))) return false;
    Gam3RavineWire::Record Decoded;
    for (int32 Slot=0; Slot<8; ++Slot)
    {
        Record[20]=uint8(Slot);
        TestEqual(TEXT("Fine wire palette"),Gam3RavineWire::ReadRecord(Record.GetData(),128,false,Decoded),Slot<6);
        TestEqual(TEXT("Medium wire palette"),Gam3RavineWire::ReadRecord(Record.GetData(),128,true,Decoded),
            Slot==1 || Slot==2 || Slot==4 || Slot==5 || Slot==6);
        TestEqual(TEXT("Horizon wire palette"),Gam3RavineWire::ReadHorizonCrown(Record.GetData(),128,Decoded),Slot==6);
    }
    TArray<uint8> Medium;
    for (int32 Slot : {1,2,4,5,6})
    {
        Record[20] = uint8(Slot);
        Medium.Append(Record);
    }
    const FString MediumPath=Folder/TEXT("coarse");
    if (!FFileHelper::SaveArrayToFile(Medium,*MediumPath)) return false;
    TArray<FTransform> Groups[7];
    if (!TestTrue(TEXT("Medium runtime accepts mixed placements"),Gam3RavineField::ReadGroups(MediumPath,false,128,5,0,Groups))) return false;
    for (int32 Slot : {1,2,4,5,6}) TestEqual(TEXT("Medium runtime keeps each layer"),Groups[Slot].Num(),1);

    const FSoftObjectPath Asset(TEXT("/Engine/BasicShapes/Cube.Cube"));
    for (int32 Pass = 0; Pass < 2; ++Pass)
    {
        const int32 Slot = Pass == 0 ? 4 : 6;
        auto* Settings = NewObject<UGam3RavinePointsSettings>();
        Settings->bUseExecutionCell = false;
        Settings->Cell = FIntPoint(-1,2);
        Settings->WorldDirectory = Name;
        Settings->bCanopyProxy = Pass != 0;
        Settings->MeshPalette[Slot] = TSoftObjectPtr<UStaticMesh>(Asset);

        FPCGDataCollection Input;
        Input.TaggedData.Emplace_GetRef().Data = Settings;
        auto Element = Settings->GetElement();
        TUniquePtr<FPCGContext> Context(Element->Initialize(FPCGInitializeElementParams(&Input,nullptr,nullptr)));
        Context->InitializeSettings();
        Context->AsyncState.NumAvailableTasks = 1;
        while (!Element->Execute(Context.Get())) {}
        if (!TestEqual(TEXT("One output"),Context->OutputData.TaggedData.Num(),1)) return false;
        const auto* Points = Cast<UPCGBasePointData>(Context->OutputData.TaggedData[0].Data);
        if (!TestNotNull(TEXT("Point data"),Points) || !TestEqual(TEXT("One point"),Points->GetNumPoints(),1)) return false;
        const FTransform& Pose = Points->GetConstTransformValueRange()[0];
        TestTrue(TEXT("Signed cell, metres and axes"),Pose.GetLocation().Equals(FVector(-12675,32000,-250),.001));
        TestTrue(TEXT("Authored scale"),Pose.GetScale3D().Equals(FVector(.5),.001));
        TestTrue(TEXT("Yaw follows converted basis"),FMath::IsNearlyEqual(Pose.Rotator().Yaw,-FMath::RadiansToDegrees(1.),.001));
        const int64 Key = Points->GetConstMetadataEntryValueRange()[0];
        const auto* Layer = Points->Metadata->GetConstTypedAttribute<int32>(FName(TEXT("PaletteIndex")));
        const auto* Mesh = Points->Metadata->GetConstTypedAttribute<FSoftObjectPath>(FName(TEXT("Mesh")));
        if (!TestNotNull(TEXT("Palette metadata"),Layer) || !TestNotNull(TEXT("Mesh path metadata"),Mesh)) return false;
        TestEqual(TEXT("Palette index"),Layer->GetValueFromItemKey(Key),Slot);
        TestTrue(TEXT("Native mesh-selector path"),Mesh->GetValueFromItemKey(Key)==Asset);
    }
    return true;
}
#endif
