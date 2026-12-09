# movement-fixtures

Run the project's mapped inputs to check the slope boundary, thin-wall collision, ground and air control,
coyote time and jump buffering. Each case uses `game-tests` and a fresh launch at a fixed 30 Hz. Use the suite
to turn a problem found by `walk-bot` or seen in play into a named regression.

## Set up one fixture map

1. Install `ue-driver`, `ready-gate`, `game-tests` **0.2.0 or newer**, and `movement-fixtures` into the
   project. The two test headers belong in the same C++ module.
2. Create an empty level at `/Game/Maps/L_Gam3Movement` with **Use External Actors** enabled, or create it
   partitioned from editor Python. Keep a flat blocking floor and one native
   PlayerStart. For example, use the 100 cm Engine basic cube at `(4000, 0, -50)` with scale
   `(100, 20, 1)` and a profile that blocks the project capsule. Its top is Z=0. Keep the approach and
   ramp area clear for the full drive. Expand the floor for unusual capsule sizes or fast movement.
3. In the PlayerStart's **Player Start Tag** field enter `Gam3MovementFixture`. Place it at X=0, Y=0,
   with Z about 10 cm above the project's scaled capsule half-height and yaw 0. Let the character
   settle on the floor before readiness. Use the project's native GameMode or an isolated C++ test GameMode
   that selects the same pawn, controller and input setup. The possessed pawn needs standard Z-up
   gravity and an upright `ACharacter` capsule driven by `UCharacterMovementComponent`. Its forward
   binding and starting control rotation must move it in world +X. Disable map-specific intros,
   enemies and scripted movement in this fixture.
4. Save the map and its external packages. Close the editor and build with `node Tools/gam3/ue_build.mjs`.

```sh
node Tools/gam3/ue_movement.mjs --slope-limit 44 --key W
node Tools/gam3/ue_movement.mjs --case slope-high --map L_Gam3Movement --slope-limit 44
```

Use the game's designed slope limit in the recorded regression command. Omitting `--slope-limit` uses
the current pawn's limit to choose the ramp angles. The default margin is 2 degrees on either side,
adjustable with `--angle-margin`. The fixture measures the ramp face normal and calls the pawn's
`IsWalkable` on the native hit. It then holds the bound key and samples the pawn's progress and its
grounding on that component. The shallow case must reach the middle while walking on the ramp. The
steep case must reach the foot without treating the ramp as walkable or reaching its middle.
`--frames` controls the sample window if the project is slow or uses a large capsule.

The wall case takes a free approach sample and places a 4 cm box across the direction of travel.
The native capsule sweep must report the wall face, with a signed normal opposing the approach, at an
interior point between two endpoints clear of the wall. Sustained real input must stop the pawn's
leading capsule edge at the near face. The logs record the free step, sweep fraction, normal and
signed leading or trailing edge distances in centimetres. The contact checks allow 2 cm of movement
sweep pullback and 0.25 cm of penetration tolerance. Use `--wall-thickness` to select a 1–20 cm blocker.
The default walk proves the native sweep query and the gameplay stop. A one-tick tunneling regression
also needs the real pawn to cover the wall and its own capsule diameter within one frame.

## Exercise a real high-speed crossing

Use a project binding for sprint, dash or another move along +X. `--boost-key` holds the selected key with
the forward key. Set `--warmup-frames` to sample during the fast portion of the move. The fixture takes
its two free approach samples one frame apart after warming up and evaluates the following frame.

```sh
node Tools/gam3/ue_movement.mjs --case thin-wall --key W --boost-key LeftShift \
  --warmup-frames 12 --require-tunnel-speed
```

`--require-tunnel-speed` launches the same approach first on an unobstructed map and then with the
wall. The control measures the previous displacement and proves that the full capsule moves from
before the hypothetical wall to beyond it in the next fixed frame. The placement uses the measured
forward displacement and requires a 5 cm gap at each endpoint. The wall run uses the same input and
timing and requires the leading edge to stop at the near face on that first frame as well as during
sustained input. A weak boost or a poorly timed sample fails the control. For a movement system
with internal substeps this proves a crossing within one game frame. Adapt the sampling to the
project's movement simulation tick when the bug depends on an individual substep.

Run the same fixture on the old movement code and the fix. Look for a named regression such as
`slope_boundary` or `high_speed_blocked_in_one_frame` to fail only on the old code. A failed
`fixture_setup`, `wall_approach`, or free control leaves the intended gameplay assertion unproven.

## Measure acceleration, braking, reversal and air control

Use the same flat `L_Gam3Movement` map and the project's `ACharacter`. Supply the project's expected speed
bands in centimetres per second and braking travel in centimetres. For example, save this profile as
`Tools/gam3/movement-feel.json` and set the values from the movement design.

