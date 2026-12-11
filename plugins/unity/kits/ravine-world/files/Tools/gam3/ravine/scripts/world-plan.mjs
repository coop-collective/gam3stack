#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const hectare = 10_000;
const idPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

function requireValue(condition, field, requirement) {
  if (!condition) throw new TypeError(`${field}: ${requirement}`);
}

const intPair = (value) => Array.isArray(value) && value.length === 2 && value.every(Number.isSafeInteger);
const nonnegative = (value) => Number.isFinite(value) && value >= 0;
const fraction = (value) => nonnegative(value) && value <= 1;
const fixed = (value) => Number(value.toFixed(4));

function validateGrid(grid) {
  const { tileSizeM, terrainSamples, minTile, tilesPerAxis } = grid ?? {};
  requireValue(Number.isSafeInteger(tileSizeM) && tileSizeM > 0, 'grid.tileSizeM', 'expected positive whole metres');
  requireValue(Number.isInteger(terrainSamples) && terrainSamples >= 2 && terrainSamples <= 4097,
    'grid.terrainSamples', 'expected a vertex count from 2 to 4097');
  requireValue(intPair(minTile), 'grid.minTile', 'expected integer x and z tile coordinates');
  requireValue(intPair(tilesPerAxis) && tilesPerAxis.every(count => count >= 2), 'grid.tilesPerAxis', 'expected at least two tiles on each axis');
  const extent = tilesPerAxis.map(count => count * tileSizeM);
  requireValue(Number.isSafeInteger(extent[0] * extent[1]) && minTile.every((min, axis) =>
    Number.isSafeInteger((Math.abs(min) + tilesPerAxis[axis] + 1) * tileSizeM)), 'grid', 'extent exceeds safe integer metre coordinates');
  return { tileSizeM, terrainSamples, minTile, tilesPerAxis, extent };
}

export function planTerrainIntent(intent, grid) {
  requireValue(intent?.version === 1, 'terrainIntent.version', 'expected terrain intent version 1');
  const { landform, places = [], paths = [] } = intent;
  requireValue(['ravine', 'plains', 'mountains'].includes(landform), 'terrainIntent.landform', 'expected ravine, plains or mountains');
  requireValue(Array.isArray(places), 'terrainIntent.places', 'expected a list of named places');
  requireValue(Array.isArray(paths), 'terrainIntent.paths', 'expected a list of paths');
  const lowerM = grid.minTile.map(min => (min - 0.5) * grid.tileSizeM);
  const points = new Map();
  for (const place of places) {
    const { id, xzM } = place ?? {};
    requireValue(typeof id === 'string' && idPattern.test(id) && !points.has(id),
      'terrainIntent.places.id', 'expected a unique lowercase place ID');
    requireValue(Array.isArray(xzM) && xzM.length === 2 && [0, 1].every(axis => Number.isFinite(xzM[axis]) &&
      xzM[axis] >= lowerM[axis] && xzM[axis] <= lowerM[axis] + grid.extent[axis]),
    `terrainIntent.places.${id}.xzM`, 'expected world X/Z metres within the terrain bounds');
    points.set(id, [...xzM]);
  }

  const pathIds = new Set();
  const plannedPaths = paths.map(path => {
    const { id, via, widthM, maxGrade, maxCutM, maxFillM } = path ?? {};
    requireValue(typeof id === 'string' && idPattern.test(id) && !pathIds.has(id),
      'terrainIntent.paths.id', 'expected a unique lowercase path ID');
    pathIds.add(id);
    const prefix = `terrainIntent.paths.${id}`;
    requireValue(Number.isFinite(widthM) && widthM > 0, `${prefix}.widthM`, 'expected a positive full tread width in metres');
    requireValue(nonnegative(maxGrade), `${prefix}.maxGrade`, 'expected a finite, nonnegative rise/run limit');
    for (const [field,value] of Object.entries({maxCutM,maxFillM}))
      requireValue(value === undefined || nonnegative(value), `${prefix}.${field}`, 'expected a finite, nonnegative depth in metres');
    requireValue(Array.isArray(via) && via.length >= 2, `${prefix}.via`, 'expected at least two ordered place IDs');
    const waypointsM = [];
    for (const place of via) {
      requireValue(points.has(place), `${prefix}.via`, `unknown place ${JSON.stringify(place)}`);
      const point = points.get(place);
      const previous = waypointsM.at(-1);
      requireValue(!previous || point[0] !== previous[0] || point[1] !== previous[1],
        `${prefix}.via`, 'consecutive waypoints must have distinct positions');
      waypointsM.push([...point]);
    }
    return { id, via: [...via], waypointsM, widthM, maxGrade,
      ...(maxCutM !== undefined && { maxCutM }), ...(maxFillM !== undefined && { maxFillM }) };
  });
  return { version: 1, landform, places: Array.from(points, ([id, xzM]) => ({ id, xzM })), paths: plannedPaths };
}

