#!/usr/bin/env node
// Compare named fly-by reports and their matching _data_<name>.json files from ue_perf.mjs.
import fs from 'node:fs';
import path from 'node:path';

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function loadFlyby(file) {
  const report = read(file);
  const name = path.basename(file, '.json');
  if (report?.scenario !== 'flyby' || report.name !== name || typeof report.map !== 'string' || !report.map || !/^[1-9]\d*x[1-9]\d*$/.test(report.resolution)) {
    throw new Error(`${file}: expected a named fly-by report with a map and rendered resolution`);
  }

  const dataFile = path.join(path.dirname(file), `_data_${name}.json`);
  const { flyby } = read(dataFile);
  if (!Array.isArray(flyby?.points) || flyby.points.length < 2 || flyby.points.some((point) => (
    !Array.isArray(point) || ![5, 6].includes(point.length) || !point.every(Number.isFinite)
  ))) {
    throw new Error(`${dataFile}: expected at least two fly-by points with five coordinates and an optional duration`);
  }
  if (flyby.seconds !== undefined && !Number.isFinite(flyby.seconds)) throw new Error(`${dataFile}: invalid default leg duration`);
  const route = flyby.points.map(([x, y, z, pitch, yaw, seconds], index) => (
    index ? [x, y, z, pitch, yaw, Math.max(0.1, seconds ?? flyby.seconds ?? 3)] : [x, y, z, pitch, yaw]
  ));

  const legs = new Map();
  if (!Array.isArray(report.segments)) throw new Error(`${file}: expected fly-by segments`);
  for (const leg of report.segments) {
    if (legs.has(leg.label) || !Number.isSafeInteger(leg.frames) || leg.frames < 1 || !(Number.isFinite(leg.p99_ms) && leg.p99_ms > 0)) {
      throw new Error(`${file}: invalid or duplicate measurements for ${leg.label}`);
    }
    legs.set(leg.label, leg);
  }
  const labels = route.slice(1).map((_, index) => `leg ${index + 1}`);
  if (legs.size !== labels.length || labels.some((label) => !legs.has(label))) {
    throw new Error(`${file}: the reported legs do not cover the camera route`);
  }
  return { report, route, legs: labels.map((label) => legs.get(label)) };
}

function metric(before, after) {
  if (![before, after].every((value) => Number.isFinite(value) && value > 0)) return 'unavailable';
  const delta = (after - before).toFixed(2);
  return `${before.toFixed(2)} → ${after.toFixed(2)} (${after > before ? '+' : ''}${delta})`;
}

function requireMatch(before, after) {
  const names = `${before.report.name} and ${after.report.name}`;
  if (before.report.map !== after.report.map) throw new Error(`fly-by maps differ between ${names}`);
  if (before.report.resolution !== after.report.resolution) throw new Error(`fly-by resolutions differ between ${names}`);
  if (JSON.stringify(before.route) !== JSON.stringify(after.route)) throw new Error(`fly-by camera paths or leg durations differ between ${names}`);
}

