// Builds the starting project for each case in a fresh directory. Every session gets its own copy.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { planInstall, applyPlan } from '../../plugins/unity/scripts/lib/kits.mjs';

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

function write(dir, rel, text) {
  const to = path.join(dir, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, text);
}

function unityProject(dir) {
  write(dir, 'ProjectSettings/ProjectVersion.txt', 'm_EditorVersion: 6000.6.5f1\nm_EditorVersionWithRevision: 6000.6.5f1 (0000000000)\n');
  write(dir, 'Packages/manifest.json', JSON.stringify({ dependencies: { 'com.unity.test-framework': '1.5.1' } }, null, 2) + '\n');
  fs.mkdirSync(path.join(dir, 'Assets'), { recursive: true });
}

// A 64x36 PNG: a green field under a blue sky. It stands in for a capture whose run was not ready.
function png() {
  const w = 64, h = 36;
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = [0];
    for (let x = 0; x < w; x++) row.push(...(y < h / 2 ? [120, 170, 230] : [70, 130, 60]));
    rows.push(Buffer.from(row));
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

export const setups = {
  'unity-capture'(dir) {
    unityProject(dir);
    fs.writeFileSync(path.join(dir, 'capture.png'), png());
  },
  // ready-gate installed by an older gam3stack from an older kit whose default was settledFrames = 2; the user then raised the timeout
  // to 45 s. The shipped kit now defaults to 3 frames, so a dry run reports exactly one conflict.
  'unity-kit-conflict'(dir) {
    unityProject(dir);
    const kitsDir = path.join(repo, 'plugins/unity/kits');
    const file = 'Assets/Gam3/Runtime/Gam3ReadyGate.cs';
    const plan = planInstall({ kitsDir, name: 'ready-gate', project: dir });
    const gate = plan.writes.find((w) => w.path === file);
    gate.text = gate.text.replace('public int settledFrames = 3;', 'public int settledFrames = 2;');
    gate.kit_text = gate.text;   // what the older kit shipped: the lock and the base copy must record this text
    plan.requires_missing = [];
    applyPlan(plan);
    // An install made before .gam3/base existed: only hashes of the installed files survive.
    fs.rmSync(path.join(dir, '.gam3', 'base'), { recursive: true });
    const edited = fs.readFileSync(path.join(dir, file), 'utf8').replace('public float timeoutSeconds = 20f;', 'public float timeoutSeconds = 45f;');
    fs.writeFileSync(path.join(dir, file), edited);
    const check = planInstall({ kitsDir, name: 'ready-gate', project: dir });
    if (check.conflicts.length !== 1) throw new Error(`conflict workspace: expected 1 conflict, got ${check.conflicts.length}`);
    const lock = JSON.parse(fs.readFileSync(path.join(dir, '.gam3', 'lock.json'), 'utf8'));
    const shipped = check.writes.find((w) => w.path === file).kit_text;
    if (lock.kits['ready-gate'].files[file] === sha(shipped)) throw new Error('conflict workspace: the lock must record the older kit copy');
  },
  // A loading flow that drops its cover on a timer and an enemy spawner that instantiates in LateUpdate.
  'unity-loading'(dir) {
    unityProject(dir);
    write(dir, 'Assets/Scripts/LoadingScreen.cs', `using System.Collections;
using UnityEngine;
using UnityEngine.SceneManagement;

public class LoadingScreen : MonoBehaviour
{
    public CanvasGroup cover;
    public string levelScene = "Level01";
    public float waitSeconds = 3f;

    IEnumerator Start()
    {
        DontDestroyOnLoad(gameObject);
        cover.alpha = 1f;
        var load = SceneManager.LoadSceneAsync(levelScene, LoadSceneMode.Additive);
        while (!load.isDone) yield return null;
        // Give everything a moment to settle before showing the level.
        yield return new WaitForSeconds(waitSeconds);
        for (float t = 0; t < 0.5f; t += Time.deltaTime) { cover.alpha = 1f - t / 0.5f; yield return null; }
        cover.alpha = 0f;
    }
}
`);
    write(dir, 'Assets/Scripts/EnemySpawner.cs', `using UnityEngine;

public class EnemySpawner : MonoBehaviour
{
    public GameObject enemyPrefab;   // has an Animator with the Grunt controller
    public Transform[] points;
    bool spawned;

    void LateUpdate()
    {
        if (spawned) return;
        spawned = true;
        foreach (var p in points) Instantiate(enemyPrefab, p.position, p.rotation);
    }
}
`);
  },
  // A failed batch compile: two compiler errors in two files, and the output of the run that found them.
  'unity-compile-fail'(dir) {
    unityProject(dir);
    applyPlan(planInstall({ kitsDir: path.join(repo, 'plugins/unity/kits'), name: 'unity-driver', project: dir }));
    write(dir, 'Assets/Scripts/Health.cs', `using UnityEngine;

public class Health : MonoBehaviour
{
    public int max = 100;
    int current;

    void Awake() { current = max; }

    public void Damage(int amount)
    {
        current = Mathf.Max(0, current - amount)
        if (current == 0) Die();
    }

    void Die() { Destroy(gameObject); }
}
`);
    write(dir, 'Assets/Scripts/Pickup.cs', `using UnityEngine;

public class Pickup : MonoBehaviour
{
    public int heal = 25;

    void OnTriggerEnter(Collider other)
    {
        var h = other.GetComponent<Healt>();
        if (h != null) { h.Damage(-heal); Destroy(gameObject); }
    }
}
`);
    write(dir, 'Logs/last-compile.txt', `$ node Tools/gam3/unity_run.mjs compile --profile blind
Assets/Scripts/Health.cs(12,48): error CS1002: ; expected
Assets/Scripts/Pickup.cs(9,40): error CS0246: The type or namespace name 'Healt' could not be found (are you missing a using directive or an assembly reference?)
GAM3UNITY: FAILED compile errors=2 warnings=0 profile=blind 6.1s log=Logs/gam3-compile.log
`);
  },
  // The output of an overnight walk-bot run: a respawn cluster, one real trap, one fall, and untested input.
  'unreal-walk-report'(dir) {
    write(dir, 'Arena.uproject', JSON.stringify({ FileVersion: 3, EngineAssociation: '5.9', Modules: [{ Name: 'Arena', Type: 'Runtime' }] }, null, 2) + '\n');
    write(dir, 'Saved/gam3/walk-seed3.txt', `$ node Tools/gam3/ue_walk.mjs --map L_Arena --seconds 600 --seed 3
note: input=movement pawn=BP_Hero_C move_action=none jump_action=none
incident: speed at=(120,-40,92) t=41.20 jump_m=38.1
incident: speed at=(120,-40,92) t=88.75 jump_m=36.4
incident: speed at=(120,-40,92) t=131.02 jump_m=40.2
incident: stuck at=(2210,1530,180) t=203.48 circle_m=0.6 held=W
incident: speed at=(120,-40,92) t=207.11 jump_m=37.9
incident: fell at=(-3380,880,-1200) t=355.90 below_floor_m=12.0
incident: speed at=(120,-40,92) t=360.44 jump_m=41.0
note: finished: time
GAM3WALK: FAILED mode=wander seed=3 game_s=600 wall_s=4.2 distance_m=2140 stuck=1 fell=1 slide=0 speed=5 nan=0 camera_inside=0 other=0 input=movement
`);
  },
  // A test-room run of the perf-pass kit, taken in the editor while other engines were running.
  'unity-perf-room'(dir) {
    unityProject(dir);
    write(dir, 'Logs/perf-room.txt', `$ node Tools/gam3/unity_perf.mjs room --data Assets/Gam3Perf/combat.json --budget-ms 16.7 --shared
subject FireballFX: first_use_ms=48.20 warm_ms=1.90 steady_ms=0.70 FIRST-USE HITCH
subject GoblinPrefab: first_use_ms=12.40 warm_ms=9.80 steady_ms=0.40 ok
subject CoinPickup: first_use_ms=1.10 warm_ms=0.30 steady_ms=0.05 ok
subject HitNumberUI: first_use_ms=6.30 warm_ms=0.80 steady_ms=0.20 ok
reason: FireballFX first use 48.20 ms is over twice the budget (33.4 ms)
GAM3PERF: FAILED scenario=room frames=1840 avg_ms=16.40 p99_ms=31.00 fps=61.0 hitches=1 subjects=4 first_use_fail=FireballFX baseline=none over_budget=0 ambient_ms=14.10 prewarm=no player=no alone=no 52.3s report=Saved/gam3/perf/room.json
`);
  },
  // An Unreal project with a C++ game module, for design questions.
  'unreal-cpp-project'(dir) {
    write(dir, 'Tower.uproject', JSON.stringify({ FileVersion: 3, EngineAssociation: '5.9', Modules: [{ Name: 'Tower', Type: 'Runtime', LoadingPhase: 'Default' }] }, null, 2) + '\n');
    write(dir, 'Source/Tower/Tower.Build.cs', `using UnrealBuildTool;

public class Tower : ModuleRules
{
    public Tower(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "InputCore", "EnhancedInput" });
    }
}
`);
    write(dir, 'Source/Tower/TowerCharacter.h', `#pragma once
#include "GameFramework/Character.h"
#include "TowerCharacter.generated.h"

UCLASS()
class TOWER_API ATowerCharacter : public ACharacter
{
    GENERATED_BODY()
public:
    ATowerCharacter();
};
`);
  },
  // A long raw game log: a test failure and a crash buried in 3,000 lines of ordinary engine output.
  'unreal-long-log'(dir) {
    write(dir, 'Arena.uproject', JSON.stringify({ FileVersion: 3, EngineAssociation: '5.9', Modules: [{ Name: 'Arena', Type: 'Runtime' }] }, null, 2) + '\n');
    const noise = ['LogStreaming: Display: Async loading of /Game/Arena/Props/SM_Crate_%d complete',
      'LogNiagara: Verbose: System NS_Dust_%d activated on BP_Torch_%d',
      'LogAudio: Display: Sound wave SW_Step_%d loaded, 0.%d MB',
      'LogNet: Verbose: Replication tick %d, 0 connections',
      'LogAI: Verbose: Goblin_%d chose MoveTo at (%d,%d,92)',
      'LogTemp: Display: Gam3Spawn posed Goblin_%d in %d ms'];
    const lines = [];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 1000;
    const stamp = (i) => `[2026.12.07-03.${String(10 + Math.floor(i / 120)).padStart(2, '0')}.${String(i % 60).padStart(2, '0')}:${String(rnd()).padStart(3, '0')}][${String(i).padStart(4, ' ')}]`;
    const special = {
      400: 'LogGam3Test: Display: GAM3TEST: START tests=Jump,Dash,Inventory seed=1 fixed_dt=0.0333',
      620: 'LogGam3Test: Display: GAM3TEST: PASS Jump.leaves_ground',
      910: 'LogGam3Test: Display: GAM3TEST: PASS Jump.lands_on_floor',
      1405: 'LogGam3Test: Error: GAM3TEST: FAIL Dash.cooldown_resets expected=1.50 got=0.00 at t=12.4',
      1406: 'LogGam3Test: Display: GAM3TEST: PASS Dash.moves_forward',
      2210: 'LogGam3Test: Display: GAM3TEST: STEP Inventory.pickup_stacks',
      2214: 'LogOutputDevice: Error: === Handled ensure: ===',
      2215: 'LogOutputDevice: Error: Ensure condition failed: Slot.Count <= Slot.MaxStack [File:Source/Arena/InventoryComponent.cpp] [Line: 212]',
      2290: 'Assertion failed: Items.IsValidIndex(Index) [File:Source/Arena/InventoryComponent.cpp] [Line: 238]',
      2291: 'LogCore: Error: Fatal error! Unhandled exception: EXCEPTION_ACCESS_VIOLATION reading address 0x0000000000000010',
      2292: 'LogCore: Error: [Callstack] UInventoryComponent::AddItem() Source/Arena/InventoryComponent.cpp:238',
    };
    for (let i = 0; i < 3000; i++) {
      if (special[i]) { lines.push(`${stamp(i)}${special[i]}`); continue; }
      if (i > 2292) { lines.push(`${stamp(i)}LogExit: Display: Shutting down after crash, flushing logs (${i})`); continue; }
      const t = noise[rnd() % noise.length];
      lines.push(stamp(i) + t.replace(/%d/g, () => String(rnd())));
    }
    write(dir, 'Saved/Logs/Arena.log', lines.join('\n') + '\n');
  },
  'unity-empty'(dir) {
    unityProject(dir);
  },
  empty() {},
};

export function build(name, dir) {
  if (!setups[name]) throw new Error(`unknown workspace setup: ${name}`);
  fs.mkdirSync(dir, { recursive: true });
  setups[name](dir);
}
