// gam3stack mass-swarm kit. Your project owns this file: edit it freely.
//
// Data for entities that are drawn as instances of one mesh. Plain structs, no object pointers, so the
// state can be copied, replayed or sent to a server as it is. Position comes from MassCore's
// FTransformFragment; this kit only adds what the renderer needs to know.

#pragma once

#include "CoreMinimal.h"
#include "Mass/EntityElementTypes.h"   // FMassFragment, FMassTag (MassCore)
#include "Gam3SwarmFragments.generated.h"

/** Which mesh draws this entity: an index into UGam3SwarmSettings::Meshes. */
USTRUCT()
struct __GAM3_MODULE_API__ FGam3SwarmVisualFragment : public FMassFragment
{
	GENERATED_BODY()

	uint8 Mesh = 0;

	/** Uniform draw scale. The simulation never reads it. */
	float Scale = 1.0f;
};

/** A constant velocity, used only by the test drift processor (gam3.swarm.spawn). Your game moves
 *  entities with its own processors and its own fragments. */
USTRUCT()
struct __GAM3_MODULE_API__ FGam3SwarmDriftFragment : public FMassFragment
{
	GENERATED_BODY()

	FVector Velocity = FVector::ZeroVector;
};

/** Entities with this tag are not drawn (dead, out of range, hidden by the game). */
USTRUCT()
struct __GAM3_MODULE_API__ FGam3SwarmHiddenTag : public FMassTag
{
	GENERATED_BODY()
};
