// Forest forage quota contracts (FC1-FC7). Wildlife herd contracts live in wildlife-herd-contract.mjs.
// Tree identities/positions are from the real fixed-seed world; selectively clearing nodes isolates one physical cell.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const radiusProbe='globalThis.__experimentProbe={radius:()=>FOREST_FOOD_RADIUS};';
const fresh=()=>bootGame(37,{tutorial:false,experimentPatch:radiusProbe});
function legacyFresh(){const {sim}=fresh();assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw);raw.features.wildlife=false;raw.herds=[];raw.herdIdSeq=1;raw.wildlifeLedger={initialPopulation:0,births:0,deaths:0,harvests:0};return bootGame(37,{nativeRaw:JSON.stringify(raw),tutorial:false});}
function cellFixture(density=3,legacy=false){
 const f=legacy?legacyFresh():fresh(),{sim}=f,groups=new Map();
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
check('FC1 one/two/three live trunks are capped at .5 per tree and 1 per cell',()=>{
 for(const d of [1,2,3]){
  const {sim,b,ids}=cellFixture(d),q=sim.forageRangeStats(b),expected=Math.min(d*.5,1);
  assert.deepEqual([q.forestCells,q.matureTrees],[1,d]);close(q.seasonCapacity,expected);
  close(sim.regularForageTake(b,100),expected);close(used(sim),expected);
  assert.ok(Object.values(sim.forageSeasonState().used).every(n=>n<=.5+1e-9));
  close(sim.regularForageTake(b,100),0);
  assert.equal(sim.treeRecords.filter(p=>ids.includes(p.id)&&!sim.removedTrees.has(p.id)).length,d);
 }
});
check('FC2 distinct partial-radius views still share one physical cell budget',()=>{
 const {sim,b,ids}=cellFixture();
 const R=sim.experimentProbe.radius();const choices=[];for(let a=0;a<360;a+=2)for(let dist=R-.35;dist<R+.35;dist+=.025){
  const t={x:b.x+dist*Math.cos(a*Math.PI/180),z:b.z+dist*Math.sin(a*Math.PI/180)};
  const owned=sim.forestTrees(t);if(owned.length===1)choices.push({t,id:owned[0]});
 }
 const a=choices[0],other=choices.find(c=>c.id!==a.id);assert.ok(a&&other&&ids.includes(a.id)&&ids.includes(other.id));
 close(sim.regularForageTake(a.t,100),.5);
 const q=sim.forageRangeStats(other.t);close(q.seasonUsed,.5);close(q.seasonRemaining,.5);
 close(sim.regularForageTake(other.t,100),.5);close(used(sim),1);close(sim.regularForageTake(b,100),0);close(used(sim),1);close(sim.regularForageTake(b,100),0);
});
check('FC3 mature tree removal does not refund the same season',()=>{
 const {sim,b,ids}=cellFixture();
 close(sim.regularForageTake(b,.5),.5);const paid=Object.keys(sim.forageSeasonState().used).map(Number);
 for(const i of paid){assert.ok(sim.removeTreeInstance(i));sim.saplingIds.set(i,1);}
 assert.equal(sim.forageRangeStats(b).matureTrees,ids.length-paid.length);
 close(sim.regularForageTake(b,100),.5);close(used(sim),1);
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
check('FC6 historical forest hunting shares quota; default herd mode stays separate',()=>{
 const {sim,b}=cellFixture(3,true),v=sim.villagers[0],hunter={...b,type:'hunter',workers:[v]};
 close(sim.regularForageTake(b,.5),.5);
 v.job=hunter;v.state='working';assert.ok(sim.p2.jobs.hunter.work(v,hunter));
 const lot=sim.groundLots.find(l=>l.source==='hunter');assert.ok(lot);
 close(lot.amount,.5);close(lot.leather,.2);close(used(sim),1);
 const w=fresh().sim;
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
console.log('FOREST-FOOD-CAPACITY '+passed+'/7');if(passed!==7)process.exitCode=1;
