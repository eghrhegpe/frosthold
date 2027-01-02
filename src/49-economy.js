// Keep one sample per game second. Reloading starts a fresh observation window.
const flowKeys={food:'口粮（含原粮/面包等即食）',flour:'面粉（非即食中间品）',wood:'木材',stone:'石料',firewood:'木柴',tools:'工具',ore:'铁矿'};
const ledger=[];
// 原粮加工事实的唯一来源：批量、周期、缓冲、积压线、年人均需求、派工滞回。
// 45-villager-ai 的加工周期、本文件的取料/派工/成品缓冲与无头探针都读这里，
// 不再在状态机里散落 5/12/2/6/24/8.01 这类重复数字。
const GRAIN_PROCESS={
 handBatch:2,           // 议事厅手磨：每批消耗的原粮与产出的面粉
 waterBatch:6,          // 水磨：每批最多加工的原粮
 handCycle:12,          // 手磨一个加工周期（秒）
 waterCycle:5,          // 水磨一个加工周期（秒）
 waterInputBuffer:12,   // 水磨机内+在途原粮缓冲：与 flourBuffer 对齐（2 批×6，避免配置24但实际只到12）
 waterOutputWait:2,     // 水磨地面未被认领的成品批上限；达到后磨工释放去搬运
 backlogRaw:24,         // 旧口径残留字段：仅保留兼容性读取；水磨/手磨派工改用下面的面粉缓冲与安全储备
 flourBuffer:12,        // 面粉加工目标缓冲（库存+地面/在途+磨坊机内在途，可调平衡参数）
 reserveFloor:12,       // 原粮安全储备下限（份）
 reserveSeasons:0.5,    // 原粮安全储备至少覆盖半年的口粮需求（2×季长）
 get annualFoodPerPop(){return FARM_SEASON_SECONDS*(3*this.rationRateOther+this.rationRateWinter)}, // 由实际日耗派生
 rationRateOther:1.6/FARM_SEASON_SECONDS, // 非冬每人每秒口粮消耗（与 50-world-step 共用）
 rationRateWinter:3.2/FARM_SEASON_SECONDS,// 冬季每人每秒口粮消耗（与 50-world-step 共用）
 recheckSeconds:5       // 手磨派工目标的滞回重算间隔（秒）
};
// 原粮安全储备：水磨/手磨只在即食口粮高于该线时才能把多余原粮磨成面粉，
// 绝不为面包房把居民最后一批口粮磨走。默认取 max(12 份, 人口半年需求)。
function readyFoodReserve(){
 const pop=Math.max(1,villagers.length);
 return Math.max(GRAIN_PROCESS.reserveFloor,pop*GRAIN_PROCESS.annualFoodPerPop*GRAIN_PROCESS.reserveSeasons);
}
// 可磨原粮：既不超过当前原粮存量，也必须让磨后即食口粮（其他可食+剩余原粮）不低于安全储备。
function millableGrain(){
 return memoDispatchRead('millableGrain',()=>{
 const grain=Math.max(0,Number(resources.foodTypes?.grain)||0);
 const total=Math.max(0,Number(resources.food)||0);
 return Math.max(0,Math.min(grain,total-readyFoodReserve()));
 });
}
function millGrainPipeline(){
 return memoDispatchRead('millGrainPipeline',()=>{
 let t=0;
 for(const b of buildings)if(b.type==='mill')t+=b.millGrain||0;
 for(const l of groundLots)if(l.mill)t+=l.amount||0;
 return t;
 });
}
function flourPipeline(){return memoDispatchRead('flourPipeline',()=>Math.max(0,Number(resources.flour)||0)+buildingInputTotal('flour')+pendingFlourAmount());}
function flourCommitted(){return memoDispatchRead('flourCommitted',()=>flourPipeline()+millGrainPipeline());}
// 只有存在已完工且启用（未停产）的面包房时，才把原粮加工成面粉；
// 没有面包房时面粉无处可去，缓冲目标直接视为 0，原粮留在可食账本里。
function activeBakeryExists(){
 return memoDispatchRead('activeBakeryExists',()=>buildings.some(b=>b&&!b.removed&&b.type==='bakery'&&b.progress>=1&&b.active!==false));
}
// 冬季门禁看得见的当前可烤面包房：燃料预留锁死时，不再为它新增磨粉目标。
function winterBakeryCanBake(){
 if(typeof bakeryFuelReady!=='function')return true;
 return buildings.some(b=>b&&!b.removed&&b.type==='bakery'&&b.progress>=1&&b.active!==false&&bakeryFuelReady(b));
}
// 方案 A（缺粮应急加工）：面粉目标不再只看“有没有面包房”，而是看面包房是否真的还缺面粉：
// 即食谷物（原粮+面包+待运面包）加上已承诺面粉/机内原粮全部烤成面包后的投影，若仍低于
// bakeryTarget()，才按缺口补磨；已达目标时返回当前 committed（不再新磨，但已进机/在途的原粮可走完）。
// 每批 2 面粉→3 面包会把已从即食口粮扣走的原粮净增 1 单位，因此缺口 d 需要 ceil(d) 批面粉；
// 目标封顶 GRAIN_PROCESS.flourBuffer（12），并随 committed 一起推进，避免“越磨越缺”的追赶循环。
function flourBufferTarget(){
 return memoDispatchRead('flourBufferTarget',()=>{
 if(!activeBakeryExists())return 0;
 const committed=flourCommitted();
 // 冬季燃料预留锁住全部面包房时，不把可直食原粮继续磨成面粉；保留 committed（机内/在途可走完）。
 if(seasonIndex===3&&!winterBakeryCanBake())return committed;
 const ready=readyGrainFood()+bakeryPendingBread();
 const flourPerBatch=P2_BAKERY_FLOUR_COST,breadPerBatch=P2_BAKERY_BREAD_PER_CYCLE;
 const yieldPerFlour=breadPerBatch/flourPerBatch;
 const projected=ready+committed*yieldPerFlour;
 const deficit=bakeryTarget()-projected;
 if(deficit<=1e-7)return committed;
 const batches=Math.ceil(deficit/(yieldPerFlour-1)/flourPerBatch-1e-9);
 const flourNeeded=Math.max(flourPerBatch,batches*flourPerBatch);
 return Math.min(GRAIN_PROCESS.flourBuffer,committed+flourNeeded);
 });
}
// 议事厅是公共加工设施。buildingDefs.hall.jobs=1 只是常设厅务岗的默认编制
// （议事厅未接入生产管理页，也不是并行手磨的人数上限）。手磨是空闲居民可随时
// 补位的公共劳动，并发由“可用劳力 / 原粮批次 / 口粮覆盖需求 / 成品待运
// 缓冲”共同决定；物理站位由 buildingApproach 的 freeStation 自然限制，因此
// 不另设凭空的固定人数上限。
const handmillPlan={nextAt:-99,target:0,last:null};
function hallCrewCount(b){return (b.workers||[]).filter(w=>w&&w.job===b).length}
// 纯计算：新三层语义下，手磨只补“面粉加工缓冲”，不再按口粮缺口把原粮全磨成口粮。
// 面粉是中间品；是否磨粮只看可磨原粮（扣除即食安全储备）与面粉已承诺量（库存+在途+机内）。
// 保留 idleReady/activeCrew 入参和 desired 返回形状，便于生产页与无头探针复用。
function handmillDemand(input={}){
 const idleReady=Number(input.idleReady)||0,activeCrew=Number(input.activeCrew)||0;
 const buffer=Number.isFinite(input.buffer)?input.buffer:flourBufferTarget();
 const flour=Number.isFinite(input.flour)?input.flour:Math.max(0,Number(resources.flour)||0);
 const pending=Number.isFinite(input.pendingFlour)?input.pendingFlour:pendingFlourAmount();
 const inMill=Number.isFinite(input.millGrain)?input.millGrain:millGrainPipeline();
 // 已承诺面粉送入面包房缓存后仍占真实缓冲，不能因交付再次增加手磨岗位。
 const localFlour=Number.isFinite(input.localFlour)?input.localFlour:buildingInputTotal('flour');
 const committed=Number.isFinite(input.committed)?input.committed:flour+localFlour+pending+inMill;
 const rawAvail=Number.isFinite(input.rawAvail)?input.rawAvail:millableGrain();
 const rawBatches=Math.floor(rawAvail/GRAIN_PROCESS.handBatch);
 const needBatches=Math.ceil(Math.max(0,buffer-committed)/GRAIN_PROCESS.handBatch);
 const labor=activeCrew+idleReady;
 let desired=0,reason='buffer-full';
 if(needBatches>0){
  if(rawBatches<=0){reason='reserved-or-no-grain';}
  else{desired=Math.min(labor,rawBatches,needBatches);reason=desired>0?'flour-buffer':'no-labor';}
 }
 return {flour,localFlour,pending,inMill,committed,buffer,rawAvail,rawBatches,needBatches,labor,desired,reason};
}
// 带滞回的议事厅派工目标；已在岗人数作为下限，避免目标收缩时打断进行中的批次。
function handmillTarget(b){
 const active=hallCrewCount(b);
 if(gameTime<handmillPlan.nextAt)return Math.max(active,handmillPlan.target);
 const idleReady=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;
 const d=handmillDemand({idleReady,activeCrew:active});
 handmillPlan.last=d;
 handmillPlan.target=Math.max(active,d.desired);
 handmillPlan.nextAt=gameTime+GRAIN_PROCESS.recheckSeconds;
 return handmillPlan.target;
}
function sampleEconomy(){
 const last=ledger.at(-1);
 if(last&&gameTime-last.time<.99999)return;
 // Samples are historical values, not references to live nested resources (foodTypes, eventLog, etc.).
 ledger.push({time:gameTime,stock:gameSnapshotClone(resources),received:gameSnapshotClone(deliveries),naturalReceipts:{gather:0,fisher:0}});
 if(ledger.length>61)ledger.shift();
}
function readyWorker(v){return !(v.readyAt>gameTime)&&p2.peopleCanWork(v)}
function workingMills(candidates=buildings){
 if(roleCaps.mill===0)return [];
 return candidates.filter(b=>!b.removed&&b.type==='mill'&&b.progress===1&&!stockReached(b)&&b.active!==false&&b.staffLimit>0);
}
function millSupplyGlobalReady(){
 return memoDispatchRead('millSupplyGlobalReady:v1',()=>flourBufferTarget()>0&&millableGrain()>0&&flourCommitted()<flourBufferTarget());
}
function offerMillSupply(v,mills){
 if(!millSupplyGlobalReady())return false;
 for(const mill of workingMills(mills)){
  const incoming=groundLots.reduce((sum,l)=>sum+(l.mill===mill?l.amount:0),0);
  const room=GRAIN_PROCESS.waterInputBuffer-(mill.millGrain||0)-incoming;
  if(room<1e-8||!buildingApproach(mill,v,'input'))continue;
  const need=flourBufferTarget()-flourCommitted();
  if(need<1e-8)return false;
  for(const store of [null,...granaries()]){
   const available=Math.min(storedFood(store),millableGrain());
   const amount=Math.min(GRAIN_PROCESS.waterBatch,room,need,available);
   if(amount<1e-8)continue;
   const source=stockpileApproach({...v,lot:{foodKind:'grain',store}});
   if(!source)continue;
   const lot={id:groundLotId(),x:source.x,z:source.z,kind:'rawGrain',foodKind:'grain',amount,since:gameTime-.75,mill};
   if(!reserveLot(v,lot,source.path))continue;
   const took=p2.food.consumeKind('grain',amount,store);
   if(took<amount-1e-9){
    // 理论上只有并发变化才会到这里：把已创建批次的误差扣回，不制造原粮。
    lot.amount=Math.max(0,took);
    if(!(lot.amount>1e-8)){
     groundLots.splice(groundLots.indexOf(lot),1);
     markDispatchDirty('offerMillSupply.cancel');
     leaveLot(v);
     return false;
    }
   }
   groundLots.push(lot);
   markDispatchDirty('offerMillSupply.pushed');
   syncDrops();
   return true;
  }
 }
 return false;
}
// 水磨地面上尚未被搬运工认领的成品批数（l.worker 存在表示已被认领/在途）。
function millUnclaimedOutput(b){
 return fieldLots(b).filter(l=>(l.kind==='flour'||l.foodKind==='flour')&&!l.worker).length;
}
// 水磨是否留在机旁连续加工：机内仍有原粮，且成品地面批数未到搬运上限。
// 不再绑定“恰好有另一个居民 idle”——没有其他人可搬时，成品批到上限后磨工
// 自己走 dropGoods 的既有自领逻辑去搬运，因此不会无人搬运却无限加工爆仓，
// 也不会只因某个居民瞬时不空闲就在还有原料时停工。在途原粮由 offerMillSupply
// 按 waterInputBuffer 计入缓冲，不属于本批次的连续判定。
function millShouldStay(b,produced){
 if((b.millGrain||0)<=1e-7)return false;
 if(flourCommitted()+Math.max(0,produced||0)>flourBufferTarget()+1e-7)return false;
 return millUnclaimedOutput(b)+(produced>0?1:0)<GRAIN_PROCESS.waterOutputWait;
}
function grindGrain(v,b){
 if(flourBufferTarget()<=0)return false;
 if(b.type==='mill'){
  const amount=Math.min(GRAIN_PROCESS.waterBatch,b.millGrain);
  if(!(amount>0))return false;
  b.millGrain-=amount;markDispatchDirty('millGrind');
  const stay=amount>0&&millShouldStay(b,amount);
  dropGoods(v,b,'flour',amount,0,false,stay);
  if(stay)v.wait=0;
  return true;
 }else{
  const want=Math.min(GRAIN_PROCESS.handBatch,millableGrain());
  if(!(want>0))return false;
  let amount=0;
  for(const store of [null,...granaries()]){
   if(amount>=want-1e-9)break;
   amount+=p2.food.consumeKind('grain',want-amount,store);
  }
  if(amount>0){dropGoods(v,b,'flour',amount);return true;}
 }
 return false;
}
// 周期/批量随工种定义登记：45 状态机读 rule.cycle，避免 5s/12s 写在 AI 里。
// 水磨/手磨各自保留 5s/12s 基础周期，仅除以工具执行倍率 η；不套用默认 6s，也不改变配方。
buildingDefs.mill.recipe={inputs:{grain:GRAIN_PROCESS.waterBatch},outputs:{flour:GRAIN_PROCESS.waterBatch}};
buildingDefs.hall.recipe={inputs:{grain:GRAIN_PROCESS.handBatch},outputs:{flour:GRAIN_PROCESS.handBatch}};
p2.jobs.mill={stockKey:'flour',work:grindGrain,cycle:()=>toolSpeedInterval(GRAIN_PROCESS.waterCycle),batch:GRAIN_PROCESS.waterBatch,buffer:GRAIN_PROCESS.waterInputBuffer,outputWait:GRAIN_PROCESS.waterOutputWait};
p2.jobs.hall={stockKey:'flour',work:grindGrain,cycle:()=>toolSpeedInterval(GRAIN_PROCESS.handCycle),batch:GRAIN_PROCESS.handBatch};
p2.pages.productionTypes.push('mill');
p2.pages.productionDesc.mill=`每批最多加工 ${GRAIN_PROCESS.waterBatch} 原粮，产出等量面粉（不可直接食用，供面包房烘焙）；基础周期 ${GRAIN_PROCESS.waterCycle} 秒，工具只缩短工时（满工具 ${GRAIN_PROCESS.waterCycle} 秒、零工具约 ${(GRAIN_PROCESS.waterCycle/P2_NO_TOOL_MULT).toFixed(2)} 秒），每批计 1 点磨损。`;
function setFarmReserve(enabled){
 if(resources.autoFarm===enabled)return;
 resources.autoFarm=enabled;
 if(resources.autoFarm){
  for(const v of villagers)if(isField(v.job)&&['toWork','working'].includes(v.state))v.farmPost=v.job;
 }
 reconcileFarmCrews();
}
// Compatibility for existing UI fixtures: the real player action is shared with the CLI.
function toggleReserve(){
 return toggleWorkOption('farmReserve')&&renderPage();
}
function roleOf(b){return isField(b)?'farm':b.type}
function onProduction(v){return v.job&&(v.state==='working'||v.state==='toWork'||villagerUsesCart(v))}
function roleWorkers(key){
 return villagers.filter(v=>onProduction(v)&&roleOf(v.job)===key);
}
function recruit(v,board){
 if(v.post&&!forestWork(v.post))v.post=null;
 if(!v.post&&!v.farmPost&&resources.autoFarm)v.farmPost=claimFarmPost(v,board.fields);
}
function trimPosts(b,n){
 const crew=primaryCrew(b).filter(v=>v.post);
 crew.sort((a,b)=>jobPriority(b.post)-jobPriority(a.post)||Number(b.job===b.post)-Number(a.job===a.post)||retainWorker(a,b));
 for(const v of crew.slice(n)){
  if(v.job===v.post&&onProduction(v))interruptTask(v,'staff');
  v.post=null;
 }
}
const CARRY_NAMES={wood:'木材',food:'粮',flour:'面粉',rawGrain:'原粮',firewood:'木柴',stone:'石料',tool:'工具',hunter:'肉'};
const ROLE_LABELS={farm:'农夫',lumber:'伐木工',woodcutter:'劈柴工',gather:'采集工',mill:'磨工',mine:'矿工',blacksmith:'铁匠',hunter:'猎人',stonePit:'采石工',tailor:'裁缝',bakery:'面包师',market:'小贩',tradingPost:'商人',school:'教师'};
function carryingLot(v){return v.lot&&(v.state==='toPickup'||v.state==='return')?v.lot:null}
function supporting(v,b){
 const l=v.lot;
 return v.job!==b&&v.state!=='idle'&&!(l?.source===b.type&&l.fx===b.x&&l.fz===b.z);
}
function crewDetail(b,crew){
 const n=f=>crew.filter(f).length;
 return b.type==='lumber'&&workOptions.posts?
  ' · 生产 '+n(v=>v.job===b&&v.state==='working')+' · 支援 '+n(v=>supporting(v,b)):
  n(v=>!onProduction(v))?' · 含搬运 '+n(v=>!onProduction(v)):'';
}
function primaryPost(v){
 if(v.post)return v.post;
 if(onProduction(v)&&p2.isProductive(v.job.type))return isField(v.job)?fieldGroup(v.job)[0]:v.job;
 if(carryingLot(v)&&resources.autoFarm&&v.farmPost&&!v.farmPost.removed)return fieldGroup(v.farmPost)[0];
 return null;
}
function primaryCrew(b){
 const group=typeof b==='string'?null:isField(b)?fieldGroup(b):null;
 return villagers.filter(v=>{const p=primaryPost(v);return p&&(typeof b==='string'?roleOf(p)===b:group?group.includes(p):p===b)});
}
function villagerDuty(v){
 const lot=carryingLot(v),returning=v.state==='return'&&v.carry;
 const kind=returning?v.carry:lot?.kind,amount=returning?v.carryAmount:lot?.amount;
 if((lot||returning)&&amount>0)return '正在搬运（'+(CARRY_NAMES[kind]||'物资')+' '+Math.round(amount*10)/10+'）';
 return VILLAGER_STATE_LABELS[v.state]||v.state;
}
function villagerLine(v){
 if(!p2.peopleCanWork(v))return '未成年';
 if(!readyWorker(v))return '安置中 · '+Math.ceil(v.readyAt-gameTime)+' 秒';
 const post=primaryPost(v);
 return [post?ROLE_LABELS[roleOf(post)]||buildingDefs[post.type].label:'',villagerDuty(v),v.farmPost?'固定农职':''].filter(Boolean).join(' · ');
}
function laborBuckets(){
 const b={working:0,traveling:0,idle:0,settling:0};
 for(const v of villagers){
  if(!readyWorker(v)){b.settling++;continue}
  if(['working','building','workingRock','clearingSite','workingRoad'].includes(v.state))b.working++;
  else if(['toPickup','toWork','toBuild','toSupply','toSite','toRock','return','toRoad'].includes(v.state))b.traveling++;
  else b.idle++;
 }
 return b;
}
function builderCount(){return villagers.filter(v=>['toBuild','building','clearingSite'].includes(v.state)).length}
function changeRoleCap(key,step){
 const sites=buildings.filter(b=>groupHead(b)&&b.progress>=1&&roleOf(b)===key&&b.active!==false);
 if(step==='reset'){delete roleCaps[key];return}
 const current=roleCaps[key]??sites.reduce((n,b)=>n+(b.staffLimit??maxJobs(b)),0);
 roleCaps[key]=Math.max(0,current+Number(step));
 if(key==='farm')reconcileFarmCrews();
 if(key==='lumber')trimPosts(key,roleCaps[key]);
 trimProduction(roleWorkers(key),roleCaps[key]);
}
function adjustStaff(b,delta){
 const max=maxJobs(b)||0;
 b.staffLimit=Math.max(0,Math.min(max,(b.staffLimit??(b.type==='market'?buildingDefs.market.jobs:max))+delta));
 if(b.region){b.manual=true;sharePlan(b)}
 if(isField(b))reconcileFarmCrews();
 if(b.type==='lumber')trimPosts(b,b.staffLimit);
 trimProduction(groupWorkers(b),b.staffLimit);
}
// Drop a region's manual cap and resume staffing from its current field capacity.
// This is also the way out of a merge that inherited manual management from one side.
function setFieldAuto(b){
 if(!isField(b))return false;
 const head=b.region?b.region[0]:b,cap=maxJobs(head)||0;
 for(const t of fieldGroup(b)){t.manual=false;t.staffLimit=cap}
 sharePlan(head);
 return true;
}
const FIELD_WINTER_PREP_TIME=60; // seconds into autumn (season length 90)
function jobPriority(b){
 if(resources.autoFarm&&isField(b)){
  const crop=b.sown?.[0];
  let extra=0;
  if(crop){
   extra=.5;
   // Before winter, bring ripe crops in before frost ends the harvest.
   if(cropStage(crop)===4&&seasonIndex===2&&seasonTime>=FIELD_WINTER_PREP_TIME)extra+=1;
  }
  return 4+extra;
 }
 return (b.priority||1)+(b.region&&b.sown?.[0] ? .5 : 0);
}
// 停产库存键登记在 p2.jobs[type].stockKey（与地面 lot 的 tool/tools 标识不同）；无停产线的岗位不登记。
function siteStockKey(type){return p2.jobs[type]?.stockKey||null}
// 全物理木柴库存（守恒和观测）：包括所有建筑缓存与全部在途批次。
function fuelStockIncludingTransit(){
 let total=(Number(resources.firewood)||0)+(typeof buildingInputTotal==='function'?buildingInputTotal('firewood'):0);
 for(const l of groundLots)if(l.kind==='firewood')total+=Number(l.amount)||0;
 return total;
}
// 住宅热需求分配的入口格是否仍能从议事厅主区域走到（忽略临时村民占位）。
// 历史封堵（例如旧档住宅 21）没有可达入口：它的需求不能驱动无限生产，只在诊断中提示。
function heatingHomeAccessKeys(b){
 if(typeof buildingAccessHasDef==='function'&&buildingAccessHasDef(b)){
  return typeof buildingAccessCells==='function'?buildingAccessCells(b,'input').map(c=>c.gz*GRID_W+c.gx):[];
 }
 if(typeof buildingAccessBoundaryCells==='function')return buildingAccessBoundaryCells(b).map(c=>c.gz*GRID_W+c.gx);
 return [];
}
function heatingHomeReachable(b,guardProvider){
 const keys=heatingHomeAccessKeys(b);
 if(!keys.length)return false;
 try{
  const G=typeof guardProvider==='function'?guardProvider():(typeof depotGuardState==='function'?depotGuardState():null);
  if(G&&G.village>=0)return keys.some(k=>G.mask[k]&&G.comp[k]===G.village);
  if(typeof walkable==='function')return keys.some(k=>walkable(k%GRID_W,Math.floor(k/GRID_W)));
 }catch(e){return true}
 return true;
}
// 逐屋供热需求与有效供应：每栋可达有人住宅的本地+在途柴最多抵扣本屋需求，
// 超额本地库存不能抵扣其他住宅；公共木柴（中央+无主地面柴）只补各屋缺口。
// 入口不可达住宅不计入公共目标，避免用无限增产掩盖空间封堵。
function heatingHeatFacts(){
 return memoDispatchRead('heatingHeatFacts',()=>{
  // 同一次逐屋供热统计共享同一份村庄连通块与入口掩码；否则每栋住宅
  // 都会重建 depotGuardState 的整张连通块/签名，而本循环对建筑与地形只读。
  let depotGuardLoaded=false,depotGuardValue=null;
  const getDepotGuard=()=>{
   if(depotGuardLoaded)return depotGuardValue;
   depotGuardValue=typeof depotGuardState==='function'?depotGuardState():null;
   depotGuardLoaded=true;
   return depotGuardValue;
  };
  const season=typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90;
  const seconds=seasonIndex===3?Math.max(0,season-(Number(seasonTime)||0)):season;
  const mult=typeof housingHeatMultiplier==='function'?housingHeatMultiplier():1;
  let housed=0,demand=0,localCovered=0,unreachableNeed=0,unreachableLocal=0;
  for(const b of buildings){
   if(!b||b.removed||!isResidentialHeatBuilding(b))continue;
   housed+=b.occupants||0;
   if(b.progress<1||!(b.occupants>0))continue;
   // 非冬季沿用整季规划储备，仍把暂停的有人住宅计入（历史 fuelCoverTarget 口径）；
   // 冬季只按实际启用的有人住宅计算，与 stepWorld 本季耗柴对象保持一致。
   if(seasonIndex===3&&b.active===false)continue;
   const rate=buildingHeatRate(b);
   if(!(rate>0))continue;
   const need=buildingHeatNeed(b,seconds);
   if(!(need>0))continue;
   const local=Math.max(0,Number(b.inputs?.firewood)||0);
   const incoming=typeof buildingInputIncoming==='function'?buildingInputIncoming(b,'firewood'):0;
   if(!heatingHomeReachable(b,getDepotGuard)){
    unreachableNeed+=need;unreachableLocal+=local+incoming;continue;
   }
   demand+=need;
   localCovered+=Math.min(need,local+incoming);
  }
  const homeless=Math.max(0,(typeof villagers!=='undefined'?villagers.length:0)-housed);
  if(homeless>0)demand+=HOMELESS_HEAT_PER_PERSON_SEC*mult*homeless*seconds;
  let publicWood=Math.max(0,Number(resources.firewood)||0);
  for(const l of groundLots)if(l&&l.kind==='firewood'&&!l.dest)publicWood+=Math.max(0,Number(l.amount)||0);
  const gap=Math.max(0,demand-localCovered);
  const supply=localCovered+Math.min(publicWood,gap);
  return {demand,localCovered,publicWood,gap,supply,unreachableNeed,unreachableLocal,seconds};
 });
}
// 自动备暖只看逐屋封顶后的有效保障：住宅本地/在途超额不外溢，公共木柴只补缺口。
// firewoodHousingStock 仍是物理观测口径；加工建筑燃料由 spare（公共盈余）约束。
function heatingFuelSupply(){
 return heatingHeatFacts().supply;
}
// 可用于面包房等加工建筑、且不会让可达住宅重新缺柴的公共木柴盈余。
function heatingFuelSpare(){
 const f=heatingHeatFacts();
 return Math.max(0,f.publicWood-f.gap);
}
// 劈柴场自动线需要同时覆盖住宅缺口与加工建筑木柴缓存：extra 计入同一公共缺口。
function heatingProductionFacts(extra=0){
 const f=heatingHeatFacts();
 const e=Math.max(0,Number(extra)||0);
 const target=f.demand+e;
 const supply=f.localCovered+Math.min(f.publicWood,f.gap+e);
 return {...f,target,supply,need:Math.max(0,target-supply)};
}
function fuelCoverTarget(){
 return memoDispatchRead('fuelCoverTarget',()=>{
  const rate=typeof housingHeatRate==='function'?housingHeatRate():0;
  const season=typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90;
  return Math.max(0,rate*season);
 });
}
// 实际放行门槛：非冬季沿用整季规划储备；冬季只锁住剩余季节尚未消耗的取暖需求。
// 逐屋封顶后目标只计可达住宅与无家可归者的有效需求，历史封堵住宅不驱动生产。
function fuelReserveGate(){
 return memoDispatchRead('fuelReserveGate',()=>heatingHeatFacts().demand);
}
// 生产建筑（面包房）本楼木柴缓存还缺多少：它们会把木柴搬出取暖池。
// 自动劈柴线要把这份尚未填满的加工需求算进去，否则取暖池一到采暖目标就停产，
// 而面包房取柴又要求取暖池扣掉本批后不低于采暖目标，两边夹成永远差 1 柴的死区。
function firewoodProcessingReserve(){
 return memoDispatchRead('firewoodProcessingReserve',()=>{
  let total=0;
  for(const b of buildings){
   if(!b||b.removed||b.progress<1||b.active===false)continue;
   if(typeof isResidentialHeatBuilding==='function'&&isResidentialHeatBuilding(b))continue;
   if(typeof buildingInputEntries!=='function'||typeof buildingInputRoom!=='function')continue;
   for(const e of buildingInputEntries(b.type,b.variant))if(e.key==='firewood')total+=Math.max(0,Number(buildingInputRoom(b,'firewood'))||0);
  }
  return total;
 });
}
// 劈柴场自动停产线：逐屋封顶后的取暖需求 + 生产建筑木柴缓存容量。手动停产线仍只看全村木柴库存。
function woodcutterAutoStopTarget(){return heatingProductionFacts(firewoodProcessingReserve()).target}
// Optional read-only facts expose exactly the same quantity and threshold
// used by the actual stock gate. Scheduler callers still get a Boolean.
function stockReached(b,facts=null,query=null){
 const key=siteStockKey(b.type);
 if(key==null)return false;
 const stored=resources[key]??0;
 let stock=stored,target=b.stopAt??null,basis='stored',reached=false,physical=null;
 if(b.type==='woodcutter'&&b.stopAt==null){
  const hp=heatingProductionFacts(firewoodProcessingReserve());
  stock=hp.supply;target=hp.target;basis='heatingSupply';
  reached=stock+1e-9>=target;
  // 物理取暖木柴（中央+在住住宅本地/在途）仅作显示/解释；停产比较仍用逐屋封顶后的有效保障。
  physical=typeof firewoodHousingStock==='function'?firewoodHousingStock():stored;
 }else if(b.type==='stonePit'){
  // No automatic cap: a zero-stock start must be able to mine.
  if(target==null&&!facts)return false;
  stock=extractedStoneSupply(facts,b);basis='committedStone';
  reached=target!=null&&stock>=target;
 }else if(b.type==='mine'||b.type==='blacksmith'){
  const t=productionTargets(b.type==='mine'?'ore':'tools',query);
  if(b.type==='mine'){
   stock=t.ore.stock;target=b.stopAt??t.ore.target;basis='committedOre';
   reached=stock+1e-7>=target;
  }else{
   stock=t.tools.stock;target=smithToolGoal(b,t.tools);basis='committedTools';
   reached=stock>=target;
  }
 }else reached=b.stopAt!=null&&resources[key]>=target;
 if(facts)Object.assign(facts,{key,stored,stock,target,basis,reached,automatic:b.stopAt==null,
  ...(physical!=null?{physical}:{}),cutOnly:b.type==='lumber'&&forestOptions(b).plant});
 return reached;
}
function productionStockStopped(b,facts=null,query=null){
 return stockReached(b,facts,query)&&!(b.type==='lumber'&&forestOptions(b).plant);
}
p2.fuelCover={target:fuelCoverTarget,stock:fuelStockIncludingTransit,supply:heatingFuelSupply};
function blockedJobLimit(facts,code,key){
 if(facts){facts.code=code;if(key)facts.key=key;}
 return 0;
}
// Optional explanation follows the same short-circuits as the local job gate.
// It must never alter the scheduler's result, including an accepted mill batch.
function jobLimit(b,facts=null,query=null){
 if(productionStockStopped(b,facts?.stop,query))return blockedJobLimit(facts,'stockReached');
 if(b.active===false)return blockedJobLimit(facts,'paused');
 if(b.type==='mill'){
  if(flourBufferTarget()<=0)return blockedJobLimit(facts,'noFlourDemand');
  if(!(b.millGrain>0)){
   if(millableGrain()<=0)return blockedJobLimit(facts,'noMillableGrain');
   if(flourCommitted()>=flourBufferTarget()-1e-9)return blockedJobLimit(facts,'flourBufferFull');
  }
 }
 if(b.type!=='mill'&&buildingHasInputBuffer(b)&&b.inputs){
  for(const entry of buildingInputEntries(b.type,b.variant))
   if(!buildingInputReady(b,entry.key,entry.need))return blockedJobLimit(facts,'missingInput',entry.key);
 }
 if(b.type!=='mill'&&b.type!=='hall'&&buildingOutputFull(b))return blockedJobLimit(facts,'outputFull');
 const hallTarget=b.type==='hall'?handmillTarget(b):0;
 if(b.type==='hall'||b.type==='mill'){
  const waiting=fieldLots(b).filter(l=>(l.kind==='flour'||l.foodKind==='flour')&&!l.worker);
  const waitCap=b.type==='mill'?GRAIN_PROCESS.waterOutputWait:Math.max(1,hallTarget);
  if(waiting.length>=waitCap)return blockedJobLimit(facts,'outputFull');
 }
 if(b.type==='hall'){
  if(flourBufferTarget()<=0)return blockedJobLimit(facts,'noFlourDemand');
  if(millableGrain()<=0)return blockedJobLimit(facts,'noMillableGrain');
  if(flourCommitted()>=flourBufferTarget()-1e-9)return blockedJobLimit(facts,'flourBufferFull');
  if(!hallTarget)return blockedJobLimit(facts,'handmillIdle');
  return hallTarget;
 }
 return b.staffLimit??buildingDefs[b.type].jobs;
}
const productionStopBasis={stored:'已入库存量',heatingSupply:'有效供热保障',committedStone:'中央、堆场及待入库石料',committedOre:'可用及承诺矿石',committedTools:'库存及待入库工具'};
const productionNumber=n=>Number((Number(n)||0).toFixed(2));
function productionStopText(stop){
 if(stop?.target==null)return '';
 const basis=productionStopBasis[stop.basis]||'停产计量';
 return basis+' '+productionNumber(stop.stock)+' / '+productionNumber(stop.target)+
  (stop.basis==='stored'?'':' · 中央 '+productionNumber(stop.stored))+
  (stop.basis==='heatingSupply'&&stop.physical!=null?' · 物理木柴 '+productionNumber(stop.physical):'')+
  (stop.reached?(stop.cutOnly?' · 已达采伐线，仍可补种':' · 已达停产线'):'');
}
function productionInputFacts(b){
 if(!buildingHasInputBuffer(b)||!b.inputs||b.type==='mill')return [];
 return buildingInputEntries(b.type,b.variant).map(e=>{
  const incoming=buildingInputIncoming(b,e.key),assigned=groundLots.reduce((n,l)=>n+(l.dest===b&&l.kind===e.key&&l.worker?l.amount:0),0),carried=groundLots.reduce((n,l)=>n+(l.dest===b&&l.kind===e.key&&l.worker?.carry?l.amount:0),0);
  const local=buildingInputStock(b,e.key),stored=Number(resources[e.key])||0;
  return {key:e.key,label:e.label,need:e.need,refill:e.refill??e.batch,capacity:e.capacity,local,incoming,assigned,carried,stored,
   available:e.key==='wood'?woodPolicy.available():e.key==='flour'?p2.flour.total():stored,
   ready:buildingInputReady(b,e.key,e.need),canSupply:buildingCanTakeGlobalInput(b,e.key,e.batch)};
 });
}
function productionInputText(e){
 return e.label+' 本楼 '+productionNumber(e.local)+'/'+e.need+' · 已安排 '+productionNumber(e.incoming)+'（已认领 '+productionNumber(e.assigned)+'，已提货 '+productionNumber(e.carried)+'） · '+(e.key==='wood'?'可支用':'库存')+' '+productionNumber(e.available);
}
// Read-only observational counterpart of the production queue. The local gate
// explains its own rejection. Role caps, remaining work and per-actor/path
// conditions are separate; a free slot is not a promise of a reachable worker.
function productionFacts(b){
 return gameApiReadFarmCache(()=>{
  b=b.region?.[0]??b;
  if(b.progress<1||!p2.isJobType(b.type))return null;
  const role=roleOf(b),crew=primaryCrew(b),own=v=>onProduction(v)&&(v.job===b||b.region&&v.job.region===b.region);
  const assigned=villagers.filter(own),roleUsed=villagers.filter(v=>onProduction(v)&&roleOf(v.job)===role).length;
  const roleCap=Number.isFinite(roleCaps[role])?roleCaps[role]:null;
  const gate={stop:{}},localLimit=jobLimit(b,gate)||0,stop=gate.stop.key?gate.stop:null;
  const inputs=productionInputFacts(b);
  let reason=null,eligibleLimit=localLimit;
  const set=(code,label,text=label,extra={})=>{reason={code,label,text,...extra};eligibleLimit=0;};
  // A disabled building or completed production order is not waiting for new input.
  if(b.active===false)set('paused','已暂停','建筑已暂停');
  else if(gate.code==='stockReached')set('stockReached','已达停产线',productionStopText(stop));
  else if((b.staffLimit??maxJobs(b))<=0&&b.type!=='hall')set('noStaffLimit','岗位关闭','本楼岗位上限为 0');
  else if(roleCap===0)set('roleCap','职业岗位关闭','全村'+(ROLE_LABELS[role]||role)+'职业上限为 0');
  else if(b.type==='bakery'){
   const t=productionTargets().bakery;
   if(t.stock+t.pending+1e-7>=t.target)set('targetReached','储备达标','即食谷物及待运面包已达目标');
  }else if(b.type==='tailor'&&!tailorNeedsClothes())set('targetReached','储备达标','成衣库存及待运量已覆盖人口');
  if(!reason&&gate.code){
   if(gate.code==='missingInput'){
    const e=inputs.find(e=>e.key===gate.key);
    if(e){
     if(e.incoming+e.local+1e-9>=e.need)set('inputDelivery',e.local+e.assigned+1e-9>=e.need?e.label+'配送中':e.label+'已安排，等待搬运',productionInputText(e),{key:e.key});
     else if(e.canSupply)set('waitingInput', '等待'+e.label+'送达',productionInputText(e),{key:e.key});
     else if(e.key==='wood'&&e.stored+1e-9>=e.need)set('inputReserved','木材已预留',productionInputText(e),{key:e.key});
     else if(e.key==='firewood'&&e.stored+1e-9>=e.need)set('fuelReserved','木柴留作取暖',productionInputText(e),{key:e.key});
     else set('missingInput','缺'+e.label,productionInputText(e),{key:e.key});
    }else set('missingInput','等待原料');
   }else{
    const labels={outputFull:'等待搬运',noFlourDemand:'没有面粉需求',noMillableGrain:'原粮不足或须保留口粮',flourBufferFull:'面粉缓冲已满足',handmillIdle:'手磨待命'};
    set(gate.code,labels[gate.code]||'等待作业条件');
   }
  }
  if(!reason&&b.type==='gather'){
   const q=forageRangeStats(b);
   if(q.seasonRemaining<=1e-7)set('seasonQuota',q.matureTrees?'等待换季':'缺少森林',forageRangeText(q));
  }
  if(!reason&&b.type==='fisher'){
   const q=fisheryStats(b);
   if(!q.ready)set('noWater',q.reason||'水域不足');
   else if(!q.seasonRemaining)set('seasonQuota','等待换季',fisheryRangeText(q));
  }
  if(!reason&&b.type==='hunter'){
   const q=huntingStatus(b);
   if(!q.ready)set('noHuntablePrey',q.reason||'暂无可猎资源');
  }
  if(!reason&&b.type==='lumber'&&!assigned.length){
   const o=forestOptions(b),plan=forestryPlan(b,null,true),raw=forestryCandidates(b,{cut:o.cut,plant:o.plant});
   if(!o.cut&&!o.plant)set('forestOff','林业作业已关闭');
   else if(!plan.cutAllowed&&!raw.plant.length)set('forestNoWork','暂无可作业林木',forestryWorkSummary(b));
  }
  if(!reason&&b.type==='mine'&&!p2MineHasRock(b.x,b.z))set('noMineRock','范围内无剩余铁矿');
  if(!reason&&b.type==='stonePit'&&!p2.jobs.stonePit.canAssign(b))set('stoneExhausted','石料已采尽');
  if(!reason&&b.type==='bakery'){
   if(!bakeryFuelReady(b))set('fuelReserved','木柴留作取暖');
   else if(!bakeryHasFoodRoom())set('outputStorageFull','等待口粮仓位');
  }
  if(!reason&&isField(b)){
   const plots=fieldGroup(b);
   if(!plots.some(p=>p.progress>=1&&p.active!==false&&(p.type==='farm'?[0,1]:[0]).some(i=>fieldBedReady(p,i))))set(plots.every(p=>p.fallow)?'fallow':'seasonIdle',plots.every(p=>p.fallow)?'整片休耕':'本季暂无可作业农田');
  }
  if(!reason&&!eligibleLimit)set('noStaffLimit','暂无岗位需求');
  const capRoom=roleCap==null?Infinity:Math.max(0,roleCap-roleUsed+assigned.length);
  const limit=Math.min(eligibleLimit,capRoom);
  if(!reason&&limit<=0)set('roleCap','职业上限已满','全村'+(ROLE_LABELS[role]||role)+'职业已派 '+roleUsed+'/'+roleCap);
  const freeSlots=Math.max(0,limit-assigned.length);
  const activity=assigned.some(v=>v.state==='working')?'工作中':assigned.some(v=>v.state==='toWork')?'前往岗位':crew.length?'已派工 / 支援':'等待派工';
  if(!reason&&freeSlots>0&&!crew.length)reason={code:'waitingWorkers',label:'等待派工',text:'岗位当前允许派工，尚未有居民认领（不保证路径可达）'};
  return {role,roleCap,roleUsed,staffLimit:b.staffLimit??maxJobs(b),localLimit,eligibleLimit,limit,freeSlots,crew:crew.length,
   working:assigned.filter(v=>v.state==='working').length,traveling:assigned.filter(v=>v.state==='toWork').length,stop,inputs,reason,activity,label:reason?.label||activity};
 });
}
// Sum the eligible local demand by role, capped once for that entire role.
// Do not let three buildings each report the same two shared role slots.
function productionLaborFacts(staffed=buildings.filter(b=>groupHead(b)&&b.progress>=1&&p2.isProductive(b.type)),facts=null){
 const byRole=new Map(),byBuilding=new Map(),open=[];
 for(const b of staffed){
  const q=facts?.get(b.id)||productionFacts(b);if(!q)continue;
  byBuilding.set(b.id,q);byRole.set(q.role,(byRole.get(q.role)||0)+q.eligibleLimit);
  if(q.freeSlots>0)open.push(b.id);
 }
 let planned=0;
 for(const [role,n] of byRole)planned+=Math.min(n,roleCaps[role]??Infinity);
 return {planned,open,byBuilding};
}
function economyPage(){
 const first=ledger[0],last=ledger.at(-1);
 const seconds=first?last.time-first.time:0;
 const rows=Object.entries(flowKeys).map(([k,label])=>{
  const stock=resources[k]||0;
  const delta=(last?.stock[k]||0)-(first?.stock[k]||0);
  // resources.food 含原粮+面包+采集；交付明细里原粮独立记在 rawGrain，这里合并回即食口粮口径。
  const received=k==='food'?((last?.received.food||0)-(first?.received.food||0))+((last?.received.rawGrain||0)-(first?.received.rawGrain||0)):(last?.received[k]||0)-(first?.received[k]||0);
  const net=Math.abs(delta)<.005?0:delta;
  const series=ledger.map(s=>s.stock[k]||0);
  const low=Math.min(...series),range=Math.max(...series)-low;
  const points=series.map((n,i)=>[i*80/Math.max(1,series.length-1),range?22-20*(n-low)/range:12].join(',')).join(' ');
  const color=net<0?'var(--bad)':'var(--good)';
  return `<div class="listCard"><div><b>${label}　${stock.toFixed(1)}</b><small>交付 ${received.toFixed(1)} · 净变 <span style="color:${color}">${net>0?'+':''}${net.toFixed(1)}</span></small></div><svg width="82" height="24"><polyline points="${points}" fill="none" stroke="${color}" stroke-width="2"/></svg></div>`;
 }).join('');
 const trainees=villagers.filter(v=>!readyWorker(v));
 const idle=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;
 const reserveStatus=!resources.autoFarm?'关闭':'固定农职';
 return `<div class="pageActions">${pageButton('聚落总览','page:overview',true)}${!lesson?lessonButton('enter','附加五年挑战任务'):''}</div>
 <div class="pageSection">人口 ${villagers.length} · 劳动力 ${villagers.length-trainees.length} · 空闲 ${idle}</div>
 <p class="pageSub">未成年或安置中 ${trainees.length} 人</p>
 <div class="pageSection">原粮 → 面粉 → 面包加工</div>
 <p class="pageSub">仓内原粮 ${totalGrain().toFixed(1)}（可直接食用） · 面粉 ${totalFlour().toFixed(1)}（非即食中间品） · 面包 ${Math.max(0,Number(resources.foodTypes?.bread)||0).toFixed(1)} · 启用水磨 ${workingMills().length} 座</p>
 <p class="pageSub">农田收获的原粮可直接入口，也可在保留即食安全储备（当前 ${readyFoodReserve().toFixed(1)} 份）后送入水磨/手磨磨成面粉；面粉只供面包房消耗，不能直接吃。水磨与手磨按面粉缓冲派工，不会为面包房磨走居民最后一批口粮。</p>
 <div class="pageActions"><button data-mode="mill">选址建造水磨 · ${buildCostText('mill')}</button></div>
 <div class="pageSection">农田自动调度 · ${reserveStatus}</div>
 <p class="pageSub">农田按当季工作量动态估算用工（春播整季、${typeof farmCalendarSummary==='function'?farmCalendarSummary():'入秋成熟后抢收'}；工具越好单格用时越短），农闲时可送料、磨粮和搬运。粮仓满时收获留在地面待运，入冬仍在田里的作物会受霜损失。</p>
 <div class="pageActions">${pageButton(resources.autoFarm?'关闭固定农职':'启用固定农职','reserve')}</div>
 <div class="pageSection">库存趋势 · 近 ${Math.round(seconds)} 游戏秒</div>
 <p class="pageSub">交付只计运抵物资，净变包含建设、消耗和损失。曲线各自缩放。</p>${rows}`;
}

function stockTrend(k){
 const first=ledger[0],last=ledger.at(-1);
 const seconds=first?last.time-first.time:0;
  const stock=resources[k]||0;
  const delta=(last?.stock[k]||0)-(first?.stock[k]||0);
  const received=(last?.received[k]||0)-(first?.received[k]||0);
  const net=Math.abs(delta)<.005?0:delta;
  const series=ledger.map(s=>s.stock[k]||0);
  const low=Math.min(...series),range=Math.max(...series)-low;
  const points=series.map((n,i)=>[i*80/Math.max(1,series.length-1),range?22-20*(n-low)/range:12].join(',')).join(' ');
  const color=net<0?'#ffaf82':'#95e5b1';
  if(series.length<2)return '库存 '+stock.toFixed(1)+' · 等待采样';
  return `库存 ${stock.toFixed(1)} · 近 ${Math.round(seconds)} 秒<br>
   交付 ${received.toFixed(1)} · 净变 <span style="color:${color}">${net>0?'+':''}${net.toFixed(1)}</span>
   <svg viewBox="0 0 80 24" width="100%" role="img" aria-label="库存趋势"><polyline points="${points}" fill="none" stroke="${color}" stroke-width="1"/></svg>`;
}
