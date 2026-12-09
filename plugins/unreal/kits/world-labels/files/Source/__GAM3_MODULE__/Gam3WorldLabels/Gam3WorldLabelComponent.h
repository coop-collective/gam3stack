#pragma once

#include "Components/TextRenderComponent.h"
#include "Gam3WorldLabelComponent.generated.h"

struct FSceneViewProjectionData;

/** A small, camera-facing text label anchored to an actor in a single-viewport game. */
UCLASS(ClassGroup = (Gam3))
class UGam3WorldLabelComponent : public UTextRenderComponent
{
    GENERATED_BODY()

public:
    UGam3WorldLabelComponent();

    /** Target height of the font's tallest glyph in viewport pixels. Zero keeps the text's world size. */
    UPROPERTY(EditAnywhere, Category = "World Label", meta = (ClampMin = "0"))
    float TargetPixelHeight = 24.0f;

    /** Bounds on the world scale applied to the configured text size. */
    UPROPERTY(EditAnywhere, Category = "World Label", meta = (ClampMin = "0.01", EditCondition = "TargetPixelHeight > 0"))
    float MinSizeMultiplier = 0.25f;

    UPROPERTY(EditAnywhere, Category = "World Label", meta = (ClampMin = "0.01", EditCondition = "TargetPixelHeight > 0"))
    float MaxSizeMultiplier = 8.0f;

    /** Maximum range in centimetres from the view to the label anchor. Zero gives unlimited range. */
    UPROPERTY(EditAnywhere, Category = "World Label", meta = (ClampMin = "0"))
    float MaxViewDistance = 4500.0f;

    /** Hide the entire label if the view-to-anchor visibility trace is blocked. */
    UPROPERTY(EditAnywhere, Category = "World Label")
    bool bCheckLineOfSight = false;

    virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* TickFunction) override;

private:
    bool UpdateForView(const APlayerController& Player, const FSceneViewProjectionData& View);
};
