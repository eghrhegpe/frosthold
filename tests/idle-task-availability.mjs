// R5：空闲居民公共无任务事实、拾取共享候选与旧实现对拍。
// 运行：node build.mjs && node tests/idle-task-availability.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.error('FAIL', name, '-', e?.stack || e); failures.push(name); process.exitCode = 1; }
}

function fresh(seed = 20270102) {
  const h = bootGame(seed, { tutorial: false });
  const sim = h.sim;
  sim.setTimeForWorkTest(100);
  for (const w of sim.villagers) sim.releaseVillager(w);
  sim.p2.idleTaskFacts.resetStats();
  return { sim, api: h.api };
}
function clearWorld(sim) {
  sim.buildings.length = 0;
  sim.groundLots.length = 0;
  sim.roadJobs.length = 0;
  sim.resources.wood = 0;
  sim.resources.food = 0;
  sim.resources.flour = 0;
  sim.resources.firewood = 0;
  sim.setSeasonForWorkTest(0);
  sim.markDispatchDirty('r5-clear');
}
function idleVillager(sim) {
  const v = sim.villagers[0];
  v.state = 'idle';
  v.job = null;
  v.path = [];
  v.retryAt = 0;
  v.pickupRetry = 0;
  v.lastBlockReason = '';
  v.lastClaim = null;
  v.post = null;
  v.farmPost = null;
  v.x = 0.5; v.z = 0.5; v.tx = 0.5; v.tz = 0.5;
  return v;
}
function board(sim) {
  const b = {};
  sim.publishTasks(b);
  return b;
}
function snapV(v) {
  return {
    state: v.state, job: v.job?.id ?? null, x: v.x, z: v.z, tx: v.tx, tz: v.tz,
    path: (v.path || []).map(p => [p.x, p.z]), retryAt: v.retryAt, pickupRetry: v.pickupRetry,
    lastBlockReason: v.lastBlockReason, lastClaim: v.lastClaim, post: v.post?.id ?? null,
    farmPost: v.farmPost?.id ?? null, bed: v.bed?.id ?? null, carry: v.carry ?? null,
    interrupt: v.lastInterrupt ? { reason: v.lastInterrupt.reason, time: v.lastInterrupt.time } : null
  };
}
function snapWorld(sim) {
  return {
    time: sim.gameTime,
    lots: sim.groundLots.map(l => ({ id: l.id, kind: l.kind, foodKind: l.foodKind ?? null, amount: l.amount, worker: !!l.worker, x: l.x, z: l.z, since: l.since })),
    buildings: sim.buildings.map(b => ({ id: b.id, type: b.type, progress: b.progress, active: b.active, workers: (b.workers || []).map(w => w.id) })),
    roads: sim.roadJobs.map(j => ({ x: j.x, z: j.z, worker: j.worker?.id ?? null })),
    resources: { wood: sim.resources.wood, food: sim.resources.food, flour: sim.resources.flour, firewood: sim.resources.firewood }
  };
}
function runPair(name, setup, action) {
  const a = fresh();
  const b = fresh();
  a.sim.p2.idleTaskFacts.setDisabled(false);
  b.sim.p2.idleTaskFacts.setDisabled(true);
  setup(a.sim, a.api);
  setup(b.sim, b.api);
  const beforeA = snapWorld(a.sim), beforeB = snapWorld(b.sim);
  const resultA = action(a.sim, a.api);
  const resultB = action(b.sim, b.api);
  const va = snapV(a.sim.villagers[0]), vb = snapV(b.sim.villagers[0]);
  const wa = snapWorld(a.sim), wb = snapWorld(b.sim);
  assert.equal(JSON.stringify(resultA), JSON.stringify(resultB), `${name}: choose/action 返回值不同`);
  assert.equal(JSON.stringify(va), JSON.stringify(vb), `${name}: 村民最终状态不同`);
  assert.equal(JSON.stringify(wa), JSON.stringify(wb), `${name}: 世界最终状态不同\nA=${JSON.stringify(wa)}\nB=${JSON.stringify(wb)}`);
  assert.equal(JSON.stringify(beforeA), JSON.stringify(beforeB), `${name}: 前置世界不确定`);
  return { a, b, resultA, va, wa };
}

check('公共空类别：无建筑/无货物/无道路/非采暖季时新旧选择与副作用一致', () => {
  runPair('empty-public', (sim) => {
    clearWorld(sim);
    idleVillager(sim);
  }, (sim) => {
    const b = board(sim);
    return sim.chooseIdleTask(sim.villagers[0], b);
  });
});

check('磨坊公共前置不满足：无面包房/无粮时跳过且不写 retry', () => {
  runPair('mill-global-empty', (sim) => {
    clearWorld(sim);
    sim.seedBuild('mill', 3, 3);
    const mill = sim.buildings.at(-1);
    mill.progress = 1; mill.active = true; mill.staffLimit = 1; mill.millGrain = 10;
    idleVillager(sim);
  }, (sim) => sim.chooseIdleTask(sim.villagers[0], board(sim)));
});

