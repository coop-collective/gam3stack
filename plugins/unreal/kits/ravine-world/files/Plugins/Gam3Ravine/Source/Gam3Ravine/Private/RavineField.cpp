#include "RavineField.h"
#include "RavineHorizonWire.h"
#include "RavineSkyline.h"
#include "RavineMediumTerrain.h"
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
bool LoadHorizon(const FString& Folder,const FJsonObject& Horizon,FRavineField& Field)
{
    const TArray<TSharedPtr<FJsonValue>> *Vertices,*Indices,*Pages;
    int32 Width=0;
    if (!Integer(Horizon,TEXT("pageCells"),Width) || Width!=Gam3RavineWire::PageWidth ||
        !Horizon.TryGetArrayField(TEXT("vertices"),Vertices) || Vertices->Num()<3 || Vertices->Num()>Gam3RavineWire::MaxHorizonVertices ||
        !Horizon.TryGetArrayField(TEXT("indices"),Indices) || Indices->IsEmpty() || Indices->Num()%3 || Indices->Num()>6*Vertices->Num() ||
        !Horizon.TryGetArrayField(TEXT("pages"),Pages) || Pages->IsEmpty() || Pages->Num()>Field.Cells.Num()) return false;
    auto Layout=MakeShared<FHorizonLayout>();
    for (const auto& Vertex:*Vertices)
    {
        const TArray<TSharedPtr<FJsonValue>>* XY;
        double X,Y;
        if (!Vertex->TryGetArray(XY) || XY->Num()!=2 || !(*XY)[0]->TryGetNumber(X) || !(*XY)[1]->TryGetNumber(Y) ||
            !FMath::IsFinite(X) || !FMath::IsFinite(Y) || X<0 || Y<0 || X>Field.CellM || Y>Field.CellM) return false;
        Layout->Vertices.Emplace(X,Y);
    }
    for (const auto& Value:*Indices)
    {
        double I;
        if (!Value->TryGetNumber(I) || !FMath::IsFinite(I) || I<0 || I>=Vertices->Num() || std::floor(I)!=I) return false;
        Layout->Indices.Add(int32(I));
    }
    for (int32 I=0; I<Layout->Indices.Num(); I+=3)
    {
        auto& T=Layout->Indices;
        const auto A=Layout->Vertices[T[I]],B=Layout->Vertices[T[I+1]],C=Layout->Vertices[T[I+2]];
        const double Cross=FVector2D::CrossProduct(B-A,C-A);
        if (FMath::IsNearlyZero(Cross)) return false;
        // UE's upward-facing procedural section winds clockwise in the XY plane.
        if (Cross>0) Swap(T[I+1],T[I+2]);
    }
    TMap<FIntPoint,FHorizonPageFile> Files;
    for (const auto& Page:*Pages)
    {
        const TSharedPtr<FJsonObject>* Object;
        FIntPoint P;
        FString Rel;
        if (!Page->TryGetObject(Object) || !Object->IsValid() || !Integer(**Object,TEXT("x"),P.X) ||
            !Integer(**Object,TEXT("z"),P.Y) || Files.Contains(P) || !(*Object)->TryGetStringField(TEXT("data"),Rel) || !RelativePath(Rel)) return false;
        Files.Add(P,{Folder/Rel,0});
    }
    for (const auto& Cell:Field.Cells)
    {
        auto* Page=Files.Find({Gam3RavineWire::PageCoordinate(Cell.Key.X),Gam3RavineWire::PageCoordinate(Cell.Key.Y)});
        if (Page) Page->ChildMask|=uint16(1u<<((uint32(Cell.Key.X)&3u)+4*(uint32(Cell.Key.Y)&3u)));
    }
    for (const auto& Page:Files) if (!Page.Value.ChildMask) return false;
    Field.HorizonLayout=MoveTemp(Layout);
    Field.HorizonPages=MoveTemp(Files);
    return true;
}

bool ReadCoverDescriptor(const FString& Folder,const FJsonObject& Object,FCoverAtlas& Atlas)
{
    const TArray<TSharedPtr<FJsonValue>>* Origin=nullptr;
    FString File;
    if (!Object.HasTypedField<EJson::String>(TEXT("file")) || !Object.TryGetStringField(TEXT("file"),File) || !RelativePath(File) ||
        !Object.HasTypedField<EJson::Number>(TEXT("size")) || !Integer(Object,TEXT("size"),Atlas.Size) || Atlas.Size<1 || Atlas.Size>2048 ||
        !Object.TryGetArrayField(TEXT("originM"),Origin) || Origin->Num()!=2 ||
        (*Origin)[0]->Type!=EJson::Number || (*Origin)[1]->Type!=EJson::Number ||
        !(*Origin)[0]->TryGetNumber(Atlas.OriginM.X) || !(*Origin)[1]->TryGetNumber(Atlas.OriginM.Y) ||
        !FMath::IsFinite(Atlas.OriginM.X) || !FMath::IsFinite(Atlas.OriginM.Y) ||
        !Object.HasTypedField<EJson::Number>(TEXT("texelM")) || !Object.TryGetNumberField(TEXT("texelM"),Atlas.TexelM) ||
        !FMath::IsFinite(Atlas.TexelM) || Atlas.TexelM<=0) return false;
    Atlas.Path=Folder/File;
    return IFileManager::Get().FileSize(*Atlas.Path)==int64(Atlas.Size)*Atlas.Size;
}

