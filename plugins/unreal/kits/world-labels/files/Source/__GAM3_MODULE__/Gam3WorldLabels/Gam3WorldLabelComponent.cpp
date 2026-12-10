#include "Gam3WorldLabelComponent.h"

#include "Engine/GameViewportClient.h"
#include "Engine/LocalPlayer.h"
#include "Engine/World.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"
#include "Kismet/GameplayStatics.h"
#include "Math/RotationMatrix.h"
#include "SceneView.h"

UGam3WorldLabelComponent::UGam3WorldLabelComponent()
{
    PrimaryComponentTick.bCanEverTick = true;
    PrimaryComponentTick.bAllowTickOnDedicatedServer = false;
    PrimaryComponentTick.TickGroup = TG_PostUpdateWork;
    SetMobility(EComponentMobility::Movable);
    SetAbsolute(false, true, true);
    SetHorizontalAlignment(EHTA_Center);
    SetVerticalAlignment(EVRTA_TextBottom);
    SetCollisionEnabled(ECollisionEnabled::NoCollision);
    SetCastShadow(false);
    SetHiddenInGame(true);
}

void UGam3WorldLabelComponent::TickComponent(
    float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* TickFunction)
{
    Super::TickComponent(DeltaTime, TickType, TickFunction);
    if (!GetVisibleFlag() || Text.IsEmpty())
    {
        SetHiddenInGame(true);
        return;
    }

    const APlayerController* Player = UGameplayStatics::GetPlayerController(GetWorld(), 0);
    const ULocalPlayer* LocalPlayer = Player ? Player->GetLocalPlayer() : nullptr;
    const UGameViewportClient* Viewport = LocalPlayer ? LocalPlayer->ViewportClient.Get() : nullptr;
    FSceneViewProjectionData View;
    const bool bVisible = Viewport && Viewport->Viewport &&
        LocalPlayer->GetProjectionData(Viewport->Viewport, View) && UpdateForView(*Player, View);
    SetHiddenInGame(!bVisible);
}

bool UGam3WorldLabelComponent::UpdateForView(const APlayerController& Player, const FSceneViewProjectionData& View)
{
    const FVector Anchor = GetComponentLocation();
    const FVector Forward = View.ViewRotationMatrix.GetColumn(2);
    const FVector Up = View.ViewRotationMatrix.GetColumn(1);
    const FVector Offset = Anchor - View.ViewOrigin;
    if (FVector::DotProduct(Offset, Forward) <= 0.0 ||
        (MaxViewDistance > 0.0f && Offset.SizeSquared() > FMath::Square(static_cast<double>(MaxViewDistance))))
    {
        return false;
    }

    if (bCheckLineOfSight)
    {
        FCollisionQueryParams Query(SCENE_QUERY_STAT(Gam3WorldLabel), false, GetOwner());
        if (const APawn* ViewingPawn = Player.GetPawn())
        {
            Query.AddIgnoredActor(ViewingPawn);
        }
        if (GetWorld()->LineTraceTestByChannel(View.ViewOrigin, Anchor, ECC_Visibility, Query))
        {
            return false;
        }
    }

    double Scale = 1.0;
    if (TargetPixelHeight > 0.0f)
    {
        const FMatrix ViewProjection = View.ComputeViewProjectionMatrix();
        const FIntRect& ViewRect = View.GetConstrainedViewRect();
        FVector2D AnchorPixels;
        FVector2D UpPixels;
        if (ViewRect.IsEmpty() ||
            !FSceneView::ProjectWorldToScreen(Anchor, ViewRect, ViewProjection, AnchorPixels) ||
            !FSceneView::ProjectWorldToScreen(Anchor + Up, ViewRect, ViewProjection, UpPixels))
        {
            return false;
        }
        const double PixelHeight = FVector2D::Distance(AnchorPixels, UpPixels) * WorldSize * FMath::Abs(YScale);
        if (!FMath::IsFinite(PixelHeight) || PixelHeight <= UE_SMALL_NUMBER)
        {
            return false;
        }
        const double MinScale = FMath::Max(0.01, static_cast<double>(MinSizeMultiplier));
        const double MaxScale = FMath::Max(MinScale, static_cast<double>(MaxSizeMultiplier));
        Scale = FMath::Clamp(TargetPixelHeight / PixelHeight, MinScale, MaxScale);
    }

    // TextRender's face is local +X. Align the whole text plane with the view plane.
    SetWorldRotation(FRotationMatrix::MakeFromXZ(-Forward, Up).ToQuat());
    SetWorldScale3D(FVector(Scale));
    return true;
}
