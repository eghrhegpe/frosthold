// 经营引擎层：唯一一套人口接纳与公共林食机制。
// 五年挑战任务只观察这些结果，不再拥有配额移民、林食上限、预留或工具订单等第二套规则。
// 粮食预测链：成熟 → 收割 → 搬运入库（原粮/豆类可直接食用）。逐畦预计而非模拟入库，
// 安家/计划期的预计库存最低点继续沿用原安全下限。
const FOOD_FORECAST={minWindow:180,harvestHaul:18,millOutputHaul:6,fallbackWindow:360,buffer:30,reserveMin:1e-6};
function fieldHarvestForecast(){
 let eta=Infinity,ready=0,growing=0,late=0,beds=0;const items=[];
 for(const b of buildings)if(isField(b)&&b.progress>=1&&b.active!==false&&!b.removed){
  for(const [bed,c] of (b.sown||[]).entries()){
   if(!c)continue;beds++;const def=cropDefinition(c);let maturityEta=Infinity;
   if(cropStage(c)===4)maturityEta=0;
   else if(c.heat==null)maturityEta=Math.max(0,c.start+c.duration-gameTime);
   else{let need=def.maturity-c.heat,t=0;for(let i=seasonIndex;i<3;i++){
    const span=Math.max(0,i===seasonIndex?FARM_SEASON_SECONDS-seasonTime:FARM_SEASON_SECONDS),rate=Number(def.growth[i])||0;
    if(rate>0&&need<=rate*span+1e-8){maturityEta=t+Math.max(0,need)/rate;break;}need-=rate*span;t+=span;
   }}
   if(!Number.isFinite(maturityEta)){late++;continue;}
   const source=maturityEta===0?'ready':'growing';
   // Read known frost damage without consuming the actual harvest's mark.
   const loss=Number(b.frostLoss?.[bed]??c.frostLoss??0),raw=fieldYieldRawAmount(b,c)*(1-Math.max(0,Math.min(1,Number.isFinite(loss)?loss:0)));
   eta=Math.min(eta,maturityEta);if(source==='ready')ready+=raw;else growing+=raw;
   items.push({eta:maturityEta,raw,goods:def.goods,foodKind:def.foodKind??null,source,x:b.x,z:b.z,bed,buildingId:b.id,modern:c.heat!=null});
  }
 }
 return {eta,ready,growing,yield:ready+growing,late,beds,items};
}
// A harvested crop leaves b.sown before its physical batch reaches the depot.
// Count that landed edible batch exactly once (it remains in groundLots while
// unclaimed, claimed, carried, blocked, or partially deposited) so the forecast
// never pretends the food vanished at the harvest transition. Mill-bound and
// building-input lots are excluded: they are no longer free food.
function isEdibleLandedFoodLot(l){
 if(!l||l.mill||l.dest)return false;
 // Scope this fix to the field-harvest transition: only crops that used to be
 // counted in fieldHarvestForecast and were removed from b.sown at harvest.
 // Gather/hunter/clearing ground lots were never in the field schedule.
 if(l.source!=='farm'&&l.source!=='plot')return false;
 if(!(Number(l.amount)>1e-9))return false;
 if(l.kind==='rawGrain'||l.kind==='hunter')return true;
 return l.kind==='food'&&l.foodKind!=='flour';
}
function landedFoodLotState(l){
 const w=l.worker&&l.worker.lot===l?l.worker:null;
 const carrying=!!(w&&w.carry&&Number(w.carryAmount)>0);
 // A carrying villager with blockedHaulSince has failed to reach a depot and
 // may drop the batch back to the ground at the 20s timeout. Keep the lot's
 // state explicit so forecast readers can see why the ETA is conservative.
 if(carrying)return w.blockedHaulSince!=null?'blocked':'carried';
 if(w)return 'claimed';
 return 'unclaimed';
}
function landedFoodLotArrivals(){
 const out=[];
 for(const l of groundLots){
  if(!isEdibleLandedFoodLot(l))continue;
  const lotState=landedFoodLotState(l);
  const carried=lotState==='carried'||lotState==='blocked';
  // Heuristic state allowance, not a workforce/path schedule: an unblocked
  // carried lot uses 6s; unclaimed/claimed ground lots and a blocked carrier
  // keep the existing 18s harvestHaul allowance. Delivery may be later.
  const eta=lotState==='carried'?FOOD_FORECAST.millOutputHaul:FOOD_FORECAST.harvestHaul;
  out.push({t:eta,amount:Number(l.amount),source:carried?'carried':'ground',kind:'lot',
   lotId:l.id,lotState,etaBasis:'heuristicStateAllowance',maturityEta:0,harvestEta:0,estimated:true});
 }
 return out;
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
 // Independent per-bed estimate: maturity + current full harvest action +
 // heuristic haul/dispatch allowance. This is not a workforce schedule or a
 // guaranteed delivery; future labor, frost, and transport may change it.
 const winterStart=(3-seasonIndex)*FARM_SEASON_SECONDS-seasonTime;
 const byId=new Map(buildings.map(b=>[b.id,b])),actionByHead=new Map();
 for(const it of field.items.slice().sort((a,b)=>a.eta-b.eta)){
  const b=byId.get(it.buildingId);if(!b)continue;const head=fieldGroup(b)[0]||b;
  if((head.manual&&(head.staffLimit??0)<=0)||(roleCaps.farm??Infinity)<=0)continue;
  if(!actionByHead.has(head))actionByHead.set(head,farmActionDuration(farmEstimateWorker(head)));
  const harvestEta=it.eta+actionByHead.get(head);if(it.modern&&harvestEta>=winterStart-1e-8)continue;
  if(it.raw>0)arrivals.push({t:harvestEta+FOOD_FORECAST.harvestHaul,amount:it.raw,source:it.source,kind:'field',maturityEta:it.eta,harvestEta,estimated:true});
 }
 const landed=landedFoodLotArrivals();
 arrivals.push(...landed);
 return {arrivals:arrivals.sort((a,b)=>a.t-b.t),field,water,batch,cycle,landedLots:landed.length};
}
function foodOutlook(food=resources.food,pop=villagers.length,traceOpeningRequirement=false){
 const f=Math.max(0,Number(food)||0),sched=foodArrivalSchedule();
 const nextT=sched.arrivals.length?sched.arrivals[0].t:Infinity;
 const horizon=Number.isFinite(nextT)?Math.max(FOOD_FORECAST.minWindow,nextT+FOOD_FORECAST.buffer):FOOD_FORECAST.fallbackWindow;
 const ev=sched.arrivals.filter(a=>a.t<=horizon+1e-9);
 let stock=f,t=0,season=seasonIndex,left=Math.max(0,FARM_SEASON_SECONDS-seasonTime),minStock=stock,stockNeed=0;
 const yearSpan=FARM_SEASON_SECONDS*4,yearCost=pop*FARM_SEASON_SECONDS*(3*GRAIN_PROCESS.rationRateOther+GRAIN_PROCESS.rationRateWinter);
 const consumeTo=target=>{
  while(t<target-1e-9){
   if(left<=1e-9){season=(season+1)%4;left=FARM_SEASON_SECONDS;continue;}
   // A very long legacy crop duration must not turn a read into a year loop.
   const years=left===FARM_SEASON_SECONDS?Math.floor((target-t)/yearSpan):0;
   const span=years>0?years*yearSpan:Math.min(target-t,left);
   const cost=years>0?years*yearCost:span*pop*(season===3?GRAIN_PROCESS.rationRateWinter:GRAIN_PROCESS.rationRateOther);
   stock=Math.max(0,stock-cost);stockNeed+=cost;t+=span;if(!years)left-=span;minStock=Math.min(minStock,stock);
  }
 };
 // The admission read can invert the *same* dated arrivals: opening stock must
 // cover the maximum cumulative consumption net of receipts BEFORE each receipt.
 // Never infer the required stock from a clipped end balance or an annual average.
 let delivered=0,requiredOpening=0,criticalIn=0;
 const recordRequirement=()=>{const need=stockNeed-delivered;if(need>requiredOpening){requiredOpening=need;criticalIn=t;}};
 for(const a of ev){
  consumeTo(a.t);
  if(traceOpeningRequirement){recordRequirement();delivered+=a.amount;}
  stock+=a.amount;minStock=Math.min(minStock,stock);
 }
 consumeTo(horizon);if(traceOpeningRequirement)recordRequirement();
 const expectedEdible=ev.reduce((n,a)=>n+a.amount,0);
 const safe=pop<=0||minStock>FOOD_FORECAST.reserveMin;
 const short=pop>0&&(f<12||!safe);
 const stockMin=Math.max(0,f-stockNeed);
 return {food:f,pop,horizon,nextArrival:nextT,expectedEdible,minStock,safe,short,arrivals:ev,field:sched.field,waterMill:sched.water,stockOnly:{need:stockNeed,minStock:stockMin,safe:pop<=0||stockMin>FOOD_FORECAST.reserveMin},projectedEndStock:stock,forecastKind:'estimatedHarvestDelivery',includesLandedFood:true,landedLots:sched.landedLots,...(traceOpeningRequirement?{requiredOpening,criticalIn}:{})};
}
// All stock, seasonal resource quantities and true depot receipts have distinct units.
// The estimate is conditional on recent deliveries continuing with the currently enabled sources;
// do not extrapolate past the current season or the length of the evidence window.
function naturalFoodTrend(outlook){
 const valid=[];for(let i=ledger.length-1;i>=0;i--){
  if(!ledger[i].naturalReceipts)break;valid.push(ledger[i]);
 }
 const since=valid.at(-1)?.time??gameTime,elapsed=Math.max(0,gameTime-since);
 const remaining=Math.max(0,FARM_SEASON_SECONDS-seasonTime);
 const horizon=Math.min(60,remaining,elapsed);
 const usable=elapsed>=10-1e-7&&horizon>1e-7;
 const receipts={gather:0,fisher:0},quota={gather:0,fisher:0},ids=new Set();
 for(const row of valid)for(const key of ['gather','fisher'])receipts[key]+=row.naturalReceipts[key];
 for(const b of buildings){
  if(b.removed||b.progress<1||b.active===false||(b.type!=='gather'&&b.type!=='fisher'))continue;
  if(stockReached(b)||(b.staffLimit??maxJobs(b))<=0||roleCaps[roleOf(b)]===0)continue;
  if(b.type==='gather')for(const id of forageRangeIds(b))ids.add(id);
  else {const q=fisheryStats(b);if(q.ready)quota.fisher+=q.seasonRemaining*q.batchYield;}
 }
 quota.gather=forageQuotaParts(ids,forageCurrentUsed()).reduce((n,p)=>n+p.amount,0);
 const sources={},round=x=>Number(x.toFixed(2));let estimate=0;
 for(const key of ['gather','fisher']){
  const n=usable?Math.min(quota[key],receipts[key]*horizon/elapsed):null;
  sources[key]={received:round(receipts[key]),remainingSeasonFood:round(quota[key]),estimatedNewDelivery:n===null?null:round(n)};
  estimate+=n??0;
 }
 const need=horizon*villagers.length*(seasonIndex===3?GRAIN_PROCESS.rationRateWinter:GRAIN_PROCESS.rationRateOther);
 const harvest=outlook.arrivals.filter(a=>a.kind==='field'&&a.t<=horizon+1e-8).reduce((n,a)=>n+a.amount,0);
 const stock=outlook.food;
 return {kind:'conditionalRecentDepotRate',windowSeconds:round(elapsed),horizonSeconds:round(horizon),seasonRemainingSeconds:round(remaining),
  known:usable,status:!usable?'insufficientWindow':!estimate?'noProjectedNaturalDelivery':'conditionalIncome',
  sources,estimatedNewDelivery:usable?round(estimate):null,scheduledHarvest:round(harvest),consumption:round(need),
  stockOnlyBalance:round(stock-need),conditionalEndBalance:usable?round(stock-need+harvest+estimate):null,
  // End balance does not forecast arrival order or prove uninterrupted meals.
  includesCurrentInflight:false,includesRaids:false};
}
const ADMISSION_CASH_MIN=12;
function admissionCashFloor(popAfter){return Math.max(ADMISSION_CASH_MIN,popAfter*FARM_SEASON_SECONDS*GRAIN_PROCESS.rationRateOther)}
function admissionPlan(request=0){
 const pop=villagers.length,space=Math.max(0,popCap()-pop);
 let count=Math.min(request,space),reason=space<request?'空床不足':'';
 if(!p2.wellbeing.allowsGrowth()){count=0;reason='健康低于 50'}
 // 不预支未收获的作物或磨坊里的原粮：口粮余量先过一秋现金校验，再按粮食到账时间表核对预测期内最低库存。
 while(count>0){
  const after=resources.food-count*GROWTH_FOOD_RESERVE,keep=admissionCashFloor(pop+count);
  if(after<keep-1e-7){count--;reason='安家后须留下至少 12 粮并够吃一秋';continue}
  if(pop+count>0){
   const out=foodOutlook(after,pop+count);
   if(!out.safe){count--;reason='新居民安家后口粮撑不到下一批可食用收成';continue}
  }
  break;
 }
 return {count,reason,cost:GROWTH_FOOD_RESERVE*count,food:resources.food-count*GROWTH_FOOD_RESERVE};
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
