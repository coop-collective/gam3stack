#include "WorldPackPCG.h"
#include "WorldPack.h"
#include "PCGContext.h"
#include "Data/PCGBasePointData.h"
#include "Data/PCGSplineData.h"
#include "Helpers/PCGBlueprintHelpers.h"
#include "Helpers/PCGSettingsHelpers.h"
#include "Metadata/PCGMetadata.h"

#include UE_INLINE_GENERATED_CPP_BY_NAME(WorldPackPCG)

DEFINE_LOG_CATEGORY_STATIC(LogWorldScatter, Log, All);

namespace
{
	TArray<FString> Split(const FString& Text) { TArray<FString> Out; Text.ParseIntoArray(Out, TEXT(",")); for (FString& S : Out) S.TrimStartAndEndInline(); return Out; }
	bool Wanted(const TArray<FString>& Names, const FString& Name) { return Names.IsEmpty() || Names.ContainsByPredicate([&](const FString& N) { return N == Name || (N.EndsWith(TEXT("*")) && Name.StartsWith(N.LeftChop(1))); }); }
	FBox BoundsOf(const FPCGContext* Context) { return Context->ExecutionSource.IsValid() ? Context->ExecutionSource->GetExecutionState().GetBounds() : FBox(ForceInit); }

	class FPointsElement : public IPCGElement
	{
		virtual bool IsCacheable(const UPCGSettings*) const override { return false; }
		virtual bool ExecuteInternal(FPCGContext* Context) const override
		{
			const auto* Settings = Context->GetInputSettings<UPCGWorldPackPointsSettings>(); const auto Pack = FWorldPack::Get(Settings->PackDir); if (!Pack) return true;
			const bool bPlots = Settings->Items == EWorldPackItems::Plots; const auto& All = bPlots ? Pack->Plots : Pack->Placed; const auto Names = Split(Settings->Names), Shells = Split(Settings->Shells); const FBox Box = BoundsOf(Context);
			TArray<const FWorldPackItem*> Keep;
			for (const auto& Item : All) { const FVector P = Item.Transform.GetLocation(); if (Wanted(Names, Item.Name) && (Settings->Meshes.IsEmpty() || Settings->Meshes.Contains(Item.Name)) && (!Settings->bCullToBounds || !Box.IsValid || (P.X >= Box.Min.X && P.X < Box.Max.X && P.Y >= Box.Min.Y && P.Y < Box.Max.Y))) Keep.Add(&Item); }

			UPCGBasePointData* Data = FPCGContext::NewPointData_AnyThread(Context); Data->SetNumPoints(Keep.Num(), false); Data->AllocateProperties(EPCGPointNativeProperties::All);
			FPCGPointValueRanges Out(Data, false); UPCGMetadata* Meta = Data->MutableMetadata();
			auto* Name = Meta->FindOrCreateAttribute<FString>(TEXT("Name")); auto* Id = Meta->FindOrCreateAttribute<int32>(TEXT("Id"), 0);
			auto* Town = bPlots ? Meta->FindOrCreateAttribute<FString>(TEXT("Town")) : nullptr; auto* Storeys = bPlots ? Meta->FindOrCreateAttribute<int32>(TEXT("Storeys"), 0) : nullptr;
			auto* Order = bPlots ? Meta->FindOrCreateAttribute<int32>(TEXT("Order"), 0) : nullptr; auto* Built = bPlots ? Meta->FindOrCreateAttribute<bool>(TEXT("Built"), true) : nullptr;
			auto* Mesh = Settings->Meshes.IsEmpty() ? nullptr : Meta->FindOrCreateAttribute<FSoftObjectPath>(TEXT("Mesh")); const FWorldPackGrid* Height = Pack->Grid(TEXT("height"));
			TMap<FString, TArray<FSoftObjectPath>> Choices; for (const auto& Pair : Settings->Meshes) for (const FString& Path : Split(Pair.Value)) Choices.FindOrAdd(Pair.Key).Add(FWorldPack::AssetPath(Path));
			for (int32 K = 0; K < Keep.Num(); ++K)
			{
				const FWorldPackItem& Item = *Keep[K]; FTransform At = Item.Transform; const FVector P = At.GetLocation();
				const bool bShell = !Shells.IsEmpty() && Wanted(Shells, Item.Name);
				if ((bShell || Settings->AlignToSlope > 0) && Height)
				{
					const double D = 150; const FVector Up = FVector(Height->Sample(P.X - D, P.Y) - Height->Sample(P.X + D, P.Y), Height->Sample(P.X, P.Y - D) - Height->Sample(P.X, P.Y + D), 2 * D).GetSafeNormal();
					if (bShell && Up.Z < .98) { const double Reach = 300 * At.GetScale3D().X; const FVector Wide = FVector(Height->Sample(P.X - Reach, P.Y) - Height->Sample(P.X + Reach, P.Y), Height->Sample(P.X, P.Y - Reach) - Height->Sample(P.X, P.Y + Reach), 2 * Reach).GetSafeNormal(); At.SetRotation(FRotationMatrix::MakeFromZX(Wide, FVector::UpVector).ToQuat() * FQuat(FVector::UpVector, .35 * FMath::Sin(Item.Id * 2.4))); }
					else At.SetRotation(FQuat::Slerp(FQuat::Identity, FQuat::FindBetweenNormals(FVector::UpVector, Up), Settings->AlignToSlope) * At.GetRotation());
				}
				if (Settings->AlignToSlope > 0 && Height && !bShell) { const double R = 90 * At.GetScale3D().X; double Low = P.Z; for (int32 A = 0; A < 6; ++A) Low = FMath::Min(Low, double(Height->Sample(P.X + FMath::Cos(A * UE_PI / 3) * R, P.Y + FMath::Sin(A * UE_PI / 3) * R)) + R * .35); At.AddToTranslation(FVector(0, 0, Low - P.Z)); }
				At.AddToTranslation((bShell ? At.GetRotation().GetUpVector() : FVector::UpVector) * -Settings->Sink * At.GetScale3D().Z); FPCGPoint Point(At, 1.f, UPCGBlueprintHelpers::ComputeSeedFromPosition(Item.Transform.GetLocation()));
				Point.SetExtents(Item.HalfExtent); Point.Steepness = 1.f; const PCGMetadataEntryKey Key = Meta->AddEntry(); Point.MetadataEntry = Key; Out.SetFromPoint(K, Point);
				Name->SetValue(Key, Item.Name); Id->SetValue(Key, Item.Id);
				if (const auto* Paths = Mesh ? Choices.Find(Item.Name) : nullptr; Paths && Paths->Num()) Mesh->SetValue(Key, (*Paths)[uint32(Item.Id) % Paths->Num()]);
				if (bPlots) { Town->SetValue(Key, Item.Group); Storeys->SetValue(Key, Item.Storeys); Order->SetValue(Key, Item.Order); Built->SetValue(Key, Item.bBuilt); }
			}
			Context->OutputData.TaggedData.Emplace_GetRef().Data = Data; return true;
		}
	};

