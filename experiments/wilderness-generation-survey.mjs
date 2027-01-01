// Static wilderness-generation comparison (research only; no production rule changes).
// D = previous two-centre reference; E = cleared core + outer continuous old-growth;
// F = E + natural sparse transition belt. Sizes 22/36/64, fresh t=0 worlds, no time advance.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=')[1]??d;
const seeds=arg('seeds','1-19,719').split(',').flatMap(part=>{
 if(part.includes('-')){const [a,b]=part.split('-').map(Number);return Array.from({length:b-a+1},(_,i)=>a+i)}
 return [Number(part)];
}).filter(Number.isInteger);
const sizes=arg('sizes','22,36,64').split(',').map(Number);
const layouts=arg('layouts','raw').split(',');
const output=arg('out',''), csv=arg('csv','');
assert.ok(sizes.every(s=>[22,36,64].includes(s)));
assert.ok(layouts.every(l=>['raw','current'].includes(l)));
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const git=(...a)=>execFileSync('git',a,{encoding:'utf8'}).trim();
const source={head:git('rev-parse','HEAD'),sourceTree:git('rev-parse','HEAD:src'),htmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url)))};

const f2Scale=Number(arg('f2scale','2.6'));const f2Trans=Number(arg('f2-trans','0.36'));const f2Outer=Number(arg('f2-outer','0.46'));const f2Alpha=Number(arg('f2-alpha','1'));const f3AlphaNear=Number(arg('f3-alpha-near','0.6'));const f3AlphaOuter=Number(arg('f3-alpha-outer','1.0'));const variantKeys=arg('variants','D,E,F,F2,F3').split(',');
const mapsOut=arg('maps','');const mapSeeds=arg('map-seeds','719').split(',').map(Number);const mapSizes=arg('map-sizes','36').split(',').map(Number);const mapVariants=arg('map-variants','F,F2').split(',');
const noiseCode=scale=>`
 const f2hash=(ix,iz)=>{let h=(Math.imul(ix|0,374761393)+Math.imul(iz|0,668265263)+Math.imul(worldSeed>>>0,1442695041))|0;h=Math.imul(h^(h>>>13),1274126177);h^=h>>>16;return (h>>>0)/4294967296};
 const f2val=(x,z)=>{const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz,sx=fx*fx*(3-2*fx),sz=fz*fz*(3-2*fz);const a=f2hash(ix,iz),b=f2hash(ix+1,iz),c=f2hash(ix,iz+1),d=f2hash(ix+1,iz+1);return (a+(b-a)*sx)*(1-sz)+(c+(d-c)*sx)*sz};
 const f2noise=(x,z)=>{let n=0,amp=1,tot=0;const fr=[1,2.03,4.1];for(let o=0;o<3;o++){const f=fr[o]/${scale};n+=f2val(x*f+(worldSeed%97)*0.31+o*17.3,z*f+(worldSeed%89)*0.37+o*9.7)*amp;tot+=amp;amp*=.5}return n/tot};
 const f2u=(x,z)=>{const ix=Math.round(x*2),iz=Math.round(z*2);let h=(Math.imul(ix|0,668265263)+Math.imul(iz|0,2246822519)+Math.imul((worldSeed>>>0)^0x9e3779b9,3266489917))|0;h=Math.imul(h^(h>>>15),2246822519);h^=h>>>13;return (h>>>0)/4294967296};
`;
const postNoise=(an,ao)=>`const zoneTotal=[0,0];for(const t of cells){if(t.type==='water')continue;const rr=Math.hypot(t.wx,t.wz);if(rr<=6.2||(Math.abs(t.wx)<4.5&&Math.abs(t.wz)<4.5))continue;zoneTotal[rr<=11.2?0:1]++;}for(const band of [0,1]){const frac=band===0?${f2Trans}:${f2Outer};const k=Math.round(zoneTotal[band]*frac);const alpha=band===0?${an}:${ao};const raw=cells.filter(t=>t._cand&&t._band===band).sort((a,b)=>b._noise-a._noise||a.z-b.z||a.x-b.x);const n=raw.length;for(let i=0;i<n;i++){const q=n>1?(n-1-i)/(n-1):0.5;raw[i]._score=alpha*q+(1-alpha)*raw[i]._rand;}raw.sort((a,b)=>b._score-a._score||a.z-b.z||a.x-b.x);for(let i=0;i<Math.min(k,n);i++){const t=raw[i];t.type='forest';buckets[t.z*width+t.x]='forest';}}for(const t of cells){delete t._cand;delete t._band;delete t._noise;delete t._rand;delete t._score;}`;
const variants={
 D:{label:'双森林中心（上一轮 D 参考）',radiusInfo:{core:6.2},
   terrain:"const dg=Math.hypot(wx-2,wz-7),dl=Math.hypot(wx+3,wz+6);const forestP=dg<=6.8?.62:(dl<=5.6?.46:0);if(plaza)type='grass';else if(waterCorner)type='water';else if(r<forestP&&(dg<=6.8||dl<=5.6)&&Math.hypot(wx+5,wz-2)>4)type='forest';else if(r<.25)type='rock';",
   treePrep:"const dg=Math.hypot(t.wx-2,t.wz-7);const nTreesForCell=dg<=6.8?2:3;"},
 E:{label:'中央开拓地 + 外围连续原始密林（核心半径6.2；外围0.45覆盖3棵/格）',
   terrain:"const rr=Math.hypot(wx,wz);if(plaza)type='grass';else if(waterCorner)type='water';else if(r<.08)type='rock';else if(rr<=6.2)type='grass';else if(r<.08+.45)type='forest';",
   treePrep:"const nTreesForCell=3;"},
 F:{label:'E + 近郊自然疏林过渡带（核心6.2；过渡6.2–11.2 0.50覆盖2棵/格；外围>11.2 0.45覆盖3棵/格）',
   terrain:"const rr=Math.hypot(wx,wz);if(plaza)type='grass';else if(waterCorner)type='water';else if(r<.08)type='rock';else if(rr<=6.2)type='grass';else if(rr<=11.2){if(r<.08+.50)type='forest';}else if(r<.08+.45)type='forest';",
   treePrep:"const rr=Math.hypot(t.wx,t.wz);const nTreesForCell=rr<=11.2?2:3;"},
 F2:{label:'F + 空间相关低频噪声（3层 value noise，按区域分位保持森林覆盖率）',
   terrain:`const rr=Math.hypot(wx,wz);if(plaza)type='grass';else if(waterCorner)type='water';else if(r<.08)type='rock';else if(rr<=6.2)type='grass';else{cand=true;candBand=rr<=11.2?0:1;candNoise=f2noise(wx,wz);candRand=f2u(wx,wz);}`,
   treePrep:"const rr=Math.hypot(t.wx,t.wz);const nTreesForCell=rr<=11.2?2:3;",
   noiseScale:f2Scale,
   postTerrain:postNoise(f2Alpha,f2Alpha)},
 F3:{label:'F + 径向空间相关（近郊较弱、外围强聚集；按带分位保持覆盖）',
   terrain:`const rr=Math.hypot(wx,wz);if(plaza)type='grass';else if(waterCorner)type='water';else if(r<.08)type='rock';else if(rr<=6.2)type='grass';else{cand=true;candBand=rr<=11.2?0:1;candNoise=f2noise(wx,wz);candRand=f2u(wx,wz);}`,
   treePrep:"const rr=Math.hypot(t.wx,t.wz);const nTreesForCell=rr<=11.2?2:3;",
   noiseScale:f2Scale,
   postTerrain:postNoise(f3AlphaNear,f3AlphaOuter)},
};
const coreRadius={D:6.2,E:6.2,F:6.2,F2:6.2,F3:6.2};

