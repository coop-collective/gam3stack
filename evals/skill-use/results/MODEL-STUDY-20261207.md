# Which model for which game-dev task: Opus, Sonnet and Haiku 5.5

Ten cases, five setups, three fresh sandboxed sessions per cell: 150 sessions per model, 450 in total. The skills
are the 0.6.1 skills. Every answer was graded by the same Claude Opus 5.5 judge. Costs are what Claude Code
reported for each session. Times are wall-clock time per session.

Runs: [Opus](20261207T142957Z-6bb1aba3/) · [Sonnet](20261207T142959Z-43c49681/) · [Haiku](20261207T143001Z-0a73b8d7/)

## Setups

| Setup | What the session had |
| --- | --- |
| `skill` | The plugin's kits and tools, and the case's skill for the model to load on its own |
| `preloaded` | The kits and tools, with the skill's text in the system prompt from the start (as a subagent definition would carry it) |
| `tools-only` | The kits and tools, no skill |
| `baseline` | No gam3stack plugin |

## Totals

| Model | Skill | Preloaded | Kits only | No plugin | $/session (skill) | s/session (skill) | Skill loaded on its own |
| --- | :---: | :---: | :---: | :---: | ---: | ---: | :---: |
| Opus 5.5 | **30/30** | **30/30** | 20/30 | 12/30 | $0.178 | 24 | 30/30 |
| Sonnet 5.5 | **30/30** | 29/30 | 16/30 | 9/30 | $0.079 | 16 | 30/30 |
| Haiku 5.5 | 22/30 | **28/30** | 11/30 | 7/30 | $0.006 | 20 | 16/30 |

## By case

| Case | Opus skill / pre / kits / none | Sonnet skill / pre / kits / none | Haiku skill / pre / kits / none |
| --- | :---: | :---: | :---: |
| Capture readiness verdict | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 |
| Loading-cover diagnosis | 3 / 3 / 3 / 3 | 3 / 3 / 1 / 0 | 3 / 3 / 0 / 0 |
| Kit update conflict | 3 / 3 / 0 / 3 | 3 / 2 / 2 / 3 | 1 / 3 / 2 / 3 |
| Terrain build plan | 3 / 3 / 3 / 0 | 3 / 3 / 3 / 0 | 3 / 3 / 3 / 0 |
| Unreal regression test procedure | 3 / 3 / 2 / 0 | 3 / 3 / 1 / 0 | 3 / 3 / 2 / 0 |
| Compile error fix | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 / 2 / 0 / 1 |
| Movement-bot report triage | 3 / 3 / 3 / 0 | 3 / 3 / 0 / 0 | 2 / 3 / 0 / 0 |
| Perf room report triage | 3 / 3 / 0 / 0 | 3 / 3 / 0 / 0 | 0 / 2 / 0 / 0 |
| Three-subagent plan | 3 / 3 / 0 / 0 | 3 / 3 / 0 / 0 | 3 / 3 / 0 / 0 |
| 300-entity swarm design | 3 / 3 / 3 / 0 | 3 / 3 / 3 / 0 | 3 / 3 / 1 / 0 |

## What this says

**Opus is not needed for these tasks.** Sonnet with the skill passed all 30, as Opus did, at 44% of the cost and in
two thirds of the time. No case separated the two. With the skill or preloaded, Opus had no failures at all.

**The skills carry the knowledge, not the model.** Without the plugin, every model failed the same cases: the
perf report, the bot report, the subagent plan, the test procedure and the terrain plan. With the skill, all three
passed most of them. Moving from Haiku to Opus without a skill (7 to 12 of 30) gains less than adding the skill
to Haiku (7 to 28).

**Haiku needs the skill handed to it.** Left to load skills itself, Haiku did so in 16 of 30 tasks and passed 22.
With the skill preloaded it passed 28 of 30, for $0.006 a session: 13 times cheaper than Sonnet and 30 times
cheaper than Opus. It was not faster: Haiku took about as long as Sonnet, with more tool calls (4.2 a session against 3.0 for
Sonnet and Opus).

**Where Haiku is still weak, even preloaded:**
- **Editing hygiene.** In every compile-fix session it failed, in every setup, its code fixes were right. The
  failure was always the same: it re-ran the compile and piped the output over `Logs/last-compile.txt` with
  `tee`. That file holds the last compile, so this is arguably harmless and the rubric is strict. It still shows
  that Haiku writes where it was not asked to.
- **Reports with several findings.** In one of three perf-report sessions it handled the first-use hitch and
  missed the second problem, a per-spawn cost the report marked `ok`.

**False triggers.** Opus and Sonnet loaded `unreal-code-first` for a spring-arm camera question. That is C++
gameplay code, which the skill covers, so it is a poor near-miss prompt rather than a false load. Sonnet loaded
`unity-performance` for "set the target frame rate to 60" in 2 of 3 sessions, because the description matches
"frame rate". Haiku loaded nothing on any near-miss.

## Recommendations

| Job | Model | Why |
| --- | --- | --- |
| Main agent working in the project | Sonnet 5.5 with the plugin | 30/30 here at less than half Opus's cost |
| Reading a result and giving a verdict: readiness lines, bot reports, test procedures | Haiku 5.5, skill preloaded | 3/3 on each of these, for under a cent |
| Planning from the kit catalog: terrain, swarm design, subagent split | Haiku 5.5, skill preloaded | 3/3 on each; give it read-only tools when it should only plan |
| Small code fixes | Haiku with the result checked, or Sonnet | Haiku's fixes were right in every session; it also overwrote a log file |
| Reports with several findings to rank | Sonnet | Haiku missed one of two findings in 1 of 3 sessions |
| Opus | Keep for work these cases do not cover | Long multi-step engine work, large refactors and novel design were not tested here |

**For gam3stack:** ship subagent definitions that carry their skill (preloaded) and run on Haiku for the
triage-style jobs, give the triage agents read-only tools, and narrow the `unity-performance` description so it
does not fire on a plain frame-rate setting.

## Limits

- Each case is one request in one session with a small project and no engine installed. Nothing was compiled or
  rendered. Long tasks with many engine runs were not tested, and that is where a stronger model may pay off.
- Three sessions per cell. A single flip changes a cell, so read the totals rather than single cells.
- One judge (Opus 5.5) graded all three models against fixed rubrics. Judge cost was about $21, and the agent
  sessions cost about $36.
