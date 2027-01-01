// New-world stock and backwards-compatible native save contract; no grants in a new world.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
let count=0;
const check=(label,fn)=>{fn();count++;console.log('PASS',label);};
for(const seed of [719,11,37])check('fresh '+seed+' no stone/tool grants, seven new-unit wood and original food/fuel',()=>{
 const {api,sim}=bootGame(seed),r=api.observe();assert.equal(r.time,0);
 assert.deepEqual([r.resources.stone,r.tools.stock,r.resources.ore,r.resources.wood,r.resources.food,r.resources.firewood],[0,0,0,7,86,12]);
 assert.deepEqual([sim.deliveries.stone,sim.deliveries.tools,sim.deliveries.ore,sim.resources.toolWear],[0,0,0,0]);assert.equal(r.tools.mult,.6);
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
check('zero-stock startup survives on legal food rush under the grace budget (no villager loss)',()=>{
 // 复用真实构建产物与零库存夹具：rush 首粮 ≤ 宽限耗尽后的首个流失窗口
 const {sim,api}=bootGame(719);sim.save();const raw=JSON.parse(sim.savedRaw),r=raw.resources;
 for(const k of ['food','flour','wood','woodReserve','stone','firewood','ore','tools','leather','clothes'])if(k in r)r[k]=0;
 for(const t of [r.foodTypes,r.nutritionRate])if(t)for(const k of Object.keys(t))t[k]=0;
 const run=bootGame(719,{nativeRaw:JSON.stringify(raw)}),before=run.sim.villagers.length;
 const cells=[];for(const t of run.sim.grid){if(!t||t.build||t.road||t.roadSite||t.type==='water')continue;let q;try{q=run.sim.clearingQuote([t],'fell')}catch(e){continue}if(q&&q.jobs&&q.jobs.size)cells.push({t,d:Math.hypot(t.wx,t.wz)});}
 cells.sort((a,b)=>a.d-b.d||a.t.z-b.t.z||a.t.x-b.t.x);
 const chosen=[];let quoted=0;for(const {t} of cells){chosen.push({x:t.x,z:t.z});quoted+=run.sim.clearingQuote([t],'fell').wood;if(quoted>=3)break;}assert.ok(run.api.execute({type:'clearCells',tool:'fell',cells:chosen}).ok);
 let built=false;
 for(let i=0;i<36&&!built;i++){run.api.advance(10);const o=run.api.observe();if(o.resources.wood>=3){const p=run.api.sites('gather',1)[0];built=run.api.execute({type:'build',building:'gather',x:p[0],z:p[1],rot:p[2]}).ok;}}
 assert.ok(built);for(let i=0;i<20;i++)run.api.advance(10);
 assert.equal(run.sim.villagers.length,before,'expected zero pop loss with minimal fell + gather under grace');
 assert.ok(run.api.observe().population.health>25);
});
console.log('ZERO-START-CONTRACTS',count+'/'+count);
