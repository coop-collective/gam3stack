// Run with node measure-ravine.mjs [--bounds=minX,minZ,maxX,maxZ] [--woodland] [--ground-radius-m=0.135] PACK [PACK ...].
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { paletteHeights, readFinePlacements, readGroundCover, readHeight, readHorizonPage, readManifest, readMediumPlacements } from '../adapters/threejs/format.mjs';

const binM = 4, patchM = 32;
const layers = ['canopy', 'subcanopy', 'shrub', 'ground', 'rock', 'vine'];
const crownRadiusM = { fine: 7.3, mid: 6.1, horizon: 6.1 };
const innerRadiusFraction = 0.6;
const defaultHerbRadiusM = { shrub: 1.22, ground: 0.135 };
const tallCanopyHeightM = 26, minCanopyStemsPerPatch = 3;
const woodlandCover = { openMax: .42, closedMin: .70 };
const woodlandGrade = Math.atan(.5) * 180 / Math.PI;
const understoryLayers = ['subcanopy', 'ordinaryShrub', 'ground'];
const round = x => Number(x.toFixed(4));
const ratio = (n, d) => d ? round(n / d) : null;
const offsets = [[0,-1], [1,-1], [1,0], [1,1], [0,1], [-1,1], [-1,0], [-1,-1]];
const coveragePair = () => ({ missing: 0, extra: 0, shared: 0 });

function recordCoveragePair(pair, source, target) {
  if (source && target) pair.shared++;
  else if (source) pair.missing++;
  else if (target) pair.extra++;
}

function reportCoveragePair({ missing, extra, shared }, bins) {
  return {
    sampleAreaM2: bins * binM ** 2,
    missingFraction: ratio(missing, bins),
    extraFraction: ratio(extra, bins),
    sharedFraction: ratio(shared, bins),
    intersectionOverUnion: ratio(shared, shared + missing + extra),
  };
}

const quantiles = (values, ps = [0.1, 0.5, 0.9, 0.99]) => {
  values.sort((a, b) => a - b);
  return Object.fromEntries(ps.map(p => [`p${Math.round(100 * p)}`, values.length ? round(values[Math.round((values.length - 1) * p)]) : null]));
};

function measureMossCover(mask, { size, originM, texelM }, [minX, minZ, maxX, maxZ]) {
  let sampledTexels = 0, occupiedTexels = 0, sum = 0;
  for (let row = 0; row < size; row++) {
    const z = originM[1] + (row + .5) * texelM;
    if (z < minZ || z >= maxZ) continue;
    for (let col = 0; col < size; col++) {
      const x = originM[0] + (col + .5) * texelM;
      if (x < minX || x >= maxX) continue;
      const weight = mask[row * size + col];
      sampledTexels++;
      if (weight > 0) occupiedTexels++;
      sum += weight;
    }
  }
  return { texelM, sampledTexels, occupiedTexels, sampledAreaM2: sampledTexels * texelM ** 2,
    occupiedAreaM2: occupiedTexels * texelM ** 2, occupiedFraction: ratio(occupiedTexels, sampledTexels),
    meanMaskWeight: ratio(sum, 255 * sampledTexels) };
}

function reportWoodland(patches) {
  const groups = { open: [], partial: [], closed: [] };
  for (const patch of patches) {
    const band = patch.cover <= woodlandCover.openMax ? 'open' : patch.cover >= woodlandCover.closedMin ? 'closed' : 'partial';
    groups[band].push(patch);
  }
  function describe(group) {
    const layer = (name, slot) => {
      const fine = group.map(patch => patch.fine[slot]);
      const medium = group.map(patch => patch.medium[slot]);
      const withFine = fine.filter(count => count > 0).length;
      const represented = medium.filter((count, i) => count > 0 && fine[i] > 0).length;
      return [name, { fineCountsPerPatch: quantiles(fine), mediumCountsPerPatch: quantiles(medium),
        patchesWithFine: withFine, patchesRepresentedInMedium: represented, retainedFraction: ratio(represented, withFine) }];
    };
    return { patches: group.length, areaM2: group.length * patchM ** 2,
      innerCanopyCover: quantiles(group.map(patch => patch.cover)),
      understory: Object.fromEntries(understoryLayers.map(layer)) };
  }
  return { patchM, model: { cover: woodlandCover, maxGentleGrade: .5 }, all: describe(patches),
    byCanopyCover: Object.fromEntries(Object.entries(groups).map(([name, group]) => [name, describe(group)])) };
}

