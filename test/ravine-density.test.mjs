import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const tool=fileURLToPath(new URL('../skills/vast-world-generation/scripts/measure-ravine.mjs',import.meta.url));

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

test('canopy height uses tree scales and counts complete neighboring stands across cell boundaries', t => {
  const directory=mkdtempSync(join(tmpdir(),'ravine-canopy-height-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  writeFileSync(join(directory,'height'),Buffer.alloc(8));
  writeFileSync(join(directory,'proxy'),Buffer.alloc(0));
  const cells=[
    [-1,-1,40,[.5,1,1.5]], [0,-1,80,[1.25,1.5,1.75]], [1,-1,10,[3,3]],
    [-1,0,-10,[2,2.5,3]], [0,0,70,[.25,.75,2.75]],
  ].map(([x,z,elevation,scales])=>{
    const objects=`fine-${x}-${z}`, data=Buffer.alloc(24*scales.length);
    scales.forEach((scale,j)=>{
      [6+4*j,elevation,6,0,scale].forEach((value,k)=>data.writeFloatLE(value,24*j+4*k));
    });
    writeFileSync(join(directory,objects),data);
    return {x,z,height:'height',objects,proxy:'proxy'};
  });
  writeFileSync(join(directory,'world.json'),JSON.stringify({format:'gam3-ravine-v1',cellSizeM:32,
    heightGridSize:2,terrainMinM:-20,terrainMaxM:100,cells}));
  const evaluate=(...args)=>JSON.parse(execFileSync(process.execPath,[tool,...args,directory],{encoding:'utf8'})).reports[0].canopyHeight;
  // The four directed edge pairs in scale units are (1,1.5), (1,2.5), (1.5,1.25), (2.5,1.25).
  assert.deepEqual(evaluate(),{tallThresholdM:26,tallStems:5,minStemsPerPatch:3,
    eligiblePatches:4,adjacentPairs:4,adjacentMeanHeightCorrelation:-0.5941});
  const crop=evaluate('--bounds=-28,-32,64,32');
  assert.equal(crop.tallStems,5);
  assert.equal(crop.eligiblePatches,2);
  assert.equal(crop.adjacentPairs,1);
  assert.equal(crop.adjacentMeanHeightCorrelation,null);
});

test('moss measures signed texel centers inside half-open bounds and hashes the full atlas', t => {
  const path=mkdtempSync(join(tmpdir(),'ravine-moss-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  writeFileSync(join(path,'height'),Buffer.alloc(8));
  writeFileSync(join(path,'empty'),Buffer.alloc(0));
  writeFileSync(join(path,'world.json'),JSON.stringify({format:'gam3-ravine-v1',cellSizeM:32,
    heightGridSize:2,terrainMinM:0,terrainMaxM:1,cells:[{x:-1,z:0,height:'height',objects:'empty',proxy:'empty'}],
    mossCover:{file:'moss.r8',size:6,originM:[-34,-2],texelM:4}}));
  const mask=Buffer.alloc(36,255);
  // The crop includes columns 1 and 2, rows 1 and 2. All four bounds pass through texel centers.
  mask[7]=0; mask[8]=64; mask[13]=128; mask[14]=0;
  writeFileSync(join(path,'moss.r8'),mask);
  const run=(bounds='-28,4,-20,12')=>JSON.parse(execFileSync(process.execPath,
    [tool,`--bounds=${bounds}`,path],{encoding:'utf8'})).reports[0];
  const first=run();
  assert.deepEqual(first.mossCover,{texelM:4,sampledTexels:4,occupiedTexels:2,sampledAreaM2:64,
    occupiedAreaM2:32,occupiedFraction:.5,meanMaskWeight:.1882});
  mask[9]=0;
  writeFileSync(join(path,'moss.r8'),mask);
  const second=run();
  assert.deepEqual(second.mossCover,first.mossCover);
  assert.notEqual(second.sampledInputSha256,first.sampledInputSha256);
  assert.deepEqual(run('-8,0,0,8').mossCover,{texelM:4,sampledTexels:0,occupiedTexels:0,
    sampledAreaM2:0,occupiedAreaM2:0,occupiedFraction:null,meanMaskWeight:null});
});

test('woodland measures dry open and closed patches and separates ordinary shrubs from bank shrubs', t => {
  const directory = mkdtempSync(join(tmpdir(), 'ravine-woodland-density-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'dry'), Buffer.from([16, 0, 16, 0, 16, 0, 16, 0]));
  writeFileSync(join(directory, 'wet'), Buffer.alloc(8));
  const bankShrub = 0x0102;
  const stem = (slot, x = 16, z = 16, scale = 1) => {
    const data = Buffer.alloc(24);
    [x, 16, z, 0, scale].forEach((value, i) => data.writeFloatLE(value, 4 * i));
    data.writeUInt32LE(slot, 20);
    return data;
  };
  const canopy = [6, 16, 26].flatMap(z => [6, 16, 26].map(x => stem(0, x, z, 2)));
  const cells = [
    [-2, 'dry', [stem(2), stem(bankShrub), stem(3)], [stem(bankShrub), stem(3)]],
    [-1, 'dry', [...canopy, stem(1), stem(2), stem(2, 12)], [stem(1), stem(2)]],
    [1, 'wet', [stem(2)], [stem(2)]],
  ].map(([x, height, fine, mid]) => {
    const objects = `fine-${x}`, proxy = `mid-${x}`;
    writeFileSync(join(directory, objects), Buffer.concat(fine));
    writeFileSync(join(directory, proxy), Buffer.concat(mid));
    return { x, z: 0, height, objects, proxy };
  });
  writeFileSync(join(directory, 'world.json'), JSON.stringify({ format:'gam3-ravine-v1', cellSizeM:32,
    heightGridSize:2, terrainMinM:0, terrainMaxM:65535, waterM:8, shrubVariants:'bank-v1', cells }));
  const measure = (...args) => JSON.parse(execFileSync(process.execPath,
    [tool, '--woodland', ...args, directory], { encoding:'utf8' })).reports[0].woodland;
  const { all, byCanopyCover: { open, partial, closed } } = measure();
  assert.equal(all.areaM2, 2048);
  assert.equal(all.understory.ordinaryShrub.retainedFraction, .5);
  assert.equal(open.understory.ordinaryShrub.fineCountsPerPatch.p50, 1);
  assert.equal(open.understory.ordinaryShrub.mediumCountsPerPatch.p50, 0);
  assert.equal(open.understory.ground.retainedFraction, 1);
  assert.equal(partial.understory.ordinaryShrub.retainedFraction, null);
  assert.equal(closed.understory.subcanopy.retainedFraction, 1);
  assert.equal(closed.understory.ordinaryShrub.fineCountsPerPatch.p50, 2);
  assert.equal(closed.understory.ordinaryShrub.retainedFraction, 1);
  assert.equal(measure('--bounds=-60,0,0,32').all.patches, 1);
});
