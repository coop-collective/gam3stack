---
name: vast-world-generation
description: Generate and optimize detailed outdoor worlds with deterministic tiles and native engine tools. Use when an agent is building large terrain, biomes, forests, grass, world streaming or distant foliage in Unreal, Unity, Godot or Three.js.
---

# Generate a vast world in verifiable stages

Build one playable district before scaling its rules across the map. Use the engine's terrain, scatter and
rendering tools. Keep the shared recipe and evidence portable.

For Unreal projects, author generation and runtime logic in C++ with native PCG or instancing APIs. The path
uses no Blueprint assets, graphs, or gameplay dependencies. See the engine references for native integrations.

For a runnable layered scene, follow [the dense ravine workflow](references/dense-ravine.md). It generates
terrain and placements from C++ and connects the same pack to the four engine adapters.

1. **Write the world brief as data.** Record the seed, tile grid in metres, terrain and reference sources,
   water and access constraints, population targets by biome, ownership of generated content, and the target
   device and frame budget. Copy [the example recipe](assets/temperate-valley.json) and run
   `node scripts/world-plan.mjs YOUR_RECIPE.json > world-plan.json` from the skill directory. Use the planner's
   trees per forested hectare and camera-band estimates to calibrate local density and detail cost. The
   sample values are authored targets. Use local references or licensed source data for the intended biome.
2. **Generate four adjacent tiles.** Establish common elevation and drainage first, then grade paths and
   playable ground. Derive the same terrain and biome fields at shared edges from world coordinates. Sample
   neighboring cells for filters and minimum spacing. Only the tile owning the anchor emits each persistent
   placement. Keep IDs and variation stable when regenerating one tile or building the same tiles in reverse
   order. Read [the engine paths](references/engine-paths.md) for the native generation and profiling tools.
   Treat authored regions, stand proxies, woody cells and transient ground-cover patches as separate grid
   levels. Keep stand proxies available while finer cells generate, stream or unload.
3. **Compose real stand structure.** Place closed canopy, gaps, edges, and meadows as regions shaped by terrain,
   moisture and disturbance. Add species groups, age and crown-size variation, understory, deadwood, rocks and
   ground cover according to light and slope. Use materials, geometry and scans appropriate to the real camera
   scale. Measure canopy cover and stems in a known forested plot. Review an eye-level forest interior, a
   meadow edge, water or drainage if present, and a distant ridge. Adjust the layer causing the mismatch.
   If planted slopes still look bare from across the valley, hold the camera fixed and compare visible
   vegetation by distance alongside the terrain depth. This distinguishes missing stands from stands hidden
   behind nearer slopes. Repeat the view at the same height above ground when an edit changes terrain
   under the camera. Use `scripts/measure-ravine-depth.py` to compare the visible fine-terrain grade by
   distance before spending a render on a new landform.
4. **Carry the same cover across distance.** Keep nearby gameplay geometry, collision and high-detail grass
   within the active area. Thin middle-distance grass with a stable subset and carry its color and coverage
   in the far terrain material. Compare native tree LODs or HLODs with an impostor at matching apparent quality.
   Use stand proxies or canopy coverage for a distant ridge and retain a separate gameplay representation.
   In a ravine wider than 512 m, `--skyline-canopy` carries a lightweight canopy beyond the streamed hill meshes.
   Presence in generated data, GPU submission and live cell residency are three different counts to record.
5. **Replay and budget before expanding.** Walk out and back across tile edges and fly the same ridge route in
   a target build. Keep ready-gated captures and repeat the timings. Check frame-time tails, foliage and shadow
   GPU passes, generation and activation spikes, peak resident data, settling after unload and a return visit.
   Compare the same seed, route, device, quality and resolution. Scale by repeating the measured terrain and
   population rules over more cells, with bounded generation work and stable load and cleanup distances.

Keep the recipe, pilot manifest, native builder entry point, seam and count report, matched captures and runtime
profile together so another agent can regenerate and check one district without reauthoring the whole map.
