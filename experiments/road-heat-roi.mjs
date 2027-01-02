// F4-5 road heat + investment-return probe (read-only on game rules).
// Reads real per-cell traffic from api.traffic() after advancing a legal world/save,
// quotes each hot cell/contiguous segment through the real roadQuote rules, and reports:
//   1) theoretical traffic time saved using the real empty/loaded walking speeds
//      (1.35 / 1.15 cells/s) multiplied by the wood/stone road multipliers;
//   2) direct construction work seconds from the road job rules;
//   3) material cost in wood/stone units (NOT converted into labor here).
// No automatic road building; no rules modified.
//
// Usage:
//   node experiments/road-heat-roi.mjs --save=experiments/fixtures/wilderness/f3-mid719-32.json \
//     --seed=719 --size=36 --seconds=240 --segment-length=4 --out=/tmp/road-roi.json
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=')??d;
const seed=Number(arg('seed','11'));
const size=Number(arg('size','36'));
const seconds=Number(arg('seconds','180'));
const save=arg('save','');
const segmentLength=Math.max(1,Math.min(8,Number(arg('segment-length','4'))));
const outPath=arg('out','');
const raw=save?fs.readFileSync(save,'utf8'):null;
// Expose the exact production movement constants for the probe; no source patch is needed
// for a terrainVersion=2 (F3) save after formal integration.
const constPatch='globalThis.__roadConsts={ROAD_SPEED_MULT,STONE_ROAD_SPEED_MULT,WALK_SPEED_EMPTY,WALK_SPEED_LOADED};globalThis.__experimentProbe={...(globalThis.__experimentProbe||{}),roadConsts:globalThis.__roadConsts};';
const boot=bootGame(seed,raw
 ?{nativeRaw:raw,tutorial:false,experimentPatch:constPatch}
 :{tutorial:false,search:`?new=1&seed=${seed}&size=${size}&tutorial=0`,experimentPatch:constPatch});
