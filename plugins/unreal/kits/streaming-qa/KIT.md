# streaming-qa

Walk a route in the project's real game through a World Partition map with streaming enabled. The kit records how many cells load and unload during the route, the highest observed count of loaded cells, whether the player's source is ready at each waypoint, and whether the pawn has walkable collision under its feet.

## Setup

1. Install `ue-driver`, `ready-gate`, and `walk-bot` first and compile the project's Editor target. This kit joins their game module and uses the same movement bindings and start gate.
2. Choose a World Partition map saved with One File Per Actor and **Enable Streaming** on. Use the project's
   native `ACharacter` as the single player pawn and a registered player-controller streaming source that
   activates cells. Put the route floor in native Landscape or mesh actors with world collision and leave
   gameplay crowds in Mass. The route uses the project's regular source and lighting settings.
3. Copy `Tools/gam3/streaming-route.example.csv` and enter reachable XY waypoints and their expected **floor** Z in centimetres. Add points at turns. Separate consecutive points by more than twice the walk-bot's `RouteRadius`. Cover enough distance for cells behind the player to unload and make at least one waypoint stand on collision owned by a spatially streamed cell.

```sh
node Tools/gam3/ue_build.mjs
node Tools/gam3/ue_streaming.mjs --map /Game/Maps/OpenWorld --route Tools/gam3/open-world-route.csv --seconds 240
```

The default `human` profile uses game-time pacing and normal rendering. The `agent` and `blind` profiles use a fixed step, which can make asynchronous streaming different from a real-time run. Use the same route and profile when comparing changes. Set `--input movement` to use movement input directly, or `--move-action IA_Move` to select an Enhanced Input move action. The existing walk-bot drive delegate still supports a project's custom input wiring.

The example route crosses out and returns through the same boundary. Run it as two separate launches from the same PlayerStart to check repeatability, using distinct output logs:

```sh
node Tools/gam3/ue_streaming.mjs --map OpenWorld --route Tools/gam3/open-world-route.csv --seconds 240 --log Saved/Logs/streaming-01.log
node Tools/gam3/ue_streaming.mjs --map OpenWorld --route Tools/gam3/open-world-route.csv --seconds 240 --log Saved/Logs/streaming-02.log
```

Keep the turnaround beyond the original cells' loading range and allow enough game seconds for the pawn to walk both legs. Later runs may reuse cached packages, so compare verdicts and arrival checks independently of wall seconds.

## Results

Each waypoint logs the actual pawn position, expected floor height, whether the player source reports completion, and whether the blocking collision is supplied by a streamed cell. The check uses the character capsule's collision responses and movement component's walkable-floor rule at the pawn's actual position. Missing or wrong-height floor fails at arrival, before any settle wait. An arrival waiting on the source is reported separately because the source may still be loading farther ahead.

The kit passes when the ready gate opened successfully, the walk-bot finishes without incidents, every waypoint passes its floor probe, at least one probe stands on streamed collision, both churn minimums are reached, and World Partition reports steady completion after the final waypoint. The final floor is checked again after settling. An ordinary level, disabled streaming, an inactive player source, an empty runtime hash, or a route without observed churn fails with a reason.

| Option | Default | Meaning |
| --- | --- | --- |
| `--floor-tolerance` | 35 | Centimetres of tolerance for the pawn's feet and the floor hit relative to route Z. |
| `--settle-frames` | 10 | Consecutive final ticks where World Partition reports streaming complete. |
| `--min-loads`, `--min-unloads` | 1 each | Minimum observed cell state transitions after the starting snapshot. |
| `--seconds` | 120 | Game-seconds limit for the route and final settle after the start gate. |
| `--ready-timeout` | 600 | Wall-seconds limit for the ready gate. |
| `--timeout` | 900 | Wall-seconds process guard for launch, gate, route and shutdown. |
| `--log` | Unique file under the project log directory | Raw engine log path. |

The baseline, peak and churn count loaded or activated cells in the main World Partition runtime hash, excluding always-loaded cells. Load and unload are transitions between consecutive game-thread samples. A cell loaded and unloaded between samples can be missed. HLOD cells count in the churn and peak metrics. HLOD collision does not qualify as the streamed floor. Game and wall seconds are observations, with no speed threshold.

## Limits

- The kit scans the main hash once per game tick after the gate opens. On very large maps the diagnostics have overhead. Use your performance capture tools for frame budgets.
- This checks one standalone game and the stock player-controller streaming source. It assumes a normally upright `ACharacter` walking in XY. It does not exercise server streaming, vehicle routes, teleport preloading, or old-style non-World-Partition level streaming.
- Churn includes all activity in the main runtime hash during the run, including the effects of other sources or Data Layer changes. Keep the project's starting state and scripted events fixed when comparing two runs.
- UE 5.9 header generation, native compile, and module link passed on macOS. Launcher tests exercise simulated logs. A live World Partition route remains unverified because the editor stopped before runtime initialization on the verification host.
