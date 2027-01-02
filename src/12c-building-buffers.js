// ===== 建筑本地缓存（输入批缓存 + 成品等待搬运上限） =====
// 原则：缓存不是虚空仓库。输入原料先从全村实体库存扣出，再由村民以实体批次
// 送到建筑内部；建筑只有本地原料够一批时才开岗。原料不足时由空闲/顺路村民补料，
// 成品暂存达到上限就停产，等搬运工腾位。面粉仍计入真实仓容，木材/矿石/皮革仍从
// 全村库存扣除，任何时刻都不能凭空多出一份物资。
//
// 主原料之外的燃料/辅料也可作为第二类输入缓存：面包房木柴、铁匠铺木材。
// 它们和主原料一样先扣全村库存、经村民在途送达，拆除时一并退回。
// 水磨的 grain 仍走原有 millGrain 字段。
const BUILDING_BUFFERS = {
  mill:       { key: 'grain',    batch: 6, capacity: 12, outputWait: 2, label: '原粮' },
  bakery:     { key: 'flour',    batch: 2, capacity: 8,  outputWait: 2, label: '面粉',
                fuel: { key: 'firewood', batch: 2, capacity: 4, need: 1, label: '木柴' } },
  blacksmith: { key: 'ore',      batch: 2, capacity: 8,  outputWait: 2, label: '铁矿石',
                fuel: { key: 'wood',   batch: 1, capacity: 2, need: 1, label: '木材' } },
  tailor:     { key: 'leather',  batch: 2, capacity: 4,  outputWait: 2, label: '皮革' },
  woodcutter: { key: 'wood',     batch: 1, capacity: 6,  outputWait: 2, label: '木材' },
  gather:     { outputWait: 2 },
  hunter:     { outputWait: 2 },
  mine:       { outputWait: 2 },
  stonePit:   { outputWait: 2 },
  hall:       { outputWait: 2 },
};
p2.buildingBuffers = BUILDING_BUFFERS;
// 只读派工/补料投影缓存：生命周期是整个 stepVillagers tick（或单次只读调用），
// 任何资源/批次/建筑输入/岗位写入都通过 markDispatchDirty() 立即清空；不落盘。
// 调用方不得修改缓存返回的数组/对象。
let _dispatchReadCache = null;
let _dispatchCacheDisabled = false;
let _dispatchCacheStats = null;
function resetDispatchCacheStats() {
  _dispatchCacheStats = {dirtyCalls:0, dirtyBySource:{}, dirtyActiveCalls:0, clearsBySource:{},
    memoHits:0, memoMisses:0, memoHitByKey:{}, memoMissByKey:{}, tickCaches:0};
  return _dispatchCacheStats;
}
function bumpStat(map, key) { map[key] = (map[key] || 0) + 1; }
function setDispatchCacheDisabled(disabled) {
  _dispatchCacheDisabled = !!disabled;
  if (_dispatchCacheDisabled) {
    _dispatchReadCache = null; _dispatchForestWorkCache = null;
    resetYieldWalkerBuckets(); resetSpatialBuckets();
  }
}
let _dispatchArraySeq = 0;
const _dispatchArrayIds = new WeakMap();
function dispatchArrayId(arr) {
  let id = _dispatchArrayIds.get(arr);
  if (!id) { id = ++_dispatchArraySeq; _dispatchArrayIds.set(arr, id); }
  return id;
}
function withDispatchReadCache(fn) {
  if (_dispatchReadCache || _dispatchCacheDisabled) return fn();
  _dispatchReadCache = new Map();
  try { return fn(); } finally { _dispatchReadCache = null; }
}
let _dispatchForestWorkCache = null;
let _yieldBucketArray = null;
let _yieldBucketUsedKeys = [];
let _yieldBucketStride = 0;
let _yieldWalkersActive = false;
let _yieldWalkerGen = 0;
let _spatialBucketArray = null;
let _spatialBucketUsedKeys = [];
let _spatialBucketStride = 0;
let _spatialBucketsActive = false;
function invalidateDispatchForestWork() { _dispatchForestWorkCache = null; }
function yieldEligibleState(st) {
  return st === 'toWork' || st === 'return' || st === 'toSupply' || st === 'toSite' || st === 'toBuild' || st === 'toRock' || st === 'toRoad';
}
function yieldBucketKey(v) {
  return (Math.floor(v.x + HALF_W) + 1) + (Math.floor(v.z + HALF_H) + 1) * _yieldBucketStride;
}
function addYieldWalkerToBucket(v) {
  const key = yieldBucketKey(v);
  let arr = _yieldBucketArray[key];
  if (!arr) { arr = []; _yieldBucketArray[key] = arr; _yieldBucketUsedKeys.push(key); }
  arr.push(v); v._yieldBucketKey = key;
}
function resetYieldWalkerBuckets() {
  if (_yieldBucketArray) for (const key of _yieldBucketUsedKeys) _yieldBucketArray[key] = null;
  _yieldBucketUsedKeys.length = 0; _yieldWalkersActive = false;
}
function noteYieldWalker(v) {
  if (_dispatchCacheDisabled || !_yieldWalkersActive || !v.path?.length || v._yieldWalkerGen === _yieldWalkerGen || !yieldEligibleState(v.state)) return;
  v._yieldWalkerGen = _yieldWalkerGen; addYieldWalkerToBucket(v);
}
function updateYieldWalkerBucket(v) {
  if (_dispatchCacheDisabled || !_yieldWalkersActive || v._yieldWalkerGen !== _yieldWalkerGen) return;
  const key = yieldBucketKey(v);
  if (key === v._yieldBucketKey) return;
  addYieldWalkerToBucket(v);
}
function villagerBucketKey(v) {
  return (Math.floor(v.x + HALF_W) + 1) + (Math.floor(v.z + HALF_H) + 1) * _spatialBucketStride;
}
function addVillagerToBucket(v) {
  const key = villagerBucketKey(v);
  let arr = _spatialBucketArray[key];
  if (!arr) { arr = []; _spatialBucketArray[key] = arr; _spatialBucketUsedKeys.push(key); }
  arr.push(v); v._spatialBucketKey = key;
}
function ensureSpatialBuckets() {
  if (_dispatchCacheDisabled || _spatialBucketsActive) return;
  if (!_spatialBucketArray) _spatialBucketArray = new Array((GRID_W + 2) * (GRID_W + 2)).fill(null);
  _spatialBucketStride = GRID_W + 2; _spatialBucketsActive = true;
  for (const w of villagers) addVillagerToBucket(w);
}
function resetSpatialBuckets() {
  if (_spatialBucketArray) for (const key of _spatialBucketUsedKeys) _spatialBucketArray[key] = null;
  _spatialBucketUsedKeys.length = 0; _spatialBucketsActive = false;
}
function noteVillagerMoved(v) {
  if (_dispatchCacheDisabled || !_spatialBucketsActive) return;
  const key = villagerBucketKey(v);
  if (key === v._spatialBucketKey) return;
  addVillagerToBucket(v);
}
function withTickDispatchCache(fn) {
  if (_dispatchReadCache || _dispatchCacheDisabled) return fn();
  if (_dispatchCacheStats) _dispatchCacheStats.tickCaches++;
  _dispatchReadCache = new Map();
  _dispatchForestWorkCache = new Map();
  try { return fn(); } finally { _dispatchReadCache = null; _dispatchForestWorkCache = null; }
}
function invalidateDispatchRoleCounts() {
  if (_dispatchReadCache) _dispatchReadCache.delete('productionRoleCounts');
}
// R5b：认领/预留写点只改单个批次的 worker/store/reserved，保留已构建的
// pickupEligible 共享板，由 42-harvest 在容量变化时做余量复核/局部失效。
// 其它所有 dirty 仍整表清空；未列出的写点不会意外保留任何投影。
const DISPATCH_PICKUP_BOARD_PRESERVE_SOURCES = new Set([
  'reserveLot', 'reserveLot.worker', 'reserveFoodStore', 'industrialWarehouse.bindDestination'
]);
const _pickupBoardMeta = new WeakMap();
function markDispatchDirty(source = 'other') {
  const S = _dispatchCacheStats;
  if (S) { S.dirtyCalls++; bumpStat(S.dirtyBySource, source); }
  if (_dispatchReadCache && _dispatchReadCache.size) {
    if (S) { S.dirtyActiveCalls++; bumpStat(S.clearsBySource, source); }
    if (DISPATCH_PICKUP_BOARD_PRESERVE_SOURCES.has(source)) {
      for (const key of Array.from(_dispatchReadCache.keys())) {
        if (!String(key).startsWith('pickupEligible:')) _dispatchReadCache.delete(key);
      }
    } else {
      _dispatchReadCache.clear();
    }
  }
}
// Test-only differential switch: false runs the original uncached scans and
// full-villager crowd loops. Change it between steps, never mid-tick.
p2.dispatchCache = { setDisabled: setDispatchCacheDisabled, isDisabled: () => _dispatchCacheDisabled,
  resetStats: resetDispatchCacheStats, stats: () => _dispatchCacheStats };

