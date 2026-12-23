#include "WorldCompilerEditorLibrary.h"

#include "AssetCompilingManager.h"
#include "AssetRegistry/AssetRegistryModule.h"
#include "Editor.h"
#include "Animation/Skeleton.h"
#include "AnimationRuntime.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/Texture2DArray.h"
#include "ImageCore.h"
#include "ImageUtils.h"
#include "Landscape.h"
#include "LandscapeEditTypes.h"
#include "LandscapeInfo.h"
#include "LandscapeLayerInfoObject.h"
#include "LandscapeProxy.h"
#include "LandscapeSubsystem.h"
#include "LandscapeUtils.h"
#include "MaterialShared.h"
#include "Materials/Material.h"
#include "Materials/MaterialInterface.h"
#include "Misc/FileHelper.h"
#include "Misc/PackageName.h"
#include "Modules/ModuleManager.h"
#include "GameFramework/WorldSettings.h"
#include "PCGComponent.h"
#include "WorldPartition/RuntimeHashSet/RuntimePartition.h"
#include "WorldPartition/WorldPartition.h"
#include "StaticMeshOperations.h"
#include "PhysicsEngine/BodySetup.h"
#include "Subsystems/PCGSubsystem.h"
#include "RHI.h"
#include "ShaderCompiler.h"
#include "StaticMeshAttributes.h"
#include "Async/ParallelFor.h"
#include "Containers/Ticker.h"

#include UE_INLINE_GENERATED_CPP_BY_NAME(WorldCompilerEditorLibrary)

#include "Tickable.h"
#include "UObject/UObjectGlobals.h"

DEFINE_LOG_CATEGORY_STATIC(LogWorldBuild, Log, All);

namespace
{
	/** Reuses the asset at the path when its class matches, so references from materials survive a rebuild. */
	template <class T> T* MakeAsset(const FString& Path)
	{
		if (T* Old = LoadObject<T>(nullptr, *(Path + TEXT(".") + FPackageName::GetShortName(Path)), nullptr, LOAD_NoWarn | LOAD_Quiet)) { Old->MarkPackageDirty(); return Old; }
		UPackage* Package = CreatePackage(*Path); Package->FullyLoad();
		T* Asset = NewObject<T>(Package, *FPackageName::GetShortName(Path), RF_Public | RF_Standalone); FAssetRegistryModule::AssetCreated(Asset); Asset->MarkPackageDirty(); return Asset;
	}

	/** "path#B" copies one channel of a packed map into red. */
	bool ReadImage(const FString& Path, int32 Size, FImage& Out)
	{
		FImage Raw; FString Source, Channel; if (!Path.Split(TEXT("#"), &Source, &Channel, ESearchCase::CaseSensitive, ESearchDir::FromEnd)) Source = Path;
		if (Source.StartsWith(TEXT("/Game/")) || Source.StartsWith(TEXT("/Engine/")))
		{
			UTexture* Texture = LoadObject<UTexture>(nullptr, *Source); if (!Texture || !Texture->Source.GetMipImage(Raw, 0)) return false;
			Raw.GammaSpace = Texture->SRGB ? EGammaSpace::sRGB : EGammaSpace::Linear;
		}
		else if (!FImageUtils::LoadImage(*Source, Raw)) return false;
		// Work on stored values: colour is resized in linear light, everything else as is.
		Raw.ResizeTo(Out, Size, Size, ERawImageFormat::BGRA8, Raw.GammaSpace); if (!Channel.IsEmpty()) for (FColor& C : Out.AsBGRA8()) C.R = Channel == TEXT("B") ? C.B : Channel == TEXT("G") ? C.G : Channel == TEXT("A") ? C.A : C.R;
		double Sum[3] = {}; for (const FColor& C : Out.AsBGRA8()) { const FLinearColor L = Raw.GammaSpace == EGammaSpace::sRGB ? FLinearColor(C) : C.ReinterpretAsLinear(); Sum[0] += L.R; Sum[1] += L.G; Sum[2] += L.B; } const double Count = double(Size) * Size;
		UE_LOG(LogWorldBuild, Display, TEXT("%s mean linear %.3f %.3f %.3f"), *FPaths::GetBaseFilename(FPaths::GetPath(Source)) , Sum[0] / Count, Sum[1] / Count, Sum[2] / Count); return true;
	}
}

