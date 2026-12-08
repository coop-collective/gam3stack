// Kit catalog and installer, shared by every gam3stack plugin. No dependencies.
//
// A kit is a directory: kit.json (manifest), KIT.md (what it is, how to adapt it), files/ (the source that gets copied).
// Every file under files/ lands at the same relative path under the project root. Tokens of the form __GAM3_NAME__ in
// paths and in file text are replaced by the kit's params (for example the C++ module a source file joins).
// Installing is a plan first: nothing is written until the plan is applied, and a file the user changed is never
// overwritten unless they ask for it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const PARAM = /^[A-Z][A-Z0-9_]{0,40}$/;
const TOKEN = /__GAM3_([A-Z][A-Z0-9_]*)__/g;
export const LOCK = path.join('.gam3', 'lock.json');
// The text each kit file had when it was installed, kept so a later update can tell the user's edits from the kit's.
export const BASE = path.join('.gam3', 'base');

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

function walk(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '__pycache__') out.push(...walk(p, base)); }
    else if (e.isFile() && e.name !== '.DS_Store' && !e.name.endsWith('.pyc')) out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

/** Read and check one kit. Throws with a message that names the problem. */
export function loadKit(kitsDir, name) {
  if (!NAME.test(String(name))) throw new Error(`invalid kit name: ${name}`);
  const dir = path.join(kitsDir, name);
  const manifestPath = path.join(dir, 'kit.json');
  if (!fs.existsSync(manifestPath)) throw new Error(`no such kit: ${name}`);
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const problems = [];
  if (m.name !== name) problems.push(`kit.json name "${m.name}" does not match its directory "${name}"`);
  for (const k of ['engine', 'version', 'summary']) if (typeof m[k] !== 'string' || !m[k]) problems.push(`kit.json needs "${k}"`);
  for (const k of ['requires', 'adapt', 'verify']) if (m[k] !== undefined && !Array.isArray(m[k])) problems.push(`"${k}" must be a list`);
  for (const p of Object.keys(m.params || {})) if (!PARAM.test(p)) problems.push(`param "${p}" must be UPPER_SNAKE`);
  const filesDir = path.join(dir, 'files');
  const files = fs.existsSync(filesDir) ? walk(filesDir) : [];
  if (!files.length) problems.push('files/ is empty');
  const readmePath = path.join(dir, 'KIT.md');
  if (!fs.existsSync(readmePath)) problems.push('KIT.md is missing');
  if (problems.length) throw new Error(`kit ${name}: ${problems.join('; ')}`);
  return {
    name, engine: m.engine, version: m.version, summary: m.summary, requires: m.requires || [], params: m.params || {},
    adapt: m.adapt || [], verify: m.verify || [], verified: m.verified || null, dir, filesDir, files,
    readme: fs.readFileSync(readmePath, 'utf8'),
  };
}

