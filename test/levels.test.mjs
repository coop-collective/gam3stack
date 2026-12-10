import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyPlan, planInstall } from '../core/kits.mjs';
import { doctor, levelFiles } from '../plugins/unreal/scripts/engine.mjs';

const unrealKits = fileURLToPath(new URL('../plugins/unreal/kits/', import.meta.url));

function project(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-levels-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'Game.uproject'), JSON.stringify({ FileVersion: 3, EngineAssociation: '0.0', Plugins: [] }));
  const put = (rel, text = 'x') => {
    const file = path.join(dir, 'Content', ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  return { dir, put };
}

test('levels with actors in their own files are told apart from levels without external actor assets', (t) => {
  const p = project(t);
  p.put('Maps/Split.umap');
  p.put('__ExternalActors__/Maps/Split/A/B1/ABCDEF.uasset');
  p.put('Maps/Inline.umap');
  p.put('__ExternalActors__/Maps/Inline/0/AA/.gitkeep');
  p.put('Developers/me/Scratch.umap');
  assert.deepEqual(levelFiles(p.dir), [
    { map: '/Game/Maps/Inline', external: false },
    { map: '/Game/Maps/Split', external: true },
  ]);
  const check = doctor(p.dir).checks.find((c) => c.name === 'one file per actor');
  assert.equal(check.ok, false);
  assert.equal(check.warn, true);
  assert.match(check.detail, /1 of 2 levels .*\/Game\/Maps\/Inline/);
});

test('a project with no levels, or only split levels, passes the one-file-per-actor check', (t) => {
  const p = project(t);
  assert.match(doctor(p.dir).checks.find((c) => c.name === 'one file per actor').detail, /no levels/);
  p.put('Maps/Split.umap');
  p.put('__ExternalActors__/Maps/Split/0/AA/X.uasset');
  const check = doctor(p.dir).checks.find((c) => c.name === 'one file per actor');
  assert.equal(check.ok, true);
  assert.equal(check.warn, undefined);
});

test('in a git checkout, levels git ignores (marketplace packs) are not checked', (t) => {
  const p = project(t);
  const git = (...args) => assert.equal(spawnSync('git', ['-C', p.dir, ...args], { encoding: 'utf8' }).status, 0);
  git('init', '-q', '--template=');
  git('config', '--local', 'core.excludesFile', path.join(p.dir, 'empty-excludes'));
  fs.writeFileSync(path.join(p.dir, '.gitignore'), 'Content/Vendor/\n');
  p.put('Vendor/Maps/Demo.umap');
  p.put('Maps/Ours.umap');
  assert.deepEqual(levelFiles(p.dir), [{ map: '/Game/Maps/Ours', external: false }]);
});

test('the installed landscape builder checks the open level packaging before rebuilding or saving', (t) => {
  if (spawnSync('python3', ['--version']).status !== 0) return t.skip('python3 not available');
  const p = project(t);
  applyPlan(planInstall({ kitsDir: unrealKits, name: 'world-landscape', project: p.dir }));
  const script = `
import os, runpy, sys
from pathlib import Path
from types import SimpleNamespace as NS

events = []
state = NS(map="/Game/Unrelated", exists=True, external=False, partitioned=False)

def load_level(name):
    state.map = name
    events.append(("load", name))
    return True

def new_level(name, partitioned):
    state.map = name
    state.external = partitioned
    state.partitioned = partitioned
    events.append(("new", name, partitioned))
    return True

def save_level():
    events.append(("save", state.map))
    return True

def level_property(name):
    assert name == "use_external_actors"
    return state.external

def settings_property(name):
    assert name == "world_partition"
    return object() if state.partitioned else None

level = NS(get_editor_property=level_property)
settings = NS(get_outer=lambda: level, get_editor_property=settings_property)
world = NS(get_path_name=lambda: state.map + ".World", get_name=lambda: "World", get_world_settings=lambda: settings)
actors = NS(get_all_level_actors=lambda: [])
levels = NS(load_level=load_level, new_level=new_level, save_current_level=save_level)
editor = NS(get_editor_world=lambda: world)
sys.modules["unreal"] = NS(
    Paths=NS(project_dir=os.getcwd, project_content_dir=lambda: os.path.join(os.getcwd(), "Content"),
             convert_relative_path_to_full=os.path.abspath),
    EditorActorSubsystem=actors, LevelEditorSubsystem=levels, UnrealEditorSubsystem=editor,
    get_editor_subsystem=lambda subsystem: subsystem,
    MaterialEditingLibrary=object(),
    EditorAssetLibrary=NS(does_asset_exist=lambda name: state.exists, save_directory=lambda folder: True),
    WorldPartitionBlueprintLibrary=NS(
        get_actor_descs=lambda: [NS(guid="actor-guid")],
        load_actors=lambda ids: events.append(("external", ids)),
    ),
)
builder = runpy.run_path("Tools/gam3/world/build_world.py")
target = builder["L"].MAP
open_level = builder["open_level"]
save = builder["save"]

def rejects_inline(action):
    try:
        action()
    except RuntimeError as error:
        assert "One File Per Actor disabled" in str(error), str(error)
    else:
        raise AssertionError("inline level was accepted")

# Stale files on disk say nothing about the current level's packaging mode.
external = Path("Content/__ExternalActors__") / target[len("/Game/"):]
external.mkdir(parents=True)
(external / "stale.uasset").touch()
rejects_inline(open_level)
assert events == [("load", target)], events
events.clear()
rejects_inline(open_level)
rejects_inline(save)
assert events == [], events

# The loaded OFPA setting is sufficient for an empty, non-partitioned level.
(external / "stale.uasset").unlink()
external.rmdir()
state.external = True
open_level()
save()
assert events == [("save", target)], events
assert builder["STATS"]["saved"] is True

# Fresh partitioned maps must enable external actors and reload their descriptors.
events.clear()
state.map = "/Game/Unrelated"
state.exists = False
state.external = False
open_level()
assert events == [("new", target, True), ("external", ["actor-guid"])], events
`;
  const run = spawnSync('python3', ['-B', '-c', script], {
    cwd: p.dir,
    env: { ...process.env, GAM3_WORLD_STAGES: 'status' },
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr + run.stdout);
});
