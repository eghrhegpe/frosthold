// Phase C：面向策略实验的内存分支快照。
// 快照契约不是整个 JS 运行时对象图，而是持久化层已定义的「模拟状态」：RNG、建筑、树木、鹿群、
// 资源/批次、村民任务索引、施工进度、事件账本等可由真实存档表达的数据；Three.js 网格、地图格上的
// building 指针、村民的 job/post/lot 对象引用、HUD/页面状态全部是派生表现，由 loadOnce 从状态数据重建。
// 持久化层没有覆盖但会影响下一步模拟的运行时状态（村民位置/路径/任务、工地与批次认领、节流计时器、
// 狼群计时与狼群实体、事件账本游标等）单独放在 snapshot.runtime，恢复时在 loadOnce 之后精确回填。
const GAME_SNAPSHOT_FORMAT='frosthold-snapshot-v1';
const GAME_SNAPSHOT_VERSION=1;

function gameSnapshotClone(value){
 if(value===null||typeof value!=='object')return value;
 if(Array.isArray(value))return value.map(gameSnapshotClone);
 const out={};
 for(const k of Object.keys(value))if(value[k]!==undefined)out[k]=gameSnapshotClone(value[k]);
 return out;
}
function gameSnapshotFreeze(value){
 if(value===null||typeof value!=='object')return value;
 if(Array.isArray(value))for(const v of value)gameSnapshotFreeze(v);
 else for(const k of Object.keys(value))gameSnapshotFreeze(value[k]);
 return Object.freeze(value);
}
function gameSnapshotBuildingRef(b){return b&&Number.isFinite(b.id)?b.id:null}
function gameSnapshotCaptureRuntime(){
 const vIndex=new Map(villagers.map((v,i)=>[v,i]));
 const buildingIds=new Set(buildings.map(b=>Number.isFinite(b.id)?b.id:null));
 const exKeys=new Set(excavations.map(q=>q.key));
 const jobRef=j=>{
  if(!j||typeof j!=='object')return null;
  if(Number.isFinite(j.id)&&buildingIds.has(j.id))return {kind:'building',id:j.id};
  if(j.key!==undefined&&exKeys.has(j.key))return {kind:'excavation',key:j.key};
  if(Number.isFinite(j.x)&&Number.isFinite(j.z)&&roadJobs.includes(j))return {kind:'road',x:j.x,z:j.z};
  return null;
 };
 const lotState=l=>{
  if(!l||typeof l!=='object')return null;
  let storeSet=false,storeNull=false,storeId=null;
  if(l.store===null){storeSet=true;storeNull=true}
  else if(l.store&&typeof l.store==='object'){storeSet=true;storeId=buildingIds.has(l.store.id)?l.store.id:null}
  return {workerIndex:l.worker?vIndex.get(l.worker)??-1:-1,reserved:Number.isFinite(l.reserved)?l.reserved:null,hasReserved:l.reserved!==undefined,storeSet,storeNull,storeId};
 };
 return {
  villagers:villagers.map(v=>({
   x:v.x,z:v.z,tx:v.tx,tz:v.tz,path:Array.isArray(v.path)?v.path.map(p=>({x:p.x,z:p.z,...(Number.isFinite(p.resumeWork)?{resumeWork:p.resumeWork}:{}),...(Number.isFinite(p.resumeBasis)?{resumeBasis:p.resumeBasis}:{})})):[],pathIndex:v.pathIndex??0,
   state:v.state,stride:v.stride??0,phase:v.phase??0,wait:v.wait??0,...(Number.isFinite(v.workCycleBasis)?{workCycleBasis:v.workCycleBasis}:{}),slot:v.slot??-1,colorIndex:v.colorIndex??0,
   carry:v.carry??null,carryAmount:v.carryAmount??0,carryLeather:v.carryLeather??0,
   homeX:v.homeX??0,homeZ:v.homeZ??0,homeHouseKey:v.homeHouseKey??null,readyAt:v.readyAt??0,
   treeId:Number.isInteger(v.treeId)?v.treeId:-1,planting:!!v.planting,bed:v.bed??null,farmAction:v.farmAction??null,cropBatchId:v.cropBatchId??null,
   irrigationSourceId:v.irrigationSourceId??null,irrigationSourceType:v.irrigationSourceType??null,irrigationBaseSeconds:v.irrigationBaseSeconds??null,irrigationEffectiveSeconds:v.irrigationEffectiveSeconds??null,
   checkHarvestAt:v.checkHarvestAt??null,retryAt:v.retryAt??0,routeRetryAt:v.routeRetryAt??0,pickupRetry:v.pickupRetry??0,
   // Only the branch snapshot preserves current deliveries. Cold load still refunds construction cargo.
   ...(Number.isFinite(v.woodSourceStore?.id)?{woodSourceStoreId:v.woodSourceStore.id}:{}),
   ...(Number.isFinite(v.blockedHaulSince)?{blockedHaulSince:v.blockedHaulSince}:{}),
   lastBlockReason:v.lastBlockReason??'',lastClaim:v.lastClaim??null,lastInterrupt:v.lastInterrupt?gameSnapshotClone(v.lastInterrupt):null,
   wandering:!!v.wandering,forage:v.forage&&typeof v.forage==='object'?gameSnapshotClone(v.forage):null,
   job:jobRef(v.job),postId:gameSnapshotBuildingRef(v.post),farmPostId:gameSnapshotBuildingRef(v.farmPost),lotId:v.lot?.id??null,
   people:{age:Number.isFinite(v.age)?v.age:null,ageStage:v.ageStage??null,educated:!!v.educated,enrolled:!!v.enrolled,
    study:Number.isFinite(v.study)?v.study:0,sex:v.sex??null,familyId:Number.isInteger(v.familyId)?v.familyId:null,
    spouseIndex:Number.isInteger(v.spouseIndex)?v.spouseIndex:null,childOf:Number.isInteger(v.childOf)?v.childOf:null,
    familyIndex:Number.isInteger(v.familyIndex)?v.familyIndex:null,familyProfile:v.familyProfile&&typeof v.familyProfile==='object'?gameSnapshotClone(v.familyProfile):null},
  })),
  buildings:buildings.map(b=>({id:Number.isFinite(b.id)?b.id:null,
   workers:(b.workers||[]).map(w=>vIndex.get(w)).filter(i=>i!==undefined),
   deliveryWorkers:(b.deliveryWorkers||[]).map(w=>vIndex.get(w)).filter(i=>i!==undefined),
   worker:b.worker?vIndex.get(b.worker)??-1:-1})),
  roadJobs:roadJobs.map(j=>({x:j.x,z:j.z,worker:j.worker?vIndex.get(j.worker)??-1:-1})),
  lots:groundLots.map(l=>({id:l.id,...lotState(l)})),
  timers:{
   handmillPlan:{nextAt:handmillPlan.nextAt,target:handmillPlan.target,last:handmillPlan.last?gameSnapshotClone(handmillPlan.last):null},
   groundLotSeq:Number.isFinite(groundLotSeq)?groundLotSeq:0,
   economyLedger:ledger.map(s=>({time:s.time,stock:{...s.stock},received:{...s.received},...(s.naturalReceipts?{naturalReceipts:{...s.naturalReceipts}}:{})})),
   peopleStats:{enrolled:peopleStats.enrolled||0,graduated:peopleStats.graduated||0,dropout:peopleStats.dropout||0},
   ybFbWasActive:Object.keys(ybFbWasActive||{}).filter(k=>ybFbWasActive[k]),
   ybFbFired:[...ybFbFired].sort(),
   raidTimer:Number.isFinite(raidTimer)?raidTimer:null,
   raid:raid&&typeof raid==='object'?{x:raid.x,z:raid.z,hp:raid.hp,maxHp:raid.maxHp,nextBolt:raid.nextBolt??null}:null,
   p2DeclineTimer:Number.isFinite(p2DeclineTimer)?p2DeclineTimer:0,
   familySettlerTimer:Number.isFinite(familySettlerTimer)?familySettlerTimer:0,
   lastFarmCapCheck:Number.isFinite(lastFarmCapCheck)?lastFarmCapCheck:-99,
   p2LedgerFoodShort:!!p2LedgerFoodShort,p2LedgerYear,p2LedgerSeason,p2LedgerCold:!!p2LedgerCold,p2LedgerSick:!!p2LedgerSick,
   p2LedgerPopTick:Number.isFinite(p2LedgerPopTick)?p2LedgerPopTick:villagers.length,p2LedgerStepSeen:!!p2LedgerStepSeen,
   ybFbLastYear:Number.isFinite(ybFbLastYear)?ybFbLastYear:year,ybFbLastCheck:Number.isFinite(ybFbLastCheck)?ybFbLastCheck:-1,
   ybFbLastCap:Number.isFinite(ybFbLastCap)?ybFbLastCap:null,
   homeSpotCursor:Number.isFinite(homeSpotCursor)?homeSpotCursor:0,
   nextVillagerSlot:Number.isFinite(_nextVillagerSlot)?_nextVillagerSlot:0,
   spotsVersion:Number.isFinite(_spotsVersion)?_spotsVersion:0,
   lessonPaused:!!lessonPaused,lessonStopAt:lessonStopAt??null,lessonStopped:!!lessonStopped,lessonRecap:!!lessonRecap,
  },
 };
}
function gameSnapshotState(root){
 if(!root||typeof root!=='object'||root.format!==GAME_SNAPSHOT_FORMAT||root.version!==GAME_SNAPSHOT_VERSION||!root.state||typeof root.state!=='object')
  return {ok:false,error:'不是有效的 Frosthold 分支快照',code:'badSnapshot'};
 const w=root.state.world;
 if(!w||typeof w!=='object')return {ok:false,error:'快照缺少世界元数据',code:'badSnapshot'};
 try{const mismatch=worldIdentityMismatch(root.state,WORLD,true);if(mismatch)return mismatch}
 catch(error){return {ok:false,error:String(error.message||error),code:'badSnapshot'}}
 if(!Array.isArray(root.runtime?.villagers)||!root.runtime.timers||typeof root.runtime.timers!=='object')
  return {ok:false,error:'快照缺少运行时状态',code:'badSnapshot'};
 if(!Array.isArray(root.state.buildings)||!root.state.resources||typeof root.state.resources!=='object'||!Number.isFinite(root.state.rngState))
  return {ok:false,error:'快照缺少模拟状态字段',code:'badSnapshot'};
 if(!Number.isInteger(root.state.population)||root.state.population!==root.runtime.villagers.length)
  return {ok:false,error:'快照人口与运行时村民列表不一致',code:'badSnapshot'};
 return {ok:true,state:root.state,runtime:root.runtime};
}
function gameSnapshotCapture(){
 const raw=collectSaveData();
 delete raw.savedAt; // 诊断时间不属于模拟状态，避免同一状态快照因墙钟时间不同而无法比较
 // 统一 loadOnce 会补出的建筑默认字段，保证「捕获 → 恢复 → 再捕获」的结构可直接比较。
 for(const b of raw.buildings||[]){if(b.progress>=1)b.stage='complete';if(b.obstacleIndex===undefined)b.obstacleIndex=0;if(b.obstacles===undefined)b.obstacles=[]}
 const state=gameSnapshotFreeze(gameSnapshotClone(raw));
 const runtime=gameSnapshotFreeze(gameSnapshotClone(gameSnapshotCaptureRuntime()));
 return gameSnapshotFreeze({format:GAME_SNAPSHOT_FORMAT,version:GAME_SNAPSHOT_VERSION,time:state.gameTime,state,runtime});
}
function gameSnapshotApplyRuntime(root,rt){
 const v=list=>list.map(i=>villagers[i]).filter(Boolean);
 // 原生读档恢复有效共享农田计划及刷新游标；分支快照仍以冻结值为最终真源，
 // 包括非农田建筑和兼容旧版快照中的运行时字段。
 // 阶段 2 会做旧版迁移/默认值补齐（如在途木材退款、年度回顾年份补默认）；快照以冻结的 resources 为最终真源。
 const sr=root.state.resources;
 if(sr&&typeof sr==='object'){
  for(const k of Object.keys(resources))if(!Object.prototype.hasOwnProperty.call(sr,k))delete resources[k];
  for(const k of Object.keys(sr))resources[k]=gameSnapshotClone(sr[k]);
 }
 if(Number.isFinite(root.state.cropBatchSeq))cropBatchSeq=root.state.cropBatchSeq;
 if(Number.isFinite(root.state.buildingIdSeq))buildingIdSeq=root.state.buildingIdSeq;
 const sbById=new Map((root.state.buildings||[]).map(b=>[b.id,b]));
 for(const b of buildings){const sb=sbById.get(b.id);if(!sb)continue;
  if(Number.isFinite(sb.staffLimit))b.staffLimit=sb.staffLimit;
  if(Number.isFinite(sb.obstacleIndex))b.obstacleIndex=sb.obstacleIndex;
  // 普通读档只保留剩余障碍。分支快照要恢复完整顺序和游标，并重新绑定真实地块。
  if(Array.isArray(sb.obstacles))b.obstacles=sb.obstacles.map(o=>
   o.kind==='rock'?{...o,t:grid[o.id]}:{...o});
  // 原生读档把施工中的在途木材退款回库存并清零 materialsInTransit（重新派工）；快照必须保留在途批次。
  if(Number.isFinite(sb.materialsInTransit))b.materialsInTransit=sb.materialsInTransit;
  syncSiteStage(b);
 }
 // 1) 建筑上的村民引用（workers / deliveryWorkers）与 excavation.worker 是对象引用，需按快照重建。
 for(const b of buildings){b.workers=[];b.deliveryWorkers=[];if('worker' in b)b.worker=null}
 const bById=new Map(buildings.map(b=>[b.id,b]));
 for(const rb of rt.buildings||[]){
  const b=bById.get(rb.id);if(!b)continue;
  b.workers=v(rb.workers||[]);b.deliveryWorkers=v(rb.deliveryWorkers||[]);
  if(rb.worker>=0&&villagers[rb.worker])b.worker=villagers[rb.worker];
 }
 // 2) 地面批次：loadOnce 只按存档绑定了 mill/dest，worker/reserved/store 与村民 lot 引用在这里回填。
 const lotById=new Map(groundLots.map(l=>[l.id,l]));
 for(const l of groundLots){delete l.worker;delete l.reserved;delete l.store}
 for(const rl of rt.lots||[]){
  const l=lotById.get(rl.id);if(!l)continue;
  if(rl.workerIndex>=0&&villagers[rl.workerIndex]){l.worker=villagers[rl.workerIndex]}
  if(rl.hasReserved&&rl.reserved!==null)l.reserved=rl.reserved;
  if(rl.storeSet){if(rl.storeNull)l.store=null;else if(rl.storeId!==null&&bById.has(rl.storeId))l.store=bById.get(rl.storeId)}
 }
 industrialReservedIndexInvalidate();
 markDispatchDirty('snapshotRuntimeLots.fields');
 // 3) 村民：任务引用 + 任务进度/路径/计时器逐个还原；这些字段不是观察投影，而是下一 tick 的输入。
 for(const q of excavations)q.worker=null;
 for(const rj of rt.roadJobs||[]){const j=roadJobs.find(q=>q.x===rj.x&&q.z===rj.z);if(j)j.worker=rj.worker>=0&&villagers[rj.worker]?villagers[rj.worker]:null}
 if(villagers.length!==rt.villagers.length)throw new Error(`快照村民数量不一致：存档 ${rt.villagers.length}，运行时 ${villagers.length}`);
 rt.villagers.forEach((rv,i)=>{
  const p=villagers[i];
  p.x=rv.x;p.z=rv.z;p.tx=rv.tx;p.tz=rv.tz;p.path=(rv.path||[]).map(t=>({x:t.x,z:t.z,...(Number.isFinite(t.resumeWork)?{resumeWork:t.resumeWork}:{}),...(Number.isFinite(t.resumeBasis)?{resumeBasis:t.resumeBasis}:{})}));p.pathIndex=rv.pathIndex||0;
  p.state=rv.state;p.stride=rv.stride||0;p.phase=rv.phase||0;p.wait=rv.wait||0;if(Number.isFinite(rv.workCycleBasis)&&rv.workCycleBasis>0)p.workCycleBasis=rv.workCycleBasis;else delete p.workCycleBasis;p.slot=rv.slot??-1;p.colorIndex=rv.colorIndex??0;
  p.carry=rv.carry??null;p.carryAmount=rv.carryAmount||0;p.carryLeather=rv.carryLeather||0;
  p.homeX=rv.homeX;p.homeZ=rv.homeZ;p.homeHouseKey=rv.homeHouseKey??null;p.readyAt=rv.readyAt||0;
  p.treeId=Number.isInteger(rv.treeId)?rv.treeId:-1;p.planting=!!rv.planting;p.bed=rv.bed??null;if(rv.farmAction)p.farmAction=rv.farmAction;else delete p.farmAction;if(rv.cropBatchId!=null)p.cropBatchId=rv.cropBatchId;else delete p.cropBatchId;
  if(rv.irrigationSourceId!=null){p.irrigationSourceId=rv.irrigationSourceId;p.irrigationSourceType=rv.irrigationSourceType??null;p.irrigationBaseSeconds=rv.irrigationBaseSeconds??null;p.irrigationEffectiveSeconds=rv.irrigationEffectiveSeconds??null;}else if(typeof clearIrrigationLock==='function')clearIrrigationLock(p);
  if(rv.checkHarvestAt!==null&&rv.checkHarvestAt!==undefined)p.checkHarvestAt=rv.checkHarvestAt;else delete p.checkHarvestAt;
  p.retryAt=rv.retryAt||0;p.routeRetryAt=rv.routeRetryAt||0;p.pickupRetry=rv.pickupRetry||0;p.lastBlockReason=rv.lastBlockReason||'';
  const woodSource=bById.get(rv.woodSourceStoreId);
  if(woodSource?.type==='warehouse')p.woodSourceStore=woodSource;else delete p.woodSourceStore;
  if(Number.isFinite(rv.blockedHaulSince))p.blockedHaulSince=rv.blockedHaulSince;else delete p.blockedHaulSince;
  if(rv.lastClaim===null||rv.lastClaim===undefined)delete p.lastClaim;else p.lastClaim=rv.lastClaim;
  if(rv.lastInterrupt)p.lastInterrupt=gameSnapshotClone(rv.lastInterrupt);else delete p.lastInterrupt;
  p.wandering=!!rv.wandering;p.forage=rv.forage?gameSnapshotClone(rv.forage):null;
  const j=rv.job;
  if(j&&j.kind==='building')p.job=bById.get(j.id)||null;
  else if(j&&j.kind==='excavation')p.job=excavations.find(q=>q.key===j.key)||null;
  else if(j&&j.kind==='road')p.job=roadJobs.find(q=>q.x===j.x&&q.z===j.z)||null;
  else p.job=null;
  if(p.job&&p.job.key!==undefined&&p.job.t)p.job.worker=p;
  if(p.job&&roadJobs.includes(p.job))p.job.worker=p;
  p.post=rv.postId!==null?bById.get(rv.postId)||null:null;
  p.farmPost=rv.farmPostId!==null?bById.get(rv.farmPostId)||null:null;
  p.lot=rv.lotId!==null?lotById.get(rv.lotId)||null:null;
  if(p.lot)p.lot.worker=p;
  const ppl=rv.people||{};
  if(ppl.age!==null&&ppl.age!==undefined)p.age=ppl.age;else delete p.age;
  if(ppl.ageStage!==null&&ppl.ageStage!==undefined)p.ageStage=ppl.ageStage;else delete p.ageStage;
  p.educated=!!ppl.educated;p.enrolled=!!ppl.enrolled;p.study=ppl.study||0;p.sex=ppl.sex??null;
  p.familyId=ppl.familyId??null;p.spouseIndex=ppl.spouseIndex??null;p.childOf=ppl.childOf??null;
  if(ppl.familyIndex!==null&&ppl.familyIndex!==undefined)p.familyIndex=ppl.familyIndex;else delete p.familyIndex;
  if(ppl.familyProfile)p.familyProfile=gameSnapshotClone(ppl.familyProfile);else delete p.familyProfile;
  p.mesh.position.set(p.x,heightAt(p.x,p.z),p.z);
  if(p.cargo)p.cargo.visible=!!(p.carry&&(p.carryAmount>0||p.carryLeather>0));
  syncVillagerInstance(p);commitVillagerInstances();
 });
 markDispatchDirty('snapshotRuntimeLots.worker');
 // 4) 模块级模拟计时器/账本游标/派生缓存。
 const t=rt.timers||{};
 if(t.handmillPlan&&typeof t.handmillPlan==='object'){handmillPlan.nextAt=t.handmillPlan.nextAt;handmillPlan.target=t.handmillPlan.target;handmillPlan.last=t.handmillPlan.last?gameSnapshotClone(t.handmillPlan.last):null}
 if(Number.isFinite(t.groundLotSeq))groundLotSeq=t.groundLotSeq;
 if(Array.isArray(t.economyLedger))ledger.splice(0,ledger.length,...gameSnapshotClone(t.economyLedger));
 if(t.peopleStats&&typeof t.peopleStats==='object'){peopleStats.enrolled=t.peopleStats.enrolled||0;peopleStats.graduated=t.peopleStats.graduated||0;peopleStats.dropout=t.peopleStats.dropout||0}
 if(Array.isArray(t.ybFbWasActive)){for(const k of Object.keys(ybFbWasActive))delete ybFbWasActive[k];for(const k of t.ybFbWasActive)ybFbWasActive[k]=true}
 // Native afterLoad initializes this transient toast-deduplication set; trusted
 // full snapshot restore must recover the actual captured set instead.
 if(Array.isArray(t.ybFbFired)){ybFbFired.clear();for(const k of t.ybFbFired)ybFbFired.add(k)}
 if(Number.isFinite(t.raidTimer))raidTimer=t.raidTimer;
 if(t.raid){if(!raid)spawnRaid();raid.x=t.raid.x;raid.z=t.raid.z;raid.hp=t.raid.hp;raid.maxHp=t.raid.maxHp;if(t.raid.nextBolt!=null)raid.nextBolt=t.raid.nextBolt;else delete raid.nextBolt;raid.mesh.position.set(raid.x,heightAt(raid.x,raid.z),raid.z)}
 else if(raid)clearRaid();
 if(Array.isArray(effects))effects.length=0;
 if(Number.isFinite(t.p2DeclineTimer))p2DeclineTimer=t.p2DeclineTimer;
 if(Number.isFinite(t.familySettlerTimer))familySettlerTimer=t.familySettlerTimer;
 if(Number.isFinite(t.lastFarmCapCheck))lastFarmCapCheck=t.lastFarmCapCheck;
 p2LedgerFoodShort=!!t.p2LedgerFoodShort;if(Number.isFinite(t.p2LedgerYear))p2LedgerYear=t.p2LedgerYear;if(Number.isFinite(t.p2LedgerSeason))p2LedgerSeason=t.p2LedgerSeason;
 p2LedgerCold=!!t.p2LedgerCold;p2LedgerSick=!!t.p2LedgerSick;if(Number.isFinite(t.p2LedgerPopTick))p2LedgerPopTick=t.p2LedgerPopTick;p2LedgerStepSeen=!!t.p2LedgerStepSeen;
 if(Number.isFinite(t.ybFbLastYear))ybFbLastYear=t.ybFbLastYear;if(Number.isFinite(t.ybFbLastCheck))ybFbLastCheck=t.ybFbLastCheck;ybFbLastCap=Number.isFinite(t.ybFbLastCap)?t.ybFbLastCap:null;
 if(Number.isFinite(t.homeSpotCursor))homeSpotCursor=t.homeSpotCursor;
 if(Number.isFinite(t.nextVillagerSlot))_nextVillagerSlot=t.nextVillagerSlot;
 if(Number.isFinite(t.spotsVersion))_spotsVersion=t.spotsVersion;
 _homeSpotsCache=null;_homeSpotsKey='';_freeHomeSpots=null;_freeHomeSpotsKey='';
 lessonPaused=!!t.lessonPaused;lessonStopAt=t.lessonStopAt??null;lessonStopped=!!t.lessonStopped;lessonRecap=!!t.lessonRecap;
 // 5) loadOnce 阶段 3 的 spawnVillager 会消耗 rnd() 初始化外观相位/等待；快照的 RNG 恢复必须以快照值为最终真源。
 seed=root.state.rngState>>>0;
}
function gameSnapshotRestore(snapshot){
 const v=gameSnapshotState(snapshot);
 if(!v.ok)return v;
 const runtimeCount=v.runtime.villagers.length;
 // 同进程回档可能从人口更多的分支回到更少人的分支；loadOnce 只会补齐不会删除，这里先按快照精确裁剪。
 try{while(villagers.length>runtimeCount)removeLastVillager()}catch(e){return {ok:false,error:`快照裁剪村民失败：${e?.message||e}`,code:'restoreFailed'}}
 const beforeLoading=persistenceLoading;
 let ok=false,error=null;
 persistenceLoading=true; // 恢复途中禁止任何 save()/自动存档写入，和原生读档保持同一事务语义
 try{
  ok=loadOnce(gameSnapshotClone(v.state));
  if(!ok)error=persistenceLoadError||'快照恢复失败';
  else if(villagers.length!==runtimeCount)error=`快照恢复后村民数量不一致：期望 ${runtimeCount}，实际 ${villagers.length}`;
  else gameSnapshotApplyRuntime(snapshot,v.runtime);
 }catch(e){error=String(e?.message||e);ok=false}
 finally{persistenceLoading=beforeLoading}
 if(!ok)return {ok:false,error,code:'restoreFailed'};
 persistenceLoadError=null;
 if(typeof closeInspect==='function'&&typeof selected!=='undefined'&&selected)closeInspect();
 if(typeof refreshHUD==='function')refreshHUD();
 if(typeof shadowDirty!=='undefined')shadowDirty=true;
 return {ok:true,result:{time:gameTime}};
}
function gameSnapshotCanonical(value){
 if(value===null||typeof value!=='object')return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(gameSnapshotCanonical).join(',')+']';
 const keys=Object.keys(value).filter(k=>value[k]!==undefined).sort();
 return '{'+keys.map(k=>JSON.stringify(k)+':'+gameSnapshotCanonical(value[k])).join(',')+'}';
}
function gameSnapshotCompare(a,b){
 const va=gameSnapshotState(a),vb=gameSnapshotState(b);
 if(!va.ok||!vb.ok)return {ok:false,equal:false,error:va.error||vb.error};
 // 旧快照可能没有 terrainVersion；恢复路径按 savedTerrainVersion 默认 version 1。
 // 比较时采用同一规范化视图，避免把“旧格式缺省字段”误报为模拟状态差异；显式版本不同仍在 gameSnapshotState 拒绝。
 // 旧快照也可能没有 watchTierVersion：读档会按旧哨塔时代迁移并把当前版本写为 2，
 // 比较时把缺省字段规范到同一写档视图；若建筑 variant 真因迁移变了，仍会如实报差异。
 const comparable=state=>{
  let out=state;
  const w=state?.world;
  if(w&&typeof w==='object'&&!Object.hasOwn(w,'terrainVersion'))out={...out,world:{...w,terrainVersion:savedTerrainVersion(state)}};
  // 旧 F4 快照没有领土列表：读档会恢复为初始中央四块，比较时规范到同一视图。
  if(w&&typeof w==='object'&&savedTerrainVersion(state)===TERRAIN_VERSION_F4&&!Object.hasOwn(w,'territories'))
   out={...out,world:{...w,territories:F4_INITIAL_TERRITORY_COORDS.map(p=>p.slice())}};
  if(out&&typeof out==='object'&&!Object.hasOwn(out,'watchTierVersion'))out={...out,watchTierVersion:2};
  return out;
 };
 const diffs=[];
 const walk=(x,y,path)=>{
  if(diffs.length>=50)return;
  if(x===y)return;
  if(x===null||y===null||typeof x!=='object'||typeof y!=='object'||Array.isArray(x)!==Array.isArray(y)){
   if(gameSnapshotCanonical(x)!==gameSnapshotCanonical(y))diffs.push({path:path||'(root)'});
   return;
  }
  if(Array.isArray(x)){
   if(x.length!==y.length)diffs.push({path:path+'.length'});
   for(let i=0;i<Math.min(x.length,y.length);i++)walk(x[i],y[i],`${path}[${i}]`);
   return;
  }
  const keys=new Set([...Object.keys(x),...Object.keys(y)]);
  for(const k of keys)walk(x[k],y[k],path?`${path}.${k}`:k);
 };
 // 已移除的旧 farmSpeed 缓存字段不再写回；旧快照携带它们时按语义等价比较，兼容历史夹具。
 const comparableRuntime=runtime=>{
  const timers=runtime&&typeof runtime==='object'?runtime.timers:null;
  if(!timers||typeof timers!=='object'||(!Object.hasOwn(timers,'farmSpeedCache')&&!Object.hasOwn(timers,'farmSpeedComputing')))return runtime;
  const clean={...timers};delete clean.farmSpeedCache;delete clean.farmSpeedComputing;
  return {...runtime,timers:clean};
 };
 walk(comparable(va.state),comparable(vb.state),'state');
 walk(comparableRuntime(va.runtime),comparableRuntime(vb.runtime),'runtime');
 return {ok:true,equal:diffs.length===0,differences:diffs};
}
function gameSnapshotDigest(snapshot){
 const v=gameSnapshotState(snapshot);
 if(!v.ok)return null;
 let h=2166136261>>>0;
 const s=gameSnapshotCanonical({state:v.state,runtime:v.runtime});
 for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)>>>0}
 return h.toString(16).padStart(8,'0');
}
const GameSnapshot=Object.freeze({
 format:GAME_SNAPSHOT_FORMAT,version:GAME_SNAPSHOT_VERSION,
 capture:gameSnapshotCapture,restore:gameSnapshotRestore,compare:gameSnapshotCompare,digest:gameSnapshotDigest
});
globalThis.GameSnapshot=GameSnapshot;
