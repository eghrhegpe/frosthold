// Keep one sample per game second. Reloading starts a fresh observation window.
const flowKeys={food:'口粮（含原粮/面包等即食）',flour:'面粉（非即食中间品）',wood:'木材',stone:'石料',firewood:'木柴',tools:'工具',ore:'铁矿'};
const ledger=[];
// 原粮加工事实的唯一来源：批量、周期、缓冲、积压线、年人均需求、派工滞回。
// 45-villager-ai 的加工周期、本文件的取料/派工/成品缓冲与无头探针都读这里，
// 不再在状态机里散落 5/12/2/6/24/8.01 这类重复数字。
const GRAIN_PROCESS={
 handBatch:2,           // 议事厅手磨：每批消耗的原粮与产出的面粉
 waterBatch:6,          // 水磨：每批最多加工的原粮；只是搬运/加工批大小，不再定义产能
 handCycle:12,          // 手磨一个加工周期（秒）
 waterAnchorPeople:6,   // 水磨产出锚点：每名磨工按 6 人全年口粮折算效率（不是按每批 6 个面粉）
 yearSeconds:360,       // 与 4×FARM_SEASON_SECONDS 一致；年度口粮需求折算到每秒的分母
 waterRatePerJob:6*8.01/360, // = waterAnchorPeople×annualFoodPerPop/yearSeconds；工具η或未来建筑等级都乘在这一比率上
 waterCycle:6/(6*8.01/360),  // = waterBatch/waterRatePerJob（满工具）；工具只缩短工时，零工具约69.14秒/批
 waterInputBuffer:12,   // 水磨机内+在途原粮缓冲：与 flourBuffer 对齐（2 批×6，避免配置24但实际只到12）
 waterOutputWait:2,     // 水磨地面未被认领的成品批上限；达到后磨工释放去搬运
 backlogRaw:24,         // 旧口径残留字段：仅保留兼容性读取；水磨/手磨派工改用下面的面粉缓冲与安全储备
 flourBuffer:12,        // 面粉加工目标缓冲（库存+地面/在途+磨坊机内在途，可调平衡参数）
 reserveFloor:12,       // 原粮安全储备下限（份）
 reserveSeasons:0.5,    // 原粮安全储备至少覆盖半年的口粮需求（2×季长）
 annualFoodPerPop:8.01, // 每名居民全年口粮需求（R10 候选估算）
 rationRateOther:0.018, // 非冬每人每秒口粮消耗（与 50-world-step 共用）
 rationRateWinter:0.035,// 冬季每人每秒口粮消耗（与 50-world-step 共用）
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
 const grain=Math.max(0,Number(resources.foodTypes?.grain)||0);
 const total=Math.max(0,Number(resources.food)||0);
 return Math.max(0,Math.min(grain,total-readyFoodReserve()));
}
function millGrainPipeline(){
 let t=0;
 for(const b of buildings)if(b.type==='mill')t+=b.millGrain||0;
 for(const l of groundLots)if(l.mill)t+=l.amount||0;
 return t;
}
function flourPipeline(){return Math.max(0,Number(resources.flour)||0)+buildingInputTotal('flour')+pendingFlourAmount();}
function flourCommitted(){return flourPipeline()+millGrainPipeline();}
// 只有存在已完工且启用（未停产）的面包房时，才把原粮加工成面粉；
// 没有面包房时面粉无处可去，缓冲目标直接视为 0，原粮留在可食账本里。
function activeBakeryExists(){
 return buildings.some(b=>b&&!b.removed&&b.type==='bakery'&&b.progress>=1&&b.active!==false);
}
// 方案 A（缺粮应急加工）：面粉目标不再只看“有没有面包房”，而是看面包房是否真的还缺面粉：
// 即食谷物（原粮+面包+待运面包）加上已承诺面粉/机内原粮全部烤成面包后的投影，若仍低于
// bakeryTarget()，才按缺口补磨；已达目标时返回当前 committed（不再新磨，但已进机/在途的原粮可走完）。
// 每批 2 面粉→3 面包会把已从即食口粮扣走的原粮净增 1 单位，因此缺口 d 需要 ceil(d) 批面粉；
// 目标封顶 GRAIN_PROCESS.flourBuffer（12），并随 committed 一起推进，避免“越磨越缺”的追赶循环。
function flourBufferTarget(){
 if(!activeBakeryExists())return 0;
 const committed=flourCommitted();
 const ready=readyGrainFood()+bakeryPendingBread();
 const flourPerBatch=P2_BAKERY_FLOUR_COST,breadPerBatch=P2_BAKERY_BREAD_PER_CYCLE;
 const yieldPerFlour=breadPerBatch/flourPerBatch;
 const projected=ready+committed*yieldPerFlour;
 const deficit=bakeryTarget()-projected;
 if(deficit<=1e-7)return committed;
 const batches=Math.ceil(deficit/(yieldPerFlour-1)/flourPerBatch-1e-9);
 const flourNeeded=Math.max(flourPerBatch,batches*flourPerBatch);
 return Math.min(GRAIN_PROCESS.flourBuffer,committed+flourNeeded);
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
 if(completedWatermill())return 0;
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
 ledger.push({time:gameTime,stock:gameSnapshotClone(resources),received:gameSnapshotClone(deliveries)});
 if(ledger.length>61)ledger.shift();
}
function readyWorker(v){return !(v.readyAt>gameTime)&&p2.peopleCanWork(v)}
function workingMills(candidates=buildings){
 if(roleCaps.mill===0)return [];
 return candidates.filter(b=>!b.removed&&b.type==='mill'&&b.progress===1&&!stockReached(b)&&b.active!==false&&b.staffLimit>0);
}
// 水磨建成后，议事厅手磨只作为建水磨前的公共应急设施退场；避免无成本空闲劳力
// 与有建造成本/固定岗位的水磨争同一个面粉缓冲，导致锚定后的水磨被手磨支配。
function completedWatermill(){
 return buildings.some(b=>b&&!b.removed&&b.type==='mill'&&b.progress===1&&b.active!==false);
}
function offerMillSupply(v,mills){
 if(flourBufferTarget()<=0||millableGrain()<=0||flourCommitted()>=flourBufferTarget())return false;
 for(const mill of workingMills(mills)){
  const incoming=groundLots.reduce((sum,l)=>sum+(l.mill===mill?l.amount:0),0);
  const room=GRAIN_PROCESS.waterInputBuffer-(mill.millGrain||0)-incoming;
  if(room<1e-8||!buildingApproach(mill,v))continue;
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
    if(!(lot.amount>1e-8)){groundLots.splice(groundLots.indexOf(lot),1);leaveLot(v);return false;}
   }
   groundLots.push(lot);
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
  b.millGrain-=amount;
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
p2.pages.productionDesc.mill=`最多 ${buildingDefs.mill.jobs} 个磨工岗位；每名磨工按 ${GRAIN_PROCESS.waterAnchorPeople} 人全年口粮/${GRAIN_PROCESS.yearSeconds} 秒锚定效率（${GRAIN_PROCESS.waterRatePerJob.toFixed(4)} 面粉/秒），满工具每批 ${GRAIN_PROCESS.waterBatch} 原粮约 ${GRAIN_PROCESS.waterCycle.toFixed(2)} 秒（零工具约 ${(GRAIN_PROCESS.waterCycle/P2_NO_TOOL_MULT).toFixed(2)} 秒）；产出等量面粉（不可直接食用，供面包房烘焙），每批计 1 点磨损。`;
function toggleReserve(){
 resources.autoFarm=!resources.autoFarm;
 if(resources.autoFarm){
  for(const v of villagers)if(isField(v.job)&&['toWork','working'].includes(v.state))v.farmPost=v.job;
 }
 reconcileFarmCrews();
 save();renderPage();
}
function roleOf(b){return isField(b)?'farm':b.type}
function onProduction(v){return v.job&&(v.state==='working'||v.state==='toWork')}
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
 if(v.job&&p2.isProductive(v.job.type)&&(v.state==='toWork'||v.state==='working'))return isField(v.job)?fieldGroup(v.job)[0]:v.job;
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
  if(['working','building','workingRock','clearingSite'].includes(v.state))b.working++;
  else if(['toPickup','toWork','toBuild','toSupply','toSite','toRock','return'].includes(v.state))b.traveling++;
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
 b.staffLimit=Math.max(0,Math.min(max,(b.staffLimit??max)+delta));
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
// 自动备暖只看当前住宅可用木柴与未指定去向的已产柴批。
// firewoodHousingStock 已计入住住宅本地/在途，故只补无 dest 的批次，
// 不把厨房或空置住宅锁存的木柴误充住宅保障，也不重复计入已绑定住宅批次。
function heatingFuelSupply(){
 let total=firewoodHousingStock();
 for(const l of groundLots)if(l.kind==='firewood'&&!l.dest)total+=Number(l.amount)||0;
 return total;
}
function fuelCoverTarget(){
 const rate=typeof housingHeatRate==='function'?housingHeatRate():0;
 const season=typeof FARM_SEASON_SECONDS==='number'?FARM_SEASON_SECONDS:90;
 return Math.max(0,rate*season);
}
// 生产建筑（面包房）本楼木柴缓存还缺多少：它们会把木柴搬出取暖池。
// 自动劈柴线要把这份尚未填满的加工需求算进去，否则取暖池一到采暖目标就停产，
// 而面包房取柴又要求取暖池扣掉本批后不低于采暖目标，两边夹成永远差 1 柴的死区。
function firewoodProcessingReserve(){
 let total=0;
 for(const b of buildings){
  if(!b||b.removed||b.progress<1||b.active===false)continue;
  if(typeof isResidentialHeatBuilding==='function'&&isResidentialHeatBuilding(b))continue;
  if(typeof buildingInputEntries!=='function'||typeof buildingInputRoom!=='function')continue;
  for(const e of buildingInputEntries(b.type))if(e.key==='firewood')total+=Math.max(0,Number(buildingInputRoom(b,'firewood'))||0);
 }
 return total;
}
// 劈柴场自动停产线：一季取暖目标 + 生产建筑木柴缓存容量。手动停产线仍只看全村木柴库存。
function woodcutterAutoStopTarget(){return fuelCoverTarget()+firewoodProcessingReserve()}
function stockReached(b){
 const key=siteStockKey(b.type);
 if(key==null)return false;
 if(b.type==='woodcutter'&&b.stopAt==null)return heatingFuelSupply()>=woodcutterAutoStopTarget();
 if(b.type==='mine'||b.type==='blacksmith'){
  const t=productionTargets();
  return b.type==='mine'?t.ore.stock+1e-7>=(b.stopAt??t.ore.target):t.tools.stock>=smithToolGoal(b,t.tools);
 }
 return b.stopAt!=null&&resources[key]>=b.stopAt;
}
function productionStockStopped(b){
 return stockReached(b)&&!(b.type==='lumber'&&forestOptions(b).plant);
}
p2.fuelCover={target:fuelCoverTarget,stock:fuelStockIncludingTransit,supply:heatingFuelSupply};
function jobLimit(b){
 if(productionStockStopped(b))return 0;
 if(b.active===false)return 0;
 if(b.type==='mill'){
  // 没有面包房时不开磨（已缓存原粮留在机内，等面包房建好再磨）。
  if(flourBufferTarget()<=0)return 0;
  // 水磨机内有料时把这一批磨完；空机时若无可磨余粮或面粉缓冲已满则释放磨工。
  if(!(b.millGrain>0)&&(millableGrain()<=0||flourCommitted()>=flourBufferTarget()-1e-9))return 0;
 }
 if(b.type!=='mill'&&buildingHasInputBuffer(b)&&b.inputs){
  for(const entry of buildingInputEntries(b.type))
   if(!buildingInputReady(b,entry.key,entry.need))return 0;
 }
 if(b.type!=='mill'&&b.type!=='hall'&&buildingOutputFull(b))return 0;
 const hallTarget=b.type==='hall'?handmillTarget(b):0;
 if(b.type==='hall'||b.type==='mill'){
  const waiting=fieldLots(b).filter(l=>(l.kind==='flour'||l.foodKind==='flour')&&!l.worker);
  // 水磨：地面未认领面粉批达到 waterOutputWait 批即停，等搬运工腾位。
  // 手磨：每名在产磨工最多对应 1 批未认领成品（随目标人数伸缩，而非固定 1 或 5）；
  // 已被搬运者 reserve 的批次带 l.worker，不占用该等待额度。
  const waitCap=b.type==='mill'?GRAIN_PROCESS.waterOutputWait:Math.max(1,hallTarget);
  if(waiting.length>=waitCap)return 0;
 }
 if(b.type==='hall'){
  // 水磨未建成时，手磨是空闲居民的公共应急劳动；水磨建成后手磨退场。
  if(completedWatermill())return 0;
  // 只磨超过即食安全储备的原粮，且面粉未达缓冲上限。
  if(flourBufferTarget()<=0||millableGrain()<=0)return 0;
  if(flourCommitted()>=flourBufferTarget()-1e-9)return 0;
  return hallTarget;
 }
 const limit=b.staffLimit??buildingDefs[b.type].jobs;
 // 每个在岗/在途磨工必须对应一份机上原粮批次，避免两名工人同时开工后只有一批料、
 // 后完成者白等一个周期却磨不出面粉。批次到齐（缓冲12=2批）后才会同时放行2人。
 if(b.type==='mill'){
  const batches=Math.floor(((b.millGrain||0)+1e-6)/GRAIN_PROCESS.waterBatch);
  // 空机等待供料时保留 1 个待岗名额（与原契约一致）；机上每多一批才多放行 1 人。
  return Math.min(limit,Math.max(1,batches));
 }
 return limit;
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
 <div class="pageActions"><button data-mode="mill">选址建造水磨 · 20 木 8 石</button></div>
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
