#include "Gam3MovementFixture.h"

#include "Components/BoxComponent.h"
#include "Components/CapsuleComponent.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerStart.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "UObject/Package.h"

namespace
{
// Chaos and CharacterMovement pull a blocking sweep slightly away from contact. These are centimetres.
constexpr double ContactTolerance = 2.;
constexpr double PenetrationTolerance = .25;
constexpr double ClearGap = 5.;
const FName FixtureTag(TEXT("Gam3MovementFixture"));

FKey ReadKey(const TCHAR* Cmd, const TCHAR* Option, const FKey& Fallback = FKey())
{
	FString Name;
	return FParse::Value(Cmd, Option, Name) ? FKey(FName(*Name)) : Fallback;
}
}

void UGam3MovementFixture::Build()
{
	const TCHAR* Cmd = FCommandLine::Get();
	FString Run, Case;
	FParse::Value(Cmd, TEXT("Gam3Test="), Run);
	FParse::Value(Cmd, TEXT("Gam3MovementCase="), Case);
	if (!Run.Equals(GetTestName(), ESearchCase::IgnoreCase))
	{
		CheckAtStart(TEXT("fixture_setup"), TEXT("launch this fixture alone using ue_movement.mjs"));
		return;
	}
	if (Case != TEXT("slope-low") && Case != TEXT("slope-high") && Case != TEXT("thin-wall") && Case != TEXT("thin-wall-control")
		&& Case != TEXT("ground-feel") && Case != TEXT("air-control"))
	{
		CheckAtStart(TEXT("fixture_setup"), TEXT("select a fixture case using ue_movement.mjs"));
		return;
	}

	FString Why;
	if (!Prepare(Why))
	{
		CheckAtStart(TEXT("fixture_setup"), Why);
		return;
	}

	if (Case == TEXT("slope-low") || Case == TEXT("slope-high")) BuildSlope(Case == TEXT("slope-low"));
	else if (Case == TEXT("ground-feel")) BuildGroundFeel();
	else if (Case == TEXT("air-control")) BuildAirControl();
	else BuildWall(Case == TEXT("thin-wall-control"));
}

