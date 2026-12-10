#pragma once

#include "RavineField.h"
#include "Templates/PimplPtr.h"

class AGam3RavineWorld;
class UMaterialInterface;

namespace Gam3RavineField
{
struct FSkylineVertex { uint16 X,Z,Height; };
struct FSkylinePage
{
    FIntPoint Key;
    TArray<FSkylineVertex> Vertices;
    TArray<uint16> Indices;
};
struct FSkylineData { TArray<FSkylinePage> Pages; };

bool ReadSkyline(const FString& Path,FRavineField& Field,bool KeepGeometry);

struct FSkylineState;
class FSkylineStream
{
public:
    FSkylineStream();
    ~FSkylineStream();
    void Start(FRavineField& Field);
    void Tick(AGam3RavineWorld& Owner,UMaterialInterface* Material,FIntPoint ViewerPage,bool InPack,
        uint64 OwnershipVersion,TFunctionRef<bool(FIntPoint)> HasLocalOwner);
    bool Ready() const;
    int32 VisiblePages() const;
    void Clear();
private:
    TPimplPtr<FSkylineState> State;
};
}
