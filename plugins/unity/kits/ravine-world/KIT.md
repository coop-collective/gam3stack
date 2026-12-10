# ravine-world

Load the shared `gam3-ravine-v1` pack into a Unity 6 desktop scene. The pack defines terrain and scatter in metres. Unity streams it around the assigned view using native Terrain near the camera, coarse terrain and canopy stands farther away, and GPU-instanced meshes for vegetation and rocks.

## Open a preview

1. Install the kit into a Unity 6 project. The scripts use Unity's built-in Terrain, Terrain Physics, Physics, Audio and JSON Serialize modules.
2. Generate a pack using a C++17 compiler, or copy a shared pack so its `world.json` is at `Assets/StreamingAssets/Gam3Ravine/world.json`. Preserve the relative paths to its binary cell files.
3. Run the preview builder from the project root, or choose **Tools → Gam3 → Create Ravine World Preview** in the editor.

```sh
node Tools/gam3/ravine/scripts/build-ravine.mjs Assets/StreamingAssets/Gam3Ravine --seed 42 --size-m 512
node Tools/gam3/unity_run.mjs exec Gam3.Ravine.RavinePreview.Build --profile blind -- -gam3View 0
```

The builder saves `Assets/Gam3RavinePreview/Ravine.unity`. Open the scene and enter Play mode to stream the initial camera view. `-gam3View` selects a zero-based view from the pack. `-gam3Pack` selects another folder relative to `StreamingAssets`. `-gam3Scene` lets you save another view as a new scene. The builder protects existing scene files and writes assets beside the new scene.

## Use project foliage and terrain art

The built-in diagnostic meshes make the vegetation layers, coverage and cell transitions easy to inspect. Assign production art in a separate JSON file and pass it with `-gam3Palette`. Put paths under the project's `Assets/` directory, including each material asset. Use a stock Unity FBX import or a Unity mesh asset. A GLB is also usable when a project importer exposes its selected mesh as an asset.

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

The fixed slot order is canopy, understory, shrub, ground cover, rock, vine, and distant canopy stand. Bake transforms into each mesh with a base pivot at ground level, Y-up and metre units. The shared placements expect base heights of approximately 12 m, 4 m, 1.2 m, 0.35 m, 6 m, 2 m, and 10 m in that order, before applying the per-instance scale. Use `mesh` when an asset contains more than one named mesh. List one material per submesh in its import order. The builder copies those materials for the scene and enables instancing. Optional `fineTerrain`, `coarseTerrain` and `water` fields take project material paths. `terrainLayers` accepts up to three layers in ground, cliff and damp order.

## Stream an existing scene

- Add `RavineWorld` to a GameObject with identity rotation and scale. Its initial position offsets the entire pack. Assign the tracked camera or player to `View` and configure the palette and terrain materials. Editor preview scenes already include these fields and a fixed camera matching the selected pack view.
- With 128 m cells, the default `FineRadius` of 2 keeps a maximum 5×5 window of detailed cells. The default `ProxyRadius` of 8 retains an outer window of up to 17×17 cells. Both windows clip to the pack. `MaxReads` bounds concurrent background decodes and `MaxCellChangesPerFrame` caps publication of completed reads on the main thread.
- A cell first publishes a coarse terrain mesh and canopy stand proxies. It swaps them for detailed placements and native Terrain after both have loaded. Detail eviction restores coarse coverage. Adjacent terrain cells share border samples, and the fine Terrain components are connected for Unity's terrain LOD stitching.
- Vegetation and rocks use `Graphics.RenderMeshInstanced` in per-cell, per-palette batches of at most 511 placements per submission. The runtime creates a Terrain GameObject for each resident fine cell. Coarse terrain and plant instances are submitted through the graphics API. Fine terrain provides terrain collision.

`CenterReady` reports that the tracked cell is fully loaded. `WindowReady` reports completion of the selected window. Inspect `ResidentCellCount`, `PendingReadCount`, `FineCellCount`, `ProxyCellCount`, and `SubmittedInstanceCount` when driving a repeatable camera route. The submitted count is before Unity's graphics culling, and the graphics submission path is skipped in a `-nographics` run. Test imported materials, tree visibility and budgets on the target render pipeline and GPU.

The runtime reads desktop `StreamingAssets` with standard file I/O. Android and WebGL need a different pack reader. Individual foliage collisions, wind, authored lighting, floating-origin support and custom shadow or culling strategies belong in the consuming project.

## Verification

The runtime and editor scripts compiled against Unity 6000.6.5f1's installed assemblies. The wire checks decoded all 16 tiles of the shared 512 m pilot under Unity's bundled Mono, with 181,064 detailed placements and 927 canopy stand proxies. Unity batch mode built the preview and completed ten no-graphics Play mode runs across three camera windows. With radii of one cell for detail and two cells for proxies, the route reported 9 fine and 7 proxy tiles, then 4 and 5, then 4 and 5. Native terrain collider counts matched the fine tile counts. All 65 samples along the checked terrain borders matched within 5 mm. Graphics and frame timings remain unverified.

To repeat the route, build the 512 m preview in an isolated project and copy this kit's `tests/RavinePlayProbe.cs` into its `Assets/Editor` folder. The probe exits after `WindowReady` succeeds at all three camera positions.

```sh
node Tools/gam3/unity_run.mjs exec Gam3.Tests.RavinePlayProbe.Run --profile blind --stay --timeout 120
```
