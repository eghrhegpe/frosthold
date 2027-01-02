// ===== 工业堆场 V1：可配置物资过滤的区域仓储 =====
// 设计边界：
// * 只有完工的 warehouse 参与工业物资（木材/石材/矿石）收储；不增加食物仓容，不储存食物。
// * 同一个 3×3、容量 60 的共享仓容容纳 wood/stone/ore，三种物资各自有独立的接收开关。
// * 关闭接收只阻止新的入库任务；已入库库存仍可合法取用，已在途且已预留的批次仍按预留入库。
// * 库存是建筑本地物理库存（b.storage），不是虚空仓库：产出/施工/生产都从真实来源扣减，
//   中央堆场与工业堆场并列成为来源和目的地，不强制所有物资进区域堆场。
// * 所有库存、预留、接收开关变化都通过现有 markDispatchDirty 失效派工/生产投影缓存。
const INDUSTRIAL_WAREHOUSE_KINDS = ['wood', 'stone', 'ore'];
const INDUSTRIAL_WAREHOUSE_KIND_LABELS = { wood: '木材', stone: '石材', ore: '矿石' };
// 一个仓库批次至少需要能放下的数量；避免把大批木材硬塞进只剩 1 格的仓库造成碎片预留。
const INDUSTRIAL_WAREHOUSE_MIN_DEPOSIT = 2;

