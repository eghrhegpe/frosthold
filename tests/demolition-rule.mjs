// Real API, inspector, batch quotation and final demolition authority, using small explicit fixtures.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const hallWhy='议事厅不能拆除',houseWhy='这栋民居里还住着居民（先建好另一栋民居腾出容量）';
const boot=()=>{const h=bootGame(37,{tutorial:false});const hall=h.sim.buildings.find(b=>b.type==='hall');hall.progress=1;hall.active=true;return h;};
const cells=(h,b)=>Array.from(h.sim.footprintCells(b.type,b.x,b.z,b.rot)).filter(Boolean);
function add(h,type,variant){
 const ss=Array.from(h.api.sites(type,h.sim.grid.length));assert.ok(ss.length,'fixture has legal site '+type);
 const [x,z,rot]=ss.find(([x,z,r])=>r===0&&h.sim.footprintCells(type,x,z,r).every(t=>t?.type==='grass'))??ss.find(s=>s[2]===0);
 assert.equal(rot,0);assert.equal(h.sim.canPlace(type,x,z,0),true);h.sim.seedBuild(type,x,z);
 const b=h.sim.buildings.at(-1);if(variant)b.variant=variant;
 b.materialsDelivered=h.sim.buildingDefs[type].cost?.wood||0; // completed fixture has its actual wood delivered
 return b;
}
const action=b=>({type:'demolish',buildingId:b.id});
const descriptor=(h,b)=>h.api.legalActions({types:['demolish'],sites:false}).actions.find(a=>a.type==='demolish'&&a.buildingId===b.id);
function unchanged(h,before,label){const d=h.snapshot.compare(before,h.snapshot.capture());assert.ok(d.equal,label+': '+JSON.stringify(d.differences));}
function checkDenied(h,b,why,uiText){
 const beforeRead=h.snapshot.capture(),d=descriptor(h,b);assert.ok(d);assert.equal(d.allowed,false);assert.deepEqual(Array.from(d.reasons),['demolish_guard']);assert.equal(d.reason,why);
 assert.equal(h.sim.demolitionBlockReason(b),why);const q=h.sim.demolishTilesQuote(cells(h,b));assert.equal(q.allowedBuildings.length,0);assert.equal(q.blockedBuildings.length,1);assert.equal(q.blockedBuildings[0].why,why);assert.equal(q.buildingRefund,0);unchanged(h,beforeRead,'legal query and batch quote are read-only');
 const ui=h.sim.inspectDemolitionForTest(b);assert.equal(ui.disabled,true);if(uiText!==undefined)assert.equal(ui.text,uiText);
 // Opening the hall inspector can legitimately refresh the existing handmill planner;
 // assert the actual rejected actions are read-only starting from the open inspector.
 const before=h.snapshot.capture();
 const denied=h.api.execute(action(b));assert.equal(denied.ok,false);assert.equal(denied.code,'blocked');assert.equal(denied.error,why);
 assert.equal(h.sim.clickDemolitionForTest(),false); // direct event invocation still hits the real API guard
 const core=h.sim.demolishBuildingCore(b);assert.equal(core.ok,false);assert.equal(core.reason,why);
 assert.equal(h.sim.applyDemolishTiles(cells(h,b)),false);unchanged(h,before,'all rejection paths leave simulation state intact');
}
function checkAllowed(h,b,refund){
 const d=descriptor(h,b);assert.ok(d);assert.equal(d.allowed,true);assert.equal(d.reason,'');assert.equal(h.sim.demolitionBlockReason(b),'');
 const q=h.sim.demolishTilesQuote(cells(h,b));assert.equal(q.allowedBuildings.length,1);assert.equal(q.blockedBuildings.length,0);assert.equal(q.buildingRefund,refund);
 const ui=h.sim.inspectDemolitionForTest(b);assert.equal(ui.disabled,false);assert.equal(ui.text,`回收木材 ${refund}`);
 assert.equal(h.sim.buildingDemolishWoodRefund(b),refund);
 const wood=h.sim.resources.wood;assert.equal(h.sim.clickDemolitionForTest(),true);assert.ok(!h.sim.buildings.includes(b));assert.equal(h.sim.resources.wood-wood,refund);
 const before=h.snapshot.capture();assert.equal(h.api.execute(action(b)).ok,false);unchanged(h,before,'second attempt cannot refund again');
}
let passed=0;function test(name,fn){try{fn();passed++;console.log('PASS',name);}catch(e){console.error('FAIL',name,e.stack);process.exitCode=1;}}
test('DG1 all routes reject the hall with original reason and no mutation',()=>{
 const h=boot(),hall=h.sim.buildings.find(b=>b.type==='hall');checkDenied(h,hall,hallWhy);assert.equal(h.sim.inspectDemolitionForTest(hall).hidden,true);
});
test('DG2 both store types: paused food and flour-only storage remain blocked',()=>{
 for(const type of ['granary','barn']){
  const h=boot(),b=add(h,type),why=type==='barn'?'仓库仍有库存':'粮仓仍有库存';
  b.foodStock=2;b.flourStock=0;b.active=false;checkDenied(h,b,why,why);
  b.foodStock=0;b.flourStock=2;h.sim.resources.flour=2;checkDenied(h,b,why,why);
  b.active=true;b.flourStock=0;h.sim.resources.flour=0;checkAllowed(h,b,Math.floor(h.sim.buildingDefs[type].cost.wood*.35));
 }
});
test('DG3 occupied capacity guard and manual spare capacity including stone-house variant',()=>{
 const h=boot(),house=add(h,'house','stone');for(let i=0;i<3;i++)h.sim.spawnVillager();
 assert.equal(h.sim.villagers.length,8);assert.equal(h.sim.popCap(),10);checkDenied(h,house,houseWhy,'剩余床位不足');
 add(h,'house');assert.equal(h.sim.popCap(),13);checkAllowed(h,house,Math.floor(h.sim.buildingDefs.house.cost.wood*.35));
 assert.equal(h.sim.popCap(),8);assert.equal(h.sim.villagers.length,8);
});
test('DG4 batch cumulative capacity is stricter than individual actions and refunds only once',()=>{
 const h=boot(),a=add(h,'house'),b=add(h,'house','stone');for(let i=0;i<3;i++)h.sim.spawnVillager();
 assert.equal(h.sim.popCap(),13);assert.equal(descriptor(h,a).allowed,true);assert.equal(descriptor(h,b).allowed,true);
 const tiles=[...cells(h,a),...cells(h,a),...cells(h,b)],before=h.snapshot.capture();const q=h.sim.demolishTilesQuote(tiles);
 assert.deepEqual(Array.from(q.allowedBuildings,b=>b.id),[a.id]);assert.deepEqual(Array.from(q.blockedBuildings,x=>[x.b.id,x.why]),[[b.id,houseWhy]]);
 const refund=Math.floor(h.sim.buildingDefs.house.cost.wood*.35);assert.equal(q.buildingRefund,refund);unchanged(h,before,'batch quote is read-only');
 const wood=h.sim.resources.wood;assert.equal(h.sim.applyDemolishTiles(tiles),true);assert.equal(h.sim.resources.wood-wood,refund);assert.equal(h.sim.popCap(),10);assert.ok(!h.sim.buildings.includes(a));assert.ok(h.sim.buildings.includes(b));checkDenied(h,b,houseWhy,'剩余床位不足');
});
test('DG5 unfinished and inactive houses are removable; exact existing refund rules are preserved',()=>{
 const h=boot(),a=add(h,'house');a.active=false;checkAllowed(h,a,Math.floor(h.sim.buildingDefs.house.cost.wood*.35));
 const b=add(h,'house');b.progress=.5;b.materialsRequired=25;b.materialsDelivered=7;checkAllowed(h,b,7);
});
test('DG6 a single authority change propagates to actual selected non-head field, API, batch and core',()=>{
 const h=boot(),b=add(h,'plot');assert.ok(b);assert.equal(descriptor(h,b).allowed,true);
 const why='拆除守卫单点变更负控';
 h.sim.withDemolitionReasonForTest(b,why,()=>checkDenied(h,b,why,why));
 assert.equal(descriptor(h,b).allowed,true); // original implementation is always restored
});
console.log(`DEMOLITION-RULE-CONTRACTS ${passed}/6`);if(passed!==6)process.exitCode=1;
