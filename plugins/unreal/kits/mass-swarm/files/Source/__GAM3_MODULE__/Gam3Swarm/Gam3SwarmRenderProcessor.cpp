// gam3stack mass-swarm kit. Your project owns this file: edit it freely.

#include "Gam3SwarmRenderProcessor.h"

#include "Gam3SwarmFragments.h"
#include "MassExecutionContext.h"
#include "Mass/EntityFragments.h"   // FTransformFragment (MassCore)
#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "HAL/PlatformTime.h"
#include "ProfilingDebugging/CpuProfilerTrace.h"

double UGam3SwarmRenderProcessor::LastExecuteMs = 0.0;
int32 UGam3SwarmRenderProcessor::LastInstanceCount = 0;

UGam3SwarmRenderProcessor::UGam3SwarmRenderProcessor()
	: Query(*this)
{
	bAutoRegisterWithProcessingPhases = true;
	ProcessingPhase = EMassProcessingPhase::PostPhysics;   // after this frame's simulation
	ExecutionFlags = int32(EProcessorExecutionFlags::Client | EProcessorExecutionFlags::Standalone | EProcessorExecutionFlags::Editor);
	bRequiresGameThreadExecution = true;                   // ISM mutation is game-thread only
}

void UGam3SwarmRenderProcessor::ConfigureQueries(const TSharedRef<FMassEntityManager>& EntityManager)
{
	Query.AddRequirement<FTransformFragment>(EMassFragmentAccess::ReadOnly);
	Query.AddRequirement<FGam3SwarmVisualFragment>(EMassFragmentAccess::ReadOnly);
	Query.AddTagRequirement<FGam3SwarmHiddenTag>(EMassFragmentPresence::None);
}

void UGam3SwarmRenderProcessor::EnsureProxy(UWorld* World)
{
	if (ProxyActor.IsValid() || !World)
	{
		return;
	}
	const UGam3SwarmSettings* Settings = GetDefault<UGam3SwarmSettings>();
	if (Settings->Meshes.Num() == 0)
	{
		UE_LOG(LogTemp, Warning, TEXT("GAM3SWARM: no meshes configured under [/Script/__GAM3_MODULE__.Gam3SwarmSettings]; nothing is drawn"));
	}

	FActorSpawnParameters Params;
	Params.ObjectFlags |= RF_Transient;   // never saved into the level
	AActor* Actor = World->SpawnActor<AActor>(AActor::StaticClass(), FTransform::Identity, Params);
	if (!Actor)
	{
		return;
	}
	USceneComponent* Root = NewObject<USceneComponent>(Actor, TEXT("Root"));
	Actor->SetRootComponent(Root);
	Root->RegisterComponent();

	Components.Reset();
	Scratch.SetNum(Settings->Meshes.Num());
	for (const TSoftObjectPtr<UStaticMesh>& MeshPath : Settings->Meshes)
	{
		UInstancedStaticMeshComponent* Ism = NewObject<UInstancedStaticMeshComponent>(Actor);
		Ism->SetupAttachment(Root);
		Ism->SetMobility(EComponentMobility::Movable);
		Ism->SetCastShadow(Settings->bCastShadows);
		Ism->SetCollisionEnabled(ECollisionEnabled::NoCollision);   // the simulation owns collision
		// Keep the swarm out of the expensive global lighting paths: tens of thousands of small moving instances in
		// the distance-field / Lumen scene and ray tracing cost far more GPU time than drawing them.
		Ism->bAffectDistanceFieldLighting = false;
		Ism->bAffectDynamicIndirectLighting = false;
		Ism->SetVisibleInRayTracing(false);
		Ism->SetStaticMesh(MeshPath.LoadSynchronous());
		Ism->RegisterComponent();
		Components.Add(Ism);
	}
	ProxyActor = Actor;
}

void UGam3SwarmRenderProcessor::Execute(FMassEntityManager& EntityManager, FMassExecutionContext& Context)
{
	const double Start = FPlatformTime::Seconds();
	EnsureProxy(Context.GetWorld());
	if (Components.Num() == 0)
	{
		return;
	}

	for (TArray<FTransform>& Bucket : Scratch)
	{
		Bucket.Reset();   // keeps capacity: no allocation once the swarm has reached its size
	}

	const int32 MeshCount = Components.Num();
	Query.ForEachEntityChunk(Context, [this, MeshCount](FMassExecutionContext& Chunk)
	{
		const TConstArrayView<FTransformFragment> Transforms = Chunk.GetFragmentView<FTransformFragment>();
		const TConstArrayView<FGam3SwarmVisualFragment> Visuals = Chunk.GetFragmentView<FGam3SwarmVisualFragment>();
		for (int32 i = 0; i < Chunk.GetNumEntities(); ++i)
		{
			const int32 Mesh = FMath::Min<int32>(Visuals[i].Mesh, MeshCount - 1);
			FTransform Xf = Transforms[i].GetTransform();
			Xf.SetScale3D(FVector(Visuals[i].Scale));
			Scratch[Mesh].Add(Xf);
		}
	});

	int32 Total = 0;
	for (int32 m = 0; m < MeshCount; ++m)
	{
		TRACE_CPUPROFILER_EVENT_SCOPE(Gam3SwarmInstanceUpdate);
		UInstancedStaticMeshComponent* Ism = Components[m].Get();
		if (!Ism)
		{
			continue;
		}
		const TArray<FTransform>& Wanted = Scratch[m];
		const int32 Have = Ism->GetInstanceCount();

		// Grow or shrink by the difference only, removing from the end so no index moves.
		if (Wanted.Num() > Have)
		{
			TArray<FTransform> Extra(Wanted.GetData() + Have, Wanted.Num() - Have);
			Ism->AddInstances(Extra, /*bShouldReturnIndices*/ false, /*bWorldSpace*/ true);
		}
		else if (Wanted.Num() < Have)
		{
			TArray<int32> Remove;
			Remove.Reserve(Have - Wanted.Num());
			for (int32 i = Have - 1; i >= Wanted.Num(); --i)
			{
				Remove.Add(i);
			}
			Ism->RemoveInstances(Remove);
		}

		// One batch update for the instances that already existed. The render state is not marked dirty: the
		// instance update path sends the changed transforms on its own, and a full render-state rebuild every frame
		// halved the frame rate at 50,000 instances (measured).
		const int32 Kept = FMath::Min(Have, Wanted.Num());
		if (Kept > 0)
		{
			TArray<FTransform> Moved(Wanted.GetData(), Kept);
			Ism->BatchUpdateInstancesTransforms(0, Moved, /*bWorldSpace*/ true, /*bMarkRenderStateDirty*/ false, /*bTeleport*/ true);
		}
		Total += Wanted.Num();
	}

	LastInstanceCount = Total;
	LastExecuteMs = (FPlatformTime::Seconds() - Start) * 1000.0;
}