	class FScatterElement : public IPCGElement
	{
		virtual bool IsCacheable(const UPCGSettings*) const override { return false; }
		virtual bool ExecuteInternal(FPCGContext* Context) const override
		{
			const auto* S = Context->GetInputSettings<UPCGWorldPackScatterSettings>(); const auto Pack = FWorldPack::Get(S->PackDir); const FWorldPackGrid* Height = Pack ? Pack->Grid(TEXT("height")) : nullptr; if (!Height || S->Meshes.IsEmpty() || S->Spacing < 10) return true;
			const FBox Box = BoundsOf(Context); const double Half = Pack->Size / 2 - S->Spacing, Step = S->Spacing, R = FMath::Max(50.f, S->SlopeRadius);
			TArray<const FWorldPackGrid*> Plus, Minus; for (const auto& N : Split(S->DensityFrom)) if (const auto* G = Pack->Grid(N)) Plus.Add(G); for (const auto& N : Split(S->Minus)) if (const auto* G = Pack->Grid(N)) Minus.Add(G);
			const bool bAnywhere = S->DensityFrom.IsEmpty(); TArray<TPair<FTransform, int32>> Found; const double X0 = Box.IsValid ? FMath::Max(-Half, Box.Min.X) : -Half, X1 = Box.IsValid ? FMath::Min(Half, Box.Max.X) : Half, Y0 = Box.IsValid ? FMath::Max(-Half, Box.Min.Y) : -Half, Y1 = Box.IsValid ? FMath::Min(Half, Box.Max.Y) : Half;
			// Cells are numbered from the world origin, so neighbouring PCG partitions agree and nothing is placed twice.
			const auto Add = [&](FRandomStream& Rand, const FVector& P, const FVector& N)
			{
				const float Big = Rand.FRand(), Scale = FMath::Lerp(S->ScaleMin, S->ScaleMax, S->bFaceOut ? Big : Big * Big); FQuat Q; FVector At = P;
				if (S->Footprint > 0) for (int32 K = 0; K < 6; ++K) At.Z = FMath::Min(At.Z, double(Height->Sample(P.X + FMath::Cos(K * UE_PI / 3) * S->Footprint * Scale, P.Y + FMath::Sin(K * UE_PI / 3) * S->Footprint * Scale)) + S->Footprint * Scale * .35);
				if (S->bFaceOut)
				{
					const FVector Out = FVector(N.X, N.Y, 0).GetSafeNormal().RotateAngleAxis(Rand.FRandRange(-14.f, 14.f), FVector::UpVector), Face = FMath::Lerp(Out, N, S->Lean).GetSafeNormal(); Q = FRotationMatrix::MakeFromYZ(Face, FVector::UpVector).ToQuat(); At -= Face * S->Inset * Scale + Q.GetUpVector() * S->Sink * Scale;
				}
				else { Q = FQuat::Slerp(FQuat::Identity, FQuat::FindBetweenNormals(FVector::UpVector, N), S->Lean) * FQuat(FVector::UpVector, Rand.FRand() * UE_TWO_PI); At -= Q.GetUpVector() * S->Sink * Scale; }
				Found.Emplace(FTransform(Q, At, FVector(Scale)), Rand.RandHelper(S->Meshes.Num()));
			};
			const auto Clumped = [&](double X, double Y) { return S->Clump > 0 ? FMath::Clamp(.5f + 1.6f * FMath::PerlinNoise2D(FVector2D(X, Y) / S->Clump + S->Salt), 0.f, 1.5f) : 1.f; };
			const TArray<FPCGTaggedData> Given = Context->InputData.GetInputsByPin(TEXT("Points")); TSet<FIntVector> Taken;
			for (const FPCGTaggedData& Input : Given) if (const auto* In = Cast<UPCGBasePointData>(Input.Data))
			{
				const FConstPCGPointValueRanges Src(In); for (int32 K = 0; K < In->GetNumPoints(); ++K)
				{
					const FTransform& T = Src.TransformRange[K]; const FVector P = T.GetLocation(), N = T.GetUnitAxis(EAxis::Z); FRandomStream Rand(int32(HashCombine(GetTypeHash(K), uint32(S->Salt) * 7919u))); if (Rand.FRand() >= S->Chance * Clumped(P.X, P.Y)) continue;
					bool bUsed = false; Taken.Add(FIntVector(FMath::FloorToInt32(P.X / Step), FMath::FloorToInt32(P.Y / Step), FMath::FloorToInt32(P.Z / Step)), &bUsed); if (!bUsed) Add(Rand, P, N);
				}
			}
			if (Given.IsEmpty()) for (int64 J = FMath::FloorToInt64(Y0 / Step); J <= FMath::FloorToInt64(Y1 / Step); ++J) for (int64 I = FMath::FloorToInt64(X0 / Step); I <= FMath::FloorToInt64(X1 / Step); ++I)
			{
				FRandomStream Rand(int32(HashCombine(HashCombine(GetTypeHash(I), GetTypeHash(J)), uint32(S->Salt) * 7919u))); const double X = (I + Rand.FRand()) * Step, Y = (J + Rand.FRand()) * Step; const float Dice = Rand.FRand(); if (X < X0 || X >= X1 || Y < Y0 || Y >= Y1) continue;
				float D = bAnywhere ? 1.f : 0.f; for (const auto* G : Plus) D += G->Sample(X, Y); for (const auto* G : Minus) D -= G->Sample(X, Y); D = FMath::Clamp(D, 0.f, 1.f) * S->Chance; D *= Clumped(X, Y);
				if (Dice >= D) continue; const double Z = Height->Sample(X, Y); if (Z < S->MinHeight) continue;
				const FVector N = FVector(Height->Sample(X - R, Y) - Height->Sample(X + R, Y), Height->Sample(X, Y - R) - Height->Sample(X, Y + R), 2 * R).GetSafeNormal(); const double Slope = FMath::RadiansToDegrees(FMath::Acos(N.Z)); if (Slope < S->SlopeMin || Slope > S->SlopeMax) continue;
				Add(Rand, FVector(X, Y, Z), N);
			}
			UPCGBasePointData* Data = FPCGContext::NewPointData_AnyThread(Context); Data->SetNumPoints(Found.Num(), false); Data->AllocateProperties(EPCGPointNativeProperties::All); FPCGPointValueRanges Out(Data, false); UPCGMetadata* Meta = Data->MutableMetadata(); auto* Mesh = Meta->FindOrCreateAttribute<FSoftObjectPath>(TEXT("Mesh"));
			UE_LOG(LogWorldScatter, Display, TEXT("%s: %d points"), *S->Label, Found.Num());
			TArray<PCGMetadataValueKey> Paths; for (const FString& Path : S->Meshes) Paths.Add(Mesh->AddValue(FWorldPack::AssetPath(Path)));
			for (int32 K = 0; K < Found.Num(); ++K) { FPCGPoint Point(Found[K].Key, 1.f, UPCGBlueprintHelpers::ComputeSeedFromPosition(Found[K].Key.GetLocation())); Point.Steepness = 1.f; Point.MetadataEntry = Meta->AddEntry(); Mesh->SetValueFromValueKey(Point.MetadataEntry, Paths[Found[K].Value]); Out.SetFromPoint(K, Point); }
			Context->OutputData.TaggedData.Emplace_GetRef().Data = Data; return true;
		}
	};

