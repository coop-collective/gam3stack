# Stream a dense ravine in Unreal

Install `ravine-world` in a C++ project and build its Editor target. The kit adds the native project plugin
`Plugins/Gam3Ravine`, which declares its PCG, ProceduralMeshComponent, Json and editor import dependencies. Its world actor
consumes the same baked positions as Unity, Godot and Three.js. Generation happens in the shared offline
exporter. All Unreal placement, geometry, streaming and presentation code is C++.

## Open the pilot

1. From the installed project root, generate a new pack with
   `node Tools/gam3/ravine/scripts/build-ravine.mjs Content/RavineWorld --seed 42 --size-m 512 --cliff-thickets`.
   This requires a C++17 compiler and a new output directory. Alternatively, copy a complete pack from
   the other engine integrations. The actor expects `Content/RavineWorld/world.json` and the relative
   files under `cells`. The World Directory property can select a different folder under Content.
2. In Project Settings → Packaging → Additional Non-Asset Directories to Package, add `RavineWorld`.
   For a version-controlled packaging config, add the following entry to `Config/DefaultGame.ini`.

   ```ini
   [/Script/UnrealEd.ProjectPackagingSettings]
   +DirectoriesToAlwaysStageAsUFS=(Path="RavineWorld")
   ```
3. Place one **Gam3 Ravine World** actor at identity transform in a World Partition level with external
   actors. Keep its Is Spatially Loaded flag off. Add lighting and the game's local player camera. Use
   a spectator pawn for the first visit. The actor creates its cells during play. For a walking pawn, keep
   movement suspended on spawn or teleport until the actor's native `IsFineTerrainReady(WorldPosition)`
   returns true and a floor trace hits. A game module calling the helper must depend on `Gam3Ravine`.
4. In Play or Standalone, use the `eye` and `target` of each manifest view. A manifest position
   `[x,y,z]` in metres maps to Unreal `(100*x,100*z,100*y)` in centimetres at the actor origin.
   For an exact camera angle use `(TargetCm - EyeCm).Rotation()`. In the seed-42 pack the first eye
   is approximately `(1163,-6100,230)` cm.
5. The preview uses colored engine shapes and a simple water surface at the manifest's water height.
   Assign an **Authored Palette** for the complete art set or set the seven **Palette** slots individually. Each mesh uses its own materials,
   a ground pivot, its intended centimetre dimensions, and the uniform scale from the field. Set
   Terrain Material and Water Material on the actor to override defaults. Terrain UV0 covers 0–1 per tile.

| Slot | Layer | Approximate preview height at scale 1 |
| --- | --- | --- |
| 0 | Canopy | 12 m |
| 1 | Subcanopy | 4 m |
| 2 | Shrubs | 1.2 m |
| 3 | Ground cover | 0.35 m |
| 4 | Rock | 6 m |
| 5 | Vine | 2 m |
| 6 | Coarse canopy cluster | 10 m |

## Import the authored art

With the project Editor target built, run the native commandlet in a project that has the shared pack
under `Content/RavineWorld`. The source palette and art can live outside the project.

```sh
UnrealEditor-Cmd /absolute/path/Project.uproject -run=Gam3RavineImport \
  -Palette=/absolute/path/art/palette.json -Destination=/Game/RavineArt01 \
  -WorldDirectory=RavineWorld -AllowCommandletRendering -unattended -nop4 -stdout
```

Use a fresh destination folder for each import. The commandlet checks all source paths, then imports
one static mesh from each of the seven GLBs with its materials and textures. It normalizes each
mesh to the slot height above. The vine keeps its authored horizontal origin at the lowest tip. The
other slots use ground-centre pivots. With `-WorldDirectory`, it executes the native
PCG source for both bands of the first manifest cell. It checks every point's mesh path and compares
the fine counts and slot-6 canopy count with that cell's `counts` array before saving. The PCG
canopy output selects slot 6. The direct renderer also submits medium saplings, shrubs, ledges and vines from
`--medium-foliage` packs. Omit the world directory to import art independently of a generated pack. A graphics-capable Editor
with `-AllowCommandletRendering` compiles the material. A `-nullrhi` run can save the graph and verify
PCG data before the target cook compiles its shaders.

