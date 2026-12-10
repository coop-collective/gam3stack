#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { writeHeightmap } from '../core/glsl-studies/heightmap.mjs';
import { sampleSeededGrid } from '../core/glsl-studies/seeded.mjs';
import { buildWorldPlan } from '../skills/vast-world-generation/scripts/world-plan.mjs';

function verifySeams(tiles, resolution) {
  const range = tiles[0].rangeM;
  let verifiedEdges = 0;
  for (const tile of tiles) {
    if (tile.rangeM[0] !== range[0] || tile.rangeM[1] !== range[1]) {
      throw new Error(`elevation encoding differs at tile ${tile.tileX},${tile.tileZ}`);
    }
    for (const [dx, dz] of [[1, 0], [0, 1]]) {
      const other = tiles.find(row => row.tileX === tile.tileX + dx && row.tileZ === tile.tileZ + dz);
      if (!other) continue;
      for (let i = 0; i < resolution; i++) {
        const a = dx ? i * resolution + resolution - 1 : (resolution - 1) * resolution + i;
        const b = dx ? i * resolution : i;
        if (tile.raw.readUInt16LE(a * 2) !== other.raw.readUInt16LE(b * 2)) {
          throw new Error(`height seam at tile ${tile.tileX},${tile.tileZ}, edge ${dx},${dz}, sample ${i}`);
        }
      }
      verifiedEdges++;
    }
  }
  return verifiedEdges;
}

try {
  const [recipeFile, directory, ...rest] = process.argv.slice(2);
  if (!recipeFile || !directory || rest.length) {
    throw new Error('usage: node scripts/build-world-pilot.mjs RECIPE.json NEW_DIRECTORY');
  }
  const plan = buildWorldPlan(JSON.parse(readFileSync(recipeFile, 'utf8')));
  const { sizeM, terrainSamples } = plan.tileGrid;

  // A run owns a new directory. Only the final manifest marks a complete export.
  mkdirSync(directory);
  const written = plan.pilot.map(({ tileX, tileZ }) => {
    const grid = sampleSeededGrid({ seed: plan.seed, res: terrainSamples, extent: sizeM, tileX, tileZ });
    const basename = `terrain-x${tileX}-z${tileZ}`;
    const result = writeHeightmap(grid, path.join(directory, basename));
    return { tileX, tileZ, heightmap: path.basename(result.jsonPath),
      raw: readFileSync(result.rawPath), rangeM: [result.meta.min, result.meta.max] };
  });
  const manifest = {
    ...plan,
    terrainPilot: {
      generator: 'seeded-v1',
      encodingRangeM: written[0].rangeM,
      verifiedEdges: verifySeams(written, terrainSamples),
      tiles: written.map(({ tileX, tileZ, heightmap }) => ({ tileX, tileZ, heightmap })),
    },
  };
  const manifestFile = path.join(directory, 'world-plan.json');
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  console.log(`World pilot: ${written.length} terrain tiles, ${manifest.terrainPilot.verifiedEdges} matching edges, ${manifestFile}`);
} catch (error) {
  console.error(`build-world-pilot: ${error.message}`);
  process.exitCode = 1;
}
