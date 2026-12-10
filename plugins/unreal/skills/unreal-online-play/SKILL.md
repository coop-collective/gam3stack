---
name: unreal-online-play
description: How to put fast online play into an Unreal Engine game with a game-owned deterministic sim - client prediction with rewind and replay, interpolated remote players, correction smoothing, cross-platform float determinism, a native (Rust or C++) sim library linked into Unreal and also run on a dedicated server, and how to test it all headless and over the real internet. Use when adding online multiplayer, client prediction, rollback or netcode to an Unreal game, when an online client mispredicts, rubber-bands or jitters, when a sim gives different answers on Mac, Windows and Linux, when linking a native library into Unreal, or when driving a pawn from network state instead of Mover or CharacterMovement.
---

# Online play with a deterministic sim

Unreal's own replication with CharacterMovement or Mover prediction suits many games. A fast action game that
needs its whole match predicted (melee, projectiles, fighters pushing each other), or a server that isn't Unreal,
often wants the game's own deterministic sim instead: a library that steps the match at a fixed rate from inputs,
run on the server and inside the client. The client predicts by rewinding to each authoritative state and
replaying the inputs the server hasn't processed yet. These are the rules that make that work, learned the hard way.

## Determinism

The client and server must compute the same bits from the same state and inputs, on every platform you ship.

1. **The sim only ever sees inputs in wire form.** Quantize first (stick to int8, aim to a 16-bit angle), then
   decode, on both sides. Raw stick floats never reach the sim. The simplest enforcement is a step function that
   takes the encoded bytes.
