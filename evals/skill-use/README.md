# Skill usefulness starter eval

This is a small task set for measuring whether gam3stack's skills improve agent work. It adapts SkillsBench's paired-run method and the Agent Skills eval format.

Each case has a natural-language task, the skill to make available, objective success signals, and a nearby prompt that should not need the skill. `fixtures/` contains deterministic evidence for building graders without an engine installation. These fixtures check the rubric and grader only. They do not show that an agent benefits from the skill.

## Run an evaluation

For each case, start fresh agent sessions with the same model, harness, task prompt, project snapshot, and token budget.

1. Run once with the named skill available, once without skills, and once with the plugin's kits and tools available but the skill hidden. The third condition estimates the extra contribution of the skill text.
2. Run the near-miss prompt with skill discovery enabled. Record whether the skill was loaded.
3. Save each answer, tool trace, loaded skill names, model and harness versions, token use, and outcome under a unique run ID.
4. Grade only against the case's `expected` signals and fixture-backed facts. Record evidence for each signal. Do not count keyword mentions alone as proof of correct action.
5. Repeat each model condition in fresh sessions. Report task pass rate, skill activation rate, false activation rate, and tokens per pass separately.

Use identical inputs for paired conditions. Do not run these model evaluations in the deterministic CI suite. The checked-in fixture tests verify grader properties only. Engine-backed tasks can be added later with pinned projects and independent Unity or Unreal test-runner verifiers.

## Results

`results/20261205T061829Z-d95b5da3` is the only scored run. It used the skills at commit `af1bdf6`, before the kit-conflict and red/green edits to `gam3stack-unity-kits` and `unreal-game-tests`, and it ran three cases on GPT-6.2 Astra. It predates the `unity-terrain-build-plan` case and the current near-miss prompts. Re-run it before you draw conclusions about the current skills.

## Current cases

- `unity-capture-readiness` checks whether an agent refuses to sign off on an unready capture and names the readiness blockers.
- `unity-kit-conflict-preview` checks whether an agent identifies a modified file conflict and requests review before applying the plan.
- `unity-terrain-build-plan` checks whether an agent discovers `terrain-from-data` from a feature request, finds its driver dependency, and explains how to adapt and rebuild the terrain. The [shipped kit](../../plugins/unity/kits/terrain-from-data) provides the grading evidence for this planning task.
- `unreal-regression-test` checks whether a test fails against the old behavior, sends input through the real player path, and passes against the fix with a verdict from that run.

Sources: [SkillsBench](https://github.com/benchflow-ai/skillsbench), [Agent Skills evaluation guide](https://agentskills.io/skill-creation/evaluating-skills).
