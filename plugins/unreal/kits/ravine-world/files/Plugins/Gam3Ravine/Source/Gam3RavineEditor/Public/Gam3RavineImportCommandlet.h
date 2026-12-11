#pragma once

#include "Commandlets/Commandlet.h"
#include "Gam3RavineImportCommandlet.generated.h"

UCLASS()
class UGam3RavineImportCommandlet : public UCommandlet
{
    GENERATED_BODY()
public:
    UGam3RavineImportCommandlet();
    virtual int32 Main(const FString& Params) override;
};