async function analyse(directory, bounds, groundRadiusM, woodland) {
  const herbRadiusM = { ...defaultHerbRadiusM, ground: groundRadiusM };
  const hash=createHash('sha256');
  async function bytes(relative) {
    const data=await readFile(join(directory,relative));
    hash.update(relative+'\0'+data.length+'\0').update(data);
    return data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
  }
  const world = readManifest(JSON.parse(new TextDecoder().decode(await bytes('world.json'))));
  if (world.groundCover) readGroundCover(await bytes(world.groundCover.file), world.groundCover);
  const { cellSizeM: cellM, heightGridSize, waterM } = world;
  if (cellM % binM) throw new Error('The density grid requires cellSizeM divisible by 4 m');
  const extent = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of world.cells) {
    extent[0] = Math.min(extent[0], c.x * cellM);
    extent[1] = Math.min(extent[1], c.z * cellM);
    extent[2] = Math.max(extent[2], (c.x + 1) * cellM);
    extent[3] = Math.max(extent[3], (c.z + 1) * cellM);
  }
  const [x0,z0,x1,z1] = bounds ?? extent;
  const w = (x1-x0)/binM, h = (z1-z0)/binM, n = w*h;
  if (n > 4_194_304) throw new Error('Use --bounds to select at most 4,194,304 bins per measurement');
  const mossCover = world.mossCover && measureMossCover(
    readGroundCover(await bytes(world.mossCover.file), world.mossCover), world.mossCover, bounds ?? extent);
  const intersects = (x,z,size) => x < x1 && x+size > x0 && z < z1 && z+size > z0;
  const outside = (x,z) => x < x0 || x >= x1 || z < z0 || z >= z1;
  const height = new Float32Array(n).fill(NaN), slope = new Float32Array(n);
  const firstPatchX = Math.floor(x0/patchM), firstPatchZ = Math.floor(z0/patchM);
  const patchColumns = Math.ceil(x1/patchM)-firstPatchX, patchRows = Math.ceil(z1/patchM)-firstPatchZ;
  const patchIndex = (x,z) => Math.floor(x/patchM)-firstPatchX+(Math.floor(z/patchM)-firstPatchZ)*patchColumns;
  const canopyHeightSums = new Float64Array(patchColumns*patchRows);
  const woodlandShrubs = woodland && [new Uint32Array(canopyHeightSums.length), new Uint32Array(canopyHeightSums.length)];
  let tallCanopyStems = 0;
  const counts = layers.map(() => new Uint32Array(n));
  let mediumCounts;
  const mediumCliff = { rock: 0, vine: 0 };
  const disks = [new Uint8Array(n), new Uint8Array(n), world.horizon ? new Uint8Array(n) : null];
  const horizonAvailable = world.horizon ? new Uint8Array(n) : null;
  const innerDisks = disks.map(mask => mask ? new Uint8Array(n) : null);
  const herbArea = [new Float32Array(n),new Float32Array(n)];
  const unit = cellM/(heightGridSize-1);
  const hasWater = Number.isFinite(waterM);
  const nearWater = new Uint8Array(n);

  function paint(x,z,r,mask) {
    const minX = Math.max(0, Math.ceil((x-r-x0)/binM-.5));
    const maxX = Math.min(w-1, Math.floor((x+r-x0)/binM-.5));
    const minZ = Math.max(0, Math.ceil((z-r-z0)/binM-.5));
    const maxZ = Math.min(h-1, Math.floor((z+r-z0)/binM-.5));
    for (let iz=minZ; iz<=maxZ; iz++) for (let ix=minX; ix<=maxX; ix++) {
      const dx = x0 + (ix+.5)*binM - x, dz = z0 + (iz+.5)*binM - z;
      if (dx*dx+dz*dz <= r*r) mask[ix+iz*w] = 1;
    }
  }

  for (const cell of world.cells) {
    const ox = cell.x*cellM, oz = cell.z*cellM;
    if (!intersects(ox,oz,cellM)) continue;
    const grid = readHeight(await bytes(cell.height), world);
    const sample = (x,z) => {
      const gx = Math.max(0,Math.min(heightGridSize-1,x/unit)), gz = Math.max(0,Math.min(heightGridSize-1,z/unit));
      const a = Math.min(heightGridSize-2,Math.floor(gx)), b = Math.min(heightGridSize-2,Math.floor(gz));
      const t = gx-a, u = gz-b, i = a+b*heightGridSize;
      const low = grid[i]*(1-t)+grid[i+1]*t, high = grid[i+heightGridSize]*(1-t)+grid[i+heightGridSize+1]*t;
      return low*(1-u)+high*u;
    };
    for (let iz=Math.max(0,(oz-z0)/binM); iz<Math.min(h,(oz+cellM-z0)/binM); iz++) {
      for (let ix=Math.max(0,(ox-x0)/binM); ix<Math.min(w,(ox+cellM-x0)/binM); ix++) {
        const x=x0+(ix+.5)*binM-ox, z=z0+(iz+.5)*binM-oz, i=ix+iz*w;
        const dx=Math.min(unit,x,cellM-x), dz=Math.min(unit,z,cellM-z);
        height[i]=sample(x,z);
        slope[i]=Math.atan(Math.hypot((sample(x+dx,z)-sample(x-dx,z))/(2*dx),
                                     (sample(x,z+dz)-sample(x,z-dz))/(2*dz)))*180/Math.PI;
        if (hasWater && height[i]<=waterM) paint(ox+x,oz+z,16,nearWater);
      }
    }
    const { groups: fine, ivy: fineIvy } = readFinePlacements(await bytes(cell.objects), world);
    const { groups: mid, ivy: mediumIvy } = readMediumPlacements(await bytes(cell.proxy), world);
    const bankBatch = paletteHeights.length;
    if (fine[6].length || mid[0].length) throw new Error('Unexpected placement tier');
    const actualCounts = fine.slice(0, bankBatch).map((poses, slot) => (slot === 6 ? mid[6] : poses).length / 5);
    actualCounts[2] += (fine[bankBatch]?.length ?? 0) / 5;
    actualCounts[5] += (fineIvy?.length ?? 0) / 5;
    if (cell.counts && (cell.counts.length!==bankBatch || cell.counts.some((v,p)=>v!==actualCounts[p])))
      throw new Error(`Placement counts differ from manifest for cell ${cell.x},${cell.z}`);
    for (const batch of [1, 2, 3, bankBatch]) {
      const group = mid[batch];
      if (!group?.length) continue;
      const slot = batch === bankBatch ? 2 : batch;
      mediumCounts ??= [];
      const bins = mediumCounts[slot-1] ??= new Uint32Array(n);
      for (let j=0; j<group.length; j+=5) {
        const x=ox+group[j], z=oz+group[j+2];
        if (outside(x,z)) continue;
        bins[Math.floor((x-x0)/binM)+Math.floor((z-z0)/binM)*w]++;
        if (woodlandShrubs && batch === 2) woodlandShrubs[1][patchIndex(x,z)]++;
      }
    }
    for (const [slot, group] of [[4, mid[4]], [5, mid[5]], [5, mediumIvy ?? []]]) {
      for (let j=0; j<group.length; j+=5) {
        if (!outside(ox + group[j], oz + group[j+2])) mediumCliff[layers[slot]]++;
      }
    }
    for (const [batch, poses] of [...fine.entries(), [5, fineIvy ?? []]]) {
      const p = batch === bankBatch ? 2 : batch;
      const group = p===6 ? mid[6] : poses;
      for (let j=0; j<group.length; j+=5) {
        const x=ox+group[j], z=oz+group[j+2];
        if (outside(x,z)) continue;
        const i=Math.floor((x-x0)/binM)+Math.floor((z-z0)/binM)*w;
        if (p<6) counts[p][i]++;
        if (woodlandShrubs && batch === 2) woodlandShrubs[0][patchIndex(x,z)]++;
        if (p===0) {
          const stemHeight = paletteHeights[0]*group[j+4];
          canopyHeightSums[patchIndex(x,z)] += stemHeight;
          if (stemHeight>=tallCanopyHeightM) tallCanopyStems++;
        }
        if (p===2 || p===3) herbArea[p-2][i]+=Math.PI*(herbRadiusM[layers[p]]*group[j+4])**2;
        if (p===0 || p===6) {
          const tier=p===0 ? 0 : 1, r=(tier===0 ? crownRadiusM.fine : crownRadiusM.mid)*group[j+4];
          paint(x,z,r,disks[tier]);
          paint(x,z,r*innerRadiusFraction,innerDisks[tier]);
        }
      }
    }
  }
  if (world.horizon) {
    const span=world.horizon.pageCells, size=span*cellM, owners=new Map();
    for (const c of world.cells) {
      const pageKey=`${Math.floor(c.x/span)},${Math.floor(c.z/span)}`;
      if (!owners.has(pageKey)) owners.set(pageKey,new Set());
      owners.get(pageKey).add(`${c.x},${c.z}`);
    }
    for (const page of world.horizon.pages) {
      if (!intersects(page.x*size,page.z*size,size)) continue;
      const expected=owners.get(`${page.x},${page.z}`);
      if (!expected) throw new Error(`Horizon page ${page.data} has no manifest cells`);
      for (const c of readHorizonPage(await bytes(page.data),world,{...page,expected})) {
        const ox=c.x*cellM,oz=c.z*cellM;
        if (!intersects(ox,oz,cellM)) continue;
        const minX=Math.max(0,(ox-x0)/binM),maxX=Math.min(w,(ox+cellM-x0)/binM);
        for (let iz=Math.max(0,(oz-z0)/binM); iz<Math.min(h,(oz+cellM-z0)/binM); iz++)
          horizonAvailable.fill(1,iz*w+minX,iz*w+maxX);
        for (let j=0; j<c.crowns.length; j+=5) {
          const x=c.x*cellM+c.crowns[j], z=c.z*cellM+c.crowns[j+2];
          if (!outside(x,z)) {
            const r=crownRadiusM.horizon*c.crowns[j+4];
            paint(x,z,r,disks[2]);
            paint(x,z,r*innerRadiusFraction,innerDisks[2]);
          }
        }
      }
    }
  }

  function makeRegion() {
    return { bins:0, horizonBins:0, totals:Array(6).fill(0), occupied:Array(6).fill(0), cover:[0,0,0], inner:[0,0,0],
      herbs:[0,0], threeStrata:0,
      mediumTotals:[0,0,0], mediumOccupied:[0,0,0],
      fineToMid: { outer: coveragePair(), inner: coveragePair() },
      midToHorizon: { outer: coveragePair(), inner: coveragePair() } };
  }
  function record(region,i) {
    region.bins++;
    recordCoveragePair(region.fineToMid.outer, disks[0][i], disks[1][i]);
    recordCoveragePair(region.fineToMid.inner, innerDisks[0][i], innerDisks[1][i]);
    if (horizonAvailable?.[i]) {
      region.horizonBins++;
      recordCoveragePair(region.midToHorizon.outer, disks[1][i], disks[2][i]);
      recordCoveragePair(region.midToHorizon.inner, innerDisks[1][i], innerDisks[2][i]);
    }
    for (let p=0; p<6; p++) {
      region.totals[p]+=counts[p][i];
      if (counts[p][i]) region.occupied[p]++;
    }
    if (mediumCounts) {
      for (const [p, bins] of mediumCounts.entries()) {
        if (!bins) continue;
        region.mediumTotals[p] += bins[i];
        if (bins[i]) region.mediumOccupied[p]++;
      }
    }
    for (let t=0; t<3; t++) {
      if (t===2 && !horizonAvailable?.[i]) continue;
      if (disks[t]?.[i]) region.cover[t]++;
      if (innerDisks[t]?.[i]) region.inner[t]++;
    }
    region.herbs[0]+=herbArea[0][i]; region.herbs[1]+=herbArea[1][i];
    if (counts[0][i] && counts[1][i] && (counts[2][i] || counts[3][i])) region.threeStrata++;
  }
  function report(region) {
    const areaM2=region.bins*binM**2;
    const describe = (placements, occupied) => ({ placements, perHa:ratio(placements*10000,areaM2),
      occupiedBinFraction:ratio(occupied,region.bins) });
    return { areaM2, horizonSampleAreaM2:horizonAvailable ? region.horizonBins*binM**2 : null,
      layers:Object.fromEntries(layers.map((name,p) => [name, describe(region.totals[p],region.occupied[p])])),
      ...(mediumCounts?.[0] || mediumCounts?.[1] ? { mediumUnderstory: Object.fromEntries(layers.slice(1, 3).map((name,p) =>
        [name,describe(region.mediumTotals[p],region.mediumOccupied[p])])) } : {}),
      ...(mediumCounts?.[2] ? { mediumGround: describe(region.mediumTotals[2],region.mediumOccupied[2]) } : {}),
      estimatedCanopyFootprintFraction:Object.fromEntries(['fine','mid','horizon'].map((name,t) =>
        [name,disks[t] ? ratio(region.cover[t],t===2 ? region.horizonBins : region.bins) : null])),
      estimatedInnerCanopyFootprintFraction:Object.fromEntries(['fine','mid','horizon'].map((name,t) =>
        [name,disks[t] ? ratio(region.inner[t],t===2 ? region.horizonBins : region.bins) : null])),
      canopyFootprintAgreement: {
        fineToMid: {
          outer: reportCoveragePair(region.fineToMid.outer, region.bins),
          inner: reportCoveragePair(region.fineToMid.inner, region.bins),
        },
        midToHorizon: horizonAvailable ? {
          outer: reportCoveragePair(region.midToHorizon.outer, region.horizonBins),
          inner: reportCoveragePair(region.midToHorizon.inner, region.horizonBins),
        } : null,
      },
      estimatedSummedHerbFootprintToArea:{ shrub:ratio(region.herbs[0],areaM2),ground:ratio(region.herbs[1],areaM2) },
      coLocatedThreeStrataFraction:ratio(region.threeStrata,region.bins) };
  }
  const all=makeRegion(), land=makeRegion(), bank=makeRegion(), ridge=makeRegion();
  const elevations=[], slopes=[], reliefs=[];
  let slope45=0, slope65=0, ridgeEligible=0;
  for (let iz=0; iz<h; iz++) for (let ix=0; ix<w; ix++) {
    const i=ix+iz*w,g=height[i];
    if (!Number.isFinite(g)) continue;
    record(all,i);
    elevations.push(g); slopes.push(slope[i]);
    slope45+=Number(slope[i]>=45); slope65+=Number(slope[i]>=65);
    const wet=hasWater && g<=waterM;
    if (!wet) {
      record(land,i);
      if (nearWater[i]) record(bank,i);
    }
    if (ix>=4 && ix<w-4 && iz>=4 && iz<h-4) {
      let lo=g,hi=g;
      for (const [dx,dz] of offsets) {
        const y=height[i+4*dx+4*dz*w]; lo=Math.min(lo,y); hi=Math.max(hi,y);
      }
      if (Number.isFinite(hi-lo)) reliefs.push(hi-lo);
    }
    if (!wet && ix>=8 && ix<w-8 && iz>=8 && iz<h-8) {
      let sum=0;
      for (const [dx,dz] of offsets) {
        const r=dx && dz ? 6 : 8;
        sum+=height[i+r*dx+r*dz*w];
      }
      if (Number.isFinite(sum)) {
        ridgeEligible++;
        if (hasWater && g>=waterM+32 && g-sum/8>=4) record(ridge,i);
      }
    }
  }
  if (!all.bins) throw new Error('Bounds do not contain any sampled terrain');

  const views=[];
  for (const {name,eye,target} of world.views ?? []) {
    const [x,,z]=eye, dx=target[0]-x, dz=target[2]-z, length=Math.hypot(dx,dz);
    const sector=makeRegion();
    if (length>0) {
      for (let iz=Math.max(0,Math.floor((z-32-z0)/binM)); iz<Math.min(h,Math.ceil((z+32-z0)/binM)); iz++) {
        for (let ix=Math.max(0,Math.floor((x-32-x0)/binM)); ix<Math.min(w,Math.ceil((x+32-x0)/binM)); ix++) {
          const sx=x0+(ix+.5)*binM-x, sz=z0+(iz+.5)*binM-z, d=Math.hypot(sx,sz), i=ix+iz*w;
          if (Number.isFinite(height[i]) && d>=2 && d<=32 && (sx*dx+sz*dz)/(d*length)>=Math.cos(35*Math.PI/180)) record(sector,i);
        }
      }
    }
    const cellHeight=outside(x,z) ? NaN : height[Math.floor((x-x0)/binM)+w*Math.floor((z-z0)/binM)];
    views.push({ name, eye, eyeAboveNearestTerrainSampleM:Number.isFinite(cellHeight) ? round(eye[1]-cellHeight):null, ...report(sector) });
  }

  const patchValues=layers.map(()=>[]), side=patchM/binM;
  const woodlandPatches = [];
  const canopyMeans = new Float64Array(canopyHeightSums.length).fill(NaN);
  let eligiblePatches=0, adjacentPairs=0, meanX=0, meanY=0, sumXX=0, sumYY=0, sumXY=0;
  // Running centered sums avoid cancellation for nearly uniform stands.
  function recordCanopyPair(x,y) {
    if (!Number.isFinite(x)) return;
    adjacentPairs++;
    const dx=x-meanX, dy=y-meanY;
    meanX+=dx/adjacentPairs; meanY+=dy/adjacentPairs;
    sumXX+=dx*(x-meanX); sumYY+=dy*(y-meanY); sumXY+=dx*(y-meanY);
  }
  for (let z=Math.ceil(z0/patchM)*patchM; z+patchM<=z1; z+=patchM) for (let x=Math.ceil(x0/patchM)*patchM; x+patchM<=x1; x+=patchM) {
    const totals=layers.map(()=>0);
    let complete=true;
    let dry = true, gentleBins = 0, coveredBins = 0, mediumSubcanopy = 0, mediumGround = 0;
    for (let a=0; a<side; a++) for (let b=0; b<side; b++) {
      const i=(x-x0)/binM+b+((z-z0)/binM+a)*w;
      if (!Number.isFinite(height[i])) complete=false;
      for (let p=0; p<6; p++) totals[p]+=counts[p][i];
      if (woodlandShrubs) {
        if (hasWater && (height[i] <= waterM || nearWater[i])) dry = false;
        if (slope[i] <= woodlandGrade) gentleBins++;
        coveredBins += innerDisks[0][i];
        mediumSubcanopy += mediumCounts?.[0]?.[i] ?? 0;
        mediumGround += mediumCounts?.[2]?.[i] ?? 0;
      }
    }
    if (!complete) continue;
    const patch = patchIndex(x,z);
    for (let p=0; p<6; p++) patchValues[p].push(totals[p]);
    if (woodlandShrubs && dry && gentleBins > side ** 2 / 2) {
      woodlandPatches.push({ cover: coveredBins / side ** 2,
        fine: [totals[1], woodlandShrubs[0][patch], totals[3]],
        medium: [mediumSubcanopy, woodlandShrubs[1][patch], mediumGround] });
    }
    if (totals[0]>=minCanopyStemsPerPatch) {
      const i=patch, mean=canopyHeightSums[i]/totals[0];
      canopyMeans[i]=mean;
      eligiblePatches++;
      if (i%patchColumns>0) recordCanopyPair(canopyMeans[i-1],mean);
      if (i>=patchColumns) recordCanopyPair(canopyMeans[i-patchColumns],mean);
    }
  }
  const patches=patchValues[0].length;
  const variation=Object.fromEntries(layers.map((name,p) => {
    const vals=patchValues[p], mean=vals.reduce((a,b)=>a+b,0)/patches;
    const sd=Math.sqrt(vals.reduce((a,b)=>a+(b-mean)**2,0)/patches);
    return [name,{mean:patches ? round(mean) : null, coefficientOfVariation:ratio(sd,mean), ...quantiles(vals)}];
  }));
  return {pack:directory, sampledInputSha256:hash.digest('hex'), herbRadiusM, seed:world.seed??null, boundsM:[x0,z0,x1,z1], waterM:waterM??null,
    ...(mossCover ? { mossCover } : {}),
    ...(woodland ? { woodland: reportWoodland(woodlandPatches) } : {}),
    ...(mediumCliff.rock || mediumCliff.vine ? { mediumCliff } : {}),
    terrain:{ areaM2:all.bins*binM**2, elevationM:quantiles(elevations), slopeDegrees:quantiles(slopes),
      slope45OrMoreFraction:ratio(slope45,all.bins), slope65OrMoreFraction:ratio(slope65,all.bins),
      relief32m:{areaM2:reliefs.length*binM**2,...quantiles(reliefs)}, ridgeTestAreaM2:ridgeEligible*binM**2 },
    regions:{all:report(all),land:report(land),creekBank:hasWater ? report(bank):null, ridge:hasWater ? report(ridge):null},
    canopyHeight:{tallThresholdM:tallCanopyHeightM, tallStems:tallCanopyStems, minStemsPerPatch:minCanopyStemsPerPatch,
      eligiblePatches, adjacentPairs, adjacentMeanHeightCorrelation:sumXX>0 && sumYY>0 ? round(sumXY/Math.sqrt(sumXX*sumYY)) : null},
    patchVariation:{patchAreaM2:patchM**2, completePatches:patches, sampledAreaM2:patches*patchM**2, countsPerPatch:variation},
    foregroundSectors:views };
}

