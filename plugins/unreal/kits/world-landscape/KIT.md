# world-landscape

A level built from one data file with the engine's own tools: Landscape for the ground, paint layers for roads
and clearings, PCG for everything scattered on it.

    node Tools/gam3/ue_editor.mjs start
    node Tools/gam3/world/build.mjs              # build, wait for the scatter, save
    # -> GAM3WORLD: ok map=L_Gam3World actors=... scatter_instances=... saved=true

    # GLSL studies (gokayfem/glsl-studies): sample a terrain height() onto a grid, then point layout.py at it
    node Tools/gam3/glsl-studies/cli.mjs generate --study prairie-potholes --res 253 --extent 252 --sharpen 0.35 --out Tools/gam3/world/glsl-height
    # set HEIGHTMAP = "glsl-height.json" in Tools/gam3/world/layout.py, then build.mjs again
    node Tools/gam3/glsl-studies/cli.mjs sharpen --in Shots/world.png --out Shots/world-sharp.png --amount 0.4

## Seeded terrain

    node Tools/gam3/glsl-studies/cli.mjs generate --seed 42 --res 253 --extent 252 --out Tools/gam3/world/seeded-height

Set `HEIGHTMAP = "seeded-height.json"` in `layout.py` and run `build.mjs`. Keep the JSON and its sibling
`.r16` together. The builder loads one tile into the centered landscape. Match the extent in metres and
the vertex count to the landscape for one source sample per vertex.

Seeds are integers from 0 through 4294967295. The JSON records the seed and the `seeded-v1` generator.
`--tile-x` and `--tile-z` accept signed integers and default to 0. At extent 252, tile (0, 0) runs from
-126 m to +126 m on each axis. Tile (1, 0) begins at +126 m on X. Keep the seed, resolution and extent
the same for adjacent exports. They share their border vertices and encode heights over the same 0–64 m
range, so their R16 borders match even when built in different orders. The command reserves heightmap
sharpening for GLSL studies. Assembling multiple landscapes and aligning layout edits such as worn roads
across borders are separate from generating the heightmaps.

## The idea

`Tools/gam3/world/layout.py` holds the world as plain Python: `height(x, y)` and one weight function per paint
layer (`road_w`, `clear_w`), plus lists for scatter and lighting. It imports nothing from the engine, so it can be
read and tested anywhere. `build_world.py` samples those functions at every landscape vertex.

Because everything reads the same functions, moving a road point moves the worn ground, the paint, and the gap in
the grass together. The paint layers arrive on every PCG point as attributes with the layer's name, so "no grass on
the road" is one filter on `Road`, not custom code.

Road weight uses the distance to each segment, clamping the closest point to its endpoints. Repeated
waypoints are treated as a single point so they still produce a finite distance.

## One File Per Actor

New levels use World Partition (`new_level(MAP, True)`). Unreal saves separately packaged level actors under
`Content/__ExternalActors__/`. When reopening a partitioned map, the builder loads the actor descriptors before
it checks or replaces generated content. [One File Per Actor in Unreal](https://dev.epicgames.com/documentation/en-us/unreal-engine/one-file-per-actor-in-unreal-engine)

The builder checks the loaded level's **Use External Actors** setting before editing or saving, including when
the map is already open. For an existing map, enable the setting and save it or use Unreal's World Partition
conversion. An empty OFPA map can build before its first external package exists. Commit the `.umap` and its
`__ExternalActors__/` and `__ExternalObjects__/` content together.

## Adapting

1. Set `MAP` and `ROOT`, then replace the example functions with your world. To use a GLSL study instead of
   the sine `height()`, generate a map (command above) and set `HEIGHTMAP = "glsl-height.json"`. JSON units are
   metres; `layout.py` is centimetres. Match `--res` to `RES` and `--extent` to the landscape width in metres.
2. Put real meshes in `SCATTER`. The example uses an engine cone so it runs in an empty project. Scanned grass
   is small (clumps around 30 cm): scale it up 2.5 to 4 times and expect to narrow it.
3. Swap the plain-colour ground material for textures. Set each texture sampler's type to match its texture, or the
   material fails to compile and the ground draws flat grey in the game.
4. Look at the result in the game (`ue_game.mjs` with the shot-director kit). Editor captures are darker.
5. Add a project tree mesh to `SCATTER`, or export one from Unreal's Procedural Vegetation Editor. The kit
   includes `Tools/gam3/world/foliage-flyby.example.json` for the sample landscape. Use the `unreal-performance`
   skill's foliage impostor pilot to test an alternate distant LOD on the same forest.

## Limits

- `terrain` deletes every Landscape in the level and builds a new one. It is meant for a level this kit owns.
- Heights are computed in Python for every vertex: 253 x 253 is quick, 1009 x 1009 takes a while.
- Scatter generation is asynchronous; `build.mjs` waits until the instance count stops changing. Hundreds of
  thousands of instances are possible, but frame rate is yours to measure.
- No roads as splines, no water, no biomes: one landscape, painted from functions.
- The GLSL height sampler is Node, not the GPU: it evaluates `height(vec2)` from a small GLSL subset. Five
  studies are vendored under `Tools/gam3/glsl-studies/` (MIT, Gökay Aydoğan), not the whole collection.
