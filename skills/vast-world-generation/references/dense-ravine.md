# Build and review a dense ravine

Use the same generated pack and authored camera views in each engine. The 512 m pilot uses terrain terraces,
a wet channel, rocky slopes, mixed-height canopy, subcanopy, shrubs, ground cover, and hanging plants. It
places detailed cover and separate coarse crown clusters. Seeded rock buttresses break up the broad
slopes. Larger formations follow alternating creek banks and grow steep faces with planted aprons and
shelves. Narrow rock beds break up the centre of each face. Staggered rock stacks above those beds have
flat upper surfaces and setbacks that create shelves for grass, shrubs and trees. The generator samples
the ground below both sides of each rock heel and under its tip before placing a projecting ledge in the
fine rock batches. The exporter uses the
same formation field for terrain and planting, so the cliff stays visible between the ground cover at
its foot and on its shelf. The creek bends through deep pools and shallow riffles. Low gravel bars form
on the inside banks, with less ground cover near the waterline. The scatter uses the exported terrain
triangles for plant height and slope and turns cliff rocks toward the downhill side.

Hanging plants attach by their uphill roots on terrain shoulders or the exposed rim of a projecting
rock. The generator checks the terrain under the tip and lower foliage for long runners. Short hillside
plants can trail back into the slope. The original 4,096 m seed-42 rock colonies placed 282 supported
vines on 95 of the 108 projecting ledges. This fit uses the starter vine and rock mesh dimensions. Preserve their local
orientation and attachment points when replacing either asset.

When a short vine's root falls inside a boulder, the generator tries open positions on the rock rim.
Each accepted move keeps the root and tip in the owning cell. In a stock-art geometry audit of the
4,096 m pack, this reduced fully hidden short plants from 10,601 to 6,235 at the same placement count.
The generator also adds long runners where steep triangles meet a gentler shelf and at unused rock rim
sockets. It checks the planted root, midpoint and tip against the terrain and nearby rocks. A runner on
a projecting rock can hang well above the valley floor. Other terrain-rooted runners stay closer to
the wall. Seeded patches and occupied root pockets leave exposed rock between colonies.
At seed 42, the added pass places 82 runners in the 512 m pack and 859 in the 4,096 m pack. The large
pack has 204 of these rooted on rock rims. The longest planted runner extends 9.53 m from root to tip.

The C++17 generator writes `world.json` after writing every tile in a new output directory.

```sh
node scripts/build-ravine.mjs /tmp/gam3-ravine --seed 42 --size-m 512 --moss-cliffs
```

Run the command from the skill directory. In a project with the Unreal or Unity kit installed, use
`node Tools/gam3/ravine/scripts/build-ravine.mjs` with the same arguments. Terrain and placement can be
regenerated without the editor. Use a fresh directory for each revision or seed.

| Engine | Entry point |
| --- | --- |
| Unreal | Install `ravine-world` with the Unreal kit installer. Use the kit's native actor and native PCG integration where appropriate. Keep project C++ logic, OFPA and per-cell instancing. |
| Unity | Install `ravine-world` with the Unity kit installer. Use its editor builder, Terrain tiles, instance batches and coarse view. |
| Godot | Build the [C++ GDExtension adapter](../adapters/godot/README.md) and follow its preview instructions. |
| Three.js | Run the [native Three.js preview](../adapters/threejs/README.md) or integrate its streamer into a game. |

## Open meadows in the forest

`--meadows` adds seeded open meadows with soft forest edges. A low-frequency field covers roughly a quarter of
the land; inside it the exporter keeps about 3.5% of the canopy as solitary trees, removes nearly all saplings,
thins shrubs and raises ground-cover density. The rule lives in the same canopy test the fine, medium and
horizon tiers sample, so every tier agrees, and the ground-cover atlas follows the denser meadow sward. The
manifest records `meadows` as `glades-v1`.

```sh
node scripts/build-ravine.mjs /tmp/gam3-meadows --seed 42 --size-m 4096 --skyline-canopy --canopy-strata \
  --slope-ground --woodland-succession --meadows
```

On the seed-42 4 km pack without escarpments, canopy and sapling stems fell from 952,563 to 580,539. Without
meadows no point lay 14 m from a stem; with them the widest clearings reach about 50 m from the nearest trunk.

## Bake a trail through named places

The sample trail runs from the forest edge through the saddle to a meadow on the west bank. It has a
6 m tread and a maximum grade of 0.12 (12%). From the skill directory, export the plan and build a
1,024 m pilot with the same geology and planting used to choose its waypoints.

```sh
node scripts/world-plan.mjs assets/temperate-valley.json > /tmp/gam3-world-plan.json
node scripts/build-ravine.mjs /tmp/gam3-trail-pilot --world-plan /tmp/gam3-world-plan.json \
  --size-m 1024 --skyline-canopy --canopy-strata --slope-ground --woodland-succession \
  --inset-shelves --branch-valleys --highland-benches --regional-strata
```

Use the same plan with `--size-m 16384` to place the trail at the same world coordinates in a larger
pack. The plan supplies the seed and, by default, the square world width. The dense exporter supports
the `ravine` landform. Keep `plains` and `mountains` in the planner until their exporters are available.

The C++ builder joins each path's ordered waypoints with straight segments and rounded ends. It samples
the original elevation every 8 m and limits grade across the full tread. Overlapping earthwork bounds
share the strictest grade limit. The builder extends the graded surface far enough to support an 8 m
terrain patch and blends it into the hillside over a 12 m shoulder. It rejects earthwork near existing
water before writing any cells. Choose another waypoint for a dry crossing or author a bridge separately.
Set optional `maxCutM` and `maxFillM` in the recipe to bound the deepest excavation and tallest fill
across the whole earthwork, including its shoulders. The sample limits these to 4 m and 3.5 m. The
exporter measures both against the original encoded terrain before publishing the pack. A different
terrain profile or seed can put a steep slope under the same coordinates and exceed those budgets.

On the seed-42 16 km pack, this 95 m trail crosses both axes of the cell grid. The steepest triangle
touching its tread measured 5.06% in fine terrain and 4.91% in the medium and horizon meshes.
The deepest cut measured 3.83 m and the tallest fill 3.06 m. All 32,512 shared terrain edges matched.