function terrainFunction(v){
 return `function generateWorldTerrain(worldSeed,width,height,frontierVersion=FRONTIER_VERSION){
 let state=(worldSeed>>>0);
 const next=()=>{state=(state*1664525+1013904223)>>>0;return state/4294967296};
 const hw=width/2,hh=height/2;
${v.noiseScale?noiseCode(v.noiseScale):''}
 const cells=[],buckets=[];
 for(let z=0;z<height;z++)for(let x=0;x<width;x++){
  const wx=x-hw+.5,wz=z-hh+.5,r=next();let type='grass';let cand=false,candBand=0,candNoise=0,candRand=0;
  const plaza=Math.abs(wx)<4.5&&Math.abs(wz)<4.5;
  const waterCorner=(x<3&&z<7)||(x>=width-4&&z>=height-7);
  ${v.terrain}
  const y=heightAt(wx,wz);const t={x,z,wx,wz,type,build:null,road:false,bridge:false,roadSite:false,y,_cand:cand,_band:candBand,_noise:candNoise,_rand:candRand};
  cells.push(t);buckets.push(type==='water'?'water':type==='forest'?'forest':(type==='rock'||r>.5)?'grass':'grass2');
 }
 ${v.postTerrain||''}
 const trees=[],allTreeSlots=[];
 for(const t of cells)if(t.type==='forest'){
  ${v.treePrep||''}
  for(let k=0;k<3;k++){
   const id=allTreeSlots.length;
   allTreeSlots.push({keep:k<${v.treePrep?'nTreesForCell':'resourceCellCount(worldSeed,t.z*width+t.x,0x7cd4e223)'},id,species:'oak',x:t.wx+(next()-.5)*.65,z:t.wz+(next()-.5)*.65,s:.75+next()*.55,cell:t.z*width+t.x,ageSeasons:8,health:1,state:'mature',planted:false,renderSlot:id});
  }
 }
 for(const p of allTreeSlots){p.rot=next()*6.28;if(p.keep){delete p.keep;p.id=p.renderSlot=trees.length;trees.push(p)}}
 for(const t of cells)if(t.type==='rock'){t.rockInitial=t.rockRemaining=resourceCellCount(worldSeed,t.z*width+t.x,0x4af321b2);const oldCount=4+Math.floor(next()*3);for(let k=0;k<oldCount*8;k++)next();}
 const shoreDraws=Math.max(1,Math.round(width*height/484*90));
 for(let i=0;i<shoreDraws*6;i++)next();
 if(false&&frontierVersion===1)prepareFrontierLayout(worldSeed,width,height,cells,trees,buckets);
 return {seed:worldSeed>>>0,width,height,grid:cells,treePositions:trees,tileBuckets:buckets,rngState:state};
}`;
}
function sourcePatch(v,layout,size){
 return src=>{
  if(size>36){
   const a='const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=36;';
   assert.equal(src.split(a).length,2,'world max constant not found');
   src=src.replace(a,'const WORLD_MIN_SIZE=18, WORLD_MAX_SIZE=128;');
  }
  const a=src.indexOf('function generateWorldTerrain('),b=src.indexOf('function createWorld(',a);
  assert.ok(a>=0&&b>a,'terrain function not found');
  src=src.slice(0,a)+terrainFunction(v)+'\n'+src.slice(b);
  if(layout==='current'){
   const needle='if(false&&frontierVersion===1)prepareFrontierLayout(worldSeed,width,height,cells,trees,buckets);';
   assert.ok(src.includes(needle));
   src=src.replace(needle,'if(frontierVersion===1)prepareFrontierLayout(worldSeed,width,height,cells,trees,buckets);');
  }
  return src;
 };
}
const probe=`
function fgRoute(ap,start){
 if(!ap||!start)return null;
 const points=ap.path.map(p=>({x:p.x,z:p.z})),lane=walkingLane(points.map(p=>({...p})));
 const gridPath=[];let d=0,prev={x:start.x,z:start.z};
 for(const q of lane){d+=Math.hypot(q.x-prev.x,q.z-prev.z);prev=q}
 for(const q of points){const k=[Math.floor(q.x+HALF_W),Math.floor(q.z+HALF_H)];if(!gridPath.length||k[0]!==gridPath.at(-1)[0]||k[1]!==gridPath.at(-1)[1])gridPath.push(k)}
 return {pathCells:gridPath.length,weightedCost:ap.pathCost??null,worldDistance:d};
}
function fgRouteAt(b,v,proposed){
 const footprint=new Set(footprintCells(b.type,b.x,b.z,b.rot)),oldWalkable=walkable;
 if(proposed)walkable=(x,z)=>oldWalkable(x,z)&&!footprint.has(grid[z*GRID_W+x]);
 try{
  const site=buildingApproach(b,v,'worker');
  const end=site?.path.at(-1),cargo=end&&{x:end.x,z:end.z,lot:{kind:'food',foodKind:'vegetable',amount:1}},haul=cargo&&stockpileApproach(cargo);
  return {site:fgRoute(site,v),siteToDepot:fgRoute(haul,cargo)};
 }finally{walkable=oldWalkable}
}
function fgForest(at,foot){
 const isLumber=at.type==='lumber',radius=isLumber?FORESTRY_RADIUS:FOREST_FOOD_RADIUS;
 const geom=forestCandidateIndex?null:null;
 const raw=isLumber?forestryCandidates(at,{footprint:foot,cut:true,plant:true}):null;
 const ids=isLumber?raw.cut.map(p=>p.id):forageRangeIds(at,foot);
 let data={workable:ids.length,workableTreeIds:ids};
 if(!isLumber){
  const after=forageRangeStats(at,foot),before=forageRangeStats(at);
  data.seasonCapacity=after.seasonCapacity;data.seasonCapacityBefore=before.seasonCapacity;data.seasonCapacityLost=before.seasonCapacity-after.seasonCapacity;data.foodCells=after.forestCells;
 }
 return data;
}
globalThis.__experimentProbe={surveyForest:fgForest,surveyRouteAt:fgRouteAt,treeStateOf};
`;
const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const quant=(xs,p)=>{const a=[...xs].sort((x,y)=>x-y);return a.length?a[Math.min(a.length-1,Math.max(0,Math.floor((a.length-1)*p)))]:null};

