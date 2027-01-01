// Controlled local real-work probes, deliberately NOT full legitimate campaigns.
// Fixtures seed a completed hut and pin a worker to one target to isolate the
// slot contract. No stock grants, no direct successful work callback.
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {forestryResearchPatch} from './forestry-frontier-patches.mjs';
const r=x=>Math.round(x*1e6)/1e6;
const expose=`globalThis.__forestProbe.fixture={forestTask,forestLand,growForest,treeStateOf,serializeTreeRecords,forageQuotaParts,forageDebit,forestCutBudget,forestCutTokensPreview,forestTreeAllowed,forestRange,repackTreeRenderSlots};`;
const boot=(seed,raw=null,arm='slots6')=>bootGame(seed,{tutorial:false,...(raw?{nativeRaw:raw}:{}),sourcePatch:s=>forestryResearchPatch(arm,s),experimentPatch:expose});
const checks=[];
for(const seed of [11,37]){
 let h=boot(seed),{sim,api}=h,fx=sim.forestProbe.fixture;
 const [x,z]=sim.grid.frontierLayoutPlan.reservedSupport.lumber;
 assert.ok(sim.canPlace('lumber',x,z,0));sim.seedBuild('lumber',x,z);
 const yard=sim.buildings.at(-1),v=sim.villagers[0],w=sim.villagers[1];
 for(const b of sim.buildings){b.active=b===yard;b.workers=[];}
 for(const actor of sim.villagers)Object.assign(actor,{job:null,state:'idle',wait:1e9,retryAt:1e9,readyAt:0,path:[],wandering:false});
 yard.forestCut=false;yard.forestPlant=true;yard.plantSpecies='oak';yard.stopAt=null;
 sim.resources.happiness=100;
 const occupied=(cell)=>sim.treeRecords.filter(p=>p.cell===cell&&fx.treeStateOf(p)!=='removed');
 const candidates=sim.grid.map((t,cell)=>({t,cell,ids:occupied(cell)})).filter(c=>fx.forestLand(c.t)&&Math.hypot(c.t.wx-yard.x,c.t.wz-yard.z)<4.5&&c.ids.length>=2).sort((a,b)=>b.ids.length-a.ids.length);
 const {cell,t,ids}=candidates[0];assert.ok(cell>=0);
 const initial=ids.length,startWood=sim.resources.wood,startDelivery=sim.deliveries.wood,timings=[];
 function plant(){
  assert.equal(fx.forestTask(yard,~cell,{cut:false,plant:true}),'plant');
  yard.workers=[v];Object.assign(v,{job:yard,state:'working',treeId:~cell,planting:true,wait:0,x:t.wx,z:t.wz,tx:t.wx,tz:t.wz,readyAt:0,retryAt:0,path:[]});delete v.workCycleBasis;
  // The existing negative-ID claim prevents the second worker from selecting
  // this same pending placement, even though six physical slots are possible.
  const second=sim.lumberApproach(yard,w);if(second)assert.notEqual(w.treeId,~cell);w.job=null;w.retryAt=1e9;
  let n=0;while(v.job===yard&&n<160){sim.stepVillagers(.05);sim.setTimeForWorkTest(sim.gameTime+.05);n++;}
  assert.ok(v.job!==yard);assert.ok(n*.05>=6&&n*.05<=6.1);timings.push(r(n*.05));
 }
 while(occupied(cell).length<6)plant();
 assert.equal(occupied(cell).length,6);assert.equal(fx.forestTask(yard,~cell,{cut:false,plant:true}),'');assert.equal(sim.plantedTreeSlot(cell,'oak'),null);
 assert.equal(sim.resources.wood,startWood);assert.equal(sim.deliveries.wood,startDelivery);assert.equal(sim.groundLots.filter(l=>l.kind==='wood').length,0);
 const original=occupied(cell).map(p=>[p.id,p.x,p.z,fx.treeStateOf(p),sim.saplingIds.get(p.id)??0]);
 assert.ok(sim.save());h=boot(seed,sim.savedRaw);const cold=h.sim,cf=cold.forestProbe.fixture;
 const actual=cold.treeRecords.filter(p=>p.cell===cell&&cf.treeStateOf(p)!=='removed').map(p=>[p.id,p.x,p.z,cf.treeStateOf(p),cold.saplingIds.get(p.id)??0]);
 assert.equal(JSON.stringify(actual),JSON.stringify(original));assert.equal(actual.length,6);
 const seedlings=actual.filter(p=>p[3]==='sapling').map(p=>p[0]);assert.equal(seedlings.length,6-initial);
 for(let i=0;i<5;i++)cf.growForest();
 assert.ok(seedlings.every(id=>cf.treeStateOf(cold.treeRecords[id])==='sapling'));
 cf.growForest();assert.ok(seedlings.every(id=>cf.treeStateOf(cold.treeRecords[id])==='mature'));
 // Independent per-cell forage ledger: all six mature records still share 1.
 const allIds=actual.map(p=>p[0]),state=cold.forageSeasonState(),parts=()=>cf.forageQuotaParts(allIds,state.used,9).map(p=>({...p,hut:'fixture-one-cell',season:state.key}));
 assert.equal(cf.forageDebit(parts(),9),1);assert.equal(cf.forageDebit(parts(),9),0);
 // Actual mature removal and subsequent planting of the same stable slot.
 const old=allIds[0],length=cold.treeRecords.length;assert.ok(cold.removeTreeInstance(old));
 const newId=cold.plantedTreeSlot(cell,'pine');assert.equal(newId,old);assert.equal(cold.treeRecords.length,length);assert.equal(cold.saplingIds.get(old),4);
 for(let i=0;i<3;i++)cf.growForest();assert.equal(cf.treeStateOf(cold.treeRecords[old]),'sapling');cf.growForest();assert.equal(cf.treeStateOf(cold.treeRecords[old]),'mature');
 assert.equal(cf.forageDebit(parts(),9),0);
 const land=cold.grid[cell];land.road=true;assert.equal(cold.plantedTreeSlot(cell,'oak'),null);land.road=false;
 const identityBefore=JSON.stringify(cold.treeRecords.map(t=>[t.id,t.cell,t.x,t.z,cf.treeStateOf(t)]));cf.repackTreeRenderSlots(cold.treeRecords.map(t=>t.id).reverse());assert.equal(JSON.stringify(cold.treeRecords.map(t=>[t.id,t.cell,t.x,t.z,cf.treeStateOf(t)])),identityBefore);
 checks.push({seed,initial,cell,slots:6,seedlings:seedlings.length,timings,seventhRejected:true,noWood:true,otherClaimExcluded:true,nativeIdentityEqual:true,oakMatureAfter:6,pineMatureAfter:4,reusedId:old,noAddedRecord:true,forageCap:1,repeatQuota:0,repackIdentityEqual:true});
}
// A dimensionless budget check using actual token functions on the same
// controlled stand; changing mature trees to stumps retains slot capacity.
// This test mutates local fixture state by construction, separate from the
// legal campaigns, and checks query purity & reserve rather than play balance.
const tokenChecks=[];
for(const arm of ['current','established-token']){
 const {sim,snapshot}=boot(37,null,arm),fx=sim.forestProbe.fixture;
 const [x,z]=sim.grid.frontierLayoutPlan.reservedSupport.lumber;sim.seedBuild('lumber',x,z);const yard=sim.buildings.at(-1);
 const candidates=sim.treeRecords.filter(t=>fx.forestRange(yard,t.id)&&fx.treeStateOf(t)==='mature');assert.ok(candidates.length>8);
 for(const tree of candidates.slice(0,3)){assert.ok(sim.removeTreeInstance(tree.id));sim.stumps.add(tree.id);tree.state='stump';}
 const M=sim.forestMatureIn(yard),C=sim.treeRecords.filter(p=>fx.forestRange(yard,p.id)&&fx.treeStateOf(p)!=='removed').length;
 yard.forestCutTokens=0;yard.forestCutClock=sim.gameTime;sim.setTimeForWorkTest(sim.gameTime+27);
 const before=snapshot.capture(),preview=fx.forestCutTokensPreview(yard);
 const expected=Math.min(2,27*(arm==='current'?M:C)/540);
 assert.ok(Math.abs(preview-expected)<1e-9);assert.ok(snapshot.compare(before,snapshot.capture()).equal);
 // No house/site/population/stock rule is changed; reserve is still measured
 // by real mature tree IDs, with other pending claims subtracted.
 const live=sim.treeRecords.filter(p=>fx.forestRange(yard,p.id)&&fx.treeStateOf(p)==='mature'),candidate=live[0].id;
 const reserved=new Set(live.slice(1,1+M-6).map(p=>p.id));assert.equal(fx.forestTreeAllowed(candidate,null,reserved),false);
 tokenChecks.push({arm,M,C,preview:r(preview),expected:r(expected),readOnly:true,reserveProtected:true});
}
console.log(JSON.stringify({kind:'forestry-frontier-controlled-local-contracts-not-campaign',checks,tokenChecks},null,2));
