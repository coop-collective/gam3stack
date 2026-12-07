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
