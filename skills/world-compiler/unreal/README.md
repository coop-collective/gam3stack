# Unreal renderer

Turns an exported world pack (`references/pack.md`) into an Unreal Engine 5.9 level and photographs it. Nothing is placed by
hand: the project in `.gam3/unreal/World` can be deleted and made again from this folder, the pack and the art source.

```sh
# from the repository root
node skills/world-compiler/unreal/ue.mjs all                      # project, prepare, build, shoot
node skills/world-compiler/unreal/ue.mjs build --only rocks       # rerun some stages on the existing level
node skills/world-compiler/unreal/ue.mjs shoot --views river,pine # PNGs in PROJECT/Shots, with timings in shots.json
node skills/world-compiler/unreal/ue.mjs all --steps ground,landscape,water,sky,rocks+cover,forest --views focus_eye,focus_cliff,focus_raised
                                                                  # pictures of rock and light first (Shots/1), then with plants (Shots/2)
node skills/world-compiler/unreal/ue.mjs export                   # the built scene as plain data, in .gam3/valley-export
node skills/world-compiler/unreal/ue.mjs                          # every command and option
```

A build uses several editors, one after the other: a new one starts before each stage in `freshEditorBefore` (`config/world.json`), so
that the memory of heavy imports does not add up. The first build on a machine makes every Nanite mesh and shader and can take more
than an hour; later ones take their results from the engine's cache.

`shoot --variants FILE` takes a picture and a GPU profile of every view for each set of console variables in the file
(`{ "name": { "r.Something": 1 } }`), to find what a frame costs.

No window opens. Logs and reports are in `PROJECT/Saved/World`: `build.json` has the result and time of each stage.

`watch` keeps one editor open, which saves its start-up time while you work on a stage. It rereads stage scripts, `python/world`
and config on every request. Changes to C++ need a restart; changed shader includes in `plugin/**/Shaders` must also be copied to
the project (`project` does it).

```sh
node skills/world-compiler/unreal/ue.mjs watch &
echo ground,rocks > .gam3/unreal/World/Saved/World/run            # quit ends it; the result is build.json
```

Every editor that `ue.mjs` starts has a watchdog. It ends that one process, never another, above 30 GB of memory (compressed and
swapped memory included) or below 70 GiB of free disk, and no editor starts below 80 GiB. Change these with `--max-memory`,
`--min-disk` and `--start-disk`. A stage that passes its
`LIMIT`, an editor that has not begun after `--max-start` seconds and a shoot that logs nothing for four minutes are ended the same
way. The console says every 20 seconds which stage runs, for how long, and with how much memory, disk and load. Each stage is saved when it ends, so `build --only` can go on from there.

## What you need

- Unreal Engine 5.9, Node (run with version 25), and a C++ compiler for the plugin (Xcode on a Mac). Set `UNREAL_ENGINE` if the engine is not in the
  Epic launcher's default folder on a Mac.
- A pack from `scripts/world.mjs`, and the CC0 scans from `scripts/fetch-art.mjs`.
- About 35 GB of disk for the project and the engine's cache, and 32 GB of memory or more: one editor took up to 28 GB.

Nothing licensed is in this folder. These assets come from Fab and need your own account and download. They are free there at the time of
writing; check the licence yourself. `kit/FAB.md` has the listings of the kit.

| Asset | Where it goes | Without it |
|---|---|---|
| Quarry Cliff and other Megascans rocks | the kit project | No cliffs, towers or loose rock around them. Only the CC0 rocks that the pack places |
| European Hornbeam | the kit project | No broadleaf trees, saplings or ledge trees |
| Lady Fern, Bilberry, English Ivy, weeds, dead shrubs | the kit project | Those layers stay empty. CC0 grass, ferns, bushes, flowers and logs still grow |
| Megaplants Norway Spruce, Megaplants Bracken Fern | the Epic launcher's Fab library, or `--fab` | No conifers, and hornbeam and Lady Fern take their place |
| Rough Meadow Grass (FBX, high) | `.gam3/fab-downloads/rough_meadow_grass_skfjj_high` | CC0 grass only |

So a clone without any Fab asset gives terrain, water, sky, ground, CC0 plants and a few CC0 rocks. The cliff valley needs the kit.

## What has been run

On one Mac (M5 Max, 128 GB, macOS, Metal) with one pack (2 x 2 km, version 2):

