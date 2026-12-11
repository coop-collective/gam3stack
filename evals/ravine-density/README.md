# Ravine density and terrain evidence

Run the Node evaluator against one or more exported ravine pack directories. It reads the same height, placement and horizon formats as the Three.js adapter and emits one JSON report per pack. No renderer or npm dependencies are required.

```sh
node skills/vast-world-generation/scripts/measure-ravine.mjs path/to/old-pack --ground-radius-m=0.2025 path/to/new-pack > density.json
node skills/vast-world-generation/scripts/measure-ravine.mjs --bounds=-256,-256,256,256 path/to/large-pack
node --test test/ravine-density.test.mjs
```

`--ground-radius-m` sets the estimated scale-one horizontal ground mesh radius in metres for each subsequent pack until another such option appears. The default is 0.135 m. Each report records its effective model in `herbRadiusM`.

Bounds are signed metres in `minX,minZ,maxX,maxZ` order with exclusive maxima. Align them to the 4 m grid. Cropping uses terrain samples and placement centres inside the requested window. A crown centred outside the window contributes no area inside it. Use identical bounds for comparisons. The default uses the footprint of the full pack. The evaluator caps each report at 4,194,304 bins. Each report includes a SHA-256 digest of the manifest and the payloads it read, incorporating their relative names and byte lengths.

## Check a baked trail

```sh
node evals/ravine-density/check-trails.mjs /path/to/trail-pack /path/to/matched-baseline
```

The checker intersects the entire tread, including its end caps, with fine, medium and horizon triangles.
It measures the steepest grade of every intersecting face, checks shared R16 edges, and checks all published
placement footprints against the stock dimensions in all four visual tiers. It also checks the base-level
ground-cover and moss texture samples. Pass a pack from the same seed and flags without the world plan to
check changed height samples against the original waterline. The far skyline mesh is a visual approximation.
Walkable grades apply to the three streamed terrain tiers.

## Measurement definitions

- **Area and occupancy.** Each valid 4 × 4 m horizontal bin contributes 16 m². The area denominator excludes missing terrain. `occupiedBinFraction` measures bins containing at least one placement centre for a layer. `perHa` divides the actual number of placements by the region's sampled hectares. Fractions span 0–1 and are rounded to four decimals. Empty regions have null rates.
- **Terrain.** Height at the bin centre uses bilinear interpolation of the decoded heightfield. Slope is the angle of the central-difference gradient over one source grid interval in each direction. The offsets shorten symmetrically when they reach a cell edge. `relief32m` is the elevation range of nine samples at the centre, corners and edge midpoints of a 32 × 32 m square. Only complete neighbourhoods contribute to its reported area. Quantiles use the nearest ranked observation.
- **Land, creek bank and ridge.** Land is sampled terrain above the manifest waterline. Creek bank is dry terrain within 16 m of a submerged bin centre. Other water bodies in the field also qualify. Ridge is dry terrain at least 32 m above water and at least 4 m above the mean of its eight surrounding samples. The cardinal ridge samples are 32 m away and the grid-aligned diagonals are about 34 m away. `ridgeTestAreaM2` reports dry area with a complete test neighbourhood. A changed landscape can have a different bank or ridge area. A pack without a waterline reports null for these classes.
- **Estimated crowns.** For the canonical cutout palette, a 12 m canopy mesh spans about 14.8 × 14.3 m and a 10 m proxy spans about 12.4 × 11.9 m. The evaluator models each as a horizontal disk with a 7.3 m or 6.1 m base radius, multiplied by placement scale. A bin centre inside any disk is covered once. Fine uses canopy slot 0. Mid and horizon each use their own slot-6 records. Horizon fractions use the separate area of cells with validated macro-page data. A second estimate shrinks every radius to 60% as a sensitivity check. Actual opacity, viewpoint and crown height affect the rendered silhouette. Custom art needs its own dimensions.
- **Canopy footprint agreement.** For fine to medium and medium to horizon, `canopyFootprintAgreement` compares the same bin centres with both the outer and inner radii. `missingFraction` counts source-covered bins the next tier misses. `extraFraction` counts only the next tier's new cover. `sharedFraction` counts cover in both. Each uses the pair's sampled terrain area as its denominator. Intersection over union divides shared cover by the union of both masks. The horizon comparison uses only cells with valid horizon data.
- **Estimated undergrowth.** The shrub base disk radius is 1.22 m. The original ground mesh spans approximately 0.272 × 0.267 m after import scaling, giving a representative radius of 0.135 m. The final art scales both horizontal axes by 1.5 while retaining its height, yielding a 0.2025 m radius and 2.25 times the assumed disk area at a given placement scale. The evaluator sums each scaled disk's area and divides by the region area. Contributions are assigned to the placement centre's bin. Overlap is counted, so this estimate can exceed one. This distinguishes the density of small assets from the area they can occupy. [Art normalization](../../skills/vast-world-generation/scripts/prepare-ravine-art.py)
- **Medium ground cover.** For packs with slot-3 clumps in `proxy`, each region reports their count, placements per hectare and the fraction of 4 m bins containing a clump centre. Use a rendered grass mask to measure the visible footprint of the contour-aligned strips.
- **Moss atlas.** Packs with an R8 moss map report `mossCover`. The evaluator selects texel centres inside the signed bounds, including the minima and excluding the maxima. Each selected texel contributes its full horizontal area (`texelM²`) to `sampledAreaM2`. Values above zero contribute to `occupiedTexels` and `occupiedAreaM2`. The denominator for `occupiedFraction` and `meanMaskWeight` includes every selected texel. Mean weight uses the R8 value divided by 255. Both rates are null for an empty selection. The input digest includes the full atlas even for a crop. These figures measure the stored material mask. Visible moss coverage depends on surface angle, material blending, lighting and occlusion.
- **Spatial variation.** Globally aligned, complete 32 × 32 m patches report the count distribution and population coefficient of variation for every layer. `coLocatedThreeStrataFraction` measures bins containing canopy, subcanopy and at least one shrub or ground centre together.
- **Canopy height.** `canopyHeight.tallStems` counts fine canopy stems at least 26 m tall whose centers fall inside the sampled bounds. Stem height is the 12 m canopy asset height multiplied by its stored scale. `adjacentMeanHeightCorrelation` is the Pearson correlation between the mean stem heights of neighboring complete 32 m patches with at least three canopy stems each. Each eastward or southward pair contributes once, including pairs across cell boundaries. The report gives eligible patch and pair counts and returns null for undefined correlation.
- **Woodland.** `--woodland` reports complete 32 m patches where every 4 m bin is dry and outside the sampled creek bank. More than half the bins must have a terrain grade of at most 0.5. Open patches have at most 42% estimated inner canopy cover and closed patches have at least 70%. Partial patches fall between them. For each band, the report gives fine and medium counts of saplings, ordinary shrubs, and ground cover. A fine patch is retained when the same patch has at least one medium placement of the layer. Tagged bank and shelf shrubs are excluded from the ordinary shrub counts. The cover bands describe the exported crown footprints and terrain rather than the light or plant pixels seen by a camera.
- **Foreground sectors.** Each manifest camera gets a horizontal ground sector extending 2–32 m ahead, with a 70° included angle. The report gives its actual sampled area and eye height above the nearest terrain sample. A high lookout can see ground much farther away. Use the nearest sector of a walking-height camera for foreground structure and the rendered view for perspective, occlusion, lighting, alpha coverage and water.