bool UGam3MovementFixture::Prepare(FString& Why)
{
	const TCHAR* Cmd = FCommandLine::Get();
	FString Map;
	if (!FParse::Value(Cmd, TEXT("Gam3MovementMap="), Map) || World()->GetOutermost()->GetName() != Map)
	{
		Why = TEXT("the active map must be the dedicated fixture map passed to ue_movement.mjs");
		return false;
	}
	int32 Starts = 0;
	bool bTaggedStart = false;
	for (TActorIterator<APlayerStart> It(World()); It; ++It)
	{
		++Starts;
		if (It->PlayerStartTag == FixtureTag) bTaggedStart = true;
	}
	if (Starts != 1 || !bTaggedStart)
	{
		Why = TEXT("the fixture map needs exactly one PlayerStart with PlayerStartTag=Gam3MovementFixture");
		return false;
	}

	ACharacter* Player = Cast<ACharacter>(Pawn());
	UCharacterMovementComponent* Movement = Player ? Player->GetCharacterMovement() : nullptr;
	UCapsuleComponent* Capsule = Player ? Player->GetCapsuleComponent() : nullptr;
	if (!Movement || !Capsule || Player->GetRootComponent() != Capsule || Movement->UpdatedComponent != Capsule
		|| !Movement->GetGravityDirection().Equals(-FVector::UpVector) || !Movement->IsMovingOnGround()
		|| !Capsule->GetUpVector().Equals(FVector::UpVector) || !Player->GetVelocity().IsNearlyZero(1.))
	{
		Why = TEXT("use a stationary, grounded project ACharacter with an upright root capsule and CharacterMovement");
		return false;
	}

	Forward = ReadKey(Cmd, TEXT("Gam3MovementKey="), EKeys::W);
	Boost = ReadKey(Cmd, TEXT("Gam3MovementBoost="));
	FString BoostName;
	if (!Forward.IsValid() || (FParse::Value(Cmd, TEXT("Gam3MovementBoost="), BoostName) && (!Boost.IsValid() || Boost == Forward)))
	{
		Why = TEXT("bind a valid forward key and, for fast wall runs, a distinct boost key");
		return false;
	}
	FParse::Value(Cmd, TEXT("Gam3MovementFrames="), DriveFrames);
	FParse::Value(Cmd, TEXT("Gam3MovementWarmup="), WarmupFrames);
	FParse::Value(Cmd, TEXT("Gam3MovementThickness="), WallThickness);
	bStrictSpeed = FParse::Param(Cmd, TEXT("Gam3MovementRequireTunnelSpeed"));
	if (DriveFrames < 1 || DriveFrames > 1800 || WarmupFrames < 1 || WarmupFrames > 600
		|| !FMath::IsFinite(WallThickness) || WallThickness < 1.f || WallThickness > 20.f)
	{
		Why = TEXT("frames must be 1-1800, warmup 1-600 and wall thickness 1-20 cm");
		return false;
	}

	Character = Player;
	Start = Capsule->GetComponentLocation();
	MaxX = Start.X;
	MaxGroundedObstacleX = Start.X;
	Radius = Capsule->GetScaledCapsuleRadius();
	HalfHeight = Capsule->GetScaledCapsuleHalfHeight();
	FHitResult Hit;
	const bool bFloorHit = World()->LineTraceSingleByChannel(Hit, Start,
		Start - FVector::UpVector * (HalfHeight + 10.), Capsule->GetCollisionObjectType(),
		FCollisionQueryParams(TEXT("Gam3MovementFloor"), false, Player),
		FCollisionResponseParams(Capsule->GetCollisionResponseToChannels()));
	if (!bFloorHit || !Hit.GetComponent() || Hit.ImpactNormal.Z < .999 || Hit.bStartPenetrating)
	{
		Why = TEXT("place the project character on a flat blocking floor in the fixture map");
		return false;
	}
	Floor = Hit.GetComponent();
	GroundZ = Hit.ImpactPoint.Z;
	return true;
}

UBoxComponent* UGam3MovementFixture::AddBox(FVector Center, FVector Extent, FRotator Rotation)
{
	if (!Floor.IsValid()) return nullptr;
	FActorSpawnParameters Params;
	Params.ObjectFlags |= RF_Transient;
	AActor* Actor = World()->SpawnActor<AActor>(Params);
	if (!Actor) return nullptr;

	UBoxComponent* Box = NewObject<UBoxComponent>(Actor, NAME_None, RF_Transient);
	Actor->SetRootComponent(Box);
	Actor->AddInstanceComponent(Box);
	Box->SetBoxExtent(Extent, false);
	Box->SetCollisionObjectType(Floor->GetCollisionObjectType());
	Box->SetCollisionResponseToChannels(Floor->GetCollisionResponseToChannels());
	Box->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	Box->SetGenerateOverlapEvents(false);
	Box->SetCanEverAffectNavigation(false);
	Box->SetWorldLocationAndRotation(Center, Rotation);
	Box->RegisterComponent();
	return Box;
}

bool UGam3MovementFixture::Sweep(FHitResult& Hit, FVector From, FVector To) const
{
	if (!Character.IsValid()) return false;
	const UCapsuleComponent* Capsule = Character->GetCapsuleComponent();
	return World()->SweepSingleByChannel(Hit, From, To, Capsule->GetComponentQuat(), Capsule->GetCollisionObjectType(),
		Capsule->GetCollisionShape(), FCollisionQueryParams(TEXT("Gam3MovementSweep"), false, Character.Get()),
		FCollisionResponseParams(Capsule->GetCollisionResponseToChannels()));
}

