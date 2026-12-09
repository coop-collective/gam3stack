// Standalone check of the same tick oracle compiled into the installed Unreal fixture.
#include "../plugins/unreal/kits/movement-fixtures/files/Source/__GAM3_MODULE__/Gam3JumpChecks.h"

#include <cassert>

using Gam3Jump::ECase;
using Gam3Jump::FPlan;
using Gam3Jump::FTrace;

static FTrace Drop(const FPlan& Plan, int Press = 0, int Release = 0, int FirstCommit = 0, int SecondCommit = 0)
{
	FTrace Trace;
	for (int Tick = 1; !Trace.Done(Plan); ++Tick)
	{
		const bool Grounded = Tick < 8 || (Tick >= 21 && (!FirstCommit || Tick <= FirstCommit || Tick >= 32));
		const bool Held = Press && Tick >= Press && (!Release || Tick < Release);
		const int Commits = (Tick == FirstCommit) + (Tick == SecondCommit);
		Trace.Observe(Grounded, Held, Commits);
	}
	return Trace;
}

int main()
{
	const FPlan Control{ECase::Control, 0, 0, 1, 3, 1, 60};
	const FTrace Calibrated = Drop(Control);
	assert(Calibrated.MatchesDrop(Control));
	assert(Calibrated.MatchesInput(Control));
	assert(Calibrated.MatchesDecision(Control));
	assert(Calibrated.Left == 8 && Calibrated.Landed == 21);

	FPlan Plan{ECase::CoyoteLast, 8, 21, 1, 3, 1, 60};
	assert(Plan.IsValid() && Plan.PressTick() == 9);
	const FTrace Coyote = Drop(Plan, 9, 10, 10);
	assert(Coyote.MatchesDrop(Plan) && Coyote.MatchesInput(Plan) && Coyote.MatchesDecision(Plan));
	assert(!Drop(Plan, 10, 11, 10).MatchesInput(Plan));
	assert(!Drop(Plan, 9, 10).MatchesDecision(Plan));

	Plan.Case = ECase::CoyoteExpired;
	assert(Plan.PressTick() == 10);
	assert(Drop(Plan, 10, 11, 21).MatchesDecision(Plan)); // Landing is outside the coyote-only observation.
	assert(!Drop(Plan, 10, 11, 10).MatchesDecision(Plan));

	Plan.Case = ECase::BufferLast;
	assert(Plan.PressTick() == 18);
	const FTrace Buffered = Drop(Plan, 18, 19, 22);
	assert(Buffered.MatchesDrop(Plan) && Buffered.MatchesInput(Plan) && Buffered.MatchesDecision(Plan));
	assert(Buffered.ObservedNextLanding(Plan));
	assert(!Drop(Plan, 18, 19, 22, 32).MatchesDecision(Plan));
	assert(!Drop(Plan, 18, 19, 17).MatchesDecision(Plan));

	Plan.Case = ECase::BufferExpired;
	assert(Plan.PressTick() == 17);
	assert(Drop(Plan, 17, 18).MatchesDecision(Plan));
	assert(!Drop(Plan, 17, 18, 21).MatchesDecision(Plan));

	Plan.Case = ECase::BufferHeld;
	const FTrace Held = Drop(Plan, 18, 0, 21);
	assert(Held.MatchesInput(Plan) && Held.MatchesDecision(Plan) && Held.ObservedNextLanding(Plan));
	assert(!Drop(Plan, 18, 19, 21).MatchesInput(Plan));
	assert(!Drop(Plan, 18, 0, 21, 33).MatchesDecision(Plan));

	Plan.Landed = 11;
	assert(!Plan.IsValid()); // A short drop would confound coyote and buffering.
}
