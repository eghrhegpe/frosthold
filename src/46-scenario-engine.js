// 场景引擎层（Phase 2/3）：场景配置只描述条件，这里提供两种场景共用的经营机制。
// 1) 人口接纳：admissionPlan（床位/健康/口粮校验）+ admitVillagers（扣 10 粮、spawnVillager、置 readyAt）。
//    immigration.mode 只决定「何时调用」：growth 在 stepWorld 定时检查，scheduled 在换季由 advanceSeason 触发。
// 2) 公共林食账本：一棵树每季产出 perTreeSeasonYield，采集小屋与狩猎小屋共享；perBuildingSeasonCap/
//    firstSeasonAvailable/reserveOnAssign 都是参数，不再有第二套票据算法。
// 场景运行时状态由引擎持有：计划式移民配额、工具订单、林木保护开关、教学救济截止时间。
// lesson 上只保留同名兼容访问器，不再让模拟规则依赖教学对象是否存在。
const scenarioRun={quota:0,quotaYear:0,toolOrder:0,protectForage:true,helpUntil:0};
function setToolOrder(count){
 const n=Number(count);
 scenarioRun.toolOrder=Number.isFinite(n)&&n>0?Math.floor(n):0;
 return scenarioRun.toolOrder;
}
// 粮食预测链：作物成熟 → 收割/搬运入库原粮 → 磨坊加工 → 成品搬运入仓，只有当每一批预计
// 产出真正变成可食用口粮后才进入口粮到账时间表；预留/计划期内的库存最低点必须不低于安全下限。
const FOOD_FORECAST={minWindow:180,harvestHaul:18,millOutputHaul:6,fallbackWindow:360,buffer:30,reserveMin:1e-6};
function fieldHarvestForecast(){
 let eta=Infinity,ready=0,growing=0,late=0,beds=0;const items=[];
 for(const b of buildings)if(typeof isField==='function'&&isField(b))for(const c of b.sown||[]){
  if(!c)continue;
  beds++;
  const def=typeof cropDefinition==='function'?cropDefinition(c):{yield:6,maturity:108,growth:[0,1,.4,0]};
  if(cropStage(c)===4){ready+=def.yield;eta=0;items.push({eta:0,raw:def.yield,goods:def.goods,foodKind:def.foodKind??null,source:'ready',x:b.x,z:b.z});continue}
  if(c.heat==null){const t=Math.max(0,(c.start+c.duration-gameTime));eta=Math.min(eta,t);growing+=def.yield;items.push({eta:t,raw:def.yield,goods:def.goods,foodKind:def.foodKind??null,source:'growing',x:b.x,z:b.z});continue}
  let need=def.maturity-c.heat,t=0,ok=false;
  for(let i=seasonIndex;i<3;i++){
   const span=i===seasonIndex?FARM_SEASON_SECONDS-seasonTime:FARM_SEASON_SECONDS,rate=def.growth[i];
   if(rate>0&&need<=rate*span+1e-8){eta=Math.min(eta,t+need/rate);ok=true;need=0;break}
   need-=rate*span;t+=span;
  }
  if(ok){growing+=def.yield;items.push({eta:t,raw:def.yield,goods:def.goods,foodKind:def.foodKind??null,source:'growing',x:b.x,z:b.z})}else late++;
 }
 return {eta,ready,growing,yield:ready+growing,late,beds,items};
}
function foodArrivalSchedule(){
 const arrivals=[];
 const activeMills=buildings.filter(b=>b.type==='mill'&&b.progress===1&&b.active!==false);
 const water=activeMills.length>0;
 const batch=water?GRAIN_PROCESS.waterBatch:GRAIN_PROCESS.handBatch;
 const cycle=water?GRAIN_PROCESS.waterCycle:GRAIN_PROCESS.handCycle;
 let millFree=0;
 const convert=(rawAt,amount,source)=>{
  if(!(amount>1e-7))return;
  const batches=Math.max(1,Math.ceil(amount/batch-1e-9));
  const start=Math.max(rawAt,millFree);
  millFree=start+batches*cycle;
  arrivals.push({t:millFree+FOOD_FORECAST.millOutputHaul,amount,source});
 };
 // 已收获的原粮（库存 + 磨坊机内）也要经过加工与成品搬运才能入口，不能按成熟/入库即口粮算。
 convert(0,Math.max(0,resources.rawGrain||0),'storedRaw');
 let inMill=0;for(const b of buildings)if(b.type==='mill'&&b.millGrain>0)inMill+=b.millGrain;
 convert(water?GRAIN_PROCESS.waterCycle:0,inMill,'millQueue');
 const field=fieldHarvestForecast();
 for(const it of field.items.slice().sort((a,b)=>a.eta-b.eta)){
  if(it.goods==='food')arrivals.push({t:it.eta+FOOD_FORECAST.harvestHaul,amount:it.raw,source:it.source});
  else convert(it.eta+FOOD_FORECAST.harvestHaul,it.raw,it.source);
 }
 return {arrivals:arrivals.sort((a,b)=>a.t-b.t),field,water,batch,cycle};
}
function foodOutlook(food=resources.food,pop=villagers.length){
 const f=Math.max(0,Number(food)||0),sched=foodArrivalSchedule();
 const nextT=sched.arrivals.length?sched.arrivals[0].t:Infinity;
 const horizon=Number.isFinite(nextT)?Math.max(FOOD_FORECAST.minWindow,nextT+FOOD_FORECAST.buffer):FOOD_FORECAST.fallbackWindow;
 const ev=sched.arrivals.filter(a=>a.t<=horizon+1e-9);
 let stock=f,t=0,season=seasonIndex,left=FARM_SEASON_SECONDS-seasonTime,minStock=stock;
 const consumeTo=target=>{
  while(t<target-1e-9&&stock>1e-9){
   const rate=pop*(season===3?GRAIN_PROCESS.rationRateWinter:GRAIN_PROCESS.rationRateOther);
   const span=Math.min(target-t,left,rate>0?stock/rate:target-t);
   stock-=span*rate;t+=span;left-=span;minStock=Math.min(minStock,stock);
   if(left<=1e-9){season=(season+1)%4;left=FARM_SEASON_SECONDS}
  }
  if(t<target-1e-9){t=target;minStock=0}
 };
 for(const a of ev){consumeTo(a.t);stock+=a.amount;minStock=Math.min(minStock,stock)}
 consumeTo(horizon);
 const expectedEdible=ev.reduce((n,a)=>n+a.amount,0);
 const safe=pop<=0||minStock>FOOD_FORECAST.reserveMin;
 const short=pop>0&&(f<12||!safe);
 return {food:f,pop,horizon,nextArrival:nextT,expectedEdible,minStock,safe,short,arrivals:ev,field:sched.field,waterMill:sched.water};
}
function admissionPlan(request=0){
 const pop=villagers.length,space=Math.max(0,popCap()-pop);
 let count=Math.min(request,space),reason=space<request?'空床不足':'';
 if(!p2.wellbeing.allowsGrowth()){count=0;reason='健康低于 50'}
 // 不预支未收获的作物或磨坊里的原粮：口粮余量先过一秋现金校验，再按粮食到账时间表核对预测期内最低库存。
 while(count>0){
  const after=resources.food-count*10,keep=Math.max(12,(pop+count)*90*.018);
  if(after<keep-1e-7){count--;reason='安家后须留下至少 12 粮并够吃一秋';continue}
  if(pop+count>0){
   const out=foodOutlook(after,pop+count);
   if(!out.safe){count--;reason='新居民安家后口粮撑不到下一批可食用收成';continue}
  }
  break;
 }
 return {count,reason,cost:10*count,food:resources.food-count*10};
}
function admitVillagers(plan){
 for(let i=0;i<plan.count;i++){
  p2.food.consume(10);spawnVillager();villagers.at(-1).readyAt=gameTime+30;
 }
 return plan.count;
}
function welcomePlan(request=scenarioRun.quota){return admissionPlan(request)}
function setImmigrationQuota(count){
 if(!Number.isInteger(count)||count<0||count>3)return false;
 scenarioRun.quota=count;scenarioRun.quotaYear=year+(seasonIndex>=2?1:0);
 return true;
}
// 执行一次计划式接纳（不检查季节）。由 scheduledAdmission 或测试/事件调用；只改人口与粮食，
// 教学场景的统计由 lessonRecordAdmission 记录（教学习账本不持有第二套接人逻辑）。
function runScheduledAdmission(){
 const quota=scenarioRun.quota,plan=admissionPlan(quota);
 admitVillagers(plan);scenarioRun.quota=0;
 const result={quota,plan};
 if(typeof lesson!=='undefined'&&lesson)lessonRecordAdmission(result);
 return result;
}
// 换季时由 advanceSeason 调用（与 lesson 是否存在无关）。
function scheduledAdmission(){
 const pol=SCENARIO.policies.immigration;
 if(pol.mode!=='scheduled'||seasonIndex!==(pol.arrivalSeason??2))return null;
 return runScheduledAdmission();
}

