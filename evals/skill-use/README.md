# Skill usefulness starter eval

This is a small task set for measuring whether gam3stack's skills improve agent work. It adapts SkillsBench's paired-run method and the Agent Skills eval format.

Each case has a natural-language task, the skill to make available, objective success signals, and a nearby prompt that should not need the skill. `fixtures/` contains deterministic evidence for building graders without an engine installation. These fixtures check the rubric and grader only. They do not show that an agent benefits from the skill.

## Run an evaluation

`node evals/skill-use/run.mjs --reps 3` runs every case with headless Claude Code (`claude -p`, signed in). Each session gets a fresh copy of the case workspace built by `workspaces.mjs`, no user settings or plugins, and one of four setups:

- `baseline`: no gam3stack plugin.
- `tools-only`: the plugin's kits, scripts and MCP server.
- `skill`: tools-only plus only the case's skill.
- `near-miss`: the skill setup with the near-miss prompt, recording whether the skill loaded.

A separate judge session grades each task answer against `expected` and the case's `grader_notes`. Each run writes `manifest.json`, `scores.json` and one record per session under `results/<suite>/`. `--regrade <suite dir>` re-scores saved answers. A full run costs real tokens (about $0.40 per graded session with Opus) and is not part of `npm run check`.

The steps below describe the method for any harness.

For each case, start fresh agent sessions with the same model, harness, task prompt, project snapshot, and token budget.

1. Run once with the named skill available, once without skills, and once with the plugin's kits and tools available but the skill hidden. The third condition estimates the extra contribution of the skill text.
2. Run the near-miss prompt with skill discovery enabled. Record whether the skill was loaded.
3. Save each answer, tool trace, loaded skill names, model and harness versions, token use, and outcome under a unique run ID.
4. Grade only against the case's `expected` signals and fixture-backed facts. Record evidence for each signal. Do not count keyword mentions alone as proof of correct action.
5. Repeat each model condition in fresh sessions. Report task pass rate, skill activation rate, false activation rate, and tokens per pass separately.

Use identical inputs for paired conditions. Do not run these model evaluations in the deterministic CI suite. The checked-in fixture tests verify grader properties only. Engine-backed tasks can be added later with pinned projects and independent Unity or Unreal test-runner verifiers.

## Results

- [`20261207T132647Z-8fde6f52`](results/20261207T132647Z-8fde6f52/README.md): Claude Opus 5.5 with the current skills, all four cases, three sessions per cell. The skill setup passed 12/12 and the other two setups passed 6/12 each. There were no false activations.
- [`20261207T133158Z-566b5803`](results/20261207T133158Z-566b5803/): a re-run of the kit-conflict case after the lock-hash note was added to `gam3stack-unity-kits`. It passed 3/3.
- [`20261205T061829Z-d95b5da3`](results/20261205T061829Z-d95b5da3/README.md): GPT-6.2 Astra with the earlier skill text, three cases. It passed 4/6 in every setup and led to the current kit-conflict and red/green edits.

## Current cases

- `unity-capture-readiness` checks whether an agent refuses to sign off on an unready capture and names the readiness blockers.
- `unity-kit-conflict-preview` checks whether an agent identifies a modified file conflict and requests review before applying the plan.
- `unity-terrain-build-plan` checks whether an agent discovers `terrain-from-data` from a feature request, finds its driver dependency, and explains how to adapt and rebuild the terrain. The [shipped kit](../../plugins/unity/kits/terrain-from-data) provides the grading evidence for this planning task.
- `unreal-regression-test` checks whether a test fails against the old behavior, sends input through the real player path, and passes against the fix with a verdict from that run.

Sources: [SkillsBench](https://github.com/benchflow-ai/skillsbench), [Agent Skills evaluation guide](https://agentskills.io/skill-creation/evaluating-skills).
