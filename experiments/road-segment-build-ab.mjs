// Actual legal construction control for a small high-traffic contiguous road segment.
// Compares:
//   control : no road, 60s setup + 240s observation
//   wood    : legal planRoad (paid wood), wait for legal construction, then same window
//   stone   : legal planRoad --stone (paid stone), wait, then same window
// Only one 4-cell segment is built per arm (not all hot cells). Reports material cost,
// measured construction labor (road role work/walk/wait), completion time, observed
// window traffic on the segment, theoretical traffic time saved, and post-window village
// labor/output deltas. Uses only public GameAPI + existing labor ledger; no source patch.
//
// Usage:
//   node experiments/road-segment-build-ab.mjs \
//     --save=experiments/fixtures/wilderness/f3-mid719-32.json --seed=719 --size=36 \
//     --cells=12,19;12,20;12,21;12,22 --setup=60 --seconds=240 --out=/tmp/road-ab.json
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const arg=(k,d)=>process.argv.find(x=>x.startsWith('--'+k+'='))?.split('=').slice(1).join('=')??d;
const save=arg('save','experiments/fixtures/wilderness/f3-mid719-32.json');
const seed=Number(arg('seed','719'));
const size=Number(arg('size','36'));
const setupSeconds=Number(arg('setup','60'));
const seconds=Number(arg('seconds','240'));
const outPath=arg('out','');
const cells=arg('cells','12,19;12,20;12,21;12,22').split(';').map(s=>{const [x,z]=s.split(',').map(Number);return{x,z}});
const raw=fs.readFileSync(save,'utf8');
const round=(v,d=3)=>Number.isFinite(v)?+v.toFixed(d):null;
const addRoles=(dst,roles)=>{
 for(const [role,row] of Object.entries(roles||{})){
  const o=dst[role]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};
  for(const k of Object.keys(o))o[k]+=Number(row[k])||0;
 }
 return dst;
};
const diffRoles=(after,before)=>{
 const out={};
 for(const role of new Set([...Object.keys(after||{}),...Object.keys(before||{})])){
  const a=after[role]||{},b=before[role]||{},o={};
  for(const k of ['work','walk','haul','wait','idle','other'])o[k]=round((Number(a[k])||0)-(Number(b[k])||0),2);
  out[role]=o;
 }
 return out;
};
const villageTotals=(roles)=>Object.fromEntries(['work','walk','haul','wait','idle','other'].map(c=>[c,round(Object.values(roles||{}).reduce((n,v)=>n+(Number(v[c])||0),0),2)]));
const roleBucket=(r,k)=>round(['work','walk','haul','wait'].reduce((n,c)=>n+(Number(r?.[c])||0),0),2);
const segmentTraffic=(api,key)=>api.traffic().cells.filter(c=>key.has(c.x+','+c.z)).reduce((a,c)=>({count:a.count+(c.count||0),loaded:a.loaded+(c.loaded||0)}),{count:0,loaded:0});