// ===== 公共林食账本 =====
function foragePolicy(){return SCENARIO.policies.forage}
function forageSeasonKey(){return year*4+seasonIndex}
// 林食票据带季节归属：换季时旧票据统一失效（所有场景共用，不再只依赖教学账本换季）。
function resetForageTickets(){
 for(const v of villagers)if(v.forage)v.forage=null;
}
// 五年挑战沿用 lesson.forestUsed/huts（教学习账本与测试直接读写它们），按季 key 判断是否过期；
// 不持有独立账本对象，存档读回后引擎与 UI 读写的始终是 lesson 上的同一份字段。
// 其余场景持久化在 resources.forestForage 上（按 year*4+seasonIndex 分季，读档后保留本季已采额度）。
function forageSeasonState(){
 const key=forageSeasonKey();
 if(typeof lesson!=='undefined'&&lesson){
  if(lesson.forestForageKey!==key){
   lesson.forestForageKey=key;lesson.forestUsed={};lesson.huts={};
   resetForageTickets();
  }
  return {key,used:lesson.forestUsed,huts:lesson.huts};
 }
 let st=resources.forestForage;
 if(!st||typeof st!=='object'||st.key!==key||!st.used||typeof st.used!=='object'){
  resources.forestForage={key,used:{},huts:{}};
  resetForageTickets();
 }
 st=resources.forestForage;
 if(!st.huts||typeof st.huts!=='object')st.huts={};
 return st;
}
// 社区林食票据：按照离小屋由近到远的活树依次分配，返回待采片段 [{hut,i,amount,season}]。
// limit 默认 9 只是 UI/派工的默认查询上限；真正额度由 foragePolicy 参数决定。
function forageTicket(b,v,limit=9){
 const pol=foragePolicy();
 if(pol.firstSeasonAvailable===false&&year===1&&seasonIndex===0)return [];
 const state=forageSeasonState();
 const key=state.key;
 const hut=b.x+','+b.z;
 const cap=pol.perBuildingSeasonCap??Infinity;
 const tickets=pol.reserveOnAssign?villagers.filter(w=>w!==v&&Array.isArray(w.forage)).flatMap(w=>w.forage.filter(t=>t&&t.season===key)):[];
 const pendingHut=tickets.reduce((n,t)=>n+(t.hut===hut?t.amount:0),0);
 let left=Math.min(limit,cap-(state.huts[hut]||0)-pendingHut);
 const parts=[];
 for(const i of forestTrees(b)){
  if(left<=1e-7)break;
  const reserved=tickets.reduce((n,t)=>n+(t.i===i?t.amount:0),0);
  const amount=Math.min(left,(pol.perTreeSeasonYield??1.5)-(state.used[i]||0)-reserved);
  if(amount>1e-7){parts.push({hut,i,amount,season:key});left-=amount}
 }
 return parts;
}
function forageLeft(b){return forageTicket(b,null,Infinity).reduce((n,t)=>n+t.amount,0)>1e-7}
// 按当前账本扣额度；跳过已砍掉/被建筑占用的树。返回实际采到的量。
function forageDebit(parts,limit){
 const state=forageSeasonState();
 let taken=0;
 for(const part of parts){
  if(taken>=limit-1e-7)break;
  if(removedForest.has(part.i)||grid[treePositions[part.i].cell].build)continue;
  const take=Math.min(part.amount,limit-taken);
  if(take<=1e-7)continue;
  state.used[part.i]=(state.used[part.i]||0)+take;
  state.huts[part.hut]=(state.huts[part.hut]||0)+take;
  taken+=take;
 }
 return taken;
}
// 村民作业周期内扣林食：reserveOnAssign 时优先用本季预留票据，缺票或旧季票据则现场按本季额度分配。
function forageConsume(v,b,limit){
 const key=forageSeasonKey();
 const parts=v.forage&&v.forage.every(t=>t&&t.season===key)?v.forage:forageTicket(b,v,limit);
 if(v.forage)v.forage=null;
 return forageDebit(parts,limit);
}
// 旧自由经营接口（测试与旧调用点使用）：同一份账本。
function regularForageUsed(){return forageSeasonState().used}
function regularForageLeft(b){return forageLeft(b)}
function regularForageTake(b,amount){
 return forageDebit(forageTicket(b,null,amount),amount);
}
