// New-world stock and backwards-compatible native save contract; no grants in a new world.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
let count=0;
const check=(label,fn)=>{fn();count++;console.log('PASS',label);};
for(const seed of [719,11,37])check('fresh '+seed+' true zero stocks, five residents, hall blueprint, no infrastructure gift',()=>{
 const {api,sim,snapshot}=bootGame(seed),r=api.observe();assert.equal(r.time,0);
 assert.equal(sim.materialVersion,2);assert.equal(sim.frontierVersion,1);
 assert.ok(Object.values(r.resources).every(n=>n===0));assert.ok(Object.values(sim.resources.foodTypes).every(n=>n===0));
 assert.equal(sim.resources.frontierCampUsed,false);assert.equal(sim.villagers.length,5);
 assert.equal(sim.buildings.length,1);assert.equal(sim.buildings[0].type,'hall');assert.equal(sim.buildings[0].progress,0);assert.equal(sim.buildings[0].occupants,0);
 assert.equal(sim.groundLots.length,0);assert.equal(sim.grid.filter(t=>t.road||t.roadSite||t.bridge).length,0);
 assert.deepEqual([sim.deliveries.stone,sim.deliveries.tools,sim.deliveries.ore,sim.resources.toolWear],[0,0,0,0]);assert.equal(r.tools.mult,.6);
 const stock=sim.generateWorldTerrain(seed,22,22,2,0),modern=sim.generateWorldTerrain(seed,22,22,2,1);
 assert.equal(stock.treePositions.length,modern.treePositions.length);assert.equal(stock.rngState,modern.rngState);
 assert.deepEqual(stock.grid.map(t=>t.rockInitial),modern.grid.map(t=>t.rockInitial));assert.ok(modern.grid.frontierLayoutPlan.conservativeAnnual>=60);
 assert.ok(sim.save());const cold=bootGame(seed,{nativeRaw:sim.savedRaw});assert.equal(cold.sim.frontierVersion,1);assert.equal(cold.sim.buildings[0].progress,0);assert.equal(cold.sim.villagers.length,5);assert.ok(Object.values(cold.api.observe().resources).every(n=>n===0));
});
const fresh=bootGame(719,{legacyMaterialFixture:true});assert.ok(fresh.sim.save());const raw=JSON.parse(fresh.sim.savedRaw);
function loadWith(patch){let d=JSON.parse(JSON.stringify(raw));patch(d.resources);return bootGame(719,{nativeRaw:JSON.stringify(d)});}
check('old save explicit positive inventory preserved',()=>{
 const a=loadWith(r=>{r.stone=28;r.tools=20;});assert.deepEqual([a.sim.resources.stone,a.sim.resources.tools],[28,20]);assert.ok(a.sim.save()&&a.sim.load());assert.deepEqual([a.sim.resources.stone,a.sim.resources.tools],[28,20]);
});
check('old explicit zero stays zero on load, save, and re-open',()=>{
 const a=loadWith(r=>{r.stone=0;r.tools=0;});assert.deepEqual([a.sim.resources.stone,a.sim.resources.tools],[0,0]);assert.ok(a.sim.save());const b=bootGame(719,{nativeRaw:a.sim.savedRaw});assert.deepEqual([b.sim.resources.stone,b.sim.resources.tools],[0,0]);
});
check('missing, null, and invalid old inventory fields do not produce resources',()=>{
 for(const modify of [r=>{delete r.tools;delete r.stone;},r=>{r.tools=null;r.stone=null;},r=>{r.tools='bad';r.stone='bad';},r=>{r.tools=-3;r.stone=-2;}]){
  const a=loadWith(modify);assert.deepEqual([a.sim.resources.stone,a.sim.resources.tools],[0,0]);assert.equal(a.api.observe().tools.mult,.6);
  const before=JSON.stringify(a.api.observe().resources),[x,z,rot]=a.api.sites('mine',1)[0];
  const receipt=a.api.execute({type:'build',building:'mine',x,z,rot});assert.equal(receipt.ok,false);assert.equal(receipt.code,'shortage');assert.equal(JSON.stringify(a.api.observe().resources),before);
 }
});
check('historical mill refund once, not a new-world bonus',()=>{
 const a=loadWith(r=>{delete r.stone;delete r.tools;r.millReadyAt=0;r.millOn=true;});assert.deepEqual([a.sim.resources.stone,a.sim.resources.wood,a.sim.resources.tools],[8,48,0]);assert.ok(a.sim.save()&&a.sim.load());assert.deepEqual([a.sim.resources.stone,a.sim.resources.wood,a.sim.resources.tools],[8,48,0]);assert.equal(a.sim.resources.millReadyAt,undefined);
});
check('zero-tool/no-active-post observation does not mutate farm recursion cache',()=>{
 const {api,sim,snapshot}=bootGame(11);for(const b of sim.buildings)assert.ok(api.execute({type:'setActive',buildingId:b.id,active:false}).ok);
 const before=snapshot.capture();api.observe();api.explain();api.legalActions({sites:false});api.sites('gather',3);assert.ok(snapshot.compare(before,snapshot.capture()).equal);
});

