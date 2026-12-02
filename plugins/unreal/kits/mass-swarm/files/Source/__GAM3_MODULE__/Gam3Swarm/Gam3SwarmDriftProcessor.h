// gam3stack mass-swarm kit. Your project owns this file: edit it freely.
//
// Test drift: moves only entities that have FGam3SwarmDriftFragment (those spawned by
// gam3.swarm.spawn). Your game's entities are moved by your own simulation processors.

#pragma once

#include "CoreMinimal.h"
#include "MassProcessor.h"
#include "MassEntityQuery.h"
#include "MassExecutionContext.h"
#include "Mass/EntityFragments.h"   // FTransformFragment (MassCore)
#include "Gam3SwarmFragments.h"
#include "HAL/PlatformTime.h"
#include "Gam3SwarmDriftProcessor.generated.h"

UCLASS()
class __GAM3_MODULE_API__ UGam3SwarmDriftProcessor : public UMassProcessor
{
	GENERATED_BODY()

public:
	UGam3SwarmDriftProcessor() : Query(*this)
	{
		bAutoRegisterWithProcessingPhases = true;
		ExecutionFlags = int32(EProcessorExecutionFlags::All);
	}

protected:
	virtual void ConfigureQueries(const TSharedRef<FMassEntityManager>& EntityManager) override
	{
		Query.AddRequirement<FTransformFragment>(EMassFragmentAccess::ReadWrite);
		Query.AddRequirement<FGam3SwarmDriftFragment>(EMassFragmentAccess::ReadOnly);
	}

	virtual void Execute(FMassEntityManager& EntityManager, FMassExecutionContext& Context) override
	{
		const double Start = FPlatformTime::Seconds();
		Query.ForEachEntityChunk(Context, [](FMassExecutionContext& Chunk)
		{
			const float Dt = Chunk.GetDeltaTimeSeconds();
			const TArrayView<FTransformFragment> Transforms = Chunk.GetMutableFragmentView<FTransformFragment>();
			const TConstArrayView<FGam3SwarmDriftFragment> Drift = Chunk.GetFragmentView<FGam3SwarmDriftFragment>();
			for (int32 i = 0; i < Chunk.GetNumEntities(); ++i)
			{
				FTransform& Xf = Transforms[i].GetMutableTransform();
				Xf.AddToTranslation(Drift[i].Velocity * Dt);
			}
		});
		LastExecuteMs = (FPlatformTime::Seconds() - Start) * 1000.0;
	}

public:
	/** Milliseconds the last Execute took (the simulation half), for perf runs. */
	static inline double LastExecuteMs = 0.0;

private:
	FMassEntityQuery Query;
};
