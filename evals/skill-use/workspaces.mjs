// Builds the starting project for each case in a fresh directory. Every session gets its own copy.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { planInstall, applyPlan } from '../../plugins/unity/scripts/lib/kits.mjs';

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
  // ready-gate installed from an older kit whose default was settledFrames = 2; the user then raised the timeout
  // to 45 s. The shipped kit now defaults to 3 frames, so a dry run reports exactly one conflict.
  'unity-kit-conflict'(dir) {
    unityProject(dir);
    const kitsDir = path.join(repo, 'plugins/unity/kits');
    const file = 'Assets/Gam3/Runtime/Gam3ReadyGate.cs';
    const plan = planInstall({ kitsDir, name: 'ready-gate', project: dir });
    const gate = plan.writes.find((w) => w.path === file);
    gate.text = gate.text.replace('public int settledFrames = 3;', 'public int settledFrames = 2;');
    plan.requires_missing = [];
    applyPlan(plan);
    const edited = fs.readFileSync(path.join(dir, file), 'utf8').replace('public float timeoutSeconds = 20f;', 'public float timeoutSeconds = 45f;');
    fs.writeFileSync(path.join(dir, file), edited);
    const check = planInstall({ kitsDir, name: 'ready-gate', project: dir });
    if (check.conflicts.length !== 1) throw new Error(`conflict workspace: expected 1 conflict, got ${check.conflicts.length}`);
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
