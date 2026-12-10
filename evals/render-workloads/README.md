# Headless render workloads

The Node.js 20+ fixtures use synthetic trees and splats to isolate costs you can check in an engine capture.
The Metal check below renders the real ravine horizon offscreen.

```sh
node evals/render-workloads/foliage.mjs
node evals/render-workloads/splat-motion.mjs
node evals/render-workloads/splat-coverage.mjs
```

## Tree cards

The fixture builds eight binary views of the same tree, counts silhouettes for three-view blends and fits
4, 8 or 16 strips around all eight views. Every strip set must preserve the complete binary source silhouette.
Add `--json` for the raw counts across sparse far, overlapping far and overlapping near scenes.

| Geometry | Triangles per tree | Projected samples in the 1,100-tree overlap case | Reduction |
| --- | ---: | ---: | ---: |
| Rectangular card | 2 | 7,525,560 | 0% |
| 4 strips | 8 | 5,044,709 | 33.0% |
| 8 strips | 16 | 4,194,532 | 44.3% |
| 16 strips | 32 | 4,074,779 | 45.9% |

Eight strips are the promising first GPU candidate. Sixteen added just 1.6 percentage points of savings
while doubling the triangle count. The counts sum candidate pixel centers before depth and alpha testing.
They exclude actual shader cost, filtered alpha and mip coverage, parallax and shadows. Production card
geometry and texture data vary. Use the same atlas and shader for the first geometry A/B, then compare
against Unity's and Unreal's real foliage paths. [Engine benchmark](../../docs/foliage-benchmark.md)

## Moving splat data

The motion fixture compares uploading every world-space splat each frame with sending a 16-part pose
palette and optional indexed, local-space deformation overrides. Each row stores the center and six unique
covariance entries in Float32. Both paths reconstruct equivalent world-space rows across two sampled poses.

| 65,536 splats | Dense upload per frame | Palette and overrides per frame |
| --- | ---: | ---: |
| Rigid parts | 2,359,296 bytes | 768 bytes |
| Squash affects 4,096 splats | 2,359,296 bytes | 164,608 bytes |
| Squash affects every splat | 2,359,296 bytes | 2,622,208 bytes |

Compact uploads for rigid motion and sparse deformation shift work to the renderer. The renderer still
transforms the rows before culling and sorting. For continuous full-object deformation, also test a resident
GPU deformation pass driven by a small pose or parameter buffer. The full-row comparison shows where indexed
overrides become more expensive to upload. It measures bytes as modeled, excluding buffer layout padding,
transfer time and rendering. Run `splat-motion.mjs --timing` for local JavaScript preparation medians on 41
paired timed iterations after warmup.

On the M5 Max with Node.js 25.8.1, the sparse squash case took 3.07 ms with dense preparation and 0.14 ms
with compact preparation, taking the median of three serial runs. The compact CPU timer ends before applying
the palette to the world-space rows.

## Close-up splats

This fixture projects the same 8,937 synthetic Gaussians into a 1080p viewport at several distances. It counts
pixel centers inside each approximated three-sigma ellipse and each bounding box. Visits sum across splats,
so an overlapped pixel can count many times. The three main views have the same splat count.

| Camera distance | Bounding box samples | Ellipse samples | 16 px box tile visits |
| --- | ---: | ---: | ---: |
| Far, 5 m | 3,479,905 | 2,731,438 | 42,642 |
| Medium, 2.5 m | 14,277,321 | 11,213,943 | 104,299 |
| Close, 1.15 m | 76,670,700 | 59,931,523 | 401,038 |