async function runArm(kind){
 const ledger=makeLaborLedger();
 const constPatch='globalThis.__roadConsts={ROAD_SPEED_MULT,STONE_ROAD_SPEED_MULT,WALK_SPEED_EMPTY,WALK_SPEED_LOADED};globalThis.__experimentProbe={...(globalThis.__experimentProbe||{}),roadConsts:globalThis.__roadConsts};';
 const {sim,api}=bootGame(seed,{nativeRaw:raw,tutorial:false,ledger,experimentPatch:constPatch});
 const key=new Set(cells.map(c=>c.x+','+c.z));
 const start={time:sim.gameTime,wood:sim.resources.wood,stone:sim.resources.stone,food:sim.resources.food,pop:sim.villagers.length};
 const traffic0=segmentTraffic(api,key);
 const led0=addRoles({},ledger.result().periods.reduce((acc,p)=>{addRoles(acc,p.byRole);return acc},{}));
 let plan=null,completionTime=null,error=null;
 if(kind!=='control'){
  const wb=sim.resources.wood,sb=sim.resources.stone;
  const r=api.execute({type:'planRoad',cells,stone:kind==='stone'});
  if(!r.ok){error=JSON.stringify(r);}
  else{
   plan={...r.result,immediateResourceDelta:{wood:round(sim.resources.wood-wb,2),stone:round(sim.resources.stone-sb,2)}};
   // Advance setup phase second-by-second until all cells are road of requested surface.
   for(let t=0;t<setupSeconds;t+=1){
    const adv=api.advance(1);if(!adv.ok){error=JSON.stringify(adv);break}
    const done=cells.every(c=>{const tile=sim.grid[c.z*sim.GRID_W+c.x];return tile.road&&(kind==='stone'?tile.roadStone:!tile.roadStone)});
    if(done){completionTime=sim.gameTime;break}
   }
  }
 }
 const setupElapsed=sim.gameTime-start.time;
 if(kind==='control'||completionTime!=null){
  // Bring every arm to the same setup phase length if road completed early.
  if(setupElapsed<setupSeconds-1e-6){const adv=api.advance(setupSeconds-setupElapsed);if(!adv.ok)error=error||JSON.stringify(adv)}
 }
 const setup={elapsed:round(sim.gameTime-start.time,2),commodityDelta:{wood:round(sim.resources.wood-start.wood,2),stone:round(sim.resources.stone-start.stone,2)},
  plan:plan?{fresh:plan.fresh?.length??null,freshCells:Array.isArray(plan.fresh)?plan.fresh.length:null,upgrades:plan.upgrades?.length??null,wood:plan.wood??null,stone:plan.stone??null,bridges:plan.bridges??null,immediateResourceDelta:plan.immediateResourceDelta}:null,
  completionTime:completionTime==null?null:round(completionTime,2),roadComplete:completionTime!=null,
  constructionLaborBeforeWindow:null,error};
 const led1=addRoles({},ledger.result().periods.reduce((acc,p)=>{addRoles(acc,p.byRole);return acc},{}));
 const setupRoles=diffRoles(led1,led0);
 setup.constructionLaborBeforeWindow={roadRoleAll:roleBucket(setupRoles.road),roadRoleBreakdown:setupRoles.road||{work:0,walk:0,haul:0,wait:0,idle:0,other:0}};
 const traffic1=segmentTraffic(api,key);
 const obsA=api.observe();
 const mid={time:round(sim.gameTime,2),wood:round(sim.resources.wood,2),stone:round(sim.resources.stone,2),food:round(sim.resources.food,2),deliveries:{...sim.deliveries},pop:sim.villagers.length};
 const led2=addRoles({},ledger.result().periods.reduce((acc,p)=>{addRoles(acc,p.byRole);return acc},{}));
 const adv=api.advance(seconds);if(!adv.ok)error=error||JSON.stringify(adv);
 const traffic2=segmentTraffic(api,key);
 const obsB=api.observe();
 const led3=addRoles({},ledger.result().periods.reduce((acc,p)=>{addRoles(acc,p.byRole);return acc},{}));
 const windowRoles=diffRoles(led3,led2);
 const traffic={count:traffic2.count-traffic1.count,loaded:Math.min(traffic2.count-traffic1.count,Math.max(0,traffic2.loaded-traffic1.loaded))};
 traffic.empty=traffic.count-traffic.loaded;
 const s=sim.experimentProbe?.roadConsts;
 const baseEmpty=s?.WALK_SPEED_EMPTY??1.35, baseLoaded=s?.WALK_SPEED_LOADED??1.15, rm=s?.ROAD_SPEED_MULT??1.35, sm=s?.STONE_ROAD_SPEED_MULT??1.65;
 const groundPass=traffic.empty/baseEmpty+traffic.loaded/baseLoaded;
 let saved=0;
 if(kind==='wood')saved=groundPass*(1-1/rm);
 else if(kind==='stone')saved=groundPass*(1-1/sm);
 const directWork=cells.length*(kind==='wood'?1.5:kind==='stone'?2.5:0);
 const measuredConstructionLabor=setup.constructionLaborBeforeWindow.roadRoleAll;
 const window={seconds:round(sim.gameTime-mid.time,2),trafficOnSegment:traffic,
  theoreticalSavedPersonSeconds:round(saved,3),directConstructionWorkSeconds:round(directWork,3),
  netAfterDirectWork:round(saved-directWork,3),netAfterMeasuredConstructionLabor:round(saved-measuredConstructionLabor,3),
  constructionLabor:setup.constructionLaborBeforeWindow,
  laborByRoleWindow:windowRoles,
  villageWindowTotals:villageTotals(windowRoles),
  outputs:{wood:round(sim.resources.wood-mid.wood,2),stone:round(sim.resources.stone-mid.stone,2),food:round(sim.resources.food-mid.food,2)},
  deliveries:Object.fromEntries(['wood','stone','ore','tools','food','firewood'].map(k=>[k,round((sim.deliveries?.[k]||0)-(mid.deliveries?.[k]||0),2)])),
  final:{pop:sim.villagers.length,food:round(obsB.resources.food,2),wood:round(obsB.resources.wood,2),stone:round(obsB.resources.stone,2)}};
 return {arm:kind,cells,start:{...start,time:round(start.time,2)},setup,window,error};
}

const arms=[];
for(const kind of ['control','wood','stone']){
 console.error('run',kind);
 arms.push(await runArm(kind));
}
const control=arms.find(a=>a.arm==='control');
const out={schema:'frosthold-road-segment-build-ab-v1',save,seed,size,cells,setupSeconds,seconds,arms,
 summary:arms.map(a=>({arm:a.arm,error:a.error,roadComplete:a.setup.roadComplete,completionTime:a.setup.completionTime,
  materialCost:a.setup.plan?{wood:a.setup.plan.wood,stone:a.setup.plan.stone}:{wood:0,stone:0},
  orderImmediateResourceDelta:a.setup.plan?.immediateResourceDelta??null,
  setupCommodityDeltaIncludingBackground:a.setup.commodityDelta,constructionLabor:a.setup.constructionLaborBeforeWindow.roadRoleAll,
  constructionBreakdown:a.setup.constructionLaborBeforeWindow.roadRoleBreakdown,
  windowTraffic:a.window.trafficOnSegment,theoreticalSaved:a.window.theoreticalSavedPersonSeconds,netAfterMeasuredLabor:a.window.netAfterMeasuredConstructionLabor,
  windowFoodDelta:a.window.outputs.food,windowWoodDelta:a.window.outputs.wood,windowStoneDelta:a.window.outputs.stone,
  finalPop:a.window.final.pop})),
 notes:'Single 4-cell segment built legally; all arms share identical fixture and 60s setup window then 240s observation. Construction labor is labor-ledger role "road" (work+walk+haul+wait) during setup, including worker travel; material acquisition labor is not included and is kept as wood/stone units. Theoretical saved time uses observed window traffic and real empty/loaded speeds. One segment and one fixture only; not a statistical ROI estimate.'};
if(outPath)fs.writeFileSync(outPath,JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify(out.summary,null,2));
if(arms.some(a=>a.error||!a.setup.roadComplete&&a.arm!=='control'))process.exit(1);