// R4：首次派工入口剪枝的测试开关。默认启用共享入口事实；关闭后 assignProduction
// 逐建筑走原始 buildingApproach/workSpots/reachableApproach 路径。
const jobPruneStats = {
  calls: 0,
  legacyCalls: 0,
  noAccessCells: 0,
  noStartCell: 0,
  inputCells: 0,
  terrainRejected: 0,
  componentRejected: 0,
  stationRejected: 0,
  eligibleCells: 0,
  earlyNull: 0,
  reachableCalls: 0,
  reachableNull: 0,
  reachableSuccess: 0,
  stationChecks: 0,
  stationBlocked: 0
};
let jobPruneDisabled = false;
p2.jobPrune = {
  setDisabled(disabled) { jobPruneDisabled = !!disabled; return jobPruneDisabled; },
  setPruneDisabled(disabled) { return p2.jobPrune.setDisabled(disabled); },
  isDisabled: () => jobPruneDisabled,
  resetStats() { for (const k of Object.keys(jobPruneStats)) jobPruneStats[k] = 0; },
  stats() { return {...jobPruneStats}; }
};
function memoDispatchRead(key, fn) {
  const cache = _dispatchReadCache;
  if (!cache || _dispatchCacheDisabled) return fn();
  const S = _dispatchCacheStats;
  if (cache.has(key)) {
    if (S) { S.memoHits++; bumpStat(S.memoHitByKey, key); }
    return cache.get(key);
  }
  if (S) { S.memoMisses++; bumpStat(S.memoMissByKey, key); }
  const value = fn();
  cache.set(key, value);
  return value;
}

