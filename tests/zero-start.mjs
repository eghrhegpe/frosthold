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
 const stock=sim.generateWorldTerrain(seed,22,22,0,1),modern=sim.generateWorldTerrain(seed,22,22,1,1);
 assert.equal(stock.treePositions.length,modern.treePositions.length);assert.equal(stock.rngState,modern.rngState);
 assert.deepEqual(stock.grid.map(t=>t.rockInitial),modern.grid.map(t=>t.rockInitial));assert.ok(modern.grid.frontierLayoutPlan.conservativeAnnual>=60);
 assert.ok(sim.save());const cold=bootGame(seed,{nativeRaw:sim.savedRaw});assert.equal(cold.sim.frontierVersion,1);assert.equal(cold.sim.buildings[0].progress,0);assert.equal(cold.sim.villagers.length,5);assert.ok(Object.values(cold.api.observe().resources).every(n=>n===0));
});
check('challenge public metadata matches a strict fresh world without supplying stock',()=>{
 const {api}=bootGame(11,{challenge:true,tutorial:false});
 assert.equal(api.challenge.active,true);
 assert.deepEqual(Object.keys(api.challenge.spec.initial).sort(),['firewood','food','ore','stone','tools','wood']);
 for(const [kind,value] of Object.entries(api.challenge.spec.initial)){
  assert.equal(value,0);
  assert.equal(api.observe().resources[kind],value);
 }
});
const fresh=bootGame(719);assert.ok(fresh.sim.save());const raw=JSON.parse(fresh.sim.savedRaw);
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
check('legacy mill refund marker rejected on V2 load without granting materials',()=>{
 const a=loadWith(r=>{delete r.stone;delete r.tools;r.millReadyAt=0;r.millOn=true;});assert.deepEqual([a.sim.resources.stone,a.sim.resources.wood,a.sim.resources.tools],[0,0,0]);assert.equal(a.sim.resources.millReadyAt,undefined);assert.equal(a.sim.resources.frontierCampUsed,false);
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
 const [x,z]=api.sites('gather',1)[0];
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
 const [x,z]=api.sites('gather',1)[0],order=api.execute({type:'build',building:'gather',x,z,rot:0});assert.ok(order.ok);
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
 const {sim,api}=bootGame(11),[x,z]=api.sites('gather',1)[0];
 assert.ok(api.execute({type:'build',building:'gather',x,z,rot:0}).ok);assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw),before=sim.resources.wood;
 for(const mutate of [d=>{d.resources.frontierCampUsed=false},d=>{d.resources.frontierCampUsed=1},d=>{d.world.frontierVersion=2},d=>{d.buildings.find(b=>b.frontierCamp).materialsRequired=1}]){
  const bad=JSON.parse(JSON.stringify(raw));mutate(bad);const text=JSON.stringify(bad);sim.setSavedRawForWorkTest(text);assert.equal(sim.load(),false);assert.equal(sim.savedRaw,text);assert.equal(sim.resources.wood,before);assert.equal(sim.resources.frontierCampUsed,true);
 }
});

