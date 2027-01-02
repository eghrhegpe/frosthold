// Each batch has one owner at most. Only arrival at the depot credits inventory.
const groundLots=[],dropMeshes={};let groundLotSeq=0;function groundLotId(){return ++groundLotSeq}
// 地面批次生命周期只读契约（阶段 1，详见 docs/lot-lifecycle-contract.md）：
// 每个 groundLots 成员只处于 waitingPickup / toPickup / carrying 之一。
// 入库(delivered)不是活批次状态：finishLot 记入目标后同步减少 amount 或移除批次。
const LOT_LIFECYCLE_STAGES=Object.freeze(['waitingPickup','toPickup','carrying']);
function lotLifecycleStage(l){
 if(!l)return null;
 if(l.worker?.carry)return 'carrying';
 if(l.worker)return 'toPickup';
 return 'waitingPickup';
}
function lotLifecycleSummary(lots=groundLots){
 const bucket=()=>({lots:0,amount:0});
 const out={pending:bucket(),waitingPickup:bucket(),toPickup:bucket(),carrying:bucket()};
 for(const l of lots||[]){
  if(!l)continue;
  const stage=lotLifecycleStage(l),amount=Number(l.amount)||0;
  out.pending.lots++;out.pending.amount+=amount;
  out[stage].lots++;out[stage].amount+=amount;
 }
 return out;
}
// Grain inside mills or in transit to them still occupies storage capacity; a mill
// buffer is not extra storage. Counting it leaves room for the mill's food output.
function millGrainTotalScan(){
 let total=0;
 for(const b of buildings)if(b.type==='mill')total+=b.millGrain||0;
 for(const l of groundLots)if(l.mill)total+=l.amount||0;
 return total;
}
function millGrainTotal(){
 return memoDispatchRead('millGrainTotal:v1',millGrainTotalScan);
}
function dropShape(kind){
 return kind==='wood'||kind==='firewood'?'wood':kind==='food'||kind==='flour'||kind==='hunter'||kind==='rawGrain'?'food':'stone';
}
function syncDrops(){
 const counts={wood:0,food:0,stone:0},levels=new Map();
 for(const l of groundLots)if(!l.worker?.carry)counts[dropShape(l.kind)]++;
 for(const key in counts){
  let mesh=dropMeshes[key];
  if(counts[key]>(mesh?.instanceMatrix.count||0)){
   if(mesh){world.remove(mesh);mesh.dispose()}
   mesh=dropMeshes[key]=new THREE.InstancedMesh(stockInst[key].geometry,stockInst[key].material,Math.max(32,counts[key]*2));
   mesh.frustumCulled=false;world.add(mesh);
  }
  if(mesh){mesh.count=0;mesh.instanceMatrix.needsUpdate=true}
 }
 for(const l of groundLots){
  if(l.worker?.carry)continue;
  const mesh=dropMeshes[dropShape(l.kind)],key=l.x+','+l.z,n=levels.get(key)||0;
  levels.set(key,n+1);
  dummy.position.set(l.x,heightAt(l.x,l.z)+(isField(cellAt(l.x,l.z)?.build)?fieldSurface.top:0)+.15+n*.26,l.z);
  dummy.rotation.set(0,0,dropShape(l.kind)==='wood'?Math.PI/2:0);
  dummy.scale.set(1,.84,1);dummy.updateMatrix();
  mesh.setMatrixAt(mesh.count++,dummy.matrix);
 }
}
function fieldLots(b){
 return groundLots.filter(l=>l.fx===b.x&&l.fz===b.z&&l.source===b.type);
}
function fieldHaulStatus(plots){
 const waiting=plots.flatMap(fieldLots).filter(l=>l.foodKind&&!l.worker?.carry);
 const total=waiting.reduce((sum,l)=>sum+l.amount,0).toFixed(1);
 const unassigned=waiting.filter(l=>!l.worker);
 if(!unassigned.length)return total;
 return total+(unassigned.some(hasRoom)?' · 等待搬运':' · 可用仓容不足');
}
function leaveLot(v){
 if(!v.lot)return;
 industrialReservedIndexRemoveLot(v.lot);
 delete v.blockedHaulSince;
 delete v.lot.worker;
 delete v.lot.store;
 delete v.lot.reserved;
 markDispatchDirty('leaveLot');
 v.lot=null;
 syncDrops();
}
function collectLot(v){
 const l=v.lot;
 if(gameTime-l.since<.75)return;
 v.carry=l.kind;v.carryAmount=l.amount;v.carryLeather=l.leather||0;
 // foodLotBacklog 的“已抱起”判定读取 v.carry；在缓存作用域内必须使旧 backlog 失效。
 markDispatchDirty('collectLot.carry');
 v.cargo.visible=true;
 v.cargo.children.forEach((o,i)=>o.visible=i===['wood','food','stone'].indexOf(dropShape(l.kind)));
 syncDrops();
 sendVillager(v,1.8,1.8,'return',villagerUsesCart(v)?v.job:null);
}
function finishLot(v){
 markDispatchDirty('finishLot');
 const l=v.lot;
 // 建筑主原料缓存：送货批次抵达后存入建筑内部，不经过全村库存二次入库。
 if(l.dest){
  const dest=l.dest;
  // 交付前再次校验目标仍存在、类型/槽位能接收该物资，且 destKey 与批次物资一致。
  if(dest&&buildingAcceptsInput(dest,l.kind)&&(!l.destKey||l.destKey===l.kind)){
   ensureBuildingInputs(dest);
   dest.inputs[l.kind]=(Number(dest.inputs[l.kind])||0)+l.amount;
   groundLots.splice(groundLots.indexOf(l),1);leaveLot(v);return;
  }
  // 目标建筑被拆除/不存在/类型不再匹配：批次退回全村库存，不制造也不吞掉物资。
  // 先解除失效目标引用，否则部分退回的剩余批次仍会被当作“送往旧目标”，无法重新认领。
  delete l.dest;delete l.destKey;
  const key=l.kind==='hunter'?'food':l.kind==='tool'?'tools':l.kind;
  if(key==='flour'){
   // 与普通面粉入库同口径：排除自身容量预留、按可用仓容部分入库；放不下的留在原地等待再次搬运。
   const gain=p2.flour.add(Math.min(l.amount,l.reserved??l.amount),l.store,l);
   l.amount=Math.max(0,l.amount-gain);
   if(l.amount<1e-8){groundLots.splice(groundLots.indexOf(l),1);leaveLot(v);return}
   leaveLot(v);return;
  }
  resources[key]=(Number(resources[key])||0)+l.amount;
  groundLots.splice(groundLots.indexOf(l),1);leaveLot(v);return;
 }
 if(l.mill){
  if(!l.mill.removed)l.mill.millGrain=(l.mill.millGrain||0)+l.amount;
  if(!l.mill.removed){groundLots.splice(groundLots.indexOf(l),1);leaveLot(v);return}
  delete l.mill;
  industrialReservedIndexRemoveLot(l);
  delete l.store;
 }
 // 工业堆场入库：已绑定且仍存在的仓库是物理目的地；按共享容量与在途预留部分/全部入库。
 if(industrialWarehouseSlots(l.kind)&&l.store){
  const destStore=l.store&&l.store.type==='warehouse'&&industrialWarehouses().includes(l.store)?l.store:null;
  if(destStore){
   const reserved=Math.max(0,Number(l.reserved)||0);
   const room=industrialWarehouseRoom(destStore,l.kind,l,{respectAccept:false,ignoreActive:true});
   const accepts=industrialWarehouseAccepts(destStore,l.kind);
   // 关闭接收开关时，已在途并已预留的批次仍按原预留入库；未预留的不再进入。
   const allowed=accepts?room:Math.min(room,reserved);
   const gain=Math.min(l.amount,Math.max(0,allowed));
   if(gain>1e-8){
    industrialWarehouseAdd(destStore,l.kind,gain);
    deliveries[l.kind]=(deliveries[l.kind]||0)+gain;
    if(lesson)lessonReceipt(l,gain);
   }
   v.carryLeather=0;
   l.amount=Math.max(0,l.amount-gain);
   if(l.amount<1e-8)groundLots.splice(groundLots.indexOf(l),1);
   leaveLot(v);
   return;
  }
  // 仓库已拆除/未完工：解除失效绑定，退回中央堆场或重新选择其他仓库。
  industrialReservedIndexRemoveLot(l);
  delete l.store;
  delete l.reserved;
 }
 const key=l.kind==='hunter'?'food':l.kind==='tool'?'tools':l.kind;
 let gain=l.amount;
 if(key==='food'){
  gain=p2.food.add(l.foodKind,Math.min(gain,l.reserved??gain),l.store,l);
  deliveries.food=(deliveries.food||0)+gain;
  // Attribute only the edible amount actually deposited, never a drop, reservation or transfer.
  if(gain>0&&(l.source==='gather'||l.source==='fisher')){
   const bucket=ledger.at(-1)?.naturalReceipts;if(bucket)bucket[l.source]+=gain;
  }
 }
 else if(key==='flour'){
  gain=p2.flour.add(Math.min(gain,l.reserved??gain),l.store,l);
  deliveries.flour=(deliveries.flour||0)+gain;
 }
 else if(key==='rawGrain'){
  // 原粮可直接食用：收获入库直接进即食 grain 账本，不再有独立 rawGrain 库存。
  gain=p2.food.add('grain',Math.min(gain,l.reserved??gain),l.store,l);
  // 交付账本各键必须可加总（不变量：结算量=各键增量之和）；原粮记 rawGrain，不再同时记 food。
  deliveries.rawGrain=(deliveries.rawGrain||0)+gain;
 }
 else{
  if(key==='tools')gain=Math.min(gain,Math.max(0,p2ToolCap()-resources.tools));
  resources[key]+=gain;
  deliveries[key]=(deliveries[key]||0)+gain;
 }
 if(lesson)lessonReceipt(l,gain);
 // 狩猎批次整批交付：只有肉类全部入库的同一笔结算才发皮革；异常部分入库时皮革留在批次里下次结清。
 if(l.leather&&(l.kind!=='hunter'||l.amount-gain<1e-8)){
  resources.leather+=l.leather;deliveries.leather+=l.leather;l.leather=0;
 }
 v.carryLeather=0;
 l.amount-=gain;
 if(l.amount<1e-8)groundLots.splice(groundLots.indexOf(l),1);
 leaveLot(v);
}
function pickupRoute(v,l){
 const x=Math.floor(l.x+HALF_W),z=Math.floor(l.z+HALF_H);
 if(!walkable(x,z))return null;
 const path=findPath(v.x,v.z,l.x,l.z);
 if(!path.length)return null;
 path.push({x:l.x,z:l.z});
 return {x:l.x,z:l.z,path};
}
function reservedFoodScan(store,except){
 return groundLots.reduce((sum,l)=>sum+(l!==except&&l.worker&&!l.mill&&l.foodKind&&(store===undefined||l.store===store)?l.reserved||0:0),0);
}
const RESERVED_FOOD_AGGREGATE_KEY='reservedFoodAggregate:v1';
function reservedFoodMatchesStore(l,store){
 return store===undefined||l.store===store;
}
function reservedFoodCounts(l){
 return !!(l.worker&&!l.mill&&l.foodKind);
}
function buildReservedFoodAggregate(){
 // 保持原实现的 groundLots 顺序和逐项浮点累加；Map 分桶也按同一顺序更新。
 // 工业在途预留由工业仓写点增量维护的持久聚合索引提供，不再随食物缓存重建。
 let total=0;
 const byStore=new Map();
 for(const l of groundLots){
  if(!reservedFoodCounts(l))continue;
  const value=l.reserved||0;
  total+=value;
  byStore.set(l.store,(byStore.get(l.store)||0)+value);
 }
 return {total,byStore};
}
function reservedFoodAggregate(){
 return memoDispatchRead(RESERVED_FOOD_AGGREGATE_KEY,buildReservedFoodAggregate);
}
function reservedFood(store,except){
 // 无 tick/单次只读缓存作用域，或测试显式关闭缓存时，保留原线性扫描。
 if(_dispatchCacheDisabled||!_dispatchReadCache)return reservedFoodScan(store,except);
 const aggregate=reservedFoodAggregate();
 let sum=store===undefined?aggregate.total:(aggregate.byStore.get(store)||0);
 if(except&&reservedFoodCounts(except)&&reservedFoodMatchesStore(except,store))sum-=except.reserved||0;
 return sum;
}
// Candidate selection is synchronous and read-only. Keep the global room
// shared only within this query; reservations and deliveries always read anew.
function storageLotEligibility(lot){
 const min=lotDeliveryNeed(lot)-1e-6;
 let globalRoom;
 const roomForQuery=()=>globalRoom??=storageGlobalRoomForLot(lot);
 return store=>storageRoom(store,lot,roomForQuery)>=min;
}
function storageCanStoreLotScan(lot){
 return [null,...granariesScan()].some(storageLotEligibility(lot));
}
function storageCanStoreLot(lot){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return storageCanStoreLotScan(lot);
 const key='storageCanStoreLot:'+dispatchArrayId(lot);
 return memoDispatchRead(key,()=>storageCanStoreLotScan(lot));
}
function hasRoomScan(l){
 if(l.dest&&!l.dest.removed&&l.dest.progress>=1&&l.dest.active!==false)return true;
 if(l.mill&&!l.mill.removed&&l.mill.active!==false)return true;
 if(l.mill)markDispatchDirty('hasRoom.clearMill');
 delete l.mill;
 if(l.foodKind)return storageCanStoreLot(l);
 return l.kind!=='tool'||resources.tools<p2ToolCap();
}
function hasRoom(l){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return hasRoomScan(l);
 const key='hasRoom:'+dispatchArrayId(l);
 return memoDispatchRead(key,()=>hasRoomScan(l));
}
// 食物交付可行性依赖批次位置、仓储/预留与工位占用；同一 dispatch 读作用域内复用结果。
// 认领/容量写入经 markDispatchDirty 清空缓存；到达/派工/释放/拓扑变化不写批次或仓容，
// 但会改变 workSpots（例如 toSite/toSupply 到达或修路），因此键里带工位状态纪元。
// reserveLot 仍做最终实时校验，缓存只用于提前排除明显不可交付的候选。
function foodPickupApproachAvailable(l){
 return memoDispatchRead('foodPickupApproach:'+l.id+':'+workStationStateEpoch,()=>!!stockpileApproach({x:l.x,z:l.z,lot:l}));
}
let reserveLotFoodPending=false;
function reserveFoodStore(l,store){
 industrialReservedIndexRemoveLot(l);
 l.store=store;
 l.reserved=Math.min(l.amount,storageRoom(store,l));
 industrialReservedIndexAddLot(l);
 // 赋值后必须使旧代失效，避免后续查询读到旧 store/reserved。
 markDispatchDirty('reserveFoodStore');
 // R5b：仓容只减不增；若任一共享板上剩余食物批次仍有足够仓容余量，
 // 则无需整表重建；否则删除失效板，下一查询走原完整扫描。
 // reserveLot 认领在设置 l.worker 后才让预留计入聚合，届时在设置 worker 后再复核。
 if(!reserveLotFoodPending)pickupBoardsAfterCapacityChange();
}
// R5b：共享认领板的容量余量复核。条件保守：至少一座仓（含中央堆场）的
// 本地余量 >= 板上最大单批需求，且每个食物批次的全局余量 >= 各自需求。
// 满足时板上所有未认领食物批次仍可入库；不满足则丢板重建，保持原语义。
function pickupBoardStillEligible(board){
 let maxNeed=0,foodLots=0;
 for(const l of board){
  if(!l||!l.foodKind)continue;
  foodLots++;
  const need=lotDeliveryNeed(l);
  if(need>maxNeed)maxNeed=need;
  if(storageGlobalRoomForLot(l)<need-1e-6)return false;
 }
 if(!foodLots)return true;
 if(!(maxNeed>0))return true;
 if(storageLocalRoom(null,null)>=maxNeed-1e-6)return true;
 for(const store of granariesScan()){
  if(store.active===false)continue;
  if(storageLocalRoom(store,null)>=maxNeed-1e-6)return true;
 }
 return false;
}
function pickupBoardsAfterCapacityChange(){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return;
 for(const key of Array.from(_dispatchReadCache.keys())){
  if(!String(key).startsWith('pickupEligible:'))continue;
  const board=_dispatchReadCache.get(key);
  if(!Array.isArray(board)||!pickupBoardStillEligible(board))_dispatchReadCache.delete(key);
 }
}
function pickupBoardsRemoveLot(l){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return;
 for(const key of Array.from(_dispatchReadCache.keys())){
  if(!String(key).startsWith('pickupEligible:'))continue;
  const board=_dispatchReadCache.get(key);
  if(!Array.isArray(board)||!board.includes(l))continue;
  const meta=_pickupBoardMeta.get(board);
  const next=board.filter(x=>x!==l);
  _dispatchReadCache.set(key,next);
  if(meta)_pickupBoardMeta.set(next,meta);
 }
}
function foodDeliveryApproach(v){
 if(v.lot?.dest){
  const dest=v.lot.dest;
  if(!dest.removed&&dest.progress>=1&&dest.active!==false)return buildingApproach(dest,v,'input');
  delete v.lot.dest;
 }
 if(v.lot?.mill){
  const mill=v.lot.mill;
  if(!mill.removed&&mill.active!==false)return buildingApproach(mill,v,'input');
  markDispatchDirty('foodDeliveryApproach.clearMill');
  delete v.lot.mill;
 }
 const current=stockpileApproach(v);
 if(v.lot && !v.lot.foodKind && industrialWarehouseSlots(v.lot.kind)){
  if(current){
   const nextStore=current.store??null;
   const cur=v.lot.store===undefined?undefined:v.lot.store;
   if(cur!==nextStore||cur===undefined)industrialBindDestination(v.lot,nextStore);
   return current;
  }
  const next=stockpileApproach(v,true);
  if(next)industrialBindDestination(v.lot,next.store??null);
  return next;
 }
 if(!v.lot?.foodKind)return current;
 if(current){
  if(v.lot.store===undefined)reserveFoodStore(v.lot,current.store??null);
  return current;
 }
 const next=stockpileApproach(v,true);
 if(next)reserveFoodStore(v.lot,next.store??null);
 return next;
}
function reserveLot(v,l,path){
 markDispatchDirty('reserveLot');
 if(l.dest){
  const destination=buildingApproach(l.dest,v,'input');
  if(!destination)return false;
  if(!sendVillager(v,l.x,l.z,'toPickup',null,path))return false;
  v.lot=l;l.worker=v;
  markDispatchDirty('reserveLot.worker');
  pickupBoardsRemoveLot(l);
  return true;
 }
 if(l.mill){
  if(!sendVillager(v,l.x,l.z,'toPickup',null,path))return false;
  v.lot=l;l.worker=v;
  markDispatchDirty('reserveLot.worker');
  pickupBoardsRemoveLot(l);
  return true;
 }
 if(l.foodKind){
  const destination=stockpileApproach({x:l.x,z:l.z,lot:l});
  if(!destination)return false;
  if(!sendVillager(v,l.x,l.z,'toPickup',null,path))return false;
  reserveLotFoodPending=true;
  try{reserveFoodStore(l,destination.store??null);}finally{reserveLotFoodPending=false;}
  v.lot=l;l.worker=v;
  markDispatchDirty('reserveLot.worker');
  pickupBoardsRemoveLot(l);
  pickupBoardsAfterCapacityChange();
  return true;
 }
 if(industrialWarehouseSlots(l.kind)){
  const destination=stockpileApproach({x:l.x,z:l.z,lot:l});
  if(!destination)return false;
  if(!sendVillager(v,l.x,l.z,'toPickup',null,path))return false;
  industrialBindDestination(l,destination.store??null);
  v.lot=l;l.worker=v;
  markDispatchDirty('reserveLot.worker');
  pickupBoardsRemoveLot(l);
  return true;
 }
 if(!sendVillager(v,l.x,l.z,'toPickup',null,path))return false;
 v.lot=l;l.worker=v;
 markDispatchDirty('reserveLot.worker');
 pickupBoardsRemoveLot(l);
 return true;
}
function activeHaulers(){return villagers.filter(v=>v.lot).length}
const PICKUP_URGENT_DELAY=6,PICKUP_BACKLOG_DELAY=.75,PICKUP_BACKLOG_LOTS=4;
function foodLotBacklogScan(){
 let n=0;
 for(const l of groundLots)if((l.kind==='food'||l.kind==='flour'||l.kind==='hunter'||l.kind==='rawGrain')&&!l.worker?.carry)n++;
 return n;
}
function foodLotBacklog(){
 return memoDispatchRead('foodLotBacklog:v1',foodLotBacklogScan);
}
function pickupQueueScan(lots){
 // 抢收/搬运排序对所有场景统一：成品口粮批次优先于其它地面货（原先只有五年挑战这么排）。
 return [...lots].sort((a,b)=>Number(b.kind==='food')-Number(a.kind==='food'));
}
function pickupQueue(lots){
 if(_dispatchCacheDisabled||!_dispatchReadCache)return pickupQueueScan(lots);
 return memoDispatchRead('pickupQueue:'+dispatchArrayId(lots),()=>pickupQueueScan(lots));
}
function pickupEligibleLotsScan(lots,urgent,foodOnly){
 // 与 offerPickupScan 的公共过滤同序：食物类型、已认领、紧急延迟、仓容。
 // tried 是同一居民本轮的局部集合，不能进共享板；路径/认领仍逐居民执行。
 const delay=urgent&&resources.autoFarm&&foodLotBacklog()>=PICKUP_BACKLOG_LOTS?PICKUP_BACKLOG_DELAY:PICKUP_URGENT_DELAY;
 const queue=pickupQueue(lots);
 const out=[];
 for(const l of queue){
  if(foodOnly&&!l.foodKind)continue;
  if(l.worker)continue;
  if(urgent&&gameTime-l.since<delay)continue;
  if(!hasRoom(l))continue;
  out.push(l);
 }
 return out;
}
function pickupEligibleLots(lots,urgent,foodOnly){
 if(!Array.isArray(lots)||!lots.length)return [];
 const key='pickupEligible:'+dispatchArrayId(lots)+':'+(urgent?1:0)+':'+(foodOnly?1:0);
 return memoDispatchRead(key,()=>{
  const out=pickupEligibleLotsScan(lots,urgent,foodOnly);
  if(_dispatchReadCache&&!_dispatchCacheDisabled)_pickupBoardMeta.set(out,{lots,urgent,foodOnly});
  return out;
 });
}
function offerPickupScan(v,lots,tried,urgent,foodOnly=false){
 if(!lots.length||gameTime<(v.pickupRetry||0))return false;
 if(p2.idleTaskFacts?.isDisabled?.()){
  // Under automatic field scheduling, a glut of grain lots shortens the normal 6 s pickup grace
  // so idle hands haul the backlog before taking more field tasks.
  const delay=urgent&&resources.autoFarm&&foodLotBacklog()>=PICKUP_BACKLOG_LOTS?PICKUP_BACKLOG_DELAY:PICKUP_URGENT_DELAY;
  const queue=pickupQueue(lots);
  for(const l of queue){
   if(foodOnly&&!l.foodKind)continue;
   if(l.worker||tried.has(l)||urgent&&gameTime-l.since<delay)continue;
   tried.add(l);
   if(!hasRoom(l))continue;
   // Food lots with no deliverable stockpile slot fail in reserveLot after A* already ran.
   // Check the same destination condition first so dead-end guesses never enter findPath.
   if(l.foodKind&&!l.dest&&!l.mill&&!foodPickupApproachAvailable(l))continue;
   const ap=pickupRoute(v,l);
   if(ap&&reserveLot(v,l,ap.path))return true;
  }
  if(!urgent&&!foodOnly)v.pickupRetry=gameTime+1;
  return false;
 }
 const eligible=pickupEligibleLots(lots,urgent,foodOnly);
 if(!eligible.length)idleTaskFactStats.pickupEmptyScans++;
 for(const l of eligible){
  // 共享板只反映构建时状态；同一 dispatch tick 内前一个居民可能已经认领。
  if(l.worker||tried.has(l))continue;
  tried.add(l);
  // Match reserveLot's food destination gate before paying for A*.
  if(l.foodKind&&!l.dest&&!l.mill&&!foodPickupApproachAvailable(l))continue;
  const ap=pickupRoute(v,l);
  if(ap&&reserveLot(v,l,ap.path))return true;
 }
 if(!urgent&&!foodOnly){
  v.pickupRetry=gameTime+1;
  if(!eligible.length)idleTaskFactStats.pickupEmptyRetry++;
 }
 return false;
}
// 候选板只共享稳定排序、backlog 与按批次缓存的容量结果；tried/retry/urgent/foodOnly
// 以及每个居民的 route/reserve 仍在 offerPickupScan 内按原顺序执行。
function offerPickup(v,lots,tried,urgent,foodOnly=false){
 return offerPickupScan(v,lots,tried,urgent,foodOnly);
}
function dropGoods(v,b,kind,amount,leather=0,clearing=false,keepWorker=false,foodKind=null){
 markDispatchDirty('dropGoods');
 const l={id:groundLotId(),fx:b?.x,fz:b?.z,source:clearing?'clearing':b?.type||'quarry',x:v.x,z:v.z,amount,kind,leather,since:gameTime};
 if(kind==='food')l.foodKind=foodKind||p2.food.kindFor(v);
 if(kind==='flour')l.foodKind='flour';
 if(kind==='rawGrain'){
  l.foodKind='grain';
  if(lesson&&isField(b))lessonAdd('raw',amount);
 }
 if(kind==='hunter')l.foodKind='protein';
 groundLots.push(l);
 if(clearing){clearDropFootprint(true);return}
 // A drop point can land on a building/field tile that later became unwalkable;
 // relocate it before anyone tries (and fails) to path to the lot.
 clearDropFootprint();
 syncDrops();
 if(keepWorker)return;
 releaseVillager(v);
 if(hasRoom(l)&&(!workOptions.haul||!villagers.some(w=>w!==v&&readyWorker(w)&&w.state==='idle')))
  reserveLot(v,l,[{x:l.x,z:l.z}]);
}
// Construction may absorb a former pickup tile. Move its staging point to
// the nearest free edge, including the recovery point of an in-flight lot.
function clearDropFootprint(changed=false){
 for(const l of groundLots){
  const x=Math.floor(l.x+HALF_W),z=Math.floor(l.z+HALF_H);
  if(walkable(x,z))continue;
  const spot=nearestWalkableCell(x,z);
  if(!spot)continue;
  l.x=spot.x-HALF_W+.5;l.z=spot.z-HALF_H+.5;
  if(l.worker?.state==='toPickup')l.worker.path=[];
  changed=true;
 }
 if(changed)syncDrops();
}
