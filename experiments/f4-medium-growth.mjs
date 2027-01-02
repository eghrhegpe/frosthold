// F4 (terrainVersion 3) staged population experiment on the real headless game.
// Same deliberately linear rule player as staged-growth.mjs, but it boots the
// integrated F4 terrain, records gather receipts/labor and growth gates, and
// saves/reloads a legal snapshot after each reached population stage.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {bootGame} from './game-api.mjs';

// Cumulative completed-building targets. Hall is the starter blueprint and is
// never re-ordered. Each stage stops at its target population, saves, reloads,
// then continues with the next stage from the same legal world.
export const F4_STAGES=[
 {id:'5-to-8',from:5,to:8,deadline:1440,build:[['gather',1],['hall',1],['plot',2],['woodcutter',1],['house',1],['gather',2],['plot',4]]},
 {id:'8-to-11',from:8,to:11,deadline:2160,build:[['gather',1],['hall',1],['plot',2],['woodcutter',1],['house',1],['gather',2],['plot',4],['house',2],['plot',6]]},
 {id:'11-to-14',from:11,to:14,deadline:2880,build:[['gather',1],['hall',1],['plot',2],['woodcutter',1],['house',1],['gather',2],['plot',4],['house',2],['plot',6],['house',3],['gather',3],['plot',8]]},
 {id:'14-to-17',from:14,to:17,deadline:4320,build:[['gather',3],['hall',1],['plot',8],['woodcutter',2],['house',3],['gather',4],['plot',10],['mine',1],['blacksmith',1],['house',4],['plot',12]]},
 {id:'17-to-20',from:17,to:20,deadline:5760,build:[['gather',4],['hall',1],['plot',12],['woodcutter',2],['house',4],['gather',5],['plot',14],['mine',1],['blacksmith',1],['house',5],['plot',16]]},
 {id:'20-to-23',from:20,to:23,deadline:7200,build:[['gather',5],['hall',1],['plot',16],['woodcutter',2],['house',5],['gather',6],['plot',18],['mine',1],['blacksmith',1],['house',6],['plot',20]]},
 {id:'23-to-26',from:23,to:26,deadline:8640,build:[['gather',6],['hall',1],['plot',20],['woodcutter',2],['house',6],['gather',6],['plot',22],['mine',1],['blacksmith',1],['house',7],['plot',24]]},
 {id:'26-to-29',from:26,to:29,deadline:10080,build:[['gather',6],['hall',1],['plot',24],['woodcutter',2],['house',7],['gather',7],['plot',26],['mine',1],['blacksmith',1],['house',8],['plot',28]]},
 {id:'29-to-32',from:29,to:32,deadline:11520,build:[['gather',7],['hall',1],['plot',28],['woodcutter',2],['house',8],['gather',7],['plot',30],['mine',1],['blacksmith',1],['house',9],['plot',32]]}
];
const rnd=(n,d=2)=>Number((Number(n)||0).toFixed(d));
const count=(o,type)=>o.buildings.filter(b=>b.type===type&&b.complete&&b.active!==false).length;
const missingGoals=(stage,o)=>stage.build.filter(([type,n])=>count(o,type)<n);

