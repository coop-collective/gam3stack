# Pilot a tree impostor in Unreal

An octahedral impostor bakes views around a tree and blends nearby views as the camera turns. Use Unreal's
Impostor Baker for one species at its farthest LOD. Measure where the tree actually appears in a forest. A
smaller mesh can still cost more if the masked material draws many layers of overlapping pixels.

## Set up one repeatable forest

1. Use a scratch checkout of a C++ project with `world-landscape`, `perf-pass` and `shot-director` installed
   and compiled. Enable `PCG` and `ImpostorBaker`. Use a duplicate of a project tree mesh with working
   materials and conventional LODs. Disable Nanite on the duplicate **before** measuring either run so both
   use the same LOD path. If the game ships Nanite on the target, keep the original Nanite setup as a separate
   reference for the shipping decision.
2. In `Tools/gam3/world/layout.py`, use the duplicate in `SCATTER`. Replace the example tufts with this entry
   or add it to an existing forest layout. Use a project tree with its pivot at the base and adjust density
   and scale to fit the species.

   ```python
   SCATTER = [{
       "name": "PilotTrees",
       "meshes": [("/Game/Gam3FoliagePilot/SM_PilotTree", 1.0)],
       "per_m2": 0.025,
       "extents": 180.0,
       "scale": (0.9, 1.15),
       "where": {"Road": (-1.0, 0.25), "Clear": (-1.0, 0.5)},
       "material": None,
       "shadows": True,
       "cull": 35000.0,
   }]
   ```

3. Build the map once with `node Tools/gam3/world/build.mjs` in the open editor and record the instance
   count. Keep the saved map and the PCG instances for both runs. Do the bake on the duplicate mesh that those
   same instances reference. Leave culling, wind, lighting, exposure, render settings and transforms alone.
4. Start from `Tools/gam3/world/foliage-flyby.example.json`. The route starts outside the sample grove,
   approaches it and returns along the same path. Check the camera height, target and view in your level.
   Adjust the route until at least one leg stays far and the adjacent legs cross the actual LOD transition in
   both directions. Screen size, FOV and actual tree bounds govern that transition. Use the same route file
   and resolution throughout the pilot.

## Measure the mesh LODs, then bake the candidate

Close the editor before each warm-up or measured fly-by so `perf-pass` can reserve the engine slots. Before
each measured set, run one warm-up under its own name. Run when the machine is quiet and keep the full-quality,
real-time defaults. Use a target device and the same build mode for both variants. The CLI below measures
uncooked runs. For a shipping decision, repeat in a representative packaged build.

```sh
node Tools/gam3/ue_perf.mjs --scenario flyby --data Tools/gam3/world/foliage-flyby.example.json --res 1920x1080 --name trees-mesh
```

Save the baseline screenshots described below before baking. In the Content Browser, right-click the duplicate
and open **Scripted Asset Actions > Impostor Baker**. Bake an **Upper Hemisphere Impostor** with the plugin's
hemisphere material. Start with an 8 × 8 view grid and a
2048-pixel atlas as a trial. The appropriate frame count and texture size depend on the tree and how large it
appears at the swap. Bake base color, normals and the opacity mask the material needs. Preserve the original
near LODs and their screen-size thresholds, then add the impostor as the last LOD. Check its screen size in the
Static Mesh Editor.
The impostor type assumes the camera stays above the terrain. If the trunk doubles as the view rotates, check
the source mesh bounds and compare the same camera angle with **No Parallax** to see if parallax contributes.
**Center XY On Mesh Pivot** is available when testing **Traditional Billboards**.

Measure the candidate with the same data file after saving the asset and closing the editor.

```sh
node Tools/gam3/ue_perf.mjs --scenario flyby --data Tools/gam3/world/foliage-flyby.example.json --res 1920x1080 --name trees-impostor
node Tools/gam3/compare_flybys.mjs Saved/gam3-perf/trees-mesh.json Saved/gam3-perf/trees-impostor.json
```

Keep each report with its `_data_<name>.json` and `GAM3PERF` verdict. An over-budget result can still yield a
complete report. A crash, readiness timeout, missing GPU timing or a busy machine needs investigation before
the corresponding numbers can support a decision. On a display-capped run, frame time below one refresh is
hidden. Report per-leg p99 frame time, mean GPU time and the texture memory for the actual target format and
mips. Repeat both variants under fresh run names and use the [`perf-pass` suite](../../../kits/perf-pass/KIT.md#fly-by)
to check whether the gain is larger than run-to-run noise. Use the [Gaussian splat pilot](gaussian-splat-pilot.md)
to evaluate a unique distant landmark against a mesh proxy.

## Look at the same trees

Use `ue_game.mjs --map L_Gam3World --profile human --shots 0 --quit 2 --cam X,Y,Z,Pitch,Yaw --prefix trees-mesh-far` and the same
camera with a new prefix for the candidate. Take matching shots immediately on either side of the transition
and from an oblique angle. Watch the moving fly-by as well. Check the outer silhouette, overlapping or doubled
branches, canopy coverage, shadow changes and the moment the tree returns to mesh LOD. Use the same post-process
and exposure. A brightness comparison can miss local foliage defects.

If GPU time rises despite fewer triangles, inspect overdraw in the grove. Try tightening the impostor cutout,
adjusting the swap, or reducing the amount of parallax work. Change one setting per run. Keep the impostor if
it gives a repeatable gain on the target and the transition holds up at normal gameplay speed.

[Epic Impostor Baker](https://dev.epicgames.com/documentation/en-us/unreal-engine/impostor-baker-plugin-in-unreal-engine) ·
[Kvyverse tree impostors](https://kvyverse.com/octahedral-tree-impostors)
