import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileHeight } from '../core/glsl-studies/glsl.mjs';
import { heightFn, loadCatalog, readHeightmap, resolveStudy, sampleAt, sampleGrid, writeHeightmap } from '../core/glsl-studies/heightmap.mjs';
import { readPng, writePng } from '../core/glsl-studies/png.mjs';
import { meanAbsGradient, unsharp } from '../core/glsl-studies/sharpen.mjs';
import { applyPlan, planInstall } from '../core/kits.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'core', 'glsl-studies', 'cli.mjs');

function duneReference(px, py) {
  const fract = (x) => x - Math.floor(x);
  const mix = (a, b, t) => a * (1 - t) + b * t;
  const smoothstep = (e0, e1, x) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const hash = (x, y) => {
    let ax = fract(x * 0.1031), ay = fract(y * 0.1030), az = fract(x * 0.0973);
    const d = ax * (ay + 33.33) + ay * (az + 33.33) + az * (ax + 33.33);
    ax += d; ay += d; az += d;
    return fract((ax + ay) * az);
  };
  const n = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    let fx = fract(x), fy = fract(y);
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    return mix(mix(hash(ix, iy), hash(ix + 1, iy), fx), mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), fx), fy);
  };
  const Rp = (x, y) => [0.8 * x + (-0.6) * y, 0.6 * x + 0.8 * y];
  const fb = (x, y) => {
    const r1 = Rp(x, y), r2 = Rp(x, y);
    return 0.54 * n(x, y) + 0.27 * n(r1[0] * 2.03 + 17, r1[1] * 2.03 + 17) + 0.13 * n(x * 4.19 - 8, y * 4.19 - 8) + 0.06 * n(r2[0] * 8.37, r2[1] * 8.37);
  };
  const phase = (x, y) => (y + 0.34 * x) / 62 + 0.48 * Math.sin(x * 0.031 + y * 0.009) + 0.20 * Math.sin(x * 0.061 - y * 0.012) + 1.42 * fb(x * 0.0078, y * 0.0078);
  const dune = (t) => {
    const s = fract(t);
    const stoss = (s / 0.76) ** 1.38;
    let lee = (1 - s) / 0.24;
    lee = lee * lee * (1.85 - 0.85 * lee);
    return mix(stoss, lee, smoothstep(0.735, 0.775, s));
  };
  const t = phase(px, py);
  const horns = smoothstep(0.28, 0.68, n(px * 0.011 + 7, py * 0.011 + 7));
  const primary = (5.2 + 8.4 * fb(px * 0.0095, py * 0.0095)) * dune(t);
  const secondary = horns * 3.1 * dune(0.56 * t + 0.52 * Math.sin(px * 0.023));
  const megadune = 14.5 * dune(phase(px * 0.26, py * 0.26) + 0.42) + 2.4 * fb(px * 0.016, py * 0.016);
  return primary + secondary + megadune;
}

test('catalog lists the five vendored studies and LICENSE is present', () => {
  const cat = loadCatalog();
  assert.equal(cat.license, 'MIT');
  assert.match(cat.upstream, /gokayfem\/glsl-studies/);
  assert.deepEqual(cat.studies.map((s) => s.id), ['glacial-trough', 'dune-sea', 'clay-badlands', 'chalk-coombes', 'prairie-potholes']);
  const notice = fs.readFileSync(path.join(root, 'core', 'glsl-studies', 'LICENSE'), 'utf8');
  assert.match(notice, /Copyright \(c\) 2026 Gökay Aydoğan/);
  assert.match(fs.readFileSync(path.join(root, 'core', 'glsl-studies', 'NOTICE.md'), 'utf8'), /gokayfem\/glsl-studies/);
});

test('dune-sea height() matches a hand-ported reference', () => {
  const h = compileHeight(resolveStudy('dune-sea').source);
  let maxd = 0;
  for (let i = -4; i <= 4; i++) {
    for (let j = -4; j <= 4; j++) {
      const x = i * 17.5, z = j * 13.25;
      maxd = Math.max(maxd, Math.abs(h(x, z) - duneReference(x, z)));
    }
  }
  assert.equal(maxd, 0);
});

test('every vendored study returns finite, varying heights', () => {
  for (const s of loadCatalog().studies) {
    const h = heightFn(s.id);
    const ys = [[0, 0], [12, -8], [-40, 25], [80, 80]].map(([x, z]) => h(x, z));
    assert.ok(ys.every(Number.isFinite), s.id);
    assert.ok(Math.max(...ys) - Math.min(...ys) > 0.01, `${s.id} is flat: ${ys}`);
  }
});

test('generate writes a round-trippable heightmap and sharpen steepens ridges', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-glsl-'));
  const plain = sampleGrid({ study: 'dune-sea', res: 33, extent: 256, sharpen: 0 });
  const sharp = sampleGrid({ study: 'dune-sea', res: 33, extent: 256, sharpen: 0.5 });
  assert.ok(sharp.gradient > plain.gradient);
  const written = writeHeightmap(sharp, path.join(dir, 'dune'));
  assert.equal(fs.statSync(written.rawPath).size, 33 * 33 * 2);
  const hm = readHeightmap(written.jsonPath);
  assert.equal(hm.meta.study, 'dune-sea');
  const y0 = sampleAt(hm, 0, 0);
  assert.ok(Number.isFinite(y0));
  assert.ok(Math.abs(y0 - sharp.metres[16 * 33 + 16]) < 0.05);
});

