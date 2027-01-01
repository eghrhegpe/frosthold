import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const seed=37;
const {sim,api}=bootGame(seed);
const base=sim.buildingDefs.granary.storageCapacity;
const raised=Math.round(base*1.5);
const initialCap=sim.foodCap();
const findSite=(sim,api)=>api.sites('granary',sim.grid.length).filter(([x,z])=>
  sim.footprintCells('granary',x,z,0).every(t=>t.type==='grass'))
  .sort((a,b)=>Math.hypot(...a)-Math.hypot(...b))[0];
const [x,z]=findSite(sim,api);
assert.equal(api.execute({type:'build',building:'granary',variant:'raised',x,z}).code,'blocked');
assert.equal(api.execute({type:'buildArea',building:'granary',variant:'raised',cells:[[x,z]]}).code,'blocked');
sim.seedBuild('granary',x,z);
const old=sim.buildings.at(-1),id=old.id;
const action={type:'upgradeGranary',buildingId:id};
const legal=()=>api.legalActions().actions.find(a=>a.type===action.type&&a.buildingId===id);
const capacity=game=>game.api.observe().buildings.find(b=>b.id===id).storageCapacity;
assert.equal(capacity({api}),base);
assert.equal(sim.foodCap(),initialCap+base);
assert.equal(api.execute({type:'upgradeHouse',buildingId:id}).code,'blocked');
sim.resources.stone=19;
assert.equal(legal().allowed,false);
assert.equal(api.execute(action).code,'shortage');
assert.equal(sim.resources.stone,19);
assert.equal(old.upgradeProgress,undefined);
sim.resources.stone=40;
assert.equal(legal().allowed,true);
assert.ok(api.execute({type:'setActive',buildingId:id,active:false}).ok);
assert.equal(api.execute(action).code,'blocked');
assert.ok(api.execute({type:'setActive',buildingId:id,active:true}).ok);
assert.ok(api.execute(action).ok);
assert.equal(sim.resources.stone,20);
assert.equal(api.execute(action).code,'blocked');
assert.equal(legal(),undefined);

// Still a regular, operating granary until construction completes.
assert.equal(old.progress,1);
assert.equal(sim.p2.food.add('grain',70,old,{}),70);
assert.equal(sim.p2.flour.add(20,old,{}),20);
for(let i=0;i<1200&&old.upgradeProgress<.25;i++)sim.stepWorld(.05);
assert.ok(old.upgradeProgress>=.25&&old.upgradeProgress<1);
assert.equal(capacity({api}),base);
assert.equal(sim.foodCap(),initialCap+base);
sim.save();
const next=bootGame(seed,{nativeRaw:sim.savedRaw});
const b=next.sim.buildings.find(q=>q.id===id);
assert.equal(b.foodStock,old.foodStock);
assert.equal(b.flourStock,old.flourStock);
assert.equal(b.upgradeProgress,old.upgradeProgress);
assert.ok(b.site);
assert.equal(capacity(next),base);
for(let i=0;i<1400&&b.upgradeProgress<.97;i++)next.sim.stepWorld(.05);
assert.ok(b.upgradeProgress>=.97&&b.upgradeProgress<1);

// Hold a real delivery reservation across the completion tick. It must still
// belong to the very same warehouse, and the actual unload must use its new cap.
const carrier={};
const lot={kind:'rawGrain',foodKind:'grain',amount:5,reserved:5,store:b,worker:carrier,x,z,since:next.sim.gameTime};
carrier.lot=lot;
next.sim.groundLots.push(lot);
assert.match(next.sim.siteFacts(b).at(-1),/在途预留 5/);
const mesh=b.mesh,flour=b.flourStock;
for(let i=0;i<200&&!b.variant;i++)next.sim.stepWorld(.05);
assert.equal(b.variant,'raised');
assert.equal(b.upgradeProgress,undefined);
assert.equal(b.site,null);
assert.notEqual(b.mesh,mesh);
assert.equal(b.flourStock,flour);
assert.equal(lot.store,b);
assert.equal(lot.reserved,5);
assert.ok(next.sim.footprintCells('granary',x,z,0).every(t=>t.build===b));
assert.equal(capacity(next),raised);
assert.equal(next.sim.foodCap(),initialCap+raised);
const before=b.foodStock;
next.sim.finishLot(carrier);
assert.equal(b.foodStock,before+5);
assert.ok(!next.sim.groundLots.includes(lot));
assert.equal(next.api.execute(action).code,'blocked');

// Total capacity rises only once and doesn't change another warehouse's cap.
const free=raised-b.foodStock-b.flourStock;
assert.ok(free>base-b.foodStock-b.flourStock);
assert.ok(Math.abs(next.sim.p2.flour.add(raised,b,{})-free)<1e-7);
assert.equal(next.api.execute({type:'demolish',buildingId:id}).code,'blocked');
const [nx,nz]=findSite(next.sim,next.api);
next.sim.seedBuild('granary',nx,nz);
assert.equal(next.sim.foodCap(),initialCap+raised+base);
next.sim.save();
const done=bootGame(seed,{nativeRaw:next.sim.savedRaw});
const restored=done.sim.buildings.find(q=>q.id===id);
assert.equal(restored.variant,'raised');
assert.equal(restored.foodStock,b.foodStock);
assert.equal(restored.flourStock,b.flourStock);
assert.equal(capacity(done),raised);
assert.equal(done.sim.foodCap(),initialCap+raised+base);
assert.equal(done.api.execute(action).code,'blocked');
console.log(`granary upgrade passed (${base} → ${raised})`);