The palette's optional `surfaces` object contains `forestFloor`, `cliff` and `riverbed`. Each surface
specifies relative JPEG paths for `color` (sRGB), `normal` (OpenGL Y+, imported with the green channel
flipped), and `orm` (linear R occlusion, G roughness, B metallic). The optional `tileM` is the repeat
length in metres, defaulting to 3, 4 and 2 respectively. The generated **M_RavineTerrain** projects
floor and bed horizontally and blends two vertical projections on cliffs. The grade controls cliff
exposure and the 2.4 m band above the pack waterline controls riverbed exposure on flatter ground.
Tile length parameters can be adjusted in a material instance. Custom materials can read cell-local
horizontal metres from UV1, elevation in metres and shoreline weight from UV2, and height gradients
from UV3. Custom primitive floats 0 and 1 provide the signed XY cell origin in metres.

Assign **DA_RavinePalette** to the actor's **Authored Palette** or the graph node's **Authored Palette**.
An explicit mesh or terrain material on the actor takes precedence. Save the level or graph that
references the palette and include that level in the cook. The data asset holds hard references to its
meshes and terrain material. The GLB importer uses the engine's Interchange Assets content for its
material parents. Cook these dependencies through the saved project assets. Only the binary field pack
needs the additional UFS staging entry above.

The palette also accepts `closeModels` for canopy and subcanopy. The importer saves these meshes with
their planted pivots and the same slot heights. During play, **Max Close Trees** defaults to 24. The
actor switches a tree between card and close ISM batches as its vertical span passes within 18 m of
the camera or moves beyond 23 m. Set **Max Close Trees** to zero for the card-only comparison at
**Creek trunk and crown**. Run **Gam3.Ravine.CloseOwnership** in the Editor to check instance identity
and transforms across the handoff.

## Streaming behavior

The renderer indexes the manifest once. Each 128 m cell owns one sampled terrain surface plus instanced
mesh batches. Distances use the nearest point on the cell footprint. Defaults load detailed vegetation
and terrain collision within 160 m, then terrain and canopy proxies to 640 m. The next available request
prioritizes fine terrain beneath the viewer, including when a medium cell already covers that position.
Other newly requested cells receive coarse coverage before detailed vegetation is prepared.
The resident cap selects the nearest cells and can truncate the outer radius. The scheduler supports one
local player camera and looks up at most 32 cell widths of radius.

One worker job at a time reads and checks the selected payload, reconstructs the terrain and groups
transforms. The game thread stages one terrain section set or one instance batch per tick, capped at
4,096 instances per batch by default. At a tier change the active cell stays visible until the incoming
terrain and all incoming vegetation are ready, then the actor switches them together. Unreal can defer render-proxy creation and GPU uploads until
that reveal. Measure the commit frame as well as the staged CPU work. Count one staged
cell above the resident cap when budgeting memory. The actor retires at most one out-of-range resident cell
per tick. Terrain collision uses the rendered triangles in the fine tier. Vegetation, rocks, water and far
proxies are visual only. Implement gameplay entities or explicit near obstacles in the game's Mass and
collision systems where required.

Packs exported with `--medium-foliage` use `mediumTerrain: "adaptive-v1"`. The C++ worker builds the
standard medium cell from stitched 8 m interior, 4 m shoreline and 2 m ledge patches, preserving the
2 m tile perimeter. The worker reads rock and ordinary vine placements for support even when PCG handles
vegetation. Fine terrain and collision continue to use the full height grid.

`--medium-ground` adds non-colliding slot-3 clumps in medium terrain cells. The palette importer stores
`mediumGroundModel` as a cooked mesh reference. The runtime uses it for medium slot 3, with the normal
ground mesh available as a fallback. The clump instances do not cast shadows.
`--slope-ground` fits wider clumps to the medium terrain and carries pitch through the runtime
instance batches and the native PCG medium point output. Import `slopeGroundModel` to use the
authoring palette's wider mesh. The optional mesh reference does not require a separate actor.

