#pragma once

#include "Kismet/BlueprintFunctionLibrary.h"
#include "WorldCompilerEditorLibrary.generated.h"

class ALandscape;
class UMaterialInterface;
class UStaticMesh;
class UTexture;
class UTexture2D;
class UTexture2DArray;

/** What the build script cannot do in plain Python: bulk texture, mesh and landscape creation from the prepared pack. */
UCLASS()
class WORLDCOMPILEREDITOR_API UWorldCompilerEditorLibrary : public UBlueprintFunctionLibrary
{
	GENERATED_BODY()
public:
	/**
	 * Packs scans into one texture array, a slice for each entry of Rgb. Every input is an image file path or a texture asset path.
	 * Kind "color": colour in RGB (sRGB) with height in A. Kind "surface": normal XY in RG, roughness in B, ambient occlusion in A.
	 * For "surface", Rgb is the normal map and Extra is ARM (AO, roughness, metal). For "color", Extra is the height map.
	 * A normal map in OpenGL layout, green up, needs its index in FlipGreen.
	 */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static UTexture2DArray* BuildSurfaceArray(const FString& AssetPath, const FString& Kind, int32 Size, const TArray<FString>& Rgb, const TArray<FString>& Extra, const TArray<int32>& FlipGreen);

	/** Up to four 8-bit grids as the channels of one linear texture. An empty name leaves its channel at zero. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static UTexture2D* BuildMaskTexture(const FString& AssetPath, int32 Samples, const TArray<FString>& Files);

	/** A 32-bit float texture from raw little-endian floats, one or four channels. Point is for tables that are read by texel. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static UTexture2D* BuildFloatTexture(const FString& AssetPath, int32 Width, int32 Height, int32 Channels, const FString& File, bool bPoint);

	/** A static mesh from the binary layout that lib/water.mjs writes. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static UStaticMesh* BuildMesh(const FString& AssetPath, const FString& File, UMaterialInterface* Material);

	/** Imports heights and weights at exact pack values. Weights stay as given because the material blends them itself. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static ALandscape* CreateLandscape(FVector Location, FVector Scale, int32 Components, int32 Sections, int32 Quads, int32 GridSize, UMaterialInterface* Material, const FString& HeightFile, const TArray<FName>& Layers, const TArray<FString>& LayerFiles, const FString& LayerInfoFolder);

	/** Builds the Nanite mesh of every loaded landscape proxy and waits for it. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static void BuildLandscapeNanite();

	/** Height of the loaded landscape in world cm, or -1e9 where there is none. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static float LandscapeHeight(FVector Location);

	/** How far World Partition loads around the camera. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static void SetStreamingRange(float Metres);

	/** Average colour of a texture in linear light, so that a scan can be scaled to a known albedo. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static FLinearColor MeanColor(UTexture2D* Texture);

	/**
	 * Makes an imported rock or cliff placeable: origin in the middle of its base, whatever offset it was modelled at.
	 * A scan that is an open shell, seen only from the front, is turned so that its face looks along +Z, its top points
	 * along +X and its rim lies at Z 0. It can then be laid onto a slope like a patch. Returns true for such a shell.
	 * A plant is only centred: its roots keep their depth.
	 */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static bool SeatMesh(UStaticMesh* Mesh, bool bPlant = false);

	/**
	 * A static copy at AssetPath of a skeletal plant, for scatters that take static meshes only. When the plant is a Nanite assembly it stays one: its
	 * branches keep their places, and point at the static twin of each part (SKM_Name has the twin Name). Wind from bones is lost.
	 */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static UStaticMesh* StaticFromPlant(class USkeletalMesh* Plant, const FString& AssetPath);

	/** Generates a PCG component and waits for it. False when it did not finish in time. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static bool GeneratePCG(class UPCGComponent* Component, float TimeoutSeconds = 600.f);

	/** Blocks until shaders, textures and meshes have finished compiling. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static void FinishCompiling();

	/** Compile errors of a material for the running shader platform, empty when it is good. */
	UFUNCTION(BlueprintCallable, Category = "World Compiler")
	static TArray<FString> MaterialErrors(UMaterialInterface* Material);
};
