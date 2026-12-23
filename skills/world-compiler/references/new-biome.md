# Make a biome

Look at reference photos of the real place first. Write down the ground, the tallest plants, what grows under them,
and what the gaps look like. Then fill in the four layers.

```json
{
  "ground": { "base": "leaf_litter", "rules": [ { "surface": "moss", "noise": { "scale": 22, "cover": 0.4 }, "amount": 0.75 } ] },
  "trees":  [ { "model": "broadleaf", "perHa": 120, "size": [1.9, 3.2], "spacing": 5.5, "crown": 2.2, "clump": { "scale": 70, "cover": 0.6 } } ],
  "rocks":  [ { "model": "rocks_mossy", "perHa": 22, "size": [0.5, 2] } ],
  "shrubs": [ { "model": "fern", "perHa": 1800, "size": [1, 2.3], "clump": { "scale": 15, "cover": 0.5 } } ],
  "cover":  [ { "model": "grass_dry", "perHa": 4200, "size": [0.9, 1.7], "clump": { "scale": 14, "cover": 0.6 } } ]
}
```

1. **Save it** as `presets/biomes/NAME.json` and name it in a world with a `where` and an `expect` share of the land.
2. **Mix tree sizes.** Use two or three tree rules, one of them young or low. One model at one size looks planted.
3. **Set `size` from real heights.** It multiplies the scan. `ART/ready/index.json` lists each scan's height. The oak
   and broadleaf scans are 3 to 5 m tall, so a mature tree needs a size near 2 to 3.
4. **Plant trees by `soil`.** Give each tree `"where": { "soil": [0.3, null, 0.2] }`, and `moisture` for thirsty ones.
   A `slope` limit instead makes trees line up along ledges.
5. **Clump at different scales.** Use 60 to 120 m for trees, 15 to 40 m for shrubs and 5 to 20 m for cover.
6. **Match the ground to the grass.** Grass stops near 78 m, so the base surface must carry the same colour beyond
   it. Set its `tint` in the world's `surfaces`.
7. **Give it a cliff.** End the ground rules with a `cliff` surface where `rock` is above about 0.34, and
   put gravel where `talus` is high. Limit moss and coloured soil to `soil` above 0.5, or they stain the rock. Both fields follow the shape of the land, so paint and ground agree.
8. **Recolour before you download.** `tint` multiplies leaf colour. The autumn wood is the lowland trees with a tint.
9. **Photograph** `biome:NAME` and compare it with the reference photos. Fix the largest difference first.

## Add a plant, rock or surface

Find it on [Poly Haven](https://polyhaven.com), add its asset ID to `art/art.json`, then run `fetch-art.mjs` and
`prepare-art.mjs` with `--only NAME`. `lods` gives the triangles for each distance. Small plants that ship as one
clump need `patch` to spread them over a square metre. Check new models at `viewer/gallery.html?models=NAME`.

Keep triangle targets close to a similar entry. Dense leaf scans can exceed them, so read `tris` in `index.json`.

Fab and Unity Asset Store art needs an account, and store licences usually forbid sharing the files. Keep such art in
a private art folder with its own `index.json`, and keep it out of the repository.