const {sim,api}=boot;
const startTime=sim.gameTime;
const beforeTraffic=api.traffic();
const beforeByKey=new Map(beforeTraffic.cells.map(c=>[c.x+','+c.z,{count:c.count||0,loaded:c.loaded||0}]));
let guard=0;
while(sim.gameTime-startTime<seconds-1e-6){
 if(++guard>10000)throw new Error('advance guard');
 const step=Math.min(5,seconds-(sim.gameTime-startTime));
 const r=api.advance(step);if(!r.ok)throw new Error('advance failed '+JSON.stringify(r));
}
const {ROAD_SPEED_MULT,STONE_ROAD_SPEED_MULT,WALK_SPEED_EMPTY,WALK_SPEED_LOADED}=sim.experimentProbe?.roadConsts||{};
if(![ROAD_SPEED_MULT,STONE_ROAD_SPEED_MULT,WALK_SPEED_EMPTY,WALK_SPEED_LOADED].every(Number.isFinite))throw new Error('movement constants missing');
const afterTraffic=api.traffic();
const W=sim.GRID_W,H=sim.GRID_H;
// Window traffic = after - before, so legal midgame saves with persisted history are not
// judged by 20+ years of old trips. Counts never reset in-game; missing key = 0.
const trafficCells=[];
let windowTotal=0,windowLoaded=0;
for(const c of afterTraffic.cells){
 const b=beforeByKey.get(c.x+','+c.z)||{count:0,loaded:0};
 const count=Math.max(0,(c.count||0)-b.count), loaded=Math.min(count,Math.max(0,(c.loaded||0)-b.loaded));
 if(count<=0)continue;
 windowTotal+=count;windowLoaded+=loaded;
 trafficCells.push({...c,count,loaded,cumulativeCount:c.count,cumulativeLoaded:c.loaded});
}
const traffic={time:afterTraffic.time,total:windowTotal,loaded:windowLoaded,cells:trafficCells};
const r2=(v,d=2)=>Number.isFinite(v)?+v.toFixed(d):null;
// Time spent per 1-tile pass on each surface:
//   ground empty/loaded = 1 / WALK_SPEED_*
//   wood   empty/loaded = 1 / (WALK_SPEED_* * ROAD_SPEED_MULT)
//   stone  empty/loaded = 1 / (WALK_SPEED_* * STONE_ROAD_SPEED_MULT)
const passSeconds=(baseMult,empty,loaded)=>(empty/(WALK_SPEED_EMPTY*baseMult)+loaded/(WALK_SPEED_LOADED*baseMult));
const ROAD_WORK={woodGround:1.5,woodBridge:3,stone:2.5,upgrade:2.5};
function modesFor(n,l){
 const empty=n-l;
 const ground=passSeconds(1,empty,l);
 const wood=passSeconds(ROAD_SPEED_MULT,empty,l);
 const stone=passSeconds(STONE_ROAD_SPEED_MULT,empty,l);
 return {
  emptyTrips:empty,loadedTrips:l,
  passSeconds:{ground,wood,stone},
  savedWoodFromGround:ground-wood,
  savedStoneFromGround:ground-stone,
  savedStoneFromWood:wood-stone,
 };
}
const rows=[];
for(const c of traffic.cells){
 const t=sim.grid[c.z*W+c.x];if(!t)continue;
 const n=c.count||0,l=c.loaded||0;
 const qWood=c.surface==='ground'?sim.roadQuote([t],{}):null;
 const qStone=sim.roadQuote([t],{stone:true});
 const woodOk=!!qWood&&qWood.fresh.length===1&&qWood.wood>0;
 const stoneOk=qStone.upgrades.length===1||qStone.fresh.length===1;
 const stoneFromWood=c.surface==='wood'&&qStone.upgrades.length===1;
 const m=modesFor(n,l);
 const woodSaving=woodOk?m.savedWoodFromGround:0;
 const stoneSaving=!stoneOk?0:(c.surface==='wood'?m.savedStoneFromWood:(c.surface==='ground'?m.savedStoneFromGround:0));
 const woodCost=woodOk?qWood.wood:0;
 const stoneCost=stoneOk?qStone.stone:0;
 const woodWork=woodOk?(t.type==='water'?ROAD_WORK.woodBridge:ROAD_WORK.woodGround):0;
 const stoneWork=stoneOk?(stoneFromWood?ROAD_WORK.upgrade:ROAD_WORK.stone):0;
 rows.push({x:c.x,z:c.z,count:n,loaded:l,empty:m.emptyTrips,surface:c.surface,
  baseSeconds:m.passSeconds,
  wood:{eligible:woodOk,material:'wood',materialCost:woodCost,constructionWorkSeconds:woodWork,
   theoreticalSavedPersonSeconds:r2(woodSaving,3),netTrafficMinusDirectConstruction:r2(woodSaving-woodWork,3),
   savedPerWood:woodCost>0?r2(woodSaving/woodCost,3):null,why:qWood?.why||null},
  stone:{eligible:stoneOk,material:'stone',materialCost:stoneCost,constructionWorkSeconds:stoneWork,
   fromWoodUpgrade:stoneFromWood,
   theoreticalSavedPersonSeconds:r2(stoneSaving,3),netTrafficMinusDirectConstruction:r2(stoneSaving-stoneWork,3),
   savedPerStone:stoneCost>0?r2(stoneSaving/stoneCost,3):null,why:qStone?.why||null}});
}
const eligibleWood=rows.filter(r=>r.wood.eligible);
const eligibleStone=rows.filter(r=>r.stone.eligible);
const sum=(arr,f)=>arr.reduce((s,x)=>s+(Number(f(x))||0),0);
function segmentsFor(kind,L){
 const byKey=new Map(rows.filter(r=>r[kind].eligible).map(r=>[r.x+','+r.z,r]));
 const segs=[];
 for(const start of rows.filter(r=>r[kind].eligible)){
  for(const [dx,dz] of [[1,0],[0,1]]){
   const cells=[];
   for(let i=0;i<L;i++){
    const r=byKey.get((start.x+dx*i)+','+(start.z+dz*i));
    if(!r)break;cells.push(r);
   }
   if(cells.length!==L)continue;
   // Validate the whole contiguous segment against real roadQuote (not just per-cell).
   const tiles=cells.map(r=>sim.grid[r.z*W+r.x]);
   const q=sim.roadQuote(tiles,kind==='stone'?{stone:true}:{});
   const fresh=kind==='stone'?q.fresh.length+q.upgrades.length:q.fresh.length;
   if(fresh!==L)continue;
   const saved=sum(cells,r=>r[kind].theoreticalSavedPersonSeconds);
   const work=sum(cells,r=>r[kind].constructionWorkSeconds);
   const material=kind==='stone'?q.stone:q.wood;
   segs.push({kind,length:L,cells:cells.map(r=>[r.x,r.z]),traffic:sum(cells,r=>r.count),loaded:sum(cells,r=>r.loaded),
    savedPersonSeconds:r2(saved,3),constructionWorkSeconds:r2(work,3),netTrafficMinusDirectConstruction:r2(saved-work,3),
    materialCost:{[kind]:material},savedPerMaterialUnit:material>0?r2(saved/material,3):null,
    netPerMaterialUnit:material>0?r2((saved-work)/material,3):null});
  }
 }
 segs.sort((a,b)=>b.netTrafficMinusDirectConstruction-a.netTrafficMinusDirectConstruction||b.savedPersonSeconds-a.savedPersonSeconds||a.cells[0][1]-b.cells[0][1]||a.cells[0][0]-b.cells[0][0]);
 return segs.slice(0,12);
}
const topSegments={wood:segmentsFor('wood',segmentLength),stone:segmentsFor('stone',segmentLength)};
const topByTraffic=[...rows].sort((a,b)=>b.count-a.count||b.loaded-a.loaded||a.z-b.z||a.x-b.x).slice(0,15);
const out={
 schema:'frosthold-road-heat-roi-v2',seed,size,save:save||null,seconds,segmentLength,
 movement:{WALK_SPEED_EMPTY,WALK_SPEED_LOADED,ROAD_SPEED_MULT,STONE_ROAD_SPEED_MULT,
  groundEmptySecondsPerTile:r2(1/WALK_SPEED_EMPTY,4),groundLoadedSecondsPerTile:r2(1/WALK_SPEED_LOADED,4),
  woodEmptySecondsPerTile:r2(1/(WALK_SPEED_EMPTY*ROAD_SPEED_MULT),4),woodLoadedSecondsPerTile:r2(1/(WALK_SPEED_LOADED*ROAD_SPEED_MULT),4),
  stoneEmptySecondsPerTile:r2(1/(WALK_SPEED_EMPTY*STONE_ROAD_SPEED_MULT),4),stoneLoadedSecondsPerTile:r2(1/(WALK_SPEED_LOADED*STONE_ROAD_SPEED_MULT),4),
  source:'src/45-villager-ai.js moveAlongPath: return/toSite=WALK_SPEED_LOADED else WALK_SPEED_EMPTY; road multipliers in src/10-defs-buildings.js'},
 construction:{directWorkSeconds:{woodGround:ROAD_WORK.woodGround,woodBridge:ROAD_WORK.woodBridge,stone:ROAD_WORK.stone,upgrade:ROAD_WORK.upgrade},
  note:'direct work seconds only; worker travel to/from site, material acquisition labor and opportunity cost are not included here'},
 traffic:{total:traffic.total,loaded:traffic.loaded,cells:traffic.cells.length,rowsReturned:rows.length},
 summary:{
  ifAllEligibleWoodPaved:{cells:eligibleWood.length,materialCost:sum(eligibleWood,r=>r.wood.materialCost),
   theoreticalSavedPersonSeconds:r2(sum(eligibleWood,r=>r.wood.theoreticalSavedPersonSeconds)),constructionWorkSeconds:r2(sum(eligibleWood,r=>r.wood.constructionWorkSeconds)),
   netTrafficMinusDirectConstruction:r2(sum(eligibleWood,r=>r.wood.netTrafficMinusDirectConstruction))},
  ifAllEligibleStoneTilesDone:{cells:eligibleStone.length,materialCost:sum(eligibleStone,r=>r.stone.materialCost),
   theoreticalSavedPersonSeconds:r2(sum(eligibleStone,r=>r.stone.theoreticalSavedPersonSeconds)),constructionWorkSeconds:r2(sum(eligibleStone,r=>r.stone.constructionWorkSeconds)),
   netTrafficMinusDirectConstruction:r2(sum(eligibleStone,r=>r.stone.netTrafficMinusDirectConstruction))}
 },
 topByTraffic,topSegments,
 topByWoodRoi:[...eligibleWood].sort((a,b)=>b.wood.savedPerWood-a.wood.savedPerWood||b.count-a.count).slice(0,15),
 topByStoneRoi:[...eligibleStone].sort((a,b)=>b.stone.savedPerStone-a.stone.savedPerStone||b.count-a.count).slice(0,15),
 notes:'theoreticalSavedPersonSeconds = n_empty*(1/v_ground_empty - 1/v_new_empty) + n_loaded*(1/v_ground_loaded - 1/v_new_loaded), cell length = 1 tile step. Uses real per-cell window traffic (api.traffic difference) and real roadQuote eligibility/cost. Material cost is reported in wood/stone units, not converted into labor. Worker travel, route changes, congestion and material acquisition labor are excluded from netTrafficMinusDirectConstruction.'
};
if(outPath)fs.writeFileSync(outPath,JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({movement:out.movement,traffic:out.traffic,summary:out.summary,topSegments:topSegments,top:topByTraffic.slice(0,5).map(r=>({x:r.x,z:r.z,count:r.count,loaded:r.loaded,surface:r.surface,wood:r.wood,stone:r.stone}))},null,2));
