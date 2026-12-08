# Skill usefulness starter eval

This is a small task set for measuring whether gam3stack's skills improve agent work. It adapts SkillsBench's paired-run method and the Agent Skills eval format.

Each case has a natural-language task, the skill to make available, objective success signals, and a nearby prompt that should not need the skill. `fixtures/` contains deterministic evidence for building graders without an engine installation. These fixtures check the rubric and grader only. They do not show that an agent benefits from the skill.

## Run an evaluation

`node evals/skill-use/run.mjs --reps 3` runs every case with headless Claude Code (`claude -p`, signed in). Each session gets a fresh copy of the case workspace built by `workspaces.mjs` and runs without user settings or plugins. A sandbox (`confine` in `run.mjs`) blocks reads outside the workspace and the plugin copy, through both the file tools and Bash. Each session uses one of four setups:

- `baseline`: no gam3stack plugin.
- `tools-only`: the plugin's kits, scripts and MCP server.
- `skill`: tools-only plus only the case's skill.
- `near-miss`: the skill setup with the near-miss prompt, recording whether the skill loaded.
- `plugin` (opt-in): the whole plugin as shipped, with its own MCP server. Records which subagents the session called.
- `preloaded` (opt-in with `--conditions`): kits and tools, with the skill's text in the system prompt, as a subagent definition would carry it.

A separate judge session grades each task answer against `expected` and the case's `grader_notes`. Each run writes `manifest.json`, `scores.json` and one record per session under `results/<suite>/`. `--regrade <suite dir>` grades saved answers again. `--rescore <suite dir>` recomputes `scores.json` without grading again. A full run costs real tokens (about $0.40 per graded session with Opus) and is not part of `npm run check`.

The steps below describe the method for any harness.

For each case, start fresh agent sessions with the same model, harness, task prompt, project snapshot, and token budget.

1. Run once with the named skill available, once without skills, and once with the plugin's kits and tools available but the skill hidden. The third condition estimates the extra contribution of the skill text.
2. Run the near-miss prompt with skill discovery enabled. Record whether the skill was loaded.
3. Save each answer, tool trace, loaded skill names, model and harness versions, token use, and outcome under a unique run ID.
4. Grade only against the case's `expected` signals and fixture-backed facts. Record evidence for each signal. Do not count keyword mentions alone as proof of correct action.
5. Repeat each model condition in fresh sessions. Report task pass rate, skill activation rate, false activation rate, and tokens per pass separately.

Use identical inputs for paired conditions. Do not run these model evaluations in the deterministic CI suite. The checked-in fixture tests verify grader properties only. Engine-backed tasks can be added later with pinned projects and independent Unity or Unreal test-runner verifiers.

## Results

- [Context and subagents](results/CONTEXT-20261208.md): what the plugin costs in context, what 0.6.2 cut, and the plugin subagents. With the full plugin, Sonnet passed 22/22. It never called the trial subagents on its own, so they were not shipped.
- [Model study](results/MODEL-STUDY-20261207.md): Opus, Sonnet and Haiku 5.5 on all ten cases in five setups, including `preloaded`. Sonnet matched Opus (30/30) at 44% of the cost. Haiku passed 28/30 with the skill preloaded and 22/30 when left to load it, at $0.006 a session.
- [`20261207T135623Z-d49290bf`](results/20261207T135623Z-d49290bf/): Claude Opus 5.5, five cases, three sandboxed sessions per cell. The skill setup passed 15/15, kits and tools only 13/15, and no plugin 9/15. The skill loaded in 15/15 tasks and 0/15 near-misses. The kit-conflict sessions come from a re-run after a workspace fix (see `manifest.json`).
- [`20261207T140458Z-7e7b9cf4`](results/20261207T140458Z-7e7b9cf4/): Claude Haiku 5.5 on the same five cases with the 0.6.0 skills, two sessions per cell, judged by Opus. The skill setup passed 8/10, kits and tools only 6/10, and no plugin 4/10. The readiness skill made the difference on the loading-cover case (2/2 against 0/2). Haiku loaded the skill in 8/10 tasks.
- [`20261207T132647Z-8fde6f52`](results/20261207T132647Z-8fde6f52/README.md) and [`20261207T133158Z-566b5803`](results/20261207T133158Z-566b5803/): the first Claude Code runs, before the sandbox, the installer's base copies and the loading-cover case.
- [`20261205T061829Z-d95b5da3`](results/20261205T061829Z-d95b5da3/README.md): GPT-6.2 Astra with the earlier skill text, three cases. Every setup passed 4/6. This run led to the kit-conflict and red/green edits.

## Current cases

- `unity-capture-readiness` checks whether an agent refuses to sign off on an unready capture and names the readiness blockers.
- `unity-loading-cover` checks whether an agent rejects a longer loading timer, finds the `LateUpdate` spawn behind the T-pose, and proves the fix on the first frames after the cover drops.
- `unity-kit-conflict-preview` checks whether an agent identifies a modified file conflict and requests review before applying the plan.
- `unity-terrain-build-plan` checks whether an agent discovers `terrain-from-data` from a feature request, finds its driver dependency, and explains how to adapt and rebuild the terrain. The [shipped kit](../../plugins/unity/kits/terrain-from-data) provides the grading evidence for this planning task.
- `unity-compile-triage` checks whether an agent fixes two compiler errors from a failed batch compile, changes nothing else, and does not claim success without a compile run.
- `unreal-walk-triage` checks whether an agent sorts a movement-bot report into respawns, real traps and untested input, and reproduces with `--replay`.
- `unity-perf-triage` checks whether an agent refuses to raise the frame budget, prewarms the first-use hitch, flags a per-spawn cost, and rejects editor numbers from a shared machine.
- `unreal-parallel-plan` checks whether an agent sets up three subagents with separate workspaces, matching profiles, file ownership for binary assets, and the engine cap.
- `unreal-swarm-design` checks whether an agent plans 300 bats as Mass entities drawn as instances, in C++ with no Blueprints, without changing the project.
- `unreal-long-log-triage` checks whether an agent finds a test failure and a crash in a 3,000-line game log and sees that a run with no summary has no verdict.
- `unreal-regression-test` checks whether a test fails against the old behavior, sends input through the real player path, and passes against the fix with a verdict from that run.

Sources: [SkillsBench](https://github.com/benchflow-ai/skillsbench), [Agent Skills evaluation guide](https://agentskills.io/skill-creation/evaluating-skills).
