# Benchmark tree impostors against native foliage

Run each comparison within one engine and renderer. An octahedral impostor can trade mesh and shadow work
for atlas sampling, alpha overdraw and texture memory. It earns its place when the furthest trees look right
and the frame actually costs less on the target hardware.

## Choose the native comparison

| Engine and workload | Baseline | Candidate |
| --- | --- | --- |
| Unreal 5.9, conventional foliage | PCG/ISM with the original authored mesh LODs or existing billboard | The same PCG/ISM with Epic's Upper Hemisphere Impostor as the last LOD |
| Unreal 5.9, custom impostor | Epic's native Impostor Baker atlas and material | The custom atlas and shader at equivalent texture budget, angles and visual quality |
| Unreal 5.9, Nanite-capable target | The shipping Nanite foliage setup. Include experimental Nanite Foliage assemblies, voxels and skinned wind separately if the project could adopt them | The best quality-matched impostor setup from the two tests above |
| Unity 6, SpeedTree | A SpeedTree prefab with its authored `LODGroup`, wind, native terminal billboard if present, and the shipping submission path | The same source and near LODs with an octahedral last LOD, using the same submission path where supported |
| Unity 6, other Terrain trees | The original tree prototype and Terrain's native mesh-to-billboard path where supported | The same source and placement with a custom last LOD |

Epic describes its three-view blend as generally faster than its traditional multi-card billboard setup, with
a single-view path on mobile. That evidence applies to these two Epic implementations. Nanite Foliage uses
triangles and then voxels to preserve the canopy and motion at distance. Its authoring and hardware differ
from a conventional mesh LOD swap. UE's World Partition HLODs test a different question. Measure their cell
handoff and residency on a separate route and state which representation the HLOD draws.
[Epic Impostor Baker](https://dev.epicgames.com/documentation/en-us/unreal-engine/impostor-baker-plugin-in-unreal-engine) ·
[Nanite Foliage](https://dev.epicgames.com/documentation/en-us/unreal-engine/nanite-foliage) ·
[World Partition HLOD](https://dev.epicgames.com/documentation/en-us/unreal-engine/world-partition-hierarchical-level-of-detail-in-unreal-engine)

For an impostor using tighter geometry around the tree silhouette, first compare the same atlas and shader on
a regular card and on fitted strips. Fit the geometry conservatively across the frames used in each blend so
branches at intermediate angles still show. A GPU capture can tell whether reduced masked pixel work offsets
the extra vertices. Then compare the best result with the engine-native paths above.
[Kvyverse tree impostors](https://kvyverse.com/octahedral-tree-impostors) ·
[Author's technical notes](https://x.com/vladkrutenyuk/status/2127454082696991104)

The [headless comparison](../evals/render-workloads/README.md#tree-cards) makes that tradeoff measurable
with synthetic silhouettes before building assets. Eight strips reduced projected samples by 44.3% in the
1,100-tree overlap fixture, with 16 triangles per tree compared to two on the reference card.
The [large-world viewer](../evals/large-world/README.md) exercises the same geometry choice and grass
distance tiers across a larger fly-by. It provides a browser workload before testing the native paths below.

The ravine's 4 km Metal pass compares the paired canopy with an offline-baked octahedral atlas on the
same placements. The simpler plane lowers GPU time in the isolated horizon pass. The creek angle has weaker
silhouette overlap and looks up into the canopy. Include a below-center view when deciding between upper-
hemisphere and full-sphere artwork. Keep the comparison within native ISM in Unreal or within the existing
instanced draws in Unity to isolate the representation. Follow the C++ workflow by baking offline because
the installed Epic editor baker uses utility Blueprints. [Ravine measurements](../evals/render-workloads/README.md#octahedral-canopy-on-metal)

Unity Terrain's Billboard Start, Fade Length, Tree Distance and Max Mesh Trees have no effect on SpeedTree
prototypes in Unity 6.6. Use their `LODGroup` settings and check that the imported asset actually has a
billboard. If a custom `MeshRenderer` requires replacing terrain-tree submission with manual instancing,
benchmark that submission change on its own where possible. Report any combined comparison as a choice
between whole rendering paths. [Terrain settings](https://docs.unity3d.com/6000.6/Documentation/Manual/terrain-OtherSettings.html) ·
[SpeedTree importer](https://docs.unity3d.com/6000.6/Documentation/Manual/SpeedTreeImporter-Model.html)

One published Unity 6.3 vendor run shows why GPU and frame time both matter. In a 150,000-tree scene, a
custom terrain renderer lowered frame time from 43.4 to 19.5 ms while GPU time rose from 17.9 to 19.2 ms.
Those numbers include changes to culling and submission. Use them as evidence that the bottleneck can shift.
[Havoila's measured results, pp. 37–38](https://havoila.com/assets/drop-in-terrain-renderer/DropInTerrainRenderer_Documentation.pdf#page=37)

## Run one forest on a real target

1. Save a deterministic placement list with one source species, stable transforms and two densities. Keep
   instance count, culling, shadows, wind, light, and screen resolution fixed between paired trials. Record
   engine version, pipeline, graphics API and device. For an atlas or mesh comparison, use the same asset,
   verify per-species bounds and aim for the same visual quality at the transition. Note any substitutions
   needed for a Nanite-specific asset and assess that row at matched canopy appearance.
2. Use a fixed camera route that dwells on a sparse far view, fills the frame with overlapping crowns,
   crosses the swap in both directions and pans across the stand. Save matching frames with silhouettes and
   moving shadows. Keep a steady resident run for renderer costs. Run a separate traversal for actual asset
   streaming and HLOD costs if the world uses them. Include wind speed and a steep camera angle when those
   affect the shipped game.
3. Warm each variant. Collect at least three alternating paired trials per density. Close unrelated work and
   use the same build type. Start with [Unreal's tree setup](../plugins/unreal/skills/unreal-performance/references/foliage-impostors.md).
   Compare its named reports with `compare_flybys.mjs --suite`. In Unity, preserve the `.json` route and use
   the same `--size` and `--player` settings for both variants. Use the named report files and compare each
   matched leg across the same pairs. [Unity perf-pass](../plugins/unity/kits/perf-pass/KIT.md#the-data-file)

   ```sh
   node Tools/gam3/unity_perf.mjs --scenario flyby --data Gam3Perf/foliage-flyby.json --size 1920x1080 --player --name trees-native-01
   node Tools/gam3/unity_perf.mjs --scenario flyby --data Gam3Perf/foliage-flyby.json --size 1920x1080 --player --name trees-octahedral-01
   ```

4. Record per-leg p99 frame time, available GPU time and render-thread CPU cost. In a separate capture, inspect
   masked overdraw, main and shadow passes, draw and instance counts, native geometry or cluster work and
   atlas memory at the target compression and mip settings. Keep a missing GPU timer as unavailable. For a
   display-capped run, prefer GPU timings and note the frame-time floor.
5. Keep a candidate only for the distances, densities and devices where the gain exceeds run-to-run variation
   at the project's quality target. Report the paired differences and their range. Record side-on silhouette,
   canopy motion, shadow changes, visible popping and LOD memory with each decision. An atlas can win a distant
   vista and lose when the same trees overlap enough to fill the screen.

The repository has a repeatable comparison procedure and fixture-tested Unreal report tooling. Matched native
and custom GPU measurements on equivalent foliage are pending.
