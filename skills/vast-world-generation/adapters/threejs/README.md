# Three.js ravine adapter

Use `openRavine(scene, manifestUrl, options)` from `ravine.mjs` in a Three.js project. Pass seven ordered
palette entries, each an array of `{ geometry, material, basis?, shadow? }`. Optional `basis` maps the mesh
to the palette's planted pivot and metre scale. Pass the terrain material. For each animation frame,
call `stream.update(camera.position)` before rendering. Retain the returned `world` for its authored views.
Call `stream.dispose()` when leaving the map. The project owns the palette geometry, materials and textures.
Pass `waterMaterial` to build water clipped to the actual wet triangles in each terrain tile. Its geometry
provides a `depth` attribute in metres for a shoreline shader. The tile streamer owns the water geometry.

The streamer bounds asynchronous tile reads and commits. Each tile groups transforms by palette into
`InstancedMesh` batches. Coarse vegetation remains available through fine preparation and eviction. Shared
terrain stays loaded at the same resolution during the swap. Add player collision and large-world terrain
LOD through your game's own systems. The adapter indexes the pack once and checks nearby and active cells
from one viewer on each update.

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
`view=2`, `size=960x540`, `near=1` to increase fine residency, `shadows` for a local shadow map, and `flow` to
animate the creek. Use `still` for a fixed water phase and a render after the cell queue settles.