void UGam3MovementFixture::BuildSlope(bool bWalkable)
{
	const TCHAR* Cmd = FCommandLine::Get();
	const UCharacterMovementComponent* Movement = Character->GetCharacterMovement();
	SlopeLimit = Movement->GetWalkableFloorAngle();
	FParse::Value(Cmd, TEXT("Gam3MovementSlope="), SlopeLimit);
	FParse::Value(Cmd, TEXT("Gam3MovementAngleMargin="), AngleMargin);
	if (!FMath::IsFinite(SlopeLimit) || !FMath::IsFinite(AngleMargin) || AngleMargin < .25f
		|| SlopeLimit - AngleMargin <= 0. || SlopeLimit + AngleMargin >= 89.)
	{
		CheckAtStart(TEXT("fixture_setup"), TEXT("set a slope limit and margin giving two angles between 0 and 89 degrees"));
		return;
	}
	const double Angle = SlopeLimit + (bWalkable ? -AngleMargin : AngleMargin);
	const double Radians = FMath::DegreesToRadians(Angle);
	const double HalfRun = FMath::Max(350., Radius * 8.);
	const double HalfDepth = 25.;
	const double ToeX = Start.X + FMath::Max(200., Radius * 4.);
	const FVector Toe(ToeX, Start.Y, GroundZ);
	const FVector Along(FMath::Cos(Radians), 0., FMath::Sin(Radians));
	const FVector Normal(-Along.Z, 0., Along.X);
	const FVector Probe = Toe + Along * HalfRun;
	const double HalfWidth = FMath::Max(200., Radius * 4.);

	Step(TEXT("create ramp and query its face"), [this, HalfRun, HalfDepth, HalfWidth, Angle, Probe, Normal, bWalkable]
	{
		FVector Position;
		if (!ReadPosition(Position))
		{
			Fail(TEXT("fixture_setup"), TEXT("the project pawn changed before the ramp was created"));
			return;
		}
		Obstacle = AddBox(Probe - Normal * HalfDepth, FVector(HalfRun, HalfWidth, HalfDepth), FRotator(Angle, 0., 0.));
		const UCapsuleComponent* Capsule = Character->GetCapsuleComponent();
		const UCharacterMovementComponent* Movement = Character->GetCharacterMovement();
		FHitResult Hit;
		const bool bHit = World()->LineTraceSingleByChannel(Hit, Probe + FVector::UpVector * 100., Probe - FVector::UpVector * 5.,
			Capsule->GetCollisionObjectType(), FCollisionQueryParams(TEXT("Gam3MovementRamp"), false, Character.Get()),
			FCollisionResponseParams(Capsule->GetCollisionResponseToChannels()));
		const double ActualAngle = FMath::RadiansToDegrees(FMath::Acos(FMath::Clamp(Hit.ImpactNormal.Z, -1., 1.)));
		const bool bCorrectFace = Obstacle.IsValid() && bHit && Hit.GetComponent() == Obstacle.Get()
			&& FMath::Abs(ActualAngle - Angle) < .1;
		UE_LOG(LogTemp, Display, TEXT("GAM3MOVEMENT: slope design_deg=%.2f pawn_deg=%.2f target_deg=%.2f measured_deg=%.2f"),
			SlopeLimit, Movement->GetWalkableFloorAngle(), Angle, ActualAngle);
		if (!bCorrectFace) Fail(TEXT("ramp_geometry"), TEXT("the pawn's collision query did not hit the expected ramp face"));
		else if (Movement->IsWalkable(Hit) != bWalkable)
			Fail(TEXT("slope_boundary"), TEXT("the project's walkability query classified the ramp on the wrong side of its slope limit"));
	});

	Step(TEXT("press mapped forward key"), [this] { StartInput(); });
	Drive(DriveFrames);
	Step(TEXT("release mapped forward key"), [this] { StopInput(); });
	Check(TEXT("ramp_approach"), [this, ToeX, HalfWidth]
	{
		return bSamePawn && MaxX >= ToeX - Radius - ContactTolerance && LateralDrift <= HalfWidth - Radius;
	}, TEXT("the starting pawn never reached the ramp along +X inside its lane"));
	Check(bWalkable ? TEXT("climbed_walkable_ramp") : TEXT("rejected_steep_ramp"), [this, Probe, bWalkable]
	{
		return bWalkable ? (MaxGroundedObstacleX >= Probe.X) : (!bOnObstacle && MaxX < Probe.X);
	}, TEXT("observed grounding or forward progress disagreed with the expected walkability"));
	Step(TEXT("log ramp travel"), [this, ToeX]
	{
		UE_LOG(LogTemp, Display, TEXT("GAM3MOVEMENT: slope max_past_toe_cm=%.2f lateral_drift_cm=%.2f grounded_on_ramp=%d"),
			MaxX - ToeX, LateralDrift, bOnObstacle ? 1 : 0);
	});
}