	class FLinesElement : public IPCGElement
	{
		virtual bool IsCacheable(const UPCGSettings*) const override { return false; }
		virtual bool ExecuteInternal(FPCGContext* Context) const override
		{
			const auto* Settings = Context->GetInputSettings<UPCGWorldPackLinesSettings>(); const auto Pack = FWorldPack::Get(Settings->PackDir); if (!Pack) return true;
			const auto Kinds = Split(Settings->Kinds);
			for (const FWorldPackLine& Line : Pack->Lines)
			{
				if (!Wanted(Kinds, Line.Kind) || Line.Points.Num() < 2) continue;
				TArray<FSplinePoint> Points;
				for (int32 K = 0; K < Line.Points.Num(); ++K) Points.Emplace(float(K), Line.Points[K], ESplinePointType::Curve, FRotator::ZeroRotator, FVector(1, Line.Widths[K] / 200., 1));
				UPCGSplineData* Data = FPCGContext::NewObject_AnyThread<UPCGSplineData>(Context); Data->Initialize(Points, false, FTransform::Identity);
				FPCGTaggedData& Out = Context->OutputData.TaggedData.Emplace_GetRef(); Out.Data = Data; Out.Tags.Add(Line.Kind); Out.Tags.Add(FString::Printf(TEXT("name:%s"), *Line.Name));
			}
			return true;
		}
	};

