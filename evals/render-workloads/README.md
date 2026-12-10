# Headless render workloads

Run these with Node.js 20 or later. The fixtures use synthetic trees and splats, with no editor, network,
window or rendered image. Each isolates a cost to look for in an engine capture.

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

## Hardware status

An Apple M5 Max was visible through Metal and completed an empty command buffer. Actual workloads could not
create a pipeline in this session. The Metal compiler service lookup failed even when the source was compiled
offline, and built-in blit workloads also stopped in driver initialization. The results above are headless
work counts and optional CPU timing. Hardware workload timing remains open.
