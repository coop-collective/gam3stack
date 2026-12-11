---
name: unity-gaussian-splats
description: Choose, build and measure close-up and moving Gaussian splats in Unity. Use when importing a splat prop or scan, attaching splats to a rig, building splat VFX, or testing occlusion and performance in a Unity Player.
---

# Gaussian splats in Unity

Start with one asset under the actual pipeline and graphics API. Pin the package revision and target Unity
version. Build and run a Player early. Desktop, mobile, WebGL and XR can require different sort backends or
pipeline integration. [UnitySplats platform and pipeline support](https://github.com/arloopa/UnitySplats)

## Pick the smallest motion path

- **Movable prop or rigid parts.** Use a compatible renderer such as the third-party UnitySplats for Unity 6.
  Put one renderer on the prop, or a few on joint-aligned parts, and animate their local transforms. Start with
  uniform scale. Keep the gameplay colliders, raycast targets and sockets on the native rig. With two overlapping
  renderers, test blending when the same parts cross in front of each other from both sides of the camera.
- **Bend, dissolve, reveal or burst.** Compare a small custom GPU/VFX path with the existing mesh or particle
  effect. Keijiro's SplatVFX provides an experimental Visual Effect Graph example. Check the chosen package's
  active render pipeline, sort behavior and target before using its approach in production.
  [SplatVFX](https://github.com/keijiro/SplatVFX)
- **Continuous character deformation.** Bind each Gaussian to a triangle frame or weighted bones in a stable
  rest pose. Send the pose palette to the renderer and update both centers and shapes before culling and sorting.
  Express the model-local covariance update as `Σ' = A Σ Aᵀ` for deformation gradient `A`. Keep view-dependent
  color in the space the renderer expects. Mesh binding requires a renderer that actually consumes the deformed
  buffers. In a custom compute path, `SkinnedMeshRenderer.GetVertexBuffer()` can supply the current skinned
  positions. SplattingAvatar demonstrates a mesh-bound approach with a research Unity implementation.
  [Unity GPU-skinned vertex buffer](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/SkinnedMeshRenderer.GetVertexBuffer.html) ·
  [SplattingAvatar paper](https://openaccess.thecvf.com/content/CVPR2024/html/Shao_SplattingAvatar_Realistic_Real-Time_Human_Avatars_with_Mesh-Embedded_Gaussian_Splatting_CVPR_2024_paper.html)

## Test from arm's length

1. Author or reconstruct the asset with views at its intended screen size, including the closest reachable
   view. Check a held-out near view, extreme poses, seams and close off-axis sweeps. Test the motion with a
   fixed camera and the orbit with a fixed pose. Put crisp eyes, labels or fast-moving edges on the rig's authored
   mesh where they work better. A static splat color can carry baked light. Check it under the lighting change the
   game permits.
2. Test an opaque hand, wall or prop crossing in front and behind. Confirm depth and compositing in the Frame
   Debugger or a GPU capture for the actual pipeline. Use a separate depth or shadow proxy only where it improves
   the result. Check that the proxy does not hide the splat surface. Keep collision and navigation in meshes
   or primitives with appropriate layers.
3. Wrap the moving asset in a prefab for a `perf-pass` room. Measure the first upload and steady rendering.
   Run a labelled play test in a Player for orbit, occlusion, animation and full-screen coverage. Compare with
   the same animated mesh or particle effect and record p99 frame time, GPU time, peak buffer memory and CPU
   sorting overhead as supported. Keep camera, active renderer count and light settings fixed.
   [Unity performance skill](../unity-performance/SKILL.md)

Try a companion with splat fur bound to an animated rig, while mesh eyes and mouth retain crisp edges and
colliders handle interaction. Compare the fur with authored cards in the same poses. Apply any Gemini-generated
details to fixed geometry and keep each detail registered to the surface as it animates. Use time-dependent
capture and playback when reproducing recorded motion is the project requirement.
[JungleSilicon's splat fur demo](https://x.com/JungleSilicon/status/2130546608068874648) ·
[Ink Studio puppets](https://github.com/siliconjungle/shapeshift-labs-ink-studio#animation-and-puppets)
