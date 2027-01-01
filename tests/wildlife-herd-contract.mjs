// Wildlife herd habitat contracts (moved from the reverted forest cell-cap test file).
// Covers deer recovery, live mature-forest capacity, GameAPI site parity and saved mode ownership.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const fresh=()=>bootGame(37,{tutorial:false});
function legacyFresh(){const {sim}=fresh();assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw);raw.features.wildlife=false;raw.herds=[];raw.herdIdSeq=1;raw.wildlifeLedger={initialPopulation:0,births:0,deaths:0,harvests:0};return bootGame(37,{nativeRaw:JSON.stringify(raw),tutorial:false});}
let passed=0;function check(name,fn){try{fn();passed++;console.log('PASS '+name)}catch(e){console.error('FAIL '+name,e.stack);process.exitCode=1;}}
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
 // Reopen the actual changed save and restore a single cleared cell's trees as saplings; advance a real season.
 const f2=wildNative(reduced),revive=remove[0];for(const t of f2.sim.treeRecords)if(t.cell===revive){assert.ok(f2.sim.removedTrees.has(t.id));f2.sim.saplingIds.set(t.id,1);}
 const mature=nextWildSeason(readWild(f2.sim));assert.equal(mature.herds[0].population,6);assert.equal(mature.wildlifeLedger.births,1);
 const stable=nextWildSeason(mature);assert.equal(stable.herds[0].population,6);assert.equal(stable.wildlifeLedger.births,1);
 const f3=wildNative(stable);for(const t of f3.sim.treeRecords)if(h.habitatCellKeys.includes(t.cell)&&!f3.sim.removedTrees.has(t.id))f3.sim.removeTreeInstance(t.id);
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
 const off=readWild(legacyFresh().sim),on=readWild(wild().sim);
 const forced=readWild(wildNative(off,'?seed=37&wildlife=1').sim);assert.equal(forced.features.wildlife,false);assert.equal(forced.herds.length,0);
 const empty=structuredClone(on);empty.herds=[];empty.wildlifeLedger.deaths=empty.wildlifeLedger.initialPopulation;
 const e=readWild(wildNative(empty,'?seed=37&wildlife=1').sim);assert.equal(e.features.wildlife,true);assert.equal(e.herds.length,0);assert.equal(e.wildlifeLedger.deaths,empty.wildlifeLedger.deaths);
 const old=structuredClone(on);delete old.features;const recovered=readWild(wildNative(old).sim);assert.equal(recovered.features.wildlife,true);assert.deepEqual(recovered.herds,on.herds);assert.deepEqual(recovered.wildlifeLedger,on.wildlifeLedger);
});
console.log(`WILDLIFE-HERD-CONTRACT ${passed}/4`);if(passed!==4)process.exitCode=1;