UTexture2DArray* UWorldCompilerEditorLibrary::BuildSurfaceArray(const FString& AssetPath, const FString& Kind, int32 Size, const TArray<FString>& Rgb, const TArray<FString>& Extra, const TArray<int32>& FlipGreen)
{
	const bool bColor = Kind == TEXT("color"); const int64 Slice = int64(Size) * Size; TArray64<uint8> Data; Data.SetNumZeroed(Slice * 4 * Rgb.Num()); std::atomic<bool> bGood = true;
	TArray<FImage> First, Second; First.SetNum(Rgb.Num()); Second.SetNum(Rgb.Num());
	for (int32 S = 0; S < Rgb.Num(); ++S) // Texture assets must be read on the game thread.
		if (!ReadImage(Rgb[S], Size, First[S]) || (!Extra[S].IsEmpty() && !ReadImage(Extra[S], Size, Second[S]))) { UE_LOG(LogWorldBuild, Error, TEXT("Cannot read %s or %s"), *Rgb[S], *Extra[S]); return nullptr; }
	ParallelFor(Rgb.Num(), [&](int32 S)
	{
		const FColor* A = First[S].AsBGRA8().GetData(); const FColor* B = Extra[S].IsEmpty() ? nullptr : Second[S].AsBGRA8().GetData(); FColor* Out = reinterpret_cast<FColor*>(Data.GetData() + Slice * 4 * S); const bool bFlip = FlipGreen.Contains(S);
		// Stretch heights to the full range so that one blend setting suits every scan.
		int32 Lo = 0, Hi = 255; if (bColor && B) { TArray<int64> Hist; Hist.SetNumZeroed(256); for (int64 K = 0; K < Slice; ++K) ++Hist[B[K].R]; int64 Sum = 0; for (Lo = 0; Lo < 255 && (Sum += Hist[Lo]) < Slice / 200; ++Lo) {} Sum = 0; for (Hi = 255; Hi > Lo + 1 && (Sum += Hist[Hi]) < Slice / 200; --Hi) {} }
		for (int64 K = 0; K < Slice; ++K)
			Out[K] = bColor ? FColor(A[K].R, A[K].G, A[K].B, B ? uint8(FMath::Clamp((B[K].R - Lo) * 255 / FMath::Max(1, Hi - Lo), 0, 255)) : 128)
				: FColor(A[K].R, bFlip ? 255 - A[K].G : A[K].G, B ? B[K].G : 200, B ? B[K].R : 255);
	});
	UTexture2DArray* Texture = MakeAsset<UTexture2DArray>(AssetPath); Texture->PreEditChange(nullptr);
	Texture->Source.Init(Size, Size, Rgb.Num(), 1, TSF_BGRA8, Data.GetData()); Texture->SRGB = bColor; Texture->CompressionSettings = TC_BC7; Texture->MipGenSettings = TMGS_SimpleAverage; Texture->LODGroup = TEXTUREGROUP_World;
	Texture->AddressX = Texture->AddressY = TA_Wrap; Texture->Filter = TF_Default; /* the texture group's anisotropic filter */ Texture->PostEditChange(); return Texture;
}

UTexture2D* UWorldCompilerEditorLibrary::BuildMaskTexture(const FString& AssetPath, int32 Samples, const TArray<FString>& Files)
{
	const int32 Count = Samples * Samples; TArray<uint8> Data; Data.SetNumZeroed(Count * 4); const int32 Channel[4] = { 2, 1, 0, 3 }; // BGRA order
	for (int32 C = 0; C < FMath::Min(4, Files.Num()); ++C)
	{
		if (Files[C].IsEmpty()) continue; TArray<uint8> Raw;
		if (!FFileHelper::LoadFileToArray(Raw, *Files[C]) || Raw.Num() != Count) { UE_LOG(LogWorldBuild, Error, TEXT("%s: expected %d bytes, got %d"), *Files[C], Count, Raw.Num()); return nullptr; }
		for (int32 K = 0; K < Count; ++K) Data[K * 4 + Channel[C]] = Raw[K];
	}
	UTexture2D* Texture = MakeAsset<UTexture2D>(AssetPath); Texture->PreEditChange(nullptr);
	Texture->Source.Init(Samples, Samples, 1, 1, TSF_BGRA8, Data.GetData()); Texture->SRGB = false; Texture->CompressionSettings = TC_VectorDisplacementmap; Texture->MipGenSettings = TMGS_NoMipmaps; Texture->NeverStream = true;
	Texture->AddressX = Texture->AddressY = TA_Clamp; Texture->PostEditChange(); return Texture;
}