// Lightweight read-only probe appended inside the game module: samples actual
// gather work state per real dt, actual food deposits by lot.source, actual
// daily consumption, and successful gather batches. It changes no rules.
const PROBE_PATCH=`
const __f4Probe={gatherWorkSeconds:0,gatherDelivered:0,foodIntake:{},foodConsumed:0,foodConsumedByReason:{},gatherBatches:0};
globalThis.__f4Probe=__f4Probe;globalThis.GameAPI.__f4Probe=__f4Probe;
const __f4OrigStepVillagersImpl=stepVillagersImpl;
stepVillagersImpl=function(dt){
 let gatherWorkers=0;
 for(const v of villagers){if(v&&v.state==='working'&&v.job&&v.job.type==='gather')gatherWorkers++;}
 const r=__f4OrigStepVillagersImpl.apply(this,arguments);
 __f4Probe.gatherWorkSeconds+=gatherWorkers*dt;
 return r;
};
const __f4OrigFinishLot=finishLot;
finishLot=function(v){
 const lot=v&&v.lot,fb=deliveries.food||0,rb=deliveries.rawGrain||0;
 const r=__f4OrigFinishLot.apply(this,arguments);
 const gain=((deliveries.food||0)-fb)+((deliveries.rawGrain||0)-rb);
 if(gain>0){const src=lot?.source||'unknown';__f4Probe.foodIntake[src]=(__f4Probe.foodIntake[src]||0)+gain;if(src==='gather')__f4Probe.gatherDelivered+=gain;}
 return r;
};
const __f4OrigFoodConsume=p2.food.consume;
p2.food.consume=function(...args){
 const took=__f4OrigFoodConsume.apply(this,args),n=Number(took)||0;
 if(n>0){__f4Probe.foodConsumed+=n;const reason=String(args[1]||'unspecified');__f4Probe.foodConsumedByReason[reason]=(__f4Probe.foodConsumedByReason[reason]||0)+n;}
 return took;
};
const __f4OrigGatherWork=p2.jobs.gather.work;
p2.jobs.gather.work=function(...args){const r=__f4OrigGatherWork.apply(this,args);if(r)__f4Probe.gatherBatches++;return r;};
`;
function probeSnapshot(sim){
 const p=sim.api.__f4Probe;
 return {gatherWorkSeconds:p.gatherWorkSeconds,gatherDelivered:p.gatherDelivered,foodIntake:{...p.foodIntake},foodConsumed:p.foodConsumed,foodConsumedByReason:{...p.foodConsumedByReason},gatherBatches:p.gatherBatches};
}
function probeDelta(a,b){
 return {
  gatherWorkSeconds:rnd(b.gatherWorkSeconds-a.gatherWorkSeconds,3),
  gatherDelivered:rnd(b.gatherDelivered-a.gatherDelivered,3),
  gatherBatches:b.gatherBatches-a.gatherBatches,
  foodIntake:Object.fromEntries(Object.keys(b.foodIntake).map(k=>[k,rnd(b.foodIntake[k]-(a.foodIntake[k]||0),3)])),
  foodConsumed:rnd(b.foodConsumed-a.foodConsumed,3),
  foodConsumedByReason:Object.fromEntries(Object.keys(b.foodConsumedByReason).map(k=>[k,rnd(b.foodConsumedByReason[k]-(a.foodConsumedByReason[k]||0),3)]))
 };
}
function summary(o){
 return {t:rnd(o.time,2),year:o.year,season:o.season,pop:o.population.count,beds:o.population.cap,health:o.population.health,food:rnd(o.resources.food,2),
  wood:rnd(o.wood.available,2),woodTotal:rnd(o.resources.wood,2),firewood:rnd(o.resources.firewood,2),annualFoodDemand:o.needs.annualFoodDemand,
  complete:Object.fromEntries([...new Set(o.buildings.map(b=>b.type))].map(t=>[t,count(o,t)]))};
}
function bootF4(seed,size,raw=null){
 return bootGame(seed,raw?{nativeRaw:raw,experimentPatch:PROBE_PATCH}:{search:`?new=1&seed=${seed}&terrain=f4&size=${size}&tutorial=0`,experimentPatch:PROBE_PATCH});
}
function treeFingerprint(sim){
 return createHash('sha256').update(JSON.stringify(sim.treeRecords.map(p=>[p.id,p.species,rnd(p.x,4),rnd(p.z,4),rnd(p.s,3)]))).digest('hex').slice(0,16);
}
// One construction order at a time; if wood is short, clear one tree at a time
// choosing a zero-forage-impact fell site when available.
function step(api,o,stage,act){
 if(o.buildings.some(b=>b.type!=='hall'&&!b.complete))return;
 const goal=missingGoals(stage,o).find(([type])=>type!=='hall');
 if(!goal)return;
 const [type]=goal;
 const quote=api.explain({building:type}).building;
 if(!quote||quote.disabled||!quote.hasLegalSite)return;
 if(quote.funded){
  const [x,z,rot]=(quote.sites||[])[0];
  return act({type:'build',building:type,x,z,rot},{reason:'build',building:type,cost:quote.cost||{}});
 }
 if((quote.cost.wood||0)>o.wood.available&&o.clearing.length===0){
  const sites=api.clearingSites('fell',12,{forageImpact:true});
  const c=sites.find(c=>c.forageImpact.seasonCapacityLost===0||c.forageImpact.seasonCapacityLoss===0)||sites[0];
  if(c)return act({type:'clearCells',tool:'fell',cells:[{x:c.x,z:c.z}]},{reason:'clear-for-wood',forBuilding:type});
 }
 if((quote.cost.stone||0)>o.resources.stone&&o.clearing.length===0){
  const sites=api.clearingSites('quarry',12);
  const c=sites[0];
  if(c)return act({type:'clearCells',tool:'quarry',cells:[{x:c.x,z:c.z}]},{reason:'clear-for-stone',forBuilding:type});
 }
}
export function run(seed=2027,size=22,options={}){
 assert.ok(Number.isInteger(seed)&&seed>=0&&seed<=0xffffffff);
 assert.ok(size===22||size===44,'F4 game sizes are 22 or 44');
 let {api,sim}=bootF4(seed,size);
 let o=api.observe();
 assert.equal(o.terrainVersion,3);assert.equal(o.territory.owned.length,4);assert.equal(o.population.count,5);
 assert.equal(o.buildings.length,1);assert.equal(o.buildings[0].type,'hall');assert.equal(o.buildings[0].complete,false);
 const rawMeta=JSON.parse(api.snapshot().raw).world;
 assert.equal(rawMeta.terrainVersion,3);assert.equal(rawMeta.width,size);
 const fs0=o.fields?.flatMap(f=>f.cells||[])?.reduce((n,c)=>n+(c.sown||0),0)||0;
 const stages=[],actions=[],saves=[],seasonSnapshots=[];
 if(options.unlockTerritory&&o.territory.unlockable?.length){
  const [tx,tz]=options.unlockTerritory;
  const r=api.execute({type:'unlockTerritory',tx,tz});
  assert.ok(r.ok,r.error);
  actions.push({t:rnd(o.time,2),stage:'unlock',a:{type:'unlockTerritory',tx,tz},ok:true,why:'legal-territory-unlock'});
  o=api.observe();
 }
 let lastSeasonKey=null,lastProbe=probeSnapshot(sim),firstOrder={},firstBuilt={};
 let housingWoodCost=0;
 for(const stage of F4_STAGES){
  const entry=o,entryProbe=probeSnapshot(sim);
  const startSave=api.snapshot();
  assert.ok(startSave.saved,'legal save must serialize before stage '+stage.id);
  let gates={},gateTexts={},firstGroupComplete=null,lastBlock=null;
  const act=(a,meta)=>{const res=api.execute(a);actions.push({t:rnd(o.time,2),stage:stage.id,a,ok:res.ok,...(!res.ok?{why:res.error}:{}),...meta});assert.ok(res.ok,res.error);if(a.type==='build'){firstOrder[a.building]??=o.time;const c=meta?.cost||{};if(a.building==='house')housingWoodCost+=Number(c.wood||0);}};
  for(let guard=0;guard<2000;guard++){
   o=api.observe();
   if(!missingGoals(stage,o).length&&firstGroupComplete===null)firstGroupComplete=o.time;
   if(o.population.count>=stage.to&&!missingGoals(stage,o).length&&o.population.health>=50)break;
   if(o.time>=stage.deadline)break;
   step(api,o,stage,act);
   const gate=api.explain({topic:'growth'}).growth;
   const dt=Math.min(5,stage.deadline-o.time);
   gates[gate.firstGate]=(gates[gate.firstGate]||0)+dt;
   if(!o.population.growthBlock?.code||o.population.growthBlock.code!=='ready')lastBlock={code:o.population.growthBlock?.code,gate:o.population.growthBlock?.gate,text:o.population.growthBlock?.text};
   const gtext=gate.firstGate||'unknown';if(!gateTexts[gtext])gateTexts[gtext]=gate.text||'';
   const r=api.advance(dt);assert.ok(r.ok);assert.equal(r.result.advanced,dt);
   o=api.observe();
   for(const b of o.buildings)if(b.complete)firstBuilt[b.type]??=o.time;
   const sk=o.year+'-'+o.season;
   if(sk!==lastSeasonKey){lastSeasonKey=sk;seasonSnapshots.push({stage:stage.id,t:rnd(o.time,2),year:o.year,season:o.season,pop:o.population.count,food:rnd(o.resources.food,2),wood:rnd(o.resources.wood,2),firewood:rnd(o.resources.firewood,2),gatherDelivered:rnd(probeSnapshot(sim).gatherDelivered,2)});}
  }
  o=api.observe();
  const endProbe=probeSnapshot(sim);
  const ok=o.population.count>=stage.to&&!missingGoals(stage,o).length&&o.population.health>=50;
  const save=api.snapshot();assert.ok(save.saved,'legal save must serialize at stage end '+stage.id);
  const reloaded=bootF4(seed,size,save.raw);
  const ro=reloaded.api.observe();
  const reloadCheck={timeMatches:Math.abs(ro.time-o.time)<.01,popMatches:ro.population.count===o.population.count,terrainVersion:ro.terrainVersion,
   gridMatches:reloaded.sim.grid.length===sim.grid.length,treeFingerprintBefore:treeFingerprint(sim),treeFingerprintAfter:treeFingerprint(reloaded.sim),
   ownedTerritories:ro.territory.owned.length,foodMatches:Math.abs(ro.resources.food-o.resources.food)<.05};
  assert.ok(reloadCheck.timeMatches&&reloadCheck.popMatches&&reloadCheck.terrainVersion===3&&reloadCheck.gridMatches&&reloadCheck.treeFingerprintBefore===reloadCheck.treeFingerprintAfter,'legal save reload mismatch at '+stage.id);
  const saveInfo={stage:stage.id,pop:o.population.count,time:rnd(o.time,2),bytes:save.raw.length,sha256:createHash('sha256').update(save.raw).digest('hex'),reloadCheck};
  saves.push(saveInfo);
  if(options.saveDir){const file=stage.id+'-pop'+o.population.count+'-seed'+seed+'-size'+size+'-save.json';writeFileSync(options.saveDir+'/'+file,save.raw);saveInfo.file=file;}
  stages.push({id:stage.id,status:ok?'passed':'blocked',from:stage.from,to:stage.to,entryTime:rnd(entry.time,2),endTime:rnd(o.time,2),elapsed:rnd(o.time-entry.time,2),deadline:stage.deadline,
   entry:summary(entry),end:summary(o),missing:missingGoals(stage,o),firstGroupComplete:firstGroupComplete===null?null:rnd(firstGroupComplete,2),
   targetBuildings:stage.build,builtDuringStage:stage.build.filter(([t,n])=>count(entry,t)<n).map(([t])=>t),
   gather:probeDelta(entryProbe,endProbe),foodStockNet:rnd(o.resources.food-entry.resources.food,2),
   foodBalance:rnd((endProbe.gatherDelivered+Object.entries(endProbe.foodIntake).filter(([k])=>k!=='gather').reduce((n,[,v])=>n+v,0))-(entryProbe.gatherDelivered+Object.entries(entryProbe.foodIntake).filter(([k])=>k!=='gather').reduce((n,[,v])=>n+v,0))-(endProbe.foodConsumed-entryProbe.foodConsumed),2),
   gateSampleSeconds:gates,gateTexts,lastBlock:lastBlock||{code:o.population.growthBlock?.code,gate:o.population.growthBlock?.gate,text:o.population.growthBlock?.text},
   growthAtEnd:api.explain({topic:'growth'}).growth,challenge:api.challenge?.active?api.challenge.current()?.result:null});
  if(!ok)break;
  // Continue the next stage from the legal reloaded snapshot, proving save continuity.
  api=reloaded.api;sim=reloaded.sim;o=ro;lastProbe=probeSnapshot(sim);
 }
 const fingerprint=url=>createHash('sha256').update(readFileSync(url)).digest('hex');
 return {kind:'f4-medium-growth-candidate',schema:1,policySha256:fingerprint(new URL(import.meta.url)),engineSha256:fingerprint(new URL('../frosthold-threejs.html',import.meta.url)),
  source:execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim(),
  world:{seed,terrainVersion:3,size,initialTerritory:'central-22x22'},initial:summary(api.observe()),openingAudit:api.openingAudit({workers:2,workShare:.6}),
  stages,saves,actions,firstOrder,firstBuilt,housingWoodCost,seasonSnapshots,final:summary(api.observe()),
  stop:stages.at(-1).status==='blocked'?'first-missed-stage':'all-stages-complete'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const arg=(key,fallback)=>process.argv.slice(2).find(a=>a.startsWith('--'+key+'='))?.split('=').slice(1).join('=')??fallback;
 const seed=Number(arg('seed',2027)),size=Number(arg('size',22)),out=arg('out',null),saveDir=arg('save-dir',null);
 const unlock=arg('unlock',null);const unlockTerritory=unlock?unlock.split(',').map(Number):null;
 const result=run(seed,size,{saveDir,unlockTerritory});
 if(out)writeFileSync(out,JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify({world:result.world,stop:result.stop,saves:result.saves.map(s=>({stage:s.stage,pop:s.pop,time:s.time,bytes:s.bytes,reloadOK:Object.values(s.reloadCheck).every(v=>v!==false)})),
  stages:result.stages.map(s=>({stage:s.id,status:s.status,from:s.entry.pop,to:s.end.pop,elapsed:s.elapsed,beds:s.end.beds,foodNet:s.foodStockNet,gatherDelivered:s.gather.gatherDelivered,gatherWorkSeconds:s.gather.gatherWorkSeconds,gatherBatches:s.gather.gatherBatches,balance:s.foodBalance,gate:s.end&&Object.entries(s.gateSampleSeconds).sort((a,b)=>b[1]-a[1])[0]?.[0]})),housingWoodCost:result.housingWoodCost},null,2));
}
