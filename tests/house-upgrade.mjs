import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { BALANCE } from './balance-contracts.mjs';

const B = BALANCE.beds;

// Only seed the original cottage and stone; use actual dispatch and native saves.
const {sim,api}=bootGame(37);
const [x,z]=api.sites('house',sim.grid.length).filter(([x,z])=>
  sim.footprintCells('house',x,z,0).every(t=>t.type==='grass'))
  .sort((a,b)=>Math.hypot(...a)-Math.hypot(...b))[0];
sim.seedBuild('house',x,z);
const b=sim.buildings.at(-1), action={type:'upgradeHouse',buildingId:b.id};
sim.resources.stone=19;
assert.equal(api.execute(action).code,'shortage');
assert.equal(b.upgradeProgress,undefined);
assert.equal(sim.resources.stone,19);
sim.resources.stone=40;
const wood=sim.resources.wood;
assert.ok(api.execute(action).ok);
assert.equal(api.execute(action).code,'blocked');
assert.equal(sim.resources.stone,20);
assert.equal(sim.resources.wood,wood);
for(let i=0;i<1000&&b.upgradeProgress<.25;i++)sim.stepWorld(.05);
assert.ok(b.upgradeProgress>=.25&&b.upgradeProgress<1);
assert.equal(b.progress,1);
assert.equal(sim.popCap(),B.hall + B.house);
assert.equal(b.variant,undefined);
sim.save();
const next=bootGame(37,{nativeRaw:sim.savedRaw});
const house=next.sim.buildings.find(q=>q.id===b.id);
assert.equal(house.upgradeProgress,b.upgradeProgress);
assert.ok(house.site);
const mesh=house.mesh;
for(let i=0;i<1500&&!house.variant;i++)next.sim.stepWorld(.05);
assert.equal(house.variant,'stone');
assert.equal(next.sim.popCap(),B.hall + B.stone);
assert.equal(next.sim.p2.housingHeat.capacity(house),4);
while(next.sim.villagers.length<B.hall + B.stone)next.sim.spawnVillager();
assert.equal(house.occupants,B.stone);
next.sim.save();
const full=bootGame(37,{nativeRaw:next.sim.savedRaw});
assert.equal(full.sim.buildings.find(q=>q.id===b.id).occupants,B.stone);
assert.equal(full.sim.popCap(),B.hall + B.stone);
assert.equal(full.api.execute({type:'demolish',buildingId:b.id}).code,'blocked');
assert.equal(full.api.execute({type:'setActive',buildingId:b.id,active:false}).code,'blocked');
assert.notEqual(house.mesh,mesh);
assert.equal(house.site,null);
assert.equal(house.workers.length,0);
assert.equal(next.api.execute(action).code,'blocked');
assert.ok(next.sim.footprintCells('house',x,z,0).every(t=>t.build===house));

// Test the boundary where treating the stone house as a wood-sized cottage would
// incorrectly allow its removal, and price a mixed batch by beds, not houses.
const [wx,wz]=full.api.sites('house',full.sim.grid.length).find(([qx,qz])=>
  full.sim.footprintCells('house',qx,qz,0).every(t=>t.type==='grass'));
full.sim.seedBuild('house',wx,wz);
const cottage=full.sim.buildings.at(-1);
assert.equal(full.sim.popCap(),B.hall + B.stone + B.house);
assert.equal(full.api.execute({type:'demolish',buildingId:b.id}).code,'blocked');
assert.equal(full.api.execute({type:'setActive',buildingId:b.id,active:false}).code,'blocked');
const quote=full.sim.demolishTilesQuote([
  ...full.sim.footprintCells('house',wx,wz,0),
  ...full.sim.footprintCells('house',x,z,0),
]);
assert.deepEqual(Array.from(quote.allowedBuildings,q=>q.id),[cottage.id]);
assert.deepEqual(Array.from(quote.blockedBuildings,({b})=>b.id),[b.id]);
console.log('house upgrade passed');