UTexture2D* UWorldCompilerEditorLibrary::BuildFloatTexture(const FString& AssetPath, int32 Width, int32 Height, int32 Channels, const FString& File, bool bPoint)
{
	TArray<uint8> Raw; if (!FFileHelper::LoadFileToArray(Raw, *File) || Raw.Num() != Width * Height * Channels * 4) { UE_LOG(LogWorldBuild, Error, TEXT("%s has the wrong size"), *File); return nullptr; }
	UTexture2D* Texture = MakeAsset<UTexture2D>(AssetPath); Texture->PreEditChange(nullptr);
	Texture->Source.Init(Width, Height, 1, 1, Channels == 1 ? TSF_R32F : TSF_RGBA32F, Raw.GetData()); Texture->SRGB = false; Texture->CompressionSettings = Channels == 1 ? TC_SingleFloat : TC_HDR_F32;
	Texture->MipGenSettings = TMGS_NoMipmaps; Texture->NeverStream = true; Texture->Filter = bPoint ? TF_Nearest : TF_Bilinear; Texture->AddressX = Texture->AddressY = TA_Clamp; Texture->PostEditChange(); return Texture;
}

UStaticMesh* UWorldCompilerEditorLibrary::BuildMesh(const FString& AssetPath, const FString& File, UMaterialInterface* Material)
{
	TArray<uint8> Raw; if (!FFileHelper::LoadFileToArray(Raw, *File) || Raw.Num() < 8) { UE_LOG(LogWorldBuild, Error, TEXT("Cannot read %s"), *File); return nullptr; }
	const int32 NV = reinterpret_cast<const int32*>(Raw.GetData())[0], NI = reinterpret_cast<const int32*>(Raw.GetData())[1]; const float* F = reinterpret_cast<const float*>(Raw.GetData() + 8);
	const float* Pos = F; const float* UvA = Pos + NV * 3; const float* UvB = UvA + NV * 2; const float* Col = UvB + NV * 2; const int32* Idx = reinterpret_cast<const int32*>(Col + NV * 4);
	FMeshDescription Mesh; FStaticMeshAttributes Attr(Mesh); Attr.Register(); auto Positions = Attr.GetVertexPositions(); auto Normals = Attr.GetVertexInstanceNormals(); auto Tangents = Attr.GetVertexInstanceTangents(); auto Signs = Attr.GetVertexInstanceBinormalSigns(); auto Uvs = Attr.GetVertexInstanceUVs(); auto Colors = Attr.GetVertexInstanceColors(); Uvs.SetNumChannels(2);
	Mesh.ReserveNewVertices(NV); Mesh.ReserveNewVertexInstances(NV); Mesh.ReserveNewTriangles(NI / 3); const FPolygonGroupID Group = Mesh.CreatePolygonGroup(); Attr.GetPolygonGroupMaterialSlotNames()[Group] = TEXT("Main");
	TArray<FVertexInstanceID> Corner; Corner.SetNum(NV);
	for (int32 V = 0; V < NV; ++V)
	{
		const FVertexID Id = Mesh.CreateVertex(); Positions[Id] = FVector3f(Pos[V * 3], Pos[V * 3 + 1], Pos[V * 3 + 2]); Corner[V] = Mesh.CreateVertexInstance(Id);
		Normals[Corner[V]] = FVector3f(0, 0, 1); Tangents[Corner[V]] = FVector3f(1, 0, 0); Signs[Corner[V]] = 1; Uvs.Set(Corner[V], 0, FVector2f(UvA[V * 2], UvA[V * 2 + 1])); Uvs.Set(Corner[V], 1, FVector2f(UvB[V * 2], UvB[V * 2 + 1])); Colors[Corner[V]] = FVector4f(Col[V * 4], Col[V * 4 + 1], Col[V * 4 + 2], Col[V * 4 + 3]);
	}
	for (int32 K = 0; K < NI; K += 3) if (Idx[K] != Idx[K + 1] && Idx[K + 1] != Idx[K + 2] && Idx[K] != Idx[K + 2]) Mesh.CreateTriangle(Group, { Corner[Idx[K]], Corner[Idx[K + 1]], Corner[Idx[K + 2]] });

	UStaticMesh* Asset = MakeAsset<UStaticMesh>(AssetPath); Asset->GetStaticMaterials().Reset(); Asset->GetStaticMaterials().Add(FStaticMaterial(Material, TEXT("Main"), TEXT("Main")));
	Asset->SetNumSourceModels(1); FStaticMeshSourceModel& Model = Asset->GetSourceModel(0); Model.BuildSettings.bRecomputeNormals = false; Model.BuildSettings.bRecomputeTangents = false; Model.BuildSettings.bGenerateLightmapUVs = false; Model.BuildSettings.bUseFullPrecisionUVs = true; Model.BuildSettings.DistanceFieldResolutionScale = 0;
	FMeshNaniteSettings Nanite = Asset->GetNaniteSettings(); Nanite.bEnabled = false; Asset->SetNaniteSettings(Nanite); Asset->CreateMeshDescription(0, MoveTemp(Mesh)); Asset->CommitMeshDescription(0); Asset->CreateBodySetup(); Asset->GetBodySetup()->CollisionTraceFlag = CTF_UseSimpleAsComplex; Asset->Build(true); Asset->PostEditChange(); return Asset;
}