export function listKits(kitsDir) {
  if (!fs.existsSync(kitsDir)) return [];
  return fs.readdirSync(kitsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && NAME.test(e.name) && fs.existsSync(path.join(kitsDir, e.name, 'kit.json')))
    .map((e) => loadKit(kitsDir, e.name))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function readLock(project) {
  try {
    const lock = JSON.parse(fs.readFileSync(path.join(project, LOCK), 'utf8'));
    return lock && typeof lock.kits === 'object' ? lock : { kits: {} };
  } catch {
    return { kits: {} };
  }
}

function fill(text, params, missing) {
  return text.replace(TOKEN, (whole, key) => {
    if (params[key] === undefined) { missing.add(key); return whole; }
    return params[key];
  });
}

/** Changed regions of `other` against `base`, as hunks over base lines: [start, end) replaced by `lines`. */
function hunks(base, other) {
  const n = base.length, m = other.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    lcs[i][j] = base[i] === other[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const out = [];
  let i = 0, j = 0, hunk = null;
  const close = () => { if (hunk) { hunk.end = i; out.push(hunk); hunk = null; } };
  while (i < n || j < m) {
    if (i < n && j < m && base[i] === other[j]) { close(); i++; j++; continue; }
    if (!hunk) hunk = { start: i, end: i, lines: [] };
    if (j < m && (i >= n || lcs[i][j + 1] >= lcs[i + 1][j])) hunk.lines.push(other[j++]);
    else i++;
  }
  close();
  return out;
}

/** The changed lines from `before` to `after`, as compact text: "@@ line N" then -old and +new lines. */
export function lineDiff(before, after, maxLines = 60) {
  const a = before.split('\n'), b = after.split('\n');
  if ((a.length + 1) * (b.length + 1) > 4_000_000) return '(file too large to diff here)';
  const out = [];
  for (const h of hunks(a, b)) {
    out.push(`@@ line ${h.start + 1}`);
    for (const l of a.slice(h.start, h.end)) out.push(`- ${l}`);
    for (const l of h.lines) out.push(`+ ${l}`);
  }
  return out.length > maxLines ? [...out.slice(0, maxLines), `... ${out.length - maxLines} more lines`].join('\n') : out.join('\n');
}

/**
 * Line-based three-way merge. Returns the merged text, or null when both sides changed the same or touching lines.
 * Files too large for the line table are not merged.
 */
export function merge3(base, mine, theirs) {
  const split = (t) => t.split('\n');
  const b = split(base), a = split(mine), c = split(theirs);
  if ((b.length + 1) * (Math.max(a.length, c.length) + 1) > 4_000_000) return null;
  const all = [...hunks(b, a).map((h) => ({ ...h, side: 'mine' })), ...hunks(b, c).map((h) => ({ ...h, side: 'theirs' }))]
    .sort((x, y) => x.start - y.start || x.end - y.end);
  const out = [];
  let at = 0;
  for (let k = 0; k < all.length;) {
    const group = [all[k]];
    let end = all[k].end;
    for (k++; k < all.length && all[k].start <= end; k++) { group.push(all[k]); end = Math.max(end, all[k].end); }
    const sides = new Set(group.map((h) => h.side));
    if (sides.size > 1) {
      const [x, y] = group;
      const same = group.length === 2 && x.start === y.start && x.end === y.end && x.lines.join('\n') === y.lines.join('\n');
      if (!same) return null;
    }
    const start = group[0].start;
    out.push(...b.slice(at, start));
    if (sides.size > 1) out.push(...group[0].lines);
    else {
      let pos = start;
      for (const h of group) { out.push(...b.slice(pos, h.start), ...h.lines); pos = h.end; }
      out.push(...b.slice(pos, end));
    }
    at = end;
  }
  out.push(...b.slice(at));
  return out.join('\n');
}

/** Resolve a kit-relative path inside the project; refuses anything that would land outside it. */
function inside(project, rel) {
  const dest = path.resolve(project, rel);
  const root = path.resolve(project);
  if (dest !== root && !dest.startsWith(root + path.sep)) throw new Error(`path leaves the project: ${rel}`);
  return dest;
}

/**
 * Work out what installing `name` into `project` would do. Pure apart from reading files.
 * `detected` are params the engine adapter found in the project; `params` are the caller's and win.
 * Each write has an action: create, identical (already there), update (an older copy the user never edited),
 * keep (the user edited it and the kit's copy has not changed since: left as it is), merge (the user and the kit
 * changed different lines: the three-way merge is written), conflict (refused unless `overwrite`), overwrite.
 * keep, merge and conflict need the installed text under .gam3/base; an install made before it existed can only
 * report a conflict. A conflict's `base` names that copy when there is one.
 */
export function planInstall({ kitsDir, name, project, params = {}, detected = {}, overwrite = false }) {
  const kit = loadKit(kitsDir, name);
  if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new Error(`project directory not found: ${project}`);
  const values = {};
  for (const [key, spec] of Object.entries(kit.params)) {
    const v = params[key] ?? detected[key] ?? spec.default;
    if (v !== undefined) values[key] = String(v);
  }
  for (const [key, v] of Object.entries(values)) {
    if (!/^[A-Za-z0-9_./-]{1,120}$/.test(v) || v.includes('..')) throw new Error(`param ${key} has an unsafe value: ${v}`);
  }
  const lock = readLock(project);
  const prior = lock.kits[kit.name]?.files || {};
  const missing = new Set();
  const writes = [];
  for (const rel of kit.files) {
    const text = fill(fs.readFileSync(path.join(kit.filesDir, rel), 'utf8'), values, missing);
    const to = fill(rel, values, missing);
    const dest = inside(project, to);
    let action = 'create';
    let write = text;
    let base = null;
    if (fs.existsSync(dest)) {
      const local = fs.readFileSync(dest, 'utf8');
      const have = sha(local);
      if (have === sha(text)) action = 'identical';
      else if (prior[to] === have) action = 'update';
      else if (overwrite) action = 'overwrite';
      else {
        const basePath = inside(project, path.join(BASE, kit.name, to));
        const original = fs.existsSync(basePath) ? fs.readFileSync(basePath, 'utf8') : null;
        if (original !== null && sha(original) === prior[to]) {
          base = path.join(BASE, kit.name, to).split(path.sep).join('/');
          const merged = original === text ? local : merge3(original, local, text);
          if (original === text) { action = 'keep'; write = local; }
          else if (merged !== null) { action = 'merge'; write = merged; }
          else action = 'conflict';
        } else action = 'conflict';
      }
    }
    const w = { path: to, action, bytes: Buffer.byteLength(write), text: write, kit_text: text };
    if (base) w.base = base;
    // A conflict or a merge carries its own diff, so nobody has to read the kit's files to review it.
    if (action === 'conflict' || action === 'merge') {
      const local = fs.readFileSync(dest, 'utf8');
      if (base) {
        const original = fs.readFileSync(inside(project, base), 'utf8');
        w.your_changes = lineDiff(original, local);
        w.kit_changes = lineDiff(original, text);
      } else w.diff_local_to_kit = lineDiff(local, text);
    }
    writes.push(w);
  }
  const installed = Object.keys(lock.kits);
  return {
    kit: kit.name, version: kit.version, engine: kit.engine, project: path.resolve(project), params: values,
    missing_params: [...missing].sort().map((key) => ({ key, description: kit.params[key]?.description || '' })),
    requires_missing: kit.requires.filter((r) => !installed.includes(r)),
    conflicts: writes.filter((w) => w.action === 'conflict').map((w) => w.path),
    writes, adapt: kit.adapt, verify: kit.verify,
  };
}

/** Write a plan made by planInstall. Refuses while it has missing params or conflicts. */
export function applyPlan(plan) {
  if (plan.missing_params.length) throw new Error(`missing params: ${plan.missing_params.map((p) => p.key).join(', ')}`);
  if (plan.conflicts.length) throw new Error(`conflicts (your files differ from the kit): ${plan.conflicts.join(', ')}`);
  const lock = readLock(plan.project);
  const files = {};
  const written = [];
  for (const w of plan.writes) {
    const dest = inside(plan.project, w.path);
    if (w.action !== 'identical' && w.action !== 'keep') {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, w.text);
      written.push(w.path);
    }
    const kitText = w.kit_text ?? w.text;
    files[w.path] = sha(kitText);
    const basePath = inside(plan.project, path.join(BASE, plan.kit, w.path));
    fs.mkdirSync(path.dirname(basePath), { recursive: true });
    fs.writeFileSync(basePath, kitText);
  }
  lock.kits[plan.kit] = { version: plan.version, engine: plan.engine, params: plan.params, files };
  const lockPath = path.join(plan.project, LOCK);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  return { written, lock: LOCK.split(path.sep).join('/') };
}

/** A plan without the file bodies: what a person or an agent reads before agreeing to it. */
export function summarize(plan) {
  return { ...plan, writes: plan.writes.map(({ text, kit_text, ...w }) => w) };
}
