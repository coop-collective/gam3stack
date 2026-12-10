#pragma once

#include "CoreMinimal.h"
#include "Templates/PimplPtr.h"
#include "GameFramework/Actor.h"
#include "Gam3RavineWorld.generated.h"

class UMaterialInterface;
class UStaticMesh;
class UGam3RavinePalette;
struct FGam3RavineStream;
struct FRavineRouteStatus;
class FRavineRoute;

UCLASS()
class GAM3RAVINE_API AGam3RavineWorld : public AActor
{
    GENERATED_BODY()

public:
    AGam3RavineWorld();
    virtual ~AGam3RavineWorld() override;
    virtual void BeginPlay() override;
    virtual void Tick(float DeltaSeconds) override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;

    // Set during game-world initialization by the opt-in native route launcher.
    void ConfigureAcceptanceRoute(const FString& Path);

    // Use before releasing a local pawn after spawn or teleport.
    bool IsFineTerrainReady(const FVector& WorldPosition) const;

    // Directory relative to project Content, staged as UFS files for packaged builds.
    UPROPERTY(EditAnywhere, Category="Ravine")
    FString WorldDirectory = TEXT("RavineWorld");

    // Disable to keep streamed terrain and water while a native PCG graph owns the vegetation.
    UPROPERTY(EditAnywhere, Category="Ravine")
    bool bRenderPackedVegetation = true;

    UPROPERTY(EditAnywhere, Category="Ravine")
    TObjectPtr<UGam3RavinePalette> AuthoredPalette;

    // Bottom-pivot meshes in centimetres at the intended species size. Empty slots use the blockout palette.
    UPROPERTY(EditAnywhere, Category="Ravine")
    TArray<TObjectPtr<UStaticMesh>> Palette;

    UPROPERTY(EditAnywhere, Category="Ravine")
    TObjectPtr<UMaterialInterface> TerrainMaterial;

    UPROPERTY(EditAnywhere, Category="Ravine")
    TObjectPtr<UMaterialInterface> WaterMaterial;

    UPROPERTY(EditAnywhere, Category="Ravine|Streaming", meta=(ClampMin="0"))
    float FineRadiusM = 160.f;

    // Nearest authored trees enter at 18 m from their vertical span and leave at 23 m.
    UPROPERTY(EditAnywhere, Category="Ravine|Streaming", meta=(ClampMin="0", ClampMax="24"))
    int32 MaxCloseTrees = 24;

    UPROPERTY(EditAnywhere, Category="Ravine|Streaming", meta=(ClampMin="0"))
    float ProxyRadiusM = 640.f;

    // Optional macro pages stay visible under unpublished mid/fine cells.
    UPROPERTY(EditAnywhere, Category="Ravine|Streaming", meta=(ClampMin="0"))
    float HorizonRadiusM = 2048.f;

    UPROPERTY(EditAnywhere, Category="Ravine|Streaming", meta=(ClampMin="0", ClampMax="256"))
    int32 MaxResidentHorizonPages = 96;

    UPROPERTY(EditAnywhere, Category="Ravine|Streaming", meta=(ClampMin="1", ClampMax="512"))
    int32 MaxResidentCells = 100;

    UPROPERTY(EditAnywhere, Category="Ravine|Streaming", meta=(ClampMin="1", ClampMax="16384"))
    int32 InstancesPerTick = 4096;

    UPROPERTY(EditAnywhere, Category="Ravine|Streaming", meta=(ClampMin="1", ClampMax="1000000"))
    int32 MaxRecordsPerCell = 150000;

private:
    friend class FRavineRoute;
    FRavineRouteStatus GetRouteStatus(const FVector& Eye) const;
    FString RoutePath;

    UPROPERTY()
    TArray<TObjectPtr<UStaticMesh>> PreviewMeshes;

    UPROPERTY()
    TArray<TObjectPtr<UMaterialInterface>> PreviewMaterials;

    UPROPERTY()
    TObjectPtr<UMaterialInterface> PreviewBase;

    TPimplPtr<FGam3RavineStream> Stream;
};