function validateBiomes(biomes) {
  requireValue(Array.isArray(biomes) && biomes.length > 0, 'biomes', 'expected at least one biome');
  const ids = new Set();
  let shares = 0;
  for (const biome of biomes) {
    const { id, share, treesPerHa, canopyTarget, grassClumpsPerM2 } = biome ?? {};
    requireValue(typeof id === 'string' && idPattern.test(id) && !ids.has(id), 'biomes.id', 'expected a unique lowercase ID');
    ids.add(id);
    requireValue(fraction(share) && share > 0, `${id}.share`, 'expected a world area fraction above 0 and at most 1');
    shares += share;
    requireValue(nonnegative(treesPerHa) && nonnegative(grassClumpsPerM2), id, 'expected nonnegative tree and grass densities');
    requireValue(Array.isArray(canopyTarget) && canopyTarget.length === 2 && canopyTarget.every(fraction) &&
      canopyTarget[0] <= canopyTarget[1], `${id}.canopyTarget`, 'expected an increasing range of ground cover fractions');
  }
  requireValue(Math.abs(shares - 1) <= 1e-9, 'biomes.share', 'fractions must sum to 1');
}

function planRings(tiers, biomes, kind) {
  requireValue(Array.isArray(tiers) && tiers.length > 0, `tiers.${kind}`, 'expected at least one band');
  let fromM = 0;
  let previousFraction = 1;
  return tiers.map((tier) => {
    const { representation, untilM, sampleFraction } = tier ?? {};
    requireValue(typeof representation === 'string' && idPattern.test(representation), `tiers.${kind}`, 'expected a representation ID');
    requireValue(Number.isFinite(untilM) && untilM > fromM, `tiers.${kind}.${representation}`, 'band radii must increase');
    requireValue(fraction(sampleFraction) && sampleFraction <= previousFraction,
      `tiers.${kind}.${representation}`, 'instance fractions must be between 0 and 1 and may thin with distance');
    const areaM2 = Math.PI * (untilM - fromM) * (untilM + fromM);
    const candidatesByBiome = Object.fromEntries(biomes.map((b) => {
      const density = kind === 'tree' ? b.treesPerHa / hectare : b.grassClumpsPerM2;
      const count = Math.ceil(areaM2 * density * sampleFraction);
      requireValue(Number.isSafeInteger(count), `tiers.${kind}.${representation}`, 'candidate estimate is outside the safe integer range');
      return [b.id, count];
    }));
    const ring = { representation, fromM, untilM, sampleFraction, candidatesByBiome };
    fromM = untilM;
    previousFraction = sampleFraction;
    return ring;
  });
}