- Works: the whole command from pack to pictures, reruns of single stages, `watch`, `--variants`, `export`, and the watchdog.
- `prepare` alone was also run without kit and plant packs. The valley was built with the kit and without the plant packs in an earlier state.
- Never run: Windows or Linux; a full build without the kit; `area: "world"`; another seed or a version 1 pack since the dressed area exists;
  `tools/static_tree.py` output imported into the editor (it converted one pine).
- Not made: towns, roads with verges, wind on spruce, collision and gameplay settings, far stand-ins, a packaged game.

## Parts

| Path | What |
|---|---|
| `ue.mjs`, `lib/` | Command line, pack conversion, river and sea meshes, camera search |
| `config/*.json` | Everything tunable. `PROJECT/Config/World/NAME.json` is laid over `config/NAME.json` for one project |
| `stages/NN-name.py` | Build steps, run in the order of their numbers |
| `python/build.py`, `python/export.py` | Run inside the editor: the build, and the export |
| `python/world/` | `stage.py` (the `World` object), `plants.py` (plant packs and the plant material), `graph.py` (materials from Python), `scans.py` (Poly Haven models and kit meshes) |
| `plugin/WorldCompiler/` | PCG nodes, the photographer, and editor functions that Python lacks. Shader code is in `Shaders/` |
| `project/` | Project template: rendering settings are in `Config/DefaultEngine.ini` |
| `kit/` | Asset kit, owned by its own scripts. `prepare` clones the files of every role that a config names from the kit's project, under the same `/Game` path |

`prepare` copies the pack to `PROJECT/WorldPack/source` first, so a new export cannot change a running build.

## Coordinates

Unreal X = pack x, Y = pack z, Z = pack y, times 100. This is a rotation without a mirror. Yaw in degrees = minus the pack angle.
A plot's front door faces local +Y and its width runs along local X. The landscape stage compares its own heights with the pack at
every place, both ends of every river and along all roads, rivers and streets, and fails above 2 cm.

## The dressed area

`config/focus.json` says what to look for: cliff, river and green ground within one square. `lib/focus.mjs` finds the best square in any
pack, and three views of it: `focus_eye`, `focus_cliff` and `focus_raised`. Rocks and forest fill only that square until `area` is
`"world"`. `prepare` also writes these masks, which any node can name:

| Mask | Meaning |
|---|---|
| `dress` | 1 inside the area, with a ragged edge |
| `water` | Open water. `river` is a wide band around it that wets the ground |
| `clearing` | Kept free of anything tall, in front of the area's cameras |
| `formation`, `formation_foot` | Written by the rocks stage: covered by a cliff or tower, and near one |

`config/rocks.json` holds the rules of the formations and the loose rock, `config/forest.json` the plant layers. A layer names roles of
the asset kit, so a new conifer, fern or meadow grass (`cover.json`) comes in through the manifest. Only static meshes are used.

## Plant packs

`config/plants.json` lists plant packs that some machines have: native packs in the Epic launcher's Fab library (`--fab`) and FBX folders
among the downloads (`--downloads`). Sources are only read; `prepare` clones native packs into the project under the same `/Game` path.
The plants stage makes static meshes of them in `/Game/World/plants/NAME`, because PCG and grass here spawn static meshes: a skeletal
tree becomes a static Nanite assembly with the same branches, without wind. Layers in `config/forest.json`, `far.json` and `cover.json`
name packs under `plants`. Without the pack a layer falls back to its kit role or CC0 scans, or is left out.

These trees need `r.Nanite.Foliage=True` (in the project template). Without it the engine draws bare trunks and gives no error.
`tools/static_tree.py SOURCE.usd OUT.usdc` makes the same kind of static assembly from a skeletal USD tree before import.

The masks `upland`, `lowland` and `waterside` say which tree belongs where. `config/far.json` dresses the hills around the area
with large rock and trees only.

## Adding a stage

A stage is a file `NN-name.py` with a function `run(world)`. It is found in three places, and none of them is a shared list:

1. `stages/` here, for finished work;
2. `PROJECT/Stages/`, for work in one project copy;
3. any `--stages DIR`.

Two agents work side by side with `--project .gam3/unreal/Forest` and `--project .gam3/unreal/Rocks`, each with its own stage
file and its own config file. Run `all` once in each. When both are done, move the stage files to `stages/`.

