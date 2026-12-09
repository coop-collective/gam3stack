#pragma once

#include "CoreMinimal.h"
#include "Camera/CameraActor.h"
#include "Gam3FollowCamera.generated.h"

class APlayerController;

/** Perspective follow camera for one target, with a fixed or externally driven heading. */
UCLASS()
class AGam3FollowCamera : public ACameraActor
{
    GENERATED_BODY()

public:
    AGam3FollowCamera();

    // Assign or clear the follow target. A new target starts centred, with clean motion state.
    void SetFollowTarget(AActor* NewTarget);
    // Call after a portal, respawn or camera cut to snap to the current target immediately.
    void ResetFollow();
    // Started and sampled in game time. Overlapping requests are ignored.
    void PlayShake(float Strength, float DurationSeconds, int32 Seed);

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Framing", meta = (ClampMin = "1", Units = "cm"))
    float Distance = 900.f;

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Framing", meta = (ClampMin = "5", ClampMax = "120", Units = "deg"))
    float VerticalFov = 40.f;

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Framing", meta = (ClampMin = "-89", ClampMax = "89", Units = "deg"))
    float Pitch = -35.f;

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Framing", meta = (Units = "deg"))
    float Yaw = 0.f;

    /** World-space offset from the actor origin, in centimetres. */
    UPROPERTY(EditAnywhere, Category = "Camera Motion|Framing")
    FVector TargetOffset = FVector(0, 0, 50);

    /** Normalized position in the viewport, positive right and up. Edges are at -1 and 1. */
    UPROPERTY(EditAnywhere, Category = "Camera Motion|Framing", meta = (ClampMin = "-1", ClampMax = "1"))
    FVector2D ScreenCenter = FVector2D::ZeroVector;

    /** Fraction of the viewport's width and height in which the camera stays still on that axis. */
    UPROPERTY(EditAnywhere, Category = "Camera Motion|Framing", meta = (ClampMin = "0", ClampMax = "1"))
    FVector2D DeadZone = FVector2D(0.16, 0.12);

    /** Local player whose view supplies the aspect ratio when Auto Activate for Player is disabled. */
    UPROPERTY(EditAnywhere, Category = "Camera Motion|Framing", meta = (ClampMin = "0"))
    int32 ViewportPlayerIndex = 0;

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Smoothing", meta = (ClampMin = "0", Units = "s"))
    float PositionHalfLife = 0.14f;

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Smoothing", meta = (ClampMin = "0", Units = "s"))
    float RotationHalfLife = 0.16f;

    /** Zero disables automatic snaps. Explicit ResetFollow is available for any teleport. */
    UPROPERTY(EditAnywhere, Category = "Camera Motion|Smoothing", meta = (ClampMin = "0", Units = "cm"))
    float TeleportDistance = 1200.f;

    /** Lead in the screen plane by this much travel time. Zero disables look-ahead. */
    UPROPERTY(EditAnywhere, Category = "Camera Motion|Look Ahead", meta = (ClampMin = "0", Units = "s"))
    float LookAheadSeconds = 0.f;

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Look Ahead", meta = (ClampMin = "0", Units = "s"))
    float LookAheadHalfLife = 0.16f;

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Look Ahead", meta = (ClampMin = "0", Units = "cm"))
    float MaxLookAheadDistance = 160.f;

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Shake", meta = (ClampMin = "0", Units = "cm"))
    float ShakeLocationAmplitude = 12.f;

    UPROPERTY(EditAnywhere, Category = "Camera Motion|Shake", meta = (ClampMin = "0", Units = "deg"))
    float ShakeAngleAmplitude = 0.8f;

protected:
    virtual void BeginPlay() override;
    virtual void Tick(float DeltaSeconds) override;

private:
    UPROPERTY(EditInstanceOnly, Category = "Camera Motion|Framing")
    TObjectPtr<AActor> FollowTarget;

    APlayerController* ViewportPlayer() const;
    double ViewportAspect(const APlayerController* Player) const;
    void ApplyPose();
    void ClearMotion();

    bool bHasSample = false;
    FVector Focus = FVector::ZeroVector;
    FVector LastTargetLocation = FVector::ZeroVector;
    FVector FilteredVelocity = FVector::ZeroVector;
    FRotator ViewRotation = FRotator::ZeroRotator;
    double ShakeElapsed = 0.0;
    double ShakeDuration = 0.0;
    float ShakeStrength = 0.f;
    int32 ShakeSeed = 0;
};