ALandscape* UWorldCompilerEditorLibrary::CreateLandscape(FVector Location, FVector Scale, int32 Components, int32 Sections, int32 Quads, int32 GridSize, UMaterialInterface* Material, const FString& HeightFile, const TArray<FName>& Layers, const TArray<FString>& LayerFiles, const FString& LayerInfoFolder)
{
	UWorld* World = GEditor->GetEditorWorldContext().World(); const int32 Side = Components * Sections * Quads + 1; const int64 Count = int64(Side) * Side; TArray<uint8> Raw;
	if (!FFileHelper::LoadFileToArray(Raw, *HeightFile) || Raw.Num() != Count * 2) { UE_LOG(LogWorldBuild, Error, TEXT("%s: expected %lld samples"), *HeightFile, Count); return nullptr; }
	TArray<uint16> Heights; Heights.SetNumUninitialized(Count); FMemory::Memcpy(Heights.GetData(), Raw.GetData(), Count * 2);
	TArray<FLandscapeImportLayerInfo> Import;
	for (int32 K = 0; K < Layers.Num(); ++K)
	{
		const FString Name = Layers[K].ToString() + TEXT("_LayerInfo"), Path = LayerInfoFolder / Name; ULandscapeLayerInfoObject* Info = LoadObject<ULandscapeLayerInfoObject>(nullptr, *(Path + TEXT(".") + Name), nullptr, LOAD_NoWarn | LOAD_Quiet);
		if (!Info) Info = UE::Landscape::CreateTargetLayerInfo(Layers[K], LayerInfoFolder, Name); Info->SetBlendMethod(ELandscapeTargetLayerBlendMethod::None);
		FLandscapeImportLayerInfo& Layer = Import.Emplace_GetRef(Layers[K]); Layer.LayerInfo = Info;
		if (!FFileHelper::LoadFileToArray(Layer.LayerData, *LayerFiles[K]) || Layer.LayerData.Num() != Count) { UE_LOG(LogWorldBuild, Error, TEXT("%s: expected %lld bytes"), *LayerFiles[K], Count); return nullptr; }
	}
	ALandscape* Landscape = World->SpawnActor<ALandscape>(Location, FRotator::ZeroRotator); Landscape->LandscapeMaterial = Material; Landscape->SetActorRelativeScale3D(Scale); FindFProperty<FBoolProperty>(ALandscapeProxy::StaticClass(), TEXT("bEnableNanite"))->SetPropertyValue_InContainer(Landscape, true);
	TMap<FGuid, TArray<uint16>> HeightData; HeightData.Add(FGuid(), MoveTemp(Heights)); TMap<FGuid, TArray<FLandscapeImportLayerInfo>> LayerData; LayerData.Add(FGuid(), Import);
	Landscape->Import(FGuid::NewGuid(), 0, 0, Side - 1, Side - 1, Sections, Quads, HeightData, TEXT(""), LayerData, ELandscapeImportAlphamapType::Additive, TArrayView<const FLandscapeLayer>());
	ULandscapeInfo* Info = Landscape->GetLandscapeInfo(); Info->UpdateLayerInfoMap(Landscape);
	for (const FLandscapeImportLayerInfo& Layer : Import) { Landscape->AddTargetLayer(Layer.LayerName, FLandscapeTargetLayerSettings(Layer.LayerInfo)); const int32 At = Info->GetLayerInfoIndex(Layer.LayerName); if (At != INDEX_NONE) Info->Layers[At].LayerInfoObj = Layer.LayerInfo; }
	World->GetSubsystem<ULandscapeSubsystem>()->ChangeGridSize(Info, GridSize); return Landscape;
}