test('cli list, generate and sample print GAM3GLSL lines', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-glsl-cli-'));
  const env = { ...process.env };
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env });
  const listed = run('list');
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /dune-sea/);
  const gen = run('generate', '--study', 'dune-sea', '--res', '17', '--extent', '256', '--sharpen', '0.35', '--out', path.join(dir, 'h'));
  assert.equal(gen.status, 0, gen.stderr + gen.stdout);
  assert.match(gen.stdout, /GAM3GLSL: generate study=dune-sea res=17x17/);
  const samp = run('sample', '--study', 'prairie-potholes', '--x', '0', '--z', '0');
  assert.equal(samp.status, 0, samp.stderr);
  assert.match(samp.stdout, /GAM3GLSL: sample study=prairie-potholes/);
});

test('png roundtrip and capture sharpen increase edge contrast', () => {
  const w = 24, h = 16;
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = x < 12 ? 40 : 220;
      const i = (y * w + x) * 3;
      data[i] = data[i + 1] = data[i + 2] = v;
    }
  }
  const buf = writePng({ width: w, height: h, channels: 3, data });
  const round = readPng(buf);
  assert.equal(round.width, w);
  assert.deepEqual([...round.data], [...data]);
  const src = Float64Array.from(data);
  const dst = unsharp(src, w, h, 0.8, 3);
  const before = Math.abs(data[11 * 3] - data[12 * 3]);
  const after = Math.abs(dst[11 * 3] - dst[12 * 3]);
  assert.ok(after > before);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-png-'));
  const inp = path.join(dir, 'shot.png');
  const out = path.join(dir, 'shot-sharp.png');
  fs.writeFileSync(inp, buf);
  const r = spawnSync(process.execPath, [cli, 'sharpen', '--in', inp, '--out', out, '--amount', '0.8'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /GAM3GLSL: sharpen png/);
  assert.ok(fs.existsSync(out));
  const meanAbs = meanAbsGradient;
  assert.ok(meanAbs); // module loads; image path already asserted
});

test('installing the terrain kits copies the GLSL tools into the project', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-kit-'));
  const unity = path.join(tmp, 'unity');
  fs.mkdirSync(unity);
  const plan = planInstall({ kitsDir: path.join(root, 'plugins', 'unity', 'kits'), name: 'terrain-from-data', project: unity });
  const files = plan.writes.map((w) => w.path);
  assert.ok(files.includes('Tools/gam3/glsl-studies/cli.mjs'));
  assert.ok(files.includes('Tools/gam3/glsl-studies/studies/02_dune_sea.glsl'));
  assert.ok(files.includes('Assets/Editor/Gam3/Gam3Heightmap.cs'));
  applyPlan(plan);
  const installed = path.join(unity, 'Tools', 'gam3', 'glsl-studies', 'cli.mjs');
  const r = spawnSync(process.execPath, [installed, 'sample', '--study', 'dune-sea', '--x', '0', '--z', '0'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `status=${r.status} stderr=${r.stderr} stdout=${r.stdout}`);
  assert.match(r.stdout, /GAM3GLSL: sample/);
  // macOS tmp is /var -> /private/var; argv[1] must still count as this file.
  const link = path.join(tmp, 'cli-link.mjs');
  fs.symlinkSync(installed, link);
  const viaLink = spawnSync(process.execPath, [link, 'sample', '--study', 'dune-sea', '--x', '0', '--z', '0'], { encoding: 'utf8' });
  assert.equal(viaLink.status, 0, viaLink.stderr + viaLink.stdout);
  assert.match(viaLink.stdout, /GAM3GLSL: sample/);
});

test('Unreal layout.py still has a pure-Python height, and HEIGHTMAP samples the generated grid', (t) => {
  const py = spawnSync('python3', ['--version'], { encoding: 'utf8' });
  if (py.status !== 0) return t.skip('python3 not available');
  const layout = path.join(root, 'plugins', 'unreal', 'kits', 'world-landscape', 'files', 'Tools', 'gam3', 'world', 'layout.py');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gam3-ue-hm-'));
  const out = path.join(dir, 'glsl-height');
  const gen = spawnSync(process.execPath, [cli, 'generate', '--study', 'prairie-potholes', '--res', '17', '--extent', '252', '--out', out], { encoding: 'utf8' });
  assert.equal(gen.status, 0, gen.stderr + gen.stdout);
  const script = [
    'import importlib.util, os, sys',
    `spec = importlib.util.spec_from_file_location("layout", ${JSON.stringify(layout)})`,
    'L = importlib.util.module_from_spec(spec); spec.loader.exec_module(L)',
    'h0 = L.height(0, 0)',
    'assert isinstance(h0, float) and h0 == h0',
    `L.HEIGHTMAP = ${JSON.stringify(out + '.json')}`,
    'L._hm = None',
    'h1 = L.height(0, 0)',
    'print("sine=%.6f glsl=%.6f" % (h0, h1))',
    'assert h1 != h0',
    'assert abs(L.height(0, 0) - h1) < 1e-9',
  ].join('\n');
  const r = spawnSync('python3', ['-c', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /sine=.*glsl=/);
});

test('Unreal road distances clamp to the endpoints and handle repeated waypoints', (t) => {
  const py = spawnSync('python3', ['--version'], { encoding: 'utf8' });
  if (py.status !== 0) return t.skip('python3 not available');
  const layout = path.join(root, 'plugins', 'unreal', 'kits', 'world-landscape', 'files', 'Tools', 'gam3', 'world', 'layout.py');
  const script = [
    'import runpy, sys',
    'layout = runpy.run_path(sys.argv[1])',
    'distance = layout["_seg_dist"]',
    'assert distance(5, 3, 0, 0, 8, 0) == 3',
    'assert distance(11, 4, 0, 0, 8, 0) == 5',
    'assert distance(3, 4, 0, 0, 0, 0) == 5',
  ].join('\n');
  const r = spawnSync('python3', ['-B', '-c', script, layout], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
});
