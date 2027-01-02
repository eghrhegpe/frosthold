function popCap(){return totalBeds()}
// 自然增长继续使用同一粮食预计到账模型与原门槛；修正成熟、收获和消耗时点
// 可能修正接纳时点，不改变安家费用、住房、健康或安全阈值。预测不保证实际入库。
const NATURAL_GROWTH_MIN_FOOD=20,GROWTH_FOOD_RESERVE=10,GROWTH_HARVEST_BUFFER=45,GROWTH_YEAR_SECONDS=360;
function growthFoodHorizon(){
 try{return foodOutlook(Math.max(0,(resources.food??0)-GROWTH_FOOD_RESERVE),villagers.length+1).horizon;}catch(e){return GROWTH_YEAR_SECONDS}
}
function growthFoodSafe(){
 try{return foodOutlook(Math.max(0,(resources.food??0)-GROWTH_FOOD_RESERVE),villagers.length+1).safe;}catch(e){return true}
}
// 共享普通自然增长的四道门槛：保持实际 tick 的短路顺序和阈值。
// 这里只决定「是否可推进自然增长计时器」；家庭、移民模式、最终接纳事务各自保持原规则。
function naturalGrowthStatus(){
 if(!(villagers.length<popCap()))return 'housing';
 if(!(resources.food>=NATURAL_GROWTH_MIN_FOOD))return 'food';
 if(!growthFoodSafe())return 'forecast';
 if(!p2.wellbeing.allowsGrowth())return 'health';
 return 'ready';
}
function growthBlockReason(){
 const status=naturalGrowthStatus();
 if(status==='housing')return {code:'housing',gate:'beds',text:hallBuilding()?.progress<1?`议事厅施工中：当前可用床位 ${popCap()}，尚有 ${housingSummary().unhoused} 人未入住；完工新增 ${HALL_BEDS} 床。`:`住房已满：${villagers.length}/${popCap()}，完工新民居后才能继续增长。`};
 const food=resources.food??0;
 if(status==='food')return {code:'food',gate:'currentStock',text:`存粮不足：当前 ${Math.floor(food)}，自然增长至少需要 20 食物。`};
 if(status==='forecast'){
  const out=foodOutlook(Math.max(0,food-GROWTH_FOOD_RESERVE),villagers.length+1),horizon=out.horizon,need=GROWTH_FOOD_RESERVE+out.stockOnly.need;
  return {code:'food',gate:'postSettlementForecast',text:`预计收成到账仍不足：当前 ${Math.floor(food)}，新增 1 人先扣 10 口粮，约 ${Math.ceil(horizon)} 秒预测期最低 ${out.minStock.toFixed(1)}；若无新入库，需约 ${Math.ceil(need)} 食物（含安家费用）。`};
 }
 if(status==='health')return {code:'health',gate:'health',text:`健康不足：当前 ${Math.round(resources.health??85)}，自然增长需要健康达到 50。`};
 const plan=admissionPlan(1);
 if(!plan.count)return {code:'food',gate:'admission',text:plan.reason,timerEligible:true};
 return {code:'ready',text:''};
}
// Phase 3.4：barn 仓库是独立食物仓（与粮仓同一套存储/搬运/消耗/存档逻辑）。
// 没有完工 barn 时 granaries() 只含粮仓，foodCap 与旧公式逐位一致。
const barnCapacity=buildingDefs.barn.storageCapacity;
function storageCapacity(b){
 const type=b?.type;
 if(type==='barn')return barnCapacity;
 if(type==='granary')return granaryCapacityFor(b?.variant);
 return 0;
}
function foodCapScan(){return depotFoodCapacity+granariesScan().reduce((sum,b)=>sum+storageCapacity(b),0)}
// 中央堆场容量：聚落级唯一配置（测试侧由 BALANCE.storage.depot 独立校验）。
const depotFoodCapacity=270;
function granariesScan(){return buildings.filter(b=>(b.type==='granary'||b.type==='barn')&&b.progress===1)}
function granaries(){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return granariesScan();
 return storageFacts().granaries;
}
function storedFoodScan(store){
 return store ? store.foodStock||0 : Math.max(0,resources.food-granariesScan().reduce((sum,b)=>sum+(b.foodStock||0),0));
}
function storedFlourScan(store){
 return store ? store.flourStock||0 : Math.max(0,(resources.flour||0)-granariesScan().reduce((sum,b)=>sum+(b.flourStock||0),0));
}
function storedFood(store){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return storedFoodScan(store);
 if(store){
  const item=storageFacts().byStore.get(store);
  // 未完工/已移出清单但仍被查询引用的 store 直接读自身字段，与原口径一致。
  return item?item.food:(store.foodStock||0);
 }
 return storageFacts().depotFood;
}
// 面粉是独立物理库存（不可直接食用），与可食 foodStock 一起占仓容。
function storedFlour(store){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return storedFlourScan(store);
 if(store){
  const item=storageFacts().byStore.get(store);
  return item?item.flour:(store.flourStock||0);
 }
 return storageFacts().depotFlour;
}
function totalFlour(){return Math.max(0,Number(resources.flour)||0)}
function totalGrain(){return Math.max(0,Number(resources.foodTypes?.grain)||0)}

