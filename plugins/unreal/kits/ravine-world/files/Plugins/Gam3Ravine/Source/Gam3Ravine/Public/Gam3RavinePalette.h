#pragma once

#include "Engine/DataAsset.h"
#include "Gam3RavinePalette.generated.h"

class UMaterialInterface;
class UStaticMesh;

// Both presentation paths reference the same cooked project assets.
UCLASS()
class GAM3RAVINE_API UGam3RavinePalette : public UDataAsset
{
    GENERATED_BODY()
public:
    UPROPERTY(EditAnywhere, Category="Ravine")
    TArray<TObjectPtr<UStaticMesh>> Meshes;

    // Optional ground clump for medium slot 3. A hard reference includes its materials in the cook.
    UPROPERTY(EditAnywhere, Category="Ravine")
    TObjectPtr<UStaticMesh> MediumGroundMesh;

    UStaticMesh* MeshForBand(int32 Slot, bool Medium) const
    {
        if (Medium && Slot == 3 && MediumGroundMesh) return MediumGroundMesh.Get();
        return Meshes.IsValidIndex(Slot) ? Meshes[Slot].Get() : nullptr;
    }

    // Optional asset references in the same seven-slot order. The close tree tier uses slots 0 and 1.
    UPROPERTY(EditAnywhere, Category="Ravine")
    TArray<TObjectPtr<UStaticMesh>> CloseMeshes;

    UPROPERTY(EditAnywhere, Category="Ravine")
    TObjectPtr<UMaterialInterface> TerrainMaterial;
};
