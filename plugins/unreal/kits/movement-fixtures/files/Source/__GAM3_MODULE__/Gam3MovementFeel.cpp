#include "Gam3MovementFixture.h"

#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"

namespace
{
bool FrameCount(const TCHAR* Option, int32& Frames)
{
	return FParse::Value(FCommandLine::Get(), Option, Frames) && Frames >= 1 && Frames <= 600;
}

bool Magnitude(const TCHAR* Option, double& Value)
{
	return FParse::Value(FCommandLine::Get(), Option, Value) && FMath::IsFinite(Value) && Value >= 0. && Value <= 100000.;
}

FKey FeelKey(const TCHAR* Option)
{
	FString Key;
	return FParse::Value(FCommandLine::Get(), Option, Key) ? FKey(FName(*Key)) : FKey();
}
}

bool UGam3MovementFixture::ReadFeel(FVector& Position, FVector& Velocity, bool& bGrounded, bool& bFalling) const
{
	if (!ReadPosition(Position) || !FMath::IsNearlyEqual(World()->GetDeltaSeconds(), 1.f / 30.f, 1.e-5f)) return false;
	const UCharacterMovementComponent* Movement = Character->GetCharacterMovement();
	Velocity = Character->GetVelocity();
	bGrounded = Movement->IsMovingOnGround();
	bFalling = Movement->IsFalling();
	return !Velocity.ContainsNaN();
}

void UGam3MovementFixture::CheckGroundSpeed(const TCHAR* Name, double MinSpeed, double MaxSpeed, double Direction)
{
	Check(Name, [this, Name, MinSpeed, MaxSpeed, Direction]
	{
		FVector Position, Velocity;
		bool bGrounded, bFalling;
		if (!ReadFeel(Position, Velocity, bGrounded, bFalling)) return false;
		const double Speed = Velocity.X * Direction;
		UE_LOG(LogTemp, Display, TEXT("GAM3MOVEMENT: %s expected_speed_cm_s=[%.2f,%.2f] measured=%.2f lateral=%.2f grounded=%d"),
			Name, MinSpeed, MaxSpeed, Speed, Velocity.Y, bGrounded);
		return bGrounded && Speed >= MinSpeed && Speed <= MaxSpeed && FMath::Abs(Velocity.Y) <= 2.;
	}, TEXT("projected speed missed its profile or the pawn left the straight flat lane"));
}

void UGam3MovementFixture::BuildGroundFeel()
{
	int32 AccelerateFrames, CruiseFrames, BrakeFrames, ReverseFrames;
	double AccelerateMin, AccelerateMax, CruiseMin, CruiseMax, BrakeMax, DistanceMax, ReverseMin, ReverseMax;
	const FKey Reverse = FeelKey(TEXT("Gam3FeelReverseKey="));
	if (!Reverse.IsValid() || Reverse == Forward
		|| !FrameCount(TEXT("Gam3FeelAccelerateFrames="), AccelerateFrames)
		|| !FrameCount(TEXT("Gam3FeelCruiseFrames="), CruiseFrames)
		|| !FrameCount(TEXT("Gam3FeelBrakeFrames="), BrakeFrames)
		|| !FrameCount(TEXT("Gam3FeelReverseFrames="), ReverseFrames)
		|| !Magnitude(TEXT("Gam3FeelAccelerateMin="), AccelerateMin)
		|| !Magnitude(TEXT("Gam3FeelAccelerateMax="), AccelerateMax)
		|| !Magnitude(TEXT("Gam3FeelCruiseMin="), CruiseMin)
		|| !Magnitude(TEXT("Gam3FeelCruiseMax="), CruiseMax)
		|| !Magnitude(TEXT("Gam3FeelBrakeMax="), BrakeMax)
		|| !Magnitude(TEXT("Gam3FeelDistanceMax="), DistanceMax)
		|| !Magnitude(TEXT("Gam3FeelReverseMin="), ReverseMin)
		|| !Magnitude(TEXT("Gam3FeelReverseMax="), ReverseMax)
		|| CruiseFrames <= AccelerateFrames || AccelerateMin <= 0. || AccelerateMin > AccelerateMax
		|| AccelerateMax >= CruiseMin || CruiseMin > CruiseMax || BrakeMax >= CruiseMin
		|| ReverseMin <= 0. || ReverseMin > ReverseMax)
	{
		CheckAtStart(TEXT("feel_profile"), TEXT("supply a valid ground profile with explicit acceleration, cruise, braking and reversal bounds"));
		return;
	}

	Step(TEXT("press forward from rest"), [this] { Hold(Forward); });
	WaitFrames(AccelerateFrames - 1);
	CheckGroundSpeed(TEXT("accelerating_at_sample"), AccelerateMin, AccelerateMax);
	WaitFrames(CruiseFrames - AccelerateFrames - 1);
	CheckGroundSpeed(TEXT("cruise_speed"), CruiseMin, CruiseMax);
	Step(TEXT("sample brake start and release forward"), [this]
	{
		bool bGrounded, bFalling;
		bFeelWindowValid = ReadFeel(FeelPosition, FeelVelocity, bGrounded, bFalling) && bGrounded;
		Release(Forward);
	});
	for (int32 Frame = 0; Frame < BrakeFrames; ++Frame)
	{
		WaitFrames(0);
		Step(TEXT("measure one braking frame"), [this]
		{
			FVector Position;
			bool bGrounded, bFalling;
			if (!ReadFeel(Position, FeelVelocity, bGrounded, bFalling) || !bGrounded)
			{
				bFeelWindowValid = false;
				return;
			}
			BrakeDistance += FVector::Dist2D(Position, FeelPosition);
			FeelPosition = Position;
		});
	}
	Check(TEXT("braking_on_release"), [this, BrakeMax, DistanceMax]
	{
		const double Speed = FeelVelocity.Size2D();
		UE_LOG(LogTemp, Display, TEXT("GAM3MOVEMENT: brake speed_cm_s=%.2f max=%.2f travel_cm=%.2f max=%.2f"),
			Speed, BrakeMax, BrakeDistance, DistanceMax);
		return bFeelWindowValid && Speed <= BrakeMax && BrakeDistance <= DistanceMax;
	}, TEXT("the pawn left the ground or exceeded the released-input speed or travel bound"));
	Step(TEXT("press forward again"), [this] { Hold(Forward); });
	WaitFrames(CruiseFrames - 1);
	CheckGroundSpeed(TEXT("reversal_starts_forward"), CruiseMin, CruiseMax);
	Step(TEXT("switch from forward to reverse"), [this, Reverse] { Release(Forward); Hold(Reverse); });
	WaitFrames(ReverseFrames - 1);
	CheckGroundSpeed(TEXT("reversed_at_sample"), ReverseMin, ReverseMax, -1.);
	Step(TEXT("release reverse"), [this, Reverse] { Release(Reverse); });
}