function industrialWarehouseCapacity() {
  const cap = Number(buildingDefs.warehouse?.storage?.capacity);
  return Number.isFinite(cap) && cap > 0 ? cap : 60;
}
function industrialWarehouseSlots(kind) {
  return INDUSTRIAL_WAREHOUSE_KINDS.includes(kind);
}
function industrialWarehouseNormalize(b) {
  if (!b || b.type !== 'warehouse') return b;
  if (!b.storage || typeof b.storage !== 'object') b.storage = {};
  if (!b.accept || typeof b.accept !== 'object') b.accept = {};
  for (const kind of INDUSTRIAL_WAREHOUSE_KINDS) {
    const stored = Number(b.storage[kind]);
    b.storage[kind] = Number.isFinite(stored) && stored > 0 ? stored : 0;
    b.accept[kind] = b.accept[kind] !== false;
  }
  return b;
}
function industrialWarehouseSnapshot(b) {
  industrialWarehouseNormalize(b);
  return { wood: b.storage.wood, stone: b.storage.stone, ore: b.storage.ore };
}
// 工业在途预留持久聚合索引：按仓库对象维护 total/byKind/lots，写点增量维护，
// 读档/拆除/快照恢复等批量改写后整体失效并按需重建。这样查询为 O(1)，不依赖 tick 缓存，
// 也不会在写点“先建聚合、立刻 markDispatchDirty 清空”之间来回重建。
const industrialReservedIndex = { ready: false, byStore: new Map(), warehouseByKind: { wood: 0, stone: 0, ore: 0 } };
function industrialReservedIndexInvalidate() {
  if (!industrialReservedIndex.ready && industrialReservedIndex.byStore.size === 0) return;
  industrialReservedIndex.ready = false;
  industrialReservedIndex.byStore = new Map();
  industrialReservedIndex.warehouseByKind = { wood: 0, stone: 0, ore: 0 };
}
function industrialReservedContribution(l) {
  if (!l || !l.store || !industrialWarehouseSlots(l.kind) || l.dest || l.mill) return null;
  return { store: l.store, kind: l.kind, value: Math.max(0, Number(l.reserved) || 0) };
}
function industrialReservedIndexAddLot(l) {
  if (!industrialReservedIndex.ready) return;
  const c = industrialReservedContribution(l);
  if (!c) return;
  let bucket = industrialReservedIndex.byStore.get(c.store);
  if (!bucket) {
    bucket = { total: 0, byKind: { wood: 0, stone: 0, ore: 0 }, lots: new Set() };
    industrialReservedIndex.byStore.set(c.store, bucket);
  }
  if (bucket.lots.has(l)) return;
  bucket.total += c.value;
  bucket.byKind[c.kind] += c.value;
  bucket.lots.add(l);
  if (c.store.type === 'warehouse') industrialReservedIndex.warehouseByKind[c.kind] += c.value;
}
// 在修改/删除批次的 store/reserved 之前调用，用修改前的字段扣减旧贡献。
function industrialReservedIndexRemoveLot(l) {
  if (!industrialReservedIndex.ready) return;
  const c = industrialReservedContribution(l);
  if (!c) return;
  const bucket = industrialReservedIndex.byStore.get(c.store);
  if (!bucket || !bucket.lots.has(l)) return;
  bucket.lots.delete(l);
  bucket.total -= c.value;
  bucket.byKind[c.kind] -= c.value;
  if (bucket.lots.size === 0) industrialReservedIndex.byStore.delete(c.store);
  if (c.store.type === 'warehouse') industrialReservedIndex.warehouseByKind[c.kind] -= c.value;
}
function industrialReservedIndexEnsure() {
  if (industrialReservedIndex.ready) return industrialReservedIndex;
  industrialReservedIndex.byStore = new Map();
  industrialReservedIndex.warehouseByKind = { wood: 0, stone: 0, ore: 0 };
  industrialReservedIndex.ready = true;
  for (const l of groundLots) industrialReservedIndexAddLot(l);
  return industrialReservedIndex;
}
function industrialWarehouseAcceptSnapshot(b) {
  industrialWarehouseNormalize(b);
  return { wood: b.accept.wood, stone: b.accept.stone, ore: b.accept.ore };
}
function industrialWarehouses() {
  // 建筑表规模远小于 groundLots，且这里常位于会立即 markDispatchDirty 的写路径之前；
  // 直接扫描避免为一次成员检查触发整份 storageFacts 构建后被立刻清空。
  return buildings.filter(b => b && !b.removed && b.type === 'warehouse' && b.progress >= 1);
}
function industrialWarehouseActive() {
  return industrialWarehouses().filter(b => b.active !== false);
}
function industrialWarehouseAccepts(b, kind) {
  if (!b || b.type !== 'warehouse' || !industrialWarehouseSlots(kind)) return false;
  industrialWarehouseNormalize(b);
  return b.accept[kind] !== false;
}
function industrialWarehouseStored(b, kind) {
  if (!b || b.type !== 'warehouse' || !industrialWarehouseSlots(kind)) return 0;
  industrialWarehouseNormalize(b);
  return Math.max(0, Number(b.storage[kind]) || 0);
}
function industrialWarehouseStoredTotal(b) {
  if (!b) return 0;
  let n = 0;
  for (const kind of INDUSTRIAL_WAREHOUSE_KINDS) n += industrialWarehouseStored(b, kind);
  return n;
}
// 在途预留：已经选定该仓、尚未入账的工业批次（不含以该仓为取货来源的“送建筑输入”批次）。
// 读工业预留持久聚合索引，查询为 O(1)；except 时从该仓聚合中扣除当前批次。
function industrialWarehouseReservedTotal(b, except) {
  if (!b) return 0;
  const aggregate = industrialReservedIndexEnsure().byStore.get(b);
  let n = aggregate ? aggregate.total : 0;
  // 只有 except 确实是本仓聚合中被计入的批次时才扣除；与旧扫描的 l===except 语义一致。
  if (except && aggregate && aggregate.lots.has(except)) {
    n -= Math.max(0, Number(except.reserved) || 0);
  }
  return Math.max(0, n);
}
// 分物资在途预留明细，供建筑详情/仓库面板解释共享容量占用。
function industrialWarehouseReservedByKind(b) {
  const out = { wood: 0, stone: 0, ore: 0 };
  if (!b) return out;
  const aggregate = industrialReservedIndexEnsure().byStore.get(b);
  if (aggregate) {
    out.wood = aggregate.byKind.wood;
    out.stone = aggregate.byKind.stone;
    out.ore = aggregate.byKind.ore;
  }
  return out;
}
function industrialWarehouseRoom(b, kind, except, opts = {}) {
  if (!b || b.removed || b.progress < 1 || b.type !== 'warehouse' || !industrialWarehouseSlots(kind)) return 0;
  if (b.active === false && opts.ignoreActive !== true) return 0;
  if (opts.respectAccept !== false && !industrialWarehouseAccepts(b, kind)) return 0;
  return Math.max(0, industrialWarehouseCapacity() - industrialWarehouseStoredTotal(b) - industrialWarehouseReservedTotal(b, except));
}
function industrialWarehouseTotal(kind) {
  if (!industrialWarehouseSlots(kind)) return 0;
  if (!_dispatchCacheDisabled && _dispatchReadCache) {
    return storageFacts().industrialStoredByKind[kind] || 0;
  }
  let n = 0;
  for (const b of industrialWarehouses()) n += industrialWarehouseStored(b, kind);
  return n;
}
// 全村可用实体库存：中央堆场 + 所有完工工业堆场。未支持物资仍走 resources。
function industrialStockTotal(kind) {
  const central = Math.max(0, Number(resources[kind]) || 0);
  return industrialWarehouseSlots(kind) ? central + industrialWarehouseTotal(kind) : central;
}
function industrialWarehouseAdd(b, kind, amount) {
  const add = Math.max(0, Number(amount) || 0);
  if (!(add > 0) || !b || b.type !== 'warehouse') return 0;
  industrialWarehouseNormalize(b);
  b.storage[kind] = Math.max(0, Number(b.storage[kind]) || 0) + add;
  markDispatchDirty('industrialWarehouse.add');
  return add;
}
// 从指定来源取库存；store 为 null 表示中央堆场。返回实际取到的数量并保持守恒。
function industrialWarehouseTake(store, kind, amount) {
  const want = Math.max(0, Number(amount) || 0);
  if (!(want > 0) || !industrialWarehouseSlots(kind)) return 0;
  if (!store) {
    const have = Math.max(0, Number(resources[kind]) || 0);
    const got = Math.min(have, want);
    if (got > 0) {
      resources[kind] = have - got;
      markDispatchDirty('industrialWarehouse.takeCentral');
    }
    return got;
  }
  if (store.type !== 'warehouse' || !industrialWarehouses().includes(store)) return 0;
  const have = industrialWarehouseStored(store, kind);
  const got = Math.min(have, want);
  if (got > 0) {
    industrialWarehouseNormalize(store);
    store.storage[kind] = Math.max(0, have - got);
    markDispatchDirty('industrialWarehouse.take');
  }
  return got;
}
// 中央优先，再把剩余部分依次从完工工业堆场扣除。用于即刻型支出（建造/升级/道路石料、交易等木材）。
function industrialSpendCentralFirst(kind, amount) {
  const want = Math.max(0, Number(amount) || 0);
  if (!(want > 0) || !industrialWarehouseSlots(kind)) return 0;
  let left = want, paid = 0;
  const central = Math.max(0, Number(resources[kind]) || 0);
  const takeC = Math.min(left, central);
  if (takeC > 0) {
    resources[kind] = central - takeC;
    left -= takeC;
    paid += takeC;
  }
  if (left > 1e-9) {
    for (const b of industrialWarehouses()) {
      if (left <= 1e-9) break;
      const got = industrialWarehouseTake(b, kind, left);
      if (got > 0) {
        paid += got;
        left -= got;
      }
    }
  }
  if (paid > 0) markDispatchDirty('industrialWarehouse.spend');
  return paid;
}
function industrialAvailableForSupply(key) {
  if (key === 'wood') return woodPolicy.available();
  if (industrialWarehouseSlots(key)) return industrialStockTotal(key);
  return Math.max(0, Number(resources[key]) || 0);
}

