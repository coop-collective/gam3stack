# Native tools for the same world recipe

The recipe describes world geometry, placement intent and distance budgets. Keep the generated tile contract
in metres on an X/Z ground plane and convert axes, units and origin at the engine boundary. For the supplied
seeded terrain sampler, tile `(x, z)` has its center at `(x × tileSize, z × tileSize)` and its southwest
corner one half tile lower on both axes. Load the saved metadata rather than inferring positions from filenames.

## Unreal Engine

Use Landscape plus partitioned, hierarchical PCG in a World Partition map with One File Per Actor. Use the
large grids for biome areas, roads and shared constraints. Generate small-grid trees, shrubs and material
details after sampling the same landscape layers or biome masks. Where inputs overlap, keep only objects
whose anchors belong to the current cell. Prefer native PCG graph assets, static mesh instancing and
engine-side C++ where code is needed. Give gameplay entities their own Mass or gameplay representation.
[Epic PCG overview](https://dev.epicgames.com/documentation/unreal-engine/procedural-content-generation-overview-for-unreal-engine) ·
[Generation modes](https://dev.epicgames.com/documentation/en-us/unreal-engine/using-pcg-generation-modes-in-unreal-engine) ·
[Biome Core and Sample](https://dev.epicgames.com/documentation/en-us/unreal-engine/procedural-content-generation-pcg-biome-core-and-sample-plugins-reference-guide-in-unreal-engine)

Use `PCGWorldPartitionBuilder` to persist appropriate generated content from a partitioned graph. Assign
Data Layers and HLOD Layers, then run `WorldPartitionHLODsBuilder` for distant clusters, using the arguments
the installed engine requires. Let runtime generation place disposable fine details with per-grid generation
and cleanup radii around player sources. Use a CPU or baked path for collision, navigation and persistence.
Test GPU Static Mesh Spawner support, limits and transfers on the actual target before adopting it for visual
detail. [Builder commandlets](https://dev.epicgames.com/documentation/en-us/unreal-engine/world-partition-builder-commandlet-reference) ·
[PCG with World Partition](https://dev.epicgames.com/documentation/unreal-engine/using-pcg-with-world-partition-in-unreal-engine) ·
[PCG GPU processing](https://dev.epicgames.com/documentation/unreal-engine/using-pcg-with-gpu-processing-in-unreal-engine)

The gam3stack `world-landscape` kit is a one-Landscape terrain and PCG baseline. Its independent build stages
let an agent change terrain, light or scatter separately. Build the multi-tile import and PCG partitioning in
the game project. Measure with `streaming-qa` and `perf-pass` in the running level.

## Unity

Create adjacent Terrain objects from the same elevation datum and vertex spacing, set their neighbors and
write coherent splat layers, `TerrainData.SetTreeInstances` and `TerrainData.SetDetailLayer`. Normalize heights
using a common vertical origin and range or explicitly verify reconstructed world elevations coincide at each
seam. Use additive scenes or project streaming for tile lifetime and keep shared prototype assets resident only
as long as needed. Start with Terrain trees and detail rendering on the chosen pipeline. For forests made of
gameplay meshes, explicitly test the chosen batching or Entities Graphics path against that baseline.
[TerrainData](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/TerrainData.html) ·
[SetTreeInstances](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/TerrainData.SetTreeInstances.html) ·
[SetDetailLayer](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/TerrainData.SetDetailLayer.html)

The `terrain-from-data` kit builds one Terrain and provides a capture loop. Add tree and detail outputs to the
project builder, keep the same source data, and use a Player fly-by for actual grass rendering and streaming
behavior. For SpeedTree, compare the authored `LODGroup` and billboard with a custom far tier on the same trees.

## Godot

Build terrain meshes per shared-edge tile or use a plugin such as Terrain3D with a compatible project, importer
and renderer. Batch scatter by tile, species and representation using `MultiMeshInstance3D`, with a conservative
AABB for the full local batch. A MultiMesh culls as one unit. Create visibility ranges for small cluster proxies
and keep collision and navigation close to the player. Perform CPU tile preparation off the interaction path,
then bound scene and resource activation by frame. Test layout, seams and lifetime in the exported game.
[MultiMesh optimization](https://docs.godotengine.org/en/stable/tutorials/performance/using_multimesh.html) ·
[Visibility ranges](https://docs.godotengine.org/en/stable/tutorials/3d/visibility_ranges.html) ·
[Terrain3D import](https://github.com/TokisanGames/Terrain3D/blob/main/doc/docs/import_export.md)

## Three.js

Bake or progressively request terrain, shared assets and placement buffers by cell. Build one `InstancedMesh`
per visible cell, geometry and material for an initial baseline. Refresh bounds when its transforms change.
Cull and select tiers by cell, cap resident cells and queued uploads, and release per-cell GPU resources on
eviction. Reference-count shared geometry and material resources across cells. Consider WebGPU compute for
scatter or culling only after a profile shows the existing CPU or upload path is limiting the target.
[InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html) ·
[WebGPURenderer](https://threejs.org/manual/pages/webgpurenderer)

Use gam3stack's Foliage Range for a raw WebGL 2 comparison of two grass and two tree tiers. A Three.js
integration needs its own streaming and runtime measurement.
