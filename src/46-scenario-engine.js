// 经营引擎层：唯一一套人口接纳与公共林食机制。
// 五年挑战任务只观察这些结果，不再拥有配额移民、林食上限、预留或工具订单等第二套规则。
// 粮食预测链：作物成熟 → 收割/搬运入库原粮 → 磨坊加工 → 成品搬运入仓，只有当每一批预计
// 产出真正变成可食用口粮后才进入口粮到账时间表；预留/计划期内的库存最低点必须不低于安全下限。
const FOOD_FORECAST={minWindow:180,harvestHaul:18,millOutputHaul:6,fallbackWindow:360,buffer:30,reserveMin:1e-6};
function fieldHarvestForecast(){
 let eta=Infinity,ready=0,growing=0,late=0,beds=0;const items=[];
 for(const b of buildings)if(typeof isField==='function'&&isField(b))for(const c of b.sown||[]){
  if(!c)continue;
  beds++;
  const def=typeof cropDefinition==='function'?cropDefinition(c):{yield:6,maturity:90,growth:[0,1,.4,0]};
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
 // 新三层语义：原粮收获入库后即可直接食用；水磨/手磨把原粮变成不可直接吃的面粉，
 // 面包房才有 2→3 的净增口粮。为避免二次预测/把面粉当口粮，这里只预测“成熟→收割搬运入库”的
 // 可食原粮到账；加工链带来的增量按保守忽略（面包依赖面粉/木柴/劳力，不作为默认救命粮）。
 const arrivals=[];
 const activeMills=buildings.filter(b=>b.type==='mill'&&b.progress===1&&b.active!==false);
 const water=activeMills.length>0;
 const batch=water?GRAIN_PROCESS.waterBatch:GRAIN_PROCESS.handBatch;
 const cycle=water?GRAIN_PROCESS.waterCycle:GRAIN_PROCESS.handCycle;
 const field=fieldHarvestForecast();
 for(const it of field.items.slice().sort((a,b)=>a.eta-b.eta)){
  // 新三层语义：原粮/豆类收获搬运入库后都可直接食用，不再经过“必须磨成粉才能吃”的二次转换。
  arrivals.push({t:it.eta+FOOD_FORECAST.harvestHaul,amount:it.raw,source:it.source});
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
// 唯一新增人口事务：在执行时重新报价，家庭必须整户接纳，不能凭旧报价重复扣粮或超床。
// 婴儿仅免安置等待（年龄资格仍由 peopleCanWork 管理），口粮与床位约束相同。
function admitVillagers(request=1,{exact=false,readyDelay=30}={}){
 if(!Number.isInteger(request)||request<=0)return [];
 const plan=admissionPlan(request);
 if(!plan.count||(exact&&plan.count!==request))return [];
 p2.food.consume(plan.cost,'growth');
 const admitted=[];
 for(let i=0;i<plan.count;i++){
  const v=spawnVillager();v.readyAt=gameTime+readyDelay;admitted.push(v);
 }
 return admitted;
}
// ===== 公共林食账本（单一大世界账本，与任务对象是否存在无关）=====
function foragePolicy(){return SCENARIO.policies.forage}
function forageSeasonKey(){return year*4+seasonIndex}
function forageSeasonState(){
 const key=forageSeasonKey();
 let st=resources.forestForage;
 if(!st||typeof st!=='object'||st.key!==key||!st.used||typeof st.used!=='object'){
  resources.forestForage={key,used:{},huts:{}};
 }
 st=resources.forestForage;
 if(!st.huts||typeof st.huts!=='object')st.huts={};
 return st;
}
// 只读林食概览：预览扣除即将占用的地格，不创建或重置季节账本。
function forageRangeIds(b,footprint=null){
 return forestTrees(b).filter(i=>!footprint?.has(grid[treePositions[i].cell]));
}
function forageCurrentUsed(){
 const st=resources.forestForage;
 return st?.key===forageSeasonKey()&&st.used&&typeof st.used==='object'?st.used:{};
}
function forageRangeStats(b,footprint=null){
 const ids=forageRangeIds(b,footprint),used=forageCurrentUsed(),perTree=foragePolicy().perTreeSeasonYield??1.5;
 let seasonUsed=0,seasonRemaining=0;
 for(const i of ids){
  const taken=Math.max(0,Number(used[i])||0);
  seasonUsed+=taken;seasonRemaining+=Math.max(0,perTree-taken);
 }
 return {forestCells:new Set(ids.map(i=>treePositions[i].cell)).size,matureTrees:ids.length,
  seasonCapacity:ids.length*perTree,seasonUsed,seasonRemaining};
}
function forageRangeText(stats){
 const n=x=>Number(x.toFixed(2));
 return `有效林地 ${stats.forestCells} 格 · 成树 ${stats.matureTrees} 棵 · 本季共享额度 ${n(stats.seasonCapacity)} · 已采 ${n(stats.seasonUsed)} · 可采 ${n(stats.seasonRemaining)} 粮`;
}
// 社区林食额度：按离小屋由近到远的活树依次分配，每棵树每季 1.5 粮，采集/狩猎共享。
function forageTicket(b,v,limit=9){
 const state=forageSeasonState();
 const key=state.key;
 const hut=b.x+','+b.z;
 let left=limit;
 const parts=[];
 for(const i of forestTrees(b)){
  if(left<=1e-7)break;
  const amount=Math.min(left,(foragePolicy().perTreeSeasonYield??1.5)-(state.used[i]||0));
  if(amount>1e-7){parts.push({hut,i,amount,season:key});left-=amount}
 }
 return parts;
}
function forageLeft(b){return forageTicket(b,null,Infinity).reduce((n,t)=>n+t.amount,0)>1e-7}
function forageDebit(parts,limit){
 const state=forageSeasonState(),perTree=foragePolicy().perTreeSeasonYield??1.5;
 let taken=0;
 for(const part of parts){
  if(taken>=limit-1e-7)break;
  if(part.season!==state.key||removedForest.has(part.i)||grid[treePositions[part.i].cell].build)continue;
  const remaining=perTree-(state.used[part.i]||0);
  const take=Math.min(part.amount,limit-taken,remaining);
  if(take<=1e-7)continue;
  state.used[part.i]=(state.used[part.i]||0)+take;
  state.huts[part.hut]=(state.huts[part.hut]||0)+take;
  taken+=take;
 }
 return taken;
}
// 村民作业周期内按当前额度现取现扣，不预留树、不设单屋上限、首春可采。
function forageConsume(v,b,limit){
 if(v.forage)v.forage=null;
 return forageDebit(forageTicket(b,null,limit),limit);
}
function regularForageUsed(){return forageSeasonState().used}
function regularForageLeft(b){return forageLeft(b)}
function regularForageTake(b,amount){
 return forageDebit(forageTicket(b,null,amount),amount);
}
