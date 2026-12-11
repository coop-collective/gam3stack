# Native tools for the same world recipe

The recipe describes world geometry, placement intent and distance budgets. Keep the generated tile contract
in metres on an X/Z ground plane and convert axes, units and origin at the engine boundary. For the supplied
seeded terrain sampler, tile `(x, z)` has its center at `(x × tileSize, z × tileSize)` and its southwest
corner one half tile lower on both axes. Load the saved metadata rather than inferring positions from filenames.

## Plan a landform and a path

In the [example recipe](../assets/temperate-valley.json), the saddle trail runs from the forest edge through
the saddle to the meadow. Its optional `terrainIntent` object takes `version: 1` and a `landform` of
`plains`, `mountains`, or `ravine`. A landform alone is enough. To add landmarks, supply `places` with unique
IDs and absolute `xzM` coordinates in world metres. A place may lie on the outer terrain edge. To add a
path, supply a unique path ID and at least two place IDs in travel order in `via`. Set `widthM` to the full
cleared tread width and `maxGrade` to the largest intended absolute rise divided by horizontal run.
A grade of 0.12 allows 12 m of height change per 100 m of horizontal travel.
Use optional `maxCutM` and `maxFillM` to specify the largest acceptable terrain displacement in each direction.

The planner resolves each path to its ordered `waypointsM` in `world-plan.json`. The four-tile pilot uses
the seeded height sampler. To bake a ravine with graded, cleared trails, pass the plan to the
[dense C++ exporter](dense-ravine.md#bake-a-trail-through-named-places). All four engines read its
terrain and vegetation files. Plains and mountains are currently planning choices only.

Always carry landmarks between tools in world metres. The seeded pilot centers tile `(0, 0)` on the origin,
so the southwest corner of its example 256 m tile lies at `(-128, -128)`. The dense C++ exporter places the
southwest corner of its 128 m cell `(0, 0)` at `(0, 0)`. Look up points using each exporter's actual bounds.

## Choose a terrain-generation recipe

Treat the landform as a regional shape and drainage problem before dividing it into engine tiles. Solve shared
heights, biome masks, paths and stable vegetation IDs once; tile boundaries should only affect packaging and
streaming. Terrain Sketching is a useful model for tracing a desired silhouette and authoring features in a
map view, while hydrology-driven methods provide connected river networks and erosion methods shape the
surrounding relief. [Terrain Sketching](https://pubs.cs.uct.ac.za/id/eprint/516/1/terrsketch.pdf) ·
[Hydrology-driven terrain generation](https://perso.liris.cnrs.fr/egalin/Articles/2013-river-networks.pdf) ·
[Terrain erosion](https://onlinelibrary.wiley.com/doi/abs/10.1111/cgf.12820)

| Intent | Generation recipe | Current gam3stack support |
|---|---|---|
| Plains | Low-amplitude, broad height variation; define shallow drainage first, then add subtle rises and moisture-driven biome masks. Keep long sightlines open so the ground reads as a plain. | The planner accepts `plains`; a dense terrain exporter and engine builds remain future work. |
| Mountains | Place primary ridge and pass anchors, add regional uplift and erosion, then preserve the important crest line in every distant terrain tier. | The planner accepts `mountains`; the ravine exporter has highland ridges, benches, escarpments and regional strata, but no general mountain exporter yet. |
| Valleys and ravines | Solve a connected drainage graph first. Set channel gradient, cross-section and floodplain width by reach. Use terrain for banks and standalone rock geometry for shelves and overhangs. | The dense ravine exporter bakes creek and tributary cuts, planted banks and shelves, horizon terrain and canopy into shared engine packs. |
| Trails | Author ordered world-metre waypoints, grade the complete tread, blend shoulders, and apply the same full-width vegetation exclusion at every detail tier. Track grade, cut and fill limits. | The shared plan resolves paths; the ravine exporter bakes and checks a 95 m cross-cell saddle trail in the seed-42 sample. |
| Concept-art layout | Trace the skyline from a fixed camera, then place waterways, paths and landmarks on a world-metre plan. Solve the whole watershed before exporting shared-edge cells; keep stable IDs for repeatable placements. | The place/path plan supports authored anchors, but tracing and image-guided terrain fitting are not implemented as a tool yet. |

Keep these capability labels literal in demos: a planned landform is not a generated engine world. For the
current production example, use the baked 16 km ravine and its shared terrain and foliage packs. The [Poly
Haven CC0 art palette](dense-ravine.md)
provides consistent trees, grasses, rock, vines and PBR ground surfaces across the preview and engine adapters.

## Plan shared vegetation

For the same forest, export shared elevation, biome and exclusion masks, a species and asset palette, and
target densities per stand. If the four builds need the exact same tree locations, bake stable IDs, poses and
asset keys once and import that placement file. To compare each engine's native scatter, use the same masks,
density, crown sizes and review camera positions. Record actual stem count and canopy cover in the reference
plots for each build.

In the example recipe, the canopy starts with individual mesh trees within 160 m, uses low meshes or impostors
to 900 m, then uses stand proxies at a distance. Grass uses full clumps near the camera, a stable thinned
subset farther out, and terrain cover for the vista. Apply those as initial trial distances. Tune the transitions
at the target camera height, field of view, resolution and shadow quality in each renderer.

## Unreal Engine

Use Landscape plus partitioned, hierarchical PCG in a World Partition map with One File Per Actor. Use the
large grids for biome areas, roads and shared constraints. Generate small-grid trees, shrubs and material
details after sampling the same landscape layers or biome masks. Where inputs overlap, keep only objects
whose anchors belong to the current cell. Use native static mesh instancing for vegetation and Mass for large
interactive populations. Keep any necessary cell-level actors native and externally packaged.
[Epic PCG overview](https://dev.epicgames.com/documentation/unreal-engine/procedural-content-generation-overview-for-unreal-engine) ·
[Generation modes](https://dev.epicgames.com/documentation/en-us/unreal-engine/using-pcg-generation-modes-in-unreal-engine) ·
[Biome Core and Sample](https://dev.epicgames.com/documentation/en-us/unreal-engine/procedural-content-generation-pcg-biome-core-and-sample-plugins-reference-guide-in-unreal-engine)

Implement project generation and runtime logic in C++. Build reusable PCG nodes as native `UPCGSettings`
and `IPCGElement` implementations, configure the graph from the recipe in C++, and control generation using
the native `UPCGComponent` API. A PCG graph can hold the wiring for native nodes as a generated data asset.
Use no Blueprint classes, events, functions, animation graphs, or Blueprint-defined PCG elements. For an
explicit placement import, a C++ builder can populate per-cell ISM/HISM batches directly.
[PCG settings C++ API](https://dev.epicgames.com/documentation/unreal-engine/API/Plugins/PCG/UPCGSettings) ·
[PCG component C++ API](https://dev.epicgames.com/documentation/unreal-engine/API/Plugins/PCG/UPCGComponent)

Use `PCGWorldPartitionBuilder` to persist appropriate generated content from a partitioned graph. Assign
Data Layers and HLOD Layers, then run `WorldPartitionHLODsBuilder` for distant clusters, using the arguments
the installed engine requires. Let runtime generation place disposable fine details with per-grid generation
and cleanup radii around player sources. Use a CPU or baked path for collision, navigation and persistence.
Test GPU Static Mesh Spawner support, limits and transfers on the actual target before adopting it for visual
detail. [Builder commandlets](https://dev.epicgames.com/documentation/en-us/unreal-engine/world-partition-builder-commandlet-reference) ·
[PCG with World Partition](https://dev.epicgames.com/documentation/unreal-engine/using-pcg-with-world-partition-in-unreal-engine) ·
[PCG GPU processing](https://dev.epicgames.com/documentation/unreal-engine/using-pcg-with-gpu-processing-in-unreal-engine)

The gam3stack `world-landscape` kit is a one-Landscape editor automation baseline. Use its terrain data and
review loop as references for the project's C++ multi-tile importer and PCG setup. Measure with `streaming-qa`
and `perf-pass` in the running level. For an existing four-engine dense-world path, start with the
[Unreal ravine kit](../../../plugins/unreal/kits/ravine-world/KIT.md) and its shared
[C++ pack workflow](dense-ravine.md).

## Unity

Use a C# editor builder to create adjacent Terrain objects from the same elevation datum and vertex spacing,
set their neighbors and write coherent splat layers, `TerrainData.SetTreeInstances` and
`TerrainData.SetDetailLayer`. Normalize heights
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
For farther stands, test a baked canopy or stand proxy in a coarser additive scene. The existing multi-cell
adapter is the [Unity ravine kit](../../../plugins/unity/kits/ravine-world/KIT.md), which builds native
TerrainData for fine ground and streamed meshes for coarser tiers. Set and record `heightmapPixelError` for
matched Player captures; Unity's default Terrain detail can otherwise differ from the shared R16 surface.

## Godot

Use a C++ GDExtension for the generator and importer. Build terrain meshes per shared-edge tile or use a plugin
such as Terrain3D with a compatible project, importer and renderer. Batch scatter by tile, species and
representation using `MultiMeshInstance3D`, with a conservative
AABB for the full local batch. A MultiMesh culls as one unit. Create visibility ranges for small cluster proxies
and keep collision and navigation close to the player. Perform CPU tile preparation off the interaction path,
then bound scene and resource activation by frame. Test layout, seams and lifetime in the exported game.
[C++ GDExtension](https://docs.godotengine.org/en/stable/tutorials/scripting/cpp/gdextension_cpp_example.html) ·
[MultiMesh optimization](https://docs.godotengine.org/en/stable/tutorials/performance/using_multimesh.html) ·
[Visibility ranges](https://docs.godotengine.org/en/stable/tutorials/3d/visibility_ranges.html) ·
[Terrain3D import](https://github.com/TokisanGames/Terrain3D/blob/main/doc/docs/import_export.md)

For the shared dense pack and runtime route, use the [Godot GDExtension adapter](../adapters/godot/README.md).

## Three.js

Bake or progressively request terrain, shared assets and placement buffers by cell in the JavaScript or
TypeScript integration. Build one `InstancedMesh`
per visible cell, geometry and material for an initial baseline. Refresh bounds when its transforms change.
Cull and select tiers by cell, cap resident cells and queued uploads, and release per-cell GPU resources on
eviction. Reference-count shared geometry and material resources across cells. Consider WebGPU compute for
scatter or culling only after a profile shows the existing CPU or upload path is limiting the target.
[InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html) ·
[WebGPURenderer](https://threejs.org/manual/pages/webgpurenderer)

Use gam3stack's Foliage Range for a raw WebGL 2 comparison of two grass and two tree tiers. A Three.js
integration needs its own streaming and runtime measurement. The existing world-pack path is the
[Three.js adapter](../adapters/threejs/README.md).

## Compare engine workloads fairly

The shared pack fixes terrain samples, placements and their world-space ownership. It does not fix how many
cells each engine keeps active or which radius promotes a placement to a finer tier. Unreal uses radii in
world metres; Godot, Unity and Three.js expose cell or page rings. Record the effective radii in metres,
settled fine/medium/horizon counts, viewport, renderer and asset set with every comparison. On the regional
creek checkpoint, Godot retained 40 medium cells while Unity and Three.js retained 72; these are different
streaming workloads, so their frame rates are not directly comparable. Treat headless decode and topology
timings as CPU adapter measurements. A target-device Player or packaged-game capture is still required for
render and GPU frame-time comparisons.

## Share the generator in C++ if placements must match

A portable C++ library or offline command-line tool can generate the height, masks and placements once.
An Unreal module and a Godot GDExtension can call the library directly. A Unity C# adapter can consume its
files or call a native plugin. Three.js can consume the same files or call the generator as WebAssembly from
a JavaScript worker. The adapters own tile lifecycle, renderer resources, collision and LOD selection in each
engine. [Unity native plugins](https://docs.unity3d.com/6000.0/Documentation/Manual/plug-ins-native.html) ·
[Emscripten C++ bindings](https://emscripten.org/docs/porting/connecting_cpp_and_javascript/embind.html)
