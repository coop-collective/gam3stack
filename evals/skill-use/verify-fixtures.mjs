import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const cases = read('cases.json').cases;
assert.ok(cases.length > 0, "cases.json has no cases");
assert.equal(new Set(cases.map((item) => item.id)).size, cases.length);

const ready = read('fixtures/capture-ready.json');
const timeout = read('fixtures/capture-timeout.json');
assert.equal(ready.ready, 'ok');
assert.equal(timeout.ready, 'timeout');
assert.match(timeout.log, /waiting=shaders,unsettled/);

const conflict = read('fixtures/kit-plan-conflict.json');
assert.equal(conflict.dry_run, true);
assert.deepEqual(conflict.writes.map((write) => write.action), ['conflict']);
assert.equal(conflict.project_before_sha256, conflict.project_after_sha256);

const testRuns = read('fixtures/unreal-test-red-green.json');
assert.match(testRuns.before_fix, /GAM3TEST: FAIL Jump\.leaves_ground/);
assert.match(testRuns.before_fix, /SUMMARY passed=0 failed=1/);
assert.match(testRuns.after_fix, /GAM3TEST: PASS Jump\.leaves_ground/);
assert.match(testRuns.after_fix, /SUMMARY passed=1 failed=0/);
assert.doesNotMatch(testRuns.missing_verdict, /GAM3TEST: SUMMARY/);

for (const item of cases) {
  assert.ok(fs.existsSync(path.resolve(dir, '../..', item.skill)), `Missing skill for ${item.id}`);
  assert.ok(item.expected.length > 0, `Missing grading rubric for ${item.id}`);
  assert.ok(item.near_miss, `Missing near-miss prompt for ${item.id}`);
}

console.log(`skill-use eval fixtures: ${cases.length} cases verified`);
