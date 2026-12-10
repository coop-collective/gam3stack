# Three.js ravine adapter

Use `openRavine(scene, manifestUrl, options)` from `ravine.mjs` in a Three.js project. Pass seven ordered
palette entries, each an array of `{ geometry, material, basis?, shadow? }`. Optional `basis` maps the mesh
to the palette's planted pivot and metre scale. Pass the terrain material. For each animation frame,
call `stream.update(camera.position)` before rendering. Retain the returned `world` for its authored views.
Call `stream.dispose()` when leaving the map. The project owns the palette geometry, materials and textures.
Pass `waterMaterial` to build water clipped to the actual wet triangles in each terrain tile. Its geometry
provides a `depth` attribute in metres for a shoreline shader. The tile streamer owns the water geometry.

Keep the authored horizontal origin on vine meshes in slot 5. The preview scales them to a 2 m base
height and preserves the offset between the lowest tip and the uphill root.
Packs built with `--wall-ivy` can supply a separate `ivyModel` in the preview palette or `ivyParts`
to `openRavine`. Both tiers fall back to the ordinary vine. Ivy is excluded from adaptive
refinement because the exporter fits it against the existing terrain.

The streamer bounds asynchronous tile reads and commits. Each tile groups transforms by palette into
`InstancedMesh` batches. The coarse terrain and vegetation remain available through fine preparation and eviction.
Packs with `mediumTerrain: "adaptive-v1"` use stitched medium terrain. A standard 128 m tile uses 8 m patches,
with 4 m patches at shorelines and 2 m patches around medium rocks and vines. Tile edges retain every fine
sample. A tile switches terrain and clipped water together when it changes tiers. Legacy packs use full-grid
terrain throughout. Add player collision and large-world terrain queries through your game's own systems. The
adapter indexes the pack once and checks nearby and active cells from one viewer on each update.

The preview reads `mediumGroundModel` from the art palette for medium slot 3. When integrating the
streamer, pass `mediumGroundParts` in `openRavine` to supply this optional mesh. Fine grass continues
to use `palette[3]`. If no override is supplied, both tiers use `palette[3]`.
For `slope-v2` packs, `slopeGroundModel` in the palette or `slopeGroundParts` in `openRavine` takes
precedence for medium slot 3. The streamer applies the packed pitch with whichever mesh it selects.

`--bank-thickets` adds a separate broadleaf batch in fine and medium cells. The preview loads the
optional `bankShrubModel` from the art palette. Pass `bankShrubParts` to `openRavine` to supply that
mesh in a custom project. Pass `mediumBankShrubParts` for a lighter medium shrub, or set
`mediumBankShrubModel` in the art palette. The medium batch falls back to the full bank shrub, and
both tiers can use `palette[2]` when the corresponding override is absent.
When `bankShrubSplitM` is present in a `bank-v1` pack, the streamer gives roots at or above that
absolute elevation a separate batch and bounds in each cell and tier.

Set `fineShrubBatchM: 32` or `fineShrubBatchM: 64` in `openRavine`, or pass `fineShrubBatchM=32`
to the preview, to subdivide dense ordinary fine shrub batches on a grid in metres. Three.js culls
each group's bounds per camera and shadow pass. The option applies to opaque and cutout groups
with at least 64 ordinary shrubs. `fineShrubBatchM: 0` uses the default whole-cell batches. Tagged
shrubs, medium shrubs, and close tree selection follow their existing paths.

In a matched 8 km woodland clearing view with the default fine radius, 32 m batches saved
721,980 submitted triangles across color and shadows and added 39 draws. The color, geometry
depth, and shadow depth captures matched exactly.

A pack built with `--ground-cover` includes a linear R8 terrain atlas. The preview samples it across all
terrain tiers. `openRavine` exposes the loaded `groundCoverTexture` for custom materials and disposes it
with the stream. Use `world.groundCover` to map pack position into texture coordinates.
`--moss-cliffs` supplies an independent `mossCover` atlas with the same coordinate rule. The
preview samples it on steep terrain in all three tiers. Custom materials can use
`stream.mossCoverTexture` and `world.mossCover`. The stream owns both atlas textures.

Pass an optional `closePalette` of seven entries with mesh parts for slots 0 and 1 and empty entries
elsewhere. Close meshes use the same metres and ground pivots as the card meshes. The active fine cells
replace up to `closeFoliageLimit` cards (24 by default) with these meshes. `closeEnterM` and `closeExitM`
default to 18 and 23 metres from the vertical span of each tree. The update result reports the active
mesh count in `closeFoliage` when enabled.

For packs with a horizon index, `horizonRadius` controls the 512 m page radius. It defaults to six pages,
with a one-page eviction margin. The horizon loader allows two queued reads and one page publication per
update. Each page shares terrain and crown buffers across its 16 children and draws only the children whose
medium or fine replacements are absent. `horizonMaterial` can be a cheaper world-space material shared across
the distant pages. The update result reports `horizonPages`, `horizonCells`, and `horizonCrowns` when present.
For a single render view, pass its world-space `THREE.Frustum` as the second argument to `stream.update`.
The streamer rejects whole offscreen pages before testing their children. Those pages stay resident
for camera turns. Fine grass uses a 4×4 grid of bounds per tile. When every occupied square lies
outside the frustum, the streamer skips the entire non-shadow-casting grass batch. A visible square
retains the full batch and its original instance order. Supply grass and crown mesh bounds that
enclose any shader-driven movement. Omit the frustum when sharing a streamer across views.
`horizonDrawCells` and `horizonDrawCrowns` count children and crowns selected before renderer culling.
Use `stream.observerTerrain(position)` to check logical terrain coverage in the camera's 3×3 neighborhood.

