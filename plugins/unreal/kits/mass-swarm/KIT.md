# mass-swarm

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
  rest with one `BatchUpdateInstancesTransforms`, marking render state dirty once.
- **No allocation in steady state.** The per-mesh transform arrays are reset, not freed, each frame.
- **No shadows, no collision on the swarm by default.** Thousands of shadow casters cost more than the swarm.
  The simulation owns collision.
- **Game thread only.** ISM changes must happen on the game thread; the processor says so
  (`bRequiresGameThreadExecution`), or Mass may run it on a worker thread and crash.

## A level-of-detail ladder (not in this kit yet)

What scales, from close to far:

| Distance | Drawn as | Good for |
| --- | --- | --- |
| Near | A lightweight visualizer Actor (Mass representation) | Skeletal meshes, attachments, close-up detail |
| Mid | Instanced or hierarchical instanced meshes (this kit) | Thousands to tens of thousands, one draw call per mesh |
| Far | Vertex-animated textures or Niagara | Tens of thousands and more, background crowds |

Hydrate an Actor only for the few entities that need per-instance features instances cannot give.

## Limits

- Every instance is rewritten every frame. Static or rarely moving swarms would be cheaper with a dirty flag.
- One component per mesh means one draw call per mesh across the whole world. For very large worlds,
  hierarchical instanced meshes (HISM) or one component per region cull better.
- Per-instance colour (ISM custom data) is not wired; add `SetNumCustomDataFloats` and write it in the same pass.
- No representation LOD, no Mass replication, no animation. See the ladder above.
- Not yet compiled or measured (see `verified` in `kit.json`).
