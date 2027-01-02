// F4-5 road heat + investment-return probe (read-only on game rules).
// Reads real per-cell traffic from api.traffic() after advancing a legal world/save,
// quotes each hot cell through the real roadQuote rules, and ranks cells by
// saved-person-seconds per material unit. No automatic road building; no rules modified.
//
// Usage (default current seed11 opening):
//   node experiments/road-heat-roi.mjs --seconds=180
// F3 32-person legal fixture:
//   node experiments/road-heat-roi.mjs --save=experiments/fixtures/wilderness/f3-mid719-32.json \
//     --seed=719 --size=36 --f3=1 --seconds=240 --out=/tmp/road-roi.json
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';
import {makeF3SourcePatch} from './wilderness-variants.mjs';

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=')??d;
const seed=Number(arg('seed','11'));
const size=Number(arg('size','36'));
const seconds=Number(arg('seconds','180'));
const save=arg('save','');
const f3=arg('f3','0')==='1';
const outPath=arg('out','');
const raw=save?fs.readFileSync(save,'utf8'):null;
const sourcePatch=f3?makeF3SourcePatch(size):undefined;
const constPatch='globalThis.__roadConsts={ROAD_SPEED_MULT,STONE_ROAD_SPEED_MULT};globalThis.__experimentProbe={...(globalThis.__experimentProbe||{}),roadConsts:globalThis.__roadConsts};';
const boot=bootGame(seed,raw
 ?{nativeRaw:raw,tutorial:false,sourcePatch,experimentPatch:constPatch}
 :{tutorial:false,search:`?new=1&seed=${seed}&size=${size}&tutorial=0`,sourcePatch,experimentPatch:constPatch});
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
const {ROAD_SPEED_MULT,STONE_ROAD_SPEED_MULT}=sim.experimentProbe?.roadConsts||sim.__roadConsts||{ROAD_SPEED_MULT:1.35,STONE_ROAD_SPEED_MULT:1.65};
const afterTraffic=api.traffic();
const W=sim.GRID_W,H=sim.GRID_H;
// Window traffic = after - before, so legal midgame saves with persisted history are not
// judged by 20+ years of old trips. Counts never reset in-game; missing key = 0.
const trafficCells=[];
let windowTotal=0,windowLoaded=0;
for(const c of afterTraffic.cells){
 const b=beforeByKey.get(c.x+','+c.z)||{count:0,loaded:0};
 const count=Math.max(0,(c.count||0)-b.count), loaded=Math.max(0,(c.loaded||0)-b.loaded);
 if(count<=0)continue;
 windowTotal+=count;windowLoaded+=loaded;
 trafficCells.push({...c,count,loaded,cumulativeCount:c.count,cumulativeLoaded:c.loaded});
}
const traffic={time:afterTraffic.time,total:windowTotal,loaded:windowLoaded,cells:trafficCells};
const r2=(v,d=2)=>Number.isFinite(v)?+v.toFixed(d):null;
const woodFreshSavePerPass=1-1/ROAD_SPEED_MULT;
const stoneFreshSavePerPass=1-1/STONE_ROAD_SPEED_MULT;
const stoneUpgradeSavePerPass=1/ROAD_SPEED_MULT-1/STONE_ROAD_SPEED_MULT;
const rows=[];
for(const c of traffic.cells){
 const t=sim.grid[c.z*W+c.x];if(!t)continue;
 const n=c.count||0,l=c.loaded||0;
 const qWood=c.surface==='ground'?sim.roadQuote([t],{}):null;
 const qStone=sim.roadQuote([t],{stone:true});
 const woodOk=!!qWood&&qWood.fresh.length===1&&qWood.wood>0;
 const stoneOk=qStone.upgrades.length===1||qStone.fresh.length===1;
 const woodSaving=c.surface==='ground'?n*woodFreshSavePerPass:0;
 const stoneSaving=c.surface==='ground'?n*stoneFreshSavePerPass:c.surface==='wood'?n*stoneUpgradeSavePerPass:0;
 const woodCost=woodOk?qWood.wood:0;
 const stoneCost=stoneOk?qStone.stone:0;
 rows.push({x:c.x,z:c.z,count:n,loaded:l,surface:c.surface,
  wood:{eligible:woodOk,costWood:woodCost,savedPersonSeconds:r2(woodSaving),savedPerWood:woodCost>0?r2(woodSaving/woodCost):null,why:qWood?.why||null},
  stone:{eligible:stoneOk,costStone:stoneCost,savedPersonSeconds:r2(stoneSaving),savedPerStone:stoneCost>0?r2(stoneSaving/stoneCost):null,why:qStone?.why||null}});
}
const topByTraffic=[...rows].sort((a,b)=>b.count-a.count||b.loaded-a.loaded||a.z-b.z||a.x-b.x).slice(0,15);
const eligibleWood=rows.filter(r=>r.wood.eligible);
const eligibleStone=rows.filter(r=>r.stone.eligible);
const sum=(arr,f)=>arr.reduce((s,x)=>s+(Number(f(x))||0),0);
const out={
 schema:'frosthold-road-heat-roi-v1',seed,size,save:save||null,variant:f3?'F3':'default',seconds,
 constants:{ROAD_SPEED_MULT,STONE_ROAD_SPEED_MULT,woodFreshSavePerPass:r2(woodFreshSavePerPass,4),stoneFreshSavePerPass:r2(stoneFreshSavePerPass,4),stoneUpgradeSavePerPass:r2(stoneUpgradeSavePerPass,4)},
 traffic:{total:traffic.total,loaded:traffic.loaded,cells:traffic.cells.length,rowsReturned:rows.length},
 summary:{
  ifAllEligibleWoodPaved:{cells:eligibleWood.length,woodCost:sum(eligibleWood,r=>r.wood.costWood),savedPersonSeconds:r2(sum(eligibleWood,r=>r.wood.savedPersonSeconds)),savedPerWood:r2(sum(eligibleWood,r=>r.wood.savedPersonSeconds)/Math.max(1,sum(eligibleWood,r=>r.wood.costWood)))},
  ifAllEligibleStoneTilesDone:{cells:eligibleStone.length,stoneCost:sum(eligibleStone,r=>r.stone.costStone),savedPersonSeconds:r2(sum(eligibleStone,r=>r.stone.savedPersonSeconds)),savedPerStone:r2(sum(eligibleStone,r=>r.stone.savedPersonSeconds)/Math.max(1,sum(eligibleStone,r=>r.stone.costStone)))}
 },
 topByTraffic,
 topByWoodRoi:[...eligibleWood].sort((a,b)=>b.wood.savedPerWood-a.wood.savedPerWood||b.count-a.count).slice(0,15),
 topByStoneRoi:[...eligibleStone].sort((a,b)=>b.stone.savedPerStone-a.stone.savedPerStone||b.count-a.count).slice(0,15),
 notes:'savedPersonSeconds uses per-cell traffic n * (1/v0 - 1/v1); cell length = 1 tile step. Excludes route changes, construction labor/opportunity cost, and stone scarcity. Quotes come from real roadQuote, so eligible cells respect terrain/building/water restrictions.'
};
if(outPath)fs.writeFileSync(outPath,JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({traffic:out.traffic,summary:out.summary,top:topByTraffic.slice(0,5).map(r=>({x:r.x,z:r.z,count:r.count,loaded:r.loaded,surface:r.surface,wood:r.wood,stone:r.stone}))},null,2));
