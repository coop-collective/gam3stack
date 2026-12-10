# A minimal Mass set-up (compiled and run on UE 5.9)

Module dependencies in `<Module>.Build.cs`: `"MassCore"`, `"MassEntity"`. Enable the `MassGameplay` plugin in the
`.uproject`: without it the entities are created but **no processor ever runs** (this was observed, with no
warning in the log).

```cpp
#include "Mass/EntityElementTypes.h"   // in MassCore. The old MassEntityElementTypes.h warns that it moved.
#include "MassEntityQuery.h"
#include "MassProcessor.h"

USTRUCT() struct FPositionFragment : public FMassFragment { GENERATED_BODY() FVector Value = FVector::ZeroVector; };
USTRUCT() struct FVelocityFragment : public FMassFragment { GENERATED_BODY() FVector Value = FVector::ZeroVector; };

UCLASS() class UMoveProcessor : public UMassProcessor
{
	GENERATED_BODY()
public:
	UMoveProcessor() : Query(*this)
	{
		bAutoRegisterWithProcessingPhases = true;
		ExecutionFlags = int32(EProcessorExecutionFlags::All);
	}
protected:
	virtual void ConfigureQueries(const TSharedRef<FMassEntityManager>& EntityManager) override
	{
		Query.AddRequirement<FPositionFragment>(EMassFragmentAccess::ReadWrite);
		Query.AddRequirement<FVelocityFragment>(EMassFragmentAccess::ReadOnly);
	}
	virtual void Execute(FMassEntityManager& EntityManager, FMassExecutionContext& Context) override
	{
		Query.ForEachEntityChunk(Context, [](FMassExecutionContext& Chunk)
		{
			const float Dt = Chunk.GetDeltaTimeSeconds();
			const TArrayView<FPositionFragment> Positions = Chunk.GetMutableFragmentView<FPositionFragment>();
			const TConstArrayView<FVelocityFragment> Velocities = Chunk.GetFragmentView<FVelocityFragment>();
			for (int32 i = 0; i < Chunk.GetNumEntities(); ++i) Positions[i].Value += Velocities[i].Value * Dt;
		});
	}
private:
	FMassEntityQuery Query;
};

// Creating entities (for example in a world subsystem's OnWorldBeginPlay):
FMassEntityManager& Manager = World.GetSubsystem<UMassEntitySubsystem>()->GetMutableEntityManager();
const FMassArchetypeHandle Archetype = Manager.CreateArchetype({ FPositionFragment::StaticStruct(), FVelocityFragment::StaticStruct() });
TArray<FMassEntityHandle> Entities;
{
    const auto CreationContext = Manager.BatchCreateEntities(Archetype, 10000, Entities);
    Manager.GetFragmentDataChecked<FVelocityFragment>(Entities[0]).Value = FVector(100.0, 0.0, 0.0);
}
```

Build the full archetype before spawning. Keep the creation context until initial fragment values are ready
for observers. When a processor needs to add fragments or change entity lifetime, use its deferred command
buffer. [Mass batch creation](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/MassEntity/FMassEntityManager/BatchCreateEntities)

Check it without a renderer: `ue_game.mjs --profile blind --quit 5` and log a fragment's value after some frames.
In the test, 10,000 entities at 100 units a second had moved 396.7 units after 119 fixed 1/30 s frames.

Mass headers and names have changed between 5.x versions and will again. When a snippet does not compile, read
the engine's own headers under `Engine/Source/Runtime/MassEntity` and `MassCore` rather than guessing.

