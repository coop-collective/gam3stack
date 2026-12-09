// gam3stack crowd-steering kit. Your project owns this file: edit it freely.

#pragma once

#include "CoreMinimal.h"
#include "Mass/EntityElementTypes.h"
#include "MassEntityQuery.h"
#include "MassProcessor.h"
#include "Gam3CrowdSteeringMath.h"
#include "Gam3CrowdSteeringProcessor.generated.h"

/** Attach to a non-drifting Mass entity with FTransformFragment to steer it in XY. */
USTRUCT()
struct __GAM3_MODULE_API__ FGam3CrowdSteeringFragment : public FMassFragment
{
	GENERATED_BODY()

	FVector2D Goal = FVector2D::ZeroVector;      // cm, in world space
	FVector2D Velocity = FVector2D::ZeroVector;  // cm/s, written by the processor
	float MaxSpeed = 300.f;
	float SlowRadius = 300.f;
	float SeparationRadius = 150.f;
	float SeparationSpeed = 120.f;
};

UCLASS()
class __GAM3_MODULE_API__ UGam3CrowdSteeringProcessor : public UMassProcessor
{
	GENERATED_BODY()

public:
	UGam3CrowdSteeringProcessor();

protected:
	virtual void ConfigureQueries(const TSharedRef<FMassEntityManager>& EntityManager) override;
	virtual void Execute(FMassEntityManager& EntityManager, FMassExecutionContext& Context) override;

private:
	FMassEntityQuery Query;
	Gam3Crowd::FGrid Grid;
};
