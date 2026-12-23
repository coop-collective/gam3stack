#include "WorldPack.h"
#include "Dom/JsonObject.h"
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

DEFINE_LOG_CATEGORY_STATIC(LogWorldPack, Log, All);

float FWorldPackGrid::Sample(double X, double Y) const
{
	const double U = FMath::Clamp((X / Size + .5) * (Samples - 1), 0., Samples - 1.001), V = FMath::Clamp((Y / Size + .5) * (Samples - 1), 0., Samples - 1.001);
	const int32 I = int32(U), J = int32(V), K = J * Samples + I; const float A = float(U - I), B = float(V - J);
	return FMath::Lerp(FMath::Lerp(Values[K], Values[K + 1], A), FMath::Lerp(Values[K + Samples], Values[K + Samples + 1], A), B);
}

static FVector ReadPoint(const TArray<TSharedPtr<FJsonValue>>& V) { return FVector(V[0]->AsNumber(), V[1]->AsNumber(), V[2]->AsNumber()); }

TSharedPtr<const FWorldPack> FWorldPack::Get(const FString& InDir)
{
	static FCriticalSection CacheLock;
	static TMap<FString, TPair<FDateTime, TSharedPtr<FWorldPack>>> Cache;
	const FString Dir = FPaths::ConvertRelativePathToFull(InDir.IsEmpty() ? FPaths::ProjectDir() / TEXT("WorldPack") : InDir), File = Dir / TEXT("pack.json");
	const FDateTime Stamp = IFileManager::Get().GetTimeStamp(*File);
	FScopeLock Scope(&CacheLock);
	if (const auto* Hit = Cache.Find(Dir)) { if (Hit->Key == Stamp) return Hit->Value; }

	FString Text; TSharedPtr<FJsonObject> Root;
	if (!FFileHelper::LoadFileToString(Text, *File) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Root))
	{
		UE_LOG(LogWorldPack, Error, TEXT("No prepared pack at %s. Run: node ue.mjs prepare"), *File);
		return nullptr;
	}
	TSharedPtr<FWorldPack> Pack = MakeShared<FWorldPack>();
	Pack->Dir = Dir; Pack->Samples = Root->GetIntegerField(TEXT("samples")); Pack->Size = Root->GetNumberField(TEXT("size"));
	Pack->HeightMin = Root->GetNumberField(TEXT("heightMin")); Pack->HeightMax = Root->GetNumberField(TEXT("heightMax"));
	Root->TryGetStringArrayField(TEXT("layers"), Pack->Layers); Root->TryGetStringArrayField(TEXT("masks"), Pack->Masks);
	Pack->GridFiles.Add(TEXT("height"), Dir / TEXT("height.r16"));
	for (const FString& Name : Pack->Layers) Pack->GridFiles.Add(Name, Dir / TEXT("ground") / Name + TEXT(".r8"));
	for (const FString& Name : Pack->Masks) Pack->GridFiles.Add(Name, Dir / TEXT("masks") / Name + TEXT(".r8"));

	for (const auto& Value : Root->GetArrayField(TEXT("lines")))
	{
		const auto& O = Value->AsObject(); FWorldPackLine& Line = Pack->Lines.AddDefaulted_GetRef();
		Line.Kind = O->GetStringField(TEXT("kind")); Line.Name = O->GetStringField(TEXT("name")); Line.Width = O->GetNumberField(TEXT("width"));
		for (const auto& P : O->GetArrayField(TEXT("points"))) { const auto& V = P->AsArray(); Line.Points.Add(ReadPoint(V)); Line.Widths.Add(float(V[3]->AsNumber())); }
	}
	for (const auto& Value : Root->GetArrayField(TEXT("plots")))
	{
		const auto& O = Value->AsObject(); FWorldPackItem& Item = Pack->Plots.AddDefaulted_GetRef();
		Item.Name = O->GetStringField(TEXT("kind")); Item.Group = O->GetStringField(TEXT("town"));
		Item.Transform = FTransform(FRotator(0, O->GetNumberField(TEXT("yaw")), 0), ReadPoint(O->GetArrayField(TEXT("at"))));
		Item.HalfExtent = ReadPoint(O->GetArrayField(TEXT("half"))); Item.Id = O->GetIntegerField(TEXT("seed"));
		Item.Storeys = O->GetIntegerField(TEXT("storeys")); Item.Order = O->GetIntegerField(TEXT("order")); Item.bBuilt = O->GetBoolField(TEXT("built"));
	}
	for (const auto& Value : Root->GetArrayField(TEXT("placed")))
	{
		const auto& V = Value->AsArray(); FWorldPackItem& Item = Pack->Placed.AddDefaulted_GetRef(); Item.Name = V[0]->AsString();
		Item.Transform = FTransform(FRotator(0, V[5]->AsNumber(), 0), FVector(V[1]->AsNumber(), V[2]->AsNumber(), V[3]->AsNumber()), FVector(V[4]->AsNumber())); Item.Id = int32(V[6]->AsNumber());
	}
	UE_LOG(LogWorldPack, Display, TEXT("Pack %s: %d samples, %d layers, %d masks, %d lines, %d plots, %d placed"), *Dir, Pack->Samples, Pack->Layers.Num(), Pack->Masks.Num(), Pack->Lines.Num(), Pack->Plots.Num(), Pack->Placed.Num());
	Cache.Add(Dir, { Stamp, Pack });
	return Pack;
}

