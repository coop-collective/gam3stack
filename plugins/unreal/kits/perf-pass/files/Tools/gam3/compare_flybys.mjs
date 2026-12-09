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

function main([baseline, candidate, ...extra]) {
  if (!baseline || !candidate || extra.length) throw new Error('usage: compare_flybys.mjs BASELINE.json CANDIDATE.json');
  const before = loadFlyby(baseline);
  const after = loadFlyby(candidate);
  if (before.report.map !== after.report.map) throw new Error('fly-by maps differ');
  if (before.report.resolution !== after.report.resolution) throw new Error('fly-by resolutions differ');
  if (JSON.stringify(before.route) !== JSON.stringify(after.route)) throw new Error('fly-by camera paths or leg durations differ');

  console.log(`${before.report.map} at ${before.report.resolution} · ${before.report.name} → ${after.report.name}`);
  console.log('\n| Leg | Frames | p99 frame ms (Δ) | Mean GPU ms (Δ) |');
  console.log('| --- | ---: | ---: | ---: |');
  for (const [index, old] of before.legs.entries()) {
    const current = after.legs[index];
    console.log(`| ${old.label} | ${old.frames} → ${current.frames} | ${metric(old.p99_ms, current.p99_ms)} | ${metric(old.gpu_ms, current.gpu_ms)} |`);
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(`compare_flybys: ${error.message}`);
  process.exitCode = 1;
}
