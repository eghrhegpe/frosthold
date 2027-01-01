import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { BALANCE } from './balance-contracts.mjs';

const B = BALANCE.beds;

// This pre-frontier upgrade contract assumes an established completed hall.
// Keep that historical opening explicit; strict zero-start is tested separately.
// Only seed the original cottage and stone; use actual dispatch and native saves.
const {sim,api}=bootGame(37,{historicalFrontierFixture:true});
const [x,z]=api.sites('house',sim.grid.length).filter(([x,z])=>
  sim.footprintCells('house',x,z,0).every(t=>t.type==='grass'))
  .sort((a,b)=>Math.hypot(...a)-Math.hypot(...b))[0];
sim.seedBuild('house',x,z);
const b=sim.buildings.at(-1), action={type:'upgradeHouse',buildingId:b.id};
sim.resources.stone=7;
assert.equal(api.execute(action).code,'shortage');
assert.equal(b.upgradeProgress,undefined);
assert.equal(sim.resources.stone,7);
sim.resources.stone=40;
const wood=sim.resources.wood;
assert.ok(api.execute(action).ok);
assert.equal(api.execute(action).code,'blocked');
assert.equal(sim.resources.stone,32);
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
 const game=bootGame(37,{historicalFrontierFixture:true}),{sim,api}=game;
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
 const game=bootGame(37,{historicalFrontierFixture:true}),{sim,api}=game;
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
// Actual GameAPI, UI guard and native round trip for whole-household moves.
{
const key=b=>b.x+','+b.z;
const cells=(h,b)=>Array.from(h.sim.footprintCells(b.type,b.x,b.z,b.rot)).filter(Boolean);
const home=(h,v)=>h.sim.buildings.find(b=>key(b)===v.homeHouseKey);
function add(h,type,variant){
 const [x,z,r]=h.api.sites(type,h.sim.grid.length).find(a=>a[2]===0&&cells(h,{type,x:a[0],z:a[1],rot:0}).every(t=>t.type==='grass'))??h.api.sites(type,h.sim.grid.length).find(a=>a[2]===0);
 assert.equal(r,0);h.sim.seedBuild(type,x,z);
 const b=h.sim.buildings.at(-1);if(variant)b.variant=variant;return b;
}
const families=h=>h.sim.p2.family.families();
function boot(){const h=bootGame(37,{historicalFrontierFixture:true});h.sim.p2.peopleEnable();Object.assign(h.sim.resources,{food:100,health:100,foodTypes:{grain:100,vegetable:0,protein:0,fruit:0},nutritionRate:{grain:1,vegetable:1,protein:1,fruit:1}});return h}
function dormFixture(){const h=boot(),d=add(h,'dorm');assert.ok(h.api.advance(10).ok);assert.equal(d.occupants,4);assert.equal(families(h).filter(f=>f.dormKey===key(d)).length,2);return {h,d}}
function childFixture(){const h=boot(),d=add(h,'house','stone');assert.ok(h.api.advance(21).ok);assert.equal(families(h).filter(f=>f.houseKey===key(d)).length,1);assert.equal(families(h).find(f=>f.houseKey===key(d)).children.length,1);return {h,d}}
function invariant(h,beforeFamilies,n){
 assert.equal(h.sim.villagers.length,n,'resident count');
 const vs=h.sim.villagers, fs=families(h), active=b=>b&&b.progress===1&&b.active!==false;
 for(const f0 of beforeFamilies){
   const f=fs.find(f=>f.id===f0.id);
   assert.ok(f,'family still exists');assert.equal(f.husbandIndex,f0.husbandIndex);assert.equal(f.wifeIndex,f0.wifeIndex);assert.deepEqual(Array.from(f.children),Array.from(f0.children));
   if(f0.houseKey||f0.dormKey)assert.ok(f.houseKey||f.dormKey,'housed family must retain a location');
   if(!f.houseKey&&!f.dormKey)continue;
   const members=vs.filter(v=>v.familyId===f.id);
   const target=h.sim.buildings.find(b=>key(b)===(f.houseKey||f.dormKey));
   assert.ok(active(target),'family target must be live and active');
   assert.ok(members.every(v=>v.homeHouseKey===key(target)),'household must move together');
   if(f.children.length)assert.equal(target.type,'house');
 }
 for(const v of vs)if(v.homeHouseKey)assert.ok(active(home(h,v)),'resident home must be live and active');
 for(const b of h.sim.buildings.filter(b=>['house','hall','dorm'].includes(b.type)))assert.equal(b.occupants||0,vs.filter(v=>v.homeHouseKey===key(b)).length,'occupant ledger '+key(b));
}
function frozen(h){return h.snapshot.capture()}
function unchanged(h,s){assert.ok(h.snapshot.compare(s,frozen(h)).equal,'mutation on refusal/quote')}
function checkOp(h,d,kind,allow){
 const action={type:kind,buildingId:d.id,...(kind==='setActive'?{active:false}:{})};
 const before=frozen(h),n=h.sim.villagers.length,fs=JSON.parse(JSON.stringify(families(h)));
 const desc=h.api.legalActions({types:[kind],sites:false}).actions.find(x=>x.buildingId===d.id&&(kind==='demolish'||x.active===false));
 assert.ok(desc);if(kind==='setActive')assert.equal(h.sim.inspectDemolitionForTest(d).pauseDisabled,!desc.allowed);
 if(kind==='demolish'){
   const quote=h.sim.demolishTilesQuote(cells(h,d));
   assert.equal(quote.allowedBuildings.includes(d),desc.allowed);
   assert.equal(h.sim.inspectDemolitionForTest(d).disabled,!desc.allowed);
 }
 unchanged(h,before);
 const relationships=JSON.stringify(h.sim.villagers.map(v=>[v.familyId,v.spouseIndex,v.childOf]));
 const r=h.api.execute(action);
 assert.equal(r.ok,desc.allowed,'catalog/execution disagreement');
 if(r.ok){invariant(h,fs,n);assert.equal(JSON.stringify(h.sim.villagers.map(v=>[v.familyId,v.spouseIndex,v.childOf])),relationships);}
 else unchanged(h,before);
 if(allow!==undefined)assert.equal(r.ok,allow,'unexpected allow/deny '+kind);
 h.sim.save();const cold=bootGame(37,{nativeRaw:h.sim.savedRaw});
 invariant(cold,fs,n);
 assert.deepEqual(Array.from(cold.sim.villagers,v=>v.homeHouseKey),Array.from(h.sim.villagers,v=>v.homeHouseKey),'cold home assignment');
}
let passed=0,failed=0,cases=0;
function trial(name,fn){const id='FRH'+(++cases);try{fn();passed++;console.log('PASS',id,name)}catch(e){failed++;console.log('FAIL',id,name,e.message)}}
for(const kind of ['setActive','demolish']){
 trial('2 families dorm no alternate '+kind,()=>{const {h,d}=dormFixture();checkOp(h,d,kind,false)});
 trial('2 families dorm 1 empty alternate '+kind,()=>{const {h,d}=dormFixture();add(h,'house');checkOp(h,d,kind,false)});
 trial('2 families dorm 2 empty alternates '+kind,()=>{const {h,d}=dormFixture();add(h,'house');add(h,'house','stone');checkOp(h,d,kind,true)});
 trial('child in stone house, only dorm spare '+kind,()=>{const {h,d}=childFixture();add(h,'dorm');checkOp(h,d,kind,false)});
 trial('child in stone house, empty house spare '+kind,()=>{const {h,d}=childFixture();add(h,'house');checkOp(h,d,kind,true)});
}
for(const kind of ['setActive','demolish']){
 trial('mixed stone house, exact capacity '+kind,()=>{
  const {h,d}=childFixture();h.sim.spawnVillager();h.sim.spawnVillager();
  assert.equal(h.sim.villagers.length,8);
  assert.ok(h.sim.villagers.some(v=>v.homeHouseKey===key(d)&&v.familyId==null),'stone house has ordinary boarder');
  add(h,'house');checkOp(h,d,kind,true);
 });
 trial('mixed stone house, insufficient total capacity '+kind,()=>{
  const {h,d}=childFixture();for(let i=0;i<3;i++)h.sim.spawnVillager();
  assert.equal(h.sim.villagers.length,9);
  add(h,'house');checkOp(h,d,kind,false);
 });
 trial('inactive vacant alternative cannot be used '+kind,()=>{
  const {h,d}=childFixture(),target=add(h,'house');target.active=false;
  checkOp(h,d,kind,false);
 });
}
trial('batch removal source+target',()=>{
 const {h,d}=childFixture(),target=add(h,'house'),n=h.sim.villagers.length,fs=JSON.parse(JSON.stringify(families(h)));
 const tiles=[...cells(h,d),...cells(h,target)],before=frozen(h),q=h.sim.demolishTilesQuote(tiles);
 unchanged(h,before);h.sim.applyDemolishTiles(tiles);
 invariant(h,fs,n);
 assert.equal(!h.sim.buildings.includes(d),q.allowedBuildings.includes(d));
 assert.equal(!h.sim.buildings.includes(target),q.allowedBuildings.includes(target));
});

for(const kind of ['setActive','demolish']){
 trial('two dorm households keep dorm status and work penalty '+kind,()=>{
  const {h,d}=dormFixture(),target=add(h,'dorm'),penalty=h.sim.p2.family.dormPenalty();
  checkOp(h,d,kind,true);
  assert.equal(target.occupants,4);assert.equal(target.familyIds.length,2);
  assert.ok(families(h).every(f=>f.status==='dorm'&&f.dormKey===key(target)));
  assert.equal(h.sim.p2.family.dormPenalty(),penalty);
 });
 trial('household preserves birth timer when moving house '+kind,()=>{
  const h=boot(),source=add(h,'house');assert.ok(h.api.advance(9).ok);
  const f=families(h)[0],timer=f.birthTimer,formedAt=f.formedAt;
  assert.ok(timer>0);const target=add(h,'house','stone');
  checkOp(h,source,kind,true);
  assert.equal(f.houseKey,key(target));assert.equal(f.status,'active');
  assert.equal(f.birthTimer,timer);assert.equal(f.formedAt,formedAt);
 });
}
trial('batch moves two occupied households into two unselected empty homes',()=>{
 const h=boot(),a=add(h,'house'),b=add(h,'house');assert.ok(h.api.advance(21).ok);
 const c=add(h,'house'),d=add(h,'house','stone');
 const fs=JSON.parse(JSON.stringify(families(h))),n=h.sim.villagers.length;
 assert.equal(fs.length,2);assert.ok(fs.every(f=>f.children.length===1));
 const tiles=[...cells(h,a),...cells(h,b)];
 const before=frozen(h),q=h.sim.demolishTilesQuote(tiles);unchanged(h,before);
 assert.equal(q.allowedBuildings.length,2);assert.ok(h.sim.applyDemolishTiles(tiles));
 assert.ok(!h.sim.buildings.includes(a)&&!h.sim.buildings.includes(b));
 assert.ok(families(h).every(f=>[key(c),key(d)].includes(f.houseKey)));
 invariant(h,fs,n);h.sim.save();invariant(bootGame(37,{nativeRaw:h.sim.savedRaw}),fs,n);
});
console.log('FAMILY-RELOCATION-CONTRACTS '+passed+'/'+cases);
assert.equal(cases,22,'family relocation contract coverage');
assert.equal(failed,0,'family relocation contracts');
}
console.log('house upgrade passed');
