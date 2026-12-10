#pragma once

#include "CoreMinimal.h"
#include "Templates/PimplPtr.h"

class AGam3RavineWorld;
class UStaticMesh;
class UMaterialInterface;
namespace Gam3RavineField
{
struct FRavineField;
struct FHorizonState;
class FHorizonStream
{
public:
    FHorizonStream();
    ~FHorizonStream();
    void UpdateDemand(const FRavineField& Field,FVector2D View,double RadiusM,int32 Cap);
    void Tick(AGam3RavineWorld& Owner,const FRavineField& Field,TFunctionRef<bool(FIntPoint)> IsCovered,
        UStaticMesh* Crowns,UMaterialInterface* CrownMaterial,UMaterialInterface* Terrain,UMaterialInterface* Water,uint8 PreviewMask);
    void SetCovered(FIntPoint Child,bool Covered);
    bool HasPublishedPage(FIntPoint Page) const;
    uint64 PageRevision() const;
    bool HasVisibleChild(FIntPoint Child) const;
    bool WaitingForReplacement(FIntPoint Child) const;
    bool GetRouteStatus(int32& VisibleChildren, int32& ResidentPages, bool& Failed) const;
    void Clear();
private:
    TPimplPtr<FHorizonState> State;
};
}
