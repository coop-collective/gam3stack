import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('signed sloped cell reports exact areas and separates colocated layers from projected canopy', t => {
  const path=mkdtempSync(join(tmpdir(),'ravine-density-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  const grid=17;
  const heights=Buffer.alloc(grid*grid*2);
  for (let z=0;z<grid;z++) for (let x=0;x<grid;x++) heights.writeUInt16LE(x*2,2*(z*grid+x));
  writeFileSync(join(path,'height'),heights);
  function placement(slot, x = 10) {
    const b=Buffer.alloc(24);
    [x,10,10,0,1].forEach((v,k)=>b.writeFloatLE(v,4*k));
    b.writeUInt32LE(slot,20);
    return b;
  }
  writeFileSync(join(path,'fine'),Buffer.concat([0,1,2,3,3].map(slot => placement(slot))));
  writeFileSync(join(path,'proxy'),placement(6, 14));
  writeFileSync(join(path,'world.json'),JSON.stringify({format:'gam3-ravine-v1',cellSizeM:32,
    heightGridSize:grid,terrainMinM:0,terrainMaxM:65535,waterM:8,
    cells:[{x:-1,z:0,height:'height',objects:'fine',proxy:'proxy'}]}));
  const tool=fileURLToPath(new URL('../skills/vast-world-generation/scripts/measure-ravine.mjs',import.meta.url));
  const run=(...args)=>JSON.parse(execFileSync(process.execPath,[tool,...args,path],{encoding:'utf8'})).reports[0];
  const d=run();
  assert.deepEqual(d.boundsM,[-32,0,0,32]);
  assert.equal(d.terrain.slopeDegrees.p50,45);
  assert.equal(d.regions.all.areaM2,1024);
  assert.equal(d.regions.land.areaM2,768);
  assert.equal(d.regions.creekBank.areaM2,512);
  assert.equal(d.regions.ridge.areaM2,0);
  assert.equal(d.regions.ridge.layers.ground.perHa,null);
  assert.equal(d.regions.creekBank.layers.ground.placements,2);
  assert.equal(d.regions.creekBank.layers.ground.occupiedBinFraction,0.0313);
  assert.equal(d.regions.creekBank.coLocatedThreeStrataFraction,0.0313);
  assert.ok(d.regions.all.estimatedCanopyFootprintFraction.fine>d.regions.all.layers.canopy.occupiedBinFraction);
  assert.equal(d.regions.all.estimatedCanopyFootprintFraction.horizon,null);
  assert.deepEqual(d.regions.all.canopyFootprintAgreement, {
    fineToMid: {
      outer: { sampleAreaM2:1024, missingFraction:.0469, extraFraction:.0469, sharedFraction:.0938, intersectionOverUnion:.5 },
      inner: { sampleAreaM2:1024, missingFraction:.0625, extraFraction:0, sharedFraction:.0156, intersectionOverUnion:.2 },
    },
    midToHorizon: null,
  });
  assert.equal(d.patchVariation.completePatches,1);
  assert.equal(d.patchVariation.countsPerPatch.ground.coefficientOfVariation,0);
  const pair=JSON.parse(execFileSync(process.execPath,[tool,path,'--ground-radius-m=0.2025',path],{encoding:'utf8'})).reports;
  assert.equal(pair[0].herbRadiusM.ground,0.135);
  assert.equal(pair[1].herbRadiusM.ground,0.2025);
  assert.deepEqual(pair[0].regions.creekBank.layers,pair[1].regions.creekBank.layers);
  const modeledGroundArea=Math.PI * 2 * 0.2025**2;
  assert.equal(pair[1].regions.creekBank.estimatedSummedHerbFootprintToArea.ground,
               Number((modeledGroundArea/512).toFixed(4)));
  const crop=run('--bounds=-32,0,-24,16');
  assert.equal(crop.regions.all.areaM2,128);
  assert.equal(crop.regions.land.areaM2,0);
  assert.equal(crop.regions.all.layers.ground.placements,0);
});
