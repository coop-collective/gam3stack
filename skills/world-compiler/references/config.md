# World config

World files are JSON. `//` comments and trailing commas are allowed. Distances are metres, slopes are degrees and
densities are per hectare. The map centre is `[0, 0]`, `x` points east and `z` points south.

## `where`: the one rule format

Sites, biomes, ground paint, plants and caves all use it. Name a field and give `[low, high, softness]`. Use `null`
for an open end. Every field must fit, and softness is how far the edge fades.

```json
"where": { "slope": [null, 20], "moisture": [0.4, null, 0.1], "coast": [70, 170] }
```

| Field | Meaning |
|---|---|
| `height` | Metres above the sea |
| `slope` | Degrees |
| `moisture`, `temperature` | 0 to 1, from wind, rain shadow, rivers and height |
| `coast`, `river` | Metres to the sea or to river water |
| `flow` | 0 to 1, how much water drains through |
| `road` | Metres to the edge of a road |
| `street`, `built` | Metres to the planned streets and buildings of a town |
| `paved`, `lived` | Metres to the streets and buildings that stand today |
| `town` | Metres to a town's edge |
| `soil` | 0 to 1, how deep the soil is. Use it for trees: it follows the whole slope and not each ledge |
| `shade` | 0 to 1 under tree crowns. Available to ground paint, shrubs and cover |
| `rock`, `talus` | 0 to 1, bare rock and loose rubble |
| `wear`, `deposit` | 0 to 1, scoured edges and gullies, and ground where soil and gravel collect |

## Top level

| Key | Meaning |
|---|---|
| `seed`, `size`, `cell` | Whole number, 256 to 16384 m in steps of 16, and grid spacing. The default is 1 m up to 4 km, 2 m at 8 km and 4 m at 16 km. A whole build has at most 4096 cells across. Tiles can be finer |
| `terrain` | Height operations, run in order |
| `rock` | What the land is made of, by region, below |
| `rivers` | `count`, `width`, `depth`, `valley`, `minLength` |
| `climate` | `wind`, `rain`, `shadow`, `warmth`, `lapse`, `northSouth` |
| `towns`, `landmarks`, `roads`, `voxels` | Built places, below |
| `biomes` | Name to preset, with changes. See [new-biome.md](new-biome.md) |
| `surfaces` | Per ground surface `tint` and `tileM` |
| `ground` | Paint applied over every biome, in order |
| `light` | `sun`, `sky`, `exposure`, `haze`, and `grade` with `contrast` and `saturation` |
| `views` | Camera views for the buttons and `shoot.mjs` |
| `scripts` | Files that export extra `ops` |

`extends` loads a preset, and what you write next to it wins. `"+trees": [...]` adds to a preset's list instead of
replacing it, and `null` removes a key.

## Terrain operations

First say how high the land was pushed up, then let water, waves and weather cut it down. The usual order is
`island`, `noise` and `range` for the block, then `drainage`, `shore`, `talus`, `strata`. Every setting has a default,
so `{ "op": "drainage" }` is enough.

