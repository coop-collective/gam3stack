# GLSL Studies in gam3stack

This directory vendors a **curated subset** of [gokayfem/glsl-studies](https://github.com/gokayfem/glsl-studies)
(MIT License, Copyright (c) 2026 Gökay Aydoğan) so the Unity `terrain-from-data` kit and the Unreal
`world-landscape` kit can sample the studies' `height(vec2)` functions and write a heightmap.

Pinned upstream commit: `bda440a49f1601735a5247e66304b60281463c2d`

What is included, and why not the whole collection:

| File | Study | Why this one |
| --- | --- | --- |
| `studies/01_glacial_trough.glsl` | Alpine glacial valley | Large vertical range, hanging wall, a dramatic landscape |
| `studies/02_dune_sea.glsl` | Wind-sculpted dunes | Knife-edge crests; a good check that sharpening keeps ridges |
| `studies/04_clay_badlands.glsl` | Dendritic wash | Eroded game-scale badlands |
| `studies/21_chalk_coombes.glsl` | Chalk downs | Rolling playable ground with dry valleys |
| `studies/22_prairie_potholes.glsl` | Prairie kettles | Gentle till knolls, a size that fits the sample 256 m layouts |

The other ~300 studies (fur, fibres, volumes, sculpt modules, previews, …) are not copied. They do not
expose a height field that the terrain kits can sample. The original shaders remain the source of truth;
this tool evaluates only `height(vec2)` and the helpers it needs, in metres, +Y up.

The original LICENSE is in `LICENSE`. Hash helpers inside the shaders are David Hoskins, *Hash without
Sine* (MIT); see `THIRD_PARTY_NOTICES.md`. ACES tone-mapping in the full fragment shaders is unused here
(we never run `main()`).

Field and photographic credits for these five studies are recorded in upstream
[credit.md](https://github.com/gokayfem/glsl-studies/blob/main/credit.md).