void UWorldCompilerEditorLibrary::BuildLandscapeNanite()
{
	UWorld* World = GEditor->GetEditorWorldContext().World(); FinishCompiling();
	if (ULandscapeSubsystem* Subsystem = World ? World->GetSubsystem<ULandscapeSubsystem>() : nullptr) Subsystem->BuildNanite(UE::Landscape::EBuildFlags::None);
	FinishCompiling();
}

float UWorldCompilerEditorLibrary::LandscapeHeight(FVector Location)
{
	UWorld* World = GEditor->GetEditorWorldContext().World(); TOptional<float> Height;
	for (TObjectIterator<ALandscapeProxy> It; It && !Height.IsSet(); ++It) if (It->GetWorld() == World && IsValid(*It)) Height = It->GetHeightAtLocation(Location, EHeightfieldSource::Editor);
	return Height.Get(-1e9f);
}

void UWorldCompilerEditorLibrary::SetStreamingRange(float Metres)
{
	UWorldPartition* Partition = GEditor->GetEditorWorldContext().World()->GetWorldPartition(); if (!Partition) return;
	ForEachObjectWithOuter(Partition, [&](UObject* Object) { if (URuntimePartition* Part = Cast<URuntimePartition>(Object)) { Part->Modify(); Part->LoadingRange = FMath::RoundToInt(Metres * 100); } }, true);
	Partition->GetWorld()->PersistentLevel->MarkPackageDirty(); if (AWorldSettings* Settings = Partition->GetWorld()->GetWorldSettings()) Settings->MarkPackageDirty();
}

FLinearColor UWorldCompilerEditorLibrary::MeanColor(UTexture2D* Texture)
{
	FImage Raw, Small; if (!Texture || !Texture->Source.GetMipImage(Raw, 0)) return FLinearColor(.2f, .2f, .2f); Raw.GammaSpace = Texture->SRGB ? EGammaSpace::sRGB : EGammaSpace::Linear;
	// Black texels lie between the islands of a scan's atlas and would pull the average down.
	Raw.ResizeTo(Small, 256, 256, ERawImageFormat::RGBA32F, EGammaSpace::Linear); FLinearColor Sum(0, 0, 0, 0); int32 Count = 0; for (const FLinearColor& C : Small.AsRGBA32F()) if (C.R + C.G + C.B > .01f) { Sum += C; ++Count; }
	return Count ? Sum / Count : FLinearColor(.2f, .2f, .2f);
}