const args=process.argv.slice(2), paths=[];
let bounds, woodland = false, groundRadiusM=defaultHerbRadiusM.ground;
for (const arg of args) {
  if (arg.startsWith('--bounds=')) {
    bounds=arg.slice(9).split(',').map(Number);
    if (bounds.length!==4 || bounds.some(v=>!Number.isSafeInteger(v) || v%binM) ||
        bounds[0]>=bounds[2] || bounds[1]>=bounds[3]) throw new Error('Bounds must be ordered and aligned to the 4 m grid');
  } else if (arg === '--woodland') {
    woodland = true;
  } else if (arg.startsWith('--ground-radius-m=')) {
    groundRadiusM=Number(arg.slice('--ground-radius-m='.length));
    if (!(groundRadiusM>0) || !Number.isFinite(groundRadiusM)) throw new Error('Ground radius must be a positive finite number of metres');
  } else if (arg.startsWith('-')) throw new Error(`Unknown option ${arg}`);
  else paths.push({directory:arg,groundRadiusM});
}
if (!paths.length) throw new Error('Run node measure-ravine.mjs [--bounds=minX,minZ,maxX,maxZ] [--woodland] [--ground-radius-m=0.135] PACK_DIR [PACK_DIR ...]');
const reports=[];
for (const pack of paths) reports.push(await analyse(pack.directory,bounds,pack.groundRadiusM,woodland));
console.log(JSON.stringify({format:'gam3-ravine-density-v1', binM, crownRadiusM, innerRadiusFraction, defaultHerbRadiusM, reports},null,2));
