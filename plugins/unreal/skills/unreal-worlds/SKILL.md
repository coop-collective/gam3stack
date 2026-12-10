---
name: unreal-worlds
description: Build an Unreal Engine level quickly from data with the engine's own procedural tools - Landscape for terrain, paint layers for roads and clearings, PCG for grass, rocks and trees, the Procedural Vegetation Editor for tree meshes. Use when asked to make or change an outdoor level, terrain, hills, roads, grass, forests or scattered props, or to speed up level building in an Unreal project.
---

# Worlds from data

Needs the `world-landscape` kit (see `gam3stack-unreal-kits`). The whole level is described in
`Tools/gam3/world/layout.py` and rebuilt with one command:

    node Tools/gam3/ue_editor.mjs start
    node Tools/gam3/world/build.mjs                     # -> GAM3WORLD: ok ... saved=true
    node Tools/gam3/ue_game.mjs --map <MAP> --shots 6 --quit 8 --cam X,Y,Z,Pitch,Yaw

    # optional: GLSL studies height instead of the sine function in layout.py
    node Tools/gam3/glsl-studies/cli.mjs generate --study prairie-potholes --res 253 --extent 252 --sharpen 0.35 --out Tools/gam3/world/glsl-height
    # set HEIGHTMAP = "glsl-height.json" in Tools/gam3/world/layout.py, then build.mjs again

    # seeded heights on the same grid
    node Tools/gam3/glsl-studies/cli.mjs generate --seed 42 --res 253 --extent 252 --out Tools/gam3/world/seeded-height
    # set HEIGHTMAP = "seeded-height.json" in Tools/gam3/world/layout.py

## Method

Keep project world generation and runtime logic in C++. This kit's Python editor automation is a baseline
for terrain input and validation. Native Landscape, PCG and World Partition can be driven by a project C++
builder using native PCG elements. Follow [the code-first rules](../unreal-code-first/SKILL.md) for every path.

1. **Write the layout as functions.** `height(x, y)`, and one weight function per paint layer (`road_w`,
   `clear_w`): 1 where the layer is, 0 where it is not, smooth in between. Keep them pure Python so they can be
   checked without the editor. Everything else reads these, so one edit moves terrain, paint and scatter together.
   `height()` can sample a gokayfem/glsl-studies map when `HEIGHTMAP` points at the JSON from
   `Tools/gam3/glsl-studies/cli.mjs generate`.
2. **Let the layers drive the scatter.** Landscape paint layers reach every PCG point as an attribute named after
   the layer. A `where` range on a layer is one filter node: grass where `Road` is under 0.25, short grass where
   `Clear` is high, nothing on the road.
3. **Build in stages.** `--stages terrain`, `look`, `scatter` can run alone. Lighting takes the most passes; do
   not rebuild the terrain to change the sun.
4. **Look in the game after every pass**, from the camera the game really uses. Read the screenshot. Then change
   numbers in the layout and rebuild.
5. **Measure distant foliage in the level.** `world-landscape` includes a sample fly-by route. Use the foliage
   section of `unreal-performance` to compare the current tree LOD with an impostor on the same instances.

## Engine tools worth knowing (all scriptable from editor Python)

| Tool | Plugin | Use |
| --- | --- | --- |
| `LandscapeEditorSubsystem` | built in | `create_landscape`, `set_heightmap_data`, `set_weightmap_data`, target layers |
| `PCGEditorSubsystem` | PCG | `create_graph`, `add_node` (by node title, settings as JSON), `connect_node_pins`, `spawn_graph_instance`, `execute_graph_instance` |
| `ProceduralVegetationEditorSubsystem` | ProceduralVegetationEditor | generate a tree from a graph and export a static mesh: `execute_graph`, `export_with_settings`, poll `get_execution_state` / `get_export_state` |
| Landmass, Landscape Patch, Water | same names | splines and patches that reshape terrain, rivers and lakes. Not used by the kit |

The names above were used on UE 5.9. Check them on your version with `help(unreal.<Class>)` through the bridge
before relying on one.

## One file per actor

Every level this skill builds or touches is saved with **One File Per Actor**: each actor in its own file under
`Content/__ExternalActors__/<level>/`, the `.umap` holding only the level. Without it the whole level is one binary
file, so two agents placing props, or a person and an agent, always collide on it and git cannot merge the result.

- New levels: `LevelEditorSubsystem.new_level(path, is_partitioned_world=True)` (World Partition always uses
  external actors). The `world-landscape` kit does this.
- An existing level: turn on **Use External Actors** in World Settings (or Tools > Convert Level for World
  Partition), save, and commit the new `__ExternalActors__` files and the smaller `.umap` together.
- Check: `gam3 doctor` flags levels with no external actor files. Check the setting in the editor for empty levels.
- `world-landscape` reads the loaded level's packaging setting before editing or saving. Convert older maps
  with **Use External Actors** or World Partition before rebuilding them.
- Commit `Content/__ExternalActors__/` and `Content/__ExternalObjects__/` with the level. Ignoring them loses the
  level's contents.

Use `streaming-qa` with `walk-bot` to repeat a route across streaming boundaries. Check cell load and unload
counts, peak loaded cells and walkable streamed ground at route arrivals.

For a large-world project, use the standalone `vast-world-generation` skill when installed to set local biome
targets, plan adjacent tiles and choose the PCG generation and HLOD workflow before scaling scatter. Install
[`ravine-world`](../../kits/ravine-world/KIT.md) for the shared dense pilot, its native C++ streamer and its
PCG cell point source.

## Lessons that save hours

- **Scanned grass is small.** Clumps around 30 cm tall look like moss from a game camera. Scale 2.5 to 4 times
  and narrow them, or the blades look like corn leaves.
- **Density is a budget.** Start near 5 to 15 clumps per square metre in view, none beyond the cull distance, no
  shadows on grass. Measure frame rate before adding more.
- **Asynchronous steps.** PCG generation and tree export return at once and finish over later frames (a tree
  export can block the editor for minutes). `build.mjs` waits for the scatter; for anything else poll, then save.
- **Materials fail quietly.** A sampler type that does not match its texture stops the compile; the game then
  draws the surface grey and only the log says so. `ue_game.mjs` reports it.
- **Tall things hide the player.** With a fixed high camera, a tree between camera and player covers the action.
  Keep trees few and off the paths, or fade them.
- **The world needs an edge.** Raise hills toward the border and put invisible walls at the playable limit; the
  land should carry on past where the player can go.
- **Platform limits are real.** Check what the tree exporter supports on this machine
  (`get_export_support`): on some platforms the animated, wind-ready export is unavailable and trees are static.

## Not covered

Roads as splines, water, biomes, caves, interiors, and frame-rate tuning. The kit gives one landscape painted from
functions and a scatter graph; build on it in your project.