export function buildWorldPlan(recipe) {
  requireValue(recipe?.version === 1, 'version', 'expected recipe version 1');
  const { id, seed, biomes, tiers, review, targets, pilotSouthwestTile } = recipe;
  requireValue(typeof id === 'string' && idPattern.test(id), 'id', 'expected a lowercase ID');
  requireValue(Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'seed', 'expected an unsigned 32-bit integer');
  const grid = validateGrid(recipe.grid);
  validateBiomes(biomes);
  requireValue(intPair(pilotSouthwestTile) && pilotSouthwestTile.every((coordinate, axis) =>
    coordinate >= grid.minTile[axis] && coordinate + 1 < grid.minTile[axis] + grid.tilesPerAxis[axis]),
  'pilotSouthwestTile', 'expected the southwest corner of a 2×2 pilot inside the world');
  requireValue(Array.isArray(review) && review.length > 0 && review.every(name => typeof name === 'string' && idPattern.test(name)) &&
    new Set(review).size === review.length, 'review', 'expected unique shot and route IDs');
  for (const metric of ['frameMs', 'foliageGpuMs', 'worldResidentMiB']) {
    requireValue(Number.isFinite(targets?.[metric]) && targets[metric] > 0, `targets.${metric}`, 'expected a positive budget');
  }
  requireValue(targets.foliageGpuMs <= targets.frameMs, 'targets.foliageGpuMs', 'the foliage budget cannot exceed the frame budget');

  const worldAreaHa = grid.extent[0] * grid.extent[1] / hectare;
  const biomeTargets = biomes.map(({ id: biome, share, treesPerHa, grassClumpsPerM2, canopyTarget }) => {
    const nominalTrees = Math.round(worldAreaHa * share * treesPerHa);
    requireValue(Number.isSafeInteger(nominalTrees), biome, 'world estimate is outside the safe integer range');
    return { biome, share, areaHa: fixed(worldAreaHa * share), treesPerHa, nominalTrees, canopyTarget, grassClumpsPerM2,
      squareGridEquivalentSpacingM: treesPerHa > 0 ? fixed(Math.sqrt(hectare / treesPerHa)) : null };
  });
  const nominalTrees = biomeTargets.reduce((sum, biome) => sum + biome.nominalTrees, 0);
  requireValue(Number.isSafeInteger(nominalTrees), 'biomes', 'combined world estimate is outside the safe integer range');

  const [west, south] = pilotSouthwestTile;
  const pilot = [[west, south], [west + 1, south], [west, south + 1], [west + 1, south + 1]].map(([x, z]) => ({
    tileX: x, tileZ: z,
    lowerCornerM: [(x - 0.5) * grid.tileSizeM, (z - 0.5) * grid.tileSizeM],
  }));
  return {
    version: 1, id, seed,
    world: { extentM: grid.extent, areaHa: fixed(worldAreaHa), worldAverageTreesPerHa: fixed(nominalTrees / worldAreaHa), nominalTrees },
    tileGrid: { sizeM: grid.tileSizeM, terrainSamples: grid.terrainSamples, minTile: grid.minTile, tilesPerAxis: grid.tilesPerAxis,
      metresPerSample: grid.tileSizeM / (grid.terrainSamples - 1) },
    pilot,
    ...(recipe.terrainIntent !== undefined && { terrainIntent: planTerrainIntent(recipe.terrainIntent, grid) }),
    biomeTargets,
    cameraBandEstimates: { tree: planRings(tiers?.tree, biomes, 'tree'), grass: planRings(tiers?.grass, biomes, 'grass') },
    countBasis: 'Authored area shares and population targets. Camera bands assume the named biome fills the entire horizontal annulus before culling, boundaries and occlusion. Stand proxies and terrain materials have separate budgets.',
    targets,
    review,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [file, ...rest] = process.argv.slice(2);
    requireValue(file && rest.length === 0, 'usage', 'node world-plan.mjs RECIPE.json');
    console.log(JSON.stringify(buildWorldPlan(JSON.parse(readFileSync(file, 'utf8'))), null, 2));
  } catch (error) {
    console.error(`world-plan: ${error.message}`);
    process.exitCode = 1;
  }
}