`--bank-thickets` adds a per-cell bank shrub batch in fine and medium. The importer stores the
optional `bankShrubModel` on the cooked palette. Assign **Bank Shrub Mesh** when authoring a custom
palette. C++ PCG points carry `ShrubVariant=1` and `PaletteIndex=2` for broadleaf shrubs, and use the
ordinary shrub as a fallback when the optional mesh is absent.
The optional `mediumBankShrubModel` populates **Medium Bank Shrub Mesh** on the same palette. Medium
instances and native medium PCG points prefer it before the full bank shrub.
`--cliff-thickets` gives high shrubs independent per-cell instance bounds. Native PCG exposes
`BankShrubHigh` on point output when the manifest defines the split.

`--wall-ivy` sets `vineVariants: "ivy-v1"`. The streamer batches rooted wall ivy separately in fine
and medium cells. Import the optional `ivyModel` GLB or assign **Ivy Mesh** on the authored palette.
The importer preserves the slot-5 horizontal origin and normalizes its height to 2 m. Ivy falls back
to the ordinary vine mesh and its blockout. An explicit slot-5 mesh override applies to both species.
Native PCG exposes `PaletteIndex=5` and `VineVariant=1` on ivy points. Ordinary points receive
`VineVariant=0` in these packs. Medium ivy uses the exporter's fit to the existing stitched terrain.

`--ground-cover` adds an R8 texture derived from the fine placements. Keep `ground-cover.r8` beside
`world.json` and stage it with the other pack data. Import the current ravine palette to generate the
terrain material with the ground-cover parameters. The native renderer supplies the same texture to
the fine, medium and horizon terrain. Custom materials can use the parameters in
`Gam3RavineMaterialParameters.h`.

`--moss-cliffs` adds `moss-cover.r8` and its `mossCover` descriptor. Stage this file with the pack.
Regenerate the authored terrain material or expose `RavineMossCover` and `RavineMossCoverMapping` on
a custom material to use it. This independently mapped, linear R8 mask tints steep terrain in all
three tiers. The mapping vector contains the pack X/Z origin in metres, inverse atlas width in metres,
and water elevation in metres. The moss tint uses the first three components.

Water is clipped against each tier's native terrain triangles during worker decode. Water materials can
read the depth below the waterline in metres from `UV1.x`. The native **Gam3.Ravine.WaterClip** test
checks dry triangles, water depth and consistent intersections on shared edges.

The actor owns the lifespan of its runtime components. World Partition streams the rest of the map, and
OFPA packages the native level actor for editing.

## Stream the horizon

Packs with a `horizon` index add a third representation. **Horizon Radius M** defaults to 2,048 m
and **Max Resident Horizon Pages** to 96. Set either to zero for the two-tier presentation. With 128 m
cells, a complete page covers 512 × 512 m and owns up to 16 signed child coordinates. The page cap and
distance use the nearest point on each page footprint. At the edge of the window a whole page can extend
past the requested radius. A smaller cap can shorten visible range.

A second worker reads one page at a time. It reconstructs terrain from the shared triangulation and
height samples, computes area-weighted normals, and decodes slot-6 crowns. The 8 m interior and exact
2 m cell border are supplied by the reference exporter. A page uses one native procedural component
for land and water, plus one optional crown ISM. The horizon has no collision, shadows or ray-tracing
visibility. **Render Packed Vegetation** also controls the horizon crowns when a graph owns foliage.

The page draws each child until the mid or fine cell actually publishes. A published child is removed
from the page's render indices and crown transforms. Eviction restores its coarse representation. If
its desired page is still loading, the actor temporarily holds the previous cell. The renderer keeps
page vertex pools and the child index ranges in memory. Each mixed-page handoff rebuilds the page's
visible index sets and crown instance buffer. Unreal's procedural component recreates its render proxy
and can upload its vertex buffers again. Profile this handoff and whole-page arrival on the target
device. Each update can retire one old page and publish one new page, independently of the near-cell
budget.

