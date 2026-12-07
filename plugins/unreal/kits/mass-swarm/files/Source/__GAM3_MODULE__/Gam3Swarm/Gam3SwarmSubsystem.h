// gam3stack mass-swarm kit. Your project owns this file: edit it freely.
//
// Spawning and clearing swarm entities from code, plus console commands for measuring:
//   gam3.swarm.spawn <count> [mesh] [radius]   spawn drifting test entities around the origin
//   gam3.swarm.clear                            destroy every entity this subsystem spawned
//   gam3.swarm.stats                            log entity count, instances drawn and render ms
// A test entity drifts with FGam3SwarmDriftFragment; your game's entities use your own processors.

#pragma once

#include "CoreMinimal.h"
#include "Subsystems/WorldSubsystem.h"
#include "Mass/EntityHandle.h"   // FMassEntityHandle (MassCore, UE 5.9)
#include "Gam3SwarmSubsystem.generated.h"

UCLASS()
class __GAM3_MODULE_API__ UGam3SwarmSubsystem : public UWorldSubsystem
{
	GENERATED_BODY()

public:
	/** Creates Count entities in one batch, placed on a disc of the given radius at height Z. */
	TArray<FMassEntityHandle> SpawnSwarm(int32 Count, uint8 Mesh = 0, float Radius = 5000.f, float Z = 100.f, bool bDrift = true);

	/** Destroys every entity this subsystem created. */
	void ClearSwarm();

	int32 Num() const { return Spawned.Num(); }

protected:
	virtual bool DoesSupportWorldType(const EWorldType::Type WorldType) const override;
	virtual void Deinitialize() override;

private:
	TArray<FMassEntityHandle> Spawned;
};