// 与 stockpileApproach 相同的站点占位口径：其他正在返程/去取货的村民的终点格也要让开，
// 否则无仓库基线会因站台选择不同而改变确定性时序（PF3 等精确契约回归）。
function industrialApproachSpots(v) {
  const spots = workSpots(v);
  for (const w of villagers) {
    if (w !== v && ['return', 'toSupply'].includes(w.state) && w.path?.length) spots.push(w.path.at(-1));
  }
  return spots;
}
function industrialDepotApproach(v) {
  const spots = industrialApproachSpots(v);
  const geom = depotGeometry();
  const candidates = [];
  for (const k of geom.ring) {
    const t = grid[k];
    if (freeStation(spots, t.wx, t.wz)) candidates.push({ x: t.wx, z: t.wz, store: null });
  }
  let ap = reachableApproach(v, candidates);
  if (ap) return ap;
  // 保留原生产兜底：所有首选环位被占时允许共享堆场交付点。
  return reachableApproach(v, geom.depot.map(k => ({ x: grid[k].wx, z: grid[k].wz, store: null })));
}
// 工业堆场边界即交互面：复用共享的 buildingAccessBoundaryCells（四边 12 格），
// 不复制原型里只覆盖南侧的手写 accessPoints，也不依赖实验用 __buildingAccess 开关。
function industrialWarehouseStopApproach(v, b) {
  if (!b || b.removed || b.progress < 1 || b.type !== 'warehouse') return null;
  const spots = industrialApproachSpots(v);
  const cells = buildingAccessBoundaryCells(b);
  const free = [];
  for (const c of cells) if (freeStation(spots, c.x, c.z)) free.push({ x: c.x, z: c.z, store: b });
  let ap = reachableApproach(v, free);
  if (ap) return ap;
  return reachableApproach(v, cells.map(c => ({ x: c.x, z: c.z, store: b })));
}
function industrialSourceApproach(v, store) {
  return store ? industrialWarehouseStopApproach(v, store) : industrialDepotApproach(v);
}
// 为建筑输入/施工选择“来源 → 目的地”总路线最短的真实来源。
// 规则与正式配方补料数量配合：
// * 有任一单源足够覆盖本次目标时，只在整批来源里选总路线成本最低的（避免新增仓库把完整批次拆碎）。
// * 没有任何单源够整批时，优先库存最多的可达来源，按实际库存发部分批次；
//   这部分规则由调用方先决定“是否允许部分补料”（例如本地已有 1 矿才允许补 1 矿）。
function industrialPickSource(v, dest, kind, desiredAmount, opts = {}) {
  if (!industrialWarehouseSlots(kind)) return null;
  const target = Number(desiredAmount) || 0;
  const limit = Number.isFinite(opts.maxAmount) ? Math.max(0, Number(opts.maxAmount)) : Infinity;
  const cap = Math.min(target, limit);
  if (!(cap > 1e-9)) return null;
  const options = [];
  const consider = store => {
    const stock = store ? industrialWarehouseStored(store, kind) : Math.max(0, Number(resources[kind]) || 0);
    if (!(stock > 1e-9)) return;
    const apV = industrialSourceApproach(v, store);
    if (!apV) return;
    const from = { x: apV.x, z: apV.z, path: [] };
    const apD = dest ? (dest.progress >= 1 ? buildingApproach(dest, from, 'input') : siteApproach(dest, from)) : null;
    if (dest && !apD) return;
    const cost = (Number(apV.pathCost) || 0) + (Number(apD?.pathCost) || 0);
    const amount = Math.min(cap, stock);
    options.push({
      store: store || null, apV, apD, stock, amount, cost,
      perUnit: cost / Math.max(amount, 1e-9), id: store ? store.id : -1,
    });
  };
  consider(null);
  for (const b of industrialWarehouses()) consider(b);
  if (!options.length) return null;
  const full = options.filter(o => o.stock + 1e-9 >= cap);
  if (full.length) {
    full.sort((a, b) => a.cost - b.cost || a.id - b.id);
    return full[0];
  }
  options.sort((a, b) => (b.stock - a.stock) || (a.perUnit - b.perUnit) || (a.cost - b.cost) || (a.id - b.id));
  return options[0];
}
// 将工业批次绑定到目的地仓库或中央堆场，并按剩余容量写入预留。
function industrialBindDestination(lot, store) {
  if (!lot) return;
  // 先确保索引就绪，再扣减旧贡献；否则随后的 room 查询会在批次仍为旧状态时建索引。
  industrialReservedIndexEnsure();
  industrialReservedIndexRemoveLot(lot);
  if (store && store.type === 'warehouse' && industrialWarehouses().includes(store)) {
    lot.store = store;
    const room = industrialWarehouseRoom(store, lot.kind, lot, { respectAccept: true });
    lot.reserved = Math.min(Math.max(0, Number(lot.amount) || 0), Math.max(0, room));
  } else {
    lot.store = null;
    lot.reserved = 0;
  }
  industrialReservedIndexAddLot(lot);
  markDispatchDirty('industrialWarehouse.bindDestination');
}