On a fixed ridge view of the first 8 km escarpment profile, the grass check skipped one batch
and reduced submissions from 3.45 million to 2.47 million triangles. The color image and object
mask matched pixel for pixel.

Packs exported with `--skyline` can draw the terrain ridgeline beyond the streamed horizon window.
The adapter validates the skyline sidecar at open and batches eligible pages in one mesh using
`horizonMaterial`. A page yields to live terrain at higher detail. The optional `skylinePages`
counter reports selected pages, and the preview extends its far clip for these packs.

The preview culls the terrain batch by page against the active camera. It reports submitted
pages as `skylineDrawPages`. Use `skylineCull=off` to compare the full terrain batch while keeping
stand culling and page ownership fixed.

At the 16 km pack's authored ridge, culling reduced skyline terrain submissions from 855 to
534 pages. The settled 768 × 432 beauty pass went from 5.26 to 4.46 million submitted triangles
with identical color, terrain-depth and foliage masks.

The `--skyline-canopy` profile batches far stands on the same owned pages. The preview reads
`skylineCanopyModel` from the palette and uses slot 6 when the field is absent. To compare the
same stands with one-frame octahedral impostors, pass `skylineAtlas=/art/atlas/canopy-octa.json`.
The route reports owned stands as `skylineStands` and submitted stands as `skylineDrawStands`.

With an authored surface palette, the preview derives distant earth, riverbed and cliff shading
from small samples of its existing base-color and ORM maps. These averages carry the near palette
through the horizon and skyline materials without texture lookups for those layers at distance.
At the standard 55° ridge camera, the mean maximum RGB-channel difference from matching medium
terrain pixels fell from 41.6 to 13.5 on the 8-bit scale. Draw and triangle counts were identical.

The browser preview accepts `?horizonRadius=9` to extend the loaded page window. It reports the chosen
radius and the camera's far clip in route settings. A wider window keeps more pages resident and
the far clip still applies.

## Run the preview

Use a recent Three.js ES module distribution. The preview was developed with `three@0.183.2`.

```sh
npm install --prefix /tmp/ravine-web --no-package-lock three@0.183.2
node adapters/threejs/serve.mjs /path/to/pack /tmp/ravine-web/node_modules/three
```

Run these from the vast-world-generation skill directory. Open the URL it prints. The preview has
procedural geometry for checking cell loading. Pass a third argument to serve the prepared art directory
described in the [ravine workflow](../../references/dense-ravine.md). The camera selector uses saved views
from the pack. The optional surface maps add world-space slope and shoreline materials. Query options include
`view=2`, `size=960x540`, `near=0` for a one-cell check, `shadows` for a local shadow map, and `flow` to
animate the creek. Use `view=3` for the ridge or `view=4` to look along the creek in a large pack. Use `still`
for a fixed water phase and a render after the cell queues settle. For **Creek trunk and crown**, use
`view=3` in the 512 m pack and `view=5` in packs with horizon pages. With a palette containing
`closeModels`, add `close=off` to compare the same view with cards alone.
The rendered preview passes the active camera frustum by default. Add `horizonCull=off` to compare
page-level culling at the same camera, resolution and art settings.

For an octahedral horizon comparison, add `horizonAtlas=/art/atlas/canopy-octa.json`.
The preview accepts the 8×8 upper-hemisphere and two-hemisphere atlas formats. Use
`horizonSamples=1` for the nearest view or `horizonSamples=3` for reprojected blending.
Each capture must be square and at most 32 m wide. WebGL2 samples separate
texture-array layers with independent mip chains. The
impostor uses unlit albedo with the preview's fog and tone mapping. Horizon crowns
use shadow-free rendering in both modes. The atlas follows the same page streaming
and handoff rules, with conservative bounds that enclose the camera-facing quad.
Use `horizonCull=off` in both runs to compare the same crown inputs. The route
report records the horizon representation and atlas settings.

## Run the shared route

Generate a route from the pack and serve the JSON with it:

```sh
node scripts/ravine-route.mjs /path/to/pack > /path/to/pack/route.json
```

Add `route=/pack/route.json` to the preview query string. The preview replays each fixed camera stop,
waits for the active streaming jobs and records frame intervals, cells, draw calls and triangles.
It emits one `GAM3_RAVINE_ROUTE` line in the console. Save that line, or save the JSON in
`globalThis.gam3RavineRouteResult`, and pass it to `scripts/check-ravine-route.mjs` with the route file.
Use `routeMode=headless` to run the same streamer, build the instance batches and sample
its synchronous update time without creating a WebGL context. Add `horizonCull=on` to include the
camera frustum in that run. The report records `cullHorizon` alongside the other render settings.

Set resolution with `size`, and use the same authored palette and shadow options when comparing runs.
Use `still` to skip draws while a stop is loading. The report records that setting. The browser's
frame intervals include display pacing. GPU timings appear when WebGL timer queries complete without
a disjoint event and the renderer exposes a supported device. Known software renderers report frame
intervals and leave the GPU field empty. [WebGL timer queries](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/)
