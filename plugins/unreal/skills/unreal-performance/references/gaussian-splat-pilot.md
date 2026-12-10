# Pilot a Gaussian splat for a distant landmark in Unreal

For a movable prop, a deforming creature or close-up splat effects, use the
[Unreal Gaussian splats skill](../../unreal-gaussian-splats/SKILL.md).

Use the [tree impostor pilot](foliage-impostors.md) to optimize repeated foliage. A shared octahedral atlas
can serve all instances of a species at far distance. Use this pilot for a unique patch of scenery, such as a
rock formation or a ruin beyond the playable area. A 3D Gaussian splat represents the patch with many
translucent, view-dependent elements. Compare it with the mesh proxy you would otherwise ship at that
distance. Both can reduce the amount of detailed geometry drawn, with different costs in pixel coverage,
sorting and memory. [3D Gaussian Splatting paper](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/)

## Author one patch

1. Pick a static patch with a mesh version you can use as a baseline. Start with a capture you have permission
   to use, or render multiple views of your own mesh with known camera positions and lens settings. Include
   oblique views that cover the route and set aside a few for visual validation. Export the reconstructed scene
   as binary Gaussian PLY or SPZ. Use the mesh to establish the intended scale, orientation and bounds.
2. Gemini can help develop the look of a texture, a decal or a spritesheet before you render those views.
   JungleSilicon used Nano Banana to create a pumpkin face spritesheet and animated the mesh with it. For the
   landmark, apply the approved art to the source geometry and render the same geometry from calibrated cameras.
   Independently generated images can vary the scene geometry and lighting between views, which breaks the
   correspondence the reconstruction needs. [JungleSilicon's example](https://x.com/JungleSilicon/status/2130877316083712046) ·
   [Google Nano Banana 3](https://blog.google/innovation-and-ai/models-and-research/gemini-models/nano-banana-3/)
3. In a scratch project, enable Epic's experimental **Gaussian Splat** plugin. The UE 5.9 installation used
   for this investigation contains the importer for both formats, a native placement actor and generated
   asset LODs. Import the patch and place it with the plugin's native actor. Check the import scale and axes
   against the original. Keep the same collision and navigation geometry for both runs. Use one native actor
   for the visual patch with One File Per Actor enabled on the test level. Keep foliage in PCG/ISM and
   gameplay entities in Mass. [Epic's Gaussian Splat technical reference for UEFN](https://dev.epicgames.com/documentation/fortnite/gaussian-splats-technical-reference-in-uefn) ·
   [One File Per Actor](https://dev.epicgames.com/documentation/en-us/unreal-engine/one-file-per-actor-in-unreal-engine)

## Compare at the same distance and quality

Start with one level and two saved versions of its content at the same map path. Keep the plugin enabled in
both. For the baseline, use the mesh proxy your HLOD would draw at the test distance. For the candidate, replace
only that far visual with the splat. Keep the bounds, placement, near geometry, occluders and production
quality settings fixed. Check that only the selected far representation draws. In the first test, keep the
selected visual resident throughout each run to isolate the cost of rendering it. Test entry and
exit across real streaming cells separately after that. World Partition's mesh HLOD tooling can provide the
baseline proxy. Splat LOD selection inside an asset and loading that asset as part of a world cell are separate
operations. [Epic's World Partition HLOD guide](https://dev.epicgames.com/documentation/en-us/unreal-engine/world-partition-hierarchical-level-of-detail-in-unreal-engine)

Copy `Tools/gam3/perf.example.json` from `perf-pass` to `Tools/gam3/landmark-flyby.json`. Set `flyby.map` to
the test map. Set points for a distant approach, an oblique pass and a return past a foreground occluder.
Keep the same data file, build mode, hardware and resolution. Close the editor, warm each variant with a
separately named run and then collect at least three measured trials per variant. Pair trials by order in the
manifest and alternate which variant runs first to reduce the effect of machine load or temperature over time.

```sh
# Run the mesh content revision, then the splat revision. Increment the suffix for each trial.
node Tools/gam3/ue_perf.mjs --scenario flyby --data Tools/gam3/landmark-flyby.json --res 1920x1080 --name landmark-mesh-01
node Tools/gam3/ue_perf.mjs --scenario flyby --data Tools/gam3/landmark-flyby.json --res 1920x1080 --name landmark-splat-01
```

Save this manifest as `Saved/gam3-perf/landmark-suite.json` once all six runs are available.

```json
{
  "baseline": { "name": "mesh-hlod", "reports": ["landmark-mesh-01.json", "landmark-mesh-02.json", "landmark-mesh-03.json"] },
  "variants": [
    { "name": "splat", "reports": ["landmark-splat-01.json", "landmark-splat-02.json", "landmark-splat-03.json"] }
  ]
}
```

```sh
node Tools/gam3/compare_flybys.mjs --suite Saved/gam3-perf/landmark-suite.json
```

## Decide whether the patch earns its place

- Review the same camera angles in motion. Check silhouettes, holes, halos, sorting behind foliage and the
  seam at the near mesh. Check a daylight change if the game has one. The reconstructed appearance can
  carry the lighting in the original views. Confirm the result still fits the scene. [Epic's technical reference for UEFN](https://dev.epicgames.com/documentation/fortnite/gaussian-splats-technical-reference-in-uefn)
- Compare p99 frame time and mean GPU time by leg across the paired runs. Retain the `GAM3PERF` verdicts
  and investigate busy, incomplete or display-capped runs. Use a separate GPU profile to look for the
  `GaussianSplat` pass where supported. Large foreground footprints and overlapping patches are useful stress
  cases for sorting and blending. Count cooked bytes and measure GPU residency and streaming peaks with the
  target platform's profiling tools. The fly-by report gives frame and GPU timing when available.
- Repeat in a representative packaged build on the weakest target device, with the actual streaming grid and
  patch density. Verify the near/far handoff and whether splat memory drops after the patch unloads. Scale
  the approach only after a patch shows a repeatable improvement at the same acceptable visual quality.

The suite is verified against fixture reports with an installed `perf-pass` kit. A live UE 5.9 splat import,
tree atlas bake and target-device timing comparison are still pending.
