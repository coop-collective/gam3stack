# Foliage range

An interactive WebGL 2 test of distant tree impostors and near-to-far grass in an 8.192 km square world.
It uses a procedural terrain and conifer. The viewer works with no library downloads or asset service.

```sh
node evals/large-world/standalone.mjs > /tmp/gam3-foliage-range.html
```

Open the generated HTML in a WebGL 2 browser. Use **Fly route** to travel from a meadow to the ridge, or
pick one of the four camera stops. **Tree density** varies the same seeded world from 51,784 to 207,466 trees.
The viewer opens at the valley with 4× tree density.
At the ridge and valley, distant trees remain visible across hills while the terrain material carries distant
grass color. The meadow makes the blades and near-to-far handoff easier to inspect.

## Compare representations

- **Full cards** and **Fitted strips** use the same tree locations, camera, three-view material and procedural
  eight-view atlas. The atlas is baked from the same 600-triangle tree displayed up close. A regular card uses
  two triangles. The fitted card uses 16, with an envelope that covers the full atlas silhouette across views.
  Near trees stay mesh geometry within 220 m in either mode.
- **Dense reference** submits full grass geometry by cell out to 480 m. **Distance tiers** retain the same
  instance pattern, with full candidates in near cells, every other row and column in the middle, and every
  fourth row and column farther out. The grass geometry fades at transitions while the terrain material
  carries the distant color in both variants. Each grass candidate draws two intersecting blades.
- **Compare all four** fixes the camera, density, resolution and wind. It runs each tree and grass combination
  twice in reversed order, with six warm-up frames and thirty measured frame intervals per trial. GPU timer
  results appear only when the hardware renderer reports them. Browser frame intervals can reflect the display
  cap. For a broader comparison, run it at Meadow for grass overdraw and at Valley reveal for distant trees.

URL options can set `view=0` through `view=3`, `density=1`, `2` or `4`, `trees=card` or `fitted`, `grass=dense`
or `tiered`, and `size=1920x1080`. The default render target is 1280 × 720.

## Scale without a display

```sh
node evals/large-world/headless.mjs 4
```

The default stress run covers 4,096 cells and 207,466 seeded trees at 4× density. At the valley stop,
the camera submits 53,668 distant impostors and 69 tree meshes. Tiered grass reduces planned submissions
from 425,984 to 130,048 there. The route peaks at 67,230 distant trees, with 458,752 dense grass candidates
or 149,504 tiered candidates at the respective busiest poses. These are batch counts from conservative
cell frustum bounds, before GPU clipping, alpha and depth tests.

This is a rendering and distance-tier prototype. The CPU retains the generated tree placements. The renderer
uploads view batches as the camera moves. World Partition residency, streaming I/O, wind and shadows at
shipping fidelity, and native engine comparisons are separate measurements.
[Unreal and Unity foliage benchmark](../../docs/foliage-benchmark.md)