bool UWorldCompilerEditorLibrary::SeatMesh(UStaticMesh* Mesh, bool bPlant)
{
	FMeshDescription* Desc = Mesh ? Mesh->GetMeshDescription(0) : nullptr; if (!Desc) return false;
	const TVertexAttributesConstRef<FVector3f> At = FStaticMeshConstAttributes(*Desc).GetVertexPositions();
	// Texture seams split vertices, so the rim is found on welded positions: an edge that only one triangle uses.
	TMap<FIntVector, int32> Weld; TMap<uint64, TPair<int32, FIntPoint>> Edges; TArray<FVector3f> Points; FVector3d Sum = FVector3d::Zero(); double Area = 0;
	auto Id = [&](const FVertexID V) { const FVector3f P = At[V]; const FIntVector K(FMath::RoundToInt(P.X * 50), FMath::RoundToInt(P.Y * 50), FMath::RoundToInt(P.Z * 50)); if (const int32* I = Weld.Find(K)) return *I; Points.Add(P); return Weld.Add(K, Points.Num() - 1); };
	for (const FTriangleID T : Desc->Triangles().GetElementIDs())
	{
		const auto V = Desc->GetTriangleVertices(T); const int32 I[3] = { Id(V[0]), Id(V[1]), Id(V[2]) }; const FVector3d N = FVector3d::CrossProduct(FVector3d(Points[I[2]] - Points[I[0]]), FVector3d(Points[I[1]] - Points[I[0]])); Sum += N; Area += N.Length();
		for (int32 K = 0; K < 3; ++K) { const int32 A = I[K], B = I[(K + 1) % 3]; if (A != B) Edges.FindOrAdd((uint64(FMath::Min(A, B)) << 32) | uint32(FMath::Max(A, B)), { 0, FIntPoint(A, B) }).Key++; }
	}
	if (Area <= 0) return false;
	const bool bShell = !bPlant && Sum.Length() / Area > .4; FQuat Turn = FQuat::Identity; double Base = 0; FBox3d Box(ForceInit);
	if (bShell) { const FVector Face = FVector(Sum).GetSafeNormal(); Turn = FRotationMatrix::MakeFromZX(Face, FVector::UpVector).ToQuat().Inverse(); }
	for (const FVector3f& P : Points) Box += Turn.RotateVector(FVector(P));
	Base = bPlant ? 0 : Box.Min.Z;
	if (bShell) { TArray<double> Rim; for (const auto& E : Edges) if (E.Value.Key == 1) Rim.Add(Turn.RotateVector(FVector(Points[E.Value.Value.X])).Z); if (Rim.Num()) { Rim.Sort(); Base = Rim[Rim.Num() * 7 / 10]; } }
	const FVector Middle = Box.GetCenter(); FStaticMeshOperations::ApplyTransform(*Desc, FTransform(Turn, FVector(-Middle.X, -Middle.Y, -Base)));
	Mesh->Modify(); Mesh->CommitMeshDescription(0); Mesh->Build(true); Mesh->MarkPackageDirty(); return bShell;
}

bool UWorldCompilerEditorLibrary::GeneratePCG(UPCGComponent* Component, float TimeoutSeconds)
{
	UPCGSubsystem* Subsystem = Component ? UPCGSubsystem::GetInstance(Component->GetWorld()) : nullptr; if (!Subsystem) return false;
	// A script blocks the editor's own loop, so the graph executor has to be ticked here. A partitioned component is
	// done when its cells are, and those start after it: wait until nothing has been generating for a while.
	const double From = FPlatformTime::Seconds(); Component->GenerateLocal(true); int32 Quiet = 0; double Told = From;
	while (FPlatformTime::Seconds() - From < TimeoutSeconds)
	{
		FTSTicker::GetCoreTicker().Tick(.016f); Subsystem->Tick(.016f); ProcessAsyncLoading(true, false, .01);
		// Spawners wait for their meshes, and the engine reports a finished load from a tickable object that a blocked loop never ticks.
		FTickableGameObject::TickObjects(nullptr, LEVELTICK_All, false, .016f); FTaskGraphInterface::Get().ProcessThreadUntilIdle(ENamedThreads::GameThread); FAssetCompilingManager::Get().ProcessAsyncTasks(true);
		bool bBusy = false; for (TObjectIterator<UPCGComponent> It; It && !bBusy; ++It) bBusy = It->GetWorld() == Component->GetWorld() && It->IsGenerating();
		if (const double Now = FPlatformTime::Seconds(); Now - Told > 10) { Told = Now; UE_LOG(LogWorldBuild, Display, TEXT("[world] PCG in %s: %.0f s, %s"), *Component->GetOwner()->GetActorNameOrLabel(), Now - From, bBusy ? TEXT("generating") : TEXT("settling")); }
		Quiet = bBusy ? 0 : Quiet + 1; if (Quiet > 60) return true; FPlatformProcess::Sleep(.002f);
	}
	Component->CancelGeneration(); return false;
}

void UWorldCompilerEditorLibrary::FinishCompiling()
{
	FAssetCompilingManager::Get().FinishAllCompilation(); if (GShaderCompilingManager) GShaderCompilingManager->FinishAllCompilation(); FlushRenderingCommands();
}

TArray<FString> UWorldCompilerEditorLibrary::MaterialErrors(UMaterialInterface* Material)
{
	TArray<FString> Out; if (!Material) { Out.Add(TEXT("no material")); return Out; }
	if (const FMaterialResource* Resource = Material->GetMaterialResource(GMaxRHIShaderPlatform)) { Out = Resource->GetCompileErrors(); }
	return Out;
}