// 建筑补料数量：保持既有“整批补料优先”的契约，同时允许本地已有在途/库存时的合理少补。
// 关键修复：本地没有该原料时，不因为“全村总量不足整批”就改发 1 单位；那正是原型补料趟数
// 从 20 涨到 38 的机制来源。此时保持等待，直到单个可达来源能凑够一个配方批（或降级到 batch）。
function industrialInputSupplyAmount(b, entry, key) {
  const refill = entry.refill || entry.batch;
  let amount = Math.min(refill, buildingInputRoom(b, key), key === 'wood' ? woodcutterOrderNeed(b) : Infinity);
  if (!(amount > 1e-8)) return 0;
  if (buildingCanTakeGlobalInput(b, key, amount)) return amount;
  if (amount > entry.batch && buildingCanTakeGlobalInput(b, key, entry.batch)) return entry.batch;
  if (industrialWarehouseSlots(key)) {
    const local = Math.max(0, Number(buildingInputStock(b, key)) || 0);
    const have = local + buildingInputIncoming(b, key);
    if (have > 1e-9) {
      const partial = Math.min(amount, Math.max(0, industrialAvailableForSupply(key)));
      if (partial > 1e-8) return partial;
    }
  }
  return 0;
}

// 拆除工业堆场：库存释放回中央堆场（工业物资无中央上限，不会丢失）；
// 指向该仓的未送达批次解除绑定，之后按中央/其他可达仓库重新投递；施工携带者取消时回退中央。
function industrialWarehouseOnDemolish(b) {
  if (!b || b.type !== 'warehouse' || b.progress < 1) return;
  industrialWarehouseNormalize(b);
  for (const kind of INDUSTRIAL_WAREHOUSE_KINDS) {
    const amount = industrialWarehouseStored(b, kind);
    if (amount > 1e-8) {
      resources[kind] = (Number(resources[kind]) || 0) + amount;
      b.storage[kind] = 0;
    }
  }
  for (const l of groundLots) {
    if (l && l.store === b && !l.dest && !l.mill) {
      delete l.store;
      delete l.reserved;
    }
  }
  for (const v of villagers) if (v && v.woodSourceStore === b) delete v.woodSourceStore;
  industrialReservedIndexInvalidate();
  markDispatchDirty('industrialWarehouse.demolish');
}
function industrialWarehouseBindForEmergency(lot, store) {
  // 供 foodDeliveryApproach 工业分支复用：无路线变化时不重复失效缓存。
  const cur = Object.prototype.hasOwnProperty.call(lot, 'store') ? lot.store : undefined;
  const next = store || null;
  if (cur === next && (next === null || (lot.reserved || 0) >= Math.min(lot.amount || 0, 2) - 1e-9)) return;
  industrialBindDestination(lot, next);
}