Fine plants, rocks, medium clusters and horizon crowns clear the trail using the stock palette's horizontal
bounds. The far skyline can reduce a stand's width to stay outside the tread. Base-level ground-cover and
moss texels also clear the tread, including their bilinear sampling footprint. With custom art, check that the
scaled meshes fit the stock bounds. The `trails` field in `world.json` records the paths that were baked.
Use the [trail checker](../../../evals/ravine-density/README.md#check-a-baked-trail) to measure grades,
placement clearance and seams on the exported pack.

## Use a layered asset palette

The fallback geometry helps verify imports. For a visual pass, bind seven art assets with the dimensions
below. Keep branches and trunks in the canopy asset, add smaller trees and ferns underneath, and choose
rock geometry with real ledges and broken profiles. Put lit and shaded regions in the same shot so the
stand's depth reads clearly.

| Palette index | Asset | Height at scale 1 |
| --- | --- | ---: |
| 0 | Canopy tree | 12 m |
| 1 | Subcanopy tree | 4 m |
| 2 | Shrub or fern | 1.2 m |
| 3 | Ground-cover patch | 0.35 m |
| 4 | Rock formation | 6 m |
| 5 | Hanging or clinging vegetation | 2 m |
| 6 | Coarse canopy cluster | 10 m |

Build the entire starter palette from the skill folder with Node.js, Blender, Python 3.10 or newer,
and a C++17 compiler (`clang++`, `g++`, or `CXX`). The final `palette.json` binds the detailed and
distant foliage cards, close trees, three other plant meshes, the rock mesh, and the terrain textures.
The rock has a closed underside and shares the baked cliff's surface maps. Cross-joints vary across
the scan-derived color, normal and occlusion maps. The rock mesh smooths slopes between sharp creases
while preserving the ledge triangles and plant contacts. The build reuses the
downloaded Poly Haven source and publishes the palette into a fresh directory after all stages finish.
On Windows, use the virtual environment's `Scripts/python.exe`. Use `--blender` to select a Blender
executable outside `PATH`.

```sh
node scripts/fetch-ravine-art.mjs /tmp/gam3-ravine-source --cliff-scan
python3 -m venv /tmp/gam3-card-tools
/tmp/gam3-card-tools/bin/python -m pip install numpy pillow
node scripts/build-ravine-art.mjs /tmp/gam3-ravine-source /tmp/gam3-ravine-art \
  --python /tmp/gam3-card-tools/bin/python --cliff-scan /tmp/gam3-ravine-source/cliff-scan
```

The GLBs use metre dimensions and a ground pivot. Each hanging vine has a crown that leans uphill and
five tapered runners with folded periwinkle leaves. Keep the authored horizontal origin of slot 5 at the
lowest tip. The root of the 2 m mesh is about 1.78 m above the tip and 0.74 m uphill along local −Z.
The vine uses 346 triangles in one double-sided
cutout material. The compact fern uses the scan's registered alpha map to separate its leaflets and keeps
one 420-triangle mesh. Re-run the fetcher to add this map to a source cache made before the fern update.
Preparation recovers transparency from the grass and periwinkle scan atlases so the space between leaves and blades
is transparent. Review the silhouettes and textures after decimation. Use a project palette for the
target build. [Poly Haven license](https://polyhaven.com/license) · [Powered by Poly Haven](https://polyhaven.com/our-api)

Add `--compact-grass` to the palette build command to opt into the 54-triangle version of the stock
105-triangle grass. It keeps the planted bounds, cutout material, scan texture and all slot-3 placements.
Across the fixed 4 km creek and overlook views, compact grass covered approximately 85% of the stock
grass pixels in the offscreen depth-and-cutout pass. The default palette uses the full mesh. If the
prepared source topology changes, the build reports that it kept that source mesh.

Add `--compact-fern` to bake the stock ordinary shrub at 320 triangles instead of 420. The recipe
keeps the planted bounds, basal vertices, cutout material and texture. It applies to the verified
`fern_02_c` source. Across three matched Three.js woodland views, the option reduced color-pass
triangles by 3.5–3.9% with identical draw and shadow counts. The fern mask intersection over union
was 0.908–0.935 within 5 m. Review close foliage with the same camera before choosing the smaller
mesh. All four engines can use the palette with the same pack.

Add `--fine-vines` to bake finer leaves and longer trailing shoots in slot 5. The 426-triangle mesh
uses the same planting root, tip, bounds and material textures as the 346-triangle stock vine. It
can use the same pack in every engine. Use the authored cliff camera to review both options with
matching light and scale, especially at the largest rim placements.

At the 512 m **Cliff face and shelves** pose, an identical 540 × 960 Godot portrait counted visible
slot-5 pixels using a material mask and scene depth. The projecting-shelf crop grew from 73 vine
pixels in the prior pack to 3,089 in the new pack with stock art. The fine-vine palette raised it
to 3,203. The crop farther below the shelf gained a single narrow strand. This camera exposes which
ledge supports each colony and how much rock remains visible behind it.

### Rebuild individual art tiers

The original Poly Haven trees have modeled leaves. Many disconnected leaves survive Blender decimation.
Bake the three sets of intersecting, depth-sliced cards before binding the palette to a large pack.
Each source triangle contributes its albedo and silhouette to a slice. The GLBs use one masked material
with an embedded texture. The double-sided canopy and subcanopy use up to 48 triangles each at their
12 m and 4 m planted heights. The 10 m proxy uses up to 24 triangle pairs with opposing winding and
the same crown normals. Backface culling leaves one triangle per pair facing the viewer. Keep culling
and the imported normals when assigning replacement materials. This keeps the lighting consistent
across the two sides of a card. In the fixed 960 × 540 Godot ridge capture, adjacent proxy pixels that
differed by at least 35 luma levels fell from 20.9% to 15.0%. The proxy silhouette covered about 31.7%
of both frames. The paired faces increase submitted triangles and keep the same instance and batch
counts. Profile the geometry cost in the target renderer.

The command copies the four other slots from the base art palette into a **new** directory.
Omit `--base-art` to keep those four slots empty for the preview's fallback meshes.

```sh
blender -b --factory-startup --python-exit-code 1 --python scripts/prepare-ravine-art.py -- /tmp/gam3-ravine-source /tmp/gam3-base-art --for-card-bake
/tmp/gam3-card-tools/bin/python scripts/bake-ravine-cards.py /tmp/gam3-ravine-source /tmp/gam3-ravine-cards --base-art /tmp/gam3-base-art
```

The baker compiles its rasterizer in a temporary directory and publishes the palette after all three
GLBs are complete. For finer depth detail, try `--layers 16 --pixels 256`
to produce up to 96 triangles on each detailed tree. Each extra slice also adds masked pixel work.

The fetcher also downloads three terrain materials. The baker includes them as optional `surfaces` entries in
`palette.json`. Each `forestFloor`, `cliff`, and `riverbed` entry has relative `color`, `normal`, and `orm`
paths and a `tileM` measured in world metres. Treat color as sRGB. Read the normals as OpenGL tangent-space
Y+ and ORM as linear occlusion, roughness, and metallic in R, G, and B. The starter repeat distances are
3 m for forest floor and cliffs, and 2 m for the riverbed. [Forest Leaves 02](https://polyhaven.com/a/forest_leaves_02) ·
[Lichen Rock](https://polyhaven.com/a/lichen_rock) · [River Small Rocks](https://polyhaven.com/a/river_small_rocks)

For large exposed faces, bake a longer cliff tile into a new copy of a prepared palette. The command
uses the same Python environment as the card bake. It blends translated copies of the existing scan
and quadruples its repeat length. The default 3 m texture becomes a 12 m tile. All four adapters read
the resulting palette through their usual surface-map import. Budget for three additional 2,048 px
source maps in the generated art directory and larger in-engine cliff textures.
With `--cliff-scan`, the baker combines the original lichen rock with the layered Cliff Side scan. It
produces a 32 m tile with varying bedding angles and localized lichen, using the same three 2,048 px maps.
[Cliff Side scan](https://polyhaven.com/a/cliff_side)

```sh
/tmp/gam3-card-tools/bin/python scripts/bake-ravine-cliff.py /tmp/gam3-ravine-cards /tmp/gam3-ravine-cliff-art
```

A 24-view CPU comparison of the 48-triangle meshes against the original geometry at 144 px measured mean
occupied-pixel ratios of 1.00 for the canopy and 0.98 for the subcanopy. The corresponding silhouette
intersection-over-union values were 0.61 and 0.60. Those measurements used the base mip with a hard mask.
Downsampling makes narrow leaves disappear sooner. In a six-view mip test at 64 px, canopy coverage was
0.71 of the reference at alpha cutoff 0.5 and 0.96 at 0.375. The detailed GLBs start at cutoff 0.375 and
the proxy at 0.25. Check alpha-mask import, mip coverage, visible card edges, shadows and overdraw on
each actual renderer. Use full three-dimensional foliage where players can walk into or closely inspect a crown.

## Add geometry for close trees

Bake the close tier from the same two tree sources. Use the Python environment from the card bake with
Python 3.10 or later, and provide a Blender executable. Give the script a new output path. It copies the
base art and adds two GLBs with the same planting origin and height as the corresponding cards.

```sh
/tmp/gam3-card-tools/bin/python scripts/bake-ravine-close-trees.py /tmp/gam3-ravine-source /tmp/gam3-ravine-cards /tmp/gam3-ravine-close-art
```

The close bake aligns each stock trunk's foot with the terrain anchor and tapers the canopy scan's
wide base. The correction blends out below the crown, preserving crown geometry and tree height.
An existing world pack can use the new art at its original tree transforms. Give the resulting palette
to the Godot and Three.js previews, reconvert it with Unity's FBX tool, or reimport it into Unreal's
cooked palette.

In the seed-42 8 km ravine, sampling the same diagonal cells before and after the bake reduced the
number of canopy placements with at least half their basal wood vertices more than 25 cm above the
fine terrain from 5,892 to 72 of 15,444. The same count for saplings fell from 2,363 to zero of 18,297.
The paired Three.js creek view kept the same 24 close trees and submitted the same color geometry.

The optional `closeModels` array in `palette.json` follows the seven model slots and uses `null` for slots
without a close mesh. The starter canopy has 4,714 triangles and the subcanopy has 2,620. Each uses
opaque trunk and branch geometry and small masked leaf clusters placed throughout the crown. The native
streaming adapters select up to 24 trees by default from published fine cells, using distance to each tree's
vertical span. A tree enters within 18 m and can remain close up to 23 m. Its detailed mesh takes the
place of its card in the instance batches. The baked placement and uniform scale stay the same.

## Vary canopy height across stands

Add `--canopy-strata` to the pack command to group smaller and larger crowns into stands.
The seeded age field changes canopy scale while preserving stem anchors, yaw, and placement counts.
Each 32 m stand can grow one taller tree from an existing interior anchor on suitable ground.
The option uses the same palette and binary layout in all four engines. The manifest records
`canopyProfile` as `strata-v1`.

When a taller tree supplies the highest point in a 16 m medium group, the proxy keeps its anchor
and crown top. The 32 m horizon group takes its height from the published medium trees. It uses the
untrimmed group scales to estimate width and moves toward the highest parent if the usual centre
would lose the crest over a gully. The medium understory selection follows the new canopy gaps.

In the seed-42 8 km escarpment pack, 13,195 of 1,791,952 canopy stems reached 26 m. All 9,611
tall trees that dominated their 32 m groups kept their horizontal anchor through both tiers.
The correlation between mean tree heights in neighboring stands rose from 0.003 to 0.733.
Use the `canopyHeight` report from [the density evaluator](../../../evals/ravine-density/README.md)
to repeat that calculation.
The 95th percentile of medium-to-horizon crown-top error fell from 9.36 m to under a centimetre,
and every group stayed within 0.49 m. The estimated horizon outer footprint changed from
98.03% to 97.43%. Its inner footprint at 60% of the radius fell from 75.06% to 63.35%.

In matched Three.js captures with the stock palette, visible tree pixels went from 13.59%
to 13.83% at the ridge, from 18.86% to 18.83% at the overlook, and from 21.87% to 20.22%
at the cliff. Submitted triangles changed by less than 1.3% at all three poses with the
same configured shadow pass.

## Vary understory between stands

Use `--woodland-succession` for upland grass, fern shrubs, and saplings that respond to openings
in the generated canopy. Each generation page samples the accepted fine crowns in that page
and a one-cell halo. Site grade, aspect, and seeded patches of moisture and regrowth give open
areas a range from sparse clearings to dense thickets. Moist shade can support ferns beside the
existing ground cover. Creek cells and the tagged cliff and bank colonies keep their existing plants.

```sh
node scripts/build-ravine.mjs /tmp/gam3-woodland --seed 42 --size-m 8192 \
  --skyline --canopy-strata --ridge-vegetation --woodland-succession
```

The option includes `--medium-foliage`. In upland medium cells, the 40-place ordinary woody
budget can retain one sapling and one shrub in each 32 m patch, plus two additional saplings
per 64 m area. The exporter chooses eligible stems from the fine tier, checking the medium
surface before selecting them. The same R16 heights, crown positions, palette slots and placement
records work with the Unreal, Unity, Godot and Three.js adapters. The manifest records
`woodlandSuccession` as `woodland-v1`.

Use `measure-ravine.mjs --woodland` on matched exports to measure dry open and closed patches,
including how many ordinary shrub patches persist in medium. Check fixed eye-level views in a
gap, a shaded stand, and a damp hollow. Compare the number of visible plant pixels and the GPU cost
with the same art and camera. [Woodland measurement definitions](../../../evals/ravine-density/README.md)

In the seed-42 8 km pack, median counts in open 32 m patches went from 14 to 38 saplings, 24 to 54
ordinary shrubs, and 281 to 641 grass tufts. Closed patches retained a median of 649 grass tufts,
down from 729. Ordinary shrubs persisted into medium in 99.91% of eligible dry patches, up from
41.97%. All 4,096 height tiles and 256 horizon pages matched the control. Fine placements used
14.34 MB less storage and medium placements used 0.68 MB more.

In a fixed Three.js clearing view, visible saplings and shrubs covered 25.88% of the frame, up
from 8.83%, with gains both near the camera and 8–20 m away. Submitted triangles increased by
17.52% across the color and shadow passes. A separate grass-only Metal check on an M5 Max at
960 × 540 increased visible grass pixels by 45%, with a median GPU time of 0.82 ms before
and 0.81 ms after using the same 32 m batching.

## Add planted karst outcrops

Use `--karst-outcrops` to generate seeded groups of broken pillars with separated summits and
stepped shoulders. The option includes `--ridge-vegetation`, so the existing shelf shrubs, ivy,
and moss rules can use the new surfaces. The exporter preserves the creek corridor, active gully
samples, and submerged terrain. Every engine uses the same R16 tiles and placement records.

```sh
node scripts/build-ravine.mjs /tmp/gam3-karst --seed 42 --size-m 8192 \
  --skyline --canopy-strata --woodland-succession --karst-outcrops
```

The manifest records `karstProfile: "outcrops-v1"`. When there is a suitable formation and
viewing position, it also records **Karst pillars and planted shelves**. The shared route generator
adds that view as the `karst` checkpoint. In the seed-42 8 km pack, 993 of 4,096 cells gained newly
raised terrain. About 1.12 km² rose at least 50 m. The western group in the authored view rises
roughly 103–114 m above its original ground.

With `--skyline`, the exporter ranks 64 m blocks by how much their coarse faces lose their peaks.
It selectively samples stronger peaks at 16 or 8 m, stitching the new vertices into neighboring
blocks and keeping the original 2 m page borders. On the same seed-42 terrain, the p95 peak loss
in blocks with at least 40 m of new relief fell from 75.5 to 9.6 m. Across all 256 pages, the
far terrain used 646,382 triangles instead of 302,080. The G3S1 format and page limits stay the same.

The exporter subdivides steep patches on newly raised terrain where the medium surface differs
from the fine mesh by more than 8 m. It tries 4 m spacing before adding 2 m detail, keeps a buffer
around the creek and wet patches, and fits medium plants to the refined triangles. On the same
seed-42 terrain, across 537,116 samples raised more than 15 m, p95 medium-to-fine height error fell
from 12.69 to 2.86 m and the largest gap fell from 68.77 to 8.00 m. The total medium mesh grew
from 5.20 to 5.58 million triangles, with refinement in 779 of 4,096 cells and identical creek
water geometry. Use the authored checkpoint and a fixed camera crossing the tier boundary to
check the handoff.

On steep shelves, the stitched 8 m horizon mesh can bury a merged crown. The exporter checks
the crown top against both the horizon triangles and the 2 m terrain. It searches the same
32 m group for a place near an existing tree, keeping the crown's elevation and scale fixed.
The seed-42 8 km pack recovered all 19 buried crowns out of 65,365. Their horizontal shifts
ranged from 1.0 to 6.1 m.

The starter canopy cards have opaque stem feet offset from their pivots. For a steep shelf,
the exporter checks crowns whose pivots sit more than 2 m above horizon terrain. It looks for
visible stem contact with both terrain meshes. Among those crowns in the seed-42 pack,
unsupported lower stems fell from 211 to 82 and wholly unsupported cards fell from 26 to 11.
The 130 moved crowns kept their heights, scales, yaw, and owning group.

Use `--fractured-outcrops` to open angled joints in some of the inland pillars and expose
lower shelves for ivy and shrubs. It enables `--karst-outcrops` and records
`karstFractures` as `joints-v1`. The existing terrain, atlas, and instance formats carry the
result to all four engines.

```sh
node scripts/build-ravine.mjs /tmp/gam3-fractured --seed 42 --size-m 8192 \
  --skyline-canopy --canopy-strata --woodland-succession --fractured-outcrops
```

Use the same **Karst pillars and planted shelves** camera on the two packs to inspect the
upper rock joints, the lower ledges, and the plants along their edges. Add an eye-level
view from the woods beneath the outcrops to check how much of the new relief remains visible
through the canopy. In the seed-42 comparison, the nearest changed fine terrain sample was
196.05 m from the creek centerline. The creek water and its surrounding terrain and atlas
samples matched, and the medium mesh rose from 5.58 to 5.62 million triangles. Grounded ivy
on the raised terrain increased from 11,018 to 12,050 instances. Local shrub and ivy counts
vary by shelf.

In the matched 768 × 432 Godot captures, the terrain outline dropped by up to 32 pixels
on the woodland approach. Trees covered most of the opening. From the crest, the outer
outline held while 5,031 terrain pixels shifted by at least 10 m in view depth.

The 8 km run had no horizon crown tops below the terrain at their pivots. At 16 km, a
second search recovered five buried pivots at contributing stems in their original 32 m
groups. Those moves improved upper canopy exposure and preserved the recorded crowns'
height, scale, and yaw. Seven of 261,471 pivots still fell below the fine or horizon
surface. The unfractured pack had six.

Use `--inset-shelves` to give shrubs, ground cover, and ivy more room below the tops of the
inland pillars. The exporter flattens part of the middle face into short shelves on one
flank. Cross-joints separate the shelves. The existing drainage mask protects the creek,
and the stock planting rules fit roots to the resulting terrain. The option includes
`--fractured-outcrops` and records `karstShelves` as `inset-v1`.

```sh
node scripts/build-ravine.mjs /tmp/gam3-shelves --seed 42 --size-m 8192 \
  --skyline-canopy --canopy-strata --woodland-succession --inset-shelves
```

Use the same crest and woodland-floor cameras to check which parts of the existing rock
face gain visible vegetation. The stock palette and terrain and placement formats support
the new shelves in all four engines.

In the seed-42 8 km comparison at 768 × 432, plants appeared in 3,021 previously bare
pixels at the crest and 958 on the woodland approach. The largest connected bare patch
on the original cliff footprint shrank by 33% and 7%, respectively. Visible wall ivy on
the approach fell from 185 pixels to 3. All 65,361 distant crown tops cleared the terrain
at their pivots. A crown displaced by the terraces recovered using a nearby stem on the
same slope. That move preserved its height, scale, and yaw.

At 16 km, six of 261,489 crown tops fell below at least one terrain tier. Both groups
with new fine or medium pivot intersections exposed at least as much stock horizon-card
area as the control. All 32,512 shared medium borders stitched exactly, and water geometry
matched the control in all 223 wet cells.

## Check the reference shots in a running scene

Capture the creek, the ledge and the overlook using the pack's first three camera positions. Compare the creek
to Epic's foreground cliff still. Occluding leaves, rock-root contact and understory should remain visible
as separate spatial layers. Compare the overlook to the wide ravine still. The canopy should continue up
successive slopes while exposed rock and the wet channel read as shaped breaks. Check that coarse canopy
preserves the occupied silhouette when fine foliage unloads. [Epic's PCG Short](https://www.youtube.com/shorts/kjD5qJTLTFQ)

Use a 16:9 viewport for matching engine captures. The Godot and Three.js previews, newly generated Unity
previews, and Unreal route camera use a 55° vertical field of view. Set the same field of view on any
authored camera you use in their place.

Use **Creek trunk and crown** to compare the close tier on and off in the same engine. It is the fourth
view in the 512 m pack and the sixth in packs with horizon pages. Look for continuous trunks, self-occluding
branches and leaf depth as the camera moves past the first trees. Record source counts by layer,
actual resident cells, frame time and GPU timing where exposed, plus peak memory. Capture the visual
reference and a timed repeated route as separate artifacts. A render using fallback meshes verifies the
adapter and composition inputs. The production palette and local rendering determine visual fidelity.

Use **Cliff face and shelves**, the last authored view, to inspect the west-bank face with the planted
shelf above it. To compare two generations, copy one view's eye and target into both runs. The authored
camera elevation uses the generated terrain, so the two packs may suggest different elevations.
For seed 42 at 512 m, the new formations raised 1,184 m² of terrain by more than 5 m and kept its slopes
below 25°. Those shelves support 832 ground plants,
56 shrubs and 87 trees across canopy and understory.

Hold the light direction, exposure, and shadow settings fixed during that comparison. The west face is
in shade with the starter Godot sun at `(-42, -36, 0)` degrees. For a second diagnostic shot, move the
sun to `(-42, 70, 0)`. This exposes foliage at the rock margins and makes large-scale form and texture
repetition easier to inspect. In pack coordinates the equivalent direction **toward** the sun is about
`[0.70, 0.67, 0.25]`. Three.js and Unity use the pack axes, and Unreal maps that direction to
`(0.70, 0.25, 0.67)`. Use the same sun pose on both packs at each lighting setting.

The medium tier keeps one canopy proxy per populated 16 m group. During export, a proxy can move up
to 2 m along each ground axis within that group to fill gaps in the source crowns. The fit preserves
its height, scale, and yaw and checks that the new position still sits against the terrain. The
[canopy agreement report](../../../evals/ravine-density/README.md) measures gaps and extra cover at both
transitions while the route verifies the rendered silhouette.

Generate with `--medium-foliage` to retain lower vegetation through the middle distance. It caps
each merged canopy's height against the tallest tree in its fine group, with a 4.5 m minimum proxy
height. It keeps up to 32 actual subcanopy instances and eight shrubs in each 128 m medium cell.
Their original transforms carry through the handoff. Selection favours creek banks, slopes and
canopy gaps, with ground contact checked against the adaptive medium terrain. Use the current
Unreal kit to read the additional medium slots.

Where the terrain has a dry bank just above the waterline, the exporter can swap selected terrain ferns
for smaller or equal-size ferns on the same rendered ground. It favours newly covered bank area next to
fine grass and keeps the terrain-fern count per cell. On seed 42 at 4,096 m, this increased the estimated
horizontal fern footprint on those banks from 3,652 to 7,524 m² with the same 8,192 terrain ferns. The
estimate uses 2 m samples and the starter fern's footprint.

Use `--medium-ground` to retain grass clumps between the fine grass and the distant canopy. It also
enables `--medium-foliage`. The exporter picks grass anchors from the fine placements near a dry,
supported contour, rotates each clump to follow the terrain, and keeps up to two per 8 m patch. Use the
starter palette's `mediumGroundModel` to render slot 3 as a 3.85 m grass strip with cutout blades and a
planted origin. The 48-triangle mesh carries the same leaf lighting on both sides. A custom palette can
use a mesh with the same 3.85 m × 0.70 m footprint and 0.35 m height. An omitted field uses its ordinary
ground mesh for the same clump placements. Keep the medium strip free of collision and shadow casting.

Seed 42 at 4,096 m produces 121,347 medium grass clumps across 1,024 cells. Fine placements and horizon
pages are byte-identical to the `--medium-foliage` pack. The density evaluator reports `mediumGround`
counts and 4 m bin occupancy by region. Use fixed cameras on a bank and from above the forest to check
where the new blades are visible and count the additional draw work before increasing the budget.

Profile fine grass from both a walking camera and an elevated camera. A single broad batch can
submit thousands of tufts outside the view. Choose the grouping that fits the renderer's culling
and draw budget. The offscreen Metal comparison keeps the terrain and visible pixels fixed
while measuring separate 128 m or 32 m grass draws. [Fine grass workload](../../../evals/render-workloads/README.md#fine-grass-on-metal)

| Engine | Fine grass grouping |
| --- | --- |
| Three.js | Pass the camera frustum to skip whole batches whose occupied subcell bounds all miss the view. [Three.js adapter](../adapters/threejs/README.md) |
| Godot | Pass `--grass-batches microcell` to let the renderer cull up to sixteen native MultiMeshes per fine cell. [Godot adapter](../adapters/godot/README.md) |
| Unity | Enable `SpatialFineGrass` or pass `-gam3SpatialFineGrass` to the preview builder. Nearby tufts share the existing 511-instance draw ranges and use the engine's camera and shadow culling. [Unity kit](../../../plugins/unity/kits/ravine-world/KIT.md) |
| Unreal | Profile the native instanced mesh components on the target platform. Their bounds and per-view instance culling govern the cost of the larger existing groups. [Unreal kit](../../../plugins/unreal/kits/ravine-world/KIT.md) |

For dense ordinary fine shrubs with opaque or cutout materials, test the Three.js `fineShrubBatchM`
option or Godot's `--shrub-batches quadrant`. They keep each existing plant and give the renderer smaller bounds.
Unity's **Tight Fine Understory Bounds** option uses the transformed mesh extents for each existing
fine sapling or shrub submission. In Unreal, measure native ISM instance culling and activation cost
with the target foliage materials before changing component grouping.

Use `--ground-cover` to carry the vegetation pattern into the terrain material. The generator pools the
fine grass and shrub placements across cell boundaries into one texture. It uses 4 m texels for the 4 km
pack, with coarser texels for worlds that would exceed 2,048 texels per edge. Terrain shaders use this
field to tint the soil underneath plants, with less influence on exposed cliffs and at the waterline.
The option includes `--medium-ground`.

The 4,096 m texture is 1 MiB before mipmaps and needs no extra terrain batches. In a matched Three.js
bank shot, both runs used 52 draws and 142,471 submitted triangles. In a matched Godot ridge shot,
both runs used 87 draws and 958,834 visible primitives. Compare rendered views for color continuity and
measure the added texture sample on the target GPU.

`--slope-ground` includes the atlas and fits broader grass clumps to the stitched medium terrain.
The exporter quantizes a pitch before testing the clump's root plane, rejects placements across sharp
terrain breaks or into water, and keeps the two-clump budget per 8 m patch. Some clumps use a half turn
and opposite pitch to vary their silhouette on the same slope. The starter palette's `slopeGroundModel`
is approximately 3.75 × 2.55 m horizontally and 0.35 m high. It uses 72 cutout triangles. Current
adapters choose the slope asset for this mode, with the medium strip and fine ground mesh as fallbacks.

Seed 42 at 4,096 m produces 211,108 slope clumps. A contact audit sampled the root card edges on the
rendered medium triangles, including translated and tilted placements. The largest sampled root gap
was 1.2 cm. In the fixed Godot bank view, medium grass rose from 4,573 to 26,830
visible pixels at 127 draws. Submitted primitives rose from 142,442 to 214,418. Use the ordinary
`--ground-cover` profile when the medium triangle budget is tighter.

`--bank-thickets` adds broadleaf shrubs in clustered patches above the wet gravel, on planted creek
terraces and gentler bank slopes. It includes the slope grass and ground-cover atlas. The near tier
keeps all eligible shrubs. The medium tier keeps up to two shrubs in each 8 m pocket, reuses their
horizontal positions, yaw and scale, and seats them against the stitched terrain. The starter
palette's optional `bankShrubModel` supplies an upright 1.2 m shrub with 384 cutout triangles and a
ground-centred origin. `mediumBankShrubModel` keeps the same planted bounds and leaves with 192
triangles. It is used in medium cells, with the full bank shrub and then the ordinary fern as fallbacks.
The upgrade works with existing `bank-v1` packs.

Seed 42 at 4,096 m adds 8,720 fine and 3,051 medium bank shrubs. In the 512 m density probe, creek-bank
bins containing a medium shrub increased from 4.3% to 29.1%. The value measures the occupancy of
4 m sample bins by plant centres.
In the same fixed Three.js medium bank view, the simplified shrub retained approximately 17,200
visible shrub pixels and reduced submitted triangles from 358,159 to 298,831 at 59 draws.

`--cliff-thickets` includes the creek-bank shrubs and adds colonies high on the crags. The
exporter follows edges in the fine terrain where a gentler shelf meets a steep downhill face.
It grows shrubs behind the break in slope and uses measured rock contacts on projecting ledges.
Each root and lower stem is checked against the stock rocks in its own cell and neighboring cells.
The generator tries nearby roots on the same shelf when a rock blocks the first choice. The medium
tier reseats eligible shelf plants on its terrain triangles, with up to two per 8 m pocket. It retains
the rock-rooted shrubs at their original heights. Both draw with the same palette as creek-bank shrubs.

Seed 42 at 4,096 m adds 1,300 high shrubs to the `--bank-thickets` pack, including 711 retained in
medium. Use **Cliff face and shelves** and a close view across a projecting lip to check coverage.
The high and low batches have independent bounds. Isolating that change on the same pack saved
135,552 fine primitives in the authored Godot cliff view, with identical rendered pixels.
At positions that see both layers, the split can add draw calls.

If you replace the stock rock, update its rock-root contacts and regenerate the conservative height
columns with `node scripts/rock-planting-columns.mjs ART_DIR/rock.glb > source/rock-planting-columns.hpp`.
The stock column baker expects the prepared closed mesh and covers the raw and normalized model poses.

`--wall-ivy` includes the cliff thickets and adds wider cascading leaf clusters. Roots use exposed
rock sockets, terrain lips and selected steep patches. The exporter tests the ivy's centre and sides
against the face. Medium keeps at most one compatible patch per 8 m pocket, with the original
transform. The ivy follows the existing adaptive terrain, leaving the terrain and its other planted
layers intact. The optional `ivyModel` uses the same two-metre scale and authored horizontal origin
as slot 5. Its 300 cutout triangles support five overlapping runners.

Seed 42 at 4,096 m adds 681 fine and 355 medium ivy placements. Use the authored cliff and a fixed
close lip view to compare how much bare rock the new leaves cover and where the projecting rock
faces remain visible.

`--moss-cliffs` includes wall ivy and adds a terrain moss mask on steep, exposed crags. The generator
combines the cliff field, slope and seeded variations along the face into patches. Stock terrain
materials tint the existing rock shading between ivy colonies. The same mask serves fine, medium
and horizon, and the stock projecting rock models keep their own materials.

At 4,096 m, the 2 m atlas is 4 MiB before mipmaps. The seed-42 pack has 4,720 nonzero texels. The
matched Three.js cliff view used the same 50 draws in both runs. The raster and its descriptor
are the only new pack data. Unity's Built-in fine terrain adds the painted layer only to cells
that sample a nonzero mask.

Use `--ridge-vegetation` to extend the planting rules to the outer escarpments. The flag includes
`--moss-cliffs` and `--escarpments`. It uses the same terrain height samples and the existing moss,
shelf-shrub and wall-ivy formats. The exposed beds get seeded moss patches, while the setbacks
can carry soil and rooted plants. The exporter checks the terrain and nearby rock meshes before
placing a new colony.

```sh
node scripts/build-ravine.mjs /tmp/gam3-planted-ridges --seed 42 --size-m 8192 \
  --skyline --canopy-strata --ridge-vegetation
```

In the seed-42 comparison, moss reached 186,770 of the 4 m atlas texels at least 100 m across from
the creek centreline. The same region gained 55,694 fine shelf shrubs and 34,269 fine wall ivy
plants. The medium cells kept 30,492 of those shrubs and 14,517 ivy plants. Every added fine
root matched the terrain or a rock socket to within 1 mm in the stock palette. Fine, horizon and
skyline terrain heights matched the baseline. Placement data grew by 0.37% for fine cells and
7.22% for medium cells.

Three matched Three.js close views had moss blend weights of at least 0.10 across 25% to 83%
of their exposed cliff pixels. The creek control matched pixel for pixel. The cliff views
submitted another 0.27 to 0.37 million triangles in the color pass. In the Unreal preparation
check, the sum of medium terrain triangles across all 4,096 cells rose from 3.46 to 4.89 million.
Rock landmarks accounted for most of the extra terrain refinement.

In a matched 512 m Godot test of the understory at **Ravine overlook**, the fine, stock medium and fitted medium
canopies covered about 265,000, 324,000 and 277,000 pixels. In the **Creek and understory** bank crop,
the fitted medium tier showed 3,550 subcanopy and 8,217 shrub pixels. The fine tier showed 11,767
and 23,407. The medium test used 48 active foliage batches across 16 cells, up from 16. Measure
streaming settlement, shadow passes and device frame times with the same route when choosing a budget.

The same option carries projecting rock ledges and their attached vines and fern crowns into medium using
the original placement transforms. The generator uses up to eight measured fern contacts per ledge, skips
ones buried by terrain, and seats each fern just into the exposed upper rock surface. The ledge ferns
have a separate budget from the terrain shrubs. The 4,096 m seed-42 pack places 722 ferns on 108 ledges.
Raycasts against the cooked stock mesh located every root within 1.3 mm of its intended seat. When replacing the stock rock with custom art, update
the `kRockTop` and `kRockRim` contacts for its geometry and metre scale.

Unreal, Unity, Godot, and Three.js stitch the 2 m terrain samples around those
rocks and vines to the surrounding 4 m shoreline and 8 m interior patches. All tile borders keep
their 2 m samples, and water clips against the active terrain triangles. In the seed-42 4,096 m pack,
44 cells refine around ledges and vines. Building all 1,024 cells at medium uses 889,164 terrain triangles,
down from 8,388,608 on the 2 m grid, before selecting which cells to stream and draw.

In the matched 512 m Godot cliff view,
the retained colonies overlapped 98.8% of fine rock pixels and 83.3% of fine vine pixels in the ledge crop.
The 12 rocks and 46 vines in that pack added seven visible draw calls and 7,098 visible primitives at
that pose. A separate fixed-camera comparison with the same placements showed 54,578 visible scene
primitives with adaptive medium terrain, down from 89,962 with full-grid medium terrain. At the creek
they fell from 114,949 to 73,478. Both runs used a software renderer.

For a larger streaming check, change `--size-m` to `4096`. Seed 42 produced 1,024 cells with 10.5 million
detailed placements and a third representation in 64 horizon pages. At this size the horizon data is
about 1.5 MB before compression. It contains 16,361 crowns. The **Horizon ridge** and **Horizon along the
creek** cameras show the transition from active medium and fine tiles to the distant forest. Horizon terrain shares every 2 m
border sample with the medium tier and uses 8 m interior spacing, with 824 triangles per cell. The
horizon batches load by 512 m page. Hide a child only when its medium terrain publishes and restore
the page geometry before dropping that tile. Keep collision and shadows in the nearer tiers.

The creek profile keeps a submerged crossing at the retained 8 m interior samples. In 4,096 m packs
for seeds 0, 17, 42 and 4294967295, the fine and horizon triangles each formed a connected creek
from one end to the other. The coarser triangles change the visible shoreline within cells. In seed 42,
the median absolute difference in cross-section water width between tiers was 1.09 m.

When four medium crowns leave a substantial gap after merging, the exporter tests nearby centres and
scales up to 4.7 inside the original 32 m group. The fit favours coverage through the interior of the
four source crowns, limits outer spill, and retains the distant treetop height. It keeps one crown per
group and the same page format. The seed-42 ridge view showed a slightly fuller far crest in a fixed
Three.js comparison. The projected area estimate grew about 10% for crowns 768–2,048 m from the camera.
Use that view in a target-device fly-by to measure the masked pixel cost.

In the 4.096 km check, Godot rendered all 1,024 cells with 49 medium and fine cells. In a deliberately
smaller horizon radius, Three.js kept 49 medium and fine cells, plus another 351 horizon children near
the creek. The Three.js check verified exclusive terrain ownership on every update, moved between
opposite corners, released pages outside the map, and restored the creek view. Check materials, crown
coverage and frame times on the target renderer before signing off this size.

The [offscreen Metal check](../../../evals/render-workloads/README.md#ravine-horizon-on-metal) measures
the exact horizon terrain and canopy proxy at the two authored distant views. The Three.js route summary
also includes the settled frame's submitted triangle count when a renderer reports it.
The [Three.js preview](../adapters/threejs/README.md) accepts an octahedral atlas for horizon-only
comparisons on the same streamed cells. Check the source silhouettes from both ridge and creek height
before choosing an atlas size.

For an impostor comparison, hold terrain, crown positions, lighting, resolution and active pages
fixed. Set the alpha cutoff using one camera and keep it fixed for a second camera. Compare visible
crown pixels across the frame and on individual landmarks, where the same overall coverage can hide
a missing branch or thin crest. Record submitted triangles, atlas memory and foliage pass time.
An offscreen foliage pass measures that representation in isolation. Record engine-native timings
with terrain, terrain occlusion and streaming enabled before choosing a default.

Use the density evaluator when reviewing plant cover across revisions. Run
`node scripts/measure-ravine.mjs --ground-radius-m=0.2025 PATH_TO_PACK` from the skill directory for the
wider starter grass. It reports the sampled bank and ridge area, occupancy by layer, and estimated
footprints. Measure on the same world bounds and review the captured views alongside those estimates.

For a larger stress check, use `--size-m 8192` and generate the flight with the same route tool. The
seed-42 pack uses about 1.1 GiB on disk for 4,096 cells and 42.3 million fine placements. Its 256
horizon pages contain 65,422 crowns. On the 1,437-frame diagonal flight, both Godot and Three.js
reported all 12,768 sampled camera-neighborhood cells with a published terrain owner. The loaded
total varies because the far page window moves across the world.

Add `--skyline` to that command to retain distant terrain crests in elevated views. The option includes
the moss cliff profile and adds a terrain mesh for each horizon page in worlds wider than 512 m. It uses
64 m interior triangles with 2 m samples along the page edges. All heights come from the fine terrain
tiles. Packs without this option keep their original streaming behavior.

The skyline can draw whenever the camera is inside a declared cell and the page is at least two
512 m rings away. A published horizon page or any fine or medium terrain in the page takes precedence.
The skyline is a visual tier. Working water and physics use the streamed terrain. The route reports
`skylinePages` separately from local terrain ownership. Preview cameras can extend to the world diagonal
for skyline packs.

At 8,192 m, the skyline adds 3.3 MiB across 256 pages. With the same far clip and fog in both runs,
Godot reduced mean silhouette error relative to the original 2 m terrain from 0.563° to 0.124° at the
ridge and from 1.494° to 0.072° at the opposite corner. The analysis sampled 161 bearings per view
using the actual terrain triangles. The creek silhouette was unchanged.
In a matched 640 × 400 Three.js ridge capture, the skyline added one draw call and about 149,000
submitted triangles. The ground mask covered 1,146 pixels of the previous sky.

Use `--skyline-canopy` to retain stands beyond the horizon window. It includes `--skyline`. The exporter
selects a viable crown from the 32 m horizon groups in each occupied 64 m square, where the sparse
terrain can support the crown at its original top height. It fits a wider stand to the surrounding
viable source crowns. The stand uses the same page ownership as the skyline mesh and skips shadows
and collision. The starter art baker supplies a 12-triangle `skylineCanopyModel`. Older palettes use
their horizon crown mesh. The Unreal import, Unity preview and FBX converter, Godot palette loader,
and Three.js preview all accept the optional art entry.

```sh
node scripts/build-ravine.mjs /tmp/gam3-skyline-canopy --seed 42 --size-m 8192 \
  --skyline-canopy --canopy-strata --woodland-succession --karst-outcrops
```

This pack contains 14,760 stands. The route reports stands on active skyline pages as
`skylineStands` and Three.js also reports `skylineDrawStands` after frustum culling. Compare the
ridge and opposite-corner views at the target resolution, where the sparse terrain would otherwise
show through the distant forest.

On the 8 km pack, Godot 4.5.1 rendered the same diagonal camera with and without the stand records,
using its OpenGL Compatibility renderer on Mesa llvmpipe. With 11,934 stands selected, 2.03% of the
768 × 432 frame changed by more than eight levels in at least one 8-bit color channel. The repeat
kept the same pixels. This measures visual coverage on the software renderer.

With `--size-m 16384`, the same profile produced 16,384 cells, 176.3 million fine placements,
1,024 horizon pages and 58,859 skyline stands. Godot, the Unity streaming API check and Three.js
each reported all 25,800 expected observer-terrain cells on the 2,885-frame diagonal flight.
Use the smaller pack when tuning materials or collision, then repeat the flight at the full scale.

Use `--escarpments` to generate broad stepped uplands around the ravine.

```sh
node scripts/build-ravine.mjs /tmp/gam3-escarpments --seed 42 --size-m 8192 --skyline --escarpments
```

The generator blends in the new field away from the creek. Rotated strata form the foundation
of staggered ridges, with setbacks on the faces for planted shelves. The existing slope and height
rules plant the new terrain. All four engines stream it through the same terrain cell, horizon and
skyline layouts. The manifest records the profile in `relief`.

The seed-42 8 km pack kept the base creek elevations, with 3.86 million canopy and subcanopy
placements and 37.81 million fine ground-cover patches. At the fixed base-pack ridge pose, the
[terrain depth check](../../../evals/ravine-density/README.md) found two or more visible crest edges in
72.2% of columns. The first escarpment profile showed two edges in 20.0% of columns because a nearer
plateau blocked much of the view. Median skyline depth went from 1.57 km to 4.33 km. The base relief
showed 73.4% at 5.42 km. The depth check samples terrain geometry alone. Check a rendered frame
as well to assess tree and rock silhouettes, lighting, and the visible understory.

Run the depth check with Python 3 and a C++17 compiler. Use the same camera source for each
candidate. The output contains a depth image with detected edges marked and a JSON report.

```sh
python3 scripts/measure-ravine-depth.py /tmp/gam3-escarpments \
  --views-from /path/to/baseline/world.json --view 'Horizon ridge' --output /tmp/gam3-depth
```

Godot and Three.js each passed 12,768 near-camera terrain ownership checks over the 1,437-frame
flight. Keep the camera pose, foliage palette and tier settings fixed when comparing a new relief
profile against the base pack.

### Open views across branching valleys

Use `--branch-valleys` when repeated uplands block the view of the forest beyond them. The seeded
channels cut dry ground into broad winding valleys with forks beyond 580 m from the centre line.
The same height transfer applies to the outcrops and their foundations before vegetation is placed.
The central creek corridor keeps its original terrain. The cuts carry dry vegetation, and the
manifest records `branchValleys` as `incised-v1`.

```sh
node scripts/build-ravine.mjs /tmp/gam3-branch-valleys --seed 42 --size-m 16384 \
  --skyline-canopy --canopy-strata --slope-ground --woodland-succession --inset-shelves --branch-valleys
```

For the baseline, run the same command in a new directory with the branch flag omitted. In matched
768 × 432 Three.js captures of the seed-42 packs, the ridge showed 22% more vegetation pixels
beyond 512 m at the same camera clearance. The fixed aerial view showed 21% more vegetation pixels
beyond 1 km. The cut lowered the ground below that camera by 78 m. With its original clearance
restored, the aerial view showed 5% fewer vegetation pixels beyond 1 km and 42 terrain depth breaks
compared with 30 in the baseline. At the fixed aerial pose, the outer skyline moved by at most
three pixels. The western woodland control was pixel-identical. Both ridge captures submitted
300 draws.

The branch pack's 32,512 shared medium borders stitched exactly, with identical water geometry in
223 wet cells. Four of 261,517 crown tops intersected at least one terrain tier, down from six in
the baseline. Godot, Three.js, and the Unity streaming API harness each passed 25,857 terrain
ownership checks on the same flight. All four engines consume the usual height and placement files.

### Break up a level skyline with highland ridges

Add `--highland-ridges` for taller landforms beyond the central ravine. The seed selects sparse
upper shoulders across the world. Each bed follows the orientation of the existing ground, has a
steeper face and a gentler slope, and tapers where the local terrain drops away. The exporter adds
this relief before placing vegetation and building the simplified terrain tiers.

```sh
node scripts/build-ravine.mjs /tmp/gam3-highlands --seed 42 --size-m 16384 \
  --skyline-canopy --canopy-strata --slope-ground --woodland-succession \
  --inset-shelves --branch-valleys --highland-ridges
```

Compare the resulting pack against a branch-valley pack at the same poses, including a view from
each corner. Taller silhouettes can hide trees behind them from some viewpoints. In the seed-42
16 km pack, the highest terrain rose from 315 m to 548 m. In the fixed Three.js ridge view, 66 of
768 terrain skyline columns rose by at least six pixels, and visible terrain beyond 1 km increased
by 11%. The north-west aerial view lost 8% of its vegetation pixels beyond 1 km.

All four engines use the same R16 format and the expanded height range in the manifest, which
records `highlandRidges` as `supported-v1`. The new height step is 9.53 mm. Medium crown fitting
allows for the extra half-step of rounding when the stock card's visible base stays supported on
the medium mesh. Widening the range can still change planting decisions where the highlands add no
elevation. The wider range preserves the original wet/dry
rounding boundary, and the 16 km native check found zero wet/dry changes or mixed-tier creek seams.

### Plant shelves on steep highland slopes

Add `--highland-benches` to shape the middle of steep highland slopes into discontinuous planting
shelves and intervening rock faces. The exporter measures the gradient of the uplift and tapers
the shelves toward its crest and foot. The ordinary planting rules find seats on the resulting
surface. The option enables `--highland-ridges` and records `highlandBenches` as `shelves-v1`.

```sh
node scripts/build-ravine.mjs /tmp/gam3-benches --seed 42 --size-m 16384 \
  --skyline-canopy --canopy-strata --slope-ground --woodland-succession \
  --inset-shelves --branch-valleys --highland-benches
```

The seed-42 comparison reshaped about 1.08 km² by more than 1 m. Fine canopy roots on that ground
rose from 4,243 to 9,025. In fixed 768 × 432 Three.js captures, the uphill view of a treated shelf
showed 65% more vegetation pixels with 5.2% more submitted triangles. The northwest aerial view
showed 52,530 vegetation pixels beyond 1 km, compared with 52,569 in the baseline. Draw calls for
that camera stayed at 145. The intervening rock faces steepened as the shelves flattened.

All four integrations load the same pack. The seed-42 run kept all 32,512 terrain borders and
2,214 mixed-tier water checks intact. On reshaped ground, the exporter can turn a medium crown up
to 45° so its stock opaque base approaches both the fine and medium surfaces. The pivot, scale,
and distant representations retain their original values. In the 16 km run this turned 246 cards.
The stock audit found 23 new cases where the whole medium card cleared the slope by more than 2 m
before the adjustment. Sixteen returned within 2 m, and seven remained higher. Check nearby-to-medium
transitions at shelf breaks and canopy coverage from across the valley.

### Group escarpments into regional belts

Add `--regional-strata` to interleave exposed rock belts with broader forested slopes. It enables
`--escarpments` and records `regionalStrata` as `belted-v1`. Winding seeded belts retain many of the
stepped ridges. In softer regions the same ridges become lower shoulders. The exporter computes
support against the original terrain to retain the creek banks, major crests, highland shoulders,
and ridges that support existing karst formations. It then scatters vegetation on the resulting soil.

```sh
node scripts/build-ravine.mjs /tmp/gam3-regional-ravine --seed 42 --size-m 16384 \
  --skyline-canopy --canopy-strata --slope-ground --woodland-succession \
  --inset-shelves --branch-valleys --highland-benches --regional-strata
```

For a baseline, omit only `--regional-strata` and replay the same cameras. In the seed-42 trial,
the profile added 52,937 fine canopy trees. Counts rose in 60 of the 64 fixed 2.048 km districts.
All 1,024 tiles in the central 1,024 m corridor kept the same height and planting files. Matched
Three.js captures showed about 7% more vegetation beyond 1 km in the northwest view at 145 draw
calls. The foliage-first and terrain-first depth tie policies both measured about 3,750 additional
pixels. The fixed diagonal had a smaller change at 133 draw calls, within the mask's sensitivity
to tie policy. Most of the northwest gain was between 1 and 4 km, where the terrain exposed
slopes already carrying trees. Use several directions to check how much forest appears beyond
nearer terrain.
The northwest beauty capture submitted 4,475,240 triangles at 145 draw calls. These are workload
counters from a 768 × 432 preview, not an on-device frame-time result; profile GPU and frame-time
tails in each target engine before setting a supported world-size budget.
On the native Unreal CPU meshes, all 32,512 shared borders and all 2,214 mixed-tier wet borders
passed. Inspect crown feet on the reshaped slopes as well. Fewer medium and horizon cards cleared
the ground by more than 2 m overall, and 32 medium cards newly cleared it by more than 4 m.

## Replay the same streaming checkpoints

Generate the route from the pack under test. The file holds the camera poses, a manifest hash and a
digest of the referenced pack payloads. Reuse it when testing that pack in several engines.

```sh
node scripts/ravine-route.mjs /path/to/pack > /tmp/ravine-route.json
node scripts/check-ravine-route.mjs /tmp/ravine-route.json /path/to/route.log
```

For a candidate of the same district and extent, replay the baseline route verbatim. The command
copies the camera stops, travel frames, and sampling count and recomputes both hashes from the
candidate. Review the saved poses against the candidate terrain before the run.

```sh
node scripts/ravine-route.mjs /path/to/candidate --replay-from /tmp/ravine-route.json > /tmp/candidate-route.json
```

Use each engine's entry point from the table above. The route visits the creek, overlook, ridge when
present, and opposite corner. It then moves well outside the pack to clear residency before returning
to the creek. Each checkpoint settles the streaming window before taking frame samples. Set
`--samples=32` when generating a longer timing run. Check the outside stop and return before
interpreting the timing summary.

Choose the target renderer, resolution, lighting, foliage palette and streaming radii for the budget
under review. The reports expose actual tier residency so you can verify that the scenes carry
comparable work. Use frame intervals to compare matched runs in the same renderer and record engine
GPU timings where exposed.

Add `--flight` when generating the route to include a continuous aerial pass across the pack. The camera
looks down over the terrain and advances by up to 8 m each engine tick. The streamer gets its normal
update budget at each pose and settles at the destination. A 4,096 m pack takes 713 movement frames.
The `travel` summary reports frame intervals, minimum and maximum terrain cells owned before culling,
and how many moving frames had streaming work pending. Frame intervals from a headless run measure the
engine loop. Use a rendered run on the target device to measure the graphics budget.

`observerTerrain` reports how many of the manifest cells in the camera's 3×3 neighborhood were
checked and how many lacked a published terrain owner. The moving summary totals those checks
across the leg. Near, medium and horizon all qualify before frustum culling. Unreal can also report
a separate count of moving frames with a collision hit beneath the camera.

In a custom route, add `travelFrames` to the destination stop to set the number of moving frames, up to
4,096. The camera interpolates positions and uses the destination's viewing direction throughout the
leg. Use zero or omit the field for an immediate move. The first stop must use an immediate move.

## Wire format

`world.json` uses `gam3-ravine-v1`. `cells` contains integer `x` and `z` indexed from the world origin and
relative `height`, `objects`, and `proxy` file names. `cellSizeM`, `heightGridSize`, `terrainMinM`, and
`terrainMaxM` define the grid. Height files are little-endian uint16 in z-major rows of x samples, including
the shared outer edge. Decode each as `min + sample / 65535 * (max - min)`. The ground uses the diagonal
between `(1,0)` and `(0,1)` in each quad. Adjacent tile edges are bit-identical. The two instance files are
24-byte little-endian records `float32 x,y,z,yawRadians,scale; uint32 palette`. X and Z are tile-local
metres, Y is absolute elevation in metres, and positive Z is the second ground axis. Placement coordinates
add `x * cellSizeM` and `z * cellSizeM` only to the horizontal axes.
`objects` uses fine slots 0–5. `proxy` uses slot 6 and may include slots 1 and 2 for medium
subcanopy and shrubs, slot 3 for ground clumps, and slots 4 and 5 for ledges and vines. The manifest's seven counts
describe fine slots 0–5 and medium canopy slot 6. The density evaluator reports medium understory
and cliff placements separately.

`--medium-foliage` adds the optional `mediumTerrain` field with the value `"adaptive-v1"`. Unreal,
Godot, and Three.js use it to build the stitched medium mesh from the existing height tile and the
medium ledge and vine placements. Packs without the field retain the adapter's previous medium mesh.
Unity already applies the same medium patch rules from the height tile and placements.
`--karst-outcrops` can also add `mediumRefinement` to an adaptive cell on the 128 m, 65-sample grid.
It lists integer codes in ascending patch order. Each code is `2 * (z * 16 + x)` for 4 m spacing or
that value plus one for 2 m spacing, with one code per 8 m patch. All four adapters choose the
finest spacing required by the code, shoreline, or ledge and vine placements. Omission adds
no refinement. The height, horizon, skyline, and placement layouts are unchanged.
`--medium-ground` sets `mediumGround` to `"clumps-v1"` and includes the new slot-3 records in `proxy`.
They use the same placement layout and keep the same owning cell. Use current adapters to read them.

`--slope-ground` sets `mediumGround` to `"slope-v2"`. In medium slot 3, the last word of the record
packs the slot in the low byte and a signed two's-complement pitch in the second byte, in units of
1/128 radian. Its upper 16 bits are zero. Use the original yaw about Y followed by local negative X
pitch in pack coordinates. This raises local positive Z when pitch is positive.

`--bank-thickets` sets `shrubVariants` to `"bank-v1"`. This enables the exact word `0x00000102` in
fine and medium placements. Its low byte is the canonical shrub slot 2, and its second byte selects
the broadleaf art. Both shrub shapes count under slot 2. Unsupported words remain invalid. Horizon
records still use the canopy slot alone.

`--cliff-thickets` adds the optional finite number `bankShrubSplitM`. For `bank-v1` packs, group
broadleaf roots at or above that absolute elevation separately from lower roots in each cell and tier.
Both batches still use slot 2 and the tier's bank shrub asset. Packs without a numeric cutoff use
one broadleaf batch. Unreal's native PCG node exposes the optional `BankShrubHigh` point attribute.

`--wall-ivy` sets `vineVariants` to `"ivy-v1"`. This enables the exact word `0x00000105` in
fine and medium placements. It counts under slot 5 and selects `ivyModel` when supplied.
The ordinary vine is the fallback. Only ordinary vines participate in adaptive terrain refinement.

The optional `groundCover` object names one raw `file`, its square `size` in texels, its lower X/Z edge
as `originM`, and its metre spacing as `texelM`. The unsigned bytes store linear weights in z-major rows
of x texels. A sample's centre is `originM + (index + 0.5) * texelM` along each axis. Sample with
clamped, filtered UVs `(packXZ - originM) / (size * texelM)`. The route digest includes the texture.
The optional `mossCover` uses that same descriptor and R8 layout with separate bytes and metre
spacing. It is included in the route digest when present.

Packs larger than 512 m add `horizon` to the same manifest. Its `vertices` and `indices` define one shared
128 m child mesh in local `[x,z]` metres. Indices are grouped into upward-facing triangles. Its `pages`
array maps signed coordinates to binary `data` paths. Use floor division by `pageCells` (4) for page
ownership so child `(-1,-1)` belongs to page `(-1,-1)`. A file contains ASCII `G3H1`, a little-endian
uint32 child count, and one record for each present child. A child begins with two int32 coordinates and
a uint32 crown count, followed by one little-endian uint16 height sample per shared vertex. It ends with
that child's regular 24-byte placement records, all in slot 6. Its heights use the same terrain range as
the medium and fine tiles. Partial pages contain only their in-bounds children.

The optional `skyline.data` names a single sidecar included in the route digest. Its binary data
starts with ASCII `G3S1` or `G3S2` and a little-endian uint32 page count matching the horizon index. Each page
starts with int32 page X and Z, uint16 vertex count and uint16 index count. Vertices are three uint16
values in local X metres, local Z metres, and R16 height order. Positions use the 2 m sample grid.
Unsigned 16-bit indices refer to vertices within the page and form upward-facing triangles.
Partial page vertices stay within the rectangle of the in-bounds children.

`G3S2` appends a little-endian uint32 stand count to each page after its last index. The 24-byte stand
records store six float32 values in `x, y, z, yawRadians, widthScale, heightScale` order. X and Z are
page-local, Y is absolute in metres, and the scales apply to 10 m bottom-centered art. Width scales
both horizontal axes. A page has at most 64 stands with one center per 64 m square. Centers occupy
the page rectangle including its minima and excluding its maxima. G3S1 pages end after their indices.
