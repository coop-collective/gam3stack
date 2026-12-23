#pragma once

#include "PCGSettings.h"
#include "WorldPackPCG.generated.h"

UENUM()
enum class EWorldPackItems : uint8 { Placed, Plots };

/** Outputs the pack's placements or building plots as points. */
UCLASS(BlueprintType, ClassGroup = (Procedural))
class WORLDCOMPILER_API UPCGWorldPackPointsSettings : public UPCGSettings
{
	GENERATED_BODY()
public:
#if WITH_EDITOR
	virtual FName GetDefaultNodeName() const override { return TEXT("WorldPackPoints"); }
	virtual FText GetDefaultNodeTitle() const override { return NSLOCTEXT("WorldPack", "Points", "World Pack Points"); }
	virtual EPCGSettingsType GetType() const override { return EPCGSettingsType::Spatial; }
#endif
	/** Placed: attributes Name (model) and Id, scale is the size. Plots: Name (building kind), Town, Id, Storeys, Order and Built. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	EWorldPackItems Items = EWorldPackItems::Placed;
	/** Comma-separated names, or a prefix ending in *. Empty takes everything. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	FString Names;
	/** Name to mesh asset paths, comma-separated. Fills the attribute Mesh, chosen by Id, for a Static Mesh Spawner that selects by attribute. Names that are not in the table are dropped. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings)
	TMap<FString, FString> Meshes;
	/** 0 keeps things upright, 1 lays them along the slope. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	float AlignToSlope = 0.f;
	/** Comma-separated names, or a prefix ending in *, of meshes that are shells made by Seat Mesh. They lie flat on the slope with their top uphill. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	FString Shells;
	/** How deep each thing sits in the ground, in cm for a size of 1. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	float Sink = 0.f;
	/** Keep only points inside the PCG component's bounds, which partitioned graphs need. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	bool bCullToBounds = true;
	/** Empty for <Project>/WorldPack. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	FString PackDir;
protected:
	virtual TArray<FPCGPinProperties> InputPinProperties() const override { return {}; }
	virtual TArray<FPCGPinProperties> OutputPinProperties() const override { return DefaultPointOutputPinProperties(); }
	virtual FPCGElementPtr CreateElement() const override;
};

/** Outputs rivers, roads, bridges or streets, one spline each, tagged with the kind and the name. */
UCLASS(BlueprintType, ClassGroup = (Procedural))
class WORLDCOMPILER_API UPCGWorldPackLinesSettings : public UPCGSettings
{
	GENERATED_BODY()
public:
#if WITH_EDITOR
	virtual FName GetDefaultNodeName() const override { return TEXT("WorldPackLines"); }
	virtual FText GetDefaultNodeTitle() const override { return NSLOCTEXT("WorldPack", "Lines", "World Pack Lines"); }
	virtual EPCGSettingsType GetType() const override { return EPCGSettingsType::Spatial; }
#endif
	/** Comma-separated: river, road, bridge, street. Empty takes all. Half the width in metres is the Y scale of each control point. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	FString Kinds = TEXT("road");
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	FString PackDir;
protected:
	virtual TArray<FPCGPinProperties> InputPinProperties() const override { return {}; }
	virtual TArray<FPCGPinProperties> OutputPinProperties() const override;
	virtual FPCGElementPtr CreateElement() const override;
};

/** Writes pack grids onto points as float attributes, and can put one of them in the density. */
UCLASS(BlueprintType, ClassGroup = (Procedural))
class WORLDCOMPILER_API UPCGWorldPackSampleSettings : public UPCGSettings
{
	GENERATED_BODY()
public:
#if WITH_EDITOR
	virtual FName GetDefaultNodeName() const override { return TEXT("WorldPackSample"); }
	virtual FText GetDefaultNodeTitle() const override { return NSLOCTEXT("WorldPack", "Sample", "World Pack Sample"); }
	virtual EPCGSettingsType GetType() const override { return EPCGSettingsType::Spatial; }
#endif
	/** Comma-separated masks or ground layers. Each becomes an attribute of the same name, 0 to 1. A missing one reads 0. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	FString Grids;
	/** Density becomes the sum of these minus the sum of Minus, times the old density. Empty leaves it alone. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	FString DensityFrom;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	FString Minus;
	/** Drop points whose density ends at or below this. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	float MinDensity = 0.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable))
	FString PackDir;
protected:
	virtual TArray<FPCGPinProperties> InputPinProperties() const override { return DefaultPointInputPinProperties(); }
	virtual TArray<FPCGPinProperties> OutputPinProperties() const override { return DefaultPointOutputPinProperties(); }
	virtual FPCGElementPtr CreateElement() const override;
};

/** Fills an area with points on the pack's height field where masks and slope allow. Every point carries a Mesh attribute. */
UCLASS(BlueprintType, ClassGroup = (Procedural))
class WORLDCOMPILER_API UPCGWorldPackScatterSettings : public UPCGSettings
{
	GENERATED_BODY()
public:
#if WITH_EDITOR
	virtual FName GetDefaultNodeName() const override { return TEXT("WorldPackScatter"); }
	virtual FText GetDefaultNodeTitle() const override { return NSLOCTEXT("WorldPack", "Scatter", "World Pack Scatter"); }
	virtual EPCGSettingsType GetType() const override { return EPCGSettingsType::Spatial; }
#endif
	/** Both inputs are optional. PCG would drop the node without a word when nothing is wired to it. */
	virtual bool CanCullTaskIfUnwired() const override { return false; }
	/** Name of the layer in the log. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) FString Label;
	/** Mesh asset paths, picked at random. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) TArray<FString> Meshes;
	/** Cell of the jittered grid, cm. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float Spacing = 400.f;
	/** Comma-separated masks or layers. The chance of a point is their sum less Minus, times Chance, times clumping. Empty reads 1. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) FString DensityFrom;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) FString Minus;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float Chance = 1.f;
	/** Size of the clumps in cm, 0 for an even spread. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float Clump = 0.f;
	/** Degrees, and the radius in cm over which the slope is measured. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float SlopeMin = 0.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float SlopeMax = 90.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float SlopeRadius = 100.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float ScaleMin = 1.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float ScaleMax = 1.f;
	/** True for cliffs: the mesh's +Y looks out of the slope. Lean is how far it tips back with the slope, 0 to 1. False: random turn, up follows the slope by Lean. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) bool bFaceOut = false;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float Lean = .5f;
	/** At scale 1, cm: how far down the mesh goes, and for cliffs how far back into the slope. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float Sink = 0.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float Inset = 0.f;
	/** Radius in cm at scale 1 over which the lowest ground is found to stand on, so that nothing hangs over a slope. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float Footprint = 0.f;
	/** Lowest ground height in cm. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float MinHeight = 0.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) int32 Salt = 1;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) FString PackDir;
protected:
	/** Points: scatter over these (their up axis is the surface normal) and not over the ground. After: wait for whatever this comes from. */
	virtual TArray<FPCGPinProperties> InputPinProperties() const override;
	virtual TArray<FPCGPinProperties> OutputPinProperties() const override { return DefaultPointOutputPinProperties(); }
	virtual FPCGElementPtr CreateElement() const override;
};

/** Cliff assemblies over steep faces, and towers near them. Writes the masks "formation" (covered) and "formation_foot" (near it). */
UCLASS(BlueprintType, ClassGroup = (Procedural))
class WORLDCOMPILER_API UPCGWorldPackFormationsSettings : public UPCGSettings
{
	GENERATED_BODY()
public:
#if WITH_EDITOR
	virtual FName GetDefaultNodeName() const override { return TEXT("WorldPackFormations"); }
	virtual FText GetDefaultNodeTitle() const override { return NSLOCTEXT("WorldPack", "Formations", "World Pack Formations"); }
	virtual EPCGSettingsType GetType() const override { return EPCGSettingsType::Spatial; }
#endif
	/** Pieces whose finished side is +Y. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) TArray<FString> WallMeshes;
	/** Pieces that are finished all round, for towers. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) TArray<FString> BlockMeshes;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) FString RockMask = TEXT("rock");
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) FString Avoid = TEXT("river,dirt_road,cobbles,clearing");
	/** Walls: distances in cm, angles in degrees. Three sizes: Big, Wall and Small. Overlap: smallest distance between two middle pieces as a share of their size.
	 *  Bedding: tilt of the planes along which all pieces lie. StepBack: how much steeper than the slope they stand. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float WallSlope = 47.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float SlopeRadius = 300.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float WallStep = 320.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float Bedding = 11.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float BigScaleMin = 2.2f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float BigScaleMax = 3.8f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float SmallScaleMin = .28f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float SmallScaleMax = .75f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float WallScaleMin = .7f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float WallScaleMax = 1.35f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float WallOverlap = .52f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float WallTurn = 22.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float StepBack = 16.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float WallInset = .12f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float MinHeight = 60.f;
	/** Degrees by which the slope that calls for rock drifts from place to place, so that green strips run through a cliff. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float WallDrift = 6.f;
	/** Names of the masks written, and whether to work out the points on Ledges and Faces. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) FString MaskName = TEXT("formation");
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) bool bSkins = true;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) bool bTowers = true;
	/** Towers, in groups. GroupSpots (cm) says where they stand; without it they are found on a jittered grid. */
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings) TArray<FVector2D> GroupSpots;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float GroupSpacing = 6500.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float GroupChance = .7f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) int32 TowersMin = 3;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) int32 TowersMax = 7;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) int32 TiersMax = 3;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float TowerGap = 900.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float TowerScaleMin = .45f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float TowerScaleMax = .95f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float TowerSlopeMax = 34.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) float FootReach = 900.f;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) int32 Salt = 1;
	UPROPERTY(BlueprintReadWrite, EditAnywhere, Category = Settings, meta = (PCG_Overridable)) FString PackDir = FString();
protected:
	virtual TArray<FPCGPinProperties> InputPinProperties() const override { return {}; }
	virtual TArray<FPCGPinProperties> OutputPinProperties() const override;
	virtual FPCGElementPtr CreateElement() const override;
};