function analyze(sim,api,variant,size,seed){
 const p=sim.experimentProbe,obs=api.observe();
 const trees=sim.treeRecords.filter(t=>p.treeStateOf(t)==='mature');
 const forestCells=sim.grid.filter(t=>t.type==='forest').length;
 const W=size,H=size,isF=i=>sim.grid[i].type==='forest',isWater=i=>sim.grid[i].type==='water';
 let nbForest=0,nbTotal=0,ffPairs=0,landPairs=0;
 const seen=new Uint8Array(W*H),patchSizes=[];
 for(let z=0;z<H;z++)for(let x=0;x<W;x++){
  const i=z*W+x;if(isWater(i))continue;
  for(const [dx,dz] of [[1,0],[0,1]]){const nx=x+dx,nz=z+dz;if(nx>=W||nz>=H)continue;const j=nz*W+nx;if(isWater(j))continue;landPairs++;if(isF(i)&&isF(j))ffPairs++;}
  if(isF(i))for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const nx=x+dx,nz=z+dz;if(nx<0||nz<0||nx>=W||nz>=H)continue;const j=nz*W+nx;if(isWater(j))continue;nbTotal++;if(isF(j))nbForest++;}
 }
 for(let i=0;i<W*H;i++){if(seen[i]||!isF(i))continue;let q=[i],sz=0;seen[i]=1;while(q.length){const c=q.pop();sz++;const x=c%W,z=(c/W)|0;for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const nx=x+dx,nz=z+dz;if(nx<0||nz<0||nx>=W||nz>=H)continue;const j=nz*W+nx;if(!seen[j]&&isF(j)){seen[j]=1;q.push(j);}}}patchSizes.push(sz);}
 patchSizes.sort((a,b)=>b-a);
 const coreR=coreRadius[variant.key];
 // distance bands from central depot centre (1.8,1.8), matching game geometry
 const bands=[0,0,0,0];
 for(const t of trees){const d=Math.hypot(t.x-1.8,t.z-1.8);const i=d<=8?0:d<=14?1:d<=22?2:3;bands[i]++;}
 function sites(type){
  const out=[],anchors=api.sites(type,sim.grid.length*4);
  for(const [x,z,rot0] of anchors){
   const groups=new Map();
   for(let rot=0;rot<4;rot++)if(sim.canPlace(type,x,z,rot)){
    const cells=sim.footprintCells(type,x,z,rot),ids=cells.map(t=>t.z*size+t.x).sort((a,b)=>a-b),key=ids.join(',');
    if(!groups.has(key))groups.set(key,{rot,cells});groups.get(key).rot=rot;
   }
   for(const g of groups.values()){
    const b={type,x,z,rot:g.rot};out.push({type,x,z,rot:g.rot,forest:p.surveyForest(b,new Set(g.cells))});
   }
  }
  return out;
 }
 const sG=sites('gather'),sL=sites('lumber');
 const nearG=sG.filter(s=>Math.hypot(s.x,s.z)<=8);
 const nearL=sL.filter(s=>Math.hypot(s.x,s.z)<=8);
 const pickG=rs=>[...rs].sort((a,b)=>b.forest.seasonCapacity-a.forest.seasonCapacity||b.forest.workable-a.forest.workable||a.x-b.x||a.z-b.z)[0];
 const pickL=rs=>[...rs].sort((a,b)=>b.forest.workable-a.forest.workable||a.x-b.x||a.z-b.z)[0];
 const nearBestG=pickG(nearG),globalBestG=pickG(sG),nearBestL=pickL(nearL),globalBestL=pickL(sL);
 const treeById=new Map(sim.treeRecords.map(t=>[t.id,t]));
 const mkQuota=g=>{const counts=new Map();for(const id of g?.forest.workableTreeIds||[]){const c=treeById.get(id)?.cell;if(c!=null)counts.set(c,(counts.get(c)||0)+1)}return removed=>{let q=0;for(const [cell,n] of counts){let left=n;for(const id of removed){if(treeById.get(id)?.cell===cell)left--}q+=Math.min(.5*Math.max(0,left),1)}return q}};
 const gIds=nearBestG?.forest.workableTreeIds||[];
 const overlapWith=(l)=>{if(!l)return 0;const set=new Set(l.forest.workableTreeIds||[]);return gIds.length?gIds.filter(id=>set.has(id)).length/gIds.length:0};
 const residualAfter10=bestL=>{if(!nearBestG||!bestL)return nearBestG?.forest.seasonCapacity??0;const q=mkQuota(nearBestG),lSet=new Set(bestL.forest.workableTreeIds||[]);const cuts=gIds.filter(id=>lSet.has(id)).slice(0,10);return nearBestG.forest.seasonCapacity-(q([])-q(new Set(cuts)))};
 const routeFor=g=>g?p.surveyRouteAt({type:'gather',x:g.x,z:g.z,rot:g.rot},sim.villagers[0],true)?.siteToDepot:null;
 const nearRoute=routeFor(nearBestG),globalRoute=routeFor(globalBestG);
 const nearGood16=nearG.filter(s=>s.forest.seasonCapacity>=16-1e-9).length,nearGoodTarget=nearG.filter(s=>s.forest.seasonCapacity>=64/3-1e-9).length;
 return {
  seed,size,variant:variant.key,label:variant.label,layout:'raw',
  totalMature:trees.length,forestCells,totalTrees:sim.treeRecords.length,
  forestNeighborRate:nbTotal?nbForest/nbTotal:0,forestAdjPairShare:landPairs?ffPairs/landPairs:0,forestPatchCount:patchSizes.length,forestPatchMeanSize:patchSizes.length?forestCells/patchSizes.length:0,forestPatchLargest:patchSizes[0]||0,forestPatchDensity:forestCells?patchSizes.length/forestCells*100:0,
  outerMature:trees.filter(t=>Math.hypot(t.x,t.z)>coreR).length,
  treesBand0:bands[0],treesBand1:bands[1],treesBand2:bands[2],treesBand3:bands[3],
  legalGatherSites:sG.length,legalLumberSites:sL.length,nearLegalGatherSites:nearG.length,
  nearBestGatherCap:nearBestG?.forest.seasonCapacity??0,nearBestGatherX:nearBestG?.x??null,nearBestGatherZ:nearBestG?.z??null,
  nearBestGatherMature:nearBestG?.forest.matureBefore??null,nearBestGatherFoodCells:nearBestG?.forest.foodCells??null,
  nearGood16Share:nearG.length?nearGood16/nearG.length:0,nearTargetShare:nearG.length?nearGoodTarget/nearG.length:0,
  globalBestGatherCap:globalBestG?.forest.seasonCapacity??0,globalBestGatherX:globalBestG?.x??null,globalBestGatherZ:globalBestG?.z??null,
  globalBestGatherDepotDistance:globalBestG?Math.hypot(globalBestG.x-1.8,globalBestG.z-1.8):null,
  nearBestGatherPathCells:nearRoute?.pathCells??null,nearBestGatherPathWorldDistance:nearRoute?.worldDistance??null,
  globalBestGatherPathCells:globalRoute?.pathCells??null,globalBestGatherPathWorldDistance:globalRoute?.worldDistance??null,
  nearBestLumberWorkable:nearBestL?.forest.workable??0,globalBestLumberWorkable:globalBestL?.forest.workable??0,
  globalBestLumberX:globalBestL?.x??null,globalBestLumberZ:globalBestL?.z??null,
  overlapNearLumber:overlapWith(nearBestL),overlapGlobalLumber:overlapWith(globalBestL),
  residualAfter10NearLumber:residualAfter10(nearBestL),residualAfter10GlobalLumber:residualAfter10(globalBestL),
 };
}
const mode=arg('mode','static');
function evalNearSites(sim,api,type){
 const p=sim.experimentProbe,out=[],anchors=api.sites(type,sim.grid.length*4);
 for(const [x,z,rot0] of anchors){
  if(Math.hypot(x,z)>8)continue;
  const groups=new Map();
  for(let rot=0;rot<4;rot++)if(sim.canPlace(type,x,z,rot)){
   const cells=sim.footprintCells(type,x,z,rot),ids=cells.map(t=>t.z*sim.GRID_W+t.x).sort((a,b)=>a-b),key=ids.join(',');
   if(!groups.has(key))groups.set(key,{rot,cells});groups.get(key).rot=rot;
  }
  for(const g of groups.values()){
   const footprint=new Set(g.cells.map(t=>t.z*sim.GRID_W+t.x));
   const footprintTrees=sim.treeRecords.filter(t=>footprint.has(t.cell)&&p.treeStateOf(t)==='mature').length;
   out.push({x,z,rot:g.rot,cells:g.cells,footprint,footprintTrees,forest:p.surveyForest({type,x,z,rot:g.rot},new Set(g.cells))});
  }
 }
 return out;
}
function runDynamic(variant,size,seed){
 const genPatch=sourcePatch(variant,'raw',size);
 const {sim,api}=bootGame(seed,{search:'?new=1&seed='+seed+'&size='+size+'&tutorial=0',sourcePatch:genPatch,experimentPatch:probe});
 const p=sim.experimentProbe;
 const allGS=evalNearSites(sim,api,'gather');
 const woodGS=allGS.filter(s=>s.footprintTrees>=4),gatherSites=(woodGS.length?woodGS:allGS).sort((a,b)=>b.forest.seasonCapacity-a.forest.seasonCapacity||b.footprintTrees-a.footprintTrees||a.x-b.x||a.z-b.z);
 const gsite=gatherSites[0];
 let gbuild=null,lbuild=null,lumberAt=null,lumberWorkable=null,error=null;
 const curve=[],t0=performance.now();
 if(gsite){const r=api.execute({type:'build',building:'gather',x:gsite.x,z:gsite.z,rot:gsite.rot});if(r.ok)gbuild=r.result.buildingId;else error='gather build failed: '+JSON.stringify(r);}
 let minFood=Infinity,minPop=Infinity,minWood=Infinity;
 for(let t=0;t<=360;t+=5){
  if(t>0){const r=api.advance(5);if(!r.ok)error=error||'advance failed';}
  const obs=api.observe(),gb=gbuild?sim.buildings.find(b=>b.id===gbuild):null;
  if(t>0&&!lbuild&&gb&&gb.progress>=1&&obs.resources.wood>=4){
   const gfp=gsite?.footprint||new Set();
   const ls=evalNearSites(sim,api,'lumber').filter(s=>![...s.footprint].some(k=>gfp.has(k))).sort((a,b)=>b.forest.workable-a.forest.workable||a.x-b.x||a.z-b.z)[0];
   if(ls){const r=api.execute({type:'build',building:'lumber',x:ls.x,z:ls.z,rot:ls.rot});if(r.ok){lbuild=r.result.buildingId;lumberAt=t;lumberWorkable=ls.forest.workable;}else error='lumber build failed: '+JSON.stringify(r);}
  }
  const pop=sim.villagers.length,food=obs.resources.food,wood=obs.resources.wood;
  if(t>=30)minFood=Math.min(minFood,food);minPop=Math.min(minPop,pop);minWood=Math.min(minWood,wood);
  if(t%30===0)curve.push({t,food:+food.toFixed(2),wood:+wood.toFixed(2),pop,deliveredFood:sim.deliveries.food??0,deliveredWood:sim.deliveries.wood??0,gatherDone:!!gb&&gb.progress>=1,lumberDone:!!lbuild&&sim.buildings.find(b=>b.id===lbuild)?.progress>=1});
 }
 const obs=api.observe(),lb=lbuild?sim.buildings.find(b=>b.id===lbuild):null;
 return {seed,size,variant:variant.key,label:variant.label,mode:'dynamic-minimal-opening',policy:'near-best gather with >=4 footprint trees (else near-best); when wood>=4 build near-best non-overlap lumber; no roads/extra buildings; 360s',
  gatherSite:gsite?{x:gsite.x,z:gsite.z,cap:gsite.forest.seasonCapacity,workable:gsite.forest.workable,footprintTrees:gsite.footprintTrees}:null,
  gatherBuilt:!!gbuild,gatherComplete:!!(gbuild&&sim.buildings.find(b=>b.id===gbuild)?.progress>=1),
  lumberBuilt:!!lbuild,lumberAt,lumberWorkable,lumberComplete:!!(lb&&lb.progress>=1),
  finalFood:+obs.resources.food.toFixed(2),finalWood:+obs.resources.wood.toFixed(2),finalPop:sim.villagers.length,
  minFood:+minFood.toFixed(2),minWood:+minWood.toFixed(2),minPop,
  deliveredFood:sim.deliveries.food??0,deliveredWood:sim.deliveries.wood??0,
  finalHealth:obs.population?.health??null,error,elapsedMs:Math.round(performance.now()-t0),curve,
 };
}
if(mode==='export-html'){
 const size=Number(arg('map-size','64')),key=arg('variant','F3');
 assert.ok(output,'missing --out');
 const html=fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url),'utf8');
 const re=/<script type="module">([\s\S]*?)<\/script>/;const m=html.match(re);assert.ok(m,'module script not found');
 const patched=sourcePatch({key,...variants[key]},'raw',size)(m[1]);
 fs.writeFileSync(output,html.slice(0,m.index)+'<script type="module">'+patched+'</script>'+html.slice(m.index+m[0].length));
 console.error('wrote',output,size,key,patched.length);
}
if(mode==='query-bench'){
 const reps=Number(arg('reps','40'));
 const pct=(a,p)=>{const b=[...a].sort((x,y)=>x-y);return b.length?b[Math.min(b.length-1,Math.max(0,Math.floor((b.length-1)*p)))]:null};
 const timeFn=(fn,n)=>{const xs=[];for(let i=0;i<n;i++){const t=performance.now();fn();xs.push(performance.now()-t);}return {medianMs:pct(xs,.5),p95Ms:pct(xs,.95),meanMs:xs.reduce((a,b)=>a+b,0)/xs.length,reps:n};};
 const rows=[];
 for(const size of sizes)for(const key of variantKeys){
  const v={key,...variants[key]};const t0=performance.now();
  const {sim}=bootGame(1,{search:'?new=1&seed=1&size='+size+'&tutorial=0',sourcePatch:sourcePatch(v,'raw',size),experimentPatch:probe});
  const bootMs=performance.now()-t0;const trees=sim.treeRecords.length,forestCells=sim.grid.filter(t=>t.type==='forest').length;
  const sites=[[7,7],[-7,7],[7,-7],[-7,-7]].filter(([x,z])=>Math.abs(x)<size/2-1&&Math.abs(z)<size/2-1);
  for(const [x,z] of sites){
   const b={id:99999,type:'lumber',x,z,rot:0,forestCut:true,forestPlant:true,progress:1,active:true,stopAt:null,workers:[]};
   sim.forestMatureIn(b);sim.experimentProbe.surveyForest(b,new Set());
   const mature=sim.forestMatureIn(b);
   const scanWarm=timeFn(()=>sim.forestMatureIn(b),reps);
   const cand=timeFn(()=>sim.experimentProbe.surveyForest(b,new Set()),reps);
   rows.push({size,variant:key,seed:1,x,z,bootMs:+bootMs.toFixed(1),trees,forestCells,mature,scanWarmMs:+scanWarm.medianMs.toFixed(4),scanWarmP95Ms:+scanWarm.p95Ms.toFixed(4),candidateMs:+cand.medianMs.toFixed(4),candidateP95Ms:+cand.p95Ms.toFixed(4),reps});
  }
 }
 const out={schema:'frosthold-forestry-query-bench-v1',source,rows};
 if(output)fs.writeFileSync(output,JSON.stringify(out)+'\n');
 console.error(JSON.stringify(rows,null,1));
}
if(mode==='dynamic'){
 const rows=[];for(const size of sizes)for(const [key,v] of Object.entries(variants).filter(([k])=>variantKeys.includes(k)))for(const seed of seeds)rows.push(runDynamic({key,...v},size,seed));
 const out={schema:'frosthold-wilderness-first-year-v1',source,seeds,sizes,policy:'near-best gather with >=4 footprint trees (else near-best); wood>=4 -> near-best non-overlapping lumber; run 360s; no roads/new houses/extra buildings',rows,summary:null};
 out.summary=[];for(const size of sizes)for(const key of variantKeys){
  const rs=rows.filter(r=>r.variant===key&&r.size===size);
  const f=k=>({mean:mean(rs.map(r=>r[k])),min:Math.min(...rs.map(r=>r[k])),max:Math.max(...rs.map(r=>r[k]))});
  out.summary.push({variant:key,size,n:rs.length,finalPop:f('finalPop'),minPop:f('minPop'),minFood:f('minFood'),finalFood:f('finalFood'),finalWood:f('finalWood'),deliveredFood:f('deliveredFood'),deliveredWood:f('deliveredWood'),gatherComplete:rs.filter(r=>r.gatherComplete).length,lumberComplete:rs.filter(r=>r.lumberComplete).length,lumberBuilt:rs.filter(r=>r.lumberBuilt).length,lumberAtMean:mean(rs.filter(r=>r.lumberAt!=null).map(r=>r.lumberAt))||null});
 }
 if(output)fs.writeFileSync(output,JSON.stringify(out)+'\n');
 if(csv){const keys=['seed','size','variant','gatherCap','gatherDone','lumberBuilt','lumberAt','lumberDone','minFood','finalFood','deliveredFood','finalWood','deliveredWood','minPop','finalPop','finalHealth','error'];fs.writeFileSync(csv,keys.join(',')+'\n'+rows.map(r=>[r.seed,r.size,r.variant,r.gatherSite?.cap??'',r.gatherComplete,r.lumberBuilt,r.lumberAt??'',r.lumberComplete,r.minFood,r.finalFood,r.deliveredFood,r.finalWood,r.deliveredWood,r.minPop,r.finalPop,r.finalHealth,r.error??''].join(',')).join('\n')+'\n');}
 console.error(JSON.stringify(out.summary.map(s=>({v:s.variant,size:s.size,minPop:s.minPop.mean.toFixed(2),finalPop:s.finalPop.mean.toFixed(2),minFood:s.minFood.mean.toFixed(2),delFood:s.deliveredFood.mean.toFixed(1),delWood:s.deliveredWood.mean.toFixed(1),lumber:s.lumberBuilt,gatherDone:s.gatherComplete,n:s.n})),null,1));
 if(!output)console.log(JSON.stringify(out));
}else if(mode==='static'){
const p_treeState=(sim,t)=>sim.experimentProbe.treeStateOf(t);const mapRows=[];
const rows=[],outputData={schema:'frosthold-wilderness-generation-survey-v1',source,seeds,sizes,variants:Object.entries(variants).map(([key,v])=>({key,label:v.label,terrain:v.terrain,treePrep:v.treePrep||null})),rows:null,summary:null};
for(const layout of layouts)for(const size of sizes)for(const [key,v] of Object.entries(variants).filter(([k])=>variantKeys.includes(k))){
 const variant={key,...v};
 for(const seed of seeds){
  const {sim,api}=bootGame(seed,{search:'?new=1&seed='+seed+'&size='+size+'&tutorial=0',sourcePatch:sourcePatch(v,layout,size),experimentPatch:probe});
  const row=analyze(sim,api,variant,size,seed);row.layout=layout;rows.push(row);
  if(mapsOut&&layout==='raw'&&mapSeeds.includes(seed)&&mapSizes.includes(size)&&mapVariants.includes(key)){
   const W=size,H=size;const grid=[];
   for(let z=0;z<H;z++){let line='';for(let x=0;x<W;x++){const t=sim.grid[z*W+x];line+=t.type==='forest'?'F':t.type==='rock'?'R':t.type==='water'?'W':'.';}grid.push(line);}
   mapRows.push({seed,size,variant:key,grid,trees:sim.treeRecords.filter(t=>p_treeState(sim,t)==='mature').map(t=>({x:+t.x.toFixed(2),z:+t.z.toFixed(2)})),forestCells:row.forestCells,neighborRate:row.forestNeighborRate,patchCount:row.forestPatchCount,patchLargest:row.forestPatchLargest});
  }
 }
}
if(variantKeys.includes('D')&&layouts.includes('raw')&&sizes.includes(22)&&seeds.includes(719)){
 const d719=rows.find(r=>r.seed===719&&r.size===22&&r.variant==='D'&&r.layout==='raw');
 assert.ok(d719,'seed719 D raw row missing');
 assert.equal(d719.totalMature,211);assert.equal(d719.forestCells,88);assert.equal(d719.globalBestGatherCap,35.5);
}
const summaryKeys=['totalMature','outerMature','forestCells','forestNeighborRate','forestAdjPairShare','forestPatchCount','forestPatchMeanSize','forestPatchLargest','forestPatchDensity','treesBand0','treesBand1','treesBand2','treesBand3','nearLegalGatherSites','nearBestGatherCap','nearGood16Share','nearTargetShare','globalBestGatherCap','globalBestGatherPathWorldDistance','nearBestGatherPathWorldDistance','nearBestLumberWorkable','globalBestLumberWorkable','overlapNearLumber','overlapGlobalLumber','residualAfter10NearLumber','residualAfter10GlobalLumber','globalBestGatherDepotDistance'];
outputData.rows=rows;
outputData.summary=layouts.flatMap(layout=>sizes.flatMap(size=>variantKeys.map(key=>{
 const rs=rows.filter(r=>r.variant===key&&r.size===size&&r.layout===layout),s={variant:key,size,layout,label:variants[key].label,n:rs.length};
 for(const k of summaryKeys){const xs=rs.map(r=>r[k]).filter(x=>typeof x==='number'&&Number.isFinite(x));s[k]={mean:mean(xs),median:quant(xs,.5),p10:quant(xs,.1),p90:quant(xs,.9),min:Math.min(...xs),max:Math.max(...xs)};}
 s.targetMeets=rs.filter(r=>r.nearBestGatherCap>=64/3-1e-9).length;
 s.lowNearOverlap=rs.filter(r=>r.overlapNearLumber<.2).length;
 s.lowGlobalOverlap=rs.filter(r=>r.overlapGlobalLumber<.2).length;
 return s;
})));
if(mapsOut)fs.writeFileSync(mapsOut,JSON.stringify({schema:'frosthold-wilderness-maps-v1',rows:mapRows})+'\n');
if(output)fs.writeFileSync(output,JSON.stringify(outputData)+'\n');
if(csv){
 const keys=['seed','size','variant','layout','totalMature','outerMature','forestCells','forestNeighborRate','forestAdjPairShare','forestPatchCount','forestPatchMeanSize','forestPatchLargest','forestPatchDensity','treesBand0','treesBand1','treesBand2','treesBand3','legalGatherSites','nearLegalGatherSites','nearBestGatherCap','nearBestGatherX','nearBestGatherZ','nearGood16Share','nearTargetShare','globalBestGatherCap','globalBestGatherX','globalBestGatherZ','globalBestGatherDepotDistance','nearBestGatherPathCells','nearBestGatherPathWorldDistance','globalBestGatherPathCells','globalBestGatherPathWorldDistance','nearBestLumberWorkable','globalBestLumberWorkable','globalBestLumberX','globalBestLumberZ','overlapNearLumber','overlapGlobalLumber','residualAfter10NearLumber','residualAfter10GlobalLumber'];
 fs.writeFileSync(csv,keys.join(',')+'\n'+rows.map(r=>keys.map(k=>r[k]??'').join(',')).join('\n')+'\n');
}
console.error(JSON.stringify(outputData.summary.map(s=>({v:s.variant,size:s.size,nearCapMean:+s.nearBestGatherCap.mean.toFixed(2),nearCapMin:+s.nearBestGatherCap.min.toFixed(1),globalCap:+s.globalBestGatherCap.mean.toFixed(1),trees:+s.totalMature.mean.toFixed(1),outer:+s.outerMature.mean.toFixed(1),bands:[+s.treesBand0.mean.toFixed(0),+s.treesBand1.mean.toFixed(0),+s.treesBand2.mean.toFixed(0),+s.treesBand3.mean.toFixed(0)],nearOverlap:+s.overlapNearLumber.mean.toFixed(2),globalOverlap:+s.overlapGlobalLumber.mean.toFixed(2),nearGood16:+(s.nearGood16Share.mean*100).toFixed(1),meets:s.targetMeets,n:s.n})),null,1));
if(!output)console.log(JSON.stringify(outputData));
}
