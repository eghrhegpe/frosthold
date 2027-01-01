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

// The optional people mode keeps its one-child household rule, but the
// building's physical beds still govern admission, maturity and capacity.
function seedFamilyTestHouse(game){
 const {sim,api}=game;
 const [x,z]=api.sites('house',sim.grid.length).find(([x,z])=>sim.footprintCells('house',x,z,0).every(t=>t.type==='grass'));
 sim.seedBuild('house',x,z);
 return sim.buildings.at(-1);
}
function upgradeFamilyTestHouse(game,b){
 const {sim,api}=game;
 sim.resources.stone=40;
 assert.ok(api.execute({type:'upgradeHouse',buildingId:b.id}).ok);
 for(let i=0;i<1000&&b.upgradeProgress<.25;i++)sim.stepWorld(.05);
 assert.ok(b.upgradeProgress>=.25&&b.upgradeProgress<1);
 const mid=sim.popCap();
 for(let i=0;i<1500&&!b.variant;i++)sim.stepWorld(.05);
 assert.equal(b.variant,'stone');
 return mid;
}
{
 const game=bootGame(37),{sim,api}=game;
 sim.p2.peopleEnable();sim.resources.food=270;sim.resources.foodTypes={grain:270};sim.resources.health=100;
 const b=seedFamilyTestHouse(game);
 const tick=dt=>sim.p2.familyGrowthTick(dt);
 const family=()=>sim.p2.family.families()[0];
 // Fast-forward age only, exercising the actual family/admission engine
 // without simulating years of otherwise unrelated production.
 const mature=()=>{for(const i of family().children){sim.villagers[i].age=sim.p2.people.constants.AGE_SECONDS;sim.p2.people.syncStage(sim.villagers[i]);}};
 const residents=()=>{
  const n=sim.villagers.filter(v=>v.homeHouseKey===b.x+','+b.z).length;
  assert.equal(n,b.occupants);
  assert.equal(sim.p2.family.families().length,1);
  assert.ok(family().children.length<=1);
  return n;
 };
 tick(6);tick(14);
 assert.equal(residents(),B.house);
 mature();tick(14);
 assert.equal(residents(),B.house);
 assert.equal(upgradeFamilyTestHouse(game,b),B.hall+B.house);
 assert.equal(sim.popCap(),B.hall+B.stone);
 assert.equal(sim.p2.family.growthReason().code,'ready');
 for(let n=B.house+1;n<=B.stone;n++){
  const before=sim.resources.food;
  tick(14);assert.equal(residents(),n);assert.equal(family().children.length,1);assert.ok(Math.abs(sim.resources.food-(before-10))<1e-8);
  tick(30);assert.equal(residents(),n);
  mature();
 }
 tick(14);assert.equal(residents(),B.stone);
 const count=sim.villagers.length;
 sim.save();const cold=bootGame(37,{nativeRaw:sim.savedRaw});
 assert.equal(cold.sim.popCap(),B.hall+B.stone);assert.equal(cold.sim.villagers.length,count);
 assert.equal(cold.sim.buildings.find(q=>q.id===b.id).occupants,B.stone);
 assert.equal(cold.sim.p2.family.families()[0].houseKey,family().houseKey);
 assert.equal(cold.api.execute({type:'setActive',buildingId:b.id,active:false}).code,'blocked');
 assert.equal(cold.api.execute({type:'demolish',buildingId:b.id}).code,'blocked');
}
{
 const game=bootGame(37),{sim,api}=game;
 const ordinary=seedFamilyTestHouse(game);
 while(sim.villagers.length<B.hall+B.house)sim.spawnVillager();
 sim.p2.peopleEnable();
 sim.resources.food=0; // isolate empty-house capacity from new growth
 const stone=seedFamilyTestHouse(game);
 assert.equal(upgradeFamilyTestHouse(game,stone),B.hall+2*B.house);
 assert.equal(stone.occupants,0);
 assert.equal(sim.popCap(),B.hall+B.house+B.stone);
 assert.ok(api.execute({type:'setActive',buildingId:stone.id,active:false}).ok);
 assert.equal(sim.popCap(),B.hall+B.house);
 assert.ok(api.execute({type:'setActive',buildingId:stone.id,active:true}).ok);
 assert.equal(sim.popCap(),B.hall+B.house+B.stone);
 assert.ok(api.execute({type:'demolish',buildingId:stone.id}).ok);
 assert.equal(sim.popCap(),B.hall+B.house);
 assert.equal(ordinary.occupants,B.house);
}
console.log('house upgrade passed');
