# ravine-world

Load the shared `gam3-ravine-v1` pack into a Unity 6 desktop scene. The pack defines terrain and scatter in metres. Unity streams it around the assigned view using native Terrain near the camera, coarse terrain and canopy stands farther away, and GPU-instanced meshes for vegetation and rocks.

## Open a preview

1. Install the kit into a Unity 6 project. The scripts use Unity's built-in Terrain, Terrain Physics, Physics, Audio and JSON Serialize modules.
2. Generate a pack using a C++17 compiler, or copy a shared pack so its `world.json` is at `Assets/StreamingAssets/Gam3Ravine/world.json`. Preserve the relative paths to its binary cell files.
3. Run the preview builder from the project root, or choose **Tools → Gam3 → Create Ravine World Preview** in the editor.

```sh
node Tools/gam3/ravine/scripts/build-ravine.mjs Assets/StreamingAssets/Gam3Ravine --seed 42 --size-m 512 --cliff-thickets
node Tools/gam3/unity_run.mjs exec Gam3.Ravine.RavinePreview.Build --profile blind -- -gam3View 0
```

The builder saves `Assets/Gam3RavinePreview/Ravine.unity`. New preview cameras use a 55° vertical field of view to match Three and Unreal route framing. Open the scene and enter Play mode to stream the initial camera view. `-gam3View` selects a zero-based view from the pack. `-gam3Pack` selects another folder relative to `StreamingAssets`. `-gam3Scene` lets you save another view as a new scene. The builder protects existing scene files and writes assets beside the new scene.

## Replay a shared acceptance route

Build a preview scene for the route's pack as above. Then run the same scene through its normal Play mode camera and streamer with an external `gam3-ravine-route-v1` JSON file. The default scene is `Assets/Gam3RavinePreview/Ravine.unity`.

```sh
node Tools/gam3/unity_run.mjs exec Gam3.Ravine.RavinePreview.RunRoute \
  --profile blind --stay --timeout 900 -- \
  -gam3Scene Assets/Gam3RavinePreview/Ravine.unity -gam3Route /absolute/path/to/route.json
```

The route carries an offline `packSha256` digest and an optional `manifestSha256` checked against the preview's `world.json`. Each stop has a unique `id` and `eye` and `target` coordinates in pack metres. `sampleFrames` defaults to 8 and accepts 1–120. Use `outside` for a stop beyond the streaming windows that must evict the entire world. Other stops run at the scene's authored loading radii.

The run waits for selected cells and pages to load and for the counts to stay stable across three frames. It exits with one `GAM3_RAVINE_ROUTE` JSON line recording the digest, renderer, visible fine, medium and horizon cell counts, close tree count, settle time and frame intervals at each stop. Each stop has up to 120 seconds to settle and sample. `--profile blind` records headless Unity loop intervals. Use `--profile human` to time intervals between completed camera render callbacks on a graphical host. Those intervals measure wall-clock frame cadence.

If the Unity 6000.6 editor stalls while connecting to its IL post-processor on headless macOS, prefix the route command with `DOTNET_USE_POLLING_FILE_WATCHER=1 DOTNET_HOSTBUILDER__RELOADCONFIGONCHANGE=false`. These settings apply to that invocation and its child processes.

## Use project foliage and terrain art

The shared `models` array accepts seven slots in canopy, understory, shrub, ground cover, rock, vine, and distant canopy order. A `null` slot uses the kit's diagnostic shape. The preview builder preserves the imported mesh pose and enables material instancing.

### Convert the shared palette with stock Blender and Unity

From the Unity project root, pass the shared `palette.json` and a new destination under `Assets/`. The converter exports Y-up FBXs with their planted pivots and metre scale, extracts the embedded base colors, and copies the terrain maps. It accepts the starter palette's single-mesh, single-material GLBs. Set the first command to your Blender executable if it is installed outside `PATH`.

