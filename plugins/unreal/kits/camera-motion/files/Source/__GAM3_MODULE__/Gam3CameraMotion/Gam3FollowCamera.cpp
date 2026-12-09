#include "Gam3FollowCamera.h"

#include "Camera/CameraComponent.h"
#include "Camera/PlayerCameraManager.h"
#include "Engine/GameViewportClient.h"
#include "Engine/LocalPlayer.h"
#include "GameFramework/PlayerController.h"
#include "Gam3CameraMotionMath.h"
#include "Kismet/GameplayStatics.h"

namespace
{
using Gam3CameraMotion::CameraSpace;

CameraSpace ToCameraSpace(const FVector& Offset, const FRotator& Rotation)
{
    const FVector Local = Rotation.UnrotateVector(Offset);
    return {Local.X, Local.Y, Local.Z};
}

FVector ToWorldSpace(CameraSpace Offset, const FRotator& Rotation)
{
    return Rotation.RotateVector(FVector(Offset.Forward, Offset.Right, Offset.Up));
}
}

AGam3FollowCamera::AGam3FollowCamera()
{
    PrimaryActorTick.bCanEverTick = true;
    PrimaryActorTick.TickGroup = TG_PostPhysics;
}

void AGam3FollowCamera::BeginPlay()
{
    Super::BeginPlay();

    UCameraComponent* Camera = GetCameraComponent();
    Camera->SetProjectionMode(ECameraProjectionMode::Perspective);
    Camera->SetConstraintAspectRatio(false);
    Camera->bOverrideAspectRatioAxisConstraint = true;
    Camera->SetAspectRatioAxisConstraint(AspectRatio_MaintainYFOV);
    Camera->SetAspectRatio(static_cast<float>(Gam3CameraMotion::ReferenceAspect));
    Camera->SetFieldOfView(static_cast<float>(Gam3CameraMotion::HorizontalFovDegrees(VerticalFov, Gam3CameraMotion::ReferenceAspect)));
    ResetFollow();
}

void AGam3FollowCamera::SetFollowTarget(AActor* NewTarget)
{
    FollowTarget = NewTarget != this && IsValid(NewTarget) ? NewTarget : nullptr;
    ResetFollow();
}

void AGam3FollowCamera::ClearMotion()
{
    bHasSample = false;
    FilteredVelocity = FVector::ZeroVector;
    ShakeElapsed = 0.0;
    ShakeDuration = 0.0;
}

void AGam3FollowCamera::ResetFollow()
{
    using namespace Gam3CameraMotion;

    const bool bHadSample = bHasSample;
    ClearMotion();
    if (!IsValid(FollowTarget.Get()) || FollowTarget == this)
    {
        if (bHadSample)
        {
            ApplyPose();
        }
        return;
    }

    LastTargetLocation = FollowTarget->GetActorLocation();
    Focus = LastTargetLocation + TargetOffset;
    ViewRotation = FRotator(FMath::Clamp(Pitch, -89.f, 89.f), FRotator::NormalizeAxis(Yaw), 0);
    const APlayerController* Player = ViewportPlayer();
    const Frustum View = MakeFrustum(VerticalFov, ViewportAspect(Player));
    const double DistanceForView = FMath::Max(1.f, Distance);
    const FrameAxis Horizontal = ClampFrameAxis({ScreenCenter.X, DeadZone.X});
    const FrameAxis Vertical = ClampFrameAxis({ScreenCenter.Y, DeadZone.Y});
    Focus += ToWorldSpace(FramingShift({}, DistanceForView, View,
        {Horizontal.Center, 0.0}, {Vertical.Center, 0.0}, 1.0), ViewRotation);
    bHasSample = true;
    ApplyPose();

    if (Player && Player->GetViewTarget() == this && Player->PlayerCameraManager)
    {
        Player->PlayerCameraManager->SetGameCameraCutThisFrame();
    }
}

void AGam3FollowCamera::PlayShake(float Strength, float DurationSeconds, int32 Seed)
{
    if (Strength > 0.f && DurationSeconds > 0.f && FMath::IsFinite(DurationSeconds)
        && bHasSample && ShakeElapsed >= ShakeDuration)
    {
        ShakeStrength = FMath::Min(Strength, 1.f);
        ShakeElapsed = 0.0;
        ShakeDuration = DurationSeconds;
        ShakeSeed = Seed;
    }
}

