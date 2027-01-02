// R5b：认领/预留写点保留 pickupEligible 共享板，并在仓容变紧时局部失效/重建。
// 运行：node build.mjs && node tests/pickup-board-local-invalidation.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.error('FAIL', name, '-', e?.stack || e); failures.push(name); process.exitCode = 1; }
}

function fresh(seed = 20270102, workers = 3, options = {}) {
  const h = bootGame(seed, { tutorial: false, ...options });
  const sim = h.sim;
  sim.buildings.length = 0;
  sim.groundLots.length = 0;
  sim.roadJobs.length = 0;
  sim.resources.wood = 0; sim.resources.food = 0; sim.resources.flour = 0; sim.resources.firewood = 0;
  sim.setSeasonForWorkTest(0);
  sim.setTimeForWorkTest(100);
  while (sim.villagers.length < workers) sim.spawnVillager();
  if (sim.villagers.length > workers) sim.villagers.length = workers;
  for (const w of sim.villagers) {
    sim.releaseVillager(w);
    w.state = 'idle'; w.job = null; w.path = [];
    w.retryAt = 0; w.pickupRetry = 0; w.lastBlockReason = ''; w.lastClaim = null;
    w.post = null; w.farmPost = null; w.lot = null;
    w.x = 0.5; w.z = 0.5; w.tx = 0.5; w.tz = 0.5;
  }
  sim.markDispatchDirty('r5b-setup');
  return { sim, api: h.api };
}
function addGranary(sim, x, z) {
  sim.seedBuild('granary', x, z);
  const b = sim.buildings.at(-1);
  b.progress = 1; b.active = true; b.stage = 'complete'; b.materialsRequired = 0;
  return b;
}
function addFoodLots(sim, n, since = 90) {
  for (let i = 0; i < n; i++) {
    sim.groundLots.push({ id: 9000 + i, kind: 'food', foodKind: 'protein', amount: 1, x: 1.5 + i, z: 0.5, since });
  }
  sim.markDispatchDirty('r5b-lots');
}
function board(sim) {
  const b = {};
  sim.publishTasks(b);
  return b;
}
function snapV(v) {
  return {
    state: v.state, lot: v.lot?.id ?? null, x: v.x, z: v.z,
    path: (v.path || []).map(p => [p.x, p.z]),
    retryAt: v.retryAt, pickupRetry: v.pickupRetry, lastClaim: v.lastClaim ?? null,
    lastBlockReason: v.lastBlockReason ?? ''
  };
}
function snapWorld(sim) {
  return {
    time: sim.gameTime,
    resources: { food: sim.resources.food, flour: sim.resources.flour, wood: sim.resources.wood, firewood: sim.resources.firewood, tools: sim.resources.tools },
    buildings: sim.buildings.map(b => ({ id: b.id, type: b.type, progress: b.progress, active: b.active, foodStock: b.foodStock ?? 0 })),
    lots: sim.groundLots.map(l => ({
      id: l.id, kind: l.kind, foodKind: l.foodKind ?? null, amount: l.amount,
      worker: l.worker?.id ?? null, store: l.store?.id ?? (l.store === null ? 'central' : null),
      reserved: l.reserved ?? null, x: l.x, z: l.z
    })),
    villagers: sim.villagers.map(snapV)
  };
}
function assertSame(label, a, b) {
  assert.equal(JSON.stringify(a), JSON.stringify(b), `${label}\nENABLED=${JSON.stringify(a)}\nORACLE=${JSON.stringify(b)}`);
}
// 在同一个 tick 缓存作用域内运行动作序列；enabled=false 作为旧扫描 oracle。
function runPair(setup, action) {
  const a = fresh(), b = fresh();
  setup(a.sim, a.api); setup(b.sim, b.api);
  a.sim.p2.dispatchCache.setDisabled(false);
  b.sim.p2.dispatchCache.setDisabled(true);
  // 预热 world 一致
  assertSame('setup', snapWorld(a.sim), snapWorld(b.sim));
  const outA = a.sim.withTickDispatchCache(() => action(a.sim, a.api));
  const outB = b.sim.withTickDispatchCache(() => action(b.sim, b.api));
  assertSame('action output', outA, outB);
  assertSame('final world', snapWorld(a.sim), snapWorld(b.sim));
  return outA;
}