void UGam3MovementFixture::BuildAirControl()
{
	int32 ApproachFrames, TakeoffFrames, SteerFrames;
	double ApproachMin, ApproachMax, SteerMin, SteerMax;
	const FKey Jump = FeelKey(TEXT("Gam3FeelJumpKey="));
	const FKey Right = FeelKey(TEXT("Gam3FeelRightKey="));
	if (!Jump.IsValid() || !Right.IsValid() || Jump == Right || Jump == Forward || Right == Forward
		|| !FrameCount(TEXT("Gam3FeelApproachFrames="), ApproachFrames)
		|| !FrameCount(TEXT("Gam3FeelTakeoffFrames="), TakeoffFrames)
		|| !FrameCount(TEXT("Gam3FeelSteerFrames="), SteerFrames)
		|| !Magnitude(TEXT("Gam3FeelApproachMin="), ApproachMin)
		|| !Magnitude(TEXT("Gam3FeelApproachMax="), ApproachMax)
		|| !Magnitude(TEXT("Gam3FeelSteerMin="), SteerMin)
		|| !Magnitude(TEXT("Gam3FeelSteerMax="), SteerMax)
		|| ApproachMin <= 0. || ApproachMin > ApproachMax || SteerMin <= 2. || SteerMin > SteerMax)
	{
		CheckAtStart(TEXT("feel_profile"), TEXT("supply a valid air profile with explicit takeoff and lateral steering bounds"));
		return;
	}

	Step(TEXT("press forward"), [this] { Hold(Forward); });
	WaitFrames(ApproachFrames - 1);
	CheckGroundSpeed(TEXT("air_control_approach"), ApproachMin, ApproachMax);
	Step(TEXT("press mapped jump"), [this, Jump] { Hold(Jump); });
	WaitFrames(TakeoffFrames - 1);
	Check(TEXT("mapped_jump_took_off"), [this]
	{
		bool bGrounded, bFalling;
		bFeelWindowValid = ReadFeel(FeelPosition, FeelVelocity, bGrounded, bFalling)
			&& bFalling && FeelVelocity.Z > 0. && FMath::Abs(FeelVelocity.Y) <= 2.;
		return bFeelWindowValid;
	}, TEXT("the mapped jump must be rising with negligible lateral speed when steering starts"));
	Step(TEXT("release forward and steer right"), [this, Right]
	{
		AirStartSpeed = FeelVelocity.Y;
		Release(Forward);
		Hold(Right);
	});
	for (int32 Frame = 0; Frame < SteerFrames; ++Frame)
	{
		WaitFrames(0);
		Step(TEXT("observe airborne steer"), [this]
		{
			FVector Position;
			bool bGrounded, bFalling;
			bFeelWindowValid &= ReadFeel(Position, FeelVelocity, bGrounded, bFalling) && bFalling;
		});
	}
	Check(TEXT("lateral_air_control"), [this, SteerMin, SteerMax]
	{
		const double Change = FeelVelocity.Y - AirStartSpeed;
		UE_LOG(LogTemp, Display, TEXT("GAM3MOVEMENT: air lateral_delta_cm_s=%.2f expected=[%.2f,%.2f]"),
			Change, SteerMin, SteerMax);
		return bFeelWindowValid && Change >= SteerMin && Change <= SteerMax;
	}, TEXT("the pawn landed within the steering window or missed its signed air control speed change"));
	Step(TEXT("release steer and jump"), [this, Right, Jump] { Release(Right); Release(Jump); });
}
