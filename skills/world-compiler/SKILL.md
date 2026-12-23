---
name: world-compiler
description: Generate and change whole game worlds from one config file, including terrain, rivers, biomes, ground paint, grass, trees, roads, static and growing towns, and voxel caves. Use when an agent needs to create a new world, add or restyle a biome, move or grow a town, or try many seeds quickly without placing objects by hand.
---

# Compile a world from rules

A world is one JSON file. It says what the land is made of and where things like to be. The compiler decides the
rest, and a checker says whether the result holds together. To change a world, change a rule and compile again.
Never place objects one by one, and never write a script that builds a single scene.

## Set up the art once

The art is 35 scanned plants and rocks, 23 ground and building surfaces and one sky, all CC0 from Poly Haven. It
needs Blender on the path, about 2.3 GB for the downloads and 420 MB for the finished set.

```sh
node scripts/fetch-art.mjs ART/source
node scripts/prepare-art.mjs ART/source ART/ready
npm install --prefix ART/web three@0.183.2
```

## Work in this loop

1. **Copy the closest world** from `worlds/` and edit it. Read [the config reference](references/config.md) for
   every setting. Start from `island.json` for mixed climates, `autumn.json` for a different landform, `highland.json`
   for 8 km with named regions, or `continent.json` for 16 km in tiles.
2. **Check it.** A 2 km world takes about 15 seconds of processor time and an 8 km world about 60. It needs no art or browser. Read the failed lines first.
   `node scripts/world.mjs check worlds/mine.json`
3. **Look at the map.** `node scripts/world.mjs map worlds/mine.json --out map.png`
4. **Photograph it** and open every picture. Views are found from the world itself, so they survive any change.
   `node scripts/shoot.mjs --art ART/ready --three ART/web/node_modules/three --world mine --out shots`
5. **Try a change before saving it.** `check`, `map`, `sweep` and `shoot` all accept `--set path=value`.
   `--set climate.rain=0.8 --set 'towns.harbour.at=[-560,250]'`
6. **Sweep seeds** before calling a rule done. `node scripts/world.mjs sweep worlds/mine.json --seeds 20`
   It runs four at a time. Use `--jobs 2` for 8 km worlds, which need more memory.

To walk around, run `node scripts/serve.mjs ART/ready ART/web/node_modules/three` and open the
address it prints with `viewer/index.html?world=mine`. Use WASD, Q and E, Shift to go faster, and drag to look.

## Fix the rule, not the result

- A thing is in the wrong place: tighten its `where`. Do not add an exception for one coordinate.
- A place looks empty: raise `perHa`, or add a second plant with a different `clump` scale.
- A place looks uniform: add a ground rule with `noise`, or lower `cover` in `clump` to open gaps.
- A check fails on some seeds: widen the soft edge of a `where` range before you change the seed.
- You need a landform no op makes: add one op in a script and name it in `scripts`. Keep it general, with settings.

To make a new biome, follow [the biome recipe](references/new-biome.md).

## Towns that change

A town has a plan and a population. The plan is fixed by the seed. The population decides which plots are built,
under construction or in ruins, so a building that stands never moves. Save only the population and the peak.
Call `growTown(world, id, people)` during play, then rebuild that town's meshes.

## Use it in another engine

`node scripts/world.mjs export worlds/mine.json --out PACK` writes 16-bit heights, one mask per ground surface, masks
for bare rock, talus, water flow, wear, deposit, wetness and biomes, and every placement, road, river and building plot
in metres. [The pack format](references/pack.md) lists each file.

For a large streamed world add `--tiles 1024 --tile-cell 1`. Rivers, climate, places and roads are solved once for the
whole map, then each tile gets its own heights, masks, paint and placements. `--only 6_5,7_5` builds just those tiles,
and they match a full run exactly. The files in `src/` are plain JavaScript with no
packages.

Two renderers are included. The Three.js viewer is quick and uses only CC0 art. [The Unreal 5.9 renderer](unreal/README.md)
is for quality. It dresses the same pack with scanned cliffs, forest and light, and its
[Fab guide](unreal/kit/FAB.md) lists what to download. To run a world with live time, weather and towns, see
[Omnigei](references/omnigei.md). For worlds past 16 km, other Unreal workflows and the Unity and Godot adapters, use the
`vast-world-generation` skill.