void UGam3MovementFixture::BuildWall(bool bControl)
{
	Step(TEXT("press mapped forward and optional boost"), [this] { StartInput(); });
	Drive(WarmupFrames);
	Step(TEXT("sample unobstructed movement"), [this] { bSamePawn &= ReadPosition(BeforeWall); });
	WaitFrames(0);
	Step(TEXT("place thin wall on the approach"), [this, bControl]
	{
		bSamePawn &= ReadPosition(AtWallSetup);
		const double Advance = AtWallSetup.X - BeforeWall.X;
		const double Needed = 2. * Radius + WallThickness + 2. * ClearGap;
		bFastEnough = bSamePawn && Advance >= Needed;
		const double CenterX = AtWallSetup.X + FMath::Max(Advance * .5, Radius + WallThickness * .5 + ClearGap);
		WallNear = CenterX - WallThickness * .5;
		WallFar = CenterX + WallThickness * .5;
		UE_LOG(LogTemp, Display, TEXT("GAM3MOVEMENT: wall free_step_cm=%.2f needed_cm=%.2f near_x=%.2f far_x=%.2f radius_cm=%.2f"),
			Advance, Needed, WallNear, WallFar, Radius);
		if (!bSamePawn || Advance <= ContactTolerance || LateralDrift > Radius)
		{
			Fail(TEXT("wall_approach"), TEXT("the starting pawn must move along +X on the flat run-up"));
			return;
		}
		if (bControl) return;

		const double HalfWallHeight = FMath::Max(150., 2. * HalfHeight + Character->GetCharacterMovement()->MaxStepHeight);
		Obstacle = AddBox(FVector(CenterX, AtWallSetup.Y, GroundZ + HalfWallHeight - 10.),
			FVector(WallThickness * .5, FMath::Max(250., Radius * 6.), HalfWallHeight), FRotator::ZeroRotator);
		const FVector End(WallFar + Radius + ClearGap, AtWallSetup.Y, AtWallSetup.Z);
		FHitResult Hit;
		bNativeSweep = Sweep(Hit, AtWallSetup, End) && Obstacle.IsValid() && Hit.GetComponent() == Obstacle.Get()
			&& !Hit.bStartPenetrating && Hit.Time > 0. && Hit.Time < 1.
			&& Hit.ImpactNormal.X < -.99 && FMath::Abs(Hit.ImpactPoint.X - WallNear) <= ContactTolerance;
		UE_LOG(LogTemp, Display, TEXT("GAM3MOVEMENT: wall sweep_t=%.4f impact_relative_cm=%.2f normal_x=%.3f"),
			Hit.Time, Hit.ImpactPoint.X - WallNear, Hit.ImpactNormal.X);
	});
	WaitFrames(0);
	Step(TEXT("observe first frame at the wall"), [this]
	{
		bSamePawn &= ReadPosition(AfterOneFrame);
		Sample();
		UE_LOG(LogTemp, Display, TEXT("GAM3MOVEMENT: wall first_frame_leading_from_near_cm=%.2f trailing_from_far_cm=%.2f"),
			AfterOneFrame.X + Radius - WallNear, AfterOneFrame.X - Radius - WallFar);
	});
	if (bControl)
	{
		Step(TEXT("release mapped input"), [this] { StopInput(); });
		Check(TEXT("unobstructed_full_crossing_in_one_frame"), [this]
		{
			return bSamePawn && bFastEnough && AfterOneFrame.X - Radius >= WallFar + ClearGap
				&& FMath::Abs(AfterOneFrame.Y - AtWallSetup.Y) <= Radius
				&& FMath::Abs(AfterOneFrame.Z - AtWallSetup.Z) <= ContactTolerance;
		}, TEXT("the free movement must carry the entire capsule past the wall in one fixed frame; adjust boost and warmup"));
		return;
	}
	Check(TEXT("thin_wall_native_sweep"), [this] { return bNativeSweep; },
		TEXT("a sweep of the project capsule between clear endpoints missed the leading wall face"));
	if (bStrictSpeed)
	{
		Check(TEXT("high_speed_blocked_in_one_frame"), [this]
		{
			const double Leading = AfterOneFrame.X + Radius - WallNear;
			return bSamePawn && bFastEnough && Leading >= -ContactTolerance && Leading <= PenetrationTolerance;
		}, TEXT("the high-speed approach did not stop the capsule at the leading face on the first frame"));
	}
	Drive(DriveFrames);
	Step(TEXT("release mapped input"), [this] { StopInput(); });
	Step(TEXT("log maximum wall travel"), [this]
	{
		UE_LOG(LogTemp, Display, TEXT("GAM3MOVEMENT: wall max_leading_from_near_cm=%.2f"), MaxX + Radius - WallNear);
	});
	Check(TEXT("thin_wall_stops_real_input"), [this]
	{
		const double Leading = MaxX + Radius - WallNear;
		return bSamePawn && Obstacle.IsValid() && Leading >= -ContactTolerance && Leading <= PenetrationTolerance;
	}, TEXT("the real pawn did not reach the leading face, or crossed it under sustained input"));
}

