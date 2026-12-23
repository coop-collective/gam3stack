<div align="center">

# gam3stack

**Give your coding agent eyes, hands and judgment inside a game engine.**<br>
Kits, skills and an MCP server for Unreal Engine 5 and Unity 6, plus engine-neutral world generation.<br>
MIT licensed. No account, no service, no telemetry.

[![Check](https://github.com/coop-collective/gam3stack/actions/workflows/check.yml/badge.svg)](https://github.com/coop-collective/gam3stack/actions/workflows/check.yml)
[![Latest release](https://img.shields.io/github/v/release/coop-collective/gam3stack)](https://github.com/coop-collective/gam3stack/releases)

<img src="docs/img/engines.svg" width="860" alt="Unreal Engine 5: 16 kits and 12 skills. Unity 6: 7 kits and 8 skills. Three.js: world preview and Gaussian splats. Godot: plugin coming soon.">

<img src="docs/img/anim/toon_world_flight.webp" width="800" alt="A glide over a generated toon fantasy world in Unity: rounded trees, terraced rock outcrops, meadows and forest to the horizon">

<sub>A world from the shared C++ generator, streamed by the Unity <code>ravine-world</code> kit with a stylized toon
palette. Every frame was captured once streaming had settled. The same seeded pack loads in Unreal, Godot and Three.js.</sub>

</div>

A coding agent can write game code, but it cannot see the game. gam3stack closes that loop. Your agent can
compile, run the real game unattended, take a screenshot once the level is actually ready, play the game
through its real input, measure where the frames go, and build levels and whole worlds from data. It also
knows the rules that are easy to skip when a game is built fast: never show a half-loaded world, never draw a
character in its T-pose, and never trust a test that has not failed first.

**Jump to:** [See the game](#see-the-game) · [Prove it works](#prove-it-works) · [Make it feel right](#make-it-feel-right) ·
[Make it fast](#make-it-fast) · [Create assets](#create-assets) · [Build worlds](#build-worlds) · [Work in parallel](#work-in-parallel) ·
[Kits](#kits) · [Skills](#skills)

## Quick start

You need **Node.js 20+** and an agent CLI. There is nothing to build and there are no dependencies.

```sh
# Claude Code
claude plugin marketplace add coop-collective/gam3stack
claude plugin install unreal@gam3stack     # and/or: unity@gam3stack

# Codex
codex plugin marketplace add coop-collective/gam3stack
codex plugin add unreal@gam3stack          # and/or: unity@gam3stack
```

Then open a session in your game project and ask for something:

```text
Set this Unreal project up for unattended builds and screenshots, then show me the main level from the game.
```

```text
Build a grassy plain with rolling hills, a dirt road and scattered rocks as a new level. Show me what it looks like.
```

```text
Players say the first second after loading looks broken. Find out why and prove the fix.
```

You do not need to name the kits. The skills tell the agent which kit fits, and every install is shown to you as
a plan before anything is written.

<details>
<summary><b>Cursor, Gemini CLI, Windsurf and other MCP agents</b></summary>

Each plugin is a local stdio MCP server with no dependencies. Clone the repository, then add the server:

```json
{
  "mcpServers": {
    "gam3stack-unreal": { "command": "node", "args": ["/path/to/gam3stack/plugins/unreal/scripts/gam3.mjs", "mcp"] }
  }
}
```

The same script is a command line: `node plugins/unreal/scripts/gam3.mjs doctor | kits | kit NAME | install NAME`.
</details>

## What it does

Each demo shows the failure you have seen on the left and what the skills and kits do about it on the right.
The scripts that draw them are in [`docs/anim`](docs/anim).

### See the game

<img src="docs/img/anim/build_loop.gif" width="800" alt="Left: an agent says done while an unrun compile shows error CS0103. Right: the agent compiles in batch mode, sees FAILED, fixes the line, gets GAM3UNITY ok and runs the tests.">

**The agent runs the game before it says done.** It compiles, runs the game unattended and reads one result line, at the cheapest profile that answers the question. A compile error stops the loop until it is fixed.<br><sub><a href="plugins/unity/kits/unity-driver/KIT.md"><code>unity-driver</code></a> · <a href="plugins/unreal/kits/ue-driver/KIT.md"><code>ue-driver</code></a> · <code>unity-batch-loop</code> · <code>unreal-editor-loop</code></sub>

<img src="docs/img/anim/ready_gate.gif" width="800" alt="Left: a screenshot catches blurry textures, a still-compiling rock and a T-posed character. Right: a loading cover waits while scene, player, camera, shaders, textures and settling tick off, then lifts on a complete scene.">

**Players never see a half-loaded world.** A loading cover stays up until named conditions are met, characters are never drawn before their first pose, and unattended screenshots wait on the same signal. A capture that never became ready fails with the reason.<br><sub><a href="plugins/unity/kits/ready-gate/KIT.md"><code>ready-gate</code></a> · <a href="plugins/unity/kits/shot-capture/KIT.md"><code>shot-capture</code></a> · <a href="plugins/unreal/kits/shot-director/KIT.md"><code>shot-director</code></a> · <code>unity-readiness</code> · <code>unreal-readiness</code></sub>

<img src="docs/img/anim/look_diagnostics.gif" width="800" alt="The three look.mjs checks: blink finds a crate missing from one frame of a burst, shimmer highlights crawling shadow edges under a still camera, compare shows a web build with lifted blacks.">

**Catch flicker, shimmer and washed-out builds in PNGs.** <code>look.mjs</code> checks a burst of frames for blinking, a still camera for shimmer, and one view on two renderers or platforms for lost contrast and lifted blacks.<br><sub><code>look.mjs</code> in <code>unity-driver</code> and <code>ue-driver</code></sub>

### Prove it works

<img src="docs/img/anim/deterministic_tests.gif" width="800" alt="Left: a test that sleeps and counts frames passes 5 of 6 runs locally and 2 of 6 on CI. Right: fixed time step, seed and ready signal pass 6 of 6 everywhere, and a new test fails on the old code first.">

**Tests give the same answer on every run.** One always-on rule: a fixed time step, fixed seeds and ready signals instead of sleeps. A new test counts only after it fails on the old code with <code>--expect-fail</code>.<br><sub><a href="plugins/unreal/kits/game-tests/KIT.md"><code>game-tests</code></a> · <code>unreal-game-tests</code> · <code>unity-deterministic-tests</code> · <code>unreal-deterministic-tests</code></sub>

<img src="docs/img/anim/walk_bot.gif" width="800" alt="Four seeded bot runs race across a level; seed 4 falls through a floor tile with no collision, is flagged, then replayed exactly at viewing speed with a saved picture.">

**A bot finds where the character gets stuck or falls.** A bot plays the pawn on a seed, hundreds of times faster than real time, flags stuck spots, falls and sliding, and replays each failure exactly with a picture of the incident. Fixtures check slopes, thin walls and jump boundaries through the mapped input.<br><sub><a href="plugins/unreal/kits/walk-bot/KIT.md"><code>walk-bot</code></a> · <a href="plugins/unreal/kits/movement-fixtures/KIT.md"><code>movement-fixtures</code></a> · <code>unreal-movement-qa</code></sub>

### Make it feel right

<img src="docs/img/anim/camera_motion.gif" width="800" alt="Left: a camera locked to the player jitters on every step. Right: the player moves inside a screen-space dead zone and the camera follows with damping.">

**A follow camera that does not shake on every step.** The target moves freely inside a screen-space dead zone; when it leaves, the camera catches up with damping measured in seconds, with optional look-ahead and shake.<br><sub><a href="plugins/unreal/kits/camera-motion/KIT.md"><code>camera-motion</code></a></sub>

<img src="docs/img/anim/online_play.gif" width="800" alt="Left: the client waits for the server and snaps back under latency. Right: the client predicts its own movement and reconciles smoothly when the server acknowledges.">

**Online play without rubber-banding.** The client moves the moment you press, rewinds to each server state and replays the inputs the server has not acknowledged yet. The skill covers prediction, reconciliation and cross-platform simulation checks for game-owned simulations. (Slowed down: one tick is 0.2 s here.)<br><sub><a href="plugins/unreal/skills/unreal-online-play/SKILL.md"><code>unreal-online-play</code></a></sub>

### Make it fast

<img src="docs/img/anim/perf_hitch.gif" width="800" alt="Left: a playtest frame-time strip spikes past the hitch line the first time an effect spawns. Right: the test room measures that subject cold then warm, then prewarming behind the loading cover removes the spike.">

**Find the hitch before players do.** Test rooms spawn each thing alone, cold and then warm, and name the hitch. A prewarm helper pays the first-use cost behind the loading cover. Fly-bys and the game playing itself split the rest of the frame budget by area and by label.<br><sub><a href="plugins/unity/kits/perf-pass/KIT.md"><code>perf-pass</code></a> · <code>unity-performance</code> · <code>unreal-performance</code></sub>

<img src="docs/img/anim/mass_swarm.gif" width="800" alt="Left: an Actor crowd moves in jerks and its frame time climbs past the 16.7 ms line. Right: the same crowd as Mass entities flows in two opposite streams with flat frame time.">

**Thousands of units without an Actor each.** Mass entities drawn as instances of a few meshes, with grid-based arrival and separation: 100,000 entities at 37 fps on the test machine.<br><sub><a href="plugins/unreal/kits/mass-swarm/KIT.md"><code>mass-swarm</code></a> · <a href="plugins/unreal/kits/crowd-steering/KIT.md"><code>crowd-steering</code></a> · <code>unreal-code-first</code></sub>

### Create assets

Ask your agent for a model or use a workflow command. Claude Code prefixes the command with the engine, for
example `/unity:styles` or `/unreal:animate`. Both plugins also accept the short names through their CLI.

| Command | Result |
| --- | --- |
| `/world` | A reusable prop set, one GLB layout and a reviewed playable scene |
| `/model` | Agent-authored [Bob](https://github.com/Bndrwe/bob) source, preview and GLB |
| `/concept` | One 2D concept |
| `/styles` | Faceted, painterly and realistic studies of the same subject |
| `/concept-to-3d` | One 2D concept followed by a Bob model |
| `/rig` | A Bob prop with one deforming chain, skinned and looped in Three.js |
| `/motion` | A five-second Seedance video reference |
| `/animate` | A video reference, pose sheet and agent-authored rigid-part animation embedded in a GLB |

Run these from the game project. Replace `<plugin>` with the path to the Unity or Unreal plugin.

```sh
node <plugin>/scripts/gam3.mjs assets list
node <plugin>/scripts/gam3.mjs assets setup-bob
node <plugin>/scripts/gam3.mjs assets setup-rig
node <plugin>/scripts/gam3.mjs assets default cheapest
node <plugin>/scripts/gam3.mjs /styles "Brass lantern" --out Art/Studies --tier seedream
node <plugin>/scripts/gam3.mjs /model "Brass lantern" --reference Art/Studies/reference-1.png --out Art/Lantern --apply
node <plugin>/scripts/gam3.mjs assets build Art/Lantern
```

The styles command above only shows a quote. Add `--apply` to purchase and save references, then point
`--reference` at the chosen file, including its actual extension. Use a new directory per run. The CLI prepares
the references and prints a handoff for the coding agent. The agent writes `model.pipe` and, for animation,
`motion.json` before the build step. Pass `--animated` to build the clip. See the
[agent instructions](plugins/unity/skills/unity-asset-workflows/SKILL.md) for the full sequence.

- Bob 0.1.9 runs directly on Linux x64 or with Docker on macOS. Setup verifies the pinned binary digest and
  caches it outside your game. Set `BOB_BIN` for an existing executable. An animation also needs ffmpeg.
- For flexible props, supply `model.pipe` and `rig.json` and use `assets build DIR --rig`. A minimal chain
  configuration looks like `{"root":[0,2,0],"step":[0.2,0,0],"joints":6,"fixed":["Pole"],"bend":"y","angle":12,"phase":0.94,"seconds":2}`.
  The bone root and step are in glTF coordinates. Model enough subdivisions along the moving surface.
  The weight profile is linear along a single straight chain. Use the target engine’s character tools for more complex rigs.
- Use `--quick` to export geometry without rendering a preview. An animated build saves a pristine `bind.glb`.
  Use `assets rekey DIR --rig` for a changed rig or `assets rekey DIR` for new rigid-part keyframes. If the
  geometry changes, run a fresh build. Add `"loop":true` to `motion.json` to check the seam on export.
- Direct models and local references need no media account. New images and video need a
  [media service you connect](#connect-an-image-or-video-service). The receipt records estimates and contains no
  tokens or media URLs.
- `cheapest` uses FLUX.1 Schnell at four steps.
  `seedream` selects Seedream 5.5 at 1K. `nano-banana` has variable token charges. Video defaults to 480p on
  cheapest or 720p otherwise. Override with `--resolution`. A saved default lives in `.gam3/asset-tier`.
- For an existing video use `/animate` with `--reference clip.mp4`. The sheet samples the first five seconds.
  The agent infers and keys the motion. Skeletal capture and retargeting require a separate rigging workflow.

#### Connect an image or video service

gam3stack does not include one. Set `GAM3_ASSET_ADAPTER` to the path of your own JavaScript module. The CLI runs
that file, so only point it at code you trust. Every export is optional.

```js
// Called with no body to list models, then once for each approved request.
export async function media(body) {
  if (!body) return [{ id: '@cf/black-forest-labs/flux-1-schnell', type: 'image', estimate: 0.0006 }];
  const { mime, bytes } = await callYourProvider(body.model, body.prompt);
  return { mime, bytes };
}
```

- Return the model IDs in [asset-plan.mjs](core/asset-plan.mjs) for the tiers you support. `estimate` is in USD. A video
  entry has `type: 'video'` and a `resolution` of `480p` or `720p`.
- Images can be PNG, JPEG or WebP and videos MP4 or WebM, up to 32 MiB. Requests are never retried.
- A host app can also export `world(action, args)` to run `world-prepare`, `world-edit` and `world-test` in its own
  editor, and `worldNotes` to add instructions to the world brief.
- Set `GAM3_FFMPEG` if ffmpeg is not on your path.

### Build a world in one change

Use `/unity:world` or `/unreal:world` with a brief. The agent plans a playable path and a small kit, assembles the layout, checks it in game and fixes issues within the same change. No image or video orders are part of the workflow. The standalone CLI supplies the tools and instructions. It needs a coding agent or level designer to write the sources and integrate the scene.

```sh
node <plugin>/scripts/gam3.mjs assets /world "Build a forest with a gate" --out Art/Forest --apply
# Author world.json and parts/pine/model.pipe in Art/Forest.
node <plugin>/scripts/gam3.mjs assets world-build Art/Forest
# Import world.glb, save the scene and play it before recording your own observations.
node <plugin>/scripts/gam3.mjs assets world-review Art/Forest --scene "$SCENE" --visual "$OBSERVATIONS" --playtest "$RESULTS"
```

The layout uses metres, glTF Y up, degrees around Y and a uniform scale. A minimal `world.json` looks like this.

```json
{
  "assets": ["pine"],
  "placements": [{"asset":"pine","at":[4,0,2]}, {"asset":"pine","at":[-4,0,6],"yaw":35,"scale":1.1}],
  "route": [[0,0],[0,8]]
}
```

Each standalone Bob source must describe closed, solid-colour static meshes. Keep terrain, player, physics and interactions in the game. Unchanged sources reuse the ignored `.world-cache`. Copies share glTF meshes. The builder checks the entire XZ route against expanded prop bounds with `clearance` defaulting to 0.55 m. Inspect the actual level for headroom, slopes and collisions. Each section allows 128 source IDs and 4,096 placements. The default `maxTriangles` is 500,000 with a hard limit of 2 million, and the GLB is capped at 32 MiB. Use streaming and engine-native foliage systems for very large scenes.

### Build worlds

<img src="docs/img/anim/world_from_data.gif" width="800" alt="The sample Gam3Layout.cs types in on the left; on the right the heights rise, the road is worn in, clearings are trodden, trees fill in and named markers appear.">

**A whole world from one config.** The [`world-compiler`](skills/world-compiler/SKILL.md) skill turns a JSON file and a seed into terrain, rivers, biomes, forests, roads and growing towns, with no hand placement. It checks the result, sweeps many seeds, and exports to a browser preview or Unreal 5.9.

**A level from one data file, rebuilt with one command.** Heights, roads, clearings, paint and markers come from one layout (`Gam3Layout.cs` in Unity, `layout.py` in Unreal), a GLSL height function or a seed. Change the data and rebuild. Unreal also scatters with PCG and lights the level, and saves generated levels one file per actor.<br><sub><a href="plugins/unreal/kits/world-landscape/KIT.md"><code>world-landscape</code></a> · <a href="plugins/unity/kits/terrain-from-data/KIT.md"><code>terrain-from-data</code></a> · <code>unreal-worlds</code> · <code>unity-worlds</code></sub>

| Unreal: `world-landscape`, captured from the game | Unity: `terrain-from-data`, captured in batch mode |
| --- | --- |
| ![A landscape with a dirt road and scattered placeholder meshes](docs/img/unreal-world-landscape.jpg) | ![A terrain with hills and a forked road](docs/img/unity-terrain-from-data.jpg) |

<img src="docs/img/anim/vast_world_tiers.gif" width="800" alt="A top-down camera crosses a large grid while rings of fine cells, medium proxies, horizon pages and skyline stands update around it.">

**A 16 km world, streamed in tiers.** The shared C++ generator writes one seeded pack: fine cells, medium proxies, 512 m horizon pages and a skyline. At 16 km that is 16,384 cells and 176.3 million fine placements, and Unreal, Unity, Godot and Three.js stream the same pack.<br><sub><a href="skills/vast-world-generation/SKILL.md"><code>vast-world-generation</code></a> · <a href="plugins/unity/kits/ravine-world/KIT.md"><code>ravine-world</code></a></sub>

<img src="docs/img/anim/vast_world_flight.gif" width="560" alt="A real capture of the Three.js preview flying 2.2 km up a forested creek toward distant ridges, with the preview's own cell and draw-call counters">

**The same pack, streamed live in the browser.** A real Three.js preview flight up the creek of the seed-42 16 km
pack. The counters are the preview's own numbers for each frame as cells and horizon pages stream in.<br><sub><a href="skills/vast-world-generation/adapters/threejs"><code>adapters/threejs</code></a> · <a href="docs/anim/flight.mjs"><code>docs/anim/flight.mjs</code></a></sub>

<img src="docs/img/anim/streaming_qa.gif" width="800" alt="A player walks a route across a World Partition grid while cells load ahead and unload behind; at waypoint 4 the cell has no floor and the run fails with arrival_collision.">

**Walk the streamed world and prove every cell loads.** Repeat World Partition routes and report cell churn, peak loaded cells and walkable ground at every waypoint. A waypoint with no floor fails the run with its reason.<br><sub><a href="plugins/unreal/kits/streaming-qa/KIT.md"><code>streaming-qa</code></a> · <a href="plugins/unreal/kits/walk-bot/KIT.md"><code>walk-bot</code></a></sub>

<img src="docs/img/anim/gaussian_splats.gif" width="800" alt="A splat limb bends at a joint. Left: moving only the splat centres leaves flat streaks and gaps at the bend. Right: each Gaussian turns and stretches with its bone.">

**Gaussian splats that hold up close and in motion.** Moving a splat with a rig means moving each Gaussian's shape with its bone, not only its centre. The skills for Three.js, Unity and Unreal then check a held-out close view, an occluder crossing both ways and the frame filled at the nearest distance.<br><sub><a href="skills/threejs-gaussian-splats/SKILL.md"><code>threejs-gaussian-splats</code></a> · <a href="plugins/unity/skills/unity-gaussian-splats/SKILL.md"><code>unity-gaussian-splats</code></a> · <a href="plugins/unreal/skills/unreal-gaussian-splats/SKILL.md"><code>unreal-gaussian-splats</code></a></sub>

One generated pack, dressed with different art. Unity stills from the `ravine-world` kit with a stylized toon
palette (meadows, dense grass and flowers) and a realistic forest palette, and the Three.js preview:

| Toon palette, Unity | Toon meadow at eye height, Unity |
| --- | --- |
| ![A golden-hour toon valley of rounded trees and open meadows under distant ridges](docs/img/toon-world-vista.jpg) | ![Dense toon grass and red flowers filling the ground in a meadow](docs/img/toon-meadow-ground.jpg) |
| **Realistic forest palette, Unity** | **Three.js preview** |
| ![A dense realistic beech forest on an upland slope](docs/img/unity-forest-upland.jpg) | ![A forested creek valley in the Three.js preview](docs/img/threejs-ravine-creek.jpg) |

<sub>The palettes are local Asset Store packs and are not part of gam3stack. Bring your own art: the kits map
any meshes and materials onto the pack's slots.</sub>

### Work in parallel

<img src="docs/img/anim/parallel_agents.gif" width="800" alt="Left: three agents in one checkout hit a project-open lock and overwrite each other. Right: each agent gets a copy-on-write workspace on its own branch, a fourth engine run waits for a slot, and the branches merge back.">

**Several agents, one machine, no collisions.** Copy-on-write copies of the whole project, each on its own branch (a 7.7 GB project cloned in 0.3 s on APFS), and a machine-wide cap on running engines.<br><sub><a href="plugins/unity/kits/local-envs/KIT.md"><code>local-envs</code></a> · <code>unity-parallel</code> · <code>unreal-parallel</code></sub>

<img src="docs/img/anim/kit_install.gif" width="800" alt="Left: copying a kit over silently resets an edited value. Right: the installer plans every file as identical, update, keep, merge or conflict and stops on the conflict before applying.">

**Kit updates never clobber your edits.** Every install is a plan first. An edited file is kept, merged three ways, or reported as a conflict, and never overwritten unless you say so.<br><sub>the installer · <code>gam3stack-unity-kits</code> · <code>gam3stack-unreal-kits</code></sub>

## Toolbox

**MCP tools and command line** (per engine): `<engine>_doctor` checks the project and engine, `<engine>_kits` lists
the kits, `<engine>_kit` reads one, and `<engine>_install` plans or applies an install. Claude Code also has the
`/unreal:doctor`, `/unreal:kit`, `/unreal:shot`, `/unity:doctor` and `/unity:kit` commands.

**Scripts the kits put in your project** under `Tools/gam3/`. They are plain Node, so you can run them yourself too:

| Script | What it does |
| --- | --- |
| `ue_build.mjs`, `ue_game.mjs`, `ue_python.mjs` | Compile C++, run the game unattended at a profile and check its log, run editor Python |
| `unity_run.mjs` | Batch-mode compile check, run a static method, EditMode and PlayMode tests |
| `ue_test.mjs` | Run game tests, with `--expect-fail` to prove a new test catches the bug |
| `ue_walk.mjs` | Drive and replay seeded movement routes |
| `ue_movement.mjs`, `ue_jump.mjs` | Check mapped movement input, collision, movement feel, and jump timing |
| `ue_streaming.mjs` | Check World Partition routes, cell churn, and ground collision |
| `ue_perf.mjs`, `unity_perf.mjs` | Test rooms, fly-bys and labelled play runs against a budget and a baseline |
| `compare_flybys.mjs` | Compare frame and GPU timings across matched Unreal fly-bys and repeated trials |
| `ue_editor.mjs`, `ue_mcp.mjs` | Keep one editor open and call any of its tools from the shell |
| `look.mjs` | `blink`, `shimmer` and `compare` over PNG frames from any source |
| `env.mjs`, `ue_env.mjs`, `unity_env.mjs` | Copy-on-write project copies for parallel agents |
| `glsl-studies/cli.mjs` | Generate a height grid from a GLSL terrain study or a procedural seed |

## How it works

**Inspect → plan → install → adapt → verify.** Kits are source code copied into your project. You own it and
can edit it. An install is a plan first: every file and what would happen to it. Nothing is written until the
plan is applied. The installer keeps a copy of each file as installed under `.gam3/base/`, so a later update
keeps your edits (`keep`), merges them with the kit's changes when they touch different lines (`merge`), and
stops on a real `conflict`. Copying files is only the start: the agent then adapts them to your project and runs
the kit's checks.

**Ready means ready.** A level that has started is not yet fit to look at. Shaders and textures are still
arriving, and characters have not been posed. `ready-gate` holds a cover until the level is ready, and every
unattended run counts its screenshot times from that same moment.

**Use the cheapest eyes that answer the question.** Each run takes a profile:

| Profile | What runs | Good for |
| --- | --- | --- |
| `blind` | No renderer, fixed time step | Does it compile, load and run? Logic, the log |
| `agent` | A small, cheap picture, fixed time step | Is it there, where, what shape? The first frame |
| `human` | Full quality, real time | Look, feel and speed: the sign-off |

With no renderer, 10 seconds of game time took 0.03 s in Unreal and 0.006 s in Unity on the test machine.

**Measure the game in parts.** A camera flying through a level measures the level, not the game. `perf-pass`
uses test rooms for first-use hitches, fly-bys for what each part of a level costs, and the game playing itself,
split by labels the game sets.

**One subagent, one workspace.** Agents that run the engine must not share a checkout. `local-envs` makes
copy-on-write copies of the project (a 7.7 GB project cloned in 0.3 s on APFS). `GAM3_MAX_ENGINES` (default 3)
queues engine starts across the machine.

**Code only.** Everything is text an agent can read, diff and review. The Unreal kits expose nothing to
Blueprints. The `unreal-code-first` skill keeps the game itself free of Blueprint assets and uses Mass entities for
anything there are many of.

**Tests must be deterministic.** Both plugins add this one rule to every session through a SessionStart hook that
reads one file, uses no network and writes nothing. In Codex, run `/hooks` once after installing to trust it.

## Kits

### Unreal Engine 5

| Kit | Gives the project |
| --- | --- |
| [`ue-driver`](plugins/unreal/kits/ue-driver/KIT.md) | Compile C++, run editor Python, run the game unattended at three profiles with its log checked; the engine cap |
| [`editor-bridge`](plugins/unreal/kits/editor-bridge/KIT.md) | One editor kept open and called from the shell through the engine's own MCP plugin |
| [`ready-gate`](plugins/unreal/kits/ready-gate/KIT.md) | Game code: a cover until the level is ready, no bind-pose characters, and the signal unattended runs wait on |
| [`shot-director`](plugins/unreal/kits/shot-director/KIT.md) | Screenshots from the real game at set times after it is ready, optionally through a fixed camera |
| [`game-tests`](plugins/unreal/kits/game-tests/KIT.md) | Scripted tests that play through the real input path and report pass or fail by name |
| [`perf-pass`](plugins/unreal/kits/perf-pass/KIT.md) | Test rooms, fly-bys and labelled play runs against a frame budget and a baseline; prewarm game code |
| [`walk-bot`](plugins/unreal/kits/walk-bot/KIT.md) | A bot that plays the pawn and reports stuck spots, falls, sliding, impossible speed and camera clipping |
| [`movement-fixtures`](plugins/unreal/kits/movement-fixtures/KIT.md) | Check slopes, thin walls, acceleration, braking, reversal, air control, and jump boundaries through mapped input |
| [`camera-motion`](plugins/unreal/kits/camera-motion/KIT.md) | A follow camera with a dead zone, damping, look-ahead, and shake |
| [`world-labels`](plugins/unreal/kits/world-labels/KIT.md) | Camera-facing nameplates and prompts with screen sizing, range, and optional line of sight |
| [`world-landscape`](plugins/unreal/kits/world-landscape/KIT.md) | Build Landscape, paint layers, scatter, and lighting from a layout, GLSL heights, or a seed. Saved maps use One File Per Actor |
| [`streaming-qa`](plugins/unreal/kits/streaming-qa/KIT.md) | Repeat World Partition routes and report cell churn, peak loaded cells, and walkable ground |
| [`mass-swarm`](plugins/unreal/kits/mass-swarm/KIT.md) | Thousands of Mass entities drawn as instances of a few meshes, with console commands to spawn and measure |
| [`crowd-steering`](plugins/unreal/kits/crowd-steering/KIT.md) | Grid-based arrival and separation for Mass entities, with separate steering and instance-update profiling |
| [`ravine-world`](plugins/unreal/kits/ravine-world/KIT.md) | Stream a generated world pack with native C++, PCG and instancing: terrain, foliage tiers, horizon and skyline |
| [`local-envs`](plugins/unreal/kits/local-envs/KIT.md) | Optional: copy-on-write copies of the project for several agents on one machine |

### Unity 6

| Kit | Gives the project |
| --- | --- |
| [`unity-driver`](plugins/unity/kits/unity-driver/KIT.md) | Batch-mode compile check with the compiler errors, run a static method, EditMode and PlayMode tests, at three profiles |
| [`ready-gate`](plugins/unity/kits/ready-gate/KIT.md) | Game code: a loading cover until the scene is ready, and spawned characters never shown in their bind pose |
| [`shot-capture`](plugins/unity/kits/shot-capture/KIT.md) | Render a scene's camera to a PNG in batch mode, once the scene is ready |
| [`perf-pass`](plugins/unity/kits/perf-pass/KIT.md) | Test rooms, fly-bys and a self-playing run against a frame budget and a baseline; a prewarm helper |
| [`terrain-from-data`](plugins/unity/kits/terrain-from-data/KIT.md) | Build a Terrain from a layout, a GLSL height function, or a procedural seed |
| [`ravine-world`](plugins/unity/kits/ravine-world/KIT.md) | Stream a generated world pack with native Terrain, instanced foliage tiers, dense grass and flowers, horizon and skyline |
| [`local-envs`](plugins/unity/kits/local-envs/KIT.md) | Optional: copy-on-write copies of the project for several agents on one machine |

## Skills

Skills load when the task calls for them. They tell the agent how to work in the engine and which kit fits.

- **Unreal:** `unreal-editor-loop`, `unreal-readiness`, `unreal-game-tests`, `unreal-movement-qa`,
  `unreal-performance`, `unreal-worlds`, `unreal-code-first`, `unreal-online-play`, `unreal-parallel`,
  `unreal-deterministic-tests`, [Unreal Gaussian splats](plugins/unreal/skills/unreal-gaussian-splats/SKILL.md),
  `gam3stack-unreal-kits`
- **Unity:** `unity-batch-loop`, `unity-readiness`, `unity-performance`, `unity-worlds`, `unity-parallel`,
  `unity-deterministic-tests`, [Unity Gaussian splats](plugins/unity/skills/unity-gaussian-splats/SKILL.md),
  `gam3stack-unity-kits`
- **Three.js:** Copy the [standalone Gaussian splats skill](skills/threejs-gaussian-splats/SKILL.md) folder
  into your web project's `.agents/skills/` for Codex or `.claude/skills/` for Claude Code.
- **Unreal, Unity, Godot and Three.js:** Use [Vast world generation](skills/vast-world-generation/SKILL.md)
  to plan a detailed world, run the shared C++ generator and verify terrain and foliage in the target engine.

Recipes cover [Unreal jump timing](plugins/unreal/skills/unreal-game-tests/references/jump-timing.md),
[Unity jump timing](plugins/unity/skills/unity-deterministic-tests/references/jump-timing.md),
[hit stop and invincibility frames](plugins/unreal/skills/unreal-game-tests/references/combat-feedback.md),
and particle overdraw in [Unreal](plugins/unreal/skills/unreal-performance/references/particle-overdraw.md)
and [Unity](plugins/unity/skills/unity-performance/references/particle-overdraw.md). The
[Unreal tree-impostor pilot](plugins/unreal/skills/unreal-performance/references/foliage-impostors.md)
describes an A/B on the same forest and camera route. The
[native foliage benchmark](docs/foliage-benchmark.md) covers Unreal Impostor Baker, Nanite Foliage and Unity
SpeedTree baselines. The
[Gaussian splat pilot](plugins/unreal/skills/unreal-performance/references/gaussian-splat-pilot.md)
uses repeated fly-bys to evaluate a distant landmark against its mesh HLOD proxy.
The [headless render workloads](evals/render-workloads/README.md) compare foliage card coverage, moving splat
buffer sizes and close-up splat coverage before building a scene.
[Foliage Range](evals/large-world/README.md) flies through an 8.192 km world with grass tiers and up to 207,466
seeded trees. The standalone viewer measures the four tree and grass combinations from the same camera.
[The world pilot workflow](docs/vast-world-pilot.md) turns a biome recipe into terrain tiles with matching
edges, population targets and a camera-band budget. The [dense ravine pilot](skills/vast-world-generation/references/dense-ravine.md)
adds native Unreal C++ and PCG, Unity Terrain, a Godot C++ extension and a Three.js preview. All four load
the same seeded terrain and placement pack, with saved shots for comparing canopy, understory and rock cover.
Larger packs add 512 m horizon pages so distant ridges keep terrain and canopy while fine tiles stream.
The optional fractured-outcrop profile opens inland rock joints. Inset shelves add planting sites
partway down the exposed faces. The optional branching valleys expose more of the distant forest.
The highland profile adds taller ridges beyond the central ravine, with optional planted benches
on steep slopes. Regional strata concentrate escarpments into belts and leave broader forested
slopes between them.
The shared flight route checks terrain coverage as each engine streams between tiers.
The [ravine density evaluator](evals/ravine-density/README.md) measures slope, plant occupancy, and
estimated ground and canopy coverage from the pack data.

The [terrain recipes and support map](skills/vast-world-generation/references/engine-paths.md#choose-a-terrain-generation-recipe)
spell out the current plains, mountain, valley, trail and concept-art workflows, including which shapes are
planned and which already have a dense multi-engine exporter. The ravine art palette uses downloadable
[Poly Haven CC0 assets](https://polyhaven.com/license), with source credits in the [art preparation guide](skills/vast-world-generation/references/dense-ravine.md).

### Do the skills help? We measure it

`evals/skill-use` runs each task in fresh, sandboxed headless Claude Code sessions in three setups: the skill
with the plugin's kits and tools, the kits and tools without the skill, and no plugin. A separate judge grades
every answer against a fixed rubric. A near-miss prompt checks that the skill stays out of unrelated work.

Claude Opus 5.5, five cases, three sessions per cell:

| Case | Skill + kits | Kits only | No plugin |
| --- | :---: | :---: | :---: |
| Refuse to sign off on an unready capture | 3/3 | 3/3 | 3/3 |
| Fix a broken first second after loading | 3/3 | 3/3 | 3/3 |
| Resolve a kit update that hits your edits | **3/3** | 1/3 | 3/3 |
| Plan a regenerable terrain | **3/3** | 3/3 | 0/3 |
| Prove an Unreal regression test red, then green | **3/3** | 3/3 | 0/3 |
| **Total** | **15/15** | 13/15 | 9/15 |

The skill loaded in every task that needed it and in none of the 15 unrelated prompts. With the skill, the kits
were used for about the same cost as no plugin, and for less than the kits without the skill: on the Unreal test,
$0.42 against $0.75 for three sessions.

On Claude Haiku 5.5 the skills matter more: 8/10 with the skill, 6/10 with the kits only, and 4/10 with no plugin.
On the loading-screen case the readiness skill made the difference (2/2 against 0/2).

**Which model?** Across 450 sessions, Sonnet 5.5 matched Opus 5.5 on every case at 44% of the cost. Haiku 5.5
passed 28 of 30 when the skill was preloaded into its prompt. Details:
[model study](evals/skill-use/results/MODEL-STUDY-20261207.md) and
[context budget](evals/skill-use/results/CONTEXT-20261208.md).

Full transcripts and grading are in [`evals/skill-use/results`](evals/skill-use/results). Run it yourself with
`node evals/skill-use/run.mjs --reps 3`.

## What was tested

Each kit's `kit.json` has a `verified` entry saying which engine version and platform it was run on and what was
run. Read it before relying on a kit elsewhere. In short: kits were run on macOS (Apple silicon) with UE 5.9 and
Unity 6000.6 in small test projects. The Unreal ready gate, screenshots, performance room and movement bot were
also run in one real game. `mass-swarm` was compiled on Linux and macOS and measured on Linux. Windows code paths
exist but were not run. Shipping builds were not run. Measure your own timings.

The new Unreal gameplay kits compiled and linked against UE 5.9 on macOS. See each kit's manifest for its
standalone tests and any checks that still need an in-engine run. The seeded heightmap generator and adapters
were checked outside the editors. A rendered tree-impostor bake and GPU A/B are pending.

## Scope

gam3stack is tooling for the agent's working loop. It does not ship art, characters or gameplay systems, and it
does not replace knowing the engine. Kits that grow into gameplay features (cameras, combat, UI) are welcome if
they come from a working game and say what they were tested on.

## Develop

```sh
git clone https://github.com/coop-collective/gam3stack.git
cd gam3stack
npm run check                                   # sync check, validation, tests, eval fixtures
node core/glsl-studies/cli.mjs list             # GLSL terrain studies, no engine needed
node evals/skill-use/run.mjs --reps 1           # skill benchmark (headless Claude Code, costs tokens)
```

`core/` holds the kit installer, the command line, the MCP server, the core rules and the hook that prints them.
Each plugin carries a copy in `scripts/lib/`, `rules/` and `hooks/`, because agents install a plugin as its own
directory. After changing `core/`, run `npm run sync`.

**Contributing a kit:** take it from code that works in a real project, follow the [kit format](docs/KIT-SPEC.md),
state its limits in `KIT.md`, and fill `verified` with what you ran.

[Kit format](docs/KIT-SPEC.md) · [Changelog](https://github.com/coop-collective/gam3stack/releases) · [MIT license](LICENSE)