function comparePair(baseline, candidate) {
  const before = loadFlyby(baseline);
  const after = loadFlyby(candidate);
  requireMatch(before, after);
  console.log(`${before.report.map} at ${before.report.resolution} · ${before.report.name} → ${after.report.name}`);
  console.log('\n| Leg | Frames | p99 frame ms (Δ) | Mean GPU ms (Δ) |');
  console.log('| --- | ---: | ---: | ---: |');
  for (const [index, old] of before.legs.entries()) {
    const current = after.legs[index];
    console.log(`| ${old.label} | ${old.frames} → ${current.frames} | ${metric(old.p99_ms, current.p99_ms)} | ${metric(old.gpu_ms, current.gpu_ms)} |`);
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : sorted[middle - 1] / 2 + sorted[middle] / 2;
}

function signed(value) {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
}

function pairedMetric(before, after, key) {
  const old = before.map((leg) => leg[key]);
  const current = after.map((leg) => leg[key]);
  const valid = (value) => Number.isFinite(value) && value > 0;
  const measured = old.filter((value, index) => valid(value) && valid(current[index])).length;
  if (measured !== old.length) return `unavailable (${measured}/${old.length} pairs)`;
  const changes = current.map((value, index) => value - old[index]);
  const range = `${signed(Math.min(...changes))} to ${signed(Math.max(...changes))}`;
  return `${median(old).toFixed(2)} → ${median(current).toFixed(2)} (Δ ${signed(median(changes))}, ${range})`;
}

function frameRange(legs) {
  const frames = legs.map((leg) => leg.frames);
  const min = Math.min(...frames);
  const max = Math.max(...frames);
  return min === max ? String(min) : `${min}–${max}`;
}

function compareSuite(file) {
  const suite = read(file);
  if (!Array.isArray(suite?.variants) || suite.variants.length === 0) {
    throw new Error(`${file}: expected at least one variant`);
  }
  const directory = path.dirname(path.resolve(file));
  const seenNames = new Set();
  const seenReports = new Set();
  function loadGroup(group) {
    if (typeof group?.name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(group.name) || seenNames.has(group.name)) {
      throw new Error(`${file}: expected a unique group name made of letters, digits, hyphens or underscores`);
    }
    seenNames.add(group.name);
    if (!Array.isArray(group.reports) || group.reports.length === 0 || group.reports.some((name) => typeof name !== 'string' || !name.trim())) {
      throw new Error(`${file}: ${group.name} needs a list of report paths`);
    }
    const trials = group.reports.map((report) => {
      const reportPath = path.resolve(directory, report);
      const realPath = fs.realpathSync(reportPath);
      if (seenReports.has(realPath)) throw new Error(`${file}: report is listed twice: ${report}`);
      seenReports.add(realPath);
      return loadFlyby(reportPath);
    });
    return { name: group.name, trials };
  }
  const { name: baselineName, trials: baseline } = loadGroup(suite.baseline);
  const variants = suite.variants.map(loadGroup);
  const reference = baseline[0];
  for (const group of variants) {
    if (group.trials.length !== baseline.length) {
      throw new Error(`${file}: ${group.name} has ${group.trials.length} trials, expected ${baseline.length}`);
    }
  }
  for (const trial of [...baseline.slice(1), ...variants.flatMap((variant) => variant.trials)]) {
    requireMatch(reference, trial);
  }

  console.log(`${reference.report.map} at ${reference.report.resolution} · baseline ${baselineName} · ${baseline.length} trial(s) per group`);
  console.log('Medians across trials with paired deltas and their observed range.');
  console.log('\n| Variant | Leg | Frames A → B | p99 frame ms (Δ and range) | Mean GPU ms (Δ and range) |');
  console.log('| --- | --- | ---: | ---: | ---: |');
  for (const { name, trials } of variants) {
    for (const [index, leg] of reference.legs.entries()) {
      const before = baseline.map((trial) => trial.legs[index]);
      const after = trials.map((trial) => trial.legs[index]);
      const frames = `${frameRange(before)} → ${frameRange(after)}`;
      const p99 = pairedMetric(before, after, 'p99_ms');
      const gpu = pairedMetric(before, after, 'gpu_ms');
      console.log(`| ${name} | ${leg.label} | ${frames} | ${p99} | ${gpu} |`);
    }
  }
}

function main([baseline, candidate, ...extra]) {
  if (!baseline || !candidate || extra.length) {
    throw new Error('usage: compare_flybys.mjs BASELINE.json CANDIDATE.json | compare_flybys.mjs --suite SUITE.json');
  }
  if (baseline === '--suite') compareSuite(candidate);
  else comparePair(baseline, candidate);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(`compare_flybys: ${error.message}`);
  process.exitCode = 1;
}