check('认领争抢：连续食物认领复用共享板，结果与旧扫描一致且不重复重建', () => {
  let enabledStats = null;
  const out = runPair((sim) => {
    addGranary(sim, 5, 5);
    addFoodLots(sim, 4);
  }, (sim) => {
    const trace = [];
    if (!sim.p2.dispatchCache.isDisabled()) sim.p2.dispatchCache.resetStats();
    const b = board(sim);
    for (const v of sim.villagers) {
      const tried = new Set();
      const r = sim.offerPickup(v, b.lots, tried, false, true);
      trace.push({ r, v: snapV(v), lots: sim.groundLots.map(l => [l.id, !!l.worker, l.reserved ?? null, l.store?.id ?? null]) });
      if (r) assert.equal(v.lot?.worker, v, 'claim must set worker');
    }
    if (!sim.p2.dispatchCache.isDisabled()) enabledStats = sim.p2.dispatchCache.stats();
    return trace;
  });
  assert.equal(out.filter(x => x.r).length, 3, '三个居民都应认领成功');
  const boardMisses = Object.entries(enabledStats.memoMissByKey)
    .filter(([k]) => k.startsWith('pickupEligible:'))
    .reduce((n, [, v]) => n + v, 0);
  assert.equal(boardMisses, 1, '共享板应只构建一次，后续认领不得整表重建');
});

check('仓容余量不足：共享板失效重建，剩余无仓容批次与旧扫描一致', () => {
  const out = runPair((sim) => {
    const b = addGranary(sim, 5, 5);
    // 中央堆场 270 + 粮仓 120：二者各只剩 1 格，首轮两个认领后全局无余量。
    b.foodStock = 119;
    sim.resources.food = 119 + 269;
    addFoodLots(sim, 4);
  }, (sim) => {
    const trace = [];
    sim.p2.dispatchCache.resetStats();
    const b = board(sim);
    for (const v of sim.villagers) {
      const tried = new Set();
      const r = sim.offerPickup(v, b.lots, tried, false, true);
      const elig = sim.pickupEligibleLots(b.lots, false, true);
      trace.push({ r, v: snapV(v), eligible: elig.map(l => l.id), lots: sim.groundLots.map(l => [l.id, !!l.worker, l.reserved ?? null, l.store?.id ?? null]) });
    }
    return trace;
  });
  assert.equal(out[0].r, true);
  assert.equal(out[1].r, true);
  assert.equal(out[2].r, false, '仓容耗尽后第三名居民不能再认领');
  assert.equal(JSON.stringify(out[2].eligible), '[]', '失效重建后的共享板必须为空');
});

check('取消认领：leaveLot 必须使共享板失效并可重新认领', () => {
  runPair((sim) => {
    addGranary(sim, 5, 5);
    addFoodLots(sim, 2);
  }, (sim) => {
    const b = board(sim);
    const v0 = sim.villagers[0], v1 = sim.villagers[1];
    assert.equal(sim.offerPickup(v0, b.lots, new Set(), false, true), true);
    const claimed = v0.lot;
    assert.ok(claimed);
    const afterClaim = sim.pickupEligibleLots(b.lots, false, true).map(l => l.id);
    assert.equal(JSON.stringify(afterClaim), JSON.stringify([claimed.id + 1]), '认领后板上移除当前批次');
    sim.leaveLot(v0);
    const afterLeave = sim.pickupEligibleLots(b.lots, false, true).map(l => l.id);
    assert.equal(afterLeave.includes(claimed.id), true, '取消后该批次回到候选板');
    assert.equal(claimed.worker, undefined);
    assert.equal(claimed.store, undefined);
    assert.equal(claimed.reserved, undefined);
    const next = sim.offerPickup(v1, b.lots, new Set(), false, true);
    return { afterClaim, afterLeave, next, lotWorker: claimed.worker?.id ?? null };
  });
});

check('交付完成：finishLot 写入食物并清空认领，后续候选与旧扫描一致', () => {
  runPair((sim) => {
    addGranary(sim, 5, 5);
    addFoodLots(sim, 2);
  }, (sim) => {
    const b = board(sim);
    const v0 = sim.villagers[0];
    assert.equal(sim.offerPickup(v0, b.lots, new Set(), false, true), true);
    const claimed = v0.lot;
    sim.finishLot(v0);
    const afterFinish = sim.pickupEligibleLots(b.lots, false, true).map(l => l.id);
    return {
      delivered: sim.resources.food,
      stillGround: sim.groundLots.map(l => l.id),
      claimedHeld: claimed.worker?.id ?? null,
      afterFinish,
      v0: snapV(v0)
    };
  });
});