// R5：空闲居民任务的公共空事实。只缓存“与具体居民无关、且原函数在该条件下
// 不会写村民状态”的前置判断；居民距离、tried、路径、reserve/retry 仍走原路径。
const idleTaskFactStats = {
  checks: 0,
  skipped: 0,
  legacyCalls: 0,
  pickupEmptyScans: 0,
  pickupEmptyRetry: 0,
  byKey: {}
};
let idleTaskFactsDisabled = false;
p2.idleTaskFacts = {
  setDisabled(disabled) { idleTaskFactsDisabled = !!disabled; return idleTaskFactsDisabled; },
  setEnabled(enabled) { return p2.idleTaskFacts.setDisabled(!enabled); },
  isDisabled: () => idleTaskFactsDisabled,
  resetStats() {
    idleTaskFactStats.checks = 0;
    idleTaskFactStats.skipped = 0;
    idleTaskFactStats.legacyCalls = 0;
    idleTaskFactStats.pickupEmptyScans = 0;
    idleTaskFactStats.pickupEmptyRetry = 0;
    for (const k of Object.keys(idleTaskFactStats.byKey)) delete idleTaskFactStats.byKey[k];
  },
  stats() { return { ...idleTaskFactStats, byKey: { ...idleTaskFactStats.byKey } }; }
};
function noteIdleTaskSkip(key) {
  idleTaskFactStats.skipped++;
  idleTaskFactStats.byKey[key] = (idleTaskFactStats.byKey[key] || 0) + 1;
}


