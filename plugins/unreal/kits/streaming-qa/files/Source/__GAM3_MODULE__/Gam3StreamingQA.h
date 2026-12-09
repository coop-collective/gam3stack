#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "UObject/ObjectKey.h"
#include "Gam3StreamingQA.generated.h"

class ACharacter;
class APawn;
class APlayerController;
class UGam3WalkBot;
class UWorldPartitionRuntimeHash;
class UWorldPartitionSubsystem;

/** Observes an explicit walk-bot route through a streaming World Partition world. */
UCLASS()
class UGam3StreamingQA : public UTickableWorldSubsystem
{
	GENERATED_BODY()

public:
	virtual bool ShouldCreateSubsystem(UObject* Outer) const override;
	virtual bool DoesSupportWorldType(EWorldType::Type WorldType) const override;
	virtual void OnWorldBeginPlay(UWorld& InWorld) override;
	virtual void Deinitialize() override;
	virtual void Tick(float DeltaTime) override;
	virtual TStatId GetStatId() const override { RETURN_QUICK_DECLARE_CYCLE_STAT(UGam3StreamingQA, STATGROUP_Tickables); }

private:
	const TCHAR* Configure();
	bool ReadRoute(const FString& RouteFile, double RouteRadius);
	bool HasActiveSource(APlayerController* Player) const;
	void OnWalkTick(UGam3WalkBot& Bot, APawn* Pawn, float);
	bool ProbeFloor(const ACharacter& Character, double ExpectedZ, bool& bStreamed) const;
	int32 SampleCells(const UWorldPartitionRuntimeHash& Hash);
	void Finish(const TCHAR* Result);

	TWeakObjectPtr<UGam3WalkBot> WalkBot;
	TWeakObjectPtr<UWorldPartitionSubsystem> Partition;
	TWeakObjectPtr<ACharacter> RouteCharacter;
	TArray<FVector> Route;
	TSet<FObjectKey> LoadedCells;

	float Seconds = 120.f;
	float FloorTolerance = 35.f;
	int32 MinLoads = 1;
	int32 MinUnloads = 1;
	int32 SettleFrames = 10;
	double GameSeconds = 0.0;
	double StartWall = 0.0;
	int32 CurrentWaypoint = 0;
	int32 StreamableCells = 0;
	int32 PeakLoaded = 0;
	int32 BaselineLoaded = 0;
	int32 CellSamples = 0;
	int32 StreamedFloors = 0;
	int32 PendingArrivals = 0;
	int32 ConsecutiveReadyFrames = 0;
	int32 MissedWalkTicks = 0;
	int64 LoadedTransitions = 0;
	int64 UnloadedTransitions = 0;
	bool bSawWalkTick = false;
	bool bDone = false;
};