## Fixed-camera terrain depth

Use Python 3 and a C++17 compiler to compare visible ridges across packs. Run both exports with the same camera source. The CLI compiles its rasterizer in a private temporary directory. `CXX` can select the compiler executable.

```sh
python3 skills/vast-world-generation/scripts/measure-ravine-depth.py path/to/baseline \
  --views-from path/to/baseline/world.json --view 'Horizon ridge' --output results/baseline
python3 skills/vast-world-generation/scripts/measure-ravine-depth.py path/to/candidate \
  --views-from path/to/baseline/world.json --view 'Horizon ridge' --output results/candidate
python3 evals/ravine-density/test_terrain_depth.py
```

For a saved camera, substitute `--cameras poses.json --view ridge`. The JSON object maps each selected name to a pose such as `{"ridge":{"eye":[0,120,0],"target":[0,80,1000],"fov":55}}`. Repeat `--view` for more views. The Y-up perspective frame defaults to 640 × 400 pixels and a vertical field of view of 55°. Use `--size 768x432` to use the same aspect and pixel grid as the matched engine captures at that resolution. An explicit `size` on a saved pose must match the requested frame. Each output directory receives `metrics.json` and one numbered depth PNG per view.

The raster uses every 65 × 65 little-endian R16 grid in its 128 m cell, the full mesh's triangle diagonals, a 0.12 m near plane and perspective-correct depth at pixel centers. Dark terrain is nearer, pale terrain is farther and blue is sky. An orange crest marks a step from the current pixel to terrain at least 200 m and 25% farther in the pixel above. The step must be at least four times the larger local depth slope measured across two pixels on either side. Edges begin five pixels below the skyline or top of frame, and successive edges need five pixels between them.

Compare the percentage of all columns with one or two crests, the depth step at the first crest below the skyline, and the percentage with a crest at least 16 or 32 pixels below sky. The skyline row percentiles show vertical variation across the frame. Columns whose skyline lies outside the image still contribute visible crest counts. Only visible skyline columns contribute skyline distances, row percentiles and sky-to-crest separations. These thresholds measure terrain occlusion. Engine captures show the additional effects of streamed meshes, vegetation, fog and lighting.