const FWorldPackGrid* FWorldPack::Grid(const FString& Name) const
{
	FScopeLock Scope(&Lock);
	if (const auto* Hit = Grids.Find(Name)) return Hit->Get();
	TUniquePtr<FWorldPackGrid> Out; TArray<uint8> Raw;
	// A mask that a stage published in an earlier run is not in pack.json, but its file is there.
	const FString* Listed = GridFiles.Find(Name); const FString Published = Dir / TEXT("masks") / Name + TEXT(".r8"); const FString* File = Listed ? Listed : FPaths::FileExists(Published) ? &Published : nullptr;
	if (File && FFileHelper::LoadFileToArray(Raw, **File))
	{
		const int32 Count = Samples * Samples; const bool bHeight = Name == TEXT("height");
		if (Raw.Num() == Count * (bHeight ? 2 : 1))
		{
			Out = MakeUnique<FWorldPackGrid>(); Out->Samples = Samples; Out->Size = Size; Out->Values.SetNumUninitialized(Count);
			for (int32 K = 0; K < Count; ++K) Out->Values[K] = bHeight ? float(HeightMin + (Raw[2 * K] | Raw[2 * K + 1] << 8) / 65535. * (HeightMax - HeightMin)) : Raw[K] / 255.f;
		}
		else UE_LOG(LogWorldPack, Error, TEXT("%s has %d bytes, which does not match %d samples"), **File, Raw.Num(), Samples);
	}
	return Grids.Add(Name, MoveTemp(Out)).Get();
}

void FWorldPack::Publish(const FString& Name, TArray<float>&& Values) const
{
	check(Values.Num() == Samples * Samples); TArray<uint8> Raw; Raw.SetNumUninitialized(Values.Num()); for (int32 K = 0; K < Values.Num(); ++K) Raw[K] = uint8(FMath::RoundToInt32(FMath::Clamp(Values[K], 0.f, 1.f) * 255));
	FFileHelper::SaveArrayToFile(Raw, *(Dir / TEXT("masks") / Name + TEXT(".r8"))); FScopeLock Scope(&Lock);
	// Written over in place, because another thread may hold the pointer.
	if (auto* Hit = Grids.Find(Name); Hit && Hit->IsValid()) { (*Hit)->Values = MoveTemp(Values); return; }
	auto Out = MakeUnique<FWorldPackGrid>(); Out->Samples = Samples; Out->Size = Size; Out->Values = MoveTemp(Values); Grids.Add(Name, MoveTemp(Out));
}
