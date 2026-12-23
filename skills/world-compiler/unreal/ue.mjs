#!/usr/bin/env node
// Builds an Unreal project from a world pack and photographs it. See README.md.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, stat, statfs, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare, readPack, deriveMasks } from './lib/pack.mjs';
import { bringKit } from './lib/kit.mjs';
import { bringPlants } from './lib/plants.mjs';
import { camera, findView } from './lib/views.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), usage = `usage: node ue.mjs COMMAND [options]
  all        project, prepare, build and shoot
  project    copy the project template and plugin, and compile the plugin when it changed
  prepare    convert the pack into PROJECT/WorldPack
  build      run the build stages in the editor, on a new level (--only a,b keeps the level and reruns those stages)
  watch      keep the editor open and run stages on request: echo rocks > PROJECT/Saved/World/run (quit ends it)
  shoot      photograph the views (--views a,b)
  export     write the built scene as plain data for another renderer (--out DIR, default .gam3/valley-export)
  stages     list the stages a build would run
options:
  --project DIR   Unreal project to make or use      (default .gam3/unreal/World)
  --pack DIR      exported world pack                 (default .gam3/world-pack/island-v2, else island)
  --art DIR       Poly Haven scans                    (default .gam3/world-art/source)
  --kit FILE      asset kit manifest                  (default kit/manifest.json beside this script)
  --fab DIR       Fab library with native plant packs  (default the Epic launcher's on a Mac)
  --downloads DIR unpacked plant downloads            (default .gam3/fab-downloads)
  --stages DIR    more stage scripts, may be repeated (PROJECT/Stages is always read)
  --engine DIR    Unreal install                      (default $UNREAL_ENGINE or /Users/Shared/Epic Games/UE_5.9)
  --out DIR       where shots go                      (default PROJECT/Shots)
  --size WxH      picture size                        --cvar name=value  extra console variable, may be repeated
  --variants FILE  with shoot: { NAME: { cvar: value } }, a picture and a GPU profile of every view for each set
  --max-memory GB  end our own editor above this      (default 30, compressed and swapped memory included)
  --min-disk GB    end our own editor below this      (default 70)
  --start-disk GB  do not start an editor below this  (default 80)
  --max-start S    end an editor that has not begun the build by then  (default 600; a stage has its own LIMIT)
  --steps a,b+c,d  with all: build a,b on a new level, shoot, then c,d and shoot again, into Shots/1, Shots/2 ...`;

export const json = async (file) => JSON.parse((await readFile(file, 'utf8')).replace(/^\s*\/\/.*$/gm, ''));
const merge = (a, b) => a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b) ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, k in b ? merge(a[k], b[k]) : a[k]])) : b;
const seconds = (from) => `${((Date.now() - from) / 1000).toFixed(0)} s`;

const [command, ...rest] = process.argv.slice(2), flags = { stages: [], cvar: [] };
for (let i = 0; i < rest.length; i++) { const key = rest[i].replace(/^--/, ''); if (Array.isArray(flags[key])) flags[key].push(rest[++i]); else flags[key] = rest[++i]; }
if (!['all', 'project', 'prepare', 'build', 'watch', 'shoot', 'stages', 'export'].includes(command)) { console.log(usage); process.exit(command ? 1 : 0); }
for (const [key, name, value] of [['maxMemory', 'max-memory', 30], ['minDisk', 'min-disk', 70], ['startDisk', 'start-disk', 80], ['maxStart', 'max-start', 600]]) flags[key] = Number(flags[name] ?? value);
const packs = '.gam3/world-pack', project = path.resolve(flags.project ?? '.gam3/unreal/World'), engine = flags.engine ?? process.env.UNREAL_ENGINE ?? '/Users/Shared/Epic Games/UE_5.9';
const pack = path.resolve(flags.pack ?? (existsSync(`${packs}/island-v2/world.json`) ? `${packs}/island-v2` : `${packs}/island`)), art = path.resolve(flags.art ?? '.gam3/world-art/source'), kit = path.resolve(flags.kit ?? path.join(here, 'kit/manifest.json'));
const fab = path.resolve(flags.fab ?? path.join(os.homedir(), 'Library/Application Support/com.epicgames.eglv2/FabLibrary')), downloads = path.resolve(flags.downloads ?? '.gam3/fab-downloads');
const packDir = path.join(project, 'WorldPack'), logs = path.join(project, 'Saved/World'), uproject = path.join(project, 'World.uproject'), level = '/Game/World/Maps/World';
const editor = process.platform === 'darwin' ? path.join(engine, 'Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor') : path.join(engine, 'Engine/Binaries/Win64/UnrealEditor.exe');
const config = async (name) => { const base = await json(path.join(here, 'config', `${name}.json`)), extra = path.join(project, 'Config/World', `${name}.json`); return existsSync(extra) ? merge(base, await json(extra)) : base; };

async function hash(dir) { const h = createHash('sha1'), walk = async (d) => { for (const e of (await readdir(d, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) { const p = path.join(d, e.name); if (e.isDirectory()) await walk(p); else { h.update(path.relative(dir, p)); h.update(await readFile(p)); } } }; await walk(dir); return h.digest('hex'); }

/** Only one editor per project: a second one would share its Saved folder and lose work. */
function idle() {
  const running = execFileSync('ps', ['-axo', 'pid=,command='], { maxBuffer: 1 << 26 }).toString().split('\n').filter(l => /^\s*\d+ \S.*\/UnrealEditor(-Cmd)?(\.exe)? /.test(l.split(uproject)[0]) && l.includes(uproject) && !l.includes('/bin/'));
  if (running.length) throw new Error(`an editor already has ${uproject} open:\n${running.join('\n')}`);
}

const freeGB = async () => { const s = await statfs(project); return s.bavail * s.bsize / 2 ** 30; /* as df -h counts */ };
/** Memory of one process in GB, with what macOS has compressed or swapped out. Elsewhere only the resident part. */
function memoryGB(pid) {
  try {
    if (process.platform === 'darwin') { const m = execFileSync('top', ['-l', '1', '-pid', String(pid), '-stats', 'pid,mem'], { timeout: 20000 }).toString().match(new RegExp(`^\\s*${pid}\\*?\\s+([\\d.]+)([BKMG])`, 'm')); return m ? m[1] * { B: 1e-9, K: 2 ** 10 / 1e9, M: 2 ** 20 / 1e9, G: 2 ** 30 / 1e9 }[m[2]] : 0; }
    return process.platform === 'win32' ? 0 : execFileSync('ps', ['-o', 'rss=', '-p', String(pid)]).toString() * 1024 / 1e9;
  } catch { return 0; }
}
/** Ends this child, and nothing else, when it takes too much memory, the disk runs low, or a stage or the start passes its time. Also prints progress. */
function guard(child, name, { silence = 0, heard = () => 0 } = {}) {
  let busy = false, peak = 0, told = 0; const begun = Date.now(), progress = path.join(logs, 'progress.json'); const timer = setInterval(async () => {
    if (busy || child.exitCode !== null) return; busy = true; const memory = memoryGB(child.pid), free = await freeGB(), now = Date.now(), beat = name === 'build' && existsSync(progress) ? await json(progress).catch(() => null) : null; peak = Math.max(peak, memory);
    if (now - told > 20000) { told = now; console.log(`${name}: ${beat ? `${beat.stage}, ${beat.note || 'running'}, ${(now / 1000 - beat.since).toFixed(0)} s${beat.limit ? ` of ${beat.limit}` : ''}` : `${((now - begun) / 1000).toFixed(0)} s`}; memory ${memory.toFixed(1)} GB, disk ${free.toFixed(0)} GB, load ${os.loadavg()[0].toFixed(0)}`); }
    const why = memory > flags.maxMemory ? `it uses ${memory.toFixed(0)} GB of memory, over ${flags.maxMemory}` : free < flags.minDisk ? `only ${free.toFixed(0)} GB of disk is free, under ${flags.minDisk}` : late(now, beat);
    if (why) { console.error(`${name}: ending process ${child.pid}: ${why}`); child.kill('SIGTERM'); setTimeout(() => child.exitCode === null && child.kill('SIGKILL'), 15000).unref(); clearInterval(timer); } busy = false;
  }, 5000);
  function late(now, beat) {
    if (name === 'build' && !beat) return now - begun > flags.maxStart * 1000 ? `the editor did not start the build within ${flags.maxStart} s` : '';
    if (beat?.limit && now / 1000 - beat.since > beat.limit + 10) return `${beat.stage} (${beat.note || 'running'}) passed its limit of ${beat.limit} s`;
    return silence && now - Math.max(begun, heard()) > silence * 1000 ? `it logged nothing for ${silence} s` : '';
  }
  return () => { clearInterval(timer); console.log(`${name}: peak memory ${peak.toFixed(1)} GB`); };
}

async function run(name, program, args, { env = {}, limit = 7200, silence = 0, watch = /./ } = {}) {
  if (program === editor && await freeGB() < flags.startDisk) throw new Error(`only ${(await freeGB()).toFixed(0)} GB of disk is free. An editor starts above ${flags.startDisk} (--start-disk)`);
  await mkdir(logs, { recursive: true }); const log = path.join(logs, `${name}.log`), from = Date.now(); await rm(log, { force: true }); console.log(`${name}: running, log ${log}`);
  const child = spawn(program, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }), chunks = []; let tail = '', heard = 0; console.log(`${name}: process ${child.pid}`); const release = program === editor ? guard(child, name, { silence, heard: () => heard }) : () => {};
  const take = (data) => { heard = Date.now(); chunks.push(data); tail += data; const lines = tail.split('\n'); tail = lines.pop(); for (const line of lines) if (watch.test(line)) console.log(line.replace(/^\[[^\]]*\]\[[^\]]*\]/, '').slice(0, 400)); };
  child.stdout.on('data', take); child.stderr.on('data', take); const timer = setTimeout(() => { console.error(`${name}: stopped after ${limit} s`); child.kill('SIGKILL'); }, limit * 1000);
  const code = await new Promise(done => child.on('close', done)); clearTimeout(timer); release(); await writeFile(log, Buffer.concat(chunks)); console.log(`${name}: exit ${code} after ${seconds(from)}`); return code;
}
// Without a window macOS naps the process: it drops to background priority and shader compiling all but stops.
const quiet = (log) => [...(process.platform === 'darwin' ? ['-NSAppSleepDisabled', 'YES'] : []), '-AgentMode', '-AgentModeTextStdOut', '-stdout', '-nosound', '-NoLoadStartupPackages', `-abslog=${path.join(logs, log)}`];

async function makeProject() {
  await mkdir(project, { recursive: true }); await cp(path.join(here, 'project'), project, { recursive: true }); await cp(path.join(here, 'plugin'), path.join(project, 'Plugins'), { recursive: true });
  const stamp = path.join(project, 'Intermediate/world-plugin.sha1'), now = await hash(path.join(here, 'plugin/WorldCompiler/Source')) + await hash(path.join(here, 'project/Source'));
  if (existsSync(stamp) && await readFile(stamp, 'utf8') === now) return console.log('project: plugin is up to date');
  const mac = process.platform === 'darwin', code = await run('compile', path.join(engine, 'Engine/Build/BatchFiles', mac ? 'RunUBT.sh' : 'RunUBT.bat'), ['WorldEditor', mac ? 'Mac' : 'Win64', 'Development', `-Project=${uproject}`, '-WaitMutex'], { watch: /error|Result:/ });
  if (code) throw new Error('the plugin did not compile'); await mkdir(path.dirname(stamp), { recursive: true }); await writeFile(stamp, now);
}

async function makePack() {
  if (!existsSync(path.join(pack, 'world.json'))) throw new Error(`no pack at ${pack}. Make one with scripts/world.mjs export`);
  const from = Date.now(), { out } = await prepare(pack, packDir, { ...await config('world'), focus: await config('focus'), sky: await config('sky') }), l = out.landscape;
  console.log(`prepare: ${pack}\n  ${out.samples} samples over ${out.size / 100} m, landscape ${l.side} x ${l.side} at ${l.step} m, masks ${out.masks.join(' ')}\n  ${out.lines.length} lines, ${out.plots.length} plots, ${out.placed.length} placed, ${seconds(from)}`);
  // Every "kit" in the configs is a role, or a list of them.
  const roles = new Set(), look = (v) => { for (const [k, w] of Object.entries(v ?? {})) k === 'kit' ? [w].flat().forEach(r => roles.add(r)) : typeof w === 'object' && look(w); }; for (const name of ['ground', 'rocks', 'cover', 'forest']) look(await config(name));
  const picks = [...Object.values((await config('forest')).layers), ...Object.values((await config('cover')).types).filter(t => t.kit)].flatMap(l => [l.kit].flat().map(role => [role, l.only])), rock = await config('rocks'), sets = new Set([rock.formations.rockSet, ...Object.values(rock.scatter).flatMap(r => r.sets)]);
  const keep = (role, entry) => entry.rock_set ? sets.has(entry.rock_set) && (!role.startsWith('cliff') || entry.rock_set === rock.formations.rockSet) : picks.some(([r, only]) => r === role && (!only || only.some(part => entry.asset.includes(part))));
  console.log(`kit: ${await bringKit(kit, roles, project, path.resolve(here, '../../..'), keep)}`);
  console.log(`plants: ${await bringPlants((await config('plants')).packs, fab, project)}`);
}

async function findStages() {
  const out = []; for (const dir of [path.join(here, 'stages'), path.join(project, 'Stages'), ...flags.stages.map(d => path.resolve(d))]) if (existsSync(dir)) for (const f of await readdir(dir)) if (/^\d+-[\w-]+\.py$/.test(f)) out.push(path.join(dir, f));
  return out.sort((a, b) => parseInt(path.basename(a)) - parseInt(path.basename(b)) || (a < b ? -1 : 1));
}
const stageName = (file) => path.basename(file, '.py').replace(/^\d+-/, '');

async function build(watch, fresh = !flags.only && !watch, special) {
  idle(); let stages = special ?? await findStages(); const all = stages, only = special ? null : flags.only?.split(',');
  if (only) { for (const name of only) if (!stages.some(s => stageName(s) === name)) throw new Error(`no stage called ${name}`); stages = stages.filter(s => only.includes(stageName(s))); }
  await mkdir(logs, { recursive: true }); const context = path.join(logs, 'context.json'), report = path.join(logs, 'build.json'); await rm(report, { force: true }); await rm(path.join(logs, 'progress.json'), { force: true });
  // Heavy stages get an editor of their own. The level and all assets are saved after every stage, so the next editor goes on from there.
  const breaks = (await config('world')).freshEditorBefore ?? [], parts = [[]]; for (const s of stages) { if (parts.at(-1).length && breaks.includes(stageName(s)) && !watch) parts.push([]); parts.at(-1).push(s); }
  for (const [k, part] of parts.entries()) {
    if (parts.length > 1) console.log(`build: editor ${k + 1} of ${parts.length}: ${part.map(stageName).join(' ')}`); await rm(report, { force: true }); await rm(path.join(logs, 'progress.json'), { force: true });
    await writeFile(context, JSON.stringify({ skill: here, project, packDir, pack, art, kit, downloads, out: path.resolve(flags.out ?? '.gam3/valley-export'), level, stages: watch && !only ? [] : part, all, report, fresh: fresh && !k }, null, 1));
    const code = await run('build', editor, [uproject, `-ExecutePythonScript=${path.join(here, 'python/build.py')}`, '-HangTimeout=0', ...quiet('build-editor.log')], { env: { WORLD_CONTEXT: context, PYTHONDONTWRITEBYTECODE: '1', ...(watch ? { WORLD_WATCH: logs, WORLD_KEEP_GOING: '1' } : {}) }, limit: watch ? 86400 : 7200, watch: /\[world|LogWorldBuild|LogWorldScatter|LogWorldFormations|LogPython: Error|Fatal|Assertion failed|Ensure condition/ });
    const result = existsSync(report) ? await json(report) : { ok: false, error: 'the editor wrote no report' };
    for (const s of result.stages ?? []) console.log(`  ${s.stage}: ${s.seconds} s ${s.result ? JSON.stringify(s.result).slice(0, 700) : ''}${s.error ?? ''}`);
    if (!result.ok || code) throw new Error(`build failed (exit ${code}). ${result.error ?? ''}`);
  }
}

async function shoot() {
  idle(); const views = await config('views'), source = await readPack((await json(path.join(packDir, 'pack.json'))).source); source.masks = deriveMasks(source);
  const fixed = Object.fromEntries(Object.entries((await json(path.join(packDir, 'pack.json'))).views ?? {}).map(([k, v]) => [k, { kind: 'fixed', ...v }]));
  const all = { ...fixed, ...Object.fromEntries(source.world.places.map(p => [p.id, { kind: 'place', id: p.id }])), ...views.views }, wanted = flags.views ? flags.views.split(',') : Object.keys(all), list = [];
  for (const name of wanted) { if (!all[name]) throw new Error(`no view called ${name}. Known: ${Object.keys(all).join(' ')}`); const view = findView(source, all[name]); if (view) list.push({ name, ...camera(view), cvars: all[name].cvars ?? {} }); else console.log(`shoot: this world has no spot for ${name}`); }
  // --variants FILE: { NAME: { cvar: value } } photographs and profiles every view once for each set, to measure what a setting costs.
  if (flags.variants) { const sets = await json(path.resolve(flags.variants)); list.splice(0, list.length, ...list.flatMap(v => Object.entries(sets).map(([name, cvars]) => ({ ...v, name: `${v.name}__${name}`, cvars: { ...v.cvars, ...cvars }, profile: true })))); }
  const out = path.resolve(flags.out ?? path.join(project, 'Shots')), plan = path.join(logs, 'shoot.json'), [w, h] = flags.size ? flags.size.split('x') : views.size; await mkdir(out, { recursive: true }); await mkdir(logs, { recursive: true });
  const cvars = { ...views.cvars, ...Object.fromEntries(flags.cvar.map(c => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)])) }; await rm(path.join(out, 'shots.json'), { force: true });
  await writeFile(plan, JSON.stringify({ out, settle_frames: views.settleFrames, max_wait_s: views.maxWait ?? 300, cvars, views: list }, null, 1));
  const code = await run('shoot', editor, [uproject, level, '-game', `-WorldShoot=${plan}`, `-ResX=${w}`, `-ResY=${h}`, '-ForceRes', '-windowed', '-NoVSync', '-HangTimeout=0', ...quiet('shoot-game.log')], { limit: 600 + list.length * (views.maxWait ?? 300), silence: 240, watch: /LogWorldShoot|Fatal|Assertion failed/ });
  if (!existsSync(path.join(out, 'shots.json'))) throw new Error(`no pictures (exit ${code})`);
  for (const s of (await json(path.join(out, 'shots.json'))).shots) { if (!existsSync(s.file) || (await stat(s.file)).size < 1000) throw new Error(`${s.file} is missing`); console.log(`  ${s.file}  ${s.frame_ms.toFixed(1)} ms a frame${s.timed_out ? '  TIMED OUT, not settled' : ''}`); }
}

try {
  if (command === 'stages') for (const s of await findStages()) console.log(`${stageName(s).padEnd(16)} ${s}`);
  if (['all', 'project'].includes(command)) await makeProject();
  if (['all', 'prepare'].includes(command)) await makePack();
  if (command === 'all' && flags.steps) {
    const out = path.resolve(flags.out ?? path.join(project, 'Shots')); let step = 0;
    for (const only of flags.steps.split('+')) { flags.only = only; await build(false, !step++); flags.out = path.join(out, String(step)); await shoot(); }
    process.exit(0);
  }
  if (['all', 'build'].includes(command)) await build();
  if (command === 'watch') await build(true);
  if (command === 'export') await build(false, false, [path.join(here, 'python/export.py')]);
  if (['all', 'shoot'].includes(command)) await shoot();
} catch (error) { console.error(`ue: ${error.message}`); process.exit(1); }