check('补料公共候选为空：无输入建筑时不产生 offer 副作用', () => {
  runPair('supply-empty', (sim) => {
    clearWorld(sim);
    idleVillager(sim);
  }, (sim) => {
    const b = board(sim);
    const refill = sim.offerBuildingInputSupply(sim.villagers[0], b.supply, new Set(), true);
    const supply = sim.offerBuildingInputSupply(sim.villagers[0], b.supply, new Set(), false);
    return { refill, supply };
  });
});

check('拾取：无仓容食物批次仍按旧逻辑写 haul pickupRetry；urgent/foodOnly 不写', () => {
  runPair('pickup-no-room-retry', (sim) => {
    clearWorld(sim);
    idleVillager(sim);
    sim.resources.food = 1e9;
    sim.groundLots.push({ id: 9001, kind: 'food', foodKind: 'protein', amount: 1, x: 0.5, z: 0.5, since: sim.gameTime });
    sim.markDispatchDirty('r5-lot');
  }, (sim) => {
    const v = sim.villagers[0];
    const b = board(sim);
    const food = sim.offerPickup(v, b.lots, new Set(), false, true);
    const urgent = sim.offerPickup(v, b.lots, new Set(), true, false);
    const haul = sim.offerPickup(v, b.lots, new Set(), false, false);
    return { food, urgent, haul, pickupRetry: v.pickupRetry };
  });
});

check('拾取：已认领批次不参与候选，但普通 haul 保留每秒重试写入', () => {
  runPair('pickup-claimed-retry', (sim) => {
    clearWorld(sim);
    idleVillager(sim);
    sim.groundLots.push({ id: 9002, kind: 'tool', amount: 1, x: 0.5, z: 0.5, since: sim.gameTime, worker: { id: 77 } });
    sim.markDispatchDirty('r5-claimed');
  }, (sim) => {
    const v = sim.villagers[0];
    return sim.chooseIdleTask(v, board(sim));
  });
});

check('拾取：urgent 延迟与 foodOnly 过滤不产生 pickupRetry 副作用', () => {
  runPair('pickup-urgent-delay', (sim) => {
    clearWorld(sim);
    idleVillager(sim);
    sim.groundLots.push({ id: 9003, kind: 'food', foodKind: 'protein', amount: 1, x: 0.5, z: 0.5, since: sim.gameTime });
    sim.markDispatchDirty('r5-delay');
  }, (sim) => {
    const v = sim.villagers[0];
    const b = board(sim);
    const food = sim.offerPickup(v, b.lots, new Set(), false, true);
    const urgent = sim.offerPickup(v, b.lots, new Set(), true, false);
    return { food, urgent, pickupRetry: v.pickupRetry };
  });
});

check('选择器：urgent 公共无仓容时跳过，普通 haul 仍写 pickupRetry', () => {
  runPair('choose-pickup-no-room', (sim) => {
    clearWorld(sim);
    idleVillager(sim);
    sim.resources.food = 1e9;
    sim.groundLots.push({ id: 9005, kind: 'food', foodKind: 'protein', amount: 1, x: 0.5, z: 0.5, since: sim.gameTime });
    sim.markDispatchDirty('r5-choose-no-room');
  }, (sim) => {
    const v = sim.villagers[0];
    const result = sim.chooseIdleTask(v, board(sim));
    return { result, pickupRetry: v.pickupRetry, lastBlockReason: v.lastBlockReason };
  });
});

check('选择器：pickupRetry 冷却期内所有拾取入口早退，且不额外写状态', () => {
  runPair('choose-pickup-cooldown', (sim) => {
    clearWorld(sim);
    idleVillager(sim);
    sim.groundLots.push({ id: 9006, kind: 'tool', amount: 1, x: 1.5, z: 0.5, since: sim.gameTime });
    sim.markDispatchDirty('r5-cooldown');
    sim.villagers[0].pickupRetry = sim.gameTime + 10;
  }, (sim) => {
    const v = sim.villagers[0];
    const result = sim.chooseIdleTask(v, board(sim));
    return { result, pickupRetry: v.pickupRetry, lotWorker: sim.groundLots[0].worker?.id ?? null };
  });
});

check('拾取：可搬运工具批次会被认领，enabled/shared 与 legacy 路径一致', () => {
  runPair('pickup-success', (sim) => {
    clearWorld(sim);
    idleVillager(sim);
    sim.groundLots.push({ id: 9004, kind: 'tool', amount: 1, x: 1.5, z: 0.5, since: sim.gameTime });
    sim.markDispatchDirty('r5-tool');
  }, (sim) => {
    const v = sim.villagers[0];
    const result = sim.chooseIdleTask(v, board(sim));
    return { result, state: v.state, lotWorker: sim.groundLots[0].worker?.id ?? null };
  });
});

