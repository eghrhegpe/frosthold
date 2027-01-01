// Short source-contract fixtures. Tree identities/positions are from the real fixed-seed world;
// selectively clearing nodes here isolates one physical cell and doesn't change the game rules.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const fresh=()=>bootGame(37,{tutorial:false});
function cellFixture(density=3){
 const f=fresh(),{sim}=f,groups=new Map();
 for(const p of sim.treeRecords)if(!sim.removedTrees.has(p.id)&&!sim.grid[p.cell].build){
  const a=groups.get(p.cell)||[];a.push(p.id);groups.set(p.cell,a);
 }
 const [cell,all]=[...groups].find(([,v])=>v.length===3),ids=all.slice(0,density);
 for(const p of sim.treeRecords)if(!ids.includes(p.id))sim.removeTreeInstance(p.id);
 const t=sim.grid[cell],b={type:'gather',x:t.wx,z:t.wz};
 return {...f,b,ids,cell};
}
function used(sim){return Object.values(sim.forageSeasonState().used).reduce((a,b)=>a+b,0)}
let passed=0;function check(name,fn){try{fn();passed++;console.log('PASS '+name)}catch(e){console.error('FAIL '+name,e.stack);process.exitCode=1;}}
check('FC1 one/two/three live trunks have caps .75/1/1',()=>{
 for(const d of [1,2,3]){
  const {sim,b,ids}=cellFixture(d),q=sim.forageRangeStats(b),expected=d===1?.75:1;
  assert.deepEqual([q.forestCells,q.matureTrees],[1,d]);close(q.seasonCapacity,expected);
  close(sim.regularForageTake(b,100),expected);close(used(sim),expected);
  assert.ok(Object.values(sim.forageSeasonState().used).every(n=>n<=.75+1e-9));
  close(sim.regularForageTake(b,100),0);
  assert.equal(sim.treeRecords.filter(p=>ids.includes(p.id)&&!sim.removedTrees.has(p.id)).length,d);
 }
});
check('FC2 distinct partial-radius views still share one physical cell budget',()=>{
 const {sim,b,ids}=cellFixture();
 const choices=[];for(let a=0;a<360;a+=2)for(let dist=4.15;dist<4.85;dist+=.025){
  const t={x:b.x+dist*Math.cos(a*Math.PI/180),z:b.z+dist*Math.sin(a*Math.PI/180)};
  const owned=sim.forestTrees(t);if(owned.length===1)choices.push({t,id:owned[0]});
 }
 const a=choices[0],other=choices.find(c=>c.id!==a.id);assert.ok(a&&other&&ids.includes(a.id)&&ids.includes(other.id));
 close(sim.regularForageTake(a.t,100),.75);
 const q=sim.forageRangeStats(other.t);close(q.seasonUsed,.75);close(q.seasonRemaining,.25);
 close(sim.regularForageTake(other.t,100),.25);close(used(sim),1);close(sim.regularForageTake(b,100),0);
});
check('FC3 mature tree removal and controlled maturation do not refund the same season',()=>{
 const {sim,b,ids}=cellFixture();
 close(sim.regularForageTake(b,1),1);const paid=Object.keys(sim.forageSeasonState().used).map(Number);
 for(const i of paid){assert.ok(sim.removeTreeInstance(i));sim.saplingIds.set(i,1);}
 assert.equal(sim.forageRangeStats(b).matureTrees,ids.length-paid.length);
 close(sim.regularForageTake(b,100),0);
 // Isolate maturation, without advancing time/season; the real growForest restores the same IDs.
 sim.growForest();assert.equal(sim.forageRangeStats(b).matureTrees,3);
 close(sim.regularForageTake(b,100),0);close(used(sim),1);
 sim.setSeasonForWorkTest((sim.seasonIndex+1)%4);close(sim.regularForageTake(b,100),1);close(used(sim),1);
});
check('FC4 old native same-season over-cap usage preserved, only new extraction blocked',()=>{
 const {sim,b,ids}=cellFixture();sim.regularForageTake(b,0);assert.ok(sim.save());
 const raw=JSON.parse(sim.savedRaw);raw.resources.forestForage.used={[ids[0]]:1.5,[ids[1]]:.5};
 raw.resources.forestForage.huts={legacy:2};
 const restored=bootGame(37,{nativeRaw:JSON.stringify(raw),tutorial:false}).sim;
 close(restored.forageRangeStats(b).seasonUsed,2);close(restored.forageRangeStats(b).seasonRemaining,0);
 close(restored.regularForageTake(b,3),0);close(used(restored),2);
 assert.ok(restored.save()&&restored.load());close(used(restored),2);
 restored.setSeasonForWorkTest((restored.seasonIndex+1)%4);close(restored.regularForageTake(b,3),1);
});
check('FC5 stale competing tickets and old-season tickets cannot duplicate the debit',()=>{
 const {sim,b}=cellFixture(),peer={x:b.x+.001,z:b.z};
 const a=sim.forageTicket(b,null,3),c=sim.forageTicket(peer,null,3);
 close(sim.forageDebit(a,3),1);close(sim.forageDebit(c,3),0);close(used(sim),1);
 sim.setSeasonForWorkTest((sim.seasonIndex+1)%4);close(sim.forageDebit(a,3),0);close(used(sim),0);
 close(sim.regularForageTake(b,3),1);
});
check('FC6 default forest hunting shares quota; existing separate wildlife mode stays separate',()=>{
 const {sim,b}=cellFixture(),v=sim.villagers[0],hunter={...b,type:'hunter',workers:[v]};
 close(sim.regularForageTake(b,.75),.75);
 v.job=hunter;v.state='working';assert.ok(sim.p2.jobs.hunter.work(v,hunter));
 const lot=sim.groundLots.find(l=>l.source==='hunter');assert.ok(lot);
 close(lot.amount,.25);close(lot.leather,.1);close(used(sim),1);
 const w=bootGame(37,{tutorial:false,searchSuffix:'&wildlife=1'}).sim;
 assert.ok(w.save());const before=JSON.parse(w.savedRaw);
 assert.equal(before.features.wildlife,true);assert.equal(before.herds[0].population,12);
 const h=before.herds[0],t=w.grid[h.habitatCellKeys[0]],animalHut={type:'hunter',x:t.wx,z:t.wz,workers:[w.villagers[0]]};
 const worker=w.villagers[0];worker.job=animalHut;worker.state='working';assert.ok(w.p2.jobs.hunter.work(worker,animalHut));
 assert.ok(w.save());const after=JSON.parse(w.savedRaw);assert.equal(after.herds[0].population,11);
 assert.deepEqual(after.resources.forestForage,before.resources.forestForage);
});
check('FC7 exact native new-mode save retains quota until next season, snapshot restore identical',()=>{
 const {sim,b,snapshot}=cellFixture();close(sim.regularForageTake(b,.6),.6);const before=snapshot.capture();
 close(sim.regularForageTake(b,2),.4);assert.ok(snapshot.restore(before).ok);
 assert.ok(snapshot.compare(before,snapshot.capture()).equal);
 close(sim.forageRangeStats(b).seasonRemaining,.4);
 assert.ok(sim.save());const cold=bootGame(37,{nativeRaw:sim.savedRaw,tutorial:false}).sim;
 close(cold.regularForageTake(b,2),.4);close(cold.regularForageTake(b,2),0);
 cold.setSeasonForWorkTest((cold.seasonIndex+1)%4);close(cold.regularForageTake(b,2),1);
});
// Native save fixtures set only season time/population to reach the boundary without long tests.
const wild=()=>bootGame(37,{tutorial:false,searchSuffix:'&wildlife=1'});
function readWild(sim){assert.ok(sim.save());return JSON.parse(sim.savedRaw)}
function wildNative(raw,search){return bootGame(37,{nativeRaw:JSON.stringify(raw),search,tutorial:false});}
function setHerdPop(raw,n){const h=raw.herds[0];h.population=n;h.adults=n;h.juveniles=0;raw.wildlifeLedger.harvests=raw.wildlifeLedger.initialPopulation-n;}
function nextWildSeason(raw){const f=wildNative({...raw,seasonTime:89.95});assert.ok(f.api.advance(.05).ok);return readWild(f.sim)}
check('FC8 surviving herds at the hunting floor recover seasonally, never double birth or resurrect',()=>{
 const base=readWild(wild().sim);
 for(const n of [4,5,0,1]){
  const raw=structuredClone(base);setHerdPop(raw,n);
  const a=nextWildSeason(raw),b=nextWildSeason(a),expected=n>=2?n+1:n;
  assert.equal(a.herds[0].population,expected);assert.equal(b.herds[0].population,n>=2?n+2:n);
  assert.equal(a.wildlifeLedger.births,n>=2?1:0);assert.equal(b.wildlifeLedger.births,n>=2?2:0);
  const same=wildNative(a);assert.ok(same.api.advance(.05).ok);assert.equal(readWild(same.sim).wildlifeLedger.births,a.wildlifeLedger.births);
  assert.equal(b.herds[0].adults+b.herds[0].juveniles,b.herds[0].population);
  assert.equal(b.herds[0].population,b.wildlifeLedger.initialPopulation+b.wildlifeLedger.births-b.wildlifeLedger.deaths-b.wildlifeLedger.harvests);
 }
});
check('FC9 live mature forest capacity drops with clearing, recovers only through actual maturation',()=>{
 const f=wild(),before=readWild(f.sim),h=before.herds[0],keep=h.habitatCellKeys.slice(0,4);
 const remove=h.habitatCellKeys.filter(k=>!keep.includes(k));
 const hunter={type:'hunter',x:f.sim.grid[h.habitatCellKeys[0]].wx,z:f.sim.grid[h.habitatCellKeys[0]].wz};
 assert.ok(f.sim.p2.jobs.hunter.canAssign(hunter));
 for(const t of f.sim.treeRecords)if(remove.includes(t.cell)&&!f.sim.removedTrees.has(t.id))f.sim.removeTreeInstance(t.id);
 const cut=readWild(f.sim);assert.equal(cut.herds[0].population,12,'no within-season population deletion');
 const reduced=nextWildSeason(cut);assert.equal(reduced.herds[0].population,5);assert.equal(reduced.wildlifeLedger.deaths,7);
 // Reopen the actual changed save and restore a single cleared cell's trees as saplings.
 const f2=wildNative(reduced),revive=remove[0];for(const t of f2.sim.treeRecords)if(t.cell===revive){assert.ok(f2.sim.removedTrees.has(t.id));f2.sim.saplingIds.set(t.id,1);}
 f2.sim.growForest();const mature=readWild(f2.sim);assert.equal(mature.herds[0].population,5);
 const regrown=nextWildSeason(mature);assert.equal(regrown.herds[0].population,6);assert.equal(regrown.wildlifeLedger.births,1);
 const f3=wildNative(regrown);for(const t of f3.sim.treeRecords)if(h.habitatCellKeys.includes(t.cell)&&!f3.sim.removedTrees.has(t.id))f3.sim.removeTreeInstance(t.id);
 assert.equal(f3.sim.p2.jobs.hunter.canAssign(hunter),false);assert.equal(readWild(f3.sim).herds[0].population,6);
 const extinct=nextWildSeason(readWild(f3.sim));assert.equal(extinct.herds[0].population,0);assert.equal(extinct.wildlifeLedger.deaths,13);
 assert.equal(nextWildSeason(extinct).herds[0].population,0);
});
check('FC10 actual GameAPI hunter sites and production agree on live herd, no stale site cache',()=>{
 const {sim,api}=wild(),raw=readWild(sim),keys=raw.herds[0].habitatCellKeys;
 const sites=api.sites('hunter',sim.grid.length);assert.ok(sites.length>0);
 const [x,z,rot]=sites[0];assert.ok(sim.p2.jobs.hunter.canAssign({x,z,type:'hunter'}));
 const out=api.execute({type:'build',building:'hunter',x,z,rot});assert.ok(out.ok,JSON.stringify(out));
 // Verify the actual in-game build, staffing and hauling, not a simulated output injection.
 const hunter=sim.buildings.find(b=>b.id===out.result.buildingId);assert.ok(hunter);
 for(let i=0;i<24&&sim.deliveries.leather<=0;i++)assert.ok(api.advance(5).ok);
 const after=readWild(sim);assert.ok(after.wildlifeLedger.harvests>0&&sim.deliveries.leather>0,JSON.stringify({harvests:after.wildlifeLedger.harvests,delivered:sim.deliveries.leather,progress:hunter.progress}));
 console.log('FC10 REAL DELIVERY',JSON.stringify({site:[x,z,rot],seconds:sim.gameTime,harvests:after.wildlifeLedger.harvests,leather:sim.deliveries.leather,food:sim.deliveries.food,tools:sim.resources.tools}));
 assert.ok(api.sites('hunter',sim.grid.length).length>0);
 for(const t of sim.treeRecords)if(keys.includes(t.cell)&&!sim.removedTrees.has(t.id))sim.removeTreeInstance(t.id);
 assert.equal(api.sites('hunter',sim.grid.length).length,0);assert.equal(sim.p2.jobs.hunter.canAssign(hunter),false);
 const harvests=readWild(sim).wildlifeLedger.harvests;assert.equal(sim.p2.jobs.hunter.work(sim.villagers[0],hunter),false);assert.equal(readWild(sim).wildlifeLedger.harvests,harvests);
});
check('FC11 existing save owns mode and empty/extinct population, legacy non-empty infers opt-in',()=>{
 const off=readWild(fresh().sim),on=readWild(wild().sim);
 const forced=readWild(wildNative(off,'?seed=37&wildlife=1').sim);assert.equal(forced.features.wildlife,false);assert.equal(forced.herds.length,0);
 const empty=structuredClone(on);empty.herds=[];empty.wildlifeLedger.deaths=empty.wildlifeLedger.initialPopulation;
 const e=readWild(wildNative(empty,'?seed=37&wildlife=1').sim);assert.equal(e.features.wildlife,true);assert.equal(e.herds.length,0);assert.equal(e.wildlifeLedger.deaths,empty.wildlifeLedger.deaths);
 const old=structuredClone(on);delete old.features;const recovered=readWild(wildNative(old).sim);assert.equal(recovered.features.wildlife,true);assert.deepEqual(recovered.herds,on.herds);assert.deepEqual(recovered.wildlifeLedger,on.wildlifeLedger);
});
console.log('FOREST-FOOD-CAPACITY '+passed+'/11');if(passed!==11)process.exitCode=1;