function buildingBufferSpec(type) {
  return BUILDING_BUFFERS[type] || null;
}
function buildingHasInputBuffer(b) {
  const spec = buildingBufferSpec(b?.type);
  return !!(spec && spec.key && spec.batch > 0);
}
// 一座建筑所有输入缓存条目（主原料在前，燃料/辅料在后）。
// 每个条目带 refill（单次补料量）：默认等于 batch；升级变体可扩大补料批（如分料架铁匠铺一次补 2 炉），
// 但 batch（开工所需/批数换算）、capacity（槽位容量）与 need（开一批所需）保持不变。
function buildingInputEntries(type, variant) {
  return memoDispatchRead('inputEntries:' + type + '|' + (variant ?? ''), () => {
    const spec = buildingBufferSpec(type);
    if (!spec || !spec.key) return [];
    const refillFor = (key, batch) => typeof buildingUpgradeRefill === 'function' ? buildingUpgradeRefill(type, variant, key, batch) : batch;
    const entries = [{ key: spec.key, batch: spec.batch, capacity: spec.capacity, label: spec.label, need: spec.batch, primary: true }];
    entries[0].refill = refillFor(entries[0].key, entries[0].batch);
    if (spec.fuel) {
      const fuel = { ...spec.fuel, need: spec.fuel.need || 1, primary: false };
      fuel.refill = refillFor(fuel.key, fuel.batch);
      entries.push(fuel);
    }
    return entries;
  });
}
function buildingInputEntry(b, key) {
  // 住宅没有生产输入缓存，只有燃料柴垛：key 固定为 firewood，容量随住宅类型/保温变体。
  if (typeof isResidentialHeatBuilding === 'function' && isResidentialHeatBuilding(b)) {
    if (key !== 'firewood') return null;
    const capacity = residentialFuelCapacity(b);
    if (!(capacity > 0)) return null;
    return { key: 'firewood', batch: 2, capacity, need: 1, label: '木柴', primary: false, housing: true };
  }
  return buildingInputEntries(b?.type, b?.variant).find(e => e.key === key) || null;
}
// 目标建筑能否接收某类输入：必须未拆除、已完工，且该建筑（含住宅燃料槽）确实有对应缓存槽位。
// 读档重绑与 finishLot 交付都用它做最后一道校验，避免同坐标换了建筑类型后把物资锁进错误 inputs。
function buildingAcceptsInput(b, key) {
  if (!b || b.removed || !(b.progress >= 1)) return false;
  return !!buildingInputEntry(b, key);
}
function ensureBuildingInputs(b) {
  if (!b || !b.type) return {};
  if (!b.inputs || typeof b.inputs !== 'object') b.inputs = {};
  return b.inputs;
}
// 建筑内部原料量。旧档/单元测试里的临时建筑没有 inputs 字段时返回 null，
// 调用方仍走旧的“直接从全村库存扣”的回退路径；所有真实建筑在放置/读档时都会带 inputs。
function buildingInputStock(b, key) {
  if (!b || !b.inputs) return null;
  return Math.max(0, Number(b.inputs[key]) || 0);
}
function buildingInputIncoming(b, key) {
  let total = 0;
  for (const l of groundLots) {
    // 补料批次被搬运工拿起后仍在 groundLots 里，直到 finishLot 才入楼；
    // 在途必须继续占目标缓存容量，否则多名工人会同时看到空位而超送。
    if (l && l.dest === b && l.kind === key) total += Number(l.amount) || 0;
  }
  return total;
}
function buildingInputRoom(b, key) {
  const entry = buildingInputEntry(b, key);
  if (!entry) return 0;
  const local = buildingInputStock(b, key) || 0;
  return Math.max(0, entry.capacity - local - buildingInputIncoming(b, key));
}
// 所有建筑本地原料合计；目前只有面粉需要计入真实仓容（其他资源没有仓库容量上限）。
function buildingInputTotal(key) {
  return memoDispatchRead('buildingInputTotal:' + key, () => {
    let total = 0;
    for (const b of buildings) {
      if (!b || b.removed || !b.inputs) continue;
      total += Math.max(0, Number(b.inputs[key]) || 0);
    }
    return total;
  });
}
function buildingInputIncomingTotal(key) {
  let total = 0;
  for (const l of groundLots) {
    if (l && l.dest && l.kind === key) total += Number(l.amount) || 0;
  }
  return total;
}
function buildingFlourCached() {
  // 在途补料批已通过 reservedFood 计入占用，这里只算真正躺在建筑里的部分。
  return buildingInputTotal('flour');
}
// 建筑门口尚未被搬运工认领的成品批数（每批一条 groundLot）。补料在途批次没有 fx/fz，
// 不会误算成产物。
function buildingUnclaimedOutput(b) {
  return fieldLots(b).filter(l => l && !l.worker).length;
}
function buildingOutputFull(b) {
  const spec = buildingBufferSpec(b?.type);
  if (!spec || !(spec.outputWait > 0)) return false;
  return buildingUnclaimedOutput(b) >= spec.outputWait;
}
// 本地原料是否够启动一批。没有 inputs 的旧对象/测试桩回退为看全村库存。
function buildingInputReady(b, key, need) {
  const local = buildingInputStock(b, key);
  if (local != null) return local + 1e-9 >= need;
  return buildingGlobalInputAvailable(key, need);
}
function buildingWoodReady(b, need) {
  const local = buildingInputStock(b, 'wood');
  return local != null ? local + 1e-9 >= need : woodPolicy.available() + 1e-9 >= need;
}
// 取暖可用木柴：全村库存 + 已入住住宅的本地柴垛 + 送往这些住宅的在途柴批。
// 面包房等生产建筑的本地木柴不算取暖可用（避免把取暖柴锁进窑里）；
// 空置住宅里的存柴保留在实体里，但不算作当前有人取暖的保障。
function firewoodHousingStock() {
  let total = Number(resources.firewood) || 0;
  for (const b of buildings) {
    if (!b || b.removed || !b.inputs || !isResidentialHeatBuilding(b)) continue;
    if (b.progress < 1 || b.active === false || !(b.occupants > 0)) continue;
    total += Math.max(0, Number(b.inputs.firewood) || 0);
  }
  for (const l of groundLots) {
    if (!l || l.kind !== 'firewood' || !l.dest || !isResidentialHeatBuilding(l.dest)) continue;
    const d = l.dest;
    if (d.removed || d.progress < 1 || d.active === false || !(d.occupants > 0)) continue;
    total += Number(l.amount) || 0;
  }
  return total;
}
function firewoodHousingReserve() {
  if (typeof fuelReserveGate === 'function') return fuelReserveGate();
  return typeof fuelCoverTarget === 'function' ? fuelCoverTarget() : 0;
}
// 某座建筑能否从全村库存再拿一份输入：
// - 住宅柴垛：只检查堆场物理库存；从全村搬到住宅不改变取暖总池。
// - 生产建筑（面包房）的木柴：搬入后会退出取暖总池，因此必须留下取暖储备。
function buildingCanTakeGlobalInput(b, key, amount) {
  if (key !== 'firewood') return buildingGlobalInputAvailable(key, amount);
  if ((Number(resources.firewood) || 0) + 1e-9 < amount) return false;
  if (typeof isResidentialHeatBuilding === 'function' && isResidentialHeatBuilding(b)) return true;
  if (typeof heatingFuelSpare === 'function') return heatingFuelSpare() + 1e-9 >= amount;
  const pool = typeof heatingFuelSupply === 'function' ? heatingFuelSupply() : firewoodHousingStock();
  return pool - amount + 1e-9 >= firewoodHousingReserve();
}
function buildingGlobalInputAvailable(key, amount) {
  if (key === 'flour') return p2.flour.total() + 1e-9 >= amount;
  if (key === 'wood') return woodPolicy.available() + 1e-9 >= amount;
  if (key === 'firewood') {
    if (typeof heatingFuelSpare === 'function') return heatingFuelSpare() + 1e-9 >= amount;
    const pool = typeof heatingFuelSupply === 'function' ? heatingFuelSupply() : firewoodHousingStock();
    return pool - amount + 1e-9 >= firewoodHousingReserve();
  }
  if (industrialWarehouseSlots(key)) return industrialStockTotal(key) + 1e-9 >= amount;
  return (Number(resources[key]) || 0) + 1e-9 >= amount;
}
// 真实建筑从本地缓存扣一批原料；没有 inputs 的测试桩直接扣全村库存（旧行为）。
function buildingConsumeInput(b, key, amount) {
  if (!b || !(amount > 0)) return false;
  markDispatchDirty('buildingConsumeInput');
  if (b.inputs) {
    const local = Math.max(0, Number(b.inputs[key]) || 0);
    if (local + 1e-9 < amount) return false;
    b.inputs[key] = Math.max(0, local - amount);
    return true;
  }
  if (key === 'flour') return p2.flour.consume(amount) + 1e-9 >= amount;
  if (key === 'wood') return woodPolicy.spend(amount);
  if (industrialWarehouseSlots(key)) return industrialSpendCentralFirst(key, amount) + 1e-9 >= amount;
  if ((Number(resources[key]) || 0) + 1e-9 < amount) return false;
  resources[key] -= amount;
  return true;
}
// 把一批主原料从全村库存搬到建筑。返回实际创建的地面批次；失败返回 null。
// A full D firewood batch already covers its demand. Count committed
// input across automatic fuel producers before reserving another wood.
function woodcutterOrderNeed(b){
 if(b.type!=='woodcutter')return Infinity;
 const r=buildingDefs.woodcutter.recipe;
 let goal,stock;
 if(b.stopAt==null&&typeof heatingProductionFacts==='function'){
  const hp=heatingProductionFacts(typeof firewoodProcessingReserve==='function'?firewoodProcessingReserve():0);
  goal=hp.target;stock=hp.supply;
 }else{
  goal=b.stopAt??woodcutterAutoStopTarget();stock=b.stopAt==null?heatingFuelSupply():resources.firewood;
 }
 const wants=Math.max(0,Math.ceil((goal-stock-1e-9)/r.outputs.firewood))*r.inputs.wood;
 const peers=b.stopAt==null?buildings.filter(x=>x.type==='woodcutter'&&!x.removed&&x.progress>=1&&x.active!==false&&(x.staffLimit??1)>0&&x.stopAt==null&&!stockReached(x)):[b];
 const committed=peers.reduce((n,x)=>n+(buildingInputStock(x,'wood')||0)+buildingInputIncoming(x,'wood'),0);
 return Math.max(0,wants-committed);
}
function offerBuildingInputLot(v, b, key) {
  if(b?.type==='woodcutter'&&!buildingWantsInputSupply(b))return null;
  markDispatchDirty('offerBuildingInputLot');
  const entry = buildingInputEntry(b, key);
  if (!entry || !(buildingHasInputBuffer(b) || entry.housing)) return null;
  if (b.removed || b.progress < 1 || b.active === false) return null;
  // 整批补料优先；只有建筑本地已有/已有在途同种原料时，才允许按全村可用量少补（例如本地 1 矿补 1 矿）。
  const amount = industrialInputSupplyAmount(b, entry, key);
  if (!(amount > 1e-8)) return null;
  if (!buildingApproach(b, v, 'input')) return null;
  // 选择真实有库存的来源点：面粉可能在某座粮仓或中央堆场；工业物资在中央与完工工业堆场中
  // 按可达路线成本选择，并优先单源整批，避免新增仓库把原本完整的配方批次拆成零散任务。
  let source = null, store = null, lotAmount = amount;
  if (key === 'flour') {
    const stores = [null, ...granaries()];
    // 总库存够大批时，仍可能只有分散的小批。先找可达的大批来源，再回退普通批。
    for (const size of amount > entry.batch ? [amount, entry.batch] : [amount]) {
      for (const candidate of stores) {
        if (storedFlour(candidate) + 1e-9 < size) continue;
        const ap = candidate ? buildingApproach(candidate, v, 'storage') : stockpileApproach(v);
        if (ap) { source = ap; store = candidate; lotAmount = size; break; }
      }
      if (source) break;
    }
  } else if (industrialWarehouseSlots(key)) {
    const maxAmount = key === 'wood' ? Math.max(0, woodPolicy.available()) : Math.max(0, industrialStockTotal(key));
    const pick = industrialPickSource(v, b, key, amount, { maxAmount });
    if (!pick) return null;
    source = pick.apV;
    store = pick.store ?? null;
    lotAmount = Math.min(amount, pick.amount);
    if (!(lotAmount > 1e-8)) return null;
  } else {
    source = stockpileApproach(v);
  }
  if (!source) return null;
  const lot = {
    id: groundLotId(), x: source.x, z: source.z, amount: lotAmount, kind: key,
    foodKind: key === 'flour' ? 'flour' : key === 'grain' ? 'grain' : undefined,
    since: gameTime - .75, dest: b, destKey: key,
  };
  if (key === 'flour') lot.kind = 'flour';
  if (!reserveLot(v, lot, source.path)) return null;
  // 从来源实体库存扣除（此时物资已在实体批次/搬运途中，不是凭空消失）。
  if (key === 'flour') {
    const took = p2.flour.consume(lotAmount, store);
    if (took + 1e-9 < lotAmount) {
      lot.amount = Math.max(0, took);
      if (!(lot.amount > 1e-8)) { leaveLot(v); v.state = 'idle'; v.path = []; return null; }
    }
  } else if (industrialWarehouseSlots(key)) {
    const took = industrialWarehouseTake(store, key, lotAmount);
    if (took + 1e-9 < lotAmount) {
      lot.amount = Math.max(0, took);
      if (!(lot.amount > 1e-8)) { leaveLot(v); v.state = 'idle'; v.path = []; return null; }
    }
  } else {
    resources[key] = Math.max(0, (Number(resources[key]) || 0) - lotAmount);
  }
  lot.reserved = lot.amount;
  groundLots.push(lot);
  markDispatchDirty('offerBuildingInputLot.pushed');
  syncDrops();
  return lot;
}

