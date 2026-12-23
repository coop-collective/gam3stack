// World files are JSON with // comments. Anything may `extend` a preset and change only what differs.
export function parse(text, label = 'world') {
  const clean = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string) => string ?? '').replace(/,(\s*[}\]])/g, '$1');
  try { return JSON.parse(clean); } catch (error) { throw new Error(`${label}: ${error.message}`); }
}
const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function merge(base, change) {
  if (!plain(base) || !plain(change)) return structuredClone(change);
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(change)) {
    if (key.startsWith('+')) out[key.slice(1)] = [...(out[key.slice(1)] ?? []), ...value]; // "+trees" adds to the preset's list
    else if (value === null) delete out[key];
    else out[key] = key === 'where' && !value.keep ? structuredClone(value) : merge(out[key], value);
  }
  return out;
}
// load(path) returns text. Paths are relative to the skill, such as "biomes/pine_valley".
export async function resolveConfig(world, load) {
  const seen = [];
  const extend = async (entry, folder) => {
    if (!entry.extends) return entry;
    const name = `${folder}/${entry.extends}`;
    if (seen.includes(name)) throw new Error(`Presets extend each other in a circle: ${[...seen, name].join(' > ')}`);
    seen.push(name);
    const base = await extend(parse(await load(`presets/${name}.json`), name), folder); seen.pop();
    const { extends: _, ...rest } = entry; return merge(base, rest);
  };
  const out = structuredClone(world);
  out.biomes = Object.fromEntries(await Promise.all(Object.entries(world.biomes ?? {}).map(async ([k, v]) => [k, await extend(typeof v === 'string' ? { extends: v } : v, 'biomes').then(r => structuredClone(r))])));
  for (const town of Object.values(out.towns ?? {})) town.style = await extend(typeof town.style === 'string' ? { extends: town.style } : town.style ?? { extends: 'stone_harbour' }, 'styles');
  validate(out);
  return out;
}
export function validate(c) {
  const need = (ok, message) => { if (!ok) throw new Error(message); };
  need(Number.isSafeInteger(c.seed) && c.seed >= 0, 'seed: use a whole number, 0 or more');
  need(c.size >= 256 && c.size <= 16384 && c.size % 16 === 0, 'size: use 256 to 16384 metres, a multiple of 16');
  need(c.cell === undefined || (c.cell >= .5 && c.size / c.cell <= 4096), `cell: at most 4096 cells fit across a world, so use ${Math.max(.5, c.size / 4096)} metres or more here`);
  need(Array.isArray(c.terrain) && c.terrain.length, 'terrain: list at least one height operation');
  need(Object.keys(c.biomes ?? {}).length, 'biomes: name at least one biome');
  for (const [name, b] of Object.entries(c.biomes)) {
    need(b.ground?.base, `biomes.${name}.ground.base: name a surface`);
    for (const layer of ['trees', 'shrubs', 'rocks', 'cover']) for (const [i, r] of (b[layer] ?? []).entries()) {
      need(r.model, `biomes.${name}.${layer}[${i}].model: name a model from art.json`);
      need(r.perHa > 0 && r.perHa <= (layer === 'cover' ? 20000 : 4000), `biomes.${name}.${layer}[${i}].perHa: use a positive density (cover up to 20000, the rest up to 4000)`);
    }
  }
  for (const [name, r] of Object.entries(c.roads?.links ?? {})) need(Array.isArray(r) && r.length === 2, `roads.links.${name}: give two place names`);
}
export function setPath(object, path, value) {
  const keys = path.split('.'); let at = object;
  for (const key of keys.slice(0, -1)) { if (at[key] === undefined) at[key] = {}; at = at[key]; }
  if (value === null) delete at[keys.at(-1)]; else at[keys.at(-1)] = value;
}