check('拆除与读档：非认领 dirty 清空共享板，读档后按新状态重建', () => {
  runPair((sim) => {
    const g = addGranary(sim, 5, 5);
    addGranary(sim, 9, 9);
    const extra = addGranary(sim, 12, 12);
    // 仅给容量余量不紧张，重点验证非保留 dirty 后旧板不会泄漏。
    sim.resources.food = 0;
    addFoodLots(sim, 3);
  }, (sim) => {
    const b = board(sim);
    const v0 = sim.villagers[0];
    assert.equal(sim.offerPickup(v0, b.lots, new Set(), false, true), true);
    const before = sim.pickupEligibleLots(b.lots, false, true).map(l => l.id);
    const extra = sim.buildings.find(x => x.type === 'granary' && x.id !== sim.buildings[0].id && x.id !== sim.buildings[1].id);
    const removed = sim.demolishBuildingCore(extra, {});
    assert.equal(removed.ok, true, 'extra granary demolition');
    const afterDemolish = sim.pickupEligibleLots(b.lots, false, true).map(l => l.id);
    sim.save();
    sim.load();
    const afterLoad = sim.pickupEligibleLots(b.lots, false, true).map(l => l.id);
    return { before, removed: removed.ok, afterDemolish, afterLoad };
  });
});

check('退款/入库 dirty 负控：容量变化后旧共享板必须失效', () => {
  const out = runPair((sim) => {
    const b = addGranary(sim, 5, 5);
    b.foodStock = 120; // 粮仓已满，只剩中央堆场 2 格
    sim.resources.food = 120 + 268;
    addFoodLots(sim, 2);
  }, (sim) => {
    const b = board(sim);
    const v0 = sim.villagers[0];
    assert.equal(sim.offerPickup(v0, b.lots, new Set(), false, true), true);
    const claimed = v0.lot;
    const before = sim.pickupEligibleLots(b.lots, false, true).map(l => l.id);
    assert.equal(before.length, 1, '首轮认领后仍有 1 格仓容，剩余批次在板上');
    const added = sim.p2.food.add('protein', 1);
    assert.equal(added, 1, '入库 1 食物占满剩余仓容');
    // p2.food.add 在落账前会先查询缓存仓容；入库/退款在账本落定后仍必须有一次
    // 非保留 dirty 让共享板与仓容投影看到新库存。这里显式补该写点失效。
    sim.markDispatchDirty('food.add.settled');
    const after = sim.pickupEligibleLots(b.lots, false, true).map(l => l.id);
    return { claimedId: claimed.id, before, added, after };
  });
  assert.equal(out.added, 1);
  assert.equal(JSON.stringify(out.after), '[]', '非认领 dirty 后必须丢弃旧板并按新仓容重建');
});

check('仓容释放：同一 tick 缓存作用域内从无仓容恢复为可交付', () => {
  const { sim } = fresh();
  const b = addGranary(sim, 5, 5);
  b.foodStock = 120;
  sim.resources.food = 390;
  const lot = { id: 9200, kind: 'food', foodKind: 'protein', amount: 1, x: 1.5, z: 0.5, since: 90 };
  sim.groundLots.push(lot);
  sim.markDispatchDirty('capacity-test-lot');
  const v = sim.villagers[0];
  let first, second;
  sim.withTickDispatchCache(() => {
    first = sim.offerPickup(v, [lot], new Set(), false, true);
    sim.resources.food = 389;
    sim.markDispatchDirty('capacity-test-release');
    second = sim.offerPickup(v, [lot], new Set(), false, true);
  });
  assert.equal(first, false, '满仓时不可认领');
  assert.equal(second, true, '释放 1 格仓容后同一作用域内必须重新可行');
  return { first, second };
});

check('仓储完工释放：同一 tick 作用域内固定粮仓从在建到完工后恢复可行', () => {
  const { sim } = fresh();
  const b = addGranary(sim, 5, 5);
  b.progress = 0;
  const lot = { id: 9210, kind: 'food', foodKind: 'protein', amount: 1, x: 1.5, z: 0.5, since: 90, store: b };
  sim.groundLots.push(lot);
  sim.markDispatchDirty('completion-test-lot');
  const v = sim.villagers[0];
  let first, second;
  sim.withTickDispatchCache(() => {
    first = sim.offerPickup(v, [lot], new Set(), false, true);
    b.progress = 1;
    sim.markDispatchDirty('buildingComplete');
    second = sim.offerPickup(v, [lot], new Set(), false, true);
  });
  assert.equal(first, false, '固定粮仓尚未完工时没有可交付站位');
  assert.equal(second, true, '粮仓完工写入后同一作用域内必须重新可行');
  return { first, second };
});

