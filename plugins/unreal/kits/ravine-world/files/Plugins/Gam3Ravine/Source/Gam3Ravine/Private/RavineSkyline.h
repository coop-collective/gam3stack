#pragma once

#include "RavineField.h"
#include "Templates/PimplPtr.h"

class AGam3RavineWorld;
class UMaterialInterface;
class UStaticMesh;

namespace Gam3RavineField
{
struct FSkylineVertex { uint16 X,Z,Height; };
struct FSkylinePage
{
    FIntPoint Key;
    TArray<FSkylineVertex> Vertices;
    TArray<uint16> Indices;
    TArray<FTransform> Stands;
};
struct FSkylineData { TArray<FSkylinePage> Pages; bool HasStands=false; };

bool ReadSkyline(const FString& Path,FRavineField& Field,bool KeepGeometry);

struct FSkylineState;
class FSkylineStream
{
public:
    FSkylineStream();
    ~FSkylineStream();
    void Start(FRavineField& Field);
    void Tick(AGam3RavineWorld& Owner,UMaterialInterface* Material,UStaticMesh* Canopy,UMaterialInterface* CanopyMaterial,bool PreviewCanopy,
        FIntPoint ViewerPage,bool InPack,
        uint64 OwnershipVersion,TFunctionRef<bool(FIntPoint)> HasLocalOwner);
    bool Ready() const;
    int32 VisiblePages() const;
    TOptional<int32> VisibleStands() const;
    void Clear();
private:
    TPimplPtr<FSkylineState> State;
};
}
