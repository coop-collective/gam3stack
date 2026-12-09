#include "Gam3JumpFixture.h"

#include "Engine/World.h"
#include "EngineUtils.h"
#include "Gam3JumpProbe.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerStart.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "UObject/Package.h"

void UGam3JumpProbe::Observe(APawn* Player, bool bGrounded, bool bJumpHeld, int32 Commits)
{
	if (UGam3JumpProbe* Observer = Player ? Player->FindComponentByClass<UGam3JumpProbe>() : nullptr)
	{
		Observer->Pending.Add({bGrounded, bJumpHeld, Commits});
	}
}

using Gam3Jump::ECase;

bool UGam3JumpFixture::Prepare(FString& Why)
{
	const TCHAR* Cmd = FCommandLine::Get();
	FString Run, Case, Map, Key;
	FParse::Value(Cmd, TEXT("Gam3Test="), Run);
	FParse::Value(Cmd, TEXT("Gam3JumpCase="), Case);
	FParse::Value(Cmd, TEXT("Gam3JumpMap="), Map);
	if (!Run.Equals(GetTestName(), ESearchCase::IgnoreCase) || World()->GetOutermost()->GetName() != Map)
	{
		Why = TEXT("launch this test alone with ue_jump.mjs and its dedicated ledge map");
		return false;
	}
	int32 Starts = 0;
	bool bTaggedStart = false;
	for (TActorIterator<APlayerStart> It(World()); It; ++It)
	{
		++Starts;
		bTaggedStart |= It->PlayerStartTag == TEXT("Gam3JumpFixture");
	}
	if (Starts != 1 || !bTaggedStart || !Pawn())
	{
		Why = TEXT("the ledge map needs exactly one PlayerStart tagged Gam3JumpFixture and a possessed project pawn");
		return false;
	}

	if (Case == TEXT("control")) Plan.Case = ECase::Control;
	else if (Case == TEXT("coyote-last")) Plan.Case = ECase::CoyoteLast;
	else if (Case == TEXT("coyote-expired")) Plan.Case = ECase::CoyoteExpired;
	else if (Case == TEXT("buffer-last")) Plan.Case = ECase::BufferLast;
	else if (Case == TEXT("buffer-expired")) Plan.Case = ECase::BufferExpired;
	else if (Case == TEXT("buffer-held")) Plan.Case = ECase::BufferHeld;
	else
	{
		Why = TEXT("select a known jump boundary case");
		return false;
	}
	if (FParse::Value(Cmd, TEXT("Gam3JumpForward="), Key)) Forward = FKey(FName(*Key));
	if (FParse::Value(Cmd, TEXT("Gam3JumpKey="), Key)) Jump = FKey(FName(*Key));
	FParse::Value(Cmd, TEXT("Gam3JumpLeft="), Plan.Left);
	FParse::Value(Cmd, TEXT("Gam3JumpLanded="), Plan.Landed);
	const bool bCoyote = FParse::Value(Cmd, TEXT("Gam3JumpLastCoyote="), Plan.LastCoyote);
	const bool bBuffer = FParse::Value(Cmd, TEXT("Gam3JumpLastBuffer="), Plan.LastBuffer);
	FParse::Value(Cmd, TEXT("Gam3JumpCommitLatency="), Plan.CommitLatency);
	FParse::Value(Cmd, TEXT("Gam3JumpMaxTicks="), Plan.MaxTicks);
	if (!Forward.IsValid() || !Jump.IsValid() || Forward == Jump || !bCoyote || !bBuffer || !Plan.IsValid())
	{
		Why = TEXT("configure distinct bound keys, explicit timing windows and a drop that isolates both boundaries");
		return false;
	}
	Subject = Pawn();
	return true;
}

void UGam3JumpFixture::Build()
{
	FString Why;
	if (!Prepare(Why))
	{
		Check(TEXT("fixture_setup"), [] { return false; }, *Why);
		return;
	}
	Step(TEXT("observe project movement and start approach"), [this]
	{
		if (!Subject.IsValid() || Subject.Get() != Pawn()) return;
		UGam3JumpProbe* Observer = NewObject<UGam3JumpProbe>(Subject.Get(), NAME_None, RF_Transient);
		Subject->AddInstanceComponent(Observer);
		Observer->RegisterComponent();
		Probe = Observer;
		Hold(Forward);
	});
	WaitFrames(0);
	WaitUntil(TEXT("observed_test_interval"), [this] { return ObserveNextTick(); }, (Plan.MaxTicks + 2) / 30.f);
	Step(TEXT("release mapped inputs"), [this]
	{
		Release(Forward);
		if (bPressed) Release(Jump);
		UE_LOG(LogTemp, Display, TEXT("GAM3JUMP: ticks left=%d landed=%d second=%d pressed=%d released=%d first_commit=%d commits=%d"),
			Trace.Left, Trace.Landed, Trace.LandedAgain, Trace.Pressed, Trace.Released, Trace.FirstCommit, Trace.CommitCount);
	});
	Check(TEXT("one_observation_per_frame"), [this] { return bClockValid; },
		TEXT("connect Gam3JumpProbe to the actual 30 Hz gameplay tick; each game-test frame requires exactly one observation from the starting pawn"));
	Check(TEXT("repeatable_drop"), [this] { return Trace.MatchesDrop(Plan); },
		TEXT("the pawn must leave the ledge and match the no-input-jump control's required ground transitions"));
	Check(TEXT("mapped_press_tick"), [this] { return Trace.MatchesInput(Plan); },
		TEXT("gameplay did not observe the required mapped press or release on the expected tick"));
	const TCHAR* Verdict = TEXT("control_no_jumps");
	switch (Plan.Case)
	{
		case ECase::CoyoteLast: Verdict = TEXT("coyote_last_valid"); break;
		case ECase::CoyoteExpired: Verdict = TEXT("coyote_first_expired"); break;
		case ECase::BufferLast: Verdict = TEXT("buffer_last_valid"); break;
		case ECase::BufferExpired: Verdict = TEXT("buffer_first_expired"); break;
		case ECase::BufferHeld: Verdict = TEXT("held_press_consumed_once"); break;
		default: break;
	}
	Check(Verdict, [this] { return Trace.MatchesDecision(Plan); }, TEXT("jump commit count or decision tick disagreed with the configured boundary"));
	if (Plan.IsBuffered() && Plan.ShouldJump())
	{
		Check(TEXT("one_jump_across_two_landings"), [this] { return Trace.ObservedNextLanding(Plan) && Trace.CommitCount == 1; },
			TEXT("the test did not see one jump and its second landing without replaying that press"));
	}
}

bool UGam3JumpFixture::ObserveNextTick()
{
	if (!Probe.IsValid() || !Subject.IsValid() || Subject.Get() != Pawn() || Probe->Pending.Num() != 1
		|| !FMath::IsNearlyEqual(World()->GetDeltaSeconds(), 1.f / 30.f, 1.e-5f))
	{
		bClockValid = false;
		return true;
	}
	const UGam3JumpProbe::FObservation Sample = Probe->Pending[0];
	Probe->Pending.Reset();
	if (Sample.Commits < 0)
	{
		bClockValid = false;
		return true;
	}
	Trace.Observe(Sample.bGrounded, Sample.bJumpHeld, Sample.Commits);
	if (Trace.Done(Plan)) return true;
	if (Plan.PressTick() == Trace.Tick + 1)
	{
		Hold(Jump);
		bPressed = true;
	}
	if (Trace.Tick == Plan.PressTick() && bPressed && !Plan.ShouldHold())
	{
		Release(Jump);
		bPressed = false;
	}
	return false;
}