void AGam3FollowCamera::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    using namespace Gam3CameraMotion;

    if (!IsValid(FollowTarget.Get()) || FollowTarget == this)
    {
        if (bHasSample)
        {
            ResetFollow();
        }
        return;
    }

    const FVector TargetLocation = FollowTarget->GetActorLocation();
    const FVector Travel = TargetLocation - LastTargetLocation;
    if (!bHasSample || IsTeleport(Travel.SizeSquared(), TeleportDistance))
    {
        ResetFollow();
        return;
    }
    if (DeltaSeconds <= 0.f)
    {
        return;
    }

    LastTargetLocation = TargetLocation;
    const double RotationAlpha = DampingAlpha(RotationHalfLife, DeltaSeconds);
    ViewRotation.Pitch = FMath::Lerp(ViewRotation.Pitch, static_cast<double>(FMath::Clamp(Pitch, -89.f, 89.f)), RotationAlpha);
    ViewRotation.Yaw = DampAngleDegrees(ViewRotation.Yaw, Yaw, RotationAlpha);

    const double LeadAlpha = DampingAlpha(LookAheadHalfLife, DeltaSeconds);
    FilteredVelocity = FMath::Lerp(FilteredVelocity, Travel / DeltaSeconds, LeadAlpha);
    const CameraSpace LeadOffset = ToCameraSpace(FilteredVelocity * FMath::Max(0.f, LookAheadSeconds), ViewRotation);
    const FVector2D Lead = FVector2D(LeadOffset.Right, LeadOffset.Up).GetClampedToMaxSize(FMath::Max(0.f, MaxLookAheadDistance));

    const Frustum View = MakeFrustum(VerticalFov, ViewportAspect(ViewportPlayer()));
    const double Alpha = DampingAlpha(PositionHalfLife, DeltaSeconds);
    CameraSpace Offset = ToCameraSpace(TargetLocation + TargetOffset - Focus, ViewRotation);
    Offset.Right += Lead.X;
    Offset.Up += Lead.Y;
    Focus += ToWorldSpace(FramingShift(Offset, FMath::Max(1.f, Distance), View,
        {ScreenCenter.X, DeadZone.X}, {ScreenCenter.Y, DeadZone.Y}, Alpha), ViewRotation);

    ShakeElapsed = FMath::Min(ShakeElapsed + DeltaSeconds, ShakeDuration);
    ApplyPose();
}

APlayerController* AGam3FollowCamera::ViewportPlayer() const
{
    const int32 AutoIndex = GetAutoActivatePlayerIndex();
    return UGameplayStatics::GetPlayerController(this, AutoIndex == INDEX_NONE ? ViewportPlayerIndex : AutoIndex);
}

double AGam3FollowCamera::ViewportAspect(const APlayerController* Player) const
{
    const ULocalPlayer* LocalPlayer = Player ? Player->GetLocalPlayer() : nullptr;
    if (LocalPlayer && LocalPlayer->ViewportClient)
    {
        FVector2D Size = FVector2D::ZeroVector;
        LocalPlayer->ViewportClient->GetViewportSize(Size);
        const double Width = Size.X * LocalPlayer->Size.X;
        const double Height = Size.Y * LocalPlayer->Size.Y;
        if (Width > 0.0 && Height > 0.0)
        {
            return Width / Height;
        }
    }

    return Gam3CameraMotion::ReferenceAspect;
}

void AGam3FollowCamera::ApplyPose()
{
    using namespace Gam3CameraMotion;

    const ShakeOffset Shake = SampleShake(ShakeElapsed, ShakeDuration, static_cast<std::uint32_t>(ShakeSeed));
    const double LocationScale = FMath::Max(0.f, ShakeLocationAmplitude) * ShakeStrength;
    const double AngleScale = FMath::Max(0.f, ShakeAngleAmplitude) * ShakeStrength;
    const FVector Location = Focus + ToWorldSpace(
        {-FMath::Max(1.f, Distance), Shake.Right * LocationScale, Shake.Up * LocationScale}, ViewRotation);
    const FRotator Rotation(ViewRotation.Pitch + Shake.Pitch * AngleScale, ViewRotation.Yaw + Shake.Yaw * AngleScale, 0);
    SetActorLocationAndRotation(Location, Rotation, false, nullptr, ETeleportType::TeleportPhysics);
    GetCameraComponent()->SetFieldOfView(static_cast<float>(HorizontalFovDegrees(VerticalFov, ReferenceAspect)));
}
