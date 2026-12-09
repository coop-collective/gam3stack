# Particle overdraw

Translucent particles can shade overlapping pixels many times. Test the composition the player sees, including
the closest allowed camera and the number of overlapping effects the game can produce.

1. Make a repeatable room or `perf-pass` play run with the suspect emitter and a C++ toggle for that emitter.
   Save any fixture map with One File Per Actor. For a Mass crowd, trigger effects through the game's own
   presentation path.
   Give both runs the same map, camera, effect positions, gameplay seed, activation schedule, and warm-up.
   Use a fixed emitter seed where the system supports one. Run on the target GPU at the same renderer,
   resolution, screen percentage and scalability settings. Stabilize dynamic resolution for this comparison.
2. Measure an emitter-off baseline and an emitter-on variant. For a burst, record the GPU frame time during
   the named burst window and the first-use spike separately from steady repeated use. For a persistent effect,
   compare warmed p50 and p99 frame times and GPU times over the same interval. Keep the number of frames and
   the target frame budget beside the results.
3. Open Unreal Insights with GPU events or capture an equivalent GPU profile on the target. Inspect the
   translucency passes for the tagged interval. Inspect Niagara simulation and draw counts separately.
   High CPU simulation cost can coexist with high pixel cost. [Epic's Niagara profiling guide](https://dev.epicgames.com/documentation/en-us/unreal-engine/measuring-performance-in-niagara)
4. In a separate rendered diagnostic pass, inspect **Shader Complexity** and **Quad Overdraw** from the same
   camera when the renderer supports those view modes. For masked effects, include the card edges and any
   large invisible coverage. Use matching gameplay captures to see whether transparency still reads.
   Record which heatmap came from which view mode. [Niagara viewport display modes](https://dev.epicgames.com/documentation/unreal-engine/editor-ui-reference-for-niagara-effects-in-unreal-engine)
5. Change one control per comparison. Try smaller projected bounds, less overlap, a tighter sprite mask,
   distance-based spawning, or a cheaper material path. Re-run on the same device. Keep the original attack
   telegraph, silhouette, and impact readability in view when making the final call.

Record engine and renderer, device and driver, map and route, effect count, viewport size, warmed window, and
results for both variants. A color heatmap locates possible overdraw. A GPU timing result shows the cost on
that device. If the GPU timing is unavailable, record the CPU and frame results and leave the GPU claim open.
