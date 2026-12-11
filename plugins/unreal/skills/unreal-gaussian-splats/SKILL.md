---
name: unreal-gaussian-splats
description: Choose, build and measure close-up and moving Gaussian splats in Unreal Engine. Use when importing splats, making a movable prop or creature, mixing splats with gameplay geometry, or piloting an animated Gaussian effect.
---

# Gaussian splats in Unreal

Start with one asset, the closest playable camera and one animation. An interactive prop, stylized face or shell of
fur around a rig is a different workload from a distant landmark. Use the [landmark pilot](../unreal-performance/references/gaussian-splat-pilot.md)
when the question is far scenery and mesh HLOD.

## Choose the motion the game needs

| Motion | First implementation |
| --- | --- |
| An entire prop moves, spins or is picked up | Import one binary Gaussian PLY or SPZ into the experimental Gaussian Splat plugin in UE 5.9. Move the placed visual using the gameplay prop's native transform. Use uniform scale for the first proof. |
| A head turns, a door opens or limbs move as separate pieces | Export a small number of local-space splat assets with known pivots. Drive the parts from the rig's pose. Check hard seams and depth sorting before adding more parts. |
| A body bends, breathes, breaks apart or reacts to touch | For a bounded effect, test Niagara's Gaussian Splat Reader and Splat Renderer with a fixed subset of points. For a continuously deforming character, bind splats to a mesh or bones and update centers and shapes on the GPU before sorting. Budget the renderer work as its own prototype. |
| A filmed performance changes shape or topology over time | Choose a capture and playback representation with explicit temporal data. A rig export or an animated spritesheet can suffice for authored motion. Prototype 4D capture only when the playback requires the recorded performance. |

The UE 5.9 plugin includes stock placement and Niagara modules. Epic's public Niagara example is for UEFN.
Confirm that the intended renderer and target RHI work in a packaged Unreal build before relying on them.
Keep gameplay in C++ or Mass as the project requires. Keep foliage in PCG/ISM. For a few hand-placed visuals,
use native placement and OFPA in World Partition. For a crowd, use one shared render path with per-entity pose
data. [Epic's splat technical reference](https://dev.epicgames.com/documentation/fortnite/gaussian-splats-technical-reference-in-uefn) ·
[Niagara splat example](https://dev.epicgames.com/documentation/fortnite/gaussian-splats-and-niagara-in-uefn) ·
[Mesh-bound Gaussians](https://arxiv.org/abs/2312.02069)

For a GPU-deformed effect, check the installed Niagara Gaussian Splat Writer in the engine source. The 5.9
writer's `SetBaseData` updates positions, rotations and scales while preserving color, opacity and spherical
harmonics. Give each animated Gaussian a stable index and use local bounds that enclose all legal poses.
Treat that path as experimental until the effect runs in the target build.

## Make the close-up hold

- Capture or author the asset at the angles and distances the camera will actually reach. Check a held-out close
  view from the side and under tilted framing. Fix floaters, stretched Gaussians and incomplete backs in the asset.
  Put high-frequency details such as eyes, labels and hard edges on authored surfaces or a denser registered patch.
- Use the rig's collision, sockets, nav and hit tests. Keep any depth or shadow proxy separate from collision and
  verify its contribution in the active pass. A proxy that writes depth in front of its own splats can punch holes.
  Test a hand or wall crossing the asset in both directions, then test it against other transparencies.
- Under deformation, transform the Gaussian center and covariance in the same space. With a local linear map
  `A`, use `Σ' = A Σ Aᵀ`, or carry a supported rotation-and-scale representation through a restricted transform.
  Check the rest pose, the joint seam and a fast extreme pose. Retain or deliberately rotate view-dependent color
  in the appropriate space. A color reconstructed from the source views can include the original lighting.
- Test a moving pose with a fixed camera and a fixed pose with a moving camera to isolate deformation and
  sorting. Then fill the frame at the nearest allowed distance. Check near-plane clipping,
  silhouette holes, sorting pops, focus, temporal ghosting and moving shadows. Profile GPU raster and sort time
  at the same screen coverage as the mesh alternative. Use a `perf-pass` room for first visibility and a marked
  play run for animation and occlusion. Set a per-platform limit on active splats based on GPU and memory results.
  [Mip-Splatting](https://arxiv.org/abs/2311.16493) · [StopThePop](https://arxiv.org/abs/2402.00525)

For a first prototype, make an inspectable prop that the player can pick up, rotate and squeeze. Drive a blink
or face atlas independently of the body deformation. Compare it with the same animated mesh using the same
art. Ink Studio shows tagged rig parts and continuous puppet deformation. Gemini can generate a face spritesheet
or refine a texture on owned geometry. Preserve camera poses when reconstructing it from multiple views.
[Ink Studio puppets](https://github.com/siliconjungle/shapeshift-labs-ink-studio#animation-and-puppets) ·
[JungleSilicon's pumpkin](https://x.com/JungleSilicon/status/2130877316083712046)