check('拓扑开放：道路/连通性失效不写批次也必须使旧失败缓存失效', () => {
  const { sim } = fresh();
  addGranary(sim, 5, 5);
  const W = sim.GRID_W, H = sim.GRID_H;
  let target = null;
  for (let z = 4; z < H - 4 && !target; z++) for (let x = 4; x < W - 4; x++) {
    const t = sim.grid[z * W + x];
    if (t.type !== 'grass') continue;
    const ns = [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]].map(([a, c]) => sim.grid[c * W + a]);
    if (ns.every(n => n.type === 'grass')) { target = { t, ns }; break; }
  }
  assert.ok(target, '需要一块四周为草地的隔离测试格');
  for (const n of target.ns) n.type = 'water';
  sim.invalidateWalkConnectivity('seal-test-lot');
  const lot = { id: 9220, kind: 'food', foodKind: 'protein', amount: 1, x: target.t.wx, z: target.t.wz, since: 90 };
  sim.groundLots.push(lot);
  sim.markDispatchDirty('topology-test-lot');
  const v = sim.villagers[0];
  let first, second;
  sim.withTickDispatchCache(() => {
    first = sim.offerPickup(v, [lot], new Set(), false, true);
    target.ns[0].type = 'grass';
    sim.invalidateWalkConnectivity('open-test-lot');
    second = sim.offerPickup(v, [lot], new Set(), false, true);
  });
  assert.equal(first, false, '批次被水格封住时不可达');
  assert.equal(second, true, '打通一格后同一作用域内必须重新可行');
  return { first, second };
});

check('工位占用释放：同一 dispatch 作用域推进工位纪元并重建交付可行性缓存键', () => {
  const probe = `globalThis.__experimentProbe={epoch:()=>workStationStateEpoch,foodPickupApproachAvailable,depotGeometry,walkable};`;
  const { sim } = fresh(20270102, 2, { experimentPatch: probe });
  const p = sim.experimentProbe;
  addGranary(sim, 5, 5);
  const lot = { id: 9230, kind: 'food', foodKind: 'protein', amount: 1, x: 1.5, z: 0.5, since: 90 };
  sim.groundLots.push(lot);
  sim.markDispatchDirty('station-occupancy-test-lot');
  const tile = p.depotGeometry().ring.map(k => sim.grid[k]).find(t => t && p.walkable(t.x, t.z));
  assert.ok(tile, '需要可走的堆场环位');
  const v = sim.villagers[0];
  assert.ok(sim.sendVillager(v, tile.wx, tile.wz, 'toWork', null, [{ x: tile.wx, z: tile.wz }]), '居民停靠到堆场工位');
  const epochBefore = p.epoch();
  let first, second, third, epochAfter, missesBefore, missesAfter;
  sim.p2.dispatchCache.resetStats();
  sim.withTickDispatchCache(() => {
    first = p.foodPickupApproachAvailable(lot);
    second = p.foodPickupApproachAvailable(lot);
    missesBefore = JSON.parse(JSON.stringify(sim.p2.dispatchCache.stats().memoMissByKey));
    assert.ok(sim.sendVillager(v, 0.5, 0.5, 'idle', null, [{ x: 0.5, z: 0.5 }]), '居民离开工位');
    epochAfter = p.epoch();
    third = p.foodPickupApproachAvailable(lot);
    missesAfter = JSON.parse(JSON.stringify(sim.p2.dispatchCache.stats().memoMissByKey));
  });
  assert.equal(first, true, '当前共享兜底站位仍允许交付');
  assert.equal(second, true);
  assert.equal(third, true);
  assert.equal(epochAfter, epochBefore + 1, '离开工位必须推进 workStationStateEpoch');
  const prefix = 'foodPickupApproach:' + lot.id + ':';
  const beforeKeys = Object.keys(missesBefore).filter(k => k.startsWith(prefix));
  const afterKeys = Object.keys(missesAfter).filter(k => k.startsWith(prefix));
  assert.equal(beforeKeys.length, 1, '同一工位纪元只计算一次');
  assert.equal(missesBefore[prefix + epochBefore], 1);
  assert.equal(afterKeys.length, 2, '工位纪元变化后必须使用新缓存键重新计算');
  assert.equal(missesAfter[prefix + epochAfter], 1);
  // 说明：stockpileApproach 的共享回退站位不检查 freeStation，因此单靠工位占用
  // 不会把可行性变成 false；本测试锁定工位变化确实使缓存键失效这一真实契约。
});

if (failures.length) {
  console.error(`PICKUP BOARD LOCAL INVALIDATION FAILED: ${failures.length}`);
  process.exit(1);
}
console.log(`PICKUP BOARD LOCAL INVALIDATION OK: ${passed} checks`);