UStaticMesh* UWorldCompilerEditorLibrary::StaticFromPlant(USkeletalMesh* Plant, const FString& AssetPath)
{
	FMeshDescription Trunk; if (!Plant || !Plant->CloneMeshDescription(0, Trunk)) { UE_LOG(LogTemp, Error, TEXT("StaticFromPlant: no source geometry in %s"), *GetNameSafe(Plant)); return nullptr; }
	const FString Name = FPackageName::GetShortName(AssetPath); UPackage* Package = CreatePackage(*AssetPath); UStaticMesh* Mesh = NewObject<UStaticMesh>(Package, *Name, RF_Public | RF_Standalone);
	TArray<FStaticMaterial> Slots; for (const FSkeletalMaterial& M : Plant->GetMaterials()) Slots.Emplace(M.MaterialInterface, M.MaterialSlotName, M.ImportedMaterialSlotName); Mesh->SetStaticMaterials(Slots);
	FStaticMeshSourceModel& Model = Mesh->AddSourceModel(); Model.BuildSettings.bRecomputeNormals = false; Model.BuildSettings.bRecomputeTangents = false; Model.BuildSettings.bGenerateLightmapUVs = false; Model.BuildSettings.bUseFullPrecisionUVs = false;
	Mesh->CreateMeshDescription(0, MoveTemp(Trunk)); Mesh->CommitMeshDescription(0);
	FMeshNaniteSettings Nanite = Plant->GetNaniteSettings(); Nanite.bEnabled = true; FNaniteAssemblyData& Data = Nanite.NaniteAssemblyData; const FReferenceSkeleton& Bones = Plant->GetRefSkeleton(); TArray<FTransform> Pose; FAnimationRuntime::FillUpComponentSpaceTransforms(Bones, Bones.GetRefBonePose(), Pose);
	for (FNaniteAssemblyPart& Part : Data.Parts)
	{
		FString Path = Part.MeshObjectPath.ToString(); Path.ReplaceInline(TEXT("SKM_"), TEXT("")); if (UStaticMesh* Twin = LoadObject<UStaticMesh>(nullptr, *Path)) { Part.MeshObjectPath = FSoftObjectPath(Twin); continue; }
		UE_LOG(LogTemp, Error, TEXT("StaticFromPlant: %s has no static twin for %s"), *Name, *Part.MeshObjectPath.ToString()); return nullptr;
	}
	for (FNaniteAssemblyNode& Node : Data.Nodes)
	{
		if (Node.TransformSpace == ENaniteAssemblyNodeTransformSpace::BoneRelative && Node.BoneInfluences.Num())
		{
			const FNaniteAssemblyBoneInfluence* Best = &Node.BoneInfluences[0]; for (const auto& One : Node.BoneInfluences) if (One.BoneWeight > Best->BoneWeight) Best = &One;
			if (Pose.IsValidIndex(Best->BoneIndex)) Node.Transform = Node.Transform * FTransform3f(Pose[Best->BoneIndex]);
		}
		Node.TransformSpace = ENaniteAssemblyNodeTransformSpace::Local; Node.BoneInfluences.Reset();
	}
	Mesh->SetNaniteSettings(Nanite); Mesh->PostEditChange(); FAssetCompilingManager::Get().FinishAllCompilation();
	// The mesh counts only its trunk. Without room for the branches they vanish when the trunk leaves the picture.
	const FBox Own = Mesh->GetBoundingBox(); FBox All = Own; for (const FNaniteAssemblyNode& Node : Data.Nodes) if (const UStaticMesh* Twin = Cast<UStaticMesh>(Data.Parts[Node.PartIndex].MeshObjectPath.TryLoad())) All += Twin->GetBoundingBox().TransformBy(FTransform(Node.Transform));
	Mesh->SetPositiveBoundsExtension(All.Max - Own.Max); Mesh->SetNegativeBoundsExtension(Own.Min - All.Min); Mesh->CalculateExtendedBounds(); FAssetRegistryModule::AssetCreated(Mesh); Mesh->MarkPackageDirty();
	UE_LOG(LogTemp, Display, TEXT("StaticFromPlant: %s, %d parts, %d branches, %s"), *Name, Data.Parts.Num(), Data.Nodes.Num(), *Mesh->GetBoundingBox().GetSize().ToString()); return Mesh;
}