// 断粮宽限：参数化契约（不绑定单一模拟剧本）：任意 grace 预算下 starving 仅由预算是否耗尽决定，
// 健康目标严格按 40+60×营养均值 − (耗尽 ? 40 : 0) 计算；仅食物为 0 时消耗预算；新局/旧缺字段回填同一常数并随存档持久化。
check('famine grace is a parameterized budget: starving/target by remaining grace, consumed only at zero food, persisted',()=>{
 const {sim}=bootGame(11);
 const G=sim.p2.wellbeing.famineGrace;assert.ok(Number.isFinite(G)&&G>0);
 const setFood=(grain)=>{sim.resources.foodTypes={grain,vegetable:0,protein:0,fruit:0};sim.resources.food=grain;};
 for(const grain of [0,5])for(const grace of [0,G/3,G])for(const avg of [0,.25,1]){
  setFood(grain);sim.resources.nutritionRate={grain:avg,vegetable:avg,protein:avg,fruit:avg};sim.resources.famineGrace=grace;
  const t=sim.p2.wellbeing.targets(), starving=grain<=0&&grace<=1e-9;
  const expected=Math.max(0,Math.min(100,40+60*avg-(starving?40:0)));
  assert.equal(t.foodZero,grain<=0);assert.equal(t.starving,starving);assert.ok(Math.abs(t.health-expected)<1e-6,{grain,grace,avg,t});
 }
 // 预算只在食物为 0 时按真实 dt 消耗，食物恢复后冻结；耗尽即回到原断粮目标
 setFood(0);sim.resources.nutritionRate={grain:0,vegetable:0,protein:0,fruit:0};sim.resources.health=100;sim.resources.famineGrace=G;
 const dt=4;for(let i=0;i<Math.round(20/dt);i++)sim.stepWorld(dt);
 assert.ok(Math.abs(sim.resources.famineGrace-(G-20))<1e-6);assert.equal(sim.p2.wellbeing.targets().starving,false);
 setFood(10);for(let i=0;i<5;i++)sim.stepWorld(dt);
 assert.ok(Math.abs(sim.resources.famineGrace-(G-20))<1e-6);assert.equal(sim.p2.wellbeing.targets().starving,false);
 setFood(0);sim.resources.famineGrace=0;{const t=sim.p2.wellbeing.targets();assert.equal(t.starving,true);assert.ok(Math.abs(t.health-Math.max(0,40+60*t.nutrition-40))<1e-6);}
 // 存档往返与旧档缺字段回填
 sim.resources.famineGrace=G;assert.ok(sim.save());const saved=JSON.parse(sim.savedRaw);assert.equal(saved.resources.famineGrace,G);
 const reopened=bootGame(11,{nativeRaw:sim.savedRaw});assert.equal(reopened.sim.resources.famineGrace,G);
 const legacy=JSON.parse(JSON.stringify(saved));delete legacy.resources.famineGrace;
 const migrated=bootGame(11,{nativeRaw:JSON.stringify(legacy)});assert.equal(migrated.sim.resources.famineGrace,G);
});
check('zero-stock startup survives legal first meal, hall accommodates residents only after real construction',()=>{
 const {sim,api}=bootGame(719,{tutorial:false});
 const [x,z]=sim.grid.frontierLayoutPlan.selectedCamp;
 const camp=api.execute({type:'build',building:'gather',x,z,rot:0});assert.ok(camp.ok);
 assert.equal(sim.resources.frontierCampUsed,true);assert.equal(sim.buildings.at(-1).frontierCamp,true);
 let first=null,hallDone=null;
 for(let i=0;i<240;i++){assert.ok(api.advance(.5).ok);if(first===null&&sim.deliveries.food>0)first=sim.gameTime;
 const hall=sim.buildings[0];if(hall.progress<1)assert.equal(hall.occupants,0);else if(hallDone===null){hallDone=sim.gameTime;assert.equal(hall.occupants,5);}}
 assert.ok(first!==null&&first<40);assert.ok(hallDone!==null&&hallDone>0);assert.equal(sim.villagers.length,5);assert.ok(sim.resources.health>25);
});
check('one camp only: invalid placement, cold load, removal and second order cannot grant materials',()=>{
 const {sim,api,snapshot}=bootGame(11,{tutorial:false}),before=snapshot.capture();
 assert.equal(api.execute({type:'build',building:'gather',x:0,z:0,rot:0}).ok,false);assert.ok(snapshot.compare(before,snapshot.capture()).equal);
 const [x,z]=sim.grid.frontierLayoutPlan.selectedCamp,order=api.execute({type:'build',building:'gather',x,z,rot:0});assert.ok(order.ok);
 assert.equal(sim.buildings.at(-1).materialsRequired,0);assert.equal(sim.buildingDefs.gather.cost.wood,3);assert.equal(sim.resources.frontierCampUsed,true);
 assert.ok(sim.save());const cold=bootGame(11,{nativeRaw:sim.savedRaw,tutorial:false}),b=cold.sim.buildings.find(b=>b.frontierCamp);
 assert.ok(b&&cold.sim.resources.frontierCampUsed);assert.equal(cold.sim.buildingDefs.gather.cost.wood,3);assert.equal(cold.sim.resources.wood,0);
 const removed=cold.api.execute({type:'demolish',buildingId:b.id});assert.ok(removed.ok);assert.equal(cold.sim.resources.wood,0);assert.equal(cold.sim.resources.frontierCampUsed,true);
 const second=cold.api.execute({type:'build',building:'gather',x,z,rot:0});assert.equal(second.ok,false);assert.equal(second.code,'shortage');
 assert.ok(cold.sim.save());assert.equal(bootGame(11,{nativeRaw:cold.sim.savedRaw}).sim.resources.frontierCampUsed,true);
});
check('historical previous D opening remains intact and cannot restore across frontier layouts',()=>{
 const old=bootGame(11,{historicalFrontierFixture:true}),modern=bootGame(11),before=modern.snapshot.capture();
 assert.equal(old.sim.materialVersion,2);assert.equal(old.sim.frontierVersion,0);assert.equal(old.sim.resources.wood,7);assert.equal(old.sim.resources.food,86);assert.equal(old.sim.resources.firewood,12);assert.equal(old.sim.buildings.length,11);
 assert.ok(old.sim.save());const legacy=JSON.parse(old.sim.savedRaw);delete legacy.world.frontierVersion;
 const reopened=bootGame(11,{nativeRaw:JSON.stringify(legacy)});assert.equal(reopened.sim.frontierVersion,0);assert.equal(reopened.sim.resources.wood,7);assert.equal(reopened.sim.buildings.length,11);
 assert.equal(modern.snapshot.restore(old.snapshot.capture()).code,'worldMismatch');assert.ok(modern.snapshot.compare(before,modern.snapshot.capture()).equal);
});
check('malformed native camp claim is rejected without deleting save',()=>{
 const {sim,api}=bootGame(11),[x,z]=sim.grid.frontierLayoutPlan.selectedCamp;
 assert.ok(api.execute({type:'build',building:'gather',x,z,rot:0}).ok);assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw),before=sim.resources.wood;
 for(const mutate of [d=>{d.resources.frontierCampUsed=false},d=>{d.resources.frontierCampUsed=1},d=>{d.world.frontierVersion=2},d=>{d.buildings.find(b=>b.frontierCamp).materialsRequired=1}]){
  const bad=JSON.parse(JSON.stringify(raw));mutate(bad);const text=JSON.stringify(bad);sim.setSavedRawForWorkTest(text);assert.equal(sim.load(),false);assert.equal(sim.savedRaw,text);assert.equal(sim.resources.wood,before);assert.equal(sim.resources.frontierCampUsed,true);
 }
});
console.log('ZERO-START-CONTRACTS',count+'/'+count);