bool LoadField(const FString& Folder, FRavineField& Field, bool IncludeHorizon)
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
    auto ReadAtlas=[&](const TCHAR* Name,TOptional<FCoverAtlas>& Target)
    {
        if (!Root->HasField(Name)) { Target.Reset(); return true; }
        const TSharedPtr<FJsonObject>* Object=nullptr;
        FCoverAtlas Atlas;
        if (!Root->TryGetObjectField(Name,Object) || !Object->IsValid() || !ReadCoverDescriptor(Folder,**Object,Atlas))
        {
            UE_LOG(LogTemp,Error,TEXT("Gam3Ravine: invalid %s metadata or R8 payload in %s"),Name,*Folder);
            return false;
        }
        Target.Emplace(MoveTemp(Atlas));
        return true;
    };
    if (!ReadAtlas(TEXT("groundCover"),Field.GroundCover) || !ReadAtlas(TEXT("mossCover"),Field.MossCover)) return false;
    FString VineMode;
    Field.IvyVines = Root->HasTypedField<EJson::String>(TEXT("vineVariants")) &&
        Root->TryGetStringField(TEXT("vineVariants"),VineMode) && VineMode.Equals(TEXT("ivy-v1"),ESearchCase::CaseSensitive);
    FString ShrubMode;
    Field.BankShrubs = Root->HasTypedField<EJson::String>(TEXT("shrubVariants")) &&
        Root->TryGetStringField(TEXT("shrubVariants"),ShrubMode) && ShrubMode.Equals(TEXT("bank-v1"),ESearchCase::CaseSensitive);
    double SplitM;
    Field.BankShrubSplitM.Reset();
    if (Field.BankShrubs && Root->HasTypedField<EJson::Number>(TEXT("bankShrubSplitM")) &&
        Root->TryGetNumberField(TEXT("bankShrubSplitM"),SplitM) && FMath::IsFinite(SplitM))
        Field.BankShrubSplitM=SplitM;
    FString GroundMode;
    Field.SlopeGround = Root->HasTypedField<EJson::String>(TEXT("mediumGround")) &&
        Root->TryGetStringField(TEXT("mediumGround"),GroundMode) && GroundMode.Equals(TEXT("slope-v2"),ESearchCase::CaseSensitive);
    FString MediumMode;
    Field.AdaptiveMedium = gam3::ravine::MediumTerrain::supported(Field.Grid) &&
        Root->HasTypedField<EJson::String>(TEXT("mediumTerrain")) && Root->TryGetStringField(TEXT("mediumTerrain"),MediumMode) &&
        MediumMode.Equals(TEXT("adaptive-v1"),ESearchCase::CaseSensitive);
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
        if ((*Obj)->HasField(TEXT("mediumRefinement")))
        {
            const TArray<TSharedPtr<FJsonValue>>* Codes;
            if (!Field.AdaptiveMedium || Field.Grid!=65 || Field.CellM!=128. ||
                !Root->HasTypedField<EJson::Number>(TEXT("heightGridSize")) || !Root->HasTypedField<EJson::Number>(TEXT("cellSizeM")) ||
                !(*Obj)->TryGetArrayField(TEXT("mediumRefinement"),Codes) || Codes->Num()>256) return false;
            int32 PreviousPatch=-1;
            Files.MediumRefinement.Reserve(Codes->Num());
            for (const auto& ValueCode : *Codes)
            {
                double Code;
                if (!ValueCode || ValueCode->Type!=EJson::Number || !ValueCode->TryGetNumber(Code) ||
                    !FMath::IsFinite(Code) || Code<0 || Code>511 || std::floor(Code)!=Code) return false;
                const int32 Patch=int32(Code)/2;
                if (Patch<=PreviousPatch) return false;
                PreviousPatch=Patch;
                Files.MediumRefinement.Add(uint16(Code));
            }
        }
        Files.Height = Folder / Files.Height;
        Files.Objects = Folder / Files.Objects;
        Files.Proxy = Folder / Files.Proxy;
        Field.Cells.Add(Key, MoveTemp(Files));
    }
    const bool HasSkyline=Root->HasField(TEXT("skyline"));
    if ((IncludeHorizon || HasSkyline) && Root->HasField(TEXT("horizon")))
    {
        const TSharedPtr<FJsonObject>* Horizon;
        if (!Root->TryGetObjectField(TEXT("horizon"),Horizon) || !LoadHorizon(Folder,**Horizon,Field))
            UE_LOG(LogTemp,Warning,TEXT("Gam3Ravine: invalid horizon index. Fine and proxy cells remain available."));
    }
    if (HasSkyline)
    {
        const TSharedPtr<FJsonObject>* Object=nullptr;
        FString Path;
        if (!Root->TryGetObjectField(TEXT("skyline"),Object) || !Object->IsValid() ||
            !(*Object)->HasTypedField<EJson::String>(TEXT("data")) || !(*Object)->TryGetStringField(TEXT("data"),Path) ||
            !RelativePath(Path) || !ReadSkyline(Folder/Path,Field,IncludeHorizon))
        {
            UE_LOG(LogTemp,Error,TEXT("Gam3Ravine: invalid skyline descriptor or payload in %s"),*Folder);
            return false;
        }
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

TArray<uint8> DownsampleCover(TConstArrayView<uint8> Source,int32 Size)
{
    check(Size>1 && Size<=2048 && Source.Num()==Size*Size);
    const int32 NextSize=Size/2;
    TArray<uint8> Next;
    Next.SetNumUninitialized(NextSize*NextSize);
    // Integrate the exact covered area. Odd dimensions share an edge texel between adjacent boxes.
    for (int32 Y=0; Y<NextSize; ++Y)
        for (int32 X=0; X<NextSize; ++X)
        {
            const int32 X0=X*Size,X1=X0+Size,Y0=Y*Size,Y1=Y0+Size;
            uint32 Sum=0;
            for (int32 Sy=Y0/NextSize; Sy<=(Y1-1)/NextSize; ++Sy)
            {
                const int32 Wy=FMath::Min(Y1,(Sy+1)*NextSize)-FMath::Max(Y0,Sy*NextSize);
                for (int32 Sx=X0/NextSize; Sx<=(X1-1)/NextSize; ++Sx)
                {
                    const int32 Wx=FMath::Min(X1,(Sx+1)*NextSize)-FMath::Max(X0,Sx*NextSize);
                    Sum+=Source[Sy*Size+Sx]*Wx*Wy;
                }
            }
            Next[Y*NextSize+X]=uint8((Sum+(Size*Size)/2)/(Size*Size));
        }
    return Next;
}

// Engine basic shapes have a 1 m extent and a centered pivot. Project meshes use their native dimensions and pivot.
const FVector PreviewSizeM[] = {{6,6,12}, {3.2,3.2,4}, {1.7,1.7,1.2}, {.55,.55,.35}, {5,3.8,6}, {.3,.3,2}, {13,13,10}};
FTransform PlacementTransform(const Gam3RavineWire::Record& R,uint16 PreviewMask)
{
    FVector Scale(R.Scale);
    FVector Pos(R.X*100., R.Z*100., R.Y*100.);
    FQuat Rotation = FRotator(0,-FMath::RadiansToDegrees(double(R.Yaw)),0).Quaternion();
    // Pack local +Z is Unreal +Y. Tilt it uphill about the unchanged local +X axis.
    if (R.Pitch!=0) Rotation = Rotation*FQuat(FVector::ForwardVector,double(R.Pitch));
    if (PreviewMask & (1u<<GroupFor(R,{})))
    {
        Scale *= PreviewSizeM[R.Palette];
        Pos += Rotation.GetAxisZ()*(Scale.Z*50.);
    }
    return FTransform(Rotation, Pos, Scale);
}
bool VisitPlacements(const FString& Path, bool Fine, double CellM, int32 Limit, bool SlopeGround, bool BankShrubs, bool IvyVines,
                     TFunctionRef<void(const Gam3RavineWire::Record&)> Visit)
{
    TArray<uint8> Records;
    if (!ReadBytes(Path,Gam3RavineWire::RecordBytes,Limit,false,Records)) return false;
    for (int32 Offset=0; Offset<Records.Num(); Offset+=Gam3RavineWire::RecordBytes)
    {
        Gam3RavineWire::Record R;
        if (!Gam3RavineWire::ReadRecord(&Records[Offset],CellM,!Fine,R,SlopeGround,BankShrubs,IvyVines)) return false;
        Visit(R);
    }
    return true;
}
bool ReadGroups(const FString& Path, bool Fine, double CellM, int32 Limit, uint16 PreviewMask, TArray<FTransform> (&Groups)[PlacementGroups],bool SlopeGround,bool BankShrubs,TOptional<double> BankShrubSplitM,bool IvyVines)
{
    return VisitPlacements(Path,Fine,CellM,Limit,SlopeGround,BankShrubs,IvyVines,[&](const Gam3RavineWire::Record& R)
    {
        Groups[GroupFor(R,BankShrubSplitM)].Add(PlacementTransform(R,PreviewMask));
    });
}
}