// 同一 dirty 代内共享：粮仓清单、各仓容量/库存/全量预留基数、全局资源占用。
// except 的自身预留不能从基数里永久删除；查询时只加回符合 R1 口径的当前批次贡献。
const STORAGE_FACTS_KEY='storageFacts:v1';
function buildStorageFacts(){
 const list=granariesScan();
 const reservedAggregate=reservedFoodAggregate();
 let capacityTotal=depotFoodCapacity;
 let foodStockTotal=0;
 let flourStockTotal=0;
 const byStore=new Map();
 for(const b of list){
  const capacity=storageCapacity(b);
  const food=storedFoodScan(b);
  const flour=storedFlourScan(b);
  const reserved=reservedAggregate.byStore.get(b)||0;
  capacityTotal+=capacity;
  foodStockTotal+=food;
  flourStockTotal+=flour;
  byStore.set(b,{
   store:b,capacity,food,flour,reserved,
   base:capacity-food-flour-reserved,
   active:b.active!==false,
  });
 }
 // 工业堆场同属统一仓储事实：完工仓库清单、库存与在途预留从工业预留持久聚合索引
 // 与当前建筑字段读取。这里只建立只读索引，不修改建筑/批次，也不复制仓储算法。
 const industrialReservedIndex=industrialReservedIndexEnsure();
 const industrialWarehouses=[];
 const industrialByStore=new Map();
 const industrialStoredByKind={wood:0,stone:0,ore:0};
 const industrialReservedByStore=industrialReservedIndex.byStore;
 for(const b of buildings){
  if(!b||b.removed||b.type!=='warehouse'||b.progress<1)continue;
  industrialWarehouses.push(b);
  const storage=b.storage||{};
  const stored={
   wood:Math.max(0,Number(storage.wood)||0),
   stone:Math.max(0,Number(storage.stone)||0),
   ore:Math.max(0,Number(storage.ore)||0),
  };
  const storedTotal=stored.wood+stored.stone+stored.ore;
  const reservedEntry=industrialReservedByStore.get(b);
  industrialStoredByKind.wood+=stored.wood;
  industrialStoredByKind.stone+=stored.stone;
  industrialStoredByKind.ore+=stored.ore;
  industrialByStore.set(b,{
   store:b,stored,storedTotal,
   reserved:reservedEntry?reservedEntry.total:0,
   reservedByKind:reservedEntry?reservedEntry.byKind:null,
  });
 }
 const depotFood=Math.max(0,resources.food-foodStockTotal);
 const depotFlour=Math.max(0,(resources.flour||0)-flourStockTotal);
 const depotReserved=reservedAggregate.byStore.get(null)||0;
 const depotBase=depotFoodCapacity-depotFood-depotFlour-depotReserved;
 const flourInput=buildingInputTotal('flour');
 const millGrain=millGrainTotal();
 const globalReserved=reservedAggregate.total;
 // storageLocalRoom(undefined) 的中央库存口径仍扣全部预留；null 才只扣堆场自身。
 const undefinedBase=depotFoodCapacity-depotFood-depotFlour-globalReserved;
 // 保持原 storageGlobalUsed 的逐项累加顺序。
 const globalUsed=resources.food+(resources.flour||0)+flourInput+millGrain+globalReserved;
 return {
  granaries:list,
  capacityTotal,
  foodStockTotal,
  flourStockTotal,
  depotFood,
  depotFlour,
  depotReserved,
  depotBase,
  undefinedBase,
  byStore,
  flourInput,
  millGrain,
  globalReserved,
  globalUsed,
  industrialWarehouses,
  industrialByStore,
  industrialReservedByStore,
  industrialStoredByKind,
  industrialWarehouseByKind:industrialReservedIndex.warehouseByKind,
 };
}
function storageFacts(){
 return memoDispatchRead(STORAGE_FACTS_KEY,buildStorageFacts);
}
function foodCap(){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return foodCapScan();
 return storageFacts().capacityTotal;
}
function storageExceptOwnReserved(except,store){
 if(!except||!reservedFoodCounts(except)||!reservedFoodMatchesStore(except,store))return 0;
 return except.reserved||0;
}
// 仓容唯一口径：物资本地余量、全局占用/余量、总仓容都在此计算，入库与寻路只复用这些 helper。
function storageLocalRoomScan(store,except){
 return (store?storageCapacity(store):depotFoodCapacity)-storedFoodScan(store)-storedFlourScan(store)-reservedFoodScan(store,except);
}
function storageLocalRoom(store,except){
 if(_dispatchCacheDisabled||!_dispatchReadCache){
  return storageLocalRoomScan(store,except);
 }
 const facts=storageFacts();
 const item=store
  ? facts.byStore.get(store)
  : { base: store===null ? facts.depotBase : facts.undefinedBase };
 // 已拆除/未完工但仍被旧批次引用的 store 不在当前 granaries 清单中，回退原扫描。
 if(!item)return storageLocalRoomScan(store,except);
 return item.base+storageExceptOwnReserved(except,store);
}
function storageGlobalUsedScan(except){
 return resources.food+(resources.flour||0)+buildingInputTotal('flour')+millGrainTotal()+reservedFoodScan(undefined,except);
}
function storageGlobalUsed(except){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return storageGlobalUsedScan(except);
 const facts=storageFacts();
 return facts.globalUsed-storageExceptOwnReserved(except,undefined);
}
// 多仓循环入库时要扣掉本次已入账的 gain；仓储房间查询则额外为原粮批次保留磨坊成品余量。
function storageGlobalLeft(except,already=0){
 return Math.max(0,foodCap()-storageGlobalUsed(except)-already);
}
function storageGlobalRoomForLotScan(lot){
 // 生产链容量要求：全局为磨坊面粉成品保留余量，避免粮食占满后磨完无处入库。
 const rawSlack=lot?.kind==='rawGrain'?SCENARIO.policies.storage.millOutputHeadroom:0;
 return foodCap()-storageGlobalUsedScan(lot)-rawSlack;
}
function storageGlobalRoomForLot(lot){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return storageGlobalRoomForLotScan(lot);
 const facts=storageFacts();
 const rawSlack=lot?.kind==='rawGrain'?SCENARIO.policies.storage.millOutputHeadroom:0;
 return facts.capacityTotal-storageGlobalUsed(lot)-rawSlack;
}
function storageRoomScan(store,except,globalRoomForQuery=null){
 if(store?.active===false)return 0;
 const globalRoom=globalRoomForQuery?globalRoomForQuery():storageGlobalRoomForLotScan(except);
 return Math.max(0,Math.min(storageLocalRoomScan(store,except),globalRoom));
}
function storageRoom(store,except,globalRoomForQuery=null){
 if(store?.active===false)return 0;
 const globalRoom=globalRoomForQuery?globalRoomForQuery():storageGlobalRoomForLot(except);
 return Math.max(0,Math.min(storageLocalRoom(store,except),globalRoom));
}
// Refresh the sole one-time price projection after placement, native load and snapshot restore.
let lastFrontierCampPrice=null;
function syncFrontierCampPrice(){const available=frontierCampAvailable();if(lastFrontierCampPrice===available)return;lastFrontierCampPrice=available;const row=p2.pages.newBuild.find(r=>r[0]==='gather');if(row){row[2]=buildCostText('gather');row[3]=buildShortDesc('gather');}for(const button of document.querySelectorAll('#buildbar [data-build="gather"]'))button.textContent=button.textContent.split(' · ')[0]+' · '+buildCostShort('gather');}
function refreshHUD(){syncStockpile();syncFrontierCampPrice();

 if(selected&&$('inspect').style.display==='block')refreshInspect(selected);
 $('food').textContent=Math.floor(resources.food);$('wood').textContent=Math.floor(industrialStockTotal('wood'));$('wood').title='中央 '+gameApiRound(resources.wood)+' · 工业堆场 '+gameApiRound(industrialWarehouseTotal('wood'))+' · 施工预留 '+gameApiRound(reservedWood())+' · 玩家保留 '+gameApiRound(woodPolicy.playerReserve())+' · 可支用 '+gameApiRound(woodPolicy.available());$('stone').textContent=Math.floor(industrialStockTotal('stone'));$('stone').title='中央 '+gameApiRound(resources.stone)+' · 工业堆场 '+gameApiRound(industrialWarehouseTotal('stone'));$('firewood').textContent=Math.floor(resources.firewood??0);$('pop').textContent=`${villagers.length}/${popCap()}`;const _popEl=$('pop');if(_popEl){const _r=growthBlockReason();_popEl.title=`已入住 ${totalOccupied()}/${totalBeds()}（民居 ${houseOccupants()}/${houseBeds()} · 议事厅 ${hallOccupants()}/${hallBeds()}）`+(_r.code==='ready'?'':`；${_r.text}`);}const foodEl=$('food');if(foodEl){foodEl.title='现存即食口粮预计可撑 '+foodCoverageText()+'（不含狼袭等一次性支出）；20粮为增长警戒线';if(resources.food<20)foodEl.dataset.low='1';else delete foodEl.dataset.low}const bodyEl=document.body;if(bodyEl){if(seasonIndex===3&&(typeof firewoodHousingStock==='function'?firewoodHousingStock():(resources.firewood??0))<=1e-8)bodyEl.dataset.firewoodLow='1';else delete bodyEl.dataset.firewoodLow}buildSeqRefresh()}
