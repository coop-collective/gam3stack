# Test coyote time and buffered jumps in Unreal

Coyote time lets the pawn jump just after stepping off a ledge. A jump buffer remembers a press just before
landing. Test both through the game's jump binding with a fixed simulation step.

The [`movement-fixtures` kit](../../../kits/movement-fixtures/KIT.md) includes `ue_jump.mjs` and a runnable
`Gam3JumpFixture`. It makes a no-jump control run and starts a fresh pawn for each accepted, expired and held
press. Supply the designed tick boundaries and connect the pawn's gameplay tick to `Gam3JumpProbe`.

## Use the gameplay tick at which each event is consumed

Make a small fixture with a ledge and a landing surface. Spawn a fresh pawn per case. Watch the movement
component or simulation's ground transitions, the tick when the jump action is received, and committed jump
events. Approach the ledge with the movement binding. For a pre-landing press, use a repeatable drop and a
no-jump control run to establish its touchdown tick, then assert that the test drops along the same path until
the landing. Give each case enough drop height for its press to be outside coyote time.

Define the case offsets from the project's design settings and fixed step. For tick-based inclusive windows of
six ticks of grace and seven ticks of buffer, use this matrix. If the design uses a strict boundary, move the
accepted and rejected cases to the last valid tick and first expired tick for that rule.

| Check | Press consumed by input | Expected committed jumps |
| --- | --- | --- |
| `coyote_last_valid` | 6 ticks after leaving the floor | 1 while airborne |
| `coyote_first_expired` | 7 ticks after leaving the floor | 0 before touchdown |
| `buffer_last_valid` | 7 ticks before touchdown | 1 when landing allows it |
| `buffer_first_expired` | 8 ticks before touchdown | 0 at touchdown or on the next eligible tick |
| `buffer_consumed_once` | A valid buffered press followed by release | 1 total, even at a subsequent eligible opportunity |

Leave input up between cases. For the expired coyote case, either isolate it from a landing during its buffer
window or stop checking at touchdown. A late airborne press can legitimately buffer for a later landing.
For the last case, observe the press ID consumed by each committed jump if the game exposes one. Otherwise
use a short, repeatable second landing before the original press would expire. For games that require a new
press for each jump, also hold the key across two eligible opportunities and require one jump.

## Drive it with `game-tests`

- Use `WaitUntil` for readiness, ungrounding and landing, with a named failure on timeout. Use `WaitFrames`
  to advance a gameplay interval only when one runner frame equals one movement tick. For a separate sim clock,
  wait on its tick counter and assert the input actually arrived at the intended tick. Slate or viewport input
  can be consumed on the next game tick. Assert the observed tick along with the result to catch off-by-one
  fixtures.
- Put `Hold` and `Release` calls for the bound key in `Step` actions. A buffered tap should be released before
  touchdown. Count successful jumps from the pawn or simulation. Setting velocity or calling `Jump()` would
  skip the input path.
- Use the same test map and timestep for red and green. If the game exposes a switch for the old behaviour,
  require the appropriate named assertion to fail with that switch and pass in the normal run. With no grace
  or buffer at all, the two last-valid cases should fail while the two expired cases should still pass.

```sh
node Tools/gam3/ue_test.mjs --map L_JumpTiming --tests JumpTimingTest --profile blind --expect-fail --log Saved/Logs/jump-red.log
node Tools/gam3/ue_test.mjs --map L_JumpTiming --tests JumpTimingTest --profile blind --log Saved/Logs/jump-green.log
```

`L_JumpTiming` and `JumpTimingTest` are names for the fixture and test class you add to the game.

## Adapt a Mover pawn with its own decision tick

Beyond Death's standalone pawn reads its mapped input in `ABDCombatPlayerController::BuildCommand` and
uses `LatestCmd.Has(BDButtons::Jump)` in `ABDCombatPawn::UpdateLocomotion`. In a scratch copy or an opt-in
fixture build, keep the same controller and pawn classes. Use a map GameMode that honors the tagged
PlayerStart and omits the arena's bots, match countdown and movement limits. Set the camera's forward
direction toward the ledge. The default controller binds forward to W and jump to SpaceBar.

In `UpdateLocomotion`, count the jump consumed by the actual jump branch. The grounded branch sets
`bPendingGroundJump` for Mover's next produced command, the coyote branch queues an impulse, and the wall
branch queues a kick. Count each accepted decision once and publish it with the `bGrounded` and `bJumpHeld`
values that the function already computed. For an acceptance test, publish at the branch decision with
`--commit-latency 0`. To verify actual Mover application, observe the resulting committed jump and set the
allowed latency to match the Mover phase. The second-landing checks also require the pawn to leave the floor
after the accepted buffered jump. Online Beyond Death uses a different authoritative simulation and needs
its own probe.

For the standalone pawn's 0.10 s coyote and 0.12 s buffer, `UpdateLocomotion` subtracts one 30 Hz delta
before making its decision, then loads the buffer on the consumed press edge. With its strict positive
comparisons, coyote offsets 0 and 1 from first ungrounding pass and offset 2 expires. A buffer press 3 ticks
before touchdown remains valid and 4 ticks expire. Recalculate these offsets for any change to the timer
policy or simulation step.

```sh
node Tools/gam3/ue_jump.mjs --map L_Gam3Jump --forward-key W --jump-key SpaceBar \
  --coyote-last-tick 1 --buffer-last-tick 3 --commit-latency 0
```

[Coyote time](https://gamedev-cheatsheet.com/concepts/coyote-time/) ·
[Input buffering](https://gamedev-cheatsheet.com/concepts/input-buffering/)
