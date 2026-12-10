// gam3stack crowd-steering kit. Your project owns this file: edit it freely.

#include "Gam3CrowdSteeringProcessor.h"

#include "../Gam3Swarm/Gam3SwarmFragments.h"
#include "Mass/EntityFragments.h"
#include "MassExecutionContext.h"
#include "ProfilingDebugging/CpuProfilerTrace.h"

UGam3CrowdSteeringProcessor::UGam3CrowdSteeringProcessor() : Query(*this)
{
	bAutoRegisterWithProcessingPhases = true;
	ProcessingPhase = EMassProcessingPhase::PrePhysics;
	ExecutionFlags = int32(EProcessorExecutionFlags::All);
}

void UGam3CrowdSteeringProcessor::ConfigureQueries(const TSharedRef<FMassEntityManager>&)
{
	Query.AddRequirement<FTransformFragment>(EMassFragmentAccess::ReadWrite);
	Query.AddRequirement<FGam3CrowdSteeringFragment>(EMassFragmentAccess::ReadWrite);
	Query.AddRequirement<FGam3SwarmDriftFragment>(EMassFragmentAccess::None, EMassFragmentPresence::None);
}

void UGam3CrowdSteeringProcessor::Execute(FMassEntityManager&, FMassExecutionContext& Context)
{
	TRACE_CPUPROFILER_EVENT_SCOPE(Gam3CrowdSteering);
	const float Dt = Context.GetDeltaTimeSeconds();
	if (!FMath::IsFinite(Dt) || Dt <= 0.f)
	{
		return;
	}
	Grid.Reset();
	Query.ForEachEntityChunk(Context, [this](FMassExecutionContext& Chunk)
	{
		const auto Transforms = Chunk.GetFragmentView<FTransformFragment>();
		for (int32 Index = 0; Index < Chunk.GetNumEntities(); ++Index)
		{
			const FVector At = Transforms[Index].GetTransform().GetLocation();
			Grid.Add({ Chunk.GetEntity(Index).AsNumber(), { At.X, At.Y } });
		}
	});
	Grid.Sort();

	// The second pass reads the same position snapshot for every neighbor.
	Query.ForEachEntityChunk(Context, [this, Dt](FMassExecutionContext& Chunk)
	{
		const auto Transforms = Chunk.GetMutableFragmentView<FTransformFragment>();
		const auto Steering = Chunk.GetMutableFragmentView<FGam3CrowdSteeringFragment>();
		for (int32 Index = 0; Index < Chunk.GetNumEntities(); ++Index)
		{
			FTransform& Transform = Transforms[Index].GetMutableTransform();
			FGam3CrowdSteeringFragment& Steer = Steering[Index];
			const FVector At = Transform.GetLocation();
			const Gam3Crowd::FAgent Agent { Chunk.GetEntity(Index).AsNumber(), { At.X, At.Y } };
			const Gam3Crowd::FSettings Settings { Steer.MaxSpeed, Steer.SlowRadius, Steer.SeparationRadius, Steer.SeparationSpeed };
			const auto Speed = Gam3Crowd::Velocity(Grid, Agent, { Steer.Goal.X, Steer.Goal.Y }, Settings, Dt);
			Steer.Velocity = FVector2D(Speed.X, Speed.Y);
			Transform.AddToTranslation(FVector(Speed.X * Dt, Speed.Y * Dt, 0));
		}
	});
}