// 开局发展建议（src/33-build-advice.js）与诊断（src/52-lesson-diagnostics.js）共享同一瓶颈：
check('opening advice: strict zero-stock t0 recommends the free gather camp; diagnostics and tutorial share it',()=>{
 const {sim,api}=bootGame(11,{tutorial:false});
 const adv=sim.p2.buildAdvice.advice(),html=sim.p2.buildAdvice.hudHtml(adv),diag=api.observe().diagnostics.advice,tut=api.tutorial.advice();
 assert.equal(sim.seasonIndex,0);assert.equal(adv.type,'gather');assert.equal(adv.id,'free-camp');assert.equal(adv.affordable,true);
 assert.deepEqual(adv.action&&[adv.action.kind,adv.action.type],[ 'build','gather']);
 assert.ok(/data-build-advice="gather"/.test(html)&&!/data-build-advice="gather" disabled/.test(html));
 assert.deepEqual(diag,tut);assert.equal(diag.id,'free-camp');assert.equal(diag.level,'danger');assert.equal(diag.action.type,'gather');
 assert.equal(adv.hint,'春播剩 90 秒：尚无耕地，春季结束前播下才赶得上今年收成');
});
check('opening advice: after the camp the spring window counts down with a wood prerequisite; window close clears hint and switches target',()=>{
 const {sim,api}=bootGame(11,{tutorial:false});
 const [x,z]=api.sites('gather',1)[0];assert.ok(api.execute({type:'build',building:'gather',x,z,rot:0}).ok);
 let spring=null;for(let i=0;i<40&&!spring;i++){api.advance(.5);const a=sim.p2.buildAdvice.advice();if(a.id==='spring-plot')spring=a;}
 assert.ok(spring,'春季无耕地时应推荐建耕地');assert.equal(spring.type,'plot');assert.equal(spring.affordable,false);
 assert.match(spring.shortage,/可用木材还差 1/);assert.match(spring.prerequisite,/清障伐木/);assert.match(spring.hint,/尚无耕地/);
 const html=sim.p2.buildAdvice.hudHtml(spring);assert.ok(html.includes('前置行动：清障伐木')&&/data-build-advice="plot" disabled/.test(html));
 assert.ok(html.includes('data-build-prereq="fell"')&&html.includes('去伐木'),'缺木材时应给出可点的去伐木前置按钮');
 const diag=api.observe().diagnostics.advice;assert.equal(diag.title,'春播窗口');assert.equal(diag.level,'warn');assert.equal(api.tutorial.advice().title,'春播窗口');
 for(let i=0;i<220&&sim.seasonIndex===0;i++)api.advance(.5);
 assert.notEqual(sim.seasonIndex,0);
 const a=sim.p2.buildAdvice.advice();assert.equal(a.hint,'');assert.ok(!/^spring-plot/.test(a.id||''));assert.notEqual(a.type,'plot');
 assert.equal(sim.p2.buildAdvice.springInfo().hint,'');assert.notEqual(api.observe().diagnostics.advice.title,'春播窗口');
});
check('opening advice: pending plot keeps the countdown, and an existing plot does not block repeating the same type on real need',()=>{
 const {sim,api}=bootGame(11,{tutorial:false});
 const [cx,cz]=api.sites('gather',1)[0];assert.ok(api.execute({type:'build',building:'gather',x:cx,z:cz,rot:0}).ok);
 sim.resources.wood=40; // 测试态：只考察建议排序与重复推荐，不宣称这是可玩开局资源
 const hs=api.sites('house',1)[0];assert.ok(api.execute({type:'build',building:'house',x:hs[0],z:hs[1],rot:hs[2]}).ok);
 let spring=null;for(let i=0;i<40&&!spring;i++){api.advance(.5);const a=sim.p2.buildAdvice.advice();if(a.id==='spring-plot'&&a.affordable)spring=a;}
 assert.ok(spring,'营地完工后春播建议应可执行');
 const ps=api.sites('plot',1)[0];assert.ok(api.execute({type:'build',building:'plot',x:ps[0],z:ps[1],rot:ps[2]}).ok);
 api.advance(.5);const pend=sim.p2.buildAdvice.advice();assert.equal(pend.hint&&/1 格耕地施工中/.test(pend.hint),true,JSON.stringify(pend.hint));
 assert.notEqual(pend.id,'spring-plot');
 // P0-1（audit 2027-01-02）：标题与动作必须出自同一决策对象——瓶颈是劈柴场时不再用「春播窗口」标题，倒计时降级为附注。
 const diag=api.observe().diagnostics.advice;
 assert.notEqual(diag.title,'春播窗口');assert.match(diag.title,/劈柴场/);assert.match(diag.note,/春播剩/);assert.equal(diag.goal,'fuel');assert.equal(diag.blockedReason,null);
 const plot=sim.buildings.find(b=>b.type==='plot');let sown=false;
 for(let i=0;i<160&&!sown;i++){api.advance(.5);if(plot.progress>=1&&!sown)sown=api.execute({type:'setFieldCrop',buildingId:plot.id,crop:'beans'}).ok&&true;sown=plot.progress>=1&&!!(plot.sown&&plot.sown[0]);}
 assert.ok(sown,'耕地应在春季内播下豆类');
 assert.equal(sim.p2.buildAdvice.advice().hint===undefined||!/待播种|施工中/.test(sim.p2.buildAdvice.advice().hint||''),true);
 // 现有耕地已播；把口粮清零让食物展望不安全：同一类建筑（plot）应再次进入建议列表
 sim.resources.foodTypes={grain:0,vegetable:0,protein:0,fruit:0};sim.resources.food=0;
 const opts=sim.p2.buildAdvice.options();
 const again=opts.find(o=>o.type==='plot'&&o.id==='spring-plot-more');
 assert.ok(again&&sim.buildings.filter(b=>b.type==='plot'&&b.progress>=1).length===1,'已有一块耕地时仍应按真实缺口重复推荐同类型建筑');
});
check('opening advice: housing disappears once beds are free and repeats after the same house fills up',()=>{
 const {sim}=bootGame(11,{historicalFrontierFixture:true});
 sim.buildings.push({type:'gather',progress:1},{type:'woodcutter',progress:1},{type:'lumber',progress:1}); // 纯状态单测（同 core T12.3）：跳过起步链与木柴前置
 let a=sim.p2.buildAdvice.advice();assert.equal(a.type,'house');assert.equal(a.affordable,true);
 sim.buildings.push({type:'house',progress:1});
 a=sim.p2.buildAdvice.advice();assert.notEqual(a.type,'house');assert.notEqual(a.id,'house','有空床后不应再推荐民居');
 while(sim.villagers.length<sim.popCap())sim.spawnVillager();
 assert.equal(sim.villagers.length,sim.popCap());
 a=sim.p2.buildAdvice.advice();assert.equal(a.type,'house');assert.equal(a.id,'house','已有 1 栋民居但床位再次住满时应重复推荐同类建筑');
});
check('opening advice: disabled experimental buildings never enter advice even when they are the only affordable entries',()=>{
 const {sim}=bootGame(11,{historicalFrontierFixture:true});
 const done=['gather','house','plot','woodcutter','lumber','granary','mill','bakery','mine','blacksmith','watch','hunter','tailor','stonePit','market','barn','tradingPost'];
 sim.buildings.push(...done.map(type=>({type,progress:1})));
 sim.resources.wood=5;sim.resources.stone=0;sim.resources.food=300;
 const opts=sim.p2.buildAdvice.options(),adv=sim.p2.buildAdvice.advice();
 assert.ok(opts.every(o=>o.type!=='school'&&o.type!=='dorm'),'options 不应包含被 buildingFeatureBlockReason 关闭的建筑');
 assert.ok(!adv||(adv.type!=='school'&&adv.type!=='dorm'),'advice 不应回退到被关闭的实验建筑');
});
check('opening advice: food bottleneck pushes second gather/plot instead of granary; low storage does not push granary',()=>{
 const {sim}=bootGame(11,{historicalFrontierFixture:true,experimentPatch:'seasonIndex=1;seasonTime=0;'}); // 夏季：避开春播窗口的建议覆盖
 sim.buildings.splice(0,sim.buildings.length,...sim.buildings.filter(b=>b.type!=='plot')); // 隔离食物瓶颈：不等待历史开局的春播
 sim.buildings.push({type:'gather',progress:1},{type:'woodcutter',progress:1},{type:'lumber',progress:1});
 sim.resources.wood=5;sim.resources.stone=0;
 sim.resources.food=0;sim.resources.foodTypes={grain:0,vegetable:0,protein:0,fruit:0};
 let opts=sim.p2.buildAdvice.options(),adv=sim.p2.buildAdvice.advice();
 assert.ok(opts.some(o=>o.id==='food-gather'||o.id==='food-plot'||o.id==='spring-plot-more'),'口粮告急应给出补食物建议');
 assert.ok(!opts.some(o=>o.type==='granary'),'仓容充足时不应把木料推给粮仓');
 assert.ok(adv&&(adv.type==='gather'||adv.type==='plot')&&(adv.id==='food-gather'||adv.id==='food-plot'||adv.id==='spring-plot-more'),'有 5 木时应优先补食物（再建采集营地或补耕地）而不是粮仓/宿舍');
 const pendingPlot={type:'plot',progress:0.5};
 sim.buildings.push(pendingPlot);
 opts=sim.p2.buildAdvice.options();
 assert.ok(!opts.some(o=>o.type==='plot'),'已有耕地在建时不应继续叠推新耕地');
 sim.buildings.pop();
 sim.buildings.push({type:'house',progress:1}); // 有空床时住房不再是优先瓶颈，才能单独考察粮仓条件
 sim.resources.food=300;sim.resources.foodTypes={grain:300,vegetable:300,protein:300,fruit:300};
 opts=sim.p2.buildAdvice.options();adv=sim.p2.buildAdvice.advice();
 assert.ok(opts.some(o=>o.type==='granary'),'仓容利用率达到阈值后粮仓才进入建议');
 assert.ok(adv&&adv.type==='granary','仓容紧张且口粮安全时才推荐粮仓');
});
console.log('ZERO-START-CONTRACTS',count+'/'+count);