```sh
blender -b --factory-startup --python-exit-code 1 \
  --python Tools/gam3/ravine/scripts/prepare-unity-fbx.py -- \
  /path/to/shared-art/palette.json Assets/RavineFbx
node Tools/gam3/unity_run.mjs exec Gam3.Ravine.RavinePreview.Build --profile blind -- \
  -gam3Palette Assets/RavineFbx/palette.json -gam3View 0
```

The builder assigns the Built-in Render Pipeline card material, preserving each source cutout threshold and sidedness. It retains alpha coverage in texture mipmaps and imports legacy blend-only cards as cutouts at 0.32. Opaque meshes use an opaque queue. The FBX path carries the base color and alpha, and terrain materials are imported separately from `surfaces`.

For a Built-in preview with MSAA already enabled in the active quality level, add `-gam3FoliageCoverage` to the builder arguments. The generated camera uses Forward rendering. Coverage is applied in the instanced color pass for cutout cards, with the main directional light and ambient lighting. The shadow pass uses the authored cutoff. Use a multisampled camera target during playback. The driver’s `human` profile uses the project's own quality level for captures. Both foliage materials correct the normal when lighting a card's backface.

### Use close three-dimensional foliage

Set the optional `closeModels` array in the shared art map to add close meshes. It uses the same seven slots as `models`. For example, set canopy and understory replacements with `["canopy-close.glb", "subcanopy-close.glb", null, null, null, null, null]`. Use the ordinary asset's metre scale and a planted pivot. The stock Blender FBX converter keeps opaque wood and masked leaf materials on separate submeshes. The preview binds those materials and enables instancing.

The streamer selects up to 24 replacements from active fine cells. It measures distance from the camera to each planted tree's vertical span and ranks eligible trees by distance with stable tie order. Trees can enter at 18 m and stay eligible through 23 m. Each selected tree's card is removed from its ordinary batch while the close model is active. The other cards remain instanced. Evicting a fine cell also removes its close selections. `CloseFoliageCount` and `SuppressedFineCardCount` report the two sides of the swap, including during headless playback.

### Use a project importer or project materials

With a Unity GLB importer, copy the shared palette directory under `Assets/` and pass its original `palette.json` directly. Each model must import as a prefab with one static mesh and one material per submesh. The builder copies the prefab's assigned materials with instancing enabled. This route also works with FBX prefabs that already have project materials. Use it or the explicit Unity material mapping below for Scriptable Render Pipelines.

Add `surfaces` to a shared or Unity-specific art map to use the same natural ground textures in the preview. The following is a fragment of that map. Paths are relative to the palette file or under `Assets/`.

```json
{
  "surfaces": {
    "forestFloor": { "color": "surfaces/forestFloor_color.jpg", "normal": "surfaces/forestFloor_normal.jpg", "orm": "surfaces/forestFloor_orm.jpg", "tileM": 3 },
    "cliff": { "color": "surfaces/cliff_color.jpg", "normal": "surfaces/cliff_normal.jpg", "orm": "surfaces/cliff_orm.jpg", "tileM": 4 },
    "riverbed": { "color": "surfaces/riverbed_color.jpg", "normal": "surfaces/riverbed_normal.jpg", "orm": "surfaces/riverbed_orm.jpg", "tileM": 2 }
  }
}
```

Each surface needs a color map. Tangent-space normal maps use OpenGL Y+, and packed ORM uses linear occlusion, roughness and metallic in RGB order. The builder imports those as native TerrainLayers and converts ORM into a mask layout for the active terrain pipeline. The layer periods use the nearest whole number of repeats per terrain cell so the pattern continues across its edge. Riverbed weight follows the pack's water elevation when present.

The Built-in Render Pipeline uses the supplied coarse shader to blend the same diffuse textures with the same weights and repeat periods as fine terrain. Fine terrain adds its normal and material response. For an SRP, supply `coarseTerrain` with its own shader. The builder can bind the diffuse maps and repeat settings to `_ForestColor`, `_CliffColor` and `_RiverColor`, and the runtime sets the RGB weight map as `_RavineControl` per tile. Project shaders can use mesh UV0 for local cell coordinates.

