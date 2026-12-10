#pragma once

// The tick math is independent of Unreal so the boundary and event-history checks can be exercised off-engine.
namespace Gam3Jump
{
	enum class ECase { Control, CoyoteLast, CoyoteExpired, BufferLast, BufferExpired, BufferHeld };

	struct FPlan
	{
		ECase Case = ECase::Control;
		int Left = 0;
		int Landed = 0;
		int LastCoyote = 0;
		int LastBuffer = 1;
		int CommitLatency = 1;
		int MaxTicks = 300;

		bool IsCoyote() const { return Case == ECase::CoyoteLast || Case == ECase::CoyoteExpired; }
		bool IsBuffered() const { return Case != ECase::Control && !IsCoyote(); }
		bool ShouldJump() const { return Case == ECase::CoyoteLast || Case == ECase::BufferLast || Case == ECase::BufferHeld; }
		bool ShouldHold() const { return Case == ECase::BufferHeld; }

		int PressTick() const
		{
			if (IsCoyote()) return Left + LastCoyote + (Case == ECase::CoyoteExpired ? 1 : 0);
			if (IsBuffered()) return Landed - LastBuffer - (Case == ECase::BufferExpired ? 1 : 0);
			return 0;
		}

		bool IsValid() const
		{
			if (LastCoyote < 0 || LastCoyote > 120 || LastBuffer < 1 || LastBuffer > 120
				|| CommitLatency < 0 || CommitLatency > 8 || MaxTicks < 1 || MaxTicks > 1800) return false;
			if (Case == ECase::Control) return true;
			if (Left < 2 || Landed <= Left || Landed >= MaxTicks - CommitLatency) return false;
			// The protected drop is long enough for both probes to be decided without the other grace window.
			return Left + LastCoyote + 1 + CommitLatency < Landed
				&& Landed - LastBuffer - 1 > Left + LastCoyote;
		}
	};

	struct FTrace
	{
		int Tick = 0;
		int Left = 0;
		int Landed = 0;
		int LandedAgain = 0;
		int Pressed = 0;
		int Released = 0;
		int PressCount = 0;
		int FirstCommit = 0;
		int CommitCount = 0;
		bool bStartedGrounded = false;
		bool bGrounded = false;
		bool bHeld = false;
		bool bFirstCommitGrounded = false;

		void Observe(bool Grounded, bool Held, int Commits)
		{
			++Tick;
			if (Tick == 1) bStartedGrounded = Grounded;
			if (!Left && bGrounded && !Grounded) Left = Tick;
			if (Left && !bGrounded && Grounded)
			{
				if (!Landed) Landed = Tick;
				else if (!LandedAgain) LandedAgain = Tick;
			}
			if (!bHeld && Held)
			{
				if (!Pressed) Pressed = Tick;
				++PressCount;
			}
			if (bHeld && !Held && !Released) Released = Tick;
			if (Commits > 0 && !FirstCommit)
			{
				FirstCommit = Tick;
				bFirstCommitGrounded = Grounded;
			}
			CommitCount += Commits;
			bGrounded = Grounded;
			bHeld = Held;
		}

		bool Done(const FPlan& Plan) const
		{
			if (Tick >= Plan.MaxTicks) return true;
			if (Plan.Case == ECase::Control) return Landed > 0;
			if (Plan.Case == ECase::CoyoteLast) return Tick >= Plan.PressTick() + Plan.CommitLatency;
			if (Plan.Case == ECase::CoyoteExpired) return Tick >= Plan.Landed - 1;
			if (Tick >= Plan.Landed + Plan.CommitLatency && (!Plan.ShouldJump() || !FirstCommit)) return true;
			return LandedAgain > 0 && Tick >= LandedAgain + Plan.CommitLatency;
		}

		bool MatchesDrop(const FPlan& Plan) const
		{
			if (!bStartedGrounded) return false;
			if (Plan.Case == ECase::Control) return Left >= 2 && Landed > Left;
			if (Left != Plan.Left) return false;
			return Plan.IsCoyote() ? Landed == 0 : Landed == Plan.Landed;
		}

		bool MatchesInput(const FPlan& Plan) const
		{
			if (Plan.Case == ECase::Control) return PressCount == 0;
			if (PressCount != 1 || Pressed != Plan.PressTick()) return false;
			// With zero decision latency the coyote observation may end on the press frame.
			if (Plan.ShouldHold() || Tick == Pressed) return !Released && bHeld;
			return Released == Pressed + 1 && !bHeld;
		}

		bool MatchesDecision(const FPlan& Plan) const
		{
			if (!Plan.ShouldJump()) return CommitCount == 0;
			if (CommitCount != 1) return false;
			if (Plan.IsCoyote()) return FirstCommit >= Pressed && FirstCommit <= Pressed + Plan.CommitLatency
				&& !bFirstCommitGrounded;
			return FirstCommit >= Plan.Landed && FirstCommit <= Plan.Landed + Plan.CommitLatency;
		}

		bool ObservedNextLanding(const FPlan& Plan) const
		{
			return LandedAgain > FirstCommit && Tick >= LandedAgain + Plan.CommitLatency;
		}
	};
}
