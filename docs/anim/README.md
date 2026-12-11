# README animations

The GIFs in [`../img/anim`](../img/anim) are drawn by these scripts, so they can be rebuilt and kept accurate
when a kit changes. Each scene in `scenes/` draws its frames with the shared style in `kit.py` (size, palette,
type, a deterministic seed) and encodes them with ffmpeg's two-pass palette.

```sh
python3 -m pip install pillow          # ffmpeg must be on PATH
python3 docs/anim/build.py              # every scene
python3 docs/anim/build.py ready_gate   # one scene
```

To add a demo, copy `scenes/_example.py`, keep the wrong-vs-right split, and quote only output lines and numbers
that the kits and docs state. Mark a made-up example value as one in the scene's docstring.

`toon_world_flight.webp` (the hero) and `vast_world_flight.gif` are real footage, not drawings. The hero was captured in Unity, one settled frame per camera stop, and assembled by `hero_webp.py` as an animated WebP, which keeps full colour at a fraction of a GIF's size. For the Three.js clip: `flight.mjs` flies a camera through a generated pack in
the Three.js preview (`skills/vast-world-generation/adapters/threejs`) in headless Chrome, waits for every
frame to finish streaming, and `flight_gif.py` assembles the frames. Its usage is at the top of each script.
The Unity capture script is `RavineFlight.cs` (editor script for a project with the `ravine-world` kit).
