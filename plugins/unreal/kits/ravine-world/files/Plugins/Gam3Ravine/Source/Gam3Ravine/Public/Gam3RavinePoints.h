#pragma once

#include "CoreMinimal.h"
#include "PCGSettings.h"
#include "Gam3RavinePoints.generated.h"

class UStaticMesh;
class UGam3RavinePalette;

// Emits world-space points from one owned cell. Connect the native Static Mesh Spawner to its output.
UCLASS(ClassGroup=(Procedural))
class GAM3RAVINE_API UGam3RavinePointsSettings : public UPCGSettings
{
    GENERATED_BODY()

public:
    UPROPERTY(EditAnywhere, Category="Ravine")
    FString WorldDirectory = TEXT("RavineWorld");

    // Use the execution cell's 2D bounds when it is aligned to one pack cell.
    UPROPERTY(EditAnywhere, Category="Ravine")
    bool bUseExecutionCell = true;

    UPROPERTY(EditAnywhere, Category="Ravine", meta=(EditCondition="!bUseExecutionCell"))
    FIntPoint Cell = FIntPoint::ZeroValue;

    // Emit only the slot-6 canopy crowns from the medium payload.
    UPROPERTY(EditAnywhere, Category="Ravine")
    bool bCanopyProxy = false;

    // Read all placed layers from the medium payload when the canopy-only mode is disabled.
    UPROPERTY(EditAnywhere, Category="Ravine", meta=(EditCondition="!bCanopyProxy"))
    bool bAllMediumPlacements = false;

    UPROPERTY(EditAnywhere, Category="Ravine")
    TObjectPtr<UGam3RavinePalette> AuthoredPalette;

    // Assign the seven production meshes in the order declared by the pack.
    UPROPERTY(EditAnywhere, Category="Ravine")
    TArray<TSoftObjectPtr<UStaticMesh>> MeshPalette;

    // Increment after replacing a pack in place if its filesystem timestamp was preserved.
    UPROPERTY(EditAnywhere, Category="Ravine")
    int32 PackRevision = 0;

    UGam3RavinePointsSettings();
#if WITH_EDITOR
    virtual FName GetDefaultNodeName() const override { return TEXT("Gam3RavinePoints"); }
    virtual FText GetDefaultNodeTitle() const override { return NSLOCTEXT("Gam3Ravine","NodeTitle","Ravine Cell Points"); }
    virtual EPCGSettingsType GetType() const override { return EPCGSettingsType::Spatial; }
#endif
protected:
    virtual TArray<FPCGPinProperties> InputPinProperties() const override { return {}; }
    virtual TArray<FPCGPinProperties> OutputPinProperties() const override { return DefaultPointOutputPinProperties(); }
    virtual FPCGElementPtr CreateElement() const override;
};
