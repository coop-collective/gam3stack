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
