# Generate dense worlds with a coarse-to-fine hierarchy

Unreal PCG's useful pattern is hierarchical generation. Run expensive shared rules on broad grids, feed that
data to smaller grids, and generate fine content around streaming sources. Partitioned outputs can stream
with the world. The same strategy works as a project-owned pipeline in the other engines, with different
rendering and residency APIs. [Epic PCG generation modes](https://dev.epicgames.com/documentation/en-us/unreal-engine/using-pcg-generation-modes-in-unreal-engine)

## Build the world in four layers

| Layer | What the builder produces | Runtime responsibility |
| --- | --- | --- |
| Region | Shared elevation datum, drainage, roads and exclusion masks. Continuous climate and biome fields describe the habitat. | Retain the shared field data needed for current terrain and nearby generation. |
| Stand | Forest boundaries, species and age mix, canopy cover and variation. Bake far canopy silhouettes or stand proxies from the accepted source layout. | Keep an independently loadable coarse view where fine cells are pending or unloaded. |
| Woody cell | Stable tree and shrub IDs and transforms, with anchors owned by exactly one cell. Bake durable placements and reserve instanced detail and bounded collision for the active area. | Stream batches, choose the projected-size LOD and apply edit records to the same IDs. |
| Ground detail cell | Grass, litter and small rocks sampled from moisture, slope, canopy and exclusions. Use smaller, transient batches and a terrain material that carries the same cover color at distance. | Thin by spatially stable rank, restrict wind/shadow work to its visible range and clean up after the source leaves. |

Start with a kilometre-scale region index, 256–512 m stand pages, 64–128 m woody batches and smaller grass
patches. These are trial sizes and can vary per target. Use continuous fields across the grids. The ecological
boundary can cross a cache boundary. For minimum spacing and exclusions, read the required neighborhood
outside a tile and emit only anchors in its half-open bounds. Derive persistent IDs from indexed world
anchors, not build order. Rebuild dependent stand proxies when an edit changes the distant silhouette.

Select distance tiers by projected size as well as range. A 5 m crown at 1080p and a 60° vertical field of
view spans about 29 px at 160 m, 5 px at 900 m, and 1 px at 4.2 km when facing the camera. That is why
the ridge can use a stand proxy while an eye-level forest still needs separate trunks, understory and
canopy gaps. Approximate full-circle density estimates guide budgets. At 320 stems per hectare, the first
160 m contains about 2,574 candidate stems and the 160–900 m ring adds about 78,856 before visibility
culling. Render all of that as fine trees only if the target budget actually allows it.

## Make the handoff explicit in every engine

Give each replacement footprint exactly one active representation once it settles. Keep the coarse asset
available while its fine replacement loads. Swap a whole proxy group atomically when only the whole group
can be hidden, or use independently switchable child footprints. At eviction, make coarse coverage visible
before releasing fine resources. Count temporary dual residency in memory. On camera jumps or recipe edits,
invalidate stale work with a cell generation ID. Cap submissions, uploads and activation per frame, and
use separate request and eviction distances to prevent churn.

| Engine | Generation and saved output | Runtime handoff |
| --- | --- | --- |
| **Unreal** | C++ native PCG nodes read region fields, use Grid Size before fine samplers and cull overlapping outputs to the owning bounds. Persist stable batches with the PCG World Partition builder, assign HLOD layers, then build HLODs and cook. Use OFPA for native cell-level actors and keep Mass for interactive populations. | World Partition streams saved batches and generated HLODs. Runtime PCG uses per-grid generation and cleanup radii. Supply a separate C++ coarse proxy path for runtime scatter. The offline HLOD builder operates on saved source content. |
| **Unity** | A C# editor builder writes Terrain heights, tree/detail data and baked coarse stand scenes from the recipe. Keep the source and IDs portable. | A project streamer activates additive tile scenes and independent coarse stand scenes. Budget Terrain or custom batch activation, upload and disposal. Release owned buffers and asset handles as tiles leave. |
| **Godot** | A C++ GDExtension prepares tile arrays and stand proxies. Use a terrain importer and compact, bounded `MultiMesh` batches by cell, species and LOD. | A project scheduler prepares data in workers and budgets main-thread activation. Use visibility ranges for resident stand proxies and explicit page readiness for eviction. MultiMesh culling is per batch. |
| **Three.js** | Export tile data and coarse stand geometry ahead of time. Decode typed buffers in a worker or generate them from the same portable C++ core compiled to WASM. | The app owns `InstancedMesh` bounds, page fetch and upload limits, proxy switching and eviction. Keep coarse meshes separate and dispose evicted resources with shared assets reference-counted. |

[Epic PCG with World Partition](https://dev.epicgames.com/documentation/unreal-engine/using-pcg-with-world-partition-in-unreal-engine) ·
[Epic HLOD](https://dev.epicgames.com/documentation/unreal-engine/world-partition-hierarchical-level-of-detail-in-unreal-engine) ·
[Unity scene lifetime](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/SceneManagement.SceneManager.UnloadSceneAsync.html) ·
[Godot visibility ranges](https://docs.godotengine.org/en/stable/tutorials/3d/visibility_ranges.html) ·
[Three.js disposal](https://threejs.org/manual/pages/how-to-dispose-of-objects.html)

## Prove generation and then prove the actual engine

The [C++ hierarchy probe](../evals/world-hierarchy/README.md) builds continuous stand fields, generates fine
placements with seam-safe spacing and replays a capped activation and eviction route over provisioned coarse
pages. Use its row export to check agreement of source placements before comparing native rendering paths.

Keep the four detailed 256 m terrain tiles for eye-level forest, clearing, seam and collision inspection.
Their 512 m footprint is too small to show the recipe's actual 900 m to 4.2 km handoff. Surround them with
coarse-only stands and add one detailed destination across the threshold. Walk the seams, turn quickly,
fly past the ridge, and return after unloading. Include a delayed-load or teleport case. Repeat at target
quality in each packaged engine and record whether the canopy disappears, spikes appear, old cells persist,
or buffers accumulate. Require repeatable IDs and stable source coverage separately from measured
foliage and shadow GPU time, frame-time tails and peak resident plus in-flight memory.

## Match the scale and the scene detail

Epic's UE 5.2 PCG short is a reference for visual coverage. In the Electric Dreams sample, the procedural
level covers 4 × 4 km with World Partition streaming disabled. The breakdown includes a layered cliff
assembly, a dense forest, and ground rules that place plants on rocky surfaces. We can use native C++
PCG to drive original equivalents of those assemblies and site rules. Add terrain relief, rock and vegetation
assemblies, closed canopy over substantial stands, understory, ground cover and habitat variation before
judging the ridge and the forest floor. [Epic's PCG short](https://www.youtube.com/shorts/kjD5qJTLTFQ) ·
[Electric Dreams levels](https://dev.epicgames.com/documentation/unreal-engine/electric-dreams-environment-in-unreal-engine) ·
[Electric Dreams PCG breakdown](https://dev.epicgames.com/documentation/en-us/unreal-engine/procedural-content-generation-in-electric-dreams)

Carry the two results into separate tests. The C++ probe can generate 1.45 million source trees across the
8.192 km world and step simulated fine-cell ownership. The native scene must show detailed stands and cliffs,
prove distant coverage from a ridge, and hold the budget while streaming between detailed destinations.
Report source counts, camera-visible detail, resident resources, and GPU measurements separately.
