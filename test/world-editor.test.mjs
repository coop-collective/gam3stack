import test from 'node:test';
import assert from 'node:assert/strict';
import { worldEditorArgs } from '../core/assets.mjs';
import { worldBrief } from '../core/asset-workflow.mjs';

test('the Unreal workflow reuses the authenticated fork for separate build, Python and gameplay requests', () => {
  const env = { GGSTORE_TASK:'task', GGSTORE_TASKS_TOKEN_FILE:'token', GGSTORE_ENGINE:'unreal', GGSTORE_WORLD_TURN:'1' };
  const args = (action, ...values) => worldEditorArgs(action, values, env);
  assert.deepEqual(args('world-prepare'), ['build']);
  assert.deepEqual(args('world-edit', 'Tools/Edit level.py'), ['py', 'Tools/Edit level.py']);
  const script = 'import unreal\nprint("loaded world")';
  assert.deepEqual(args('world-edit', '-c', script), ['py', '-c', script]);
  assert.deepEqual(args('world-test', 'Content/Maps/Coast.umap', 'Coast.Beacon'), ['objective','Content/Maps/Coast.umap','Coast.Beacon']);
  assert.throws(() => args('world-edit', '--data-only'), /world-edit/);
  assert.throws(() => args('world-edit', 'a.py', 'b.py'), /world-edit/);
  assert.throws(() => args('world-prepare', 'another-project'), /world-prepare/);
  assert.throws(() => worldEditorArgs('world-edit', ['a.py'], {}), /local ggstore/);
  assert.throws(() => worldEditorArgs('world-edit', ['a.py'], {...env,GGSTORE_WORLD_TURN:''}), /Unreal world turn/);
  const unity = {...env,GGSTORE_ENGINE:'unity'};
  assert.throws(() => worldEditorArgs('world-edit', ['a.py'], unity), /Unreal world turn/);
  assert.deepEqual(worldEditorArgs('world-test',['Assets/Home.unity','Home.Test'],unity), ['objective','Assets/Home.unity','Home.Test']);
});

test('the generated world brief separates warm previews from independent saved-level verification', () => {
  const brief = worldBrief('Art/Generated/world', 'gam3 assets');
  for (const term of ['world-edit', 'edit_world', 'Save changes', 'changed build inputs', 'fresh editor']) assert.ok(brief.includes(term), term);
});
