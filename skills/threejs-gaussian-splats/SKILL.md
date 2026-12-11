---
name: threejs-gaussian-splats
description: Build and measure close-up and moving Gaussian splats in Three.js. Use when adding an interactive splat prop or avatar, binding splats to a skeleton, or streaming a large splat scene with Spark.
---

# Gaussian splats in Three.js

Use the existing scene, renderer and controls. Check the renderer before adopting a library. Spark's documented
integration uses `WebGLRenderer`, a `SparkRenderer` in the scene and `SplatMesh` nodes. Pin Spark and compatible
Three.js versions. In a WebGPU-only application, assess a compatible renderer or a deliberate WebGL path.
[Spark renderer](https://sparkjs.dev/docs/spark-renderer/) · [SplatMesh](https://sparkjs.dev/docs/splat-mesh/)

## Start with a moving prop you can inspect closely

1. Load one small local-space splat with a known pivot and its associated GLB mesh or simplified collider.
   Check unit scale, axes, bounds and the asset's supported near camera distance. Animate the `SplatMesh` or
   its parent beside the matching collision mesh. When rendering on demand, let `onDirty` schedule frames for
   sorting and paging to finish, and request a frame whenever an application transform changes.
   [Spark on-demand rendering](https://sparkjs.dev/docs/on-demand-rendering/)
2. For a bend or gesture, split a few rigid pieces first or use Spark's documented `SplatSkinning` with
   authored weights. For a procedural ripple or dissolve, look at object modifiers. Update parameters with the
   animation clock. With anisotropic scaling, use a path that carries covariance through the transform and
   confirm Spark's required options. On large assets, keep animation on the GPU or update a small bounded
   subset. Re-uploading the whole splat buffer every frame adds a separate bandwidth and CPU workload.
   [Spark system design](https://sparkjs.dev/docs/system-design/) · [SplatMesh options](https://sparkjs.dev/docs/splat-mesh/)
3. Orbit from a held-out view, pass an opaque occluder across the object, then fill the frame at the closest
   allowed distance. Look for floaters, clipping, cracks between parts and sort pops. Put crisp interacting
   surfaces on authored mesh where appropriate. Keep collision and picking on proxy geometry if the application
   needs predictable gameplay hits. Check that an optional depth proxy occludes the intended objects without
   cutting its own splats. [Mip-Splatting](https://arxiv.org/abs/2311.16493) ·
   [StopThePop](https://arxiv.org/abs/2402.00525)

## Scale the scene and measure the browser

- For many copies of one animated character, prototype full splats close to the camera and a shared
  directional animation atlas at distance. Keep both representations on the same animation phase and pivot.
  Use screen size to drive the handoff and test silhouette, occlusion and cadence through the transition.
  Ink Studio's Courier Bay demonstrates this pattern with an orbitable character, per-texel atlas depth and
  independent collision and shadow proxies. This is a reference design to implement and test in Three.js.
  [Ink Studio sprite reconstruction](https://github.com/siliconjungle/shapeshift-labs-ink-studio/blob/main/docs/sprite-reconstruction.md)
- Keep the animated hero's pose data and quality budget local to the asset. For a large static background,
  compare packed delivery with Spark's paged `.rad` LOD on the test device and network. Check coarse geometry
  becoming visible, finer data arriving and cell or page eviction on a return traversal.
  [Spark paged LOD](https://sparkjs.dev/docs/lod-getting-started/)
- Use the same resolution and DPR for the mesh comparator and splat candidate. Record time to usable first
  view, decoded and transferred bytes, p99 frame time and sort latency in a close orbit and a fast pan. Read GPU
  time only when a supported measurement is available. Test the low-end device at full-frame coverage with
  nearby animation and foreground objects. Give it a bounded splat count or a mesh proxy quality tier.
- Try one stylized inspectable prop or creature first. Apply Gemini-generated art to owned geometry or use a
  registered detail pass for eyes and other readable features. Use a rig or a shader for authored motion. Use
  a temporal format or explicit frame data when reproducing a filmed performance.
  [Ink Studio puppets](https://github.com/siliconjungle/shapeshift-labs-ink-studio#animation-and-puppets) ·
  [JungleSilicon's generated eye textures](https://x.com/JungleSilicon/status/2130555948204998889)
