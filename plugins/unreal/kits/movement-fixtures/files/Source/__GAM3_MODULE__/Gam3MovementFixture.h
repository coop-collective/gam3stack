#pragma once

#include "Gam3GameTest.h"
#include "Gam3MovementFixture.generated.h"

class ACharacter;
class UBoxComponent;
class UPrimitiveComponent;

UCLASS()
class UGam3MovementFixture : public UGam3GameTest
{
	GENERATED_BODY()

public:
	bool IncludeInAll() const override { return false; }
	void Build() override;

private:
	bool Prepare(FString& Why);
	void BuildSlope(bool bWalkable);
	void BuildWall(bool bControl);
	void BuildGroundFeel();
	void BuildAirControl();
	void CheckGroundSpeed(const TCHAR* Name, double MinSpeed, double MaxSpeed, double Direction = 1.);
	bool ReadFeel(FVector& Position, FVector& Velocity, bool& bGrounded, bool& bFalling) const;
	void Drive(int32 Frames);
	UBoxComponent* AddBox(FVector Center, FVector Extent, FRotator Rotation);
	bool Sweep(FHitResult& Hit, FVector From, FVector To) const;
	void StartInput();
	void StopInput();
	void Sample();
	void CheckAtStart(const TCHAR* Name, const FString& Why);
	bool ReadPosition(FVector& Position) const;

	TWeakObjectPtr<ACharacter> Character;
	TWeakObjectPtr<UPrimitiveComponent> Floor;
	TWeakObjectPtr<UBoxComponent> Obstacle;
	FKey Forward = EKeys::W;
	FKey Boost;
	FVector Start = FVector::ZeroVector;
	FVector BeforeWall = FVector::ZeroVector;
	FVector AtWallSetup = FVector::ZeroVector;
	FVector AfterOneFrame = FVector::ZeroVector;
	double GroundZ = 0.;
	double Radius = 0.;
	double HalfHeight = 0.;
	double MaxX = 0.;
	double MaxGroundedObstacleX = 0.;
	double LateralDrift = 0.;
	double WallNear = 0.;
	double WallFar = 0.;
	double SlopeLimit = 0.;
	float AngleMargin = 2.f;
	float WallThickness = 4.f;
	int32 DriveFrames = 180;
	int32 WarmupFrames = 45;
	bool bStrictSpeed = false;
	bool bSamePawn = true;
	bool bOnObstacle = false;
	bool bNativeSweep = false;
	bool bFastEnough = false;
	FVector FeelPosition = FVector::ZeroVector;
	FVector FeelVelocity = FVector::ZeroVector;
	double BrakeDistance = 0.;
	double AirStartSpeed = 0.;
	bool bFeelWindowValid = true;
};
