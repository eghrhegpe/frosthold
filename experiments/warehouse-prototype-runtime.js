// In-memory warehouse experiment patch (appended to game source by the experiment host).
// Does not change production src/, renderer, or public GameAPI contracts unless explicitly
// booted with this patch. Old barn remains a food-only store.
 const __whCfg = globalThis.__whConfig || {};
 const __whCap = Number.isFinite(Number(__whCfg.capacity)) && Number(__whCfg.capacity) > 0 ? Number(__whCfg.capacity) : 60;
 const __whAcceptsKinds = ['wood', 'ore'];
const __whStats = {
 deposited: {wood: 0, ore: 0}, depositTrips: 0,
 inputFromWarehouse: {wood: 0, ore: 0}, inputTripsFromWarehouse: 0,
 constructionFromWarehouse: 0, constructionTripsFromWarehouse: 0,
 spendFromWarehouse: 0, withdrawFromCentral: 0
};
 buildingDefs.warehouse = {
  label: '工业仓库（实验）', cost: {wood: 8, stone: 5}, w: 3, d: 3, jobs: 0,
  desc: '实验工业仓库：只储存木材与铁矿石，不增加食物仓容。',
  storage: {capacity: __whCap, accepts: __whAcceptsKinds.slice()},
  accessPoints: [{x: -1, z: 1.5, role: 'storage'}, {x: 0, z: 1.5, role: 'storage'}, {x: 1, z: 1.5, role: 'storage'}]
 };
 if (typeof registerBuildingModel === 'function' && typeof genericBuildingModel === 'function') registerBuildingModel('warehouse', genericBuildingModel);
 function __whAccepts(kind) { return __whAcceptsKinds.includes(kind); }
 function __whEnsure(b) {
  if (!b) return null;
  if (!b.storage || typeof b.storage !== 'object') b.storage = {};
  for (const k of __whAcceptsKinds) {
   const v = Number(b.storage[k]);
   b.storage[k] = Number.isFinite(v) && v > 0 ? v : 0;
  }
  return b.storage;
 }
 function __whAll() {
  return buildings.filter(b => b && b.type === 'warehouse' && !b.removed && b.progress >= 1);
 }
 function __whActive() {
  return __whAll().filter(b => b.active !== false);
 }
 function __whStored(b, kind) {
  if (!b || !__whAccepts(kind)) return 0;
  __whEnsure(b);
  return Math.max(0, Number(b.storage[kind]) || 0);
 }
 function __whStoredTotal(b) {
  if (!b) return 0;
  let n = 0;
  for (const k of __whAcceptsKinds) n += __whStored(b, k);
  return n;
 }
 function __whReservedTotal(b, except) {
  if (!b) return 0;
  let n = 0;
  for (const l of groundLots) {
   if (!l || l === except || l.store !== b || !__whAccepts(l.kind) || l.dest || l.mill) continue;
   n += Math.max(0, Number(l.reserved) || 0);
  }
  return n;
 }
 function __whRoom(b, kind, except) {
  if (!b) return Infinity;
  if (!__whAccepts(kind)) return 0;
  const c = Number(buildingDefs.warehouse.storage?.capacity ?? __whCap) || 0;
  return Math.max(0, c - __whStoredTotal(b) - __whReservedTotal(b, except));
 }
 function __whWarehouseTotal(kind) {
  if (!__whAccepts(kind)) return 0;
  let n = 0;
  for (const b of __whAll()) n += __whStored(b, kind);
  return n;
 }
 function __whTotal(kind) {
  const central = Math.max(0, Number(resources[kind]) || 0);
  return central + __whWarehouseTotal(kind);
 }
 function __whTake(store, kind, amount) {
  const take = Math.max(0, Number(amount) || 0);
  if (!(take > 0)) return 0;
  if (!store) {
   const have = Math.max(0, Number(resources[kind]) || 0);
   const got = Math.min(have, take);
   resources[kind] = have - got;
   return got;
  }
  if (!__whAll().includes(store)) return 0;
  const have = __whStored(store, kind);
  const got = Math.min(have, take);
  if (got > 0) { __whEnsure(store); store.storage[kind] = Math.max(0, have - got); }
  return got;
 }
 function __whListSpots(v) {
  const spots = workSpots(v);
  for (const w of villagers) {
   if (w !== v && ['return', 'toSupply'].includes(w.state) && w.path?.length) spots.push(w.path.at(-1));
  }
  return spots;
 }
 function __whDepotApproach(v) {
  const spots = __whListSpots(v);
  const geom = depotGeometry();
  const candidates = [];
  for (const k of geom.ring) {
   const t = grid[k];
   if (freeStation(spots, t.wx, t.wz)) candidates.push({x: t.wx, z: t.wz, store: null});
  }
  const free = reachableApproach(v, candidates);
  if (free) return free;
  return reachableApproach(v, geom.depot.map(k => ({x: grid[k].wx, z: grid[k].wz, store: null})));
 }
 function __whAccessApi() { return globalThis.__buildingAccess || null; }
 function __whAccessActive(b) {
  const api = __whAccessApi(), cfg = api && api.config();
  return !!(api && cfg && b && cfg.building === b.type && cfg.mode && cfg.mode !== 'off');
 }
 function __whBoundaryCandidates(b, spots, purpose) {
  const api = __whAccessApi();
  if (!api) return [];
  const active = __whAccessActive(b);
  const cells = active ? api.cellsFor(b, purpose || 'storage') : api.boundaryCells(b);
  return cells.filter(c => freeStation(spots, c.x, c.z)).map(c => ({...c, store: b}));
 }
 function __whStopApproach(v, b) {
  if (!b || b.removed) return null;
  const spots = __whListSpots(v);
  if (__whAccessActive(b)) {
   const api = __whAccessApi(), cfg = api.config();
   const ap = api.choose(b, v, cfg.mode, 'storage', spots);
   return ap ? {...ap, store: b} : null;
  }
  const cands = __whBoundaryCandidates(b, spots);
  const free = reachableApproach(v, cands);
  if (free) return free;
  const ap = buildingApproach(b, v, 'storage');
  if (ap) return {...ap, store: b};
  return null;
 }
 function __whSourceApproach(v, store, kind) {
  return store ? __whStopApproach(v, store) : __whDepotApproach(v);
 }
 function __whDestApproach(dest, from) {
  if (!dest) return null;
  if (dest.progress >= 1) return buildingApproach(dest, from, 'input');
  return siteApproach(dest, from);
 }
 function __whPickSource(v, dest, kind, desiredAmount, limit = Infinity) {
  const target = Math.min(Number(desiredAmount) || 0, Number.isFinite(limit) ? Number(limit) : Infinity);
  if (!(target > 1e-9)) return null;
  if (!__whAccepts(kind)) return null;
  const opts = [];
  const consider = store => {
   const stock = store ? __whStored(store, kind) : Math.max(0, Number(resources[kind]) || 0);
   if (!(stock > 1e-9)) return;
   const apV = __whSourceApproach(v, store, kind);
   if (!apV) return;
   const from = {x: apV.x, z: apV.z, lot: null};
   const apD = __whDestApproach(dest, from);
   if (dest && !apD) return;
   const cost = (Number(apV.pathCost) || 0) + (Number(apD?.pathCost) || 0);
   const amount = Math.min(target, stock);
   opts.push({store, apV, apD, amount, cost, perUnit: cost / Math.max(amount, 1e-9), full: stock + 1e-9 >= target, id: store ? store.id : -1});
  };
  consider(null);
  for (const b of __whAll()) consider(b);
  if (!opts.length) return null;
  const full = opts.filter(o => o.full);
  const pool = full.length ? full : opts;
  pool.sort((a, b) => full.length ? (a.cost - b.cost || a.id - b.id) : (a.perUnit - b.perUnit || a.cost - b.cost || a.id - b.id));
  return pool[0];
 }
 function __whSiteSupplyApproach(v) {
  const store = v.woodSourceStore;
  if (store && __whAll().includes(store)) { const ap = __whStopApproach(v, store); if (ap) return ap; }
  return __whDepotApproach(v);
 }

 // ----- unified storage destination selection (industrial outputs) -----
 function stockpileApproach(v, anyStore = false) {
  const lot = v.lot;
  if (lot && !lot.dest && !lot.mill && __whAccepts(lot.kind)) {
   const spots = __whListSpots(v);
   const storeFixed = lot.store === null ? null : (lot.store && __whAll().includes(lot.store) ? lot.store : undefined);
   const allowDepot = storeFixed === null || storeFixed === undefined || anyStore;
   const depotCands = [];
   if (allowDepot) {
    const geom = depotGeometry();
    for (const k of geom.ring) {
     const t = grid[k];
     if (freeStation(spots, t.wx, t.wz)) depotCands.push({x: t.wx, z: t.wz, store: null});
    }
   }
   const whCandidates = storeFixed === null ? [] : (storeFixed ? [storeFixed] : __whActive());
   const eligibleWh = [];
   for (const b of whCandidates) {
    if (!__whAll().includes(b)) continue;
    if (!allowDepot && __whRoom(b, lot.kind, lot) < Math.min(lot.amount || 0, 2) - 1e-6) continue;
    if (storeFixed === undefined && __whRoom(b, lot.kind, lot) < Math.min(lot.amount || 0, 2) - 1e-6) continue;
    eligibleWh.push(b);
   }
   if (eligibleWh.some(b => __whAccessActive(b))) {
    const api = __whAccessApi(), cfg = api.config();
    const opts = [];
    if (allowDepot && depotCands.length) {
     const dap = reachableApproach(v, depotCands);
     if (dap) opts.push({ap: {...dap, store: null}, score: Number(dap.pathCost) || 0, order: 0});
    }
    for (const b of eligibleWh) {
     const ap = api.choose(b, v, cfg.mode, 'storage', spots);
     if (ap) opts.push({ap: {...ap, store: b}, score: Number.isFinite(ap._accessScore) ? ap._accessScore : (Number(ap.pathCost) || 0), order: 1});
    }
    opts.sort((a, b) => a.score - b.score || a.order - b.order || ((a.ap.store?.id ?? -1) - (b.ap.store?.id ?? -1)));
    if (opts.length) return opts[0].ap;
    if (anyStore) {
     const geom = depotGeometry();
     const dep = depotCands.length ? depotCands : geom.depot.map(k => ({x: grid[k].wx, z: grid[k].wz, store: null}));
     return reachableApproach(v, dep);
    }
    return null;
   }
   const candidates = depotCands.slice();
   for (const b of eligibleWh) {
    for (const c of __whBoundaryCandidates(b, spots)) candidates.push(c);
   }
   let ap = reachableApproach(v, candidates);
   if (!ap) {
    // Preserve the original stockpile fallback: once every free ring station is occupied
    // (e.g. several haulers returning at once), allow a shared depot stop instead of
    // stranding the carrier in a retry loop. Without this, no-warehouse worlds stop hauling
    // wood/ore while food hauling (below) keeps its own fallback.
    const geom = depotGeometry();
    const dep = geom.depot.map(k => ({x: grid[k].wx, z: grid[k].wz, store: null}));
    ap = reachableApproach(v, dep);
   }
   return ap;
  }
  const eligible = !lot?.foodKind ? () => true :
   !anyStore && lot.store !== undefined ? store => lot.store === store : storageLotEligibility(lot);
  const depotEligible = eligible(null);
  const spots = workSpots(v);
  for (const w of villagers) {
   if (w !== v && ['return', 'toSupply'].includes(w.state) && w.path?.length) spots.push(w.path.at(-1));
  }
  const candidates = [];
  const geom = depotGeometry();
  if (depotEligible) for (const k of geom.ring) {
   const t = grid[k];
   if (freeStation(spots, t.wx, t.wz)) candidates.push({x: t.wx, z: t.wz});
  }
  const extra = [];
  if (v.lot?.foodKind) for (const b of buildings) {
   if ((b.type !== 'granary' && b.type !== 'barn') || b.progress !== 1 || !eligible(b)) continue;
   for (const side of [-1, 1]) for (const offset of [-.5, .5]) {
    extra.push({x: b.x + side * 1.5, z: b.z + offset, store: b}, {x: b.x + offset, z: b.z + side * 1.5, store: b});
   }
  }
  for (const p of extra) if (freeStation(spots, p.x, p.z)) candidates.push(p);
  const free = reachableApproach(v, candidates);
  if (free) return free;
  if (!depotEligible) return reachableApproach(v, extra);
  return reachableApproach(v, geom.depot.map(k => ({x: grid[k].wx, z: grid[k].wz})).concat(extra));
 }

 // ----- lot reservation / delivery / return -----
 function reserveLot(v, l, path) {
  markDispatchDirty('reserveLot');
  if (l.dest) {
   const destination = buildingApproach(l.dest, v, 'input');
   if (!destination) return false;
   if (!sendVillager(v, l.x, l.z, 'toPickup', null, path)) return false;
   v.lot = l; l.worker = v; markDispatchDirty('reserveLot.worker');
   return true;
  }
  if (l.mill) {
   const destination = buildingApproach(l.mill, v, 'input');
   if (!destination) return false;
   if (!sendVillager(v, l.x, l.z, 'toPickup', null, path)) return false;
   v.lot = l; l.worker = v; markDispatchDirty('reserveLot.worker');
   return true;
  }
  if (l.foodKind) {
   const destination = stockpileApproach({x: l.x, z: l.z, lot: l});
   if (!destination) return false;
   if (!sendVillager(v, l.x, l.z, 'toPickup', null, path)) return false;
   reserveFoodStore(l, destination.store ?? null);
   v.lot = l; l.worker = v; markDispatchDirty('reserveLot.worker');
   return true;
  }
  if (__whAccepts(l.kind)) {
   const destination = stockpileApproach({x: l.x, z: l.z, lot: l});
   if (!destination) return false;
   if (!sendVillager(v, l.x, l.z, 'toPickup', null, path)) return false;
   l.store = destination.store ?? null;
   l.reserved = l.store ? Math.min(l.amount, __whRoom(l.store, l.kind, l)) : 0;
   v.lot = l; l.worker = v; markDispatchDirty('reserveLot.worker');
   return true;
  }
  if (!sendVillager(v, l.x, l.z, 'toPickup', null, path)) return false;
  v.lot = l; l.worker = v; markDispatchDirty('reserveLot.worker');
  return true;
 }
 function foodDeliveryApproach(v) {
  if (v.lot?.dest) {
   const dest = v.lot.dest;
   if (!dest.removed && dest.progress >= 1 && dest.active !== false) return buildingApproach(dest, v, 'input');
   delete v.lot.dest;
  }
  if (v.lot?.mill) {
   const mill = v.lot.mill;
   if (!mill.removed && mill.active !== false) return buildingApproach(mill, v, 'input');
   delete v.lot.mill;
  }
  const current = stockpileApproach(v);
  if (!v.lot?.foodKind) {
   if (current) return current;
   if (v.lot && __whAccepts(v.lot.kind)) {
    const next = stockpileApproach(v, true);
    if (next) {
     v.lot.store = next.store ?? null;
     v.lot.reserved = v.lot.store ? Math.min(v.lot.amount, __whRoom(v.lot.store, v.lot.kind, v.lot)) : 0;
    }
    return next;
   }
   return current;
  }
  if (current) {
   if (v.lot.store === undefined) reserveFoodStore(v.lot, current.store ?? null);
   return current;
  }
  const next = stockpileApproach(v, true);
  if (next) reserveFoodStore(v.lot, next.store ?? null);
  return next;
 }
 function finishLot(v) {
  markDispatchDirty('finishLot');
  const l = v.lot;
  if (l.dest) {
   const dest = l.dest;
   if (dest && buildingAcceptsInput(dest, l.kind) && (!l.destKey || l.destKey === l.kind)) {
    ensureBuildingInputs(dest);
    dest.inputs[l.kind] = (Number(dest.inputs[l.kind]) || 0) + l.amount;
    groundLots.splice(groundLots.indexOf(l), 1); leaveLot(v); return;
   }
   delete l.dest; delete l.destKey;
   const key = l.kind === 'hunter' ? 'food' : l.kind === 'tool' ? 'tools' : l.kind;
   if (key === 'flour') {
    const gain = p2.flour.add(Math.min(l.amount, l.reserved ?? l.amount), l.store, l);
    l.amount = Math.max(0, l.amount - gain);
    if (l.amount < 1e-8) { groundLots.splice(groundLots.indexOf(l), 1); leaveLot(v); return; }
    leaveLot(v); return;
   }
   resources[key] = (Number(resources[key]) || 0) + l.amount;
   groundLots.splice(groundLots.indexOf(l), 1); leaveLot(v); return;
  }
  if (l.mill) {
   if (!l.mill.removed) l.mill.millGrain = (l.mill.millGrain || 0) + l.amount;
   if (!l.mill.removed) { groundLots.splice(groundLots.indexOf(l), 1); leaveLot(v); return; }
   delete l.mill; delete l.store;
  }
  const key = l.kind === 'hunter' ? 'food' : l.kind === 'tool' ? 'tools' : l.kind;
  let gain = l.amount;
  if (key === 'wood' || key === 'ore') {
   const destStore = l.store && __whAll().includes(l.store) ? l.store : null;
   if (destStore) {
    const room = __whRoom(destStore, key, l);
    gain = Math.min(gain, Math.max(0, room));
    if (gain > 0) {
     __whEnsure(destStore);
     destStore.storage[key] = Math.max(0, (Number(destStore.storage[key]) || 0) + gain);
     deliveries[key] = (deliveries[key] || 0) + gain;
     __whStats.deposited[key] += gain; __whStats.depositTrips++;
    }
    v.carryLeather = 0;
    l.amount = Math.max(0, l.amount - gain);
    if (l.amount < 1e-8) groundLots.splice(groundLots.indexOf(l), 1);
    leaveLot(v);
    return;
   }
   if (l.store && !destStore) { delete l.store; delete l.reserved; }
  }
  if (key === 'food') {
   gain = p2.food.add(l.foodKind, Math.min(gain, l.reserved ?? gain), l.store, l);
   deliveries.food = (deliveries.food || 0) + gain;
  } else if (key === 'flour') {
   gain = p2.flour.add(Math.min(gain, l.reserved ?? gain), l.store, l);
   deliveries.flour = (deliveries.flour || 0) + gain;
  } else if (key === 'rawGrain') {
   gain = p2.food.add('grain', Math.min(gain, l.reserved ?? gain), l.store, l);
   deliveries.rawGrain = (deliveries.rawGrain || 0) + gain;
  } else {
   if (key === 'tools') gain = Math.min(gain, Math.max(0, p2ToolCap() - resources.tools));
   resources[key] += gain;
   deliveries[key] = (deliveries[key] || 0) + gain;
  }
  if (lesson) lessonReceipt(l, gain);
  if (l.leather && (l.kind !== 'hunter' || l.amount - gain < 1e-8)) {
   resources.leather += l.leather; deliveries.leather += l.leather; l.leather = 0;
  }
  v.carryLeather = 0;
  l.amount -= gain;
  if (l.amount < 1e-8) groundLots.splice(groundLots.indexOf(l), 1);
  leaveLot(v);
 }

 // ----- global input availability & building supply source -----
 function buildingGlobalInputAvailable(key, amount) {
  if (key === 'flour') return p2.flour.total() + 1e-9 >= amount;
  if (key === 'wood') return woodPolicy.available() + 1e-9 >= amount;
  if (key === 'firewood') return firewoodHousingStock() - amount + 1e-9 >= firewoodHousingReserve();
  if (key === 'ore') return __whTotal('ore') + 1e-9 >= amount;
  return (Number(resources[key]) || 0) + 1e-9 >= amount;
 }
 function offerBuildingInputLot(v, b, key) {
  if (b?.type === 'woodcutter' && !buildingWantsInputSupply(b)) return null;
  const entry = buildingInputEntry(b, key);
  if (!entry || !(buildingHasInputBuffer(b) || entry.housing)) return null;
  const refill = entry.refill || entry.batch;
  let amount = Math.min(refill, buildingInputRoom(b, key), key === 'wood' ? woodcutterOrderNeed(b) : Infinity);
  if (!(amount > 1e-8)) return null;
  if (!buildingCanTakeGlobalInput(b, key, amount)) {
   if (amount > entry.batch && buildingCanTakeGlobalInput(b, key, entry.batch)) amount = entry.batch;
   else if (__whAccepts(key)) {
    const avail = key === 'wood' ? woodPolicy.available() : __whTotal(key);
    if (avail > 1e-7) amount = Math.min(amount, avail);
    else return null;
    if (!buildingCanTakeGlobalInput(b, key, amount)) return null;
   } else return null;
  }
  if (b.removed || b.progress < 1 || b.active === false) return null;
  if (!buildingApproach(b, v, 'input')) return null;
  let source = null, store = undefined, lotAmount = amount;
  if (key === 'flour') {
   for (const candidate of [null, ...granaries()]) {
    if (storedFlour(candidate) + 1e-9 < amount) continue;
    const ap = candidate ? buildingApproach(candidate, v, 'storage') : stockpileApproach(v);
    if (ap) { source = ap; store = candidate; break; }
   }
  } else if (__whAccepts(key)) {
   const pick = __whPickSource(v, b, key, amount);
   if (pick) {
    source = pick.apV; store = pick.store;
    lotAmount = pick.amount;
    if (!buildingCanTakeGlobalInput(b, key, lotAmount)) {
     const avail = key === 'wood' ? woodPolicy.available() : __whTotal(key);
     lotAmount = Math.min(lotAmount, Math.max(0, avail));
     if (!(lotAmount > 1e-7) || !buildingCanTakeGlobalInput(b, key, lotAmount)) return null;
    }
   }
  } else {
   source = stockpileApproach(v);
   store = undefined;
  }
  if (!source) return null;
  const lot = {
   id: groundLotId(), x: source.x, z: source.z, amount: lotAmount, kind: key,
   foodKind: key === 'flour' ? 'flour' : key === 'grain' ? 'grain' : undefined,
   since: gameTime - .75, dest: b, destKey: key,
  };
  if (key === 'flour') lot.kind = 'flour';
  if (!reserveLot(v, lot, source.path)) return null;
  if (key === 'flour') {
   const took = p2.flour.consume(lotAmount, store);
   if (took + 1e-9 < lotAmount) {
    lot.amount = Math.max(0, took);
    if (!(lot.amount > 1e-8)) { leaveLot(v); v.state = 'idle'; v.path = []; return null; }
   }
  } else if (__whAccepts(key)) {
   const took = __whTake(store, key, lotAmount);
   if (store && took > 0) { __whStats.inputFromWarehouse[key] += took; __whStats.inputTripsFromWarehouse++; }
   if (took + 1e-9 < lotAmount) {
    lot.amount = Math.max(0, took);
    if (!(lot.amount > 1e-8)) { leaveLot(v); v.state = 'idle'; v.path = []; return null; }
   }
  } else { /* handled below for key wood if not accepted (never) */ }
  if (key !== 'flour' && !__whAccepts(key)) {
   resources[key] = Math.max(0, (Number(resources[key]) || 0) - lotAmount);
  }
  lot.reserved = lot.amount;
  groundLots.push(lot);
  syncDrops();
  return lot;
 }
 function oreSupplyState(t) {
  const central = Math.max(0, Number(resources.ore) || 0);
  const whOre = __whWarehouseTotal('ore');
  const eligible = new Set();
  let local = 0, committedLocal = 0, pending = 0, committedTransit = 0, unbound = 0;
  for (const b of buildings) {
   if (b.removed) continue;
   const amount = buildingInputStock(b, 'ore') || 0;
   local += amount;
   if (smithSupplyEnabled(b) && t.stock < smithToolGoal(b, t)) {
    eligible.add(b); committedLocal += amount;
   }
  }
  for (const l of groundLots) if (l.kind === 'ore') {
   const amount = Math.max(0, Number(l.amount) || 0);
   pending += amount;
   if (!l.dest) unbound += amount;
   else if (eligible.has(l.dest)) committedTransit += amount;
  }
  const committed = committedLocal + committedTransit;
  return {stock: central + whOre + unbound + committed, central, warehouse: whOre, unbound, committedLocal, committedTransit,
   local, pending, physicalStock: central + whOre + local + pending,
   strandedLocal: local - committedLocal, strandedTransit: pending - unbound - committedTransit};
 }

 function offerBuildingInputSupply(v, targets, tried, urgent = false) {
  if (!v || !Array.isArray(targets) || !targets.length) return false;
  const candidates = [];
  for (const b of targets) {
   if (!b || b.removed || b.progress < 1 || b.active === false || !buildingHasInputBuffer(b)) continue;
   if (tried?.has(b)) continue;
   if (!buildingWantsInputSupply(b)) continue;
   for (const entry of buildingInputEntries(b.type, b.variant)) {
    const have = (buildingInputStock(b, entry.key) || 0) + buildingInputIncoming(b, entry.key);
    if (urgent && have + 1e-9 >= entry.need) continue;
    const room = buildingInputRoom(b, entry.key);
    if (room + 1e-9 < entry.batch) continue;
    let orderAmount = Math.min(entry.refill || entry.batch, room, entry.key === 'wood' ? woodcutterOrderNeed(b) : Infinity);
    if (!(orderAmount > 1e-8)) continue;
    if (!buildingCanTakeGlobalInput(b, entry.key, orderAmount)) {
     if (orderAmount > entry.batch && buildingCanTakeGlobalInput(b, entry.key, entry.batch)) orderAmount = entry.batch;
     else if (__whAccepts(entry.key)) {
      const avail = entry.key === 'wood' ? woodPolicy.available() : __whTotal(entry.key);
      if (avail > 1e-7) orderAmount = Math.min(orderAmount, avail);
      else continue;
      if (!buildingCanTakeGlobalInput(b, entry.key, orderAmount)) continue;
     } else continue;
    }
    candidates.push({b, entry, d: Math.hypot(b.x - v.x, b.z - v.z)});
   }
  }
  candidates.sort((a, b) => a.d - b.d || Number(b.entry.primary) - Number(a.entry.primary));
  for (const {b, entry} of candidates) {
   if (offerBuildingInputLot(v, b, entry.key)) { tried?.add(b); return true; }
  }
  return false;
 }

 // ----- wood policy across central + industrial warehouses -----
 Object.assign(woodPolicy, {
  available({emergency = false} = {}) {
   return Math.max(0, __whTotal('wood') - reservedWood() - (emergency ? 0 : this.playerReserve()));
  },
  canSpend(amount, options) {
   return Number.isFinite(amount) && amount >= 0 && amount <= this.available(options);
  },
  spend(amount, options) {
   if (!this.canSpend(amount, options)) return false;
   let left = amount;
   const central = Math.max(0, Number(resources.wood) || 0);
   const takeC = Math.min(left, central);
   resources.wood = central - takeC;
   left -= takeC;
   if (left > 1e-9) {
    for (const b of __whAll()) {
     if (left <= 1e-9) break;
     const got = __whTake(b, 'wood', left);
     __whStats.spendFromWarehouse += got;
     left -= got;
    }
   }
   return left <= 1e-7;
  },
  shortage(cost) {
   return this.canSpend(cost) ? '' : __whTotal('wood') < cost ? '缺木材' : '木材已预留';
  },
  deliverable(b) {
   if (!b || b.removed || b.progress >= 1 || !remainingWood(b) || !buildings.includes(b)) return 0;
   return Math.min(remainingWood(b), Math.max(0, __whTotal('wood') - reservedWood(b) - this.playerReserve()));
  },
  withdrawForBuilding(b, amount, sourceStore) {
   if (!Number.isFinite(amount) || amount <= 0) return 0;
   const site = b;
   const avail = site ? Math.max(0, __whTotal('wood') - reservedWood(site) - this.playerReserve()) : 0;
   if (!(avail > 0)) return 0;
   if (sourceStore && sourceStore.type === 'warehouse' && __whAll().includes(sourceStore)) {
    const take = Math.min(amount, remainingWood(site), avail, __whStored(sourceStore, 'wood'));
    if (!(take > 0)) return 0;
    __whTake(sourceStore, 'wood', take);
    __whStats.constructionFromWarehouse += take;
    site.materialsInTransit = (site.materialsInTransit || 0) + take;
    return take;
   }
   const take = Math.min(amount, remainingWood(site), avail, Math.max(0, Number(resources.wood) || 0));
   if (!(take > 0)) return 0;
   __whStats.withdrawFromCentral += take;
   resources.wood -= take;
   site.materialsInTransit = (site.materialsInTransit || 0) + take;
   return take;
  },
  cancelDelivery(v, site = ['toSupply', 'toSite'].includes(v.state) ? v.job : null) {
   if (!site || v.carry !== 'wood') return;
   const amt = Math.max(0, Number(v.carryAmount) || 0);
   const source = v.woodSourceStore;
   if (amt > 0) {
    if (source && source.type === 'warehouse' && __whAll().includes(source)) {
     const room = __whRoom(source, 'wood', null);
     const back = Math.min(amt, Math.max(0, room));
     if (back > 0) { __whEnsure(source); source.storage.wood = Math.max(0, Number(source.storage.wood) || 0) + back; }
     if (amt - back > 1e-9) resources.wood = Math.max(0, Number(resources.wood) || 0) + (amt - back);
    } else {
     resources.wood = Math.max(0, Number(resources.wood) || 0) + amt;
    }
   }
   site.materialsInTransit = Math.max(0, (Number(site.materialsInTransit) || 0) - amt);
   v.carry = null; v.carryAmount = 0; v.cargo.visible = false;
   delete v.woodSourceStore;
  }
 });

 // ----- construction supply source selection -----
 function offerSiteSupply(v, sites, index) {
  if (!(__whTotal('wood') > 0)) return false;
  let site, distance = Infinity;
  for (const b of sites) {
   if (site && (b.priority || 1) < (site.priority || 1)) break;
   if (!needsCarrier(b, index)) continue;
   const d = Math.hypot(b.x - v.x, b.z - v.z);
   if (d < distance) { distance = d; site = b; }
  }
  if (!site) return false;
  const want = Math.min(WOOD_LOAD, remainingWood(site));
  const avail = Math.max(0, __whTotal('wood') - reservedWood(site) - woodPolicy.playerReserve());
  const pick = __whPickSource(v, site, 'wood', want, avail);
  if (!pick) { v.retryAt = gameTime + 3; v.lastBlockReason = '没有可达的木材来源'; return false; }
  if (!sendVillager(v, pick.apV.x, pick.apV.z, 'toSupply', site, pick.apV.path)) return false;
  v.woodSourceStore = pick.store || null;
  if (pick.store) __whStats.constructionTripsFromWarehouse++;
  (site.deliveryWorkers ??= []).push(v);
  return true;
 }

 // expose read-only diagnostics for experiment scripts and mechanism tests
 globalThis.__experimentProbe = {
  ...(globalThis.__experimentProbe || {}),
  cfg: () => ({capacity: Number(buildingDefs.warehouse.storage.capacity), accepts: __whAcceptsKinds.slice()}),
  warehouses: () => __whAll().map(b => ({id: b.id, x: b.x, z: b.z, active: b.active !== false, storage: {...__whEnsure(b)}, roomWood: __whRoom(b, 'wood'), roomOre: __whRoom(b, 'ore'), reservedWood: __whReservedTotal(b), total: __whStoredTotal(b)})),
  stockOf: (id, kind) => { const b = buildings.find(x => x.id === id && x.type === 'warehouse'); return b ? __whStored(b, kind) : null; },
  roomOf: (id, kind) => { const b = buildings.find(x => x.id === id && x.type === 'warehouse'); return b ? __whRoom(b, kind) : null; },
  warehouseTotal: kind => __whWarehouseTotal(kind),
  total: kind => __whTotal(kind),
  central: kind => Math.max(0, Number(resources[kind]) || 0),
  stockpileApproach,
  reserveLot,
  finishLot,
  offerBuildingInputLot,
  offerBuildingInputSupply,
  offerSiteSupply,
  pickSource: __whPickSource,
  siteSupplyApproach: __whSiteSupplyApproach,
  sourceApproach: __whSourceApproach,
  warehouseDef: () => buildingDefs.warehouse,
  warehouseCount: () => __whAll().length,
  stats: () => ({deposited: {...__whStats.deposited}, depositTrips: __whStats.depositTrips, inputFromWarehouse: {...__whStats.inputFromWarehouse}, inputTripsFromWarehouse: __whStats.inputTripsFromWarehouse, constructionFromWarehouse: __whStats.constructionFromWarehouse, constructionTripsFromWarehouse: __whStats.constructionTripsFromWarehouse, spendFromWarehouse: __whStats.spendFromWarehouse, withdrawFromCentral: __whStats.withdrawFromCentral}),
  accessApi: () => __whAccessApi(),
  debugDest: (v, lot) => {
   const spots = __whListSpots(v); const out = {kind: lot.kind, store: lot.store, room: __whAll().map(b => [b.id, __whRoom(b, lot.kind, lot)]), whActive: __whActive().map(b => b.id), whStops: [], depotStops: []};
   const geom = depotGeometry();
   for (const k of geom.ring) { const t = grid[k]; if (freeStation(spots, t.wx, t.wz)) out.depotStops.push([t.wx, t.wz]); }
   for (const b of __whActive()) {
    for (const c of __whBoundaryCandidates(b, spots)) out.whStops.push([c.x, c.z, b.id]);
   }
   out.reach = reachableApproach(v, out.whStops.map(([x,z,id])=>({x,z,store: buildings.find(b=>b.id===id)})))?.store?.id ?? null;
   return out;
  },
  addLot: spec => { const l = {id: groundLotId(), since: gameTime - 2, ...spec}; groundLots.push(l); syncDrops(); return l; },
  pickupPath: (v, l) => { const p = findPath(v.x, v.z, l.x, l.z); if (!p.length && Math.hypot(v.x - l.x, v.z - l.z) > 1e-6) return null; p.push({x: l.x, z: l.z}); return p; },
  findPath: (x1, z1, x2, z2) => findPath(x1, z1, x2, z2),
  walkableAt: (x, z) => walkable(Math.floor(x + HALF_W), Math.floor(z + HALF_H)),
  tileCenter: (ix, iz) => { const t = grid[iz * GRID_W + ix]; return t ? {x: t.wx, z: t.wz} : null; }
 };