The native **Gam3.Ravine.HorizonMask** automation test covers partial and full child occlusion and
restoration of terrain and water. From the repository root,
`python3 plugins/unreal/kits/ravine-world/tests/check-horizon.py /path/to/pack` runs corrupt-input
fixtures, decodes every signed page and verifies each coarse sample against its full-resolution cell.
Use a traverse over the 4,096 m pack for performance measurements. Include a teleport, a mid-tier
eviction, water edges and a turn across the 2 km skyline.

Export with `--skyline` to stage `skyline.bin` with its horizon pack. The actor prepares the
far terrain once on a worker and registers up to four 512 m page sections per tick on one native
component. The skyline shares the terrain material, including its cover atlases. When the observer
is inside the pack, pages at Chebyshev distance two or greater can draw. Any published horizon
page or fine/medium cell in that page hides its skyline section until eviction. The skyline
has no collision, shadows or vegetation. Settled route output reports displayed pages in
`skylinePages`; `observerTerrain` continues to measure local tier ownership.

With `--skyline-canopy`, G3S2 pages also carry distant canopy stands. The actor attaches one shadowless, collision-free instanced mesh per occupied page and applies the same ownership rule as its skyline section. The importer accepts a relative `skylineCanopyModel` GLB in the palette. The runtime fits that mesh, or fallback slot 6, to the 10 m stand basis. The route reports the number of stands on owned skyline pages as `skylineStands`.

## Generate through a native PCG graph

The kit also supplies **Ravine Cell Points** (`UGam3RavinePointsSettings` and `IPCGElement`).
Choose this path to integrate the field into an existing Unreal PCG authoring and build pipeline.

1. Create a PCG graph and add **Ravine Cell Points → Static Mesh Spawner → Output**. In the cell node,
   set World Directory and choose the Authored Palette or assign seven Mesh Palette assets. On Static Mesh Spawner choose
   **Mesh Selector By Attribute** and enter **Mesh** as the attribute name. Its native selector expects
   the soft asset paths emitted by the node. `PaletteIndex` is an integer available for graph filtering.
   Use the CPU spawner and set the descriptor's collision to NoCollision for decorative vegetation.
2. For the first cell, disable Use Execution Cell on the node, specify e.g. `(-1,0)` and generate once on a
   single unpartitioned component. Compare the point count and palette totals with that cell in
   `world.json`. Enable **All Medium Placements** to read the complete medium layer, including
   ground clumps. **Canopy Proxy** reads only the medium crowns. For a terrain-only backdrop on
   either graph run, disable **Render Packed Vegetation** on the native ravine actor.
3. For many cells, enable Use Execution Cell, enable partitioning on the PCG component, enable the **2D**
   grid and set the graph's default hierarchical grid to **12,800 cm**. Align the generation grid with the
   pack's lower corners at integer multiples of 12,800 cm in X and Y. At the source volume's outer edge,
   the node clips points from the owning cell to the source footprint. The source node has no input pin and executes on the graph's default grid. Each local
   component emits its own footprint's world-space points. Reusing a fixed coordinate across every
   partition duplicates that cell's output.
4. For a saved world, assign the source's Data Layer and HLOD Layer, generate using the PCG World Partition
   builder, save the native output, then build World Partition HLODs and cook the map. Check the actual
   distant foliage silhouettes in the built HLOD. The direct runtime actor's fine/proxy replacement and
   the graph spawner's saved batches have independent lifetimes. Give each terrain/foliage region one
   presentation owner.
5. The source reads the active cell file on every graph execution. Regenerate after replacing external
   payloads. The shared manifest index refreshes on timestamp change or a change to Pack Revision.
   Save the graph with its reference to the production palette so its meshes are reachable by the cooker.
   For graph-owned trees, author mesh LODs in the graph's foliage assets. The camera-driven close mesh
   swap belongs to the runtime actor's instance batches.

The installed editor automation test **Gam3.Ravine.CellPoints** executes the native source against an
isolated signed-cell fixture. It checks fine and proxy counts, centimetre/axis conversion, yaw, scale,
palette and spawner mesh metadata. Run it in Session Frontend → Automation or through the project's
Unreal automation runner.

## Run the shared acceptance route