2. **No operating-system maths in sim code.** `sin`, `cos`, `atan2`, `pow`, `exp`, `acos` and the rest call the
   platform's maths library, and those differ in the last bit between macOS ARM, Linux x86 and Windows. One such
   bit in a facing angle showed up as 15% of states mispredicted with 0 cm of position error, only over the
   internet (loopback runs the same binary at both ends, so it can't see this). Use a portable implementation
   (Rust's `libm` crate, or a vendored one in C++). `+ - * /` and `sqrt` are exact IEEE operations and safe.
   In Unreal C++, `FMath::Sin` and friends forward to the platform library too.
3. **Golden-hash test.** Script a few hundred ticks of a match (several players, jumps, walls, collisions), hash
   the final encoded state, and assert a constant. Run it on every client platform and on the server platform.
   A different hash on one platform means prediction will drift there.
4. **Name the call site, don't guess.** On macOS, run the sim tests under `lldb` with a breakpoint on each
   transcendental function in `libsystem_m.dylib` (`br set -n atan2f -s libsystem_m.dylib`, and so on). Any
   stop's backtrace shows the offending line. Keep test scaffolding off OS maths too, so the guard stays strict.
   Physics libraries can reach trigonometry internally (a capsule's rotation in mass properties or mesh
   conversion uses `acos`); the breakpoint run proves whether your runtime query paths do.
5. **Exact state encoding.** Snapshots carry raw float bits, so the client can rewind to precisely the server's
   state. Compare the predicted and authoritative player bit for bit, count mispredictions, and log the first
   mismatch in full: it usually names the field that diverged.
6. **Check the link at startup.** The library reports its ABI version and tick rate; the game refuses a mismatch
   (an Unreal sim at 60 Hz against a library at 64 Hz drifts every tick). Encode a handful of sample inputs with
   the library and with Unreal's own `NetSerialize` and require identical bytes.

## The client loop

- **The input clock runs on wall time, not `DeltaSeconds`.** Engine frame time is dilated, clamped or fixed-step.
  An Unreal client that stepped inputs on frame time ran ahead of the server, overfilled its input queue, had
  inputs dropped and mispredicted 10% of states; on wall time the same client mispredicted none. A healthy client
  has about round-trip ÷ tick length inputs in flight; log it.
- **Pace the input clock from the server's queue, not just the wall clock.** At high ping a constant clock still
  lets an input land just after its tick now and then; the server repeats the last input (right), but the client
  never knows and replays a dozen ticks on the wrong guess, so a 0.2% misprediction rate showed up as 60 cm
  corrections. Send back, with every state, how many of that player's inputs are still queued and whether this
  tick had to repeat one. The client runs a few percent fast for half a second after a late input and a little slow
  when the queue stayed deeper than about two inputs. That cut corrections at 200 ms ping from 64 cm to 15 cm.
  Keep the rates small and use a dead band: the feedback is a round trip old.
- **Send the last few inputs in every packet.** Six covered 10% packet loss completely.
- **Server side:** a short per-player input queue (drop the oldest when the client runs ahead), repeat the last
  input when one is late, skip a gap once later inputs are there, and ack the last input applied in each state.
- **Other players repeat their last input during replay.** Put each player's last input in the state. Then the
  predicted match is a fair guess at where the others are now, which is what the local player collides with.
- **Draw the own player between ticks, with corrections smoothed.** Interpolate the prediction between the
  previous and current tick, add a correction offset that decays (about 0.85 per tick at 64 Hz), and snap above a
  threshold (respawns). When a correction lands, shift the previous-tick position by the same amount, or the
  drawn position still jumps by (1 - alpha) × correction.
- **Draw other players from an interpolation buffer** about three ticks behind the newest state. Nudge its clock
  toward that target, jump it forward after a stall, never run it past the newest state and never jump it back.
- **Contact between players mispredicts by nature,** because the client can't know the others' next inputs.
  Resolve overlaps softly and symmetrically (half the push each, remove velocity into each other, compute every
  push before applying any) so each correction stays small. In a deliberate pile-up of six players, 80% of
  states mispredicted but by at most 2 cm, which smoothing hides.

## Driving an Unreal pawn from the network

- **Stopping Mover takes more than its component tick.** Mover's standalone backend
  (`UMoverStandaloneLiaisonComponent`) has its own tick functions: disable `ProduceInput`, `SimulateMovement` and
  `ApplyState` through `FindTickFunction`, and set `bAcceptExternalMovement` (and clear
  `bWarnOnExternalMovement`) so it adopts the pawn's position if it resumes. Otherwise it keeps simulating and
  warns "Simulation start location disagrees with actual component location" every frame.
- Place the pawn with `SetActorLocationAndRotation(..., false, nullptr, ETeleportType::TeleportPhysics)`: no sweep,
  and ignore the pawn channel, since the sim already resolved player collision.
- Override `GetVelocity()` and the grounded query to return the network state, so animation keeps working.
- Keep anything the network doesn't own yet (combat, scoring) out of the local Unreal sim, or label it clearly:
  a local-only score in an online match misleads playtesters.

## A native sim library inside Unreal

- Build it as a static library per platform target, and have the module rules define `WITH_<LIB>=0` when the
  library file is missing, so platforms without it (web, mobile, machines without the toolchain) still build.
- Rust: `panic = "abort"` for the library linked into Unreal (no unwinding across the C ABI). Build the server
  with a separate Cargo profile that unwinds, and wrap each sim tick in `catch_unwind`: on a panic keep the
  pre-tick state, advance the clock, and respawn everyone if it keeps happening. One sim bug then doesn't take
  down every match in the process.
- A Rust server workspace that depends on another repository by path: never run `cargo fmt --all` in it. `--all`
  also formats local path dependencies, and silently rewrote 158 files in the other repository once. Format by
  package (`cargo fmt -p <crate>`) and check `git status` in the dependency afterwards.
- Put the client session (connection, prediction, interpolation) in the library behind a small C ABI: connect,
  update once per frame with the current input, get poses to draw, status, free. Then headless bots can use the
  same code as the game.

## Testing

1. **Headless bots on the game's own client code,** with a network-conditions dial: added latency, jitter (keep
   packets in order, as most routes do) and loss in both directions. Report states, mispredictions, worst error,
   inputs replayed per state, round trip, the largest correction the smoothing hid, how often remote players paused
   for want of a state, and late inputs. Run a matrix: 150 and 200 ms ping, plus 20-40 ms jitter and 2-5% loss, and
   a pile-up of players. The misprediction rate alone hides problems: a large hidden correction is what players see.
   Show players a warning when their link is poor rather than pretending it is fine.
2. **Run against the real server over the real internet early.** It is the only test that crosses platforms.
3. **A headless game client:** `UnrealEditor-Cmd <project> <map> -game -nullrhi` with the online flags, against a
   local server with bots joining, logging a status line every few seconds (position, players, round trip,
   states, mispredictions, smoothing, inputs in flight). Then one rendered run with screenshots, to see that
   remote players stand on the floor and animate.
4. **When porting movement out of Unreal,** soak the new mover in real level collision exports and count steps
   that end inside geometry. Count bodies that have fallen out of the level separately: below the floor they pass
   through one-sided meshes from behind, as in Unreal, and that isn't a mover bug.

## Lobbies and match servers

- The match server is the match: the lobby only gathers players and hands each a grant for a room on a region
  server, then gets out of the way. Players connect straight to the room over UDP. Serverless platforms such as
  Cloudflare Workers can host the lobby but not the match (no inbound UDP, no steady fixed-rate loop).
- Let the lobby sign the room's settings (bot count, arena) into each player's grant, and let the first valid grant
  open the room on the region server. The lobby then needs no link into the servers. Check the grant before opening
  anything, refuse replayed grants, and end grant-opened rooms once they sit empty.
- Run many rooms in one server process (one network socket, one clock): eight rooms of six players cost half the
  CPU and an eighth of the memory of eight processes. Isolate each room's tick (catch panics, end only that room)
  and make a port already in use fail startup, not leave a server nobody can reach.

## Hosting a match server on a shared box

Build it at low priority (`nice -n 19`, a capped job count) so other services keep their CPU. Run it as its own
systemd unit with `DynamicUser`, `ProtectSystem=strict`, a `CPUQuota` and `MemoryMax`, secrets in a root-only
environment file, and `Restart=always`. Check the box's other services before and after a deploy.