	class FSampleElement : public IPCGElement
	{
		virtual bool IsCacheable(const UPCGSettings*) const override { return false; }
		virtual bool ExecuteInternal(FPCGContext* Context) const override
		{
			const auto* Settings = Context->GetInputSettings<UPCGWorldPackSampleSettings>(); const auto Pack = FWorldPack::Get(Settings->PackDir); if (!Pack) return true;
			const auto Names = Split(Settings->Grids), Plus = Split(Settings->DensityFrom), Minus = Split(Settings->Minus);
			for (const FPCGTaggedData& Input : Context->InputData.GetInputsByPin(PCGPinConstants::DefaultInputLabel))
			{
				const UPCGBasePointData* In = Cast<UPCGBasePointData>(Input.Data); if (!In) continue;
				const FConstPCGPointValueRanges Src(In); const int32 Count = In->GetNumPoints(); TArray<int32> Keep; TArray<float> Density;
				for (int32 K = 0; K < Count; ++K)
				{
					const FVector P = Src.TransformRange[K].GetLocation(); float D = Src.DensityRange[K];
					if (!Plus.IsEmpty())
					{
						float Sum = 0; for (const auto& N : Plus) if (const auto* G = Pack->Grid(N)) Sum += G->Sample(P.X, P.Y); for (const auto& N : Minus) if (const auto* G = Pack->Grid(N)) Sum -= G->Sample(P.X, P.Y);
						D *= FMath::Clamp(Sum, 0.f, 1.f);
					}
					if (D > Settings->MinDensity) { Keep.Add(K); Density.Add(D); }
				}
				UPCGBasePointData* Data = FPCGContext::NewPointData_AnyThread(Context); FPCGInitializeFromDataParams Params(In); Params.bInheritSpatialData = false; Data->InitializeFromDataWithParams(Params);
				Data->SetNumPoints(Keep.Num(), false); Data->AllocateProperties(EPCGPointNativeProperties::All); FPCGPointValueRanges Out(Data, false); UPCGMetadata* Meta = Data->MutableMetadata();
				TArray<TPair<const FWorldPackGrid*, FPCGMetadataAttribute<float>*>> Columns; for (const auto& N : Names) Columns.Emplace(Pack->Grid(N), Meta->FindOrCreateAttribute<float>(FName(*N), 0.f));
				for (int32 K = 0; K < Keep.Num(); ++K)
				{
					FPCGPoint Point = Src.GetPoint(Keep[K]); Point.Density = Density[K]; const FVector P = Point.Transform.GetLocation();
					if (!Columns.IsEmpty()) { Meta->InitializeOnSet(Point.MetadataEntry); for (const auto& C : Columns) if (C.Key) C.Value->SetValue(Point.MetadataEntry, C.Key->Sample(P.X, P.Y)); }
					Out.SetFromPoint(K, Point);
				}
				FPCGTaggedData& Tagged = Context->OutputData.TaggedData.Add_GetRef(Input); Tagged.Data = Data; Tagged.Pin = PCGPinConstants::DefaultOutputLabel;
			}
			return true;
		}
	};
}

TArray<FPCGPinProperties> UPCGWorldPackLinesSettings::OutputPinProperties() const { TArray<FPCGPinProperties> Pins; Pins.Emplace(PCGPinConstants::DefaultOutputLabel, EPCGDataType::Spline); return Pins; }
FPCGElementPtr UPCGWorldPackPointsSettings::CreateElement() const { return MakeShared<FPointsElement>(); }
FPCGElementPtr UPCGWorldPackLinesSettings::CreateElement() const { return MakeShared<FLinesElement>(); }
FPCGElementPtr UPCGWorldPackSampleSettings::CreateElement() const { return MakeShared<FSampleElement>(); }
FPCGElementPtr UPCGWorldPackScatterSettings::CreateElement() const { return MakeShared<FScatterElement>(); }
TArray<FPCGPinProperties> UPCGWorldPackScatterSettings::InputPinProperties() const { TArray<FPCGPinProperties> Pins; Pins.Emplace(FName(TEXT("Points")), EPCGDataType::Point); Pins.Emplace(FName(TEXT("After")), EPCGDataType::Any); return Pins; }
