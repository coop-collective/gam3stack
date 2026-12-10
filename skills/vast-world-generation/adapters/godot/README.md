# Godot ravine adapter

`Gam3RavineWorld` is a Godot 4.5 C++ GDExtension. It reads the shared `gam3-ravine-v1` pack, streams actual terrain with coarse and fine vegetation, and batches each cell and palette entry into a `MultiMeshInstance3D`. A native worker decodes a cell before the scene thread installs the mesh and instance buffers. Ground collision is created in fine cells. The coarse canopy remains loaded and hidden beneath its fine replacement so it can return when the fine cell leaves range. Both ranges have a one-cell eviction margin.

Packs declaring `"mediumTerrain": "adaptive-v1"` use a stitched medium terrain mesh. On the standard 128 m cell, the mesh samples every 8 m on ordinary ground, every 4 m at shorelines and every 2 m around projecting rock and vine placements. Tile boundaries keep every original height sample. Water follows the active terrain triangles. When a cell enters the fine radius, Godot switches to its full terrain, water and collision.

Use the pack and art commands in the [vast world generation skill](../../SKILL.md). This adapter builds with the matching `godot-4.5-stable` [godot-cpp checkout](https://github.com/godotengine/godot-cpp/tree/godot-4.5-stable), a C++17 compiler, and CMake. The demo uses the Compatibility renderer and accepts a pack outside the project folder.

## Build and open the demo

Run these commands from `adapters/godot` inside the skill checkout so the build can include `../../source/medium-terrain.hpp`.

```sh
cmake -S . -B build -DGODOT_CPP_DIR=/path/to/godot-cpp -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release --parallel
cp -R demo /tmp/gam3-ravine-godot
cmake --install build --config Release --prefix /tmp/gam3-ravine-godot
godot --headless --path /tmp/gam3-ravine-godot --editor --import
godot --path /tmp/gam3-ravine-godot -- --manifest /absolute/path/world.json --palette /absolute/path/palette.json
```

The demo opens the first view in the manifest with a 55° vertical field of view. Keys 1 to 9 select the listed views. Pass `--view 2 --capture /tmp/overlook.png` after `--` to capture the third view after streams settle. A graphics backend is required for frame capture. For headless import and count checks, pass `--headless` before `--path` and `--quit-ready` after `--`. The `GAM3_GODOT_RAVINE` line reports settled cell and instance counts.

## Run a shared acceptance route

Generate the route once for the pack, then give the same JSON file to each engine. From this adapter directory, run the following commands.

```sh
node ../../scripts/ravine-route.mjs /absolute/path/to/pack > /tmp/ravine-route.json
godot --headless --path /tmp/gam3-ravine-godot -- \
  --manifest /absolute/path/to/pack/world.json --palette /absolute/path/to/palette.json \
  --route /tmp/ravine-route.json > /tmp/godot-route.log
node ../../scripts/check-ravine-route.mjs /tmp/ravine-route.json /tmp/godot-route.log
```

Omit `--headless` to exercise the renderer. Run `--capture` separately. Each ordered stop moves the preview camera and waits for the native streamer to finish. `outside` verifies full eviction. The route checks the manifest checksum when supplied and uses the declared full-pack checksum as the run identity. `sampleFrames` accepts 1–120 and defaults to eight.

The preview exits after printing one `GAM3_RAVINE_ROUTE` success line. It exits with an error on invalid input, a streaming failure, or a stop that exceeds two minutes. `fine`, `medium`, and `horizon` count visible terrain ownership before frustum culling. `close` counts selected full tree models. The `*Instances` fields give the placement counts by tier. `settleMs` is elapsed time after moving the camera. `frameMs` measures intervals in the normal application loop after settlement and includes engine pacing and rendering overhead when applicable. The log identifies the backend and graphics device. GPU timestamp measurements are unavailable in this route.

## Stream the horizon tier

The adapter automatically streams the optional `horizon` section. The generator writes it for worlds wider than 512 m. Each 512 m page batches active child terrain into one mesh and distant canopy into one `MultiMesh`. All edges retain 2 m samples. The page omits a child's terrain, water, and crowns after its medium cell is ready, and restores them before that cell leaves the scene. Collision stays in the fine tier.

`horizon_radius` sets the loading range in square page rings. It defaults to six, accepts zero through eight, and retains an extra page ring during eviction. Horizon and nearby cells share the same bounded worker queue. The demo extends its camera range to 4,300 m for packs with horizon data. Use `--view 3` to open the generator's authored horizon ridge.

A horizon pack can also declare `skyline.data`, a relative path to its sparse terrain mesh. The extension validates the entire file before replacing a live pack. With the observer inside a declared cell, a sparse page appears at least two page rings from the observer and hands off to any published horizon or nearby terrain in that page. These mesh instances share the terrain material and have shadows disabled. The route reports their visible page count separately as `skylinePages`. With `--skyline-canopy`, G3S2 also carries distant stands. One shadowless MultiMesh per occupied page uses the optional `skylineCanopyModel` palette entry or `skyline_canopy_mesh` property and falls back to slot 6. The extension fits the art to a 10 m ground-centered height before applying each stand’s width, height and yaw. The route counts stands on visible pages as `skylineStands`. For these packs the preview extends the camera far plane to at least the world diagonal plus 512 m and sets fog density to 0.00015.

The settled report includes `horizon_pages`, `horizon_resident_cells`, `horizon_visible_cells`, and `horizon_instances`. The visible counters describe ownership by the horizon tier before camera frustum culling. Existing packs retain their medium and fine tiers.

## Bind a project's vegetation

Install the extension into the project's root with CMake, then add a `Gam3RavineWorld` node. Set its `manifest_path` and, optionally, a relative `observer_path` pointing to a `Node3D` or player. The viewport camera is the default stream source. Use an unscaled world node so pack metres match project metres. Tune `fine_radius`, `view_radius`, and `ground_collision` for the project. Radii are square rings in cell units.

Set `ground_material`, `water_material` and `mesh_palette` before streaming. Mesh slots in order are canopy tree, subcanopy tree, shrub, ground cover, rock, vine, and far canopy proxy. Use the lowest tip as the vine's horizontal origin and ground-centre pivots for the other meshes. Preview assets are provided for any unassigned slots. An external `palette.json` with a `models` array of seven entries also works through `load_palette(path)` before streaming. Each entry is a relative static GLB path or `null` for the preview mesh. The adapter merges each GLB's static parts into one mesh with the authored materials preserved.

Water is clipped to the terrain triangles in each tier and streams with that tier's terrain. Water materials can read the depth below the waterline in metres from `UV2.x`.

Fine slot 3 grass defaults to one batch per occupied cell. Pass `--grass-batches microcell` to the preview or set `fine_grass_microcells = true` before loading the manifest to group it on a 4×4 grid. Each occupied group covers 32×32 m of roots in a 128 m cell. The worker puts each packed tuft in one group. Each group's `MultiMesh` bounds include the transformed mesh extents and a 0.65 m margin, so Godot can cull it separately for each view. Finer bounds can skip grass beyond the frustum at the cost of additional draw calls. Use `--grass-batches cell` for the default. The route reports published `fineGrassBatches` and `fineGrassInstances` before frustum culling.

Pass `--shrub-batches quadrant` or set `fine_shrub_quadrants = true` before loading the manifest to group ordinary fine shrubs in up to four 64 × 64 m batches per standard cell. Godot culls their bounds separately in each view and shadow pass. Tagged bank and shelf shrubs and medium shrubs use their usual batches. Use `--shrub-batches cell` for the default. The route records the selected grouping in `settings.shrubBatches`.

A palette can supply a relative GLB path in `mediumGroundModel` for slot 3 ground cover in medium cells. Use a ground-centred clump with the same 0.35 m authored height as the fine grass. Godot uses its authored width when computing batch bounds. Medium cells use the ordinary slot 3 mesh when the palette omits this field. Projects using native mesh resources can set `medium_ground_mesh` before streaming.

Packs declaring `"mediumGround": "slope-v2"` can pitch medium slot 3 placements to follow a slope. Local X follows the contour, and a positive pitch raises the local +Z edge. The optional `slopeGroundModel` palette path or `slope_ground_mesh` resource selects a wider clump for this mode. Its fallbacks are the medium clump, then ordinary grass. Fine cells always use the ordinary slot 3 mesh.

With `"shrubVariants": "bank-v1"`, fine and medium cells can mix ordinary slot 2 shrubs with a riparian species. The native streamer draws each species in its own batch. The palette can specify its relative GLB path in `bankShrubModel`, or a project can supply a mesh in `bank_shrub_mesh`. Medium cells can use a separate riparian mesh from `mediumBankShrubModel` or the `medium_bank_shrub_mesh` property. They fall back to the bank shrub mesh and then the ordinary slot 2 shrub. Fine cells use the bank shrub mesh when available. Both species count toward slot 2.

With a finite numeric `bankShrubSplitM`, the streamer places riparian shrubs whose packed elevation meets or exceeds that height in a second batch with its own culling bounds. Both riparian batches use the same mesh for their tier.

With `"vineVariants": "ivy-v1"`, fine and medium cells can draw wall ivy from the optional `ivyModel` palette path or the `ivy_mesh` property. It shares the slot 5 vine pivot and fallback mesh. The exporter fits ivy to the existing stitched medium surface. Only ordinary vines and rocks request terrain refinement.

The optional `closeModels` array uses the same seven slots. Put full tree models in the canopy and subcanopy slots with the same pivot and scale as the corresponding cards. Use `null` where a slot has no close model, or set `close_mesh_palette` with Godot mesh resources before streaming. The closest eligible trees enter within 18 m and stay eligible until 23 m, measured against each tree's scaled vertical span. `close_foliage_limit` defaults to 24 across the observer's fine cells. The native adapter groups full models by cell and slot and hides the corresponding card instances. `close_instances` is included in the fine instance total. Use `--close-foliage off` to capture the same view with cards.

Use model families and silhouette variation appropriate to a dense ravine. The generated placements control distribution, while tree and cliff materials, textures, canopy structure, and lighting establish the final visual quality. Check both a creek-level and an overlook view before comparing the pack with a visual reference. In packaged games, keep the manifest and raw payloads in a readable external folder or include their file types in the project export filters.

## Author the demo surfaces

The demo blends forest floor, cliff, and riverbed by slope and elevation. World-space triplanar mapping keeps texture scale and phase consistent across tiles. The creek shader uses animated wave normals, depth-dependent color and opacity, and grazing-angle highlights. Captures use a fixed wave phase.

The optional `surfaces` map in `palette.json` supplies texture paths relative to the palette. Each entry takes a base-color image, an OpenGL Y+ normal image, and an ORM image with occlusion, roughness, and metallic in RGB order. `tileM` sets the repeat distance in metres. Defaults are 3 m for forest floor, 4 m for cliff, and 2 m for riverbed. Omitted layers use procedural colors.

When the world manifest includes `groundCover`, the extension validates the square raw R8 image and builds linear mip levels. The preview binds one clamped cover texture to its terrain material. Fine cells, medium cells and horizon pages use the same absolute pack coordinates. The meadow tint follows the atlas density, retains the source albedo detail and fades on steep faces and at the waterline.

The optional `mossCover` atlas uses the same descriptor and independent texels. The terrain shader uses it to tint steep faces across all three tiers.

Custom materials can read `get_ground_cover()` and `get_moss_cover()` after loading a manifest. A declared atlas supplies an `Image` in `image`, a `Vector2` in `originM` and a square width in metres in `extentM`. A legacy manifest returns an empty dictionary. Use `(UV * 4.0 - originM) / extentM` with a clamped, bilinear mip sampler on the generated terrain meshes.

```json
"surfaces": {
  "forestFloor": {"color": "floor/color.jpg", "normal": "floor/normal.jpg", "orm": "floor/orm.jpg", "tileM": 3},
  "cliff": {"color": "cliff/color.jpg", "normal": "cliff/normal.jpg", "orm": "cliff/orm.jpg", "tileM": 4},
  "riverbed": {"color": "bed/color.jpg", "normal": "bed/normal.jpg", "orm": "bed/orm.jpg", "tileM": 2}
}
```

## Filter distant foliage

The demo generates missing mip levels for imported alpha-cutout foliage and enables trilinear filtering. `--foliage-aa mipmaps` is the default. `--foliage-aa coverage` also adjusts mip alpha values so that thinner textures retain roughly the same fraction of pixels above their cutout threshold. `--foliage-aa off` keeps the imported material for comparison. Existing mip chains are preserved.

Matched 960×540 captures in Godot 4.5.1 Compatibility on Linux Mesa reduced mean absolute luma Laplacian in foliage crops by 33% at the 4.096 km ridge and 28% at the 512 m overlook. Luma PSNR against a 1920×1080 frame downsampled to 960×540 improved from 17.92 to 19.12 dB at the ridge and from 20.02 to 20.16 dB at the overlook. These still-frame measures favored trilinear mipmaps for the supplied palette. Coverage adjustment is useful for assets whose silhouette thins too quickly as distance increases. Hardware frame pacing remains unmeasured.

## Verify

Run the portable byte decoder check with a C++17 compiler.

```sh
c++ -std=c++17 -Wall -Wextra -Werror tests/pack_test.cpp -o /tmp/gam3-ravine-pack-test
/tmp/gam3-ravine-pack-test
```

The native `tests/skyline.gd` fixture takes a private output directory. It exercises sparse page handoffs, meshes, malformed files, outside eviction and legacy replacement.

The native smoke test reads a real pack and checks exact packed instance counts, terrain vertices and collision, coarse-to-fine visibility, and eviction between opposite cells. For a horizon pack, it also checks that an evicted child's horizon mesh returns without restoring terrain collision. Use the standard pilot or a generated horizon pack at least 768 m wide.

```sh
cp tests/smoke.gd /tmp/gam3-ravine-godot/
godot --headless --path /tmp/gam3-ravine-godot --script res://smoke.gd -- /absolute/path/world.json
```

The native grass fixture checks default and microcell grouping, occupied subcell bounds with scaled and rotated grass at tile edges, close-tree ownership and medium-tier handoff.

```sh
cp tests/grass_microcells.gd /tmp/gam3-ravine-godot/
fixture_dir=$(mktemp -d)
godot --headless --path /tmp/gam3-ravine-godot --script res://grass_microcells.gd -- "$fixture_dir"
```

The fixture exercises both fine shrub modes with both grass modes, including bounds at the outer cell edge, tagged shrub material and the return to medium foliage.

The close foliage smoke checks the instance limit, stable ties, range hysteresis, height-aware selection, card ownership, and eviction.

```sh
cp tests/close_foliage.gd /tmp/gam3-ravine-godot/
fixture_dir=$(mktemp -d)
godot --headless --path /tmp/gam3-ravine-godot --script res://close_foliage.gd -- "$fixture_dir"
```

The water smoke checks dry tiles, the submerged area and depth of two adjoining meshes, and water removal after reloading a pack without a water level.

```sh
cp tests/water_smoke.gd /tmp/gam3-ravine-godot/
fixture_dir=$(mktemp -d)
godot --headless --path /tmp/gam3-ravine-godot --script res://water_smoke.gd -- "$fixture_dir"
```

The ground-cover fixture checks three imported meshes, signed contour pitch, transformed batch bounds, both model fallbacks, promotion and demotion. It also checks that a tagged fine payload fails while its medium cell stays visible.

```sh
cp tests/medium_ground.gd /tmp/gam3-ravine-godot/
fixture_dir=$(mktemp -d)
godot --headless --path /tmp/gam3-ravine-godot --script res://medium_ground.gd -- "$fixture_dir"
```

The atlas fixture checks raw texel order, linear mip generation, one-texel images, invalid descriptors and payloads, and legacy reload.

```sh
cp tests/ground_cover_atlas.gd /tmp/gam3-ravine-godot/
fixture_dir=$(mktemp -d)
godot --headless --path /tmp/gam3-ravine-godot --script res://ground_cover_atlas.gd -- "$fixture_dir"
```

The mixed-shrub fixture checks ordinary and riparian mesh selection, tagged grass in the same medium cell, exact instance counts, fine promotion and demotion, palette fallback and strict legacy decoding.

```sh
cp tests/bank_shrubs.gd /tmp/gam3-ravine-godot/
fixture_dir=$(mktemp -d)
godot --headless --path /tmp/gam3-ravine-godot --script res://bank_shrubs.gd -- "$fixture_dir"
```

The wall-ivy fixture checks the dedicated mesh and fallback across fine promotion and demotion, exact variant decoding, and the stitched terrain beside tagged ivy.

```sh
cp tests/wall_ivy.gd /tmp/gam3-ravine-godot/
fixture_dir=$(mktemp -d)
godot --headless --path /tmp/gam3-ravine-godot --script res://wall_ivy.gd -- "$fixture_dir"
```

The route reports `observerTerrain.checked` and `observerTerrain.missing` for manifest cells within one tile of the camera on each horizontal axis. A fine cell, medium cell or published horizon child supplies terrain ownership. Moving legs sum the counts across their sampled frames. The diagnostic is available separately through `get_observer_terrain(world_position)`.

The route smoke runs the preview against a small isolated pack and checks same-cell camera changes, outside eviction, return residency, sample counts, and error exits.

```sh
cp tests/route_smoke.gd /tmp/gam3-ravine-godot/
fixture_dir=$(mktemp -d)
godot --headless --path /tmp/gam3-ravine-godot --script res://route_smoke.gd -- "$fixture_dir"
```

The native smoke passed on macOS and Linux ARM64 with Godot 4.5.1. The 512 m pilot settled with 16 terrain cells, 98,716 fine instances and 416 visible coarse proxies at the default creek viewpoint. The same headless route passed on the 4,096 m pack, which has 1,024 tiles. The default creek view kept 49 terrain tiles resident, including 9 fine tiles.

The baked card palette imported with Godot's alpha scissor and two-sided materials. Linux Mesa software rendering produced 960×540 creek and overlook captures with the complete card palette. The overlook held 63,584 fine instances and 594 visible coarse proxies. Profile frame pacing and per-cell shadow, collision, and draw budgets in the target player. Rock collision, gameplay navigation and target-device lighting settings are project work.

[Godot C++ GDExtension](https://docs.godotengine.org/en/stable/tutorials/scripting/cpp/gdextension_cpp_example.html) · [MultiMesh spatial batching](https://docs.godotengine.org/en/stable/tutorials/performance/using_multimesh.html)
