---
name: unreal-code-first
description: How to write Unreal Engine gameplay as code only - no Blueprint classes, graphs or Blueprint-exposed APIs - with Mass entities (fragments and processors) for anything there are many of, and structured so it survives the engine's next major version. Use when adding or designing any gameplay feature, enemy, projectile, pickup, UI or data in an Unreal project, when tempted to create a Blueprint or expose C++ to Blueprint, when asked about Unreal Engine 6, Verse, Mass, ECS or entities, or when reviewing code for things that will not carry forward.
---

# Code first, entities over actors

Two decisions for every project that uses these kits:

1. **No Blueprints.** Write gameplay, UI, animation control and world generation logic in C++. Keep editable
   inputs in text or native data assets and keep generated level content reproducible from those inputs.
2. **Entities for anything numerous.** Enemies in a crowd, projectiles, pickups, ambient creatures: data in
   fragments, behaviour in processors (the Mass framework), not one Actor each.

Why now: Unreal Engine 6 is reported to drop Blueprints and Actors for entities and components. Code written
as data plus systems carries forward; a Blueprint written today does not. Details and sources:
[references/why-now.md](references/why-now.md).

**Already moving in UE 5.9:** Cascade is a plugin and its spawn functions are deprecated. New effects are Niagara.

## Rules

**No Blueprint, anywhere:**

- No Blueprint classes, level Blueprints, function libraries, widget or animation Blueprints, Blueprint
  interfaces, or Blueprint-defined PCG elements.
- No `BlueprintCallable`, `BlueprintPure`, `BlueprintAssignable`, `BlueprintImplementableEvent`,
  `BlueprintNativeEvent` or `Blueprintable` specifiers. Delegates are native (`DECLARE_MULTICAST_DELEGATE`), bound
  with `AddUObject` or `AddWeakLambda`.
- Classes are referenced by script path, `/Script/MyGame.OrcCharacter`, never by a `BP_..._C` asset path.
- UI is Slate in C++ (the `ready-gate` cover is a small example). HUD text and bars do not need a widget asset.
- Tunable data lives in config (`UCLASS(Config=Game)` and `DefaultGame.ini`), in C++ data asset classes, or in a
  JSON file the game reads. Not in Blueprint defaults.
- Build levels from data with a native C++ generation path. External editor automation can prepare inputs,
  launch commands and verify outputs. Native PCG runs C++ nodes and can store their wiring as generated data.
- **Every saved level uses One File Per Actor** (external actors): each actor is its own small file under
  `Content/__ExternalActors__/`, and the `.umap` holds only the level. A level that keeps its actors inside the
  `.umap` is one binary file every edit rewrites: any two people or agents who touch it conflict, and the conflict
  cannot be merged. Create levels partitioned
  (`LevelEditorSubsystem.new_level(path, is_partitioned_world=True)`) or turn on **Use External Actors** in World
  Settings before the first actor goes in. `gam3 doctor` flags levels with no external actor files.
  A world built entirely at run time from data, with no saved level, is better still: there is nothing to conflict.
- Use animation sequence assets with native playback for simple cases. Implement any required pose evaluation
  or state updates in C++ for more complex cases.
- Do not enable the engine's `BlueprintToolsets` tool plugin; nothing here should be editing Blueprints.

**Entities with Mass:**

- A **fragment** is a plain struct of data per entity. A **tag** is a fragment with no data. A **processor** runs
  a query over every entity that has the fragments it asks for, a chunk at a time.
- Use entities for large or frequently spawned populations. Keep the player's native pawn, controller, game mode
  and local camera thin at the UE 5 world boundary.
- One fact per fragment, small and flat. Behaviour never lives in the fragment.
- Processors do not reach into other gameplay objects mid-loop. Read what they need into fragments first, write
  results out after.
- Keep each Mass entity in fragments through every distance band. Use batched instances, a shared presentation
  layer or Niagara for visual detail at different distances.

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

Keep simulation and drawing in separate processors and measure them separately. A simulation processor
moves entities. A presentation processor reads their transforms after physics. The `mass-swarm` presentation
processor puts the Instanced Static Mesh components on one transient world proxy and updates them in batches.
Its swarm has no per-entity actors, mesh components or collision. Use higher-detail instances near the camera
and cheaper instances, vertex-animated textures or Niagara in farther bands.

## With the other kits

- `perf-pass`: the test room spawns effects, meshes, materials and actor classes. Entities are measured in a
  `play` run: call `UGam3PerfProbe::Mark` when a wave of entities spawns, and compare the `game` column.
- `walk-bot`: drives the player's pawn. Put the game's own rules in its tick hook to check entity behaviour
  (nothing overlapping the player, counts that add up).
- `ready-gate`: hold the gate with a blocker while entities are being created, as for any other loading.
- `mass-swarm`: draws your entities as instances; `gam3.swarm.spawn` and `gam3.swarm.stats` measure a swarm.
- `crowd-steering` moves Mass entities using local separation and bounded arrival before instance drawing.

## Not covered here

Mass representation and LOD, Mass AI (StateTree, ZoneGraph, smart objects) and replication exist in the engine
and were not run for this skill. Verse is not used: its gameplay APIs for the engine are not public.