function refreshSeasonHud(){$('season').textContent=['春','夏','秋','冬'][seasonIndex]+' · 第'+year+'年';$('clock').textContent=`${Math.floor(seasonTime/15)%6+6}:00`}
// Persistent raid banner: unlike the 3-second status line it stays visible until the wolves are gone.
function refreshAlert(){const el=$('raidAlert');if(!el)return;if(raid){const d=Math.hypot(raid.x,raid.z);el.textContent=`⚠ 狼群自西侧逼近 · 距议事厅 ${d.toFixed(1)} 格`+(raid.hp<raid.maxHp?` · 已受创 ${Math.max(0,Math.round((1-raid.hp/raid.maxHp)*100))}%`:'');el.classList.add('show')}else el.classList.remove('show')}


// 批次能否开工看本楼已交付的原料。中央储备和在途补料只用于解释为什么还在等。
function workshopInputStatus(b,key,label){
 const need=buildingDefs[b.type].recipe.inputs[key];
 if(buildingInputReady(b,key,need))return '';
 if(buildingInputIncoming(b,key)>0)return label+'配送中';
 if(key==='wood')return woodPolicy.shortage(need)||'等待'+label+'送达';
 return buildingGlobalInputAvailable(key,need)?'等待'+label+'送达':'缺'+label;
}
// Read-only inspection. Empty state labels defer to crew and activity below.
function buildingDetails(b,facts=null){
 const def=buildingDefs[b.type],n=x=>Number((x||0).toFixed(1));
 switch(b.type){
 case 'house':case 'hall':case 'dorm':{
  const cap=housingBuildingFacts(b).usableBeds;
  const beds='入住 '+(b.occupants||0)+' / '+cap+' 人';
  const fuel=typeof residentialFuelSummary==='function'?residentialFuelSummary(b):'';
  if(b.type==='hall')return ['',beds+' · '+((facts?.limit??gameApiReadFarmCache(jobLimit,b))?'可安排手磨':'手磨待命')+'（基础 '+GRAIN_PROCESS.handCycle+' 秒，工具只缩短工时，满 '+GRAIN_PROCESS.handCycle+' 秒、零工具约 '+(GRAIN_PROCESS.handCycle/P2_NO_TOOL_MULT).toFixed(2)+' 秒，每批计 1 点磨损）'+'。全村原粮 '+n(totalGrain())+' · 面粉 '+n(totalFlour())+'。'+(fuel?' · '+fuel:'')];
  return [(b.occupants||0)>=cap?'已住满':'有空床',beds+'。'+(b.type==='dorm'?def.desc:'全村人口 '+villagers.length+' / '+popCap()+'。')+(fuel?' '+fuel:'')];
 }
 case 'granary':case 'barn':{
  const food=storedFood(b),flour=storedFlour(b),room=storageRoom(b);
  return [room<=0?'暂不可收货':'可收货',`已存 ${(food+flour).toFixed(1)} / ${storageCapacity(b)} · 可食口粮 ${n(food)} · 面粉 ${n(flour)}（非即食）\n在途预留 ${n(reservedFood(b))} · 可收物资 ${n(room)}`];
 }
 case 'plot':case 'farm':{
  const group=fieldGroup(b),lots=group.flatMap(fieldLots);
  const crop=b.type==='plot'?'本格 '+fieldBedStatus(b,0)+' · 连片成熟 '+group.filter(t=>cropStage(t.sown?.[0])===4).length+' / '+group.length+' 格':
   [0,1].map(i=>'地块 '+(i+1)+' · '+fieldBedStatus(b,i)).join('　');
  const soil=typeof fieldSoilState==='function'?(fieldSoilState(b)==='fertile'?(fieldSoilBonusActive(b)?'地力：养地（本次收获 +1）':'地力：养地（明年起生效）'):'地力：普通'):'';
  return ['',crop+'\n'+soil+' · 待运 '+fieldHaulStatus(group)+' · 在途 '+lots.filter(l=>l.worker?.carry).length+' 批'];
 }
 case 'mill':{
  const waiting=fieldLots(b).filter(l=>(l.kind==='flour'||l.foodKind==='flour')&&!l.worker).length;
  const cycle=GRAIN_PROCESS.waterCycle*buildingCycleMultiplier(b);
  return [waiting>=GRAIN_PROCESS.waterOutputWait?'等待搬运':b.millGrain>0?'':'等待原粮',`待磨原粮 ${n(b.millGrain)} / ${GRAIN_PROCESS.waterInputBuffer} · 面粉待取 ${waiting} 批\n全村原粮 ${n(totalGrain())} · 面粉 ${n(totalFlour())}\n基础 ${cycle} 秒/批；工具只缩短工时（满工具 ${cycle} 秒、零工具约 ${(cycle/P2_NO_TOOL_MULT).toFixed(2)} 秒）`];
 }
 case 'lumber':{
  const {cut,plant}=forestOptions(b),candidates=forestryCandidates(b,{cut:true,plant:true});
  const seedlingReduction=lumberSaplingSeasonReduction(b);
  const ready=cut&&candidates.cut.length||plant&&candidates.plant.length;
  const state=ready?'':!cut&&!plant?'林业作业已关闭':cut&&plant?'无可作业地块':cut?'无可采伐成树':'无可种植地块';
  return [state,`${forestCandidateText(candidates)} · 半径 ${FORESTRY_RADIUS} 格\n采伐树木：${cut?'开启':'关闭'} · 种植树木：${plant?'开启':'关闭'}
每棵成树基础产出 ${treeLumberYield({species:'oak'})} 木材；人工林每格最多 ${managedForestSlotCap()} 树位（成树、幼苗和树桩合计）。优先补种可达的未认领树桩，再采伐（已认领作业继续）。工具只缩短采伐工时，不影响补种。${seedlingReduction?` 新补种苗木提前 ${seedlingReduction} 季成材。`:''}`];
 }
 case 'hunter':{
  const q=huntingStatus(b),recovery=b.variant===hunterUpgrade.variant
   ?` · 每累计 ${hunterUpgrade.leatherPerBonus} 份基础皮革多回收 1 份（当前 ${n(b.hideRecovery||0)} 份）`:'';
  return [q.reason,huntingRangeText(q)+' · 工具只缩短工时（满6秒、零工具约'+toolBareDuration(6)+'秒）。'+recovery];
 }
 case 'gather':{
  const q=forageRangeStats(b);
  return [!q.matureTrees?'缺少森林':q.seasonRemaining>1e-7?'':'等待换季',forageRangeText(q)+(b.variant===gatherUpgrade.variant?' · '+buildingUpgradeEffect(gatherUpgrade):'')];
 }
 case 'fisher':{
  const q=fisheryStats(b);
  return [q.ready?(q.seasonRemaining?'':'等待换季'):q.reason||'水域不足',fisheryRangeText(q)+'。'+fisheryProductionDesc(b)];
 }
 case 'woodcutter':return [workshopInputStatus(b,'wood','木材'),`每批消耗 ${buildingDefs.woodcutter.recipe.inputs.wood} 木材，基础产出 ${buildingDefs.woodcutter.recipe.outputs.firewood} 木柴；工具仅缩短工时（正常幸福时满工具${n(12*buildingCycleMultiplier(b))}秒、徒手约${toolBareDuration(12*buildingCycleMultiplier(b))}秒）。\n${buildingCacheSummary(b)} · 全村木材 ${n(industrialStockTotal('wood'))} · 木柴 ${n(resources.firewood)}`];
 case 'bakery':{
  const t=productionTargets().bakery,eff=t.stock+t.pending,flour=n(t.flour),grain=n(resources.foodTypes.grain),bread=n(t.bread),fuel=n((resources.firewood||0)+(buildingInputTotal('firewood')||0));
  const lack=!buildingInputReady(b,'flour',2)?'缺少面粉':!buildingInputReady(b,'firewood',1)?'缺少木柴':!bakeryFuelReady(b)?'木柴留作取暖':'';
  const done=eff+1e-7>=t.target;
  const state=lack||(done?'储备达标':'');
  return [state,`每批消耗 2 面粉 + 1 木柴烘焙 3 面包；面粉不可直接食用，面包独立入库；基础 6 秒，工具只缩短工时（满6秒、零工具约${toolBareDuration(6)}秒）。\n${buildingCacheSummary(b)} · 可用面粉 ${flour}（含建筑缓存） · 原粮 ${grain} + 面包 ${bread} · 待运 ${n(t.pending)} / 即食谷物目标 ${n(t.target)} · 木柴 ${fuel}\n累计出炉 ${n(resources.breadBaked||0)} 面包 · 已耗面粉 ${n(resources.flourUsed||0)} / 木柴 ${n(resources.bakeryFuelUsed||0)}`];
 }
 case 'stonePit':{
  const left=mineralStock(b.type,b.x,b.z);
  return [left?'':'石料已采尽',`${mineralStockText(b.type,b.x,b.z)} · 拆建不恢复。\n每批 1 石，当前工具覆盖下基准 ${n(stoneSeconds()*buildingCycleMultiplier(b))} 秒。`];
 }
 case 'mine':return [p2MineHasRock(b.x,b.z)?'':'铁矿已采尽',mineralStockText(b.type,b.x,b.z)+'；每批基础产出 1 铁矿石，工具仅缩短工时（正常幸福时满工具' + n(6*buildingCycleMultiplier(b)) + '秒、徒手约' + toolBareDuration(6*buildingCycleMultiplier(b)) + '秒）。全村铁矿石 '+n(industrialStockTotal('ore'))+'。'];
 case 'blacksmith':{
  const t=productionTargets().tools,cap=t.cap,pending=t.pending,goal=smithToolGoal(b,t);
  const state=t.stock>=goal?'补货目标已达':!buildingInputReady(b,'ore',P2_BLACKSMITH_ORE_COST)?'缺铁矿石':!buildingInputReady(b,'wood',P2_BLACKSMITH_WOOD_COST)?'缺木材':'';
  return [state,
   `${buildingCacheSummary(b)} · 每件需 ${P2_BLACKSMITH_ORE_COST} 铁矿石和 ${P2_BLACKSMITH_WOOD_COST} 木材。全村铁矿石 ${n(industrialStockTotal('ore'))} · 木材 ${n(industrialStockTotal('wood'))}\n工具 ${n(resources.tools)} / ${cap} · 待入库 ${n(pending)} · 本楼补货目标 ${goal}。本铺基础 6 秒，工具只缩短锻造工时（满6秒、零工具约${toolBareDuration(6)}秒），每件计 1 点磨损`];
 }
 case 'tailor':return [workshopInputStatus(b,'leather','皮革'),`${buildingCacheSummary(b)} · 每件需 ${P2_TAILOR_LEATHER_COST} 皮革。全村皮革 ${n(resources.leather)} · 成衣 ${n(resources.clothes)}\n基础 ${n(6*buildingCycleMultiplier(b))} 秒，工具只缩短缝制工时（零工具约${toolBareDuration(6*buildingCycleMultiplier(b))}秒），每件计 1 点磨损 · 衣物覆盖率 ${Math.round(p2ClothesCoverage()*100)}%`];
 case 'watch':{const st=watchStatsFor(b);return [raid&&Math.hypot(b.x-raid.x,b.z-raid.z)<=st.range?'射击中':'警戒中',`${watchLabelForVariant(b.variant)} · 射程 ${st.range} 格 · 每秒伤害 ${st.dps}，自动攻击狼群，无需派人。`]}
 case 'market':{
  const count=villagers.filter(v=>Math.hypot(v.x-b.x,v.z-b.z)<=marketRadius(b)).length;
  return ['',`半径 ${marketRadius(b)} 格内现有 ${count} 人。最多 3 名小贩，手推车搬运速度 ×${MARKET_CART_SPEED_MULT}。`];
 }
 case 'tradingPost':{
  const visit=tradeActiveVisit();
  return [visit?'商队驻留':'等待商队',visit?'在总览查看报价并交易。':'商队抵达后可在总览交易。贸易站不生产物资。'];
 }
 case 'school':return ['',`全村在读 ${villagers.filter(v=>v.enrolled).length} 人 · 已受教育 ${villagers.filter(v=>v.educated).length} 人。教师负责招收和培养儿童。`];
 case 'well':{
  const {fields,beds,pending}=irrigationCoverageFacts(b,{includePending:true}),radius=irrigationRadiusFor(b);
  const tier=b.variant===wellUpgrade.variant?wellUpgrade.label:buildingDefs.well.label;
  return [tier===buildingDefs.well.label?'':tier,`覆盖 ${fields} 格农田 / ${beds} 畦（${irrigationReachLabel(radius)}）。${seasonIndex===1?`本季待灌溉 ${pending} 畦`:seasonIndex===0?'春季播种；夏季由农民逐畦灌溉':seasonIndex===2?'秋季收割；灌溉收益已标记在作物批次上':'冬季无灌溉作业'}。
每畦每生长周期最多一次，标准 ${FARM_ACTION_SEC} 秒（随工具缩短并计磨损）；已灌溉作物收获时${irrigationYieldLabel()}。无需固定水井工人。`];
 }
 case 'waterwheel':{
  const {fields,beds,pending}=irrigationCoverageFacts(b,{includePending:true}),radius=WATERWHEEL_RADIUS;
  return ['河岸水车',`覆盖 ${fields} 格农田 / ${beds} 畦（${irrigationReachLabel(radius)}）。${seasonIndex===1?`本季待灌溉 ${pending} 畦`:seasonIndex===0?'春季播种；夏季由农民逐畦灌溉':seasonIndex===2?'秋季收割；灌溉收益已标记在作物批次上':'冬季无灌溉作业'}。
每畦每生长周期最多一次，基础 ${WATERWHEEL_WORK_SECONDS} 秒（随工具缩短并计磨损）；已灌溉作物收获时${irrigationYieldLabel()}。需紧邻实际河岸，无需固定工人。`];
 }
 case 'channel':{
  const comp=typeof channelNetworkComponentAt==='function'?channelNetworkComponentAt(b):null;
  if(!comp)return ['水渠',b.progress<1?'施工中：完工后才成为输水网络节点。':'已停用或未接入网络。'];
  return [comp.supplied?'已接水源':'未接水源',`连通水渠 ${comp.cells.length} 格。${comp.supplied?`农田距有效水渠格曼哈顿距离 ≤${CHANNEL_ACCESS_MANHATTAN} 格可灌溉。`:'需要用四邻水渠格接到有效水井、蓄水井或临河且已启用的河岸水车。'}水渠只提供输水资格，不改变基础工时、磨损或产量倍率。`];
 }
 case 'warehouse':{
  industrialWarehouseNormalize(b);
  const cap=industrialWarehouseCapacity(),stored=industrialWarehouseStoredTotal(b),reserved=industrialWarehouseReservedTotal(b,null);
  const room=Math.max(0,cap-stored-reserved),byRes=industrialWarehouseReservedByKind(b);
  const on=k=>industrialWarehouseAccepts(b,k)?'开':'关';
  const stockLine=k=>`${INDUSTRIAL_WAREHOUSE_KIND_LABELS[k]} ${n(industrialWarehouseStored(b,k))}（在途 ${n(byRes[k]||0)}）`;
  const stopped=INDUSTRIAL_WAREHOUSE_KINDS.filter(k=>!industrialWarehouseAccepts(b,k)).map(k=>INDUSTRIAL_WAREHOUSE_KIND_LABELS[k]);
  return ['',`容量 ${n(stored)} / ${cap} · 在途预留 ${n(reserved)} · 剩余 ${n(room)}${room<=1e-9?'（已满，暂停接收新批次）':''}\n各物资占用：${stockLine('wood')} · ${stockLine('stone')} · ${stockLine('ore')}\n接收开关：木材 ${on('wood')} · 石材 ${on('stone')} · 矿石 ${on('ore')}${stopped.length?`（已停收：${stopped.join('、')}；已有库存仍可取用）`:''}· 关闭只阻止新的入库，已有库存仍可取用`];
 }
 default:return ['',def.desc];
 }
}
function buildingInfo(b,index){
 const def=buildingDefs[b.type],site=b.progress<1,productive=p2.isProductive(b.type),paused=b.active===false;
 const crew=productive&&!site?primaryCrew(b):[],target=b.staffLimit??maxJobs(b);
 let state,detail,meta,progress;
 if(site){
  const {clearing,materials:m}=getSiteWorkState(b,index);
  if(clearing.pending){
   state='等待清障';
   meta=siteClearingText(clearing);
   progress=null;
   detail='占地内的树石全部清完后才能'+(m.ready?'施工。':'运料。');
  }else if(!m.ready){
   state='等待材料';
   progress=m.delivered/m.required;
   meta='木材送达 '+m.delivered+' / '+m.required+' · 在途 '+m.inTransit;
   detail=m.awaitingArrival?'剩余木材已全部在途，等待送达。':'还需派送 '+m.remaining+' 木材。全村库存 '+Math.floor(industrialStockTotal('wood'))+'。';
  }else{
   state='主体施工';
   progress=b.progress;
   meta='主体进度 '+Math.floor(progress*100)+'%';
   detail=def.desc;
  }
 }else{
  const facts=productionFacts(b);
  [state,detail]=buildingDetails(b,facts);
  if(facts){
   if(productive||b.type==='hall')state=facts.label;
   const stop=productionStopText(facts.stop),input=facts.inputs.map(productionInputText).join('；');
   if(stop||input)detail+='\n'+[stop,input].filter(Boolean).join(' · ');
  }
  meta=b.region?'连片 '+b.region.length+' 格 · 生产设置对整片生效':def.w+' × '+def.d+' 格　·　坐标 '+b.x+'，'+b.z;
  if(productive){
   if(!target)state='岗位关闭';
   state ||= !crew.length?'等待派工':crew.some(v=>v.state==='working'&&(!v.post||v.job===b))?'工作中':crew.some(v=>v.state==='toWork'&&(!v.post||v.job===b))?'前往岗位':'已派工';
  }
 }
 if(paused)state=site?'施工暂停':'已暂停';
 if(b.upgradeProgress!=null){
  const upgrade=buildingUpgrade(b);
  state=paused?'改造暂停':b.workers.length?upgrade.workLabel+'中':'等待施工队';
  progress=b.upgradeProgress;
  meta=upgrade.workLabel+' · '+upgrade.duringWork;
 }
 return {state:state||'已建成',site,paused,productive,crew,target,meta,detail,progress};
}
function refreshInspect(b){
 const {state,site,paused,productive,crew,target,meta,detail,progress}=buildingInfo(b);
 $('inspectState').textContent=state;
 $('inspectState').className=site||paused||/^(等待|缺|无|附近无|暂不|岗位关闭)/.test(state)?'pending':'';
 if(b.type==='house')$('inspectTitle').textContent=resolveBuilding(b.type,houseVariant(b)).definition.label;
 if(b.type==='granary')$('inspectTitle').textContent=b.variant===granaryUpgrade.variant?granaryUpgrade.label:buildingDefs.granary.label;
 const upgradeSpec=buildingUpgrades[b.type];
 if(upgradeSpec&&b.variant===upgradeSpec.variant)$('inspectTitle').textContent=upgradeSpec.label;
 if(b.type==='blacksmith')$('inspectTitle').textContent=b.variant===blacksmithUpgrade.variant?blacksmithUpgrade.label:buildingDefs.blacksmith.label;
 if(b.type==='watch')$('inspectTitle').textContent=watchLabelForVariant(b.variant);
 $('inspectMeta').textContent=meta;
 $('inspectTabs').hidden=false;
 p2.refreshWarehouseControls(b);
 const diagnosis=refreshSiteStaff();
 const upgrade=buildingUpgrade(b),upgradeButton=$('upgradeBuilding');
 const hasUpgrade=!!upgrade&&b.upgradeProgress==null;
 $('inspectTabUpgrade').hidden=!hasUpgrade;
 if(hasUpgrade){
  $('upgradeFrom').textContent=$('inspectTitle').textContent;
  $('upgradeTo').textContent=upgrade.label;
  const rows=buildingUpgradeRows(upgrade).map(r=>
   `<li><span>${r.label}</span><b>${r.from}${r.unit?' '+r.unit:''}</b><i aria-hidden="true">→</i><strong>${r.to}${r.unit?' '+r.unit:''}</strong></li>`).join('');
  if($('upgradeRows').innerHTML!==rows)$('upgradeRows').innerHTML=rows;
  $('upgradeDuring').textContent=upgrade.duringWork;
  const missing=Math.max(0,Math.ceil(upgrade.stone-industrialStockTotal('stone')));
  upgradeButton.disabled=paused||missing>0;
  upgradeButton.dataset.ready=upgradeButton.disabled?'0':'1';
  $('upgradeEffect').textContent=`开始${upgrade.workLabel}`;
  $('upgradeCost').textContent=upgrade.stone;
  const readiness=$('upgradeReadiness');
  if(readiness){
   readiness.textContent=paused?'请先启用建筑':missing>0?`石料还差 ${missing}（现有 ${Math.floor(industrialStockTotal('stone')||0)}）`:'材料已齐，可开始改造';
   readiness.dataset.ready=paused||missing>0?'0':'1';
  }
  const hint=diagnosis?.upgrade?.hint||'';
  $('upgradeNote').textContent=hint||`完工后${buildingUpgradeEffect(upgrade)}。`;
  $('upgradeNote').hidden=false;
 }
 $('inspectProgress').hidden=progress==null;
 $('inspectProgressText').hidden=progress==null;
 if(progress!=null){
  $('inspectFill').style.width=progress*100+'%';
  $('inspectProgressText').textContent=Math.floor(progress*100)+'% · '+state;
 }
 $('forestControls').style.display=!site&&b.type==='lumber'?'flex':'none';
 if(!site&&b.type==='lumber')refreshForestInspect(b);
 $('cropControls').style.display=!site&&isField(b)?'flex':'none';
 if(!site&&isField(b))refreshCropInspect(b);
 if(inspectTab==='upgrade'&&!hasUpgrade)setInspectTab('info');
}
