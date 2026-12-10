#pragma once

#include "Components/ActorComponent.h"
#include "Gam3JumpProbe.generated.h"

class APawn;

/** Optional observation hook installed on the possessed pawn by the ledge test. */
UCLASS()
class UGam3JumpProbe : public UActorComponent
{
	GENERATED_BODY()

public:
	/** Call once per actual movement decision tick, after its jump decision. Grounded is the state used by that
	 *  decision. JumpHeld is the mapped command as received by gameplay. Commits is the number of actual new
	 *  accepted jumps in this tick. A render-frame-only observer cannot stand in for a different simulation clock. */
	static void Observe(APawn* Player, bool bGrounded, bool bJumpHeld, int32 Commits);

	struct FObservation
	{
		bool bGrounded;
		bool bJumpHeld;
		int32 Commits;
	};

	TArray<FObservation> Pending;
};