Use the explicit Unity `palette` array when you want to select individual mesh assets and override their materials. The `palette` array takes precedence over `models`. The `terrainLayers` array lets you use existing layers in place of `surfaces`.

```json
{
  "palette": [
    { "asset": "Assets/Foliage/Canopy.fbx", "mesh": "Canopy", "materials": ["Assets/Foliage/Bark.mat", "Assets/Foliage/Leaves.mat"], "castShadows": true },
    { "asset": "Assets/Foliage/Understory.fbx", "materials": ["Assets/Foliage/Understory.mat"], "castShadows": true },
    { "asset": "Assets/Foliage/Shrub.fbx", "materials": ["Assets/Foliage/Shrub.mat"] },
    { "asset": "Assets/Foliage/Grass.fbx", "materials": ["Assets/Foliage/Grass.mat"] },
    { "asset": "Assets/Foliage/Rock.fbx", "materials": ["Assets/Foliage/Rock.mat"], "castShadows": true },
    { "asset": "Assets/Foliage/Vine.fbx", "materials": ["Assets/Foliage/Vine.mat"] },
    { "asset": "Assets/Foliage/CanopyStand.fbx", "materials": ["Assets/Foliage/DistantCanopy.mat"] }
  ],
  "terrainLayers": ["Assets/Terrain/Forest.asset", "Assets/Terrain/Cliff.asset", "Assets/Terrain/Damp.asset"]
}
```

```sh
node Tools/gam3/unity_run.mjs exec Gam3.Ravine.RavinePreview.Build --profile blind -- -gam3Palette Assets/RavinePalette.json -gam3Scene Assets/Gam3RavinePreview/Authored.unity
```

Use a ground pivot, Y-up and metre units. The shared placements expect base heights of approximately 12 m, 4 m, 1.2 m, 0.35 m, 6 m, 2 m, and 10 m before applying the per-instance scale. Bake transforms into the mesh for explicit Unity `palette` entries. Use `mesh` when an asset contains more than one named mesh. List one material per submesh in its import order. Optional `fineTerrain`, `coarseTerrain` and `water` fields take project material paths. `terrainLayers` accepts up to three layers in ground, cliff and damp order.

Fine grass uses a separate world-space bound for each existing instanced submission. Unity can cull
those groups independently while the tile stays resident. Keep the grass mesh bounds large enough to
enclose any vertex displacement used by your material.

### Fill the ground with grass and flowers

