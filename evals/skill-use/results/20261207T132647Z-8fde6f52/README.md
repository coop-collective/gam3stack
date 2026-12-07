# Skill-use benchmark: Claude Opus 5.5, current skills

Claude Code headless, `claude-opus-5-5` for both the agent and the judge, three fresh sessions per cell. The skills are the reworked `gam3stack-unity-kits` and `unreal-game-tests` (hashes in `manifest.json`).

| Case | Skill, kits and tools | Kits and tools only | No plugin | Skill loaded on task | Skill loaded on near-miss |
|---|---:|---:|---:|---:|---:|
| Unity capture readiness | 3/3 | 3/3 | 3/3 | 3/3 | 0/3 |
| Unity kit conflict preview | 3/3 | 0/3 | 3/3 | 3/3 | 0/3 |
| Unity terrain build plan | 3/3 | 3/3 | 0/3 | 3/3 | 0/3 |
| Unreal regression test | 3/3 | 0/3 | 0/3 | 3/3 | 0/3 |
| **Total** | **12/12** | 6/12 | 6/12 | 12/12 | 0/12 |

Task cost was $1.78 with the skill, $1.63 with kits and tools only, and $1.35 with no plugin. Tokens were 1.09M, 1.07M and 0.73M.

- **Kit conflict.** With the tools but no skill, every session skipped the diff and told the user the update changed nothing. The no-plugin sessions read the files directly and passed.
- **Terrain.** Without the plugin, every session wrote its own generator. With the kit catalog available, every session picked `terrain-from-data`, listed `unity-driver` and named `Gam3Layout.cs` and `Gam3.TerrainBuilder.Build`.
- **Unreal regression test.** Without the skill, sessions treated a fixed time step as optional and accepted PASS/FAIL lines without a completed summary verdict.
- **Capture readiness** passed in every setup. It does not tell the setups apart and needs a harder case.

## Follow-up: conflict attribution

In 2 of the 3 skill sessions above, the agent called the older kit default (`settledFrames = 2`) the user's edit. The lock keeps only hashes, so the diff cannot show who changed what. The skill now says so and asks the user which values they changed. The re-run [`20261207T133158Z-566b5803`](../20261207T133158Z-566b5803/) passed 3/3 with no near-miss activations, and all three answers asked instead of assuming.