The close view has about 22 times the ellipse visits and 9.4 times the box tile visits of the far view. Use
screen coverage alongside splat count when budgeting the close view. The near-plane stress case counts fully
behind and crossing splats separately. Its footprint totals include only ellipses fully in front of the near
plane. This projection linearizes perspective around each splat center and excludes depth, opacity, lighting,
sorting and composition. Measure a renderer's real clipping and depth behavior before choosing a policy.
[3D Gaussian Splatting](https://repo-sam.inria.fr/fungraph/3d-gaussian-splatting/)

## Ravine horizon on Metal

Use an Apple GPU with macOS 26 and Xcode's Metal toolchain. Generate a pack with horizon pages and bake the
standard ravine palette. Pass the same 10 m proxy GLB you ship. Pass a second GLB to compare an alternative
that fits within the same 9 m horizontal radius. [Generate the pack and palette](../../skills/vast-world-generation/references/dense-ravine.md)

```sh
sh evals/render-workloads/run-metal-ravine.sh /path/to/pack /path/to/art/canopy-proxy.glb > horizon.json
```

The tool decodes every horizon cell using the Three.js wire reader. It renders terrain and masked crowns
at 960 × 540 from the authored ridge and creek horizon poses. Each proxy runs with the complete horizon
and with conservative per-cell frustum culling. The test compares full pixel readbacks at both settings.
It records command-buffer GPU times for 30 samples per case after six warmups and rotates the case order.
The binary archive is compiled for the local GPU. Texture mips are built on the CPU so the test can run
on a headless host. [Apple's offline Metal pipeline compilation](https://developer.apple.com/documentation/metal/compiling-binary-archives-from-a-custom-configuration-script)

In the 4,096 m seed-42 pack, ridge culling reduced the workload from 1,024 to 600 cells and from 16,361 to
9,587 crowns with identical pixels. The second view kept 593 cells and 9,474 crowns. With the 48-triangle
paired-face proxy on an Apple M5 Max, the ridge median fell from 0.850 to 0.704 ms and the creek horizon
median from 1.009 to 0.806 ms. These are medians of five runs. The p95 varied across runs and reached
7.31 ms. The timings cover horizon terrain and alpha-cutout crowns. Use the engine replay to measure
streaming, close geometry, lighting, shadows and frame pacing.

### Fine grass on Metal

Add `--ground` and pass the stock grass mesh first. The check renders the exported fine terrain and its
slot-3 grass in the five-by-five tile windows around the authored creek and overlook poses. It reads
the glTF node transform and embedded base-color cutout. Each candidate reports its pixel coverage and
intersection over union with the first mesh's coverage. Keep instance positions and view settings fixed.

```sh
sh evals/render-workloads/run-metal-ravine.sh --ground /path/to/pack \
  /path/to/stock/ground.glb /path/to/compact/ground.glb > grass.json
```

On the 4,096 m seed-42 pack, creek culling retained 11 of 25 fine cells and reduced the stock grass
submission from 208,872 to 90,275 instances. The readback stayed pixel-identical. This pass measures
terrain depth and grass cutouts. Use the full scene to review grass alongside understory and shadows.

With all 25 creek cells submitted on an Apple M5 Max, the 54-triangle compact grass lowered the median
from 3.29 to 1.89 ms across five runs. The grass submission fell from 21.93 million to 11.28 million
triangles at the same instance count. The compact mesh covered 85.2% of the stock creek grass pixels
and 84.5% at the overlook, with intersection over union of 0.68 and 0.66. Pass `--compact-grass` to
the shared palette builder to reproduce the candidate. [Palette build](../../skills/vast-world-generation/references/dense-ravine.md#use-a-layered-asset-palette)

Use `--ground-subcells` to compare whole-cell and 32 m grass bounds on the same terrain. The
command issues a separate instanced draw for each visible cell or subcell. Both modes use the
same terrain indices and stock grass mesh. The check includes a single unculled control and
compares the complete color and coverage buffers pixel for pixel.

```sh
sh evals/render-workloads/run-metal-ravine.sh --ground-subcells /path/to/pack /path/to/art/ground.glb > grass-subcells.json
```

The 8,192 m seed-42 escarpment pack with canopy strata gave these results at 960 × 540 on Apple
M5 Max. Each value is the median of five runs of 30 GPU samples per case. All comparisons had
zero changed pixels.

| View | Grass instances, cell / subcell | Grass draws, cell / subcell | GPU time, cell / subcell |
| --- | ---: | ---: | ---: |
| Creek and understory | 70,590 / 40,498 | 10 / 97 | 1.00 / 0.65 ms |
| Ravine overlook | 77,729 / 39,171 | 10 / 94 | 0.94 / 0.52 ms |

The highest per-run 95th percentile at the creek was 2.87 ms for whole cells and 2.81 ms for
subcells. At the overlook it was 2.05 ms and 1.97 ms. The pass uses preloaded fine terrain and
grass. Measure CPU submission, resource publication, shadows, and whole-frame timing inside
each engine when choosing the grouping.

### Octahedral canopy on Metal

Bake the standard palette's `canopy-close.glb` into an 8 × 8 upper-hemisphere atlas. The baker uses
the 4,714-triangle canopy's source albedo and alpha mask. It scales the 12 m source to the 10 m planted
height used by the horizon proxy. Use Python 3.10 or newer with NumPy and Pillow and a C++17 compiler.

```sh
python3 evals/render-workloads/octahedral/bake.py /path/to/art/canopy-close.glb /path/to/new-atlas
sh evals/render-workloads/run-metal-ravine.sh /path/to/pack \
  /path/to/art/canopy-proxy.glb /path/to/new-atlas/canopy-octa.json > octahedral.json
```

Metal reads the atlas as one texture-array slice per view and filters each slice independently. The
runner submits the same terrain and crown placements for all variants. It measures the two-triangle
plane with one selected view and with three interpolated views against the 48-triangle paired canopy.
With multiple representations, it uses one conservative culling envelope for the entire comparison.
Set `GAM3_METAL_CAPTURES` to an existing directory to save the culled render for each pose and variant.

The table shows the median of five runs of the 4,096 m seed-42 pack on Apple M5 Max. Each run measures
30 GPU times per case after warmup. Each cell set has pixel-identical output with culling enabled and
disabled. Canopy overlap is the intersection over union of the three-view coverage mask against the
paired canopy at the same pose.

| Culled view | Crowns | Paired cards | One view | Three views | Canopy overlap |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ridge | 9,635 | 0.449 ms | 0.190 ms | 0.219 ms | 0.911 |
| Creek horizon | 9,522 | 0.255 ms | 0.130 ms | 0.140 ms | 0.861 |

The 12 m three-view plane covers 99.3% as many pixels as the paired canopy at the ridge and 96.4% at
the creek. A 17.1 m bake at the same 96 pixels per view increased the covered area slightly and cost
more GPU time. Pass `--width 17.1` to reproduce that test. The per-run 95th percentiles varied and
reached 5.56 ms for the paired cards and 3.75 ms for the 12 m three-view plane.

The atlas bakes albedo and coverage. The benchmark tests an unlit flat plane and clamps upper-only
viewing angles below the crown center to the equator. It draws the horizon
in isolation, including crowns that near or medium tiers can replace during an engine replay.
Use the creek view to review the lower-angle silhouette and the ridge to review top-canopy coverage.
Keep the paired canopy in a shipping palette until view transitions, shadows and lit silhouettes
pass in the target engine. [Native foliage comparison](../../docs/foliage-benchmark.md)

On the 8,192 m seed-42 pack with escarpments and canopy strata, five runs of the same isolated
960 × 540 Metal pass compared paired cards with a 12 m full-sphere atlas. The three-sample
atlas lowered median GPU time from 0.773 to 0.333 ms for 18,941 culled ridge crowns and from
0.470 to 0.191 ms for 18,892 culled creek crowns. At the creek the atlas retained 84.5% of the
visible source-mesh mask, compared with 93.9% for paired cards. The terrain and crown buffers are
preloaded for this check. Use the streamed flight and matched engine views when evaluating a
replacement on the target renderer.

### Views from below the canopy

Add `--full-sphere` to bake a second 8 × 8 grid beneath the upper grid. It preserves the upper
views and adds 36 interior lower views plus 28 matching frames along the equator. Use separate
directories for the two bakes. Metal and Three.js both accept the original one-grid format.

```sh
python3 evals/render-workloads/octahedral/bake.py /path/to/art/canopy-close.glb \
  /path/to/new-full-atlas --full-sphere
GAM3_METAL_REFERENCE=/path/to/art/canopy-close.glb \
GAM3_METAL_VIEW='Creek and understory' \
  sh evals/render-workloads/run-metal-ravine.sh /path/to/pack \
  /path/to/art/canopy-proxy.glb /path/to/new-full-atlas/canopy-octa.json > below-canopy.json
```

`GAM3_METAL_REFERENCE` draws the 4,714-triangle source as an untimed reference at the same 10 m
height, positions, terrain and camera. `sourceCoverageIoU` compares the visible masks after terrain
occlusion. With `GAM3_METAL_CAPTURES` also set, the source is saved as `view-N-source.png`.
Omit `GAM3_METAL_VIEW` to run both authored horizon poses. Use the [Three.js preview](../../skills/vast-world-generation/adapters/threejs/README.md)
to review both atlases with actual terrain streaming and foliage handoff.

| Seed-42 view | Paired cards vs. source | Upper three-view vs. source | Full three-view vs. source |
| --- | ---: | ---: | ---: |
| Horizon ridge | 0.790 | 0.805 | 0.805 |
| Horizon along the creek | 0.805 | 0.829 | 0.828 |
| Creek and understory | 0.903 | 0.873 | 0.899 |
| Cliff face and shelves | 0.748 | 0.777 | 0.772 |

Across ten held-out tree azimuths at −18° elevation, the three-view silhouette overlap improved
from 0.687 to 0.780 at 96 pixels per 12 m. At 24 pixels per 12 m it improved from 0.745 to 0.858.
At −6° it improved from 0.801 to 0.806 at the higher resolution. The full atlas makes the strongest
case for views from well below the canopy. At the two horizon stops, the extra slices roughly
double atlas memory with similar GPU time and coverage. Use the single hemisphere for a low-memory
trial focused on those stops.

The Three.js full-atlas replay kept all 1,024 terrain cells covered at the in-pack flight checkpoints
and released the scene outside the map. In a rendered SwiftShader ridge check at 240 × 135, both
variants retained 15,066 horizon crowns and issued 164 scene draws. The atlas's larger conservative
bounds submitted 9,139 crowns, versus 9,011 for paired cards. Both variants released every crown at
the outside stop. Use device-backed WebGL GPU timings for speed comparisons.

The coverage cutoff in the manifest applies to the resampled silhouette. The source leaf material's
cutoff is fixed during the bake. In the same 4 km Metal comparison, `--alpha-cutoff 0.50` improved
full-atlas overlap from 0.805 to 0.823 at the ridge and from 0.828 to 0.834 at the creek horizon.
Compare cutoffs along the full route before selecting one. High cutoffs can remove distant foliage
as the renderer samples smaller mips.

### Match canopy density on one camera and evaluate a second view

The opt-in Metal comparison fits each candidate's alpha cutoff to the detailed tree's visible
pixel count on the first camera. It uses the same cutoff on the second camera. The output includes
whole-frame and region-of-interest silhouette overlap against the source, plus GPU time for the
source, each candidate, and terrain alone.

Save the following 8 km seed-42 checkpoints as `cameras.json`. Each ROI is a top-left pixel
rectangle `[x, y, width, height]`. Both cameras share the viewport and vertical perspective.

```json
{
  "width": 768, "height": 432, "fovY": 18, "near": 0.12, "far": 11929.237502960395,
  "views": [
    {"name": "crown", "eye": [2402.2106642446206,157.78248596191406,1278.5462411804597],
     "target": [2967.6100006103516,123.78248596191406,1656.333999633789], "roi": [333,210,77,80]},
    {"name": "ridge-crown", "eye": [416.10169219970703,251.96070098876953,-1171.7223281860352],
     "target": [-263.89830780029297,217.96070098876953,-1171.7223281860352], "roi": [357,210,41,43]}
  ]
}
```

Use `canopy-close.glb` and `canopy-proxy.glb` from the standard palette. Bake the atlas from the
same close mesh using the full-sphere command above. This example records five independent runs.

```sh
for run in 1 2 3 4 5; do
  sh evals/render-workloads/run-metal-ravine.sh --match-density cameras.json \
    /path/to/art/canopy-close.glb /path/to/pack /path/to/art/canopy-proxy.glb \
    /path/to/new-full-atlas/canopy-octa.json > "matched-${run}.json"
done
```

The fixture starts each camera with a settled owner set of one fine cell, four medium-cell rings,
and six horizon-page rings. Fine and medium terrain depth-test the horizon crowns. Every candidate
uses the same transforms and terrain. The renderer checks full-frame color readback against the
unculled control and times the frustum-culled submission for 30 rotated rounds after six warmups.
`gpuMs` includes terrain and crown draws. `textureBytes` and `meshBufferBytes` are Metal allocations
for one representation. The one- and three-frame variants share the same atlas. The report also
identifies the camera file, measured pack data and rendered assets by SHA-256.

Read `foliagePixels`, `sourceFoliagePixels`, `sourceCoverageIoU` and `roiCoverage` together. The ROI
reports source, candidate and intersecting pixels plus intersection over union. Two empty ROI masks
have IoU 1. A whole-frame fit can leave one individual tree sparse or shift its silhouette. The
fixture measures unlit static crowns and terrain. Fine and medium vegetation, skyline stands, water,
shadows, camera motion and streaming publication are outside this pass.