Use a Development game or the Editor's standalone game mode with a local player. Copy the same pack into your configured Content folder and pass an absolute path to the external route JSON generated for that pack. For example, the following command runs the common route using the project's authored ravine world and writes a result to the game log.

```sh
UnrealEditor-Cmd MyGame.uproject /Game/Maps/Ravine -game -unattended -stdout -FullStdOutLogOutput -Gam3RavineRoute=/absolute/path/route.json -Gam3RavineRouteExit
```

The route takes ownership of one transient camera through the normal local PlayerController. It converts pack metres through the world actor's transform and uses a 55° vertical, 16:9 view. If the map contains no ravine actor, the opt-in launcher creates one native driver at the origin with the kit's blockout palette. Use `/Engine/Maps/Entry` for a loose-file streaming check. Use one authored actor, its palette and the project's lighting for render comparisons. `-Gam3RavineRoutePack=Ravine4096` selects a different relative Content folder when needed. To run the same stream without graphics, append `-nullrhi`. For a packaged game, stage the raw pack as UFS data and cook the chosen map.

At every stop the runner checks the actual camera position and direction, the exact requested fine and medium cell tiers, completion of staged reads, page publication, completed evictions and the close-tree selection. The `outside` stop requires zero resident cells and pages. A failed stream request or per-stop timeout logs `GAM3_RAVINE_ROUTE_ERROR`. The default timeout is 300 seconds per stop. Override it with `-Gam3RavineRouteTimeout=SECONDS`. The camera restores its previous view target after completion. `-Gam3RavineRouteExit` also exits the process with success or failure status.

The Unreal route also reports `observerTerrain.checked` and `observerTerrain.missing` for manifest cells
in the camera's 3×3 neighborhood. A published fine or medium terrain cell, or a visible horizon child,
counts as an owner. Travel sums these counts once per moving pose. Short configured streaming radii
can produce intentional misses. At a settled stop, `viewerCellCollision` records whether a downward
collision trace hit the published fine terrain beneath the camera. Travel reports the number of poses
with a hit in `viewerCellCollisionFrames`.

A completed run logs one `GAM3_RAVINE_ROUTE` JSON record. Fine, medium and horizon count published terrain cells. Close counts promoted trees. `settleMs` measures elapsed wall time from teleport until publication is observed. `frameMs` contains consecutive game-tick wall intervals after settling. `rendered` requires a non-null RHI and a game viewport draw observed in every sampled interval. The manifest SHA-256 is computed from the loaded bytes and checked against the route when supplied. The whole-pack SHA-256 is carried from the offline route. The result includes renderer, viewport when present, manifest path and streaming settings. Run the shared `scripts/check-ravine-route.mjs ROUTE.json GAME.log` from the vast-world-generation skill to check it.

## Verify a target build

- Compare camera views with the other engines, inspecting stem density, ground cover, terrain seams, water
  edges and the visible silhouette when turning or crossing the fine radius. Keep the spectator in one
  position until all selected cells have activated. Use `Log LogTemp Verbose` to see per-cell activations.
- Walk and fly across both signed tile axes. Return twice, then teleport and wait for the new arrival
  cell. Check for missing ground, duplicate foliage, stale completions and repeated component growth.
  A packaged run must log `Gam3Ravine: indexed 16 cells` for the default pilot.
- Record resolution, target device, peak world memory, game/render/GPU frame times, terrain collision
  cooking, ISM upload costs and masked/shadow passes. Evaluate the terrain commit separately because a
  single collision cook is a unit of work outside the instance count cap. Production palette assets change
  the cost substantially relative to the blockout meshes.
- From the repository root, compile the kit's shared decoder probe with
  `c++ -std=c++17 plugins/unreal/kits/ravine-world/tests/wire.cpp -o /tmp/ravine-wire`. Run
  `/tmp/ravine-wire path/to/pilot/cells/*.instances path/to/pilot/cells/*.proxy`. Its seven totals should
  match the top-level manifest counts. The probe also prints optional medium understory and cliff
  totals. It covers the 128 m reference contract, field decoding,
  signed heights, invalid bounds, scales, representation tags and truncated payloads.
