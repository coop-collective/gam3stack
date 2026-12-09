# mass-swarm

Use `Gam3SwarmInstanceUpdate` CPU events in Unreal Insights to time each mesh batch. Swarm spawning keeps the
Mass creation context alive until all new fragments are initialized. The timings below come from the earlier
build described in the measurement section.

Draws Mass entities as instances of a few meshes, so a crowd of tens of thousands costs a few draw calls and
almost nothing per entity. Use it for anything there are many of and that the player does not inspect up close:
enemies in a horde, projectiles, pickups, ambient creatures.

It is the presentation half only. Your simulation processors move the entities and decide what they do; this
kit reads their transforms after physics and draws them. That split is the point: the simulation holds no
rendering state, so it can run headless on a server, replay exactly, and be tested without a renderer.

## What you get

| File | What it does |
| --- | --- |
| `Gam3SwarmFragments.h` | `FGam3SwarmVisualFragment` (which mesh, draw scale), `FGam3SwarmHiddenTag` (do not draw), `FGam3SwarmDriftFragment` (test movement only) |
| `Gam3SwarmRenderProcessor.h/.cpp` | `UGam3SwarmRenderProcessor`: after physics, on the game thread, mirrors every visible entity's transform into one `UInstancedStaticMeshComponent` per configured mesh, on one transient proxy actor. `UGam3SwarmSettings` lists the meshes in `DefaultGame.ini` |
| `Gam3SwarmSubsystem.h/.cpp` | `UGam3SwarmSubsystem::SpawnSwarm` / `ClearSwarm`, and the console commands `gam3.swarm.spawn <count> [mesh] [radius]`, `gam3.swarm.clear`, `gam3.swarm.stats` |
| `Gam3SwarmDriftProcessor.h` | Moves test entities so a measurement has motion. Your entities do not use it |

## Why it is built this way

- **No Actor per entity.** An Actor costs per object (tick, components, transform updates). An instance costs
  per mesh. Thousands of Actors is the usual reason a Mass project is slow while its processors are cheap.
- **Instances are kept, not rebuilt.** Clearing and re-adding every instance each frame rebuilds the instance
  buffer and its bounds every frame; at tens of thousands that dominates the frame. The processor grows or
  shrinks each component only by the difference (removing from the end so no index moves) and updates the
  rest with one `BatchUpdateInstancesTransforms`.
- **No allocation in steady state.** The per-mesh transform arrays are reset, not freed, each frame.
- **No shadows, no collision on the swarm by default.** Thousands of shadow casters cost more than the swarm.
  The simulation owns collision.
- **Out of the global lighting paths.** The components do not affect distance-field lighting or dynamic indirect
  lighting and are not visible to ray tracing. With those on, 50,000 small moving cubes cost 88 ms of GPU time
  per frame; with them off, 5 ms.
- **No full render-state rebuild per frame.** Transforms go through `BatchUpdateInstancesTransforms` with
  `bMarkRenderStateDirty = false`; the instance update path sends the changed transforms itself. Marking the
  render state dirty every frame halved the frame rate at 50,000 instances.
- **Game thread only.** ISM changes must happen on the game thread; the processor says so
  (`bRequiresGameThreadExecution`), or Mass may run it on a worker thread and crash.

## Before you enable it in an existing Mass game

- **Mass processors only run in game and PIE worlds.** In the editor world, entities are created but no
  processor runs, so nothing is drawn. The console commands therefore act on a PIE or game world only.
- **Enabling MassGameplay starts Mass processing phases in every game world.** Code that already uses
  `FMassEntityManager` directly from its own tick functions (for example `CreateEntity` or `DestroyEntity` from a
  world subsystem's tick) can then run while a phase is processing and stop the engine with
  `Assertion failed: IsProcessing() == false … Synchronous API function CreateEntity called during mass
  processing. Use asynchronous API instead.` Move those calls to the entity manager's command buffer
  (`EntityManager.Defer()`), or into a processor, before enabling this kit.

## Measured (UE 5.9, Linux, RTX PRO 6000)

A PIE world on an empty map, camera 6,000 units above the swarm disc, 1 player, simulation = the test drift
processor:

| Entities | Frame rate | GPU ms | Render processor ms | Simulation ms | Instances drawn |
| --- | --- | --- | --- | --- | --- |
| 500 | 107 | 4.1 | 0.05 | 0.006 | 500 |
| 5,000 | 109 | 4.2 | 0.28 | 0.035 | 5,000 |
| 50,000 | 65 | 5.0 | 4.9 | 0.44 | 50,000 |
| 100,000 | 37 | 6.0 | 8.8 | 0.73 | 100,000 |

Above about 50,000 the render processor's game-thread pass is the cost, not the GPU and not the simulation.
That is where to stop rewriting every instance every frame (next section).

## A level-of-detail ladder (not in this kit yet)

What scales, from close to far:

| Distance | Drawn as | Good for |
| --- | --- | --- |
| Near | A lightweight visualizer Actor (Mass representation) | Skeletal meshes, attachments, close-up detail |
| Mid | Instanced or hierarchical instanced meshes (this kit) | Thousands to tens of thousands, one draw call per mesh |
| Far | Vertex-animated textures or Niagara | Tens of thousands and more, background crowds |

Hydrate an Actor only for the few entities that need per-instance features instances cannot give.

## Limits

- Every instance is rewritten every frame (about 0.09 ms per 1,000 instances on the game thread). Static or rarely
  moving swarms would be cheaper with a dirty flag, and far swarms with GPU-side motion (vertex animation, Niagara).
- One component per mesh means one draw call per mesh across the whole world. For very large worlds,
  hierarchical instanced meshes (HISM) or one component per region cull better.
- Per-instance colour (ISM custom data) is not wired; add `SetNumCustomDataFloats` and write it in the same pass.
- No representation LOD, no Mass replication, no animation. See the ladder above.
- Measured on Linux only (see `verified` in `kit.json`).
