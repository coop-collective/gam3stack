#pragma once

#include "Gam3GameTest.h"
#include "Gam3JumpChecks.h"
#include "Gam3JumpFixture.generated.h"

class UGam3JumpProbe;

UCLASS()
class UGam3JumpFixture : public UGam3GameTest
{
	GENERATED_BODY()

public:
	bool IncludeInAll() const override { return false; }
	void Build() override;

private:
	bool Prepare(FString& Why);
	bool ObserveNextTick();

	TWeakObjectPtr<APawn> Subject;
	TWeakObjectPtr<UGam3JumpProbe> Probe;
	Gam3Jump::FPlan Plan;
	Gam3Jump::FTrace Trace;
	FKey Forward = EKeys::W;
	FKey Jump = EKeys::SpaceBar;
	bool bPressed = false;
	bool bClockValid = true;
};