| Op | Settings |
|---|---|
| `island` | `radius`, `rise`, `floor`, `coast`, `scale`, `bluff` (extra height of the hard coast), `cliffs` (its share) |
| `range` | A mountain range or tableland: `at`, `length`, `width`, `angle`, `height`, `lean` (one flank steeper), `rough` (peaks and passes), `flat` (0 is a crest, 1 a tableland), `scale` |
| `drainage` | Rivers cut the block. `cut` (deeper, wider valleys), `fans` (gravel left in valley floors), `heads` (square metres before a gully starts, multiplied by the rock's own `heads`), `creep` and `soil` (smoothing where soil stays), `cells` and `steps` (grids from coarse to fine). How steep each face may stand comes from `rock` |
| `shore` | Waves. `cliffs` (share of hard coast), `reach` (metres eaten away), `beach` and `face` (degrees), `scale` |
| `talus` | Rubble below steep faces. `angle` (of repose), `amount`, `from` (degrees that shed rock) |
| `strata` | Ledges, joints and gullies at full detail, shaped by `rock`. `amount`, `fine`, `joints`, `gullies`, `from` (degrees) |
| `noise` | `type` (`fbm`, `ridged`, `billow`), `scale`, `amp`, `octaves`, `gain`, `warp`, `power`, `channel` |
| `terrace` | `step`, `sharp`, `amount`, `from` |
| `erode` | `drops`, `strength` |
| `settle` | `angle`, `rounds` |
| `smooth` | `radius`, `amount` |

With a `drainage` step the land is planned on a coarse grid of 2 m or more, at most 2048 cells across, and starts four
times coarser than that. Ledges, joints, rivers and roads are then cut at full detail in each window. An op sees the
coarse grid only, so do not put details smaller than about 10 m in one. `erode`, `settle` and `terrace` are the older, simpler
tools. Use `drainage` for mountains, because droplets leave even ribs.

`noise` and `terrace` accept `mask`: `{ "at": [x, z], "radius": r, "edge": e }` in fractions of half the map.
`noise` accepts `steep`: `[from, to]` in degrees, which limits it to slopes. Give two noises of the same type and
scale different `channel` names, or they will be identical.

An extra op is a function that edits the height grid:

```js
export const ops = {
  crater(world, { at = [0, 0], radius = 120, depth = 40 }) {
    const { grid, fields: { height } } = world;
    for (let k = 0; k < height.length; k++) {
      const d = Math.hypot(grid.x(k % grid.n) - at[0], grid.x(Math.floor(k / grid.n)) - at[1]) / radius;
      if (d < 1) height[k] -= depth * (1 - d * d);
    }
  },
};
```

## Rock

`rock` gives each part of the map its own character. `base` covers the land, and `regions` are painted over it in order.

```json
"rock": {
  "base": "hills",
  "types": { "wooded": { "like": "granite", "soil": 1, "scree": 36 } },
  "regions": [
    { "type": "wooded", "at": [-0.2, -0.2], "radius": 0.5 },
    { "type": "mesa", "at": [0.46, 0.14], "radius": 0.3, "rough": 0.5 },
    { "type": "folded", "scale": 900, "cover": 0.3 }
  ]
}
```

A region has a centre and radius (fractions of half the map, or metres), or `scale` and `cover` for scattered patches.

| Type | Look |
|---|---|
| `granite` | Massive walls and domes with joints, no beds |
| `alpine` | Sharp ridges with many gullies. A few steep beds |
| `folded` | Tilted, curved beds on about half the faces |
| `mesa` | Flat beds, cliffs and ledges |
| `hills` | Soft and round, under deep soil |

Set any of these in `types`, with `like` naming the type to start from: `show` (share of rock faces with beds),
`strength`, `cliff` and `scree` (steepest strong and weak slope), `joints`, `block` (metres between them), `gullies`,
`soil`, `heads`, and for beds `thickness`, `dip`, `facing`, `fold`, `contrast`. All of them also vary inside a region.

## Tune the land

- Mountains too low for their `height`: widen the `range`. Rock can only stand so steep, so width limits height.
- Every face stepped alike: use a rock with a lower `show`, or add a region of `granite` or `hills`.
- Too many small gullies: raise `heads` of that rock. Valleys too narrow: raise `cut`.
- Bare or green balance: `rock` starts near 36 degrees. Change `scree` and `soil` of that rock before you change the paint.

## Places

- **Towns:** `where` or a fixed `at`, `radius`, `population`, `style`, `square`, `block`, `maxSlope`, `apart`,
  `near` (`{ "id", "metres": [min, max] }`), and `mode`. A `dynamic` town shows building sites. `buildings` is the
  least number of plots the checker accepts.
- **Landmarks:** the same site rules, plus `"prefer": "high"`. Only a watchtower is modelled.
- **Roads:** `links` joins two places. `width`, `maxGrade` and `shoulder` apply to all, and `overrides` to one.
  Bridges appear where a road crosses a river.
- **Voxels:** a cave cut into a slope. `radius`, `length`, `chamber`, `roughness`, `cell`, `count`, `facing`,
  `frame` (rocks beside the mouth), and `mesh`, which is `smooth` or `cubic`.

## Views

`aerial`, `low`, `forest`, `meadow`, `scrub`, `shore`, `river`, `square`, `cave`, `inside`, any landmark's name,
`town:NAME`, `street:NAME` and `biome:NAME`. The names `forest`, `meadow` and `scrub` look for biomes whose names
contain `pine`, `lowland` and `scrub`. Use `biome:NAME` for any other.
