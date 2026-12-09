#include "Gam3StreamingQA.h"

#include "CollisionQueryParams.h"
#include "Components/CapsuleComponent.h"
#include "Engine/HitResult.h"
#include "Engine/Level.h"
#include "Engine/World.h"
#include "Gam3ReadyGate.h"
#include "Gam3WalkBot.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "HAL/PlatformMisc.h"
#include "HAL/PlatformTime.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "WorldPartition/WorldPartitionRuntimeCell.h"
#include "WorldPartition/WorldPartitionRuntimeHash.h"
#include "WorldPartition/WorldPartitionStreamingSource.h"
#include "WorldPartition/WorldPartitionSubsystem.h"

bool UGam3StreamingQA::ShouldCreateSubsystem(UObject* Outer) const
{
#if UE_BUILD_SHIPPING
	return false;
#else
	return Super::ShouldCreateSubsystem(Outer) && FParse::Param(FCommandLine::Get(), TEXT("Gam3StreamingQA"));
#endif
}

bool UGam3StreamingQA::DoesSupportWorldType(EWorldType::Type WorldType) const
{
	return WorldType == EWorldType::Game;
}

void UGam3StreamingQA::OnWorldBeginPlay(UWorld& InWorld)
{
	Super::OnWorldBeginPlay(InWorld);
	Partition = InWorld.GetSubsystem<UWorldPartitionSubsystem>();
	WalkBot = InWorld.GetSubsystem<UGam3WalkBot>();
	if (const TCHAR* Failure = Configure())
	{
		Finish(Failure);
		return;
	}
	WalkBot->OnBotTick.AddUObject(this, &UGam3StreamingQA::OnWalkTick);
}

const TCHAR* UGam3StreamingQA::Configure()
{
	const UWorld* World = GetWorld();
	if (!World->IsNetMode(NM_Standalone))
	{
		return TEXT("standalone_required");
	}
	if (!World->IsPartitionedWorld())
	{
		return TEXT("world_partition_required");
	}
	if (!Partition.IsValid() || !Partition->IsStreamingEnabled())
	{
		return TEXT("streaming_disabled");
	}
	if (!World->GetSubsystem<UGam3ReadyGate>() || !WalkBot.IsValid())
	{
		return TEXT("missing_dependencies");
	}

	const TCHAR* Cmd = FCommandLine::Get();
	FString RouteFile;
	FString InlineRoute;
	FString Mode;
	float BotSeconds = 0.f;
	FParse::Value(Cmd, TEXT("Gam3StreamingQASeconds="), Seconds);
	FParse::Value(Cmd, TEXT("Gam3StreamingQAFloorTolerance="), FloorTolerance);
	FParse::Value(Cmd, TEXT("Gam3StreamingQAMinLoads="), MinLoads);
	FParse::Value(Cmd, TEXT("Gam3StreamingQAMinUnloads="), MinUnloads);
	FParse::Value(Cmd, TEXT("Gam3StreamingQASettleFrames="), SettleFrames);
	FParse::Value(Cmd, TEXT("Gam3BotSeconds="), BotSeconds);
	if (!FMath::IsFinite(Seconds) || Seconds <= 0.f || !FMath::IsFinite(FloorTolerance) || FloorTolerance <= 0.f
		|| MinLoads < 1 || MinUnloads < 1 || SettleFrames < 1 || BotSeconds != 0.f
		|| !FParse::Value(Cmd, TEXT("Gam3Bot="), Mode, false) || Mode != TEXT("route")
		|| FParse::Value(Cmd, TEXT("Gam3BotRoute="), InlineRoute, false)
		|| !FParse::Value(Cmd, TEXT("Gam3BotRouteFile="), RouteFile, false)
		|| !FMath::IsFinite(WalkBot->RouteRadius) || WalkBot->RouteRadius <= 0.f
		|| !ReadRoute(RouteFile, WalkBot->RouteRadius))
	{
		return TEXT("invalid_route_or_options");
	}
	return nullptr;
}

bool UGam3StreamingQA::ReadRoute(const FString& RouteFile, double RouteRadius)
{
	TArray<FString> Lines;
	if (!FFileHelper::LoadFileToStringArray(Lines, *RouteFile))
	{
		return false;
	}
	const double MinGapSquared = FMath::Square(2.0 * RouteRadius);
	for (FString& Line : Lines)
	{
		int32 Comment = INDEX_NONE;
		if (Line.FindChar(TEXT('#'), Comment))
		{
			Line.LeftInline(Comment);
		}
		Line.TrimStartAndEndInline();
		if (Line.IsEmpty())
		{
			continue;
		}

		TArray<FString> Parts;
		Line.ParseIntoArray(Parts, TEXT(","), false);
		FVector Point;
		if (Parts.Num() != 3 || !LexTryParseString(Point.X, *Parts[0].TrimStartAndEnd())
			|| !LexTryParseString(Point.Y, *Parts[1].TrimStartAndEnd()) || !LexTryParseString(Point.Z, *Parts[2].TrimStartAndEnd())
			|| Point.ContainsNaN() || (Route.Num() && FVector::DistSquared2D(Route.Last(), Point) <= MinGapSquared))
		{
			UE_LOG(LogTemp, Error, TEXT("GAM3STREAMQA: invalid waypoint '%s'; provide x,y,floor_z and separate waypoints by more than two route radii"), *Line);
			return false;
		}
		Route.Add(Point);
	}
	return Route.Num() >= 2;
}

