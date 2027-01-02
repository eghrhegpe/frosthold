// Mechanism comparisons from identical native saves. Variant switch isolates
// behavior; construction economics separately measured by workshop-upgrade-roi.mjs.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {fixtureSite,prepositionWorkshopWorker,watchWorkshopBatch} from '../tests/workshop-batch-fixture.mjs';
const seed=37,dt=.05,sourceSha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),result=[];
function rootFor(type){
 const root=bootGame(seed,{tutorial:false}),{sim}=root;
 sim.seedBuild(type,...fixtureSite(root,type,{grass:false}));
 const id=sim.buildings.at(-1).id;
 sim.resources.tools=20;sim.resources.happiness=100;assert.ok(sim.save());
 return {raw:sim.savedRaw,id};
}
function branch(root,variant){
 const g=bootGame(seed,{nativeRaw:root.raw,tutorial:false}),b=g.sim.buildings.find(b=>b.id===root.id);
 if(variant)b.variant=variant;
 for(const q of g.sim.buildings)q.active=q===b;
 b.stopAt=100;return {...g,b};
}
function output(g,kind){
 const v=prepositionWorkshopWorker(g,g.b),w=watchWorkshopBatch(g,g.b,v,kind);
 const ticks=w.runToDrop(400),lot=w.lots()[0],actual=g.sim.groundLots.find(l=>l.id===lot.id);
 assert.ok(actual);const detail={foodKind:actual.foodKind,amount:actual.amount,leather:actual.leather};
 const before={food:g.sim.deliveries.food,leather:g.sim.deliveries.leather};
 if(!actual.worker)assert.ok(g.sim.offerPickup(g.sim.villagers[1],[actual],new Set(),false,false));
 const haul=w.runToReceipt(lot.id,lot.produced,1200);
 return {productionSec:ticks*dt,haulSec:haul*dt,produced:lot.produced,received:lot.received,...detail,foodReceipt:g.sim.deliveries.food-before.food,leatherReceipt:g.sim.deliveries.leather-before.leather,recovery:g.b.hideRecovery??0};
}
for(const [type,variant] of [['gather','sortingShelf'],['fisher','netShelter']]){
 const root=rootFor(type),arms=[];
 for(const upgrade of [false,true]){
  const g=branch(root,upgrade?variant:null);
  const quota=()=>g.sim[type==='gather'?'forageRangeStats':'fisheryStats'](g.b).seasonRemaining,initial=quota();
  const run=output(g,'food');assert.equal(run.received,1);
  arms.push({upgrade,quota:initial,quotaAfter:quota(),...run});
 }
 assert.equal(arms[0].quotaAfter,arms[1].quotaAfter);
 result.push({type,variant,ab:{sameRoot:true,base:arms[0],upgrade:arms[1]},bottleneck:'shared seasonal ecological quota unchanged'});
}
{
 const type='lumber',variant='seedlingYard',root=rootFor(type),arms=[];
 for(const species of ['oak','pine'])for(const upgrade of [false,true]){
  const g=branch(root,upgrade?variant:null),{sim,b}=g;
  b.forestCut=false;b.forestPlant=true;b.plantSpecies=species;
  const v=prepositionWorkshopWorker(g,b),ap=sim.lumberApproach(b,v);
  assert.ok(ap);assert.ok(v.planting);
  const target=v.treeId,rec=target>=0?sim.treeRecords[target]:null,tile=target<0?sim.grid[~target]:null;
  const xy=rec?{x:rec.x,z:rec.z}:{x:tile.wx,z:tile.wz};
  Object.assign(v,{x:xy.x,z:xy.z,tx:xy.x,tz:xy.z});
  const before=new Set(sim.treeRecords.map(r=>r.id));let ticks=0;
  for(;ticks<400&&v.job===b;ticks++){sim.stepVillagers(dt);sim.setTimeForWorkTest(sim.gameTime+dt);}
  const tree=sim.treeRecords.find(r=>!before.has(r.id));assert.ok(tree);
  const tid=tree.id,initial=sim.saplingIds.get(tid);b.active=false;
  for(const actor of sim.villagers){sim.releaseVillager(actor);actor.readyAt=1e9;actor.retryAt=1e9;}
  const states=[];
  // Test real season transition, skipping intervening duration (not yearly throughput).
  for(let i=0;i<6&&sim.saplingIds.has(tid);i++){sim.setSeasonTimeForWorkTest(89.99);sim.stepWorld(dt);states.push([sim.seasonIndex,sim.saplingIds.get(tid)??0,sim.treeRecords[tid].state]);}
  arms.push({species,upgrade,target,tid,plantSec:ticks*dt,maturitySeasons:initial,states,woodReceipt:sim.deliveries.wood});
 }
 result.push({type,variant,ab:{sameRoot:true,base:arms.filter(a=>!a.upgrade),upgrade:arms.filter(a=>a.upgrade)},bottleneck:'new sapling maturation only; no measured stable timber increment'});
}
{
 const type='hunter',variant='hideFrame',root=rootFor(type),arms=[];
 for(const upgrade of [false,true]){
  const g=branch(root,upgrade?variant:null),{sim}=g;
  const read=()=>{assert.ok(sim.save());const s=JSON.parse(sim.savedRaw);return {herds:s.herds.map(h=>h.population),harvests:s.wildlifeLedger.harvests};};
  const before=read(),cycles=[];
  for(let i=0;i<4;i++)cycles.push(output(g,'hunter'));
  arms.push({upgrade,before,after:read(),cycles,foodReceipt:cycles.reduce((n,c)=>n+c.foodReceipt,0),leatherReceipt:cycles.reduce((n,c)=>n+c.leatherReceipt,0)});
 }
 assert.equal(arms[0].foodReceipt,arms[1].foodReceipt);
 assert.equal(arms[1].leatherReceipt-arms[0].leatherReceipt,1);
 result.push({type,variant,ab:{sameRoot:true,base:arms[0],upgrade:arms[1]},bottleneck:'herd regeneration and downstream leather demand'});
}
console.log(JSON.stringify({sourceSha,seed,scope:'isolated variant-only mechanism; paid construction separately measured; no yearly extrapolation',rows:result},null,2));