function industrialWarehouseStats() {
  const cached = !_dispatchCacheDisabled && _dispatchReadCache;
  let stored = { wood: 0, stone: 0, ore: 0 }, reserved = 0, room = 0, count = 0;
  for (const b of industrialWarehouses()) {
    count++;
    industrialWarehouseNormalize(b);
    stored.wood += b.storage.wood;
    stored.stone += b.storage.stone;
    stored.ore += b.storage.ore;
    reserved += industrialWarehouseReservedTotal(b, null);
    room += Math.max(0, industrialWarehouseCapacity() - industrialWarehouseStoredTotal(b) - industrialWarehouseReservedTotal(b, null));
  }
  let reservedByKind;
  if (cached) {
    const byKind = industrialReservedIndexEnsure().warehouseByKind;
    reservedByKind = { wood: byKind.wood, stone: byKind.stone, ore: byKind.ore };
  } else {
    reservedByKind = { wood: 0, stone: 0, ore: 0 };
    for (const l of groundLots) {
      if (!l || l.dest || l.mill || l.store?.type !== 'warehouse' || !industrialWarehouseSlots(l.kind)) continue;
      reservedByKind[l.kind] += Math.max(0, Number(l.reserved) || 0);
    }
  }
  return {
    count,
    capacityPer: industrialWarehouseCapacity(),
    stored,
    storedTotal: stored.wood + stored.stone + stored.ore,
    reserved,
    room,
    reservedByKind,
  };
}