bool UGam3StreamingQA::HasActiveSource(APlayerController* Player) const
{
	TArray<FWorldPartitionStreamingSource> Sources;
	if (!Player || !Partition.IsValid() || !Partition->IsStreamingSourceProviderRegistered(Player)
		|| !Player->GetStreamingSources(Sources))
	{
		return false;
	}
	return Sources.ContainsByPredicate([](const FWorldPartitionStreamingSource& Source)
	{
		return Source.TargetState == EStreamingSourceTargetState::Activated;
	});
}

int32 UGam3StreamingQA::SampleCells(const UWorldPartitionRuntimeHash& Hash)
{
	TSet<FObjectKey> NowLoaded;
	NowLoaded.Reserve(LoadedCells.Num());
	int32 Streamable = 0;
	Hash.ForEachStreamingCells([&](const UWorldPartitionRuntimeCell* Cell)
	{
		if (!Cell->IsAlwaysLoaded())
		{
			++Streamable;
			if (Cell->GetCurrentState() >= EWorldPartitionRuntimeCellState::Loaded)
			{
				NowLoaded.Add(FObjectKey(Cell));
			}
		}
		return true;
	});

	if (CellSamples == 0)
	{
		BaselineLoaded = NowLoaded.Num();
	}
	else
	{
		for (const FObjectKey& Cell : NowLoaded)
		{
			LoadedTransitions += !LoadedCells.Contains(Cell);
		}
		for (const FObjectKey& Cell : LoadedCells)
		{
			UnloadedTransitions += !NowLoaded.Contains(Cell);
		}
	}
	++CellSamples;
	StreamableCells = FMath::Max(StreamableCells, Streamable);
	PeakLoaded = FMath::Max(PeakLoaded, NowLoaded.Num());
	LoadedCells = MoveTemp(NowLoaded);
	return Streamable;
}

bool UGam3StreamingQA::ProbeFloor(const ACharacter& Character, double ExpectedZ, bool& bStreamed) const
{
	bStreamed = false;
	const UCapsuleComponent* Capsule = Character.GetCapsuleComponent();
	const UCharacterMovementComponent* Move = Character.GetCharacterMovement();
	if (!Capsule || !Capsule->IsQueryCollisionEnabled() || !Move || !Move->IsMovingOnGround())
	{
		return false;
	}

	const FVector Center = Capsule->GetComponentLocation();
	const double FeetZ = Center.Z - Capsule->GetScaledCapsuleHalfHeight();
	if (FMath::Abs(FeetZ - ExpectedZ) > FloorTolerance)
	{
		return false;
	}
	const FVector End(Center.X, Center.Y, ExpectedZ - FloorTolerance - 1.0);
	const FCollisionQueryParams Query(SCENE_QUERY_STAT(Gam3StreamingQAFloor), false, &Character);
	const FCollisionResponseParams Responses(Capsule->GetCollisionResponseToChannels());
	FHitResult Hit;
	if (!GetWorld()->LineTraceSingleByChannel(Hit, Center, End, Capsule->GetCollisionObjectType(), Query, Responses)
		|| !Move->IsWalkable(Hit) || FMath::Abs(Hit.ImpactPoint.Z - ExpectedZ) > FloorTolerance
		|| FMath::Abs(Hit.ImpactPoint.Z - FeetZ) > FloorTolerance)
	{
		return false;
	}

	const AActor* Collider = Hit.GetActor();
	const IWorldPartitionCell* FloorCell = Collider ? Collider->GetLevel()->GetWorldPartitionRuntimeCell() : nullptr;
	const UWorldPartitionRuntimeCell* RuntimeCell = Cast<UWorldPartitionRuntimeCell>(FloorCell);
	bStreamed = RuntimeCell && !RuntimeCell->IsAlwaysLoaded() && !RuntimeCell->GetIsHLOD()
		&& RuntimeCell->GetCurrentState() == EWorldPartitionRuntimeCellState::Activated;
	return true;
}

