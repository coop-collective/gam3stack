---
name: unreal-code-first
description: How to write Unreal Engine gameplay as code only - no Blueprint classes, graphs or Blueprint-exposed APIs - with Mass entities (fragments and processors) for anything there are many of, and structured so it survives the engine's next major version. Use when adding or designing any gameplay feature, enemy, projectile, pickup, UI or data in an Unreal project, when tempted to create a Blueprint or expose C++ to Blueprint, when asked about Unreal Engine 6, Verse, Mass, ECS or entities, or when reviewing code for things that will not carry forward.
---

# Code first, entities over actors

Two decisions for every project that uses these kits:

1. **No Blueprints.** Gameplay, UI and data are C++ and text. An agent cannot read, diff, review or merge a
   Blueprint: it is a binary asset edited in a graph. Everything an agent writes must be text.
2. **Entities for anything numerous.** Enemies in a crowd, projectiles, pickups, ambient creatures: data in
   fragments, behaviour in processors (the Mass framework), not one Actor each.

Why now: Unreal Engine 6 is reported to drop Blueprints and Actors for entities and components. Code written
as data plus systems carries forward; a Blueprint written today does not. Details and sources:
[references/why-now.md](references/why-now.md).

**Already moving in UE 5.9:** Cascade is a plugin and its spawn functions are deprecated. New effects are Niagara.

## Rules

**No Blueprint, anywhere:**

- No Blueprint classes, level Blueprints, Blueprint function libraries, widget Blueprints or Blueprint interfaces.
- No `BlueprintCallable`, `BlueprintPure`, `BlueprintAssignable`, `BlueprintImplementableEvent`,
  `BlueprintNativeEvent` or `Blueprintable` specifiers. Delegates are native (`DECLARE_MULTICAST_DELEGATE`), bound
  with `AddUObject` or `AddWeakLambda`.
- Classes are referenced by script path, `/Script/MyGame.OrcCharacter`, never by a `BP_..._C` asset path.
- UI is Slate in C++ (the `ready-gate` cover is a small example). HUD text and bars do not need a widget asset.
- Tunable data lives in config (`UCLASS(Config=Game)` and `DefaultGame.ini`), in C++ data asset classes, or in a
  JSON file the game reads. Not in Blueprint defaults.
- Levels are built from data and script (`world-landscape`, editor Python), so they can be rebuilt and reviewed.
- Animation is the one place an asset graph is still hard to avoid. Keep it to a pose graph with no event graph:
  every variable is set from a C++ `UAnimInstance` subclass. Prefer playing sequences from code or motion
  matching assets where the game allows.
- Do not enable the engine's `BlueprintToolsets` tool plugin; nothing here should be editing Blueprints.

**Entities with Mass:**

- A **fragment** is a plain struct of data per entity. A **tag** is a fragment with no data. A **processor** runs
  a query over every entity that has the fragments it asks for, a chunk at a time.
- Use entities when there are many of a thing or it has no need of a full Actor: more than a few dozen of
  anything, anything spawned and destroyed constantly. The player's pawn, controller and game mode stay Actors
  on UE 5; keep them thin.
- One fact per fragment, small and flat. Behaviour never lives in the fragment.
- Processors do not reach into other gameplay objects mid-loop. Read what they need into fragments first, write
  results out after.
- Give an entity an Actor or a mesh only for what the player can see up close (Mass representation and LOD).

**Keep the rules of the game out of engine classes:**

- Damage formulas, cooldowns, loot tables, wave schedules: plain C++ structs and free functions that take and
  return data. No `AActor*`, no `UWorld*` in their signatures. These are the parts worth carrying to any engine
  version, and they can be tested without starting the engine.
- Engine classes (subsystems, processors, the pawn) are adapters: they gather data, call the plain code, apply the
  result.
- Prefer subsystems (`UWorldSubsystem`, `UGameInstanceSubsystem`) to manager Actors placed in levels.

## Writing Mass code

Read [references/mass-setup.md](references/mass-setup.md) before writing the first fragment or processor: the
module dependencies, the `MassGameplay` plugin that must be enabled (without it no processor runs, with no
warning), and a compiled example. Read [references/mass-lessons.md](references/mass-lessons.md) when the
simulation must replay exactly, run at scale, or feed a server.

## Drawing many entities

The simulation is rarely the cost; drawing is. Keep the two in separate processors: simulation processors
move entities and hold no rendering state, and one presentation processor reads their transforms after physics
and draws them. The `mass-swarm` kit is that presentation processor: one Instanced Static Mesh per mesh on one
proxy actor, instances kept and batch-updated rather than cleared and re-added every frame, no shadows or
collision on the swarm. Scale by distance: a lightweight Actor only for the few up close, instances for the
thousands in view, vertex-animated textures or Niagara for the far crowd.

## With the other kits

- `perf-pass`: the test room spawns effects, meshes, materials and actor classes. Entities are measured in a
  `play` run: call `UGam3PerfProbe::Mark` when a wave of entities spawns, and compare the `game` column.
- `walk-bot`: drives the player's pawn. Put the game's own rules in its tick hook to check entity behaviour
  (nothing overlapping the player, counts that add up).
- `ready-gate`: hold the gate with a blocker while entities are being created, as for any other loading.
- `mass-swarm`: draws your entities as instances; `gam3.swarm.spawn` and `gam3.swarm.stats` measure a swarm.

## Not covered here

Mass representation and LOD, Mass AI (StateTree, ZoneGraph, smart objects) and replication exist in the engine
and were not run for this skill. Verse is not used: its gameplay APIs for the engine are not public.
