import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findEditorTarget, ueConfig } from '../plugins/unreal/kits/ue-driver/files/Tools/gam3/ue_env.mjs';

const target = (cls, type) => `using UnrealBuildTool;\npublic class ${cls}Target : TargetRules\n{\n  public ${cls}Target(TargetInfo Target) : base(Target)\n  {\n    Type = TargetType.${type};\n  }\n}\n`;
function project(name, targets) {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-target-'));
  fs.writeFileSync(path.join(proj, `${name}.uproject`), JSON.stringify({ EngineAssociation: '5.9' }));
  if (targets) {
    fs.mkdirSync(path.join(proj, 'Source'));
    for (const [cls, type] of targets) fs.writeFileSync(path.join(proj, 'Source', `${cls}.Target.cs`), target(cls, type));
  }
  return proj;
}

test('the editor target follows the project name when that target exists', () => {
  assert.equal(findEditorTarget(project('Ravine', [['Ravine', 'Game'], ['RavineEditor', 'Editor']]), 'Ravine'), 'RavineEditor');
});

test('a project renamed from a shared template builds the template module\'s editor target', () => {
  const proj = project('SpaceCats', [['Game', 'Game'], ['GameEditor', 'Editor']]);
  assert.equal(findEditorTarget(proj, 'SpaceCats'), 'GameEditor');
  assert.equal(ueConfig({ env: { UE_ROOT: '/ue' }, platform: 'darwin', proj }).editorTarget, 'GameEditor');
});

test('content-only projects and an explicit override', () => {
  assert.equal(findEditorTarget(project('Plain'), 'Plain'), 'PlainEditor');
  const proj = project('SpaceCats', [['GameEditor', 'Editor']]);
  assert.equal(ueConfig({ env: { UE_ROOT: '/ue', UE_EDITOR_TARGET: 'OtherEditor' }, platform: 'darwin', proj }).editorTarget, 'OtherEditor');
});

test('several editor targets ask for a choice instead of guessing', () => {
  const proj = project('Two', [['AEditor', 'Editor'], ['BEditor', 'Editor']]);
  assert.throws(() => findEditorTarget(proj, 'Two'), /UE_EDITOR_TARGET/);
});