```json
{
  "ground": {
    "reverseKey": "S",
    "acceleration": { "frame": 6, "minSpeed": 180, "maxSpeed": 270 },
    "cruise": { "frame": 24, "minSpeed": 570, "maxSpeed": 610 },
    "braking": { "frames": 12, "maxSpeed": 20, "maxDistance": 90 },
    "reversal": { "frames": 12, "minSpeed": 200, "maxSpeed": 610 }
  },
  "air": {
    "jumpKey": "SpaceBar",
    "rightKey": "D",
    "approach": { "frames": 24, "minSpeed": 570, "maxSpeed": 610 },
    "takeoffFrames": 2,
    "steering": { "frames": 5, "minSpeedChange": 20, "maxSpeedChange": 160 }
  }
}
```

```sh
node Tools/gam3/ue_movement.mjs --case feel --feel-config Tools/gam3/movement-feel.json
```

`--case ground-feel` needs only the ground profile. `--case air-control` needs only the air profile.
The ground case checks +X velocity at two frames after pressing forward from rest. The acceleration band
must be below the cruise band so an instant speed change fails. Next it releases forward, sums horizontal
travel during braking, and checks speed and distance at the braking deadline. It accelerates again and
switches directly from forward to reverse. The reversal band is the speed along −X at the stated deadline.

For air control, bind the right key to world +Y with the same starting camera direction. The fixture
approaches at cruise speed, presses jump, and samples the rising pawn at `takeoffFrames`. It releases
forward, holds right, and checks the signed change in lateral velocity while airborne. The straight phases
admit up to 2 cm/s of lateral speed. Choose an air steering window that ends before landing.

## Exercise coyote time and jump buffering

Create `/Game/Maps/L_Gam3Jump` with One File Per Actor and a single native PlayerStart tagged
`Gam3JumpFixture` on an upper platform, a
clear forward edge and a lower floor long enough for the drop and a second jump. For example, put the top of
the platform at Z=400 cm and its forward edge at X=200 cm. Start near X=0 with yaw 0 and extend the lower
floor at Z=0 well beyond the platform. The level's native GameMode should possess the real pawn with its normal
locomotion bindings and leave out enemies, wall-jump surfaces, camera turns and scripted movement. The
first test sample must still be standing on the starting platform.

Report one observation per gameplay decision tick using `Gam3JumpProbe.h`. Call the probe after the actual
jump decision with the ground state used for that decision, the held jump flag consumed from the game's
input path, and the number of new jumps the game committed. The probe component exists only on the
possessed pawn during the fixture. If the game queues a jump before the motion system accepts it, report
the commit on its actual acceptance tick and configure the bounded delay with `--commit-latency`.

```cpp
UGam3JumpProbe::Observe(PlayerPawn, bGroundedAtDecision, bJumpHeldInCommand, NewJumpCommits);
```

```sh
node Tools/gam3/ue_jump.mjs --coyote-last-tick 1 --buffer-last-tick 3
```

`--coyote-last-tick` counts from the first airborne decision tick, with that tick numbered 0.
`--buffer-last-tick` counts back from the first landing decision tick. Supply the last valid offset for
each rule at 30 Hz after accounting for the game's countdown and comparison order. The runner starts with
a no-jump control to find the ledge departure and first landing. Each fresh probe verifies its consumed
press tick and departure, and the buffer cases also verify the first landing tick. The two accepted buffer
cases count through the next landing, one after a one-tick press and one while the key remains held.
`--case` can select one probe, for example `buffer-expired`. Each still runs its own control.

Use a decision clock that advances once per game frame at 30 Hz. The fixture rejects missing or multiple
observations in a frame and a mismatched world delta. A separate simulation clock needs input scheduling
and observations driven by its own simulation ticks. For a concrete Mover adapter and timing
example, see [jump timing](../../skills/unreal-game-tests/references/jump-timing.md).

## Running and limits

- The CLI prints one game-tests verdict per case and returns failure if any case fails. Logs land
  under `Saved/Logs/gam3` by default, or under `--log-dir` when supplied. Jump and feel invocations
  create and print a fresh subdirectory for their case logs. Use separate `--log-dir` values when running
  concurrent slope or wall invocations.
- `Gam3MovementFixture` and `Gam3JumpFixture` are excluded from `ue_test.mjs --tests all`. Each checks the
  dedicated map path and PlayerStart tag before running. The launch ends after the checks.
- UE's ordinary `CharacterMovement` floor and capsule collision are the supported path. For custom
  gravity, Mover, alternate pawn shapes or action-driven turn and dash sequences, adapt the geometry
  and sampling to that controller. The runtime boxes are collision-only and can be inspected with
  Unreal collision debug drawing.
- Repository tests exercise kit installation, argument routing, case isolation and CLI verdicts. The
  standalone C++ jump test covers boundary scheduling and rejection of incorrect press/commit histories.
  An in-engine verdict needs a compiled project with the map and its real input bindings.
