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
  const after=resources.food-count*10,keep=Math.max(12,(pop+count)*FARM_SEASON_SECONDS*GRAIN_PROCESS.rationRateOther);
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
function forageTreeUsed(used,id){
 const n=Number(used[id]);
 return Number.isFinite(n)?Math.max(0,n):0;
}
// 地格的已用额度由原有 treeID 账本推导。包括已砍、幼苗及建筑占用下的历史树 ID，
// 避免同季砍伐、补种、重建或旧档超额后凭空恢复可采额度；无需第二套持久账本。
function forageUsedByCell(used){
 const cells=new Map();
 for(const id of Object.keys(used)){
  const p=treeRecord(Number(id));if(!p)continue;
  cells.set(p.cell,(cells.get(p.cell)||0)+forageTreeUsed(used,id));
 }
 return cells;
}
function forageQuotaParts(ids,used,limit=Infinity){
 const policy=foragePolicy(),perTree=policy.perTreeSeasonYield,perCell=policy.perCellSeasonYield;
 const cells=forageUsedByCell(used),parts=[];
 let left=limit;
 for(const i of ids){
  if(left<=1e-7)break;
  const cell=treePositions[i].cell,cellUsed=cells.get(cell)||0;
  const amount=Math.min(left,perTree-forageTreeUsed(used,i),perCell-cellUsed);
  if(amount>1e-7){parts.push({i,amount});cells.set(cell,cellUsed+amount);left-=amount;}
 }
 return parts;
}
function forageRangeStats(b,footprint=null){
 const ids=forageRangeIds(b,footprint),used=forageCurrentUsed(),policy=foragePolicy();
 const cells=new Map(),cellUsed=forageUsedByCell(used);
 for(const i of ids){const k=treePositions[i].cell;cells.set(k,(cells.get(k)||0)+1)}
 let seasonUsed=0,seasonCapacity=0;
 for(const [cell,n] of cells){
  seasonUsed+=cellUsed.get(cell)||0;
  seasonCapacity+=Math.min(n*policy.perTreeSeasonYield,policy.perCellSeasonYield);
 }
 const seasonRemaining=forageQuotaParts(ids,used).reduce((n,t)=>n+t.amount,0);
 return {forestCells:cells.size,matureTrees:ids.length,seasonCapacity,seasonUsed,seasonRemaining};
}
// Excluding exactly the proposed footprint uses the same live tree and
// shared quota accounting as the gathering scheduler; never predicts delivery.
function siteForageImpact(footprint){
 const out=[];
 for(const b of buildings){
  if(b.removed||b.type!=='gather')continue;
  const before=forageRangeStats(b),after=forageRangeStats(b,footprint);
  if(before.matureTrees!==after.matureTrees)out.push({buildingId:b.id,before,after});
 }
 return out;
}
function siteForageImpactText(impact){
 const n=x=>Number(x.toFixed(2));
 return impact.map(({buildingId,before,after})=>`采集 #${buildingId} 成树 ${before.matureTrees}→${after.matureTrees} · 本季配额 ${n(before.seasonCapacity)}→${n(after.seasonCapacity)}（占地影响，非预计入库）`).join(' · ');
}
function forageRangeText(stats){
 const n=x=>Number(x.toFixed(2));
 return `有效林地 ${stats.forestCells} 格 · 成树 ${stats.matureTrees} 棵 · 本季共享额度 ${n(stats.seasonCapacity)} · 已采 ${n(stats.seasonUsed)} · 可采 ${n(stats.seasonRemaining)} 粮`;
}
// 共享树与格的本季额度，按离小屋由近到远的成树分配；票据不预留。
function forageTicket(b,v,limit=9){
 const state=forageSeasonState(),hut=b.x+','+b.z;
 return forageQuotaParts(forageRangeIds(b),state.used,limit).map(p=>({...p,hut,season:state.key}));
}
function forageLeft(b){
 // The scheduler only asks whether a first positive quota part exists. Before
 // that first part, the full ticket algorithm has not altered any cell total.
 // Retain the old seasonal ledger initialization, live-tree filtering and
 // exact epsilon; do not allocate and decorate an unlimited ticket for a probe.
 const state=forageSeasonState(),policy=foragePolicy();
 let cells=null;
 for(const i of forestTrees(b)){
  if(!(policy.perTreeSeasonYield-forageTreeUsed(state.used,i)>1e-7))continue;
  cells??=forageUsedByCell(state.used);
  if(policy.perCellSeasonYield-(cells.get(treePositions[i].cell)||0)>1e-7)return true;
 }
 return false;
}
function forageDebit(parts,limit){
 const state=forageSeasonState(),policy=foragePolicy(),cells=forageUsedByCell(state.used);
 let taken=0;
 for(const part of parts){
  if(taken>=limit-1e-7)break;
  const p=treeRecord(part.i);
  if(part.season!==state.key||!p||removedForest.has(part.i)||grid[p.cell]?.build)continue;
  const cellUsed=cells.get(p.cell)||0,treeUsed=forageTreeUsed(state.used,part.i);
  // 再次核对额度和季节，过期、重复或重叠票据不会双扣。
  const take=Math.min(part.amount,limit-taken,policy.perTreeSeasonYield-treeUsed,policy.perCellSeasonYield-cellUsed);
  if(!(take>1e-7))continue;
  state.used[part.i]=treeUsed+take;cells.set(p.cell,cellUsed+take);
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