// 这座建筑当前是否还值得补料（只看“产物是否还缺”，不看本地原料是否为空）。
function buildingWantsInputSupply(b,query=null) {
  if (!b || b.removed || b.progress < 1 || b.active === false || !buildingHasInputBuffer(b)) return false;
  if ((b.staffLimit ?? 1) <= 0) return false;
  if (buildingOutputFull(b)) return false;
  if (b.type === 'bakery') {
    const t = typeof productionTargets === 'function' ? productionTargets('bakery',query).bakery : null;
    if (t && t.stock + t.pending + 1e-7 >= t.target) return false;
  } else if (b.type === 'blacksmith') {
    const t = typeof productionTargets === 'function' ? productionTargets('tools',query) : null;
    if (roleCaps.blacksmith===0 || (t && t.tools.stock>=smithToolGoal(b,t.tools))) return false;
    if ((Number(resources.tools) || 0)  + (typeof pendingGoods === 'function' ? pendingGoods('tool') : 0) >= (t?.tools.cap??p2ToolCap())) return false;
  } else if (b.type === 'woodcutter') {
    if (typeof stockReached === 'function' && stockReached(b)) return false;
  } else if (b.type === 'tailor') {
    if (typeof tailorNeedsClothes === 'function' && !tailorNeedsClothes()) return false;
  }
  return true;
}
// 空闲村民/搬运工给有主原料缓存的建筑补料，一次只接一批，优先最近且缺料最多的建筑。
// 资格判定与村民无关，缓存在当前派工快照内；距离排序、tried 与可达性仍按每个村民计算。
function buildingInputSupplyCandidates(targets, urgent = false) {
  if (!Array.isArray(targets) || !targets.length) return [];
  return memoDispatchRead('supplyCandidates:' + dispatchArrayId(targets) + ':' + (urgent ? 1 : 0), () => {
    const out = [], targetQuery = {};
    for (const b of targets) {
      if (!b || b.removed || b.progress < 1 || b.active === false || !buildingHasInputBuffer(b)) continue;
      if (!buildingWantsInputSupply(b, targetQuery)) continue;
      for (const entry of buildingInputEntries(b.type, b.variant)) {
        const have = (buildingInputStock(b, entry.key) || 0) + buildingInputIncoming(b, entry.key);
        if (urgent && have + 1e-9 >= entry.need) continue;
        const room = buildingInputRoom(b, entry.key);
        if (room + 1e-9 < entry.batch) continue;
        const orderAmount = industrialInputSupplyAmount(b, entry, entry.key);
        if (!(orderAmount > 1e-8)) continue;
        out.push({ b, key: entry.key, primary: Number(entry.primary) });
      }
    }
    return out;
  });
}
function offerBuildingInputSupply(v, targets, tried, urgent = false) {
  if (!v || !Array.isArray(targets) || !targets.length) return false;
  return withDispatchReadCache(() => offerBuildingInputSupplyImpl(v, targets, tried, urgent));
}
function offerBuildingInputSupplyImpl(v, targets, tried, urgent) {
  const base = buildingInputSupplyCandidates(targets, urgent);
  if (!base.length) return false;
  const candidates = [];
  for (const c of base) {
    if (tried?.has(c.b)) continue;
    candidates.push({ b: c.b, key: c.key, primary: c.primary, d: Math.hypot(c.b.x - v.x, c.b.z - v.z) });
  }
  candidates.sort((a, b) => a.d - b.d || b.primary - a.primary);
  for (const { b, key } of candidates) {
    if (offerBuildingInputLot(v, b, key)) { tried?.add(b); return true; }
  }
  return false;
}
// ===== 住宅冬季柴垛 =====
// 秋冬两季，空闲村民把木柴从中央堆场以实体批次（每批 2 柴）送到已入住住宅；
// 柴垛满额 = 该住宅整冬热负荷（向上取 2 柴整数倍）。冬天每栋住宅只烧自己的柴垛，
// 无家可归者仍从全村库存兜底扣柴。空屋不补柴，拆除时柴垛随 inputs 退回地面。
function residentialFuelIncoming(b) {
  return buildingInputIncoming(b, 'firewood');
}
// 秋季把柴垛一次备到整冬容量；冬季只按“本冬剩余热负荷”补到不浪费的整数批，
// 避免整个冬天每烧掉 2 柴就反复往返搬运。
function residentialFuelTarget(b) {
  const cap = residentialFuelCapacity(b);
  if (!(cap > 0)) return 0;
  if (seasonIndex === 2) return cap;
  if (seasonIndex !== 3) return 0;
  const rate = buildingHeatRate(b);
  if (!(rate > 0)) return 0;
  const season = typeof FARM_SEASON_SECONDS === 'number' ? FARM_SEASON_SECONDS : 90;
  const remaining = buildingHeatNeed(b, season - seasonTime);
  return Math.min(cap, Math.max(0, Math.ceil(remaining / 2 - 1e-9) * 2));
}
function residentialFuelWants(b) {
  if (!b || b.removed || b.progress < 1 || b.active === false) return false;
  if (!isResidentialHeatBuilding(b) || !(b.occupants > 0)) return false;
  if (seasonIndex !== 2 && seasonIndex !== 3) return false;
  if (buildingHeatRate(b) <= 0) return false;
  return residentialFuelTarget(b) > 0;
}
function residentialFuelSummary(b) {
  const cap = residentialFuelTarget(b);
  if (!(cap > 0)) return '';
  const local = Math.max(0, Number(b.inputs?.firewood) || 0);
  const inc = residentialFuelIncoming(b);
  const rate = buildingHeatRate(b);
  const season = typeof FARM_SEASON_SECONDS === 'number' ? FARM_SEASON_SECONDS : 90;
  const need = buildingHeatNeed(b, season);
  return `柴垛 ${local.toFixed(1)}/${cap}${inc > 1e-6 ? `（在途 ${inc.toFixed(1)}）` : ''}` + (rate > 0 ? ` · 整冬约需 ${need.toFixed(1)}` : '');
}
function residentialFuelCandidates(homes) {
  if (!Array.isArray(homes) || !homes.length || (seasonIndex !== 2 && seasonIndex !== 3)) return [];
  return memoDispatchRead('residentialFuelCandidates:' + dispatchArrayId(homes), () => {
    const out = [];
    for (const b of homes) {
      if (!residentialFuelWants(b)) continue;
      if (!Number.isFinite(b.x) || !Number.isFinite(b.z)) continue;
      const entry = buildingInputEntry(b, 'firewood');
      if (!entry) continue;
      const local = buildingInputStock(b, 'firewood') || 0;
      const have = local + residentialFuelIncoming(b);
      const target = residentialFuelTarget(b);
      const room = buildingInputRoom(b, 'firewood');
      if (room + 1e-9 < entry.batch) continue;
      if (target - have + 1e-9 < entry.batch) continue;
      if (!buildingCanTakeGlobalInput(b, 'firewood', Math.min(entry.batch, room))) continue;
      out.push({ b, entry, local, have, target, room });
    }
    return out;
  });
}
function offerResidentialFuelSupply(v, homes, tried) {
  if (!v || !Array.isArray(homes) || !homes.length) return false;
  if (seasonIndex !== 2 && seasonIndex !== 3) return false;
  const candidates = [];
  for (const fact of residentialFuelCandidates(homes)) {
    const b = fact.b;
    if (tried?.has(b)) continue;
    const { entry, have } = fact;
    candidates.push({ b, d: Math.hypot(b.x - v.x, b.z - v.z), fill: entry.capacity > 0 ? have / entry.capacity : 0 });
  }
  candidates.sort((a, c) => a.fill - c.fill || a.d - c.d);
  for (const { b } of candidates) {
    if (!buildingApproach(b, v, 'input')) continue;
    if (offerBuildingInputLot(v, b, 'firewood')) { tried?.add(b); return true; }
  }
  return false;
}

// 检视/提示共用的缓存摘要。没有输入缓存的采集类只显示成品暂存上限。
function buildingCacheSummary(b) {
  const spec = buildingBufferSpec(b?.type);
  if (!spec) return '';
  const out = `${buildingUnclaimedOutput(b)}/${spec.outputWait} 批`;
  if (!spec.key) return `成品暂存 ${out}`;
  if (b.type === 'mill') return `原粮缓存 ${(b.millGrain || 0).toFixed(1)}/${spec.capacity} · 成品待运 ${out}`;
  const parts = buildingInputEntries(b.type, b.variant).map(entry => {
    const local = buildingInputStock(b, entry.key) || 0;
    const batches = Math.floor((local + 1e-9) / entry.batch);
    const capBatches = Math.round(entry.capacity / entry.batch);
    const refillNote = entry.refill > entry.batch ? ` · 每次补 ${entry.refill}` : '';
    return `${entry.label}缓存 ${local.toFixed(1)}/${entry.capacity}（${batches}/${capBatches} 批${refillNote}）`;
  });
  return `${parts.join(' · ')} · 成品待运 ${out}`;
}