// ===== 公开入口 / UI =====
p2.setWarehouseAccept = function (b, kind, enabled) {
  if (!b || b.type !== 'warehouse' || b.progress < 1 || !industrialWarehouseSlots(kind)) return false;
  industrialWarehouseNormalize(b);
  const next = !!enabled;
  if (b.accept[kind] === next) {
    refreshHUD();
    return true;
  }
  b.accept[kind] = next;
  markDispatchDirty('warehouse.accept');
  refreshHUD();
  if (selected && selected.type === 'warehouse' && typeof refreshInspect === 'function') refreshInspect(selected);
  return true;
};
p2.isWarehouseAccept = function (b, kind) {
  return industrialWarehouseAccepts(b, kind);
};
p2.industrialWarehouseStored = industrialWarehouseStored;
p2.refreshWarehouseControls = function (b) {
  if (typeof document === 'undefined') return;
  const box = $('warehouseControls');
  if (!box) return;
  const show = !!(b && b.type === 'warehouse' && b.progress >= 1);
  box.hidden = !show;
  if (!show) return;
  industrialWarehouseNormalize(b);
  const byReserved = industrialWarehouseReservedByKind(b);
  const fmt = v => { const x = Math.round((Number(v) || 0) * 10) / 10; return Number.isInteger(x) ? String(x) : x.toFixed(1); };
  for (const kind of INDUSTRIAL_WAREHOUSE_KINDS) {
    const btn = box.querySelector(`[data-warehouse-kind="${kind}"]`);
    if (!btn) continue;
    const on = industrialWarehouseAccepts(b, kind);
    btn.setAttribute('aria-checked', String(on));
    const state = btn.querySelector('small');
    const rs = byReserved[kind] || 0;
    if (state) state.textContent = (on ? '接收中' : '已停收') + ' · 存 ' + fmt(industrialWarehouseStored(b, kind)) + (rs > 0 ? ' · 途 ' + fmt(rs) : '');
  }
  const summary = $('warehouseSummary');
  if (summary) {
    const total = industrialWarehouseStoredTotal(b);
    const reserved = industrialWarehouseReservedTotal(b, null);
    const cap = industrialWarehouseCapacity();
    const room = Math.max(0, cap - total - reserved);
    const stopped = INDUSTRIAL_WAREHOUSE_KINDS.filter(k => !industrialWarehouseAccepts(b, k)).map(k => INDUSTRIAL_WAREHOUSE_KIND_LABELS[k]);
    summary.textContent = `容量 ${fmt(total)} / ${fmt(cap)} · 在途预留 ${fmt(reserved)} · 剩余 ${fmt(room)}` +
      (room <= 1e-9 ? '（已满，暂停接收新批次）' : '') +
      (stopped.length ? ` · 已停收：${stopped.join('、')}` : '');
  }
};

if (typeof document !== 'undefined' && $('warehouseControls')) {
  for (const kind of INDUSTRIAL_WAREHOUSE_KINDS) {
    const btn = $('warehouseControls').querySelector(`[data-warehouse-kind="${kind}"]`);
    if (!btn) continue;
    btn.onclick = () => {
      const b = selected && selected.type === 'warehouse' ? selected : null;
      if (!b) return;
      const next = !industrialWarehouseAccepts(b, kind);
      if (p2.setWarehouseAccept(b, kind, next)) {
        message(`工业堆场已${next ? '允许' : '停止'}接收${INDUSTRIAL_WAREHOUSE_KIND_LABELS[kind]}。${next ? '' : '已有库存仍可正常取用。'}`);
        if (typeof save === 'function') save();
      }
    };
  }
}

p2.addBuildButton('warehouse', '🏭 工业堆场 · 8木5石');
p2.pages.newBuild.push([
  'warehouse', '工业堆场', buildCostText('warehouse'),
  '3×3 工业堆场，容量 60；储存木材、石材、矿石，三种物资可独立开关接收。关闭接收后已有库存仍可取用。无需岗位。',
]);
p2.pages.overviewLines.push(function () {
  const st = industrialWarehouseStats();
  if (!st.count) return '';
  const n = x => Number((Number(x) || 0).toFixed(1));
  return `<span class="overview-ledger">工业堆场 ${st.count} 座 · 容量 ${n(st.storedTotal)}/${st.count * st.capacityPer}（在途预留 ${n(st.reserved)}） · 木材 ${n(st.stored.wood)} · 石材 ${n(st.stored.stone)} · 矿石 ${n(st.stored.ore)}</span>`;
});
p2.afterLoad.push(function () {
  for (const b of buildings) if (b && b.type === 'warehouse') industrialWarehouseNormalize(b);
  markDispatchDirty('industrialWarehouse.afterLoad');
});