void UGam3MovementFixture::Drive(int32 Frames)
{
	for (int32 Index = 0; Index < Frames; ++Index)
	{
		// The runner's WaitFrames advances when its counter exceeds the argument. Zero samples the very next frame.
		WaitFrames(0);
		Step(TEXT("sample projected capsule travel"), [this] { Sample(); });
	}
}

void UGam3MovementFixture::StartInput()
{
	Hold(Forward);
	if (Boost.IsValid()) Hold(Boost);
}

void UGam3MovementFixture::StopInput()
{
	Release(Forward);
	if (Boost.IsValid()) Release(Boost);
}

bool UGam3MovementFixture::ReadPosition(FVector& Position) const
{
	if (!Character.IsValid() || Character.Get() != Pawn()) return false;
	Position = Character->GetCapsuleComponent()->GetComponentLocation();
	return !Position.ContainsNaN();
}

void UGam3MovementFixture::Sample()
{
	FVector Position;
	if (!ReadPosition(Position))
	{
		bSamePawn = false;
		return;
	}
	MaxX = FMath::Max(MaxX, Position.X);
	LateralDrift = FMath::Max(LateralDrift, FMath::Abs(Position.Y - Start.Y));
	const UCharacterMovementComponent* Movement = Character->GetCharacterMovement();
	if (Obstacle.IsValid() && Movement->IsMovingOnGround() && Movement->CurrentFloor.HitResult.GetComponent() == Obstacle.Get())
	{
		bOnObstacle = true;
		MaxGroundedObstacleX = FMath::Max(MaxGroundedObstacleX, Position.X);
	}
}

void UGam3MovementFixture::CheckAtStart(const TCHAR* Name, const FString& Why)
{
	Check(Name, [] { return false; }, *Why);
}
