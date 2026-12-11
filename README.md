# gam3stack

**Give your coding agent eyes, hands and judgment inside a game engine.** Kits, skills and an MCP server for
Unreal Engine 5 and Unity 6. One plugin per engine. MIT licensed, no account, no service, no telemetry.

[![Check](https://github.com/coop-collective/gam3stack/actions/workflows/check.yml/badge.svg)](https://github.com/coop-collective/gam3stack/actions/workflows/check.yml)

A coding agent can write game code, but it cannot see the game. gam3stack closes that loop. Your agent can
compile, run the real game unattended, take a screenshot once the level is actually ready, play the game
through its real input, measure where the frames go, and build levels from data. It also knows the rules that
are easy to skip when a game is built fast: never show a half-loaded world, never draw a character in its
T-pose, and never trust a test that has not failed first.

| Unreal: `world-landscape`, captured from the game | Unity: `terrain-from-data`, captured in batch mode |
| --- | --- |
| ![A landscape with a dirt road and scattered placeholder meshes](docs/img/unreal-world-landscape.jpg) | ![A terrain with hills and a forked road](docs/img/unity-terrain-from-data.jpg) |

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

## Problems it solves

| You have seen this | gam3stack's answer | Where |
| --- | --- | --- |
| The agent says "done" but never ran the game | Compile, run the game unattended and read its log, at the cheapest profile that answers the question | `ue-driver`, `unity-driver` |
| A screenshot of a level that was still loading | Captures wait on a readiness signal, never a timer. A run that never became ready fails with the reason | `ready-gate`, `shot-director`, `shot-capture` |
| Blurry textures, pop-in or a T-pose in the first second | Game code that holds a loading cover until the world is ready and never draws a character before its first animation frame | `ready-gate` |
| A hitch the first time an effect or enemy appears | Test rooms that spawn each thing alone, cold and then warm, and name the hitch. A prewarm helper loads it behind the cover | `perf-pass` |
| "The test passes" but it would have passed before the fix too | Tests play through the real input path, must fail on the old code first, and count only with a verdict from that run | `game-tests`, `unreal-game-tests` skill |
| The character gets stuck, falls through the floor or slides | A bot plays the pawn on a seed hundreds of times faster than real time and replays each failure exactly, with pictures | `walk-bot` |
| A level that takes a day to block out by hand | Terrain, paint, scatter and lighting from one data file, rebuilt with one command. Heights can come from GLSL terrain studies | `world-landscape`, `terrain-from-data` |
| Thousands of units and an Actor for each | Mass entities drawn as batched instances: 100,000 entities at 37 fps on the test machine | `mass-swarm` |
| A build that boots but looks washed out, flickers or shimmers | `look.mjs` compares frames for blinking, shimmering and lifted blacks across platforms | `ue-driver`, `unity-driver` |
| Three agents fighting over one checkout | Copy-on-write copies of the whole project, each on its own branch, and a machine-wide cap on running engines | `local-envs` |
| Flaky tests | One always-on rule: tests are deterministic, with a fixed time step, fixed seeds and ready signals instead of sleeps | every session |
| Kit updates that clobber your edits | Every install is a plan first. An edited file is kept, merged three ways, or reported as a conflict, and never overwritten unless you say so | the installer |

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
| [`local-envs`](plugins/unreal/kits/local-envs/KIT.md) | Optional: copy-on-write copies of the project for several agents on one machine |

### Unity 6

| Kit | Gives the project |
| --- | --- |
| [`unity-driver`](plugins/unity/kits/unity-driver/KIT.md) | Batch-mode compile check with the compiler errors, run a static method, EditMode and PlayMode tests, at three profiles |
| [`ready-gate`](plugins/unity/kits/ready-gate/KIT.md) | Game code: a loading cover until the scene is ready, and spawned characters never shown in their bind pose |
| [`shot-capture`](plugins/unity/kits/shot-capture/KIT.md) | Render a scene's camera to a PNG in batch mode, once the scene is ready |
| [`perf-pass`](plugins/unity/kits/perf-pass/KIT.md) | Test rooms, fly-bys and a self-playing run against a frame budget and a baseline; a prewarm helper |
| [`terrain-from-data`](plugins/unity/kits/terrain-from-data/KIT.md) | Build a Terrain from a layout, a GLSL height function, or a procedural seed |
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
