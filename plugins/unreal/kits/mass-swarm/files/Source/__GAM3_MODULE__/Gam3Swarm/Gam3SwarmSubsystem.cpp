// gam3stack mass-swarm kit. Your project owns this file: edit it freely.

#include "Gam3SwarmSubsystem.h"

#include "Gam3SwarmFragments.h"
#include "Gam3SwarmRenderProcessor.h"
#include "Gam3SwarmDriftProcessor.h"
#include "MassEntitySubsystem.h"
#include "MassEntityManager.h"
#include "MassExecutionContext.h"
#include "MassProcessor.h"
#include "MassEntityQuery.h"
#include "Mass/EntityFragments.h"   // FTransformFragment (MassCore)
#include "Engine/World.h"
#include "HAL/IConsoleManager.h"

bool UGam3SwarmSubsystem::DoesSupportWorldType(const EWorldType::Type WorldType) const
{
	// Game and PIE worlds only: Mass processing phases (and so these processors) do not run in the editor
	// world, so entities spawned there would exist but never be drawn (measured on UE 5.9).
	return WorldType == EWorldType::Game || WorldType == EWorldType::PIE;
}

void UGam3SwarmSubsystem::Deinitialize()
{
	ClearSwarm();
	Super::Deinitialize();
}

TArray<FMassEntityHandle> UGam3SwarmSubsystem::SpawnSwarm(int32 Count, uint8 Mesh, float Radius, float Z, bool bDrift)
{
	TArray<FMassEntityHandle> Created;
	UMassEntitySubsystem* Mass = GetWorld() ? GetWorld()->GetSubsystem<UMassEntitySubsystem>() : nullptr;
	if (!Mass || Count <= 0)
	{
		return Created;
	}
	FMassEntityManager& Manager = Mass->GetMutableEntityManager();

	TArray<const UScriptStruct*> Fragments = { FTransformFragment::StaticStruct(), FGam3SwarmVisualFragment::StaticStruct() };
	if (bDrift)
	{
		Fragments.Add(FGam3SwarmDriftFragment::StaticStruct());
	}
	const FMassArchetypeHandle Archetype = Manager.CreateArchetype(Fragments);
	// Keep creation observers deferred until transforms and visual fragments are initialized.
	const auto CreationContext = Manager.BatchCreateEntities(Archetype, Count, Created);

	FRandomStream Random(Count);
	for (const FMassEntityHandle Entity : Created)
	{
		const float Angle = Random.FRandRange(0.f, 2.f * PI);
		const float Distance = Radius * FMath::Sqrt(Random.FRand());
		Manager.GetFragmentDataChecked<FTransformFragment>(Entity).SetTransform(
			FTransform(FVector(Distance * FMath::Cos(Angle), Distance * FMath::Sin(Angle), Z)));
		FGam3SwarmVisualFragment& Visual = Manager.GetFragmentDataChecked<FGam3SwarmVisualFragment>(Entity);
		Visual.Mesh = Mesh;
		Visual.Scale = 0.5f;
		if (bDrift)
		{
			Manager.GetFragmentDataChecked<FGam3SwarmDriftFragment>(Entity).Velocity =
				FVector(Random.FRandRange(-150.f, 150.f), Random.FRandRange(-150.f, 150.f), 0.f);
		}
	}
	Spawned.Append(Created);
	return Created;
}

void UGam3SwarmSubsystem::ClearSwarm()
{
	UMassEntitySubsystem* Mass = GetWorld() ? GetWorld()->GetSubsystem<UMassEntitySubsystem>() : nullptr;
	if (Mass && Spawned.Num() > 0)
	{
		Mass->GetMutableEntityManager().BatchDestroyEntities(Spawned);
	}
	Spawned.Reset();
}

// ---- console commands ----------------------------------------------------------------------------

static UWorld* Gam3SwarmPickWorld(UWorld* World)
{
	// A PIE world wins over the editor world when both exist, so the commands act on what is played.
	if (GEngine)
	{
		for (const FWorldContext& Context : GEngine->GetWorldContexts())
		{
			if (Context.WorldType == EWorldType::PIE && Context.World())
			{
				return Context.World();
			}
		}
	}
	return World;
}

static FAutoConsoleCommandWithWorldAndArgs Gam3SwarmSpawn(
	TEXT("gam3.swarm.spawn"), TEXT("gam3.swarm.spawn <count> [mesh] [radius]: spawn drifting swarm entities"),
	FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>& Args, UWorld* World)
	{
		World = Gam3SwarmPickWorld(World);
		UGam3SwarmSubsystem* Swarm = World ? World->GetSubsystem<UGam3SwarmSubsystem>() : nullptr;
		if (!Swarm)
		{
			UE_LOG(LogTemp, Warning, TEXT("GAM3SWARM: no game or PIE world (Mass processors do not run in the editor world); start PIE or a game"));
			return;
		}
		const int32 Count = Args.Num() > 0 ? FCString::Atoi(*Args[0]) : 1000;
		const uint8 Mesh = Args.Num() > 1 ? uint8(FCString::Atoi(*Args[1])) : 0;
		const float Radius = Args.Num() > 2 ? FCString::Atof(*Args[2]) : 5000.f;
		const double Start = FPlatformTime::Seconds();
		Swarm->SpawnSwarm(Count, Mesh, Radius);
		UE_LOG(LogTemp, Display, TEXT("GAM3SWARM: spawned=%d total=%d ms=%.2f"), Count, Swarm->Num(), (FPlatformTime::Seconds() - Start) * 1000.0);
	}));

static FAutoConsoleCommandWithWorldAndArgs Gam3SwarmClear(
	TEXT("gam3.swarm.clear"), TEXT("gam3.swarm.clear: destroy the swarm entities this world spawned"),
	FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>&, UWorld* World)
	{
		World = Gam3SwarmPickWorld(World);
		if (UGam3SwarmSubsystem* Swarm = World ? World->GetSubsystem<UGam3SwarmSubsystem>() : nullptr)
		{
			Swarm->ClearSwarm();
			UE_LOG(LogTemp, Display, TEXT("GAM3SWARM: cleared"));
		}
	}));

static FAutoConsoleCommandWithWorldAndArgs Gam3SwarmStats(
	TEXT("gam3.swarm.stats"), TEXT("gam3.swarm.stats: log entities, instances drawn and render processor ms"),
	FConsoleCommandWithWorldAndArgsDelegate::CreateLambda([](const TArray<FString>&, UWorld* World)
	{
		World = Gam3SwarmPickWorld(World);
		const UGam3SwarmSubsystem* Swarm = World ? World->GetSubsystem<UGam3SwarmSubsystem>() : nullptr;
		UE_LOG(LogTemp, Display, TEXT("GAM3SWARM: entities=%d instances=%d render_ms=%.3f sim_ms=%.3f"),
			Swarm ? Swarm->Num() : 0, UGam3SwarmRenderProcessor::LastInstanceCount, UGam3SwarmRenderProcessor::LastExecuteMs,
			UGam3SwarmDriftProcessor::LastExecuteMs);
	}));