Add `groundDetails` to the art map to draw dense grass, flowers and small plants on fine cells with Unity's
instanced Terrain details. Each entry names a prefab with one mesh and its materials, a density per square
metre, a `coverFloor` (the share of that density kept where the pack's ground-cover atlas is empty) and a scale
range. `groundDetailDistance` sets the draw distance in metres (default 90).

```json
{
  "groundDetails": [
    { "model": "DetailGrass.prefab", "densityPerM2": 1.3, "coverFloor": 1, "minScale": 0.8, "maxScale": 1.25 },
    { "model": "DetailFlowers.prefab", "densityPerM2": 0.22, "coverFloor": 0.3, "minScale": 0.7, "maxScale": 1.1 }
  ],
  "groundDetailDistance": 90
}
```

Counts come from terrain slope, height above the water and the ground-cover atlas, one sample per metre. A
world-position hash rounds each fraction, so a cell's details do not depend on load order. Pack generators
built with `--meadows` concentrate flowers in the open meadows. The preview copies each prefab with instancing
enabled; a custom scene assigns `RavineWorld.GroundDetails` directly. Use instancing-capable materials.

The worker that decodes each cell also builds its instance matrices and detail counts, so publishing a fine
cell on the main thread is limited to Terrain and detail API calls. In a full-detail toon meadow fly-by
(macOS player, Apple M5 Max, 1920x1080, Ultra), the worst cell publication fell from 53 ms to 16–20 ms and the
fast-flight leg went from 18 hitches to 0–1.

The explicit Unity `palette` art map can now name optional override models (`mediumGroundModel`,
`bankShrubModel`, `skylineCanopyModel` and the others) without converted FBX material entries. Unity's JSON
reader builds absent nested objects, so the builder treats a converted material as present only when it
carries its colour factor.

## Stream an existing scene

- Add `RavineWorld` to a GameObject with identity rotation and scale. Its initial position offsets the entire pack. Assign the tracked camera or player to `View` and configure the palette and terrain materials. Editor preview scenes already include these fields and a fixed camera matching the selected pack view.
- With 128 m cells, the default `FineRadius` of 2 keeps a maximum 5×5 window of detailed cells. The default `ProxyRadius` of 8 retains an outer window of up to 17×17 cells. Both windows clip to the pack. `MaxReads` bounds concurrent background decodes and `MaxCellChangesPerFrame` caps publication of completed reads on the main thread.
- A cell first publishes a coarse terrain mesh and canopy stand proxies. It swaps them for detailed placements and native Terrain after both have loaded. Detail eviction restores coarse coverage. Adjacent terrain cells share border samples, and the fine Terrain components are connected for Unity's terrain LOD stitching.
- When the pack defines `waterM`, the coarse terrain splits patches that cross the waterline from 8 m to 4 m in the standard 128 m cells. Neighboring patches share the added edge samples and the cell perimeter keeps its 2 m samples.
- Assign `WaterMaterial` to stream creek surfaces where the selected terrain tier lies below `waterM`. New previews assign the palette's `water` material or a stock material. Water follows terrain residency through the fine, medium, and horizon tiers, and has no collider. Custom shaders can read water depth in metres from `UV2.x`.
- Vegetation and rocks use `Graphics.RenderMeshInstanced` in per-cell, per-palette batches of at most 511 placements per submission. The runtime creates a Terrain GameObject for each resident fine cell. Coarse terrain and plant instances are submitted through the graphics API. Fine terrain provides terrain collision.
- Enable **Spatial Fine Grass** on `RavineWorld` before streaming, or pass `-gam3SpatialFineGrass` to the preview builder, for opaque or cutout grass whose appearance is independent of instance order. During loading, the worker groups nearby fine grass into the existing 511-instance submissions so Unity can cull tighter bounds per camera and shadow pass. Leave the setting off for alpha-blended or instance-ID-dependent grass. A close model assigned to the ground-cover slot also preserves pack order.
- Enable **Tight Fine Understory Bounds** before streaming, or pass `-gam3TightFineUnderstoryBounds` to the preview builder, to give each existing fine sapling and shrub submission a separate bound. Use it with opaque or cutout foliage. Unity tests the transformed mesh bounds for each range and keeps the instance order and camera and shadow settings. A filtered batch of cards uses the whole-layer bound while close meshes replace some cards. For custom vertex deformation, set the mesh bounds to enclose the full swept geometry before enabling this option.

In seven fixed views of the 8 km woodland pack, a managed submission check issued the same 653 fine
understory calls with and without the option. With the tight bounds, main-camera frustum candidates
fell from 272 to 247 calls and from 23.43 to 20.87 million triangles across the seven sampled windows.
The check used actual stock mesh bounds. It measured geometry admitted by the frustum rather than
native Unity draw counts or GPU time.

`CenterReady` reports that the tracked cell is fully loaded. `WindowReady` reports completion of the selected window. Inspect `ResidentCellCount`, `PendingReadCount`, `FineCellCount`, `ProxyCellCount`, and `SubmittedInstanceCount` when driving a repeatable camera route. The submitted count is before Unity's graphics culling, and the graphics submission path is skipped in a `-nographics` run. Test imported materials, tree visibility and budgets on the target render pipeline and GPU.

The runtime reads desktop `StreamingAssets` with standard file I/O. Android and WebGL need a different pack reader. Individual foliage collisions, wind, authored lighting, floating-origin support and custom shadow or culling strategies belong in the consuming project.

## Stream a horizon

Packs over 512 m include a third tier. Each horizon page covers four by four cells, spanning 512 m with the standard cell size. Terrain uses the pack's 8 m interior and 2 m edge samples. Crown groups use the distant canopy model. Terrain and crowns are batched by page without colliders or horizon shadow casting. A child remains in the horizon until its medium or fine replacement becomes active. Evicting that replacement restores the horizon child from the resident page.

Packs with `skyline.bin` can draw distant terrain beyond the horizon window. A skyline page yields as soon as its horizon mesh or any nearer child is published. It uses the horizon material as a visual tier. Skyline previews extend their far clip to the pack diagonal. Route results report skyline pages separately from streamed terrain and observer coverage.

Export with `--skyline-canopy` for the G3S2 stand layer. Each owned skyline page submits its stand mesh
with the same batched drawing path as the other vegetation and shadows disabled. The Editor palette
and FBX converter accept `skylineCanopyModel`. Older palettes use slot 6. The route reports owned stands
as `skylineStands`.

For packs generated with `--medium-foliage`, medium rocks and vines select nearby 2 m terrain
patches so their ledges and roots use the same support surface as fine. The medium mesh stitches
these patches to the surrounding coarse terrain and clips water against the resulting triangles.
`--medium-ground` also enables a sparse clump layer drawn in the medium instance batches. The FBX
conversion and preview builder import optional `mediumGroundModel` art for those batches. Assign the
**Medium Ground** entry when wiring a custom scene. The regular slot 3 mesh remains the fallback.
For `--slope-ground`, assign **Slope Ground** or import the palette's optional `slopeGroundModel`.
The FBX tools import this wider mesh separately. Pitch applies only to slope-mode medium placements.

`--bank-thickets` adds a separate broadleaf batch in fine and medium cells. The FBX tools convert the
optional `bankShrubModel` for **Bank Shrub** in the preview. Custom scenes can assign that entry or
use the regular slot 2 mesh for all shrubs.
Set `mediumBankShrubModel` in the palette or assign **Medium Bank Shrub** for lighter medium batches.
The medium batch falls back to **Bank Shrub**, then to the regular slot 2 mesh.
`--cliff-thickets` uses separate draw bounds for low and high shrubs in each cell and tier.

Packs declaring `vineVariants: "ivy-v1"` use a separate ivy batch in fine and medium cells.
The FBX tool converts the optional `ivyModel` for the preview's **Ivy** entry. Custom scenes can assign
that entry with the same planted local origin as slot 5. The regular vine mesh is the fallback.
Medium ivy follows the existing terrain triangles. Regular vines still select nearby terrain refinements.

Include `ground-cover.r8` when copying a pack generated with `--ground-cover` into StreamingAssets.
The stock medium and horizon terrain materials sample this texture in metres. The preview also builds
a fine terrain paint layer for a stock terrain palette. A custom terrain shader can bind the atlas using
`_RavineGroundCover` and `_RavineGroundCoverMapping`.
Include `moss-cover.r8` when the pack declares `mossCover`. Built-in previews shade moss on steep terrain
in the medium and horizon meshes and paint the tinted cliff layer in fine cells. Custom materials can
receive the moss mask and metre mapping through `_RavineMossCover` and `_RavineMossCoverMapping`.

```sh
node Tools/gam3/ravine/scripts/build-ravine.mjs Assets/StreamingAssets/Gam3Horizon --seed 42 --size-m 4096 --medium-foliage
node Tools/gam3/unity_run.mjs exec Gam3.Ravine.RavinePreview.Build --profile blind -- \
  -gam3Pack Gam3Horizon -gam3View 3 -gam3Scene Assets/Gam3RavinePreview/Horizon.unity
```

The preview extends the far clip and adjusts haze for the horizon ridge camera. Horizon terrain uses a solid material by default. Assign a compatible `HorizonTerrainMaterial` for project-specific shading.

`HorizonPageRadius` controls the outer window in pages and keeps at least the nearer window within that selection. `MaxHorizonReads` and `MaxHorizonPageChangesPerFrame` separately cap its pending reads and new page uploads. Use `HorizonReady` to wait for all selected horizon pages and `WindowReady` for the nearer cells. `HorizonResidentPageCount` includes selected pages still loading. `HorizonLoadedPageCount` counts published pages. The horizon cell, crown, and terrain/crown batch counters report the current handoff coverage before graphics culling, including in no-graphics Play mode.

## Verification

The installed route passed in Unity 6000.6.5f1 headless Play mode using the final 4,096 m pack and stock FBX art. Creek, overlook, ridge, opposite corner and return each covered all 1,024 terrain cells across the three tiers. The outside stop evicted every cell and page, and the return restored the creek's 25 fine cells, 264 medium cells, 735 horizon cells and 24 close trees. Each stop emitted eight Unity loop intervals with the `Null` renderer.

At the creek stop, shoreline refinement raised the medium terrain total from 217,536 to 221,396 triangles. Native mesh readback across the 264 medium cells found 78 of 1,115,400 height samples on the wrong side of the waterline, down from 596. Tile perimeter heights matched the authored samples, and interior edges were shared by two triangles.

The shared close-tree palette converted through Blender and Unity's stock FBX importer. Both canopy levels retained their wood and leaf submeshes, planted pivots and 12 m and 4 m heights. With this palette, the final 512 m pack's creek, ledge and overlook poses selected 24, 13 and 0 close trees, each replacing exactly that many fine cards in headless Play mode.

The close probe passed ten headless runs checking the cap, vertical-distance scoring, enter and exit thresholds, and eviction. To repeat it, copy `tests/RavineCloseProbe.cs` into an isolated preview project's `Assets/Editor` folder and build the close canopy preview as `Assets/Gam3RavinePreview/CloseFoliage.unity`. The probe generates a temporary two-cell fixture.

```sh
node Tools/gam3/unity_run.mjs exec Gam3.Tests.RavineCloseProbe.Run --profile blind --stay --timeout 120
```

The 4,096 m pack built and passed ten no-graphics Unity runs with 64 horizon pages. With test radii of one fine cell and two medium cells, the ridge and cross-map positions each covered all 1,024 terrain cells with 9 fine, 16 medium and 999 horizon cells. The horizon planned 74 terrain batches and 71 or 67 crown batches before culling. The route checked restored coverage as the earlier medium tiles were evicted. Copy this kit's `tests/RavineHorizonProbe.cs` into the isolated preview project's `Assets/Editor` folder and run it against `Horizon.unity`.

```sh
node Tools/gam3/unity_run.mjs exec Gam3.Tests.RavineHorizonProbe.Run --profile blind --stay --timeout 120
```

Unity 6000.6.5f1 batch mode built the natural 512 m preview with seven shared model assets converted to FBX and nine terrain textures. No-graphics Play mode used all three pack camera poses. The creek and ledge cameras loaded nine fine and seven proxy tiles. The overlook loaded six fine and ten proxy tiles. The same run checked native layer texture bindings, instance materials, and imported model scale.

The original preview completed ten no-graphics runs of a three-position camera route. Terrain collider counts matched fine tile counts. All 65 samples along the checked terrain borders matched within 5 mm. The original pack's wire checks also passed ten times under Unity's bundled Mono.

To repeat the route, build the 512 m preview in an isolated project and copy this kit's `tests/RavinePlayProbe.cs` into its `Assets/Editor` folder. The probe exits after `WindowReady` succeeds at all three camera positions.

```sh
node Tools/gam3/unity_run.mjs exec Gam3.Tests.RavinePlayProbe.Run --profile blind --stay --timeout 120
```