void UGam3StreamingQA::OnWalkTick(UGam3WalkBot& Bot, APawn* Pawn, float)
{
	if (bDone)
	{
		return;
	}
	bSawWalkTick = true;
	ACharacter* Character = Cast<ACharacter>(Pawn);
	APlayerController* Player = Character ? Cast<APlayerController>(Character->GetController()) : nullptr;
	if (!Character)
	{
		Finish(TEXT("character_required"));
		return;
	}
	if (!HasActiveSource(Player))
	{
		Finish(TEXT("active_player_streaming_source_required"));
		return;
	}

	if (CellSamples == 0)
	{
		RouteCharacter = Character;
		StartWall = FPlatformTime::Seconds();
		const UWorldPartitionRuntimeHash* Hash = Partition->GetRuntimeHash();
		if (!Hash || SampleCells(*Hash) == 0)
		{
			Finish(TEXT("no_streamable_cells"));
			return;
		}
		UE_LOG(LogTemp, Display, TEXT("GAM3STREAMQA: start waypoints=%d streamable_cells=%d baseline_loaded=%d"),
			Route.Num(), StreamableCells, BaselineLoaded);
	}
	else if (RouteCharacter.Get() != Character)
	{
		Finish(TEXT("pawn_changed"));
		return;
	}

	if (!Route.IsValidIndex(CurrentWaypoint))
	{
		return;
	}
	const FVector& Point = Route[CurrentWaypoint];
	const FVector Position = Character->GetActorLocation();
	if (FVector::DistSquared2D(Position, Point) > FMath::Square(static_cast<double>(Bot.RouteRadius)))
	{
		return;
	}

	const bool bReady = Partition->IsStreamingCompleted(Player);
	PendingArrivals += !bReady;
	bool bStreamed = false;
	const bool bFloor = ProbeFloor(*Character, Point.Z, bStreamed);
	UE_LOG(LogTemp, Display, TEXT("GAM3STREAMQA: arrival waypoint=%d/%d ready=%d collision=%d streamed_floor=%d pawn=(%.1f,%.1f,%.1f) floor_z=%.1f"),
		CurrentWaypoint + 1, Route.Num(), bReady, bFloor, bStreamed, Position.X, Position.Y, Position.Z, Point.Z);
	if (!bFloor)
	{
		Finish(TEXT("arrival_collision"));
		return;
	}
	StreamedFloors += bStreamed;
	++CurrentWaypoint;
}

void UGam3StreamingQA::Tick(float DeltaTime)
{
	if (bDone || !GetWorld()->HasBegunPlay())
	{
		return;
	}
	if (CellSamples == 0)
	{
		const UGam3ReadyGate* Gate = GetWorld()->GetSubsystem<UGam3ReadyGate>();
		const APlayerController* Player = GetWorld()->GetFirstPlayerController();
		if (Gate && Gate->IsReady() && (!Player || !Player->GetPawn()))
		{
			Finish(TEXT("pawn_missing_after_ready"));
		}
		return;
	}

	GameSeconds += DeltaTime;
	if (GameSeconds >= Seconds)
	{
		Finish(CurrentWaypoint < Route.Num() ? TEXT("route_timeout") : TEXT("streaming_settle_timeout"));
		return;
	}
	if (CurrentWaypoint < Route.Num() && !bSawWalkTick)
	{
		if (++MissedWalkTicks >= 3)
		{
			Finish(TEXT("walk_stopped"));
			return;
		}
	}
	else
	{
		MissedWalkTicks = 0;
	}
	bSawWalkTick = false;

	const UWorldPartitionRuntimeHash* Hash = Partition.IsValid() ? Partition->GetRuntimeHash() : nullptr;
	if (!Hash || !Partition->IsStreamingEnabled())
	{
		Finish(TEXT("streaming_lost"));
		return;
	}
	SampleCells(*Hash);
	if (CurrentWaypoint < Route.Num())
	{
		return;
	}

	const ACharacter* Character = RouteCharacter.Get();
	APlayerController* Player = Character ? Cast<APlayerController>(Character->GetController()) : nullptr;
	if (!HasActiveSource(Player))
	{
		Finish(TEXT("active_player_streaming_source_lost"));
		return;
	}
	if (!Partition->IsAllStreamingCompleted())
	{
		ConsecutiveReadyFrames = 0;
		return;
	}
	if (++ConsecutiveReadyFrames < SettleFrames)
	{
		return;
	}

	bool bStreamed = false;
	if (!ProbeFloor(*Character, Route.Last().Z, bStreamed))
	{
		Finish(TEXT("final_collision"));
	}
	else if (StreamedFloors == 0)
	{
		Finish(TEXT("no_streamed_floor"));
	}
	else if (LoadedTransitions < MinLoads || UnloadedTransitions < MinUnloads)
	{
		Finish(TEXT("insufficient_churn"));
	}
	else
	{
		Finish(TEXT("ok"));
	}
}

void UGam3StreamingQA::Finish(const TCHAR* Result)
{
	if (bDone)
	{
		return;
	}
	bDone = true;
	UE_LOG(LogTemp, Display, TEXT("GAM3STREAMQA: done result=%s route=%d/%d samples=%d streamable_cells=%d baseline_loaded=%d peak_loaded=%d loads=%lld unloads=%lld streamed_floors=%d pending_arrivals=%d ready_frames=%d game_s=%.3f wall_s=%.3f"),
		Result, CurrentWaypoint, Route.Num(), CellSamples, StreamableCells, BaselineLoaded, PeakLoaded, LoadedTransitions,
		UnloadedTransitions, StreamedFloors, PendingArrivals, ConsecutiveReadyFrames, GameSeconds,
		CellSamples ? FPlatformTime::Seconds() - StartWall : 0.0);
	FPlatformMisc::RequestExit(false);
}

void UGam3StreamingQA::Deinitialize()
{
	if (WalkBot.IsValid())
	{
		WalkBot->OnBotTick.RemoveAll(this);
	}
	Super::Deinitialize();
}
