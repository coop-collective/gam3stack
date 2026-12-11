# Run the vast-world workflow

Use [Vast world generation](../skills/vast-world-generation/SKILL.md) as the agent's world-building skill.
Copy its folder into `.agents/skills/` for Codex or `.claude/skills/` for Claude Code. The engine-specific
tool paths travel with the skill. The repository includes a pilot exporter that reuses gam3stack's seeded
height generator.

```sh
node scripts/build-world-pilot.mjs skills/vast-world-generation/assets/temperate-valley.json /tmp/gam3-valley-pilot
```

Pass a new output directory. The exporter writes four adjacent 256 m square R16 height tiles with metadata.
It verifies all four shared edges before writing `world-plan.json`. The plan includes a common elevation
encoding, tile coordinates, biome population targets, camera distance bands and review shots. Read the
individual heightmap metadata for each tile's encoding range and axis order. This pilot exports terrain.
The engine pass authors drainage, terrain materials, biome masks, populated stands and the review route.
The existing Unreal and Unity terrain kits each import one tile at a time into their centered samples.
Use the lower-corner coordinates when assembling project tiles and prove the seams in the native build.

## Calibrate what the camera should see

Foliage Range's 207,466 trees average about **31 trees per hectare** over its whole 67.1 km² footprint.
Even its densest 128 m cell has about **131 trees per hectare**. That explains why a large number in the HUD
can still read as sparse woodland. A Pacific Northwest field study measured **373–386 live trees per hectare**
in its reference stands using a trunk diameter cutoff. Such results depend on forest type, stand age and the
inventory definition. Compare an equivalent forested plot and include canopy cover and depth from the
camera. [Regional stand study](https://esajournals.onlinelibrary.wiley.com/doi/10.1890/ES12-00175.1)

The example recipe assigns **320 trees per hectare in closed conifer** and **12 in meadow**. Those are
authored starting points that produce roughly 1.2 million nominal trees across the world using the recipe's
area shares. Camera-band counts are full horizontal annulus estimates within one named biome before culling
and occlusion. Stand proxies and terrain coverage carry distant vegetation without paying for each stem or
blade. Use the planner's numbers to compare candidate rules before generating native content.

## Review the native pilot

1. At a 1.7 m eye height, walk a stand with understory, gaps, varied trunk and crown sizes, ground litter
   and a meadow transition. Compare local stems per forested hectare and occupied canopy cover with the
   reference. Keep the same actual camera in the runtime evidence.
2. Cross both tile axes near the pilot center. Confirm height and mask continuity, unique placement ownership
   and collision. Rebuild the same tiles in reverse order and compare IDs and boundaries.
3. Fly past a ridge and repeat a return route after the near cells unload. Confirm distant canopy and grass
   color persist with the intended proxies and materials. Measure frame-time tails, GPU foliage and shadow
   passes, generation and upload spikes, and resident memory at the target quality.

[Engine tool paths](../skills/vast-world-generation/references/engine-paths.md) cover Unreal PCG and World
Partition, Unity Terrain, Godot MultiMesh and Three.js instance batches. Native generation and runtime
profiles depend on the project, assets and GPU. The portable export verifies the terrain and budget inputs.

The [hierarchical world plan](hierarchical-world-generation.md) covers stand residency, fine-cell boundaries
and the production handoff. Its [C++ probe](../evals/world-hierarchy/README.md) exercises placement and
coarse coverage independently of the engine.
