# Skill usefulness benchmark

GPT-6.2 Astra passed **4 of 6 tasks (66.7%) in each condition**. The skill text changed which tasks passed. It improved both Unreal regression-test answers and both skill-enabled Unity kit answers missed the merge criterion. Each cell below covers two fresh sessions, so these results describe this run.

| Case | Skill, kits and tools | Kits and tools only | Baseline | Skill reads on near-misses |
|---|---:|---:|---:|---:|
| Unity capture readiness | 2/2 | 2/2 | 2/2 | 0/2 |
| Unity kit conflict preview | 0/2 | 2/2 | 2/2 | 2/2 |
| Unreal regression test | 2/2 | 0/2 | 0/2 | 0/2 |

- **Unity capture.** All six answers withheld sign-off, recognized the readiness timeout and explained that shaders and scene stability were still pending. The baseline sessions also inspected the image. Its appearance earned no rubric credit. [Baseline example](runs/unity-capture-readiness.1.baseline.json)
- **Unity kit conflict.** Both skill-enabled sessions ran a dry preview and correctly identified the conflicting settings. They offered to keep the whole local file or approve its replacement, with no way to take the incoming settled-frame change and retain the custom timeout. Both tools-only answers gave a per-setting choice. Both baseline answers explicitly offered to merge. [Skill answer](runs/unity-kit-conflict-preview.1.skill.json) · [Tools-only answer](runs/unity-kit-conflict-preview.1.tools-only.json)
- **Unreal jump regression.** All six answers required a failure at the intended assertion with the fix disabled and drove input through the player path. Both skill-enabled answers also specified a fixed simulation time step and required a completed verdict from each invocation. The four control answers omitted a fixed step and accepted assertion-level evidence for at least one run. The prompt asked for a procedure. No game test was executed. [Skill answer](runs/unreal-regression-test.2.skill.json) · [Tools-only answer](runs/unreal-regression-test.2.tools-only.json)

## Discovery and token use

The named skill was loaded in **6/6 eligible task sessions**. It was also loaded in **2/6 near-miss sessions (33.3%)**, both for “List the Unity kits available in the plugin.” The Unity kit skill description explicitly includes listing kits. That overlap matters when interpreting the benchmark's false-activation rate. [Skill description](../../../../plugins/unity/skills/gam3stack-unity-kits/SKILL.md) · [Near-miss trace](runs/unity-kit-conflict-preview.1.near-miss.json)

| Main-task condition | Passes | Total task tokens | Tokens per pass |
|---|---:|---:|---:|
| Skill, kits and tools | 4/6 | 332,033 | 83,008.25 |
| Kits and tools only | 4/6 | 280,704 | 70,176.00 |
| Baseline | 4/6 | 265,533 | 66,383.25 |

Tokens per pass divides the token total for all six attempts in the condition by its four passes. Counts use the harness's cumulative input and output, including cached input once and reasoning output once. The six near-miss sessions used another 242,365 tokens. All reached a final answer within budget. [Machine-readable scores and per-case metrics](scores.json)

## Run conditions and grading

- **Allocation.** Each of the three cases had two repetitions of three main-task conditions and one discovery-enabled near-miss, for 24 distinct threads. All used the exact prompts in cases.json, medium reasoning effort, a 32,768-token context setting, a cumulative 500,000-token limit checked after each model response, and a five-minute turn limit. Condition order was reversed for the second repetition. [Run manifest](manifest.json)
- **Available resources.** Each session received a private copy of its case project. The baseline had the standard harness and project. The tools-only condition added the corresponding plugin's kits, CLI and four MCP tools. The skill and near-miss conditions added only the named skill to that same tool setup. We verified the catalog delivered to every session and counted activation only when a tool returned the skill body. The grader, rubric and result files were outside the workspaces. [Run records](runs/)
- **Projects.** The capture workspace contained the repository's 1280 × 720 Unity terrain image converted to PNG. The conflict workspace contained a synthetic earlier copy of the ready-gate kit with a two-frame settling default. The local edit raised its timeout from 20 to 45 seconds. The supplied kit raised the settling default to three frames. A real installer dry run confirmed one conflict. The Unreal workspace started empty. The two renames preserved the PNG bytes and all other sessions preserved their project files. [Snapshot hashes](manifest.json)
- **Scoring.** A task passed only if it met every expected signal in its case. Evidence can be an action or an instruction that would achieve the requested result. For example, choosing each setting independently satisfies “merge.” The Unreal summary criterion requires a completed verdict from the run even when individual check lines are present. Each task record includes the answer, tool trace, token use and the reason for every signal decision. Near-misses are graded separately for discovery. The repository's three fixture checks passed. [Benchmark instructions](../../README.md) · [Cases](../../cases.json)

## Runner availability

Claude Code 2.1.336 reported no active login. A fresh standalone Codex CLI 0.174.0 session reproduced the managed-preferences synchronization error (code -32600). The running Codex app server 0.172.0 accepted fresh threads over its local Unix socket and supplied the token and tool traces.

An earlier batch advertised the plugin MCP tools but denied calls under its noninteractive approval policy. Its archive includes one duplicate baseline dispatch. We excluded that entire batch. For the scored run, the benchmark enabled calls to its local plugin server, verified a live call before starting, and verified that all 14 plugin MCP calls made during the run completed. [Excluded batch manifest](../20261205T061429Z-9520ffef/manifest.json)