`terrainByDepth` counts first-hit terrain pixels in optical-axis depth bands and reports how many have slopes below 1.28 m/m or at least 2.01 m/m. Grade comes from the exact visible fine triangle. The lower cutoff is the start of the starter canopy's slope limit. Compare the steep share and the total terrain pixels together to tell whether a terrain edit softened faces or simply hid terrain. Water, vegetation and coarse terrain are outside this pass. Check the engine's foliage and terrain masks alongside these counts.

## Seed 42 measurements

The [numeric reports](measurements.json) include the v2 pilot, the v3 horizon pack and the final v4 packs at 512 m and 4,096 m. Reproduce the snapshot from the repository root with the corresponding exports in place.

```sh
node skills/vast-world-generation/scripts/measure-ravine.mjs \
  .gam3/ravine-v2/pilot .gam3/ravine-v3/horizon-4096 \
  --ground-radius-m=0.2025 .gam3/ravine-v4/final-512 .gam3/ravine-v4/final-4096
```

| Measure | v2 pilot | Final v4, 512 m |
| --- | ---: | ---: |
| Total area | 262,144 m² | 262,144 m² |
| Median terrain slope | 25.55° | 41.80° |
| Area with slope ≥65° | 6.62% | 11.75% |
| 90th-percentile local relief, 230,400 m² sampled | 46.60 m | 57.74 m |
| Ridge area | 47,616 m² | 52,864 m² |
| Ridge bins with rock centres | 15.86% | 21.19% |
| Ridge bins with shrub centres | 43.95% | 44.82% |
| Creek-bank area | 16,384 m² | 18,272 m² |
| Creek-bank bins with ground centres | 100.00% | 97.64% |
| Creek-bank summed ground footprint / area | 7.92% | 20.04% |

The walking-height creek sectors each sample 624 m². The v2 pilot has 293 ground placements in 61.54% of its bins, with a summed ground footprint of 5.03%. The final 512 m pack has 348 ground placements in 76.92% of its bins, with a summed ground footprint of 14.42%. The footprint increase reflects both scatter changes and the wider grass mesh.

| Measure across 16,777,216 m² | v3 horizon | Final v4, 4,096 m |
| --- | ---: | ---: |
| Median terrain slope | 18.21° | 30.75° |
| 90th-percentile local relief, 16,516,096 m² sampled | 37.86 m | 48.31 m |
| Outer crown footprint, fine / horizon | 95.23% / 98.04% | 95.78% / 97.95% |
| Inner crown footprint, fine / horizon | 83.08% / 66.36% | 83.77% / 66.31% |

In both large packs the horizon crowns cover more ground at their outer radius and substantially less at 60% radius. The coarse clumps' spacing and opacity are therefore worth checking in a rendered camera traverse. The v3 central 512 m window matches v2's terrain and near-layer placement metrics under the same bounds. The final v4 central window likewise matches its 512 m export for those metrics.

The v2 ledge capture showed continuous shelves and repeated tree profiles. The v3 horizon capture showed broad rounded hills with similarly sized crowns. The reference frames provide a visual target for broken rock silhouettes, mixed-height foliage and irregular bank edges. Their underlying scene densities are unknown.

## Current seed-42 pack

For the western escarpment in the 8,192 m seed-42 exports, the following crop samples 4,096 moss texels across 65,536 m². The escarpment control has zero occupied texels. The pack built with `--ridge-vegetation` has 385, covering 6,160 m² (9.40%) with a mean mask weight of 0.0473.

```sh
node skills/vast-world-generation/scripts/measure-ravine.mjs --bounds=-1728,-2240,-1472,-1984 \
  /path/to/baseline-pack /path/to/planted-pack
```

Generate fresh 512 m and 4,096 m packs with the [shared ravine generator](../../skills/vast-world-generation/references/dense-ravine.md).
Run the same evaluator with `--ground-radius-m=0.2025` for the starter art. The 4,096 m layout below
is the common input for the [horizon render comparison](../render-workloads/README.md#views-from-below-the-canopy).

| Measure | 512 m | 4,096 m |
| --- | ---: | ---: |
| Canopy and subcanopy placements | 11,857 | 868,643 |
| Shrubs | 11,796 | 694,346 |
| Fine ground-cover patches | 129,388 | 8,723,309 |
| Creek-bank 4 m bins with ground-cover centres | 93.23% | 92.00% |
| Creek-bank summed ground-cover footprint / area | 16.59% | 15.60% |
| Outer crown footprint, fine / medium | 94.28% / 94.87% | 95.70% / 96.03% |
| Inner crown footprint, fine / medium | 76.91% / 74.57% | 83.55% / 80.91% |

The large pack's horizon footprints are 98.03% with the outer radius and 74.63% with the inner radius.
Use the footprint at both radii when assessing whether distant clusters are retaining the forest's
distribution. The dense creek scene also needs a ground-level render to judge the visible gaps between
the grass, shrub and small-tree layers.
