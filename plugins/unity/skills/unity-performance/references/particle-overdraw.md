# Particle overdraw

Measure a repeatable burst and a sustained overlap on the target player and graphics API. Place the camera as
close as gameplay allows and use the number of effects the game can show at once.

1. Prepare a room with the effect, a fixed camera or replay route, and a switch to skip spawning the effect.
   Keep positions, activation schedule, render scale, render resolution, quality tier and graphics API fixed.
   Seed the particle simulation where supported, and let both variants complete the same warm-up.
2. Run the `perf-pass` scenario as a rendered player with the effect off and on. Compare p50 and p99 frame
   times and GPU time when available, using the same tagged interval and sample count. For bursts, report
   cold activation and repeated activation separately.
3. Use the Frame Debugger to locate the transparent draws and confirm which renderer and material passes ran.
   Inspect those passes in the GPU profiler or the target platform's GPU frame capture. CPU simulation and
   batching counters help explain frame time alongside the GPU results.
   [Unity Frame Debugger](https://docs.unity3d.com/6000.0/Documentation/Manual/FrameDebugger.html) ·
   [GPU Profiler support](https://docs.unity3d.com/6000.0/Documentation/Manual/ProfilerGPU.html)
4. Capture the same view with **Overdraw** in the pipeline's Rendering Debugger where supported. Inspect dense
   overlap and full-screen coverage at peak emission. Record the visual diagnostic separately from the GPU
   timing run. [URP Rendering Debugger](https://docs.unity3d.com/Packages/com.unity.render-pipelines.universal@17.0/manual/features/rendering-debugger-reference.html)
5. Change a single control, such as sprite footprint, overlap, lifetime, emission rate, distance scaling, or
   material cost. Repeat the A/B on the same target. Check that gameplay-critical effects still read against
   the background, especially near the camera and at the lowest supported quality.

Keep the device, pipeline and renderer settings, route, effect count, captures, and measured windows with the
results. On a target without available GPU counters, keep the frame result and record the missing GPU evidence.
