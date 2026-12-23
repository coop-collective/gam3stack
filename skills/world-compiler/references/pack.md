# Export packs

`export` writes one of two layouts, and `version` in `world.json` says which. A plain export is version 2: one set of
files for the whole world. With `--tiles` it is version 3: one folder per tile, for streamed worlds.

Units are metres, y is up, x points east and z south. Every grid is row-major with `k = j * samples + i`. Heights are
little-endian uint16 with `y = min + value / 65535 * (max - min)`, using `height` in `world.json`. Paint and masks are
one byte per sample, 0 to 255.

## Version 2: the whole world

A sample lies at `x = i * cell - size / 2` and `z = j * cell - size / 2`.

| File | Content |
|---|---|
| `height.r16` | Heights |
| `ground/NAME.r8` | Paint weight per surface, listed under `ground`. They add up to about 255 |
| `masks/NAME.r8` | Listed under `masks`, described below |
| `world.json` | `seed`, `size`, `cell`, `samples`, `height`, the lists below, and `placed` |

Version 1 packs have no `version`, `seed`, `cell` or `masks`.

## Version 3: tiles

`export WORLD.json --out PACK --tiles 1024 --tile-cell 1 --only 6_5,7_5`

| File | Content |
|---|---|
| `world.json` | `seed`, `size`, `height`, `tiles`, every `ground` and `masks` name, and the lists below. No `placed` |
| `tiles/I_J/height.r16` | Heights. All tiles share the one height range in `world.json` |
| `tiles/I_J/ground/NAME.r8`, `masks/NAME.r8` | As in version 2, for this tile |
| `tiles/I_J/tile.json` | `i`, `j`, `x`, `z`, `placed`, and the `ground` and `masks` that this tile has |

- `tiles` holds `size`, `cell`, `samples`, `across` (tiles per side) and `path`. Tile `I_J` starts at
  `x = I * size - world size / 2` and `z = J * size - world size / 2`.
- **Shared edges:** the last row and column of a tile equal the first of the next one, in every layer.
- **Missing layers are zero:** a layer that is empty in a tile has no file, and `tile.json` does not list it.
- **Placements belong to one tile.** Nothing is listed twice.
- **Any tile can be built alone.** `--only` gives the same bytes as a full run with the same config and seed. Each run
  first solves the whole-world plan, so build several tiles in one run when you can.
- The height range comes from the plan with room to spare, so it does not depend on which tiles were built.

## Masks

| Mask | Meaning |
|---|---|
| `rock` | Bare rock: steep faces and sharp crests. Never talus, roads or buildings |
| `beds` | Where that rock shows layers. Low on massive rock such as granite |
| `soil` | Soil depth. Trees follow it |
| `talus` | Loose rubble at the angle of repose |
| `flow` | How much water drains through, on a log scale |
| `wear` | Scoured edges and gullies |
| `deposit` | Where soil and gravel collect: rubble, hollows, river flats |
| `wetness` | Water, river banks, damp hollows and the splash zone |
| `biome_NAME` | Biome weight |

Place cliff meshes where `rock` is high and the slope passes about 50 degrees, layered ones where `beds` is high too.
Place boulders where `talus` is high.

## Lists in `world.json`

| Key | Content |
|---|---|
| `places` | `id`, `group`, `x`, `y`, `z` |
| `rivers`, `roads` | Lines of points with width and height |
| `towns` | `population`, `capacity`, `streets` and `plots` |
| `voxels` | Caves: `mesh`, `box` and `entrance`. The mesh itself is not exported |
| `placed` | Rows of `[model, x, y, z, size, turn, id]` for trees and rocks. In `tile.json` for version 3 |

Shrubs and grass are not listed, because there are too many. Scatter them from the ground paint and biome masks.