check('公共事实按 tick 缓存；markDispatchDirty 后立即重建', () => {
  const { sim } = fresh();
  clearWorld(sim);
  const v = idleVillager(sim);
  const b = board(sim);
  sim.withTickDispatchCache(() => {
    const first = sim.idleTaskPublicEmpty('mill', v, b);
    const second = sim.idleTaskPublicEmpty('mill', v, b);
    assert.equal(first, true);
    assert.equal(second, true);
    const before = sim.pickupEligibleLots(sim.groundLots, false, false);
    assert.equal(before.length, 0);
    sim.groundLots.push({ id: 9200, kind: 'tool', amount: 1, x: 1.5, z: 0.5, since: sim.gameTime });
    sim.markDispatchDirty('r5-new-lot');
    const afterDirty = sim.pickupEligibleLots(sim.groundLots, false, false);
    assert.equal(afterDirty.length, 1);
  });
});

check('新货物落地后下一 tick 可响应；数 tick 序列与旧实现逐位一致', () => {
  const a = fresh(), b = fresh();
  for (const [world, mode] of [[a, false], [b, true]]) {
    clearWorld(world.sim);
    idleVillager(world.sim);
    world.sim.p2.idleTaskFacts.setDisabled(mode);
  }
  const sequence = [
    (sim) => { sim.setTimeForWorkTest(101); return sim.assignIdle(sim.villagers[0], board(sim)); },
    (sim) => {
      sim.setTimeForWorkTest(102);
      sim.groundLots.push({ id: 9100, kind: 'tool', amount: 1, x: 1.5, z: 0.5, since: 102 });
      sim.markDispatchDirty('r5-drop');
      return sim.assignIdle(sim.villagers[0], board(sim));
    },
    (sim) => { sim.setTimeForWorkTest(103); return sim.assignIdle(sim.villagers[0], board(sim)); },
    (sim) => { sim.setTimeForWorkTest(104); return sim.assignIdle(sim.villagers[0], board(sim)); }
  ];
  for (let i = 0; i < sequence.length; i++) {
    const ra = sequence[i](a.sim), rb = sequence[i](b.sim);
    assert.equal(JSON.stringify(ra), JSON.stringify(rb), `tick ${i} assign result`);
    assert.equal(JSON.stringify(snapV(a.sim.villagers[0])), JSON.stringify(snapV(b.sim.villagers[0])), `tick ${i} villager`);
    assert.equal(JSON.stringify(snapWorld(a.sim)), JSON.stringify(snapWorld(b.sim)), `tick ${i} world\nA=${JSON.stringify(snapWorld(a.sim))}\nB=${JSON.stringify(snapWorld(b.sim))}`);
  }
});

check('道路任务出现后公共事实翻转；roadJobs 空时旧路径也无副作用', () => {
  runPair('road-appears', (sim) => {
    clearWorld(sim);
    idleVillager(sim);
  }, (sim) => {
    const before = sim.idleTaskPublicEmpty('road', sim.villagers[0], board(sim));
    sim.roadJobs.push({ x: 2, z: 2, t: { x: 2, z: 2, type: 'grass', road: false, bridge: false }, progress: 0, workTime: 2.5, worker: null });
    sim.markDispatchDirty('r5-road');
    const after = sim.idleTaskPublicEmpty('road', sim.villagers[0], board(sim));
    return { before, after };
  });
});

check('fixedPosts：已失效固定岗位的公共空板与旧路径一致，不写生产 retry', () => {
  runPair('fixed-post-empty', (sim) => {
    clearWorld(sim);
    const v = idleVillager(sim);
    v.post = { id: 'fixed-lumber', type: 'lumber', removed: true, progress: 1, active: true, workers: [] };
  }, (sim) => {
    const v = sim.villagers[0];
    return sim.chooseIdleTask(v, board(sim));
  });
});

check('autoFarm：无田区/无可收岗位时 farmer 队列与旧路径一致', () => {
  runPair('autofarm-empty', (sim) => {
    clearWorld(sim);
    sim.resources.autoFarm = true;
    const v = idleVillager(sim);
    v.farmPost = { id: 'farm-post-1', x: 1, z: 1 };
  }, (sim) => {
    const v = sim.villagers[0];
    return sim.chooseIdleTask(v, board(sim));
  });
});

check('R5 统计：默认记录跳过类别，关闭时 legacyCalls 增加', () => {
  const enabled = fresh();
  clearWorld(enabled.sim);
  idleVillager(enabled.sim);
  enabled.sim.chooseIdleTask(enabled.sim.villagers[0], board(enabled.sim));
  const stats = enabled.sim.p2.idleTaskFacts.stats();
  assert.ok(stats.checks > 0);
  assert.ok(stats.skipped > 0);
  assert.ok(stats.byKey.mill > 0 || stats.byKey.road > 0 || stats.byKey.heating > 0);

  const disabled = fresh();
  clearWorld(disabled.sim);
  idleVillager(disabled.sim);
  disabled.sim.p2.idleTaskFacts.setDisabled(true);
  disabled.sim.chooseIdleTask(disabled.sim.villagers[0], board(disabled.sim));
  assert.ok(disabled.sim.p2.idleTaskFacts.stats().legacyCalls > 0);
});

if (failures.length) {
  console.error(`IDLE TASK AVAILABILITY FAILED: ${failures.length}`);
  process.exit(1);
}
console.log(`IDLE TASK AVAILABILITY OK: ${passed} checks`);
