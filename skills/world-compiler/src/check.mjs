// Facts about a compiled world, and whether each one holds. Agents read this instead of guessing from a picture.
export function check(world) {
  const { grid, fields, config } = world, { height } = fields, cells = height.length, hectare = grid.cell ** 2 / 1e4, results = [];
  const test = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
  let land = 0, high = 0, bad = 0; const share = world.biomes.map(() => 0);
  for (let k = 0; k < cells; k++) { if (!Number.isFinite(height[k])) bad++; if (height[k] > 0) { land++; high = Math.max(high, height[k]); world.biomes.forEach((b, i) => { share[i] += b.weight[k] / 255; }); } }
  const biomes = Object.fromEntries(world.biomes.map((b, i) => [b.name, +(share[i] / land).toFixed(3)]));
  let border = 0; for (let i = 0; i < grid.n; i++) for (const k of [i, (grid.n - 1) * grid.n + i, i * grid.n, i * grid.n + grid.n - 1]) if (height[k] > -1) border++;
  test('terrain is finite', !bad, `${bad} bad cells`);
  test('sea surrounds the land', !border, `${border} border cells above -1 m`);
  // Ground below sea level that the sea cannot reach would show as a hole full of water.
  const sea = grid.make(Uint8Array), stack = [0], n = grid.n; sea[0] = 1; while (stack.length) { const k = stack.pop(), i = k % n; for (const t of [i ? k - 1 : k, i < n - 1 ? k + 1 : k, k - n, k + n]) if (t >= 0 && t < cells && !sea[t] && (height[t] < 0 || world.water[t] > -500)) { sea[t] = 1; stack.push(t); } }
  let pits = 0; for (let k = 0; k < cells; k++) if (height[k] < 0 && !sea[k]) pits++; test('no sea inside the land', pits * hectare < .1, `${Math.round(pits * hectare * 1e4)} square metres below sea level inland`);
  test('land share', land / cells > .2 && land / cells < .8, (land / cells).toFixed(2));
  for (const [name, b] of Object.entries(config.biomes)) if (b.expect) test(`biome ${name}`, biomes[name] >= b.expect[0] && biomes[name] <= b.expect[1], `${biomes[name]} of land, wanted ${b.expect.join('–')}`);
  for (const [kind, list] of [['town', config.towns], ['landmark', config.landmarks]]) for (const id of Object.keys(list ?? {})) { const p = world.places[id]; test(`${kind} ${id} placed`, p, p && `at ${Math.round(p.x)}, ${Math.round(p.z)}, ${p.y.toFixed(0)} m up`); }
  const most = config.roads?.maxGrade ?? .12;
  for (const [name, ends] of Object.entries(config.roads?.links ?? {})) {
    const r = world.roads.find(q => q.name === name), limit = config.roads.overrides?.[name]?.maxGrade ?? most;
    test(`road ${name}`, r && r.grade <= limit * 1.25, r ? `${Math.round(r.line.length * 4)} m, steepest ${(r.grade * 100).toFixed(1)}%, ${r.bridges.length} bridge${r.bridges.length === 1 ? '' : 's'}` : `${ends.join(' to ')} not connected`);
  }
  if (config.rivers) {
    test('rivers', world.rivers.length >= (config.rivers.atLeast ?? 1), `${world.rivers.length} found`);
    const uphill = world.rivers.reduce((m, l) => m + l.filter((p, i) => i && p.y > l[i - 1].y + 1e-3).length, 0); test('rivers run downhill', !uphill, `${uphill} rising steps`);
    const short = world.rivers.filter(l => { const end = l.at(-1), k = grid.index(end.x, end.z); return !sea[k] && world.water[k] < -500 || !l.slice(-12).some(p => sea[grid.index(p.x, p.z)] || fields.coast[grid.index(p.x, p.z)] < 30); }).length; test('rivers reach the sea', !short, `${short} end inland`);
  }
  for (const t of world.towns) {
    const wet = t.plots.filter(b => grid.sample(height, b.x, b.z) < 1).length, want = config.towns[t.id].buildings ?? 20;
    test(`town ${t.id} buildings`, t.plots.length >= want, `${t.plots.length} plots, ${t.standing.length} in use, wanted ${want}`); test(`town ${t.id} is dry`, !wet, `${wet} plots under 1 m`);
  }
  const wanted = Object.values(config.voxels ?? {}).reduce((n, v) => n + (v.count ?? 1), 0); if (wanted) test('voxel sections', world.sections.length === wanted, `${world.sections.length} of ${wanted}`);
  const lost = world.placed.filter(p => { const k = grid.index(p.x, p.z); return p.rule.layer === 'trees' && (fields.road[k] < 1 || p.y < .3); }).length;
  test('no trees on roads or in the sea', !lost, `${lost} misplaced`);
  const counts = {}; for (const p of world.placed) counts[p.model] = (counts[p.model] ?? 0) + 1;
  return { ok: results.every(r => r.ok), results, facts: { landHa: +(land * hectare).toFixed(1), highestM: +high.toFixed(1), biomes, placed: world.placed.length, counts, timings: world.timings, notes: world.notes } };
}
