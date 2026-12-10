#include "RavineField.h"
#include "RavineWire.h"
#include "Dom/JsonObject.h"
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

namespace Gam3RavineField
{
bool RelativePath(const FString& Path)
{
    TArray<FString> Parts;
    Path.ParseIntoArray(Parts, TEXT("/"), false);
    return !Path.IsEmpty() && FPaths::IsRelative(Path) && !Path.Contains(TEXT("\\")) &&
           !Path.Contains(TEXT(":")) && !Parts.Contains(TEXT("..")) && !Parts.Contains(TEXT(""));
}
bool Integer(const FJsonObject& Obj, const TCHAR* Name, int32& Out)
{
    double N;
    if (!Obj.TryGetNumberField(Name, N) || !FMath::IsFinite(N) || N < MIN_int32 ||
        N > MAX_int32 || std::floor(N) != N) return false;
    Out = int32(N);
    return true;
}
bool LoadField(const FString& Folder, FRavineField& Field)
{
    FString Json, Format;
    TSharedPtr<FJsonObject> Root;
    if (!FFileHelper::LoadFileToString(Json, *(Folder / TEXT("world.json"))) ||
        !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json), Root) || !Root) return false;
    const TArray<TSharedPtr<FJsonValue>>* Cells;
    if (!Root->TryGetStringField(TEXT("format"), Format) || Format != TEXT("gam3-ravine-v1") ||
        !Root->TryGetNumberField(TEXT("cellSizeM"), Field.CellM) || !FMath::IsFinite(Field.CellM) || Field.CellM < 1 ||
        !Root->TryGetNumberField(TEXT("terrainMinM"), Field.MinM) || !FMath::IsFinite(Field.MinM) ||
        !Root->TryGetNumberField(TEXT("terrainMaxM"), Field.MaxM) || !FMath::IsFinite(Field.MaxM) || Field.MinM >= Field.MaxM ||
        !Integer(*Root, TEXT("heightGridSize"), Field.Grid) || Field.Grid < 2 || Field.Grid > 257 ||
        !Root->TryGetArrayField(TEXT("cells"), Cells) || Cells->IsEmpty()) return false;
    double WaterM;
    if (Root->TryGetNumberField(TEXT("waterM"),WaterM) && FMath::IsFinite(WaterM)) Field.WaterCm = WaterM*100.;
    for (const auto& Value : *Cells)
    {
        const TSharedPtr<FJsonObject>* Obj;
        FIntPoint Key;
        FCellFiles Files;
        if (!Value || !Value->TryGetObject(Obj) || !Obj->IsValid() ||
            !Integer(**Obj, TEXT("x"), Key.X) || !Integer(**Obj, TEXT("z"), Key.Y) || Field.Cells.Contains(Key) ||
            !(*Obj)->TryGetStringField(TEXT("height"), Files.Height) || !RelativePath(Files.Height) ||
            !(*Obj)->TryGetStringField(TEXT("objects"), Files.Objects) || !RelativePath(Files.Objects) ||
            !(*Obj)->TryGetStringField(TEXT("proxy"), Files.Proxy) || !RelativePath(Files.Proxy)) return false;
        Files.Height = Folder / Files.Height;
        Files.Objects = Folder / Files.Objects;
        Files.Proxy = Folder / Files.Proxy;
        Field.Cells.Add(Key, MoveTemp(Files));
    }
    return true;
}
bool ReadBytes(const FString& Path, int32 Stride, int32 MaxCount, bool Exact, TArray<uint8>& Bytes)
{
    TUniquePtr<FArchive> Reader(IFileManager::Get().CreateFileReader(*Path));
    if (!Reader) return false;
    const int64 Size = Reader->TotalSize();
    if (Size < 0 || Size > int64(Stride)*MaxCount || Size % Stride || (Exact && Size != int64(Stride)*MaxCount)) return false;
    Bytes.SetNumUninitialized(int32(Size));
    if (Size) Reader->Serialize(Bytes.GetData(), Size);
    return !Reader->IsError();
}

// Engine basic shapes have a 1 m extent and a centered pivot. Project meshes use their native dimensions and pivot.
const FVector PreviewSizeM[] = {{6,6,12}, {3.2,3.2,4}, {1.7,1.7,1.2}, {.55,.55,.35}, {5,3.8,6}, {.3,.3,2}, {13,13,10}};
bool ReadGroups(const FString& Path, bool Fine, double CellM, int32 Limit, uint8 PreviewMask, TArray<FTransform> (&Groups)[7])
{
    TArray<uint8> Records;
    if (!ReadBytes(Path,Gam3RavineWire::RecordBytes,Limit,false,Records)) return false;
    for (int32 Offset=0; Offset<Records.Num(); Offset+=Gam3RavineWire::RecordBytes)
    {
        Gam3RavineWire::Record R;
        if (!Gam3RavineWire::ReadRecord(&Records[Offset],CellM,!Fine,R)) return false;
        FVector Scale(R.Scale);
        FVector Pos(R.X*100., R.Z*100., R.Y*100.);
        if (PreviewMask & (1u<<R.Palette))
        {
            Scale *= PreviewSizeM[R.Palette];
            Pos.Z += Scale.Z*50.;
        }
        Groups[R.Palette].Emplace(FRotator(0,-FMath::RadiansToDegrees(double(R.Yaw)),0), Pos, Scale);
    }
    return true;
}
}
