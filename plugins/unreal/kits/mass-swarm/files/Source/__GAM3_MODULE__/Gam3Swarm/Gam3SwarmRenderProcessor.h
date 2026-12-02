// gam3stack mass-swarm kit. Your project owns this file: edit it freely.
//
// The presentation half of a swarm. Simulation processors (yours) move entities and never touch
// rendering; this processor reads their transforms after physics and mirrors them into one
// Instanced Static Mesh component per mesh, on one proxy actor: one draw call per mesh, and what it
// draws is visible to the viewport, scene captures and movie renders.
//
// Lessons kept from a game that drew its Mass swarm this way:
// - Never one Actor per entity. Actors cost per object; instances cost per mesh.
// - Do not clear and re-add every instance every frame. That rebuilds the instance buffer and its
//   bounds each frame and dominates the frame once there are tens of thousands. Keep the instances,
//   grow or shrink only by the difference, and update transforms in one batch.
// - The swarm casts no shadows by default: thousands of shadow casters cost more than the swarm.
// - ISM mutation is game-thread only; this processor asks for the game thread.

#pragma once

#include "CoreMinimal.h"
#include "MassProcessor.h"
#include "MassEntityQuery.h"
#include "Engine/DeveloperSettings.h"
#include "Gam3SwarmRenderProcessor.generated.h"

class UInstancedStaticMeshComponent;
class UStaticMesh;

/** Which meshes draw the swarm, set in Config/DefaultGame.ini:
 *    [/Script/__GAM3_MODULE__.Gam3SwarmSettings]
 *    +Meshes=/Engine/BasicShapes/Cube.Cube
 *    bCastShadows=False                                                                    */
UCLASS(Config = Game, DefaultConfig)
class __GAM3_MODULE_API__ UGam3SwarmSettings : public UDeveloperSettings
{
	GENERATED_BODY()

public:
	UPROPERTY(Config, EditAnywhere, Category = "Swarm")
	TArray<TSoftObjectPtr<UStaticMesh>> Meshes;

	UPROPERTY(Config, EditAnywhere, Category = "Swarm")
	bool bCastShadows = false;
};

UCLASS()
class __GAM3_MODULE_API__ UGam3SwarmRenderProcessor : public UMassProcessor
{
	GENERATED_BODY()

public:
	UGam3SwarmRenderProcessor();

	/** Milliseconds the last Execute took (gathering plus instance updates), for perf runs. */
	static double LastExecuteMs;

	/** Instances drawn after the last Execute, all meshes together. */
	static int32 LastInstanceCount;

protected:
	virtual void ConfigureQueries(const TSharedRef<FMassEntityManager>& EntityManager) override;
	virtual void Execute(FMassEntityManager& EntityManager, FMassExecutionContext& Context) override;

private:
	void EnsureProxy(UWorld* World);

	FMassEntityQuery Query;

	TWeakObjectPtr<AActor> ProxyActor;
	TArray<TWeakObjectPtr<UInstancedStaticMeshComponent>> Components;

	/** Per mesh, reused every frame so nothing is allocated in steady state. */
	TArray<TArray<FTransform>> Scratch;
};
