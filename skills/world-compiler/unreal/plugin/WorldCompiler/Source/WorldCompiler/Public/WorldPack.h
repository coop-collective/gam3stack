#pragma once

#include "CoreMinimal.h"
#include "Misc/Paths.h"
#include "UObject/SoftObjectPath.h"

class FJsonObject;

/** One square 8-bit or 16-bit grid of the pack, sampled bilinearly in Unreal centimetres. */
struct WORLDCOMPILER_API FWorldPackGrid
{
	int32 Samples = 0;
	double Size = 0;            // edge length in cm
	TArray<float> Values;       // 0..1 for masks, cm for height
	float Sample(double X, double Y) const;
};

struct FWorldPackLine
{
	FString Kind;               // river, road, bridge or street
	FString Name;               // road name, river index or town id
	double Width = 0;           // cm
	TArray<FVector> Points;     // world cm
	TArray<float> Widths;       // per point, cm
};

struct FWorldPackItem
{
	FString Name;               // model for a placement, building kind for a plot
	FString Group;              // empty for a placement, town id for a plot
	FTransform Transform;       // scale is the placement size, 1 for a plot
	FVector HalfExtent = FVector(50);
	int32 Id = 0;
	int32 Storeys = 0;
	int32 Order = 0;
	bool bBuilt = true;         // plots: false when the town has not grown this far yet
};

/**
 * The prepared pack at <Project>/WorldPack, which scripts/ue.mjs writes from an exported world pack.
 * Everything is already in Unreal space: X = pack x, Y = pack z, Z = pack y, centimetres, yaw in degrees.
 */
class WORLDCOMPILER_API FWorldPack
{
public:
	/** Loads once and reloads when pack.json changes on disk. Empty Dir means <Project>/WorldPack. Safe on any thread. */
	static TSharedPtr<const FWorldPack> Get(const FString& Dir = FString());

	FString Dir;
	double Size = 0;            // cm
	TArray<FString> Layers, Masks;
	TArray<FWorldPackLine> Lines;
	TArray<FWorldPackItem> Plots, Placed;

	/** "height", a mask such as "rock", or a ground layer such as "meadow". A mask wins over a layer. Null if absent. */
	const FWorldPackGrid* Grid(const FString& Name) const;

	/** Adds or replaces a mask, 0 to 1 on the pack's own grid, for later nodes and stages. Also saved under masks/. Main thread only. */
	/** The full object path, /Game/A becomes /Game/A.A. PCG's mesh spawner drops short paths without a word. */
	static FSoftObjectPath AssetPath(const FString& Path) { return FSoftObjectPath(Path.Contains(TEXT(".")) ? Path : Path + TEXT(".") + FPaths::GetBaseFilename(Path)); }
	void Publish(const FString& Name, TArray<float>&& Values) const;

private:
	mutable FCriticalSection Lock;
	mutable TMap<FString, TUniquePtr<FWorldPackGrid>> Grids;
	TMap<FString, FString> GridFiles;
	int32 Samples = 0;
	double HeightMin = 0, HeightMax = 0;
};