```python
import unreal

LIMIT = 300                                            # seconds before ue.mjs ends the editor; this is the default

def run(world):
    config = world.config("forest")                    # config/forest.json, plus the project's own copy laid over it
    trees = world.placed("fir", "pine")                # rows [model, x, y, z, size, yaw, id]
    roads = world.lines("road", "street")              # {kind, name, points: [[x, y, z, halfWidth], ...]}
    houses = world.plots("harbour")                    # built plots of one town
    rock = world.grid("rock")                          # file of a mask or ground layer, or "" if the pack has none
    entries = world.kit("tree")                        # asset kit entries of a role, or []
    world.progress("planting")                         # shown on the console, with the time used
    count = world.pcg_volume("PCG_Forest", graph)     # a volume over the dressed area that has run a PCG graph
    actor = world.spawn(unreal.PCGVolume, (0, 0, 0))   # tagged wc.forest, so the next run replaces it
    if not entries:
        world.fail("no trees in the kit")              # stops the build with this message
    return {"trees": len(trees)}                       # goes into build.json
```

Put assets under `world.folder` (`/Game/World/<stage>`). Numbers in use: 10 ground, 20 landscape, 30 water, 40 sky,
42 plants, 45 cover, 50 rocks, 60 forest, 70 far. Use 50 to 59 for rocks, 60 to 69 for forests, 71 to 79 for towns. A stage must not edit another stage's actors or files.
To replace one, give the new stage the same name in the same place.

## PCG

Five nodes read the pack inside any graph. They cull to the volume's bounds.

| Node | Output |
|---|---|
| World Pack Points | `Items` Placed or Plots. Attributes `Name`, `Id`, and for plots `Town`, `Storeys`, `Order`, `Built`. `Names` filters (`rocks_*`). `Meshes` maps a name to mesh paths and fills `Mesh` for a Static Mesh Spawner that selects by attribute |
| World Pack Lines | One spline for each river, road, bridge or street (`Kinds`). Half the width in metres is the Y scale of the control points |
| World Pack Sample | Writes masks and layers onto points (`Grids`), or into density: `DensityFrom` minus `Minus`, dropped at `MinDensity` |
| World Pack Scatter | Fills the volume with points where `DensityFrom` minus `Minus` and the slope allow, and picks one of `Meshes` for each. `bFaceOut` turns a mesh's +Y out of the slope. With the `Points` pin connected it scatters over those points instead, for example ledges. `After` only waits |
| World Pack Formations | Cliff assemblies: tiers of wall pieces over steep faces, and towers of stacked blocks near them. Outputs `Rocks`, `Ledges` (tops and shelves) and `Faces`, and writes the formation masks |

`python/world/formations.py` puts Formations and Scatter into a graph. `stages/50-rocks.py` builds a graph from Python. Call `LIB.generate_pcg(component)` to run it: a script blocks the
editor, so nothing else would tick the graph.

## Blending meshes into the ground

The landscape writes colour, normal, roughness and height to two runtime virtual textures, `RVT_GroundSurface` and
`RVT_GroundHeight`. The material function `/Game/World/ground/MF_GroundBlend` reads them. Give it a mesh's own surface:

| Input | Meaning |
|---|---|
| `BaseColor`, `NormalWS`, `Roughness` | The mesh's own surface. The normal is in world space: switch Tangent Space Normal off in the material |
| `BlendHeight` | Centimetres over which ground climbs onto the mesh |
| `Raggedness` | 0 for a level line, 1 for a very uneven one |
| `CoverUpward` | How much soil or moss gathers on upward faces near the ground |
| `ColorMatch`, `MeanColor` | How far the rest of the mesh drifts to the colour and brightness of the ground around it. `MeanColor` is the mesh's own average colour |

`stages/50-rocks.py` holds a complete material. `LIB.seat_mesh` centres an imported mesh, and turns a one-sided cliff scan so that it
can lie on a slope; list those names in `Shells` of World Pack Points.

## Views

`config/views.json` names the views; every place in the pack adds one. `lib/views.mjs` searches the pack for a spot, so views work for
any world. A view with `"kind": "fixed"` takes `eye` and `target` in pack metres. The photographer waits until shaders, assets,
streaming cells and textures are ready, then `settleFrames` more for Lumen and temporal filters. It reports a view that timed out.

## Limits

- One landscape of at most 16 components a side. Version 3 packs (tiles) are not read.
- Unloaded ground has no far stand-in, so `streaming.rangeM` in `config/world.json` must stay above the longest view.
- The dressed area is one PCG volume without partitioning. Dressing a whole world needs partitioned volumes.
- On a Mac (M5 Max, Metal SM6) the engine reports Nanite, Nanite tessellation, virtual shadow maps and Lumen as on. Lumen runs in software;
  hardware ray tracing is compiled in and off. Try a feature with `--cvar`, for example `--cvar r.Lumen.HardwareRayTracing=1`.
