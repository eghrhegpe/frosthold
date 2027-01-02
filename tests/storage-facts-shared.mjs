// R2：共享仓储容量事实、批次级可存缓存与可搬运候选板对拍。
// 运行：node build.mjs && node tests/storage-facts-shared.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.error('FAIL', name, '-', e?.stack || e); failures.push(name); process.exitCode = 1; }
}
function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const binary = rand => Math.floor(rand() * 2400) / 16;
const truthy = [true, {}, 'worker'];
const falsy = [false, null, undefined, 0, ''];

const g = bootGame(20270102, { tutorial: false });
const sim = g.sim;
const dispatch = sim.p2.dispatchCache;

function resetWorld() {
  sim.buildings.length = 0;
  sim.groundLots.length = 0;
  sim.resources.food = 0;
  sim.resources.flour = 0;
  sim.resources.tools = 100;
  sim.resources.autoFarm = false;
  sim.setTimeForWorkTest(100);
  sim.markDispatchDirty('storage-facts-test-reset');
}
function makeBuilding(rand, id) {
  const type = rand() < .5 ? 'granary' : 'barn';
  return {
    id, type, progress: 1, active: rand() < .12 ? false : true,
    foodStock: binary(rand), flourStock: binary(rand),
  };
}
function makeLot(rand, id, stores) {
  const roll = rand();
  const store = roll < .22 ? undefined : roll < .46 ? null : stores[Math.floor(rand() * stores.length)];
  const kindRoll = rand();
  const kind = kindRoll < .55 ? 'food' : kindRoll < .72 ? 'flour' : kindRoll < .86 ? 'hunter' : kindRoll < .94 ? 'rawGrain' : 'tool';
  const foodKind = kind === 'tool' ? (rand() < .2 ? 'grain' : null) : ['grain', 'flour', 'protein'][Math.floor(rand() * 3)];
  return {
    id, amount: binary(rand) + .0625, kind, foodKind, store,
    worker: rand() < .72 ? truthy[Math.floor(rand() * truthy.length)] : falsy[Math.floor(rand() * falsy.length)],
    mill: rand() < .14 ? { id: `mill-${id}`, active: true, removed: false } : falsy[Math.floor(rand() * falsy.length)],
    reserved: binary(rand), since: 100 - Math.floor(rand() * 20),
  };
}
function assertBits(label, actual, expected) {
  assert.ok(Object.is(actual, expected), `${label}: got ${actual}, expected ${expected}`);
}

function randomStorageState(rand) {
  resetWorld();
  const count = 1 + Math.floor(rand() * 3);
  const stores = Array.from({ length: count }, (_, i) => makeBuilding(rand, `store-${i}`));
  sim.buildings.push(...stores);
  // 一个带面粉输入的生产建筑，验证全局占用里的 buildingInputTotal('flour')。
  if (rand() < .55) {
    sim.buildings.push({ id: 'bakery-flour', type: 'bakery', progress: 1, active: true, inputs: { flour: binary(rand) } });
  }
  sim.resources.food = binary(rand) + 16;
  sim.resources.flour = binary(rand);
  const lotCount = 1 + Math.floor(rand() * 12);
  const lots = Array.from({ length: lotCount }, (_, i) => makeLot(rand, i + 1, stores));
  sim.groundLots.push(...lots);
  return { stores, lots };
}

function compareStorageQueries(label, { stores, lots }, cached) {
  const storeTargets = [undefined, null, ...stores, { id: 'detached-store' }];
  const excepts = [undefined, null, { id: 'detached-lot' }, ...lots];
  for (const store of storeTargets) {
    for (const except of excepts) {
      const localExpected = sim.storageLocalRoomScan(store, except);
      const localActual = cached ? sim.storageLocalRoom(store, except) : localExpected;
      assertBits(`${label} local store=${store?.id ?? String(store)} except=${except?.id ?? String(except)}`, localActual, localExpected);

      const usedExpected = sim.storageGlobalUsedScan(except);
      const usedActual = cached ? sim.storageGlobalUsed(except) : usedExpected;
      assertBits(`${label} globalUsed except=${except?.id ?? String(except)}`, usedActual, usedExpected);

      const globalExpected = sim.storageGlobalRoomForLotScan(except);
      const globalActual = cached ? sim.storageGlobalRoomForLot(except) : globalExpected;
      assertBits(`${label} globalRoom except=${except?.id ?? String(except)}`, globalActual, globalExpected);

      const roomExpected = sim.storageRoomScan(store, except);
      const roomActual = cached ? sim.storageRoom(store, except) : roomExpected;
      assertBits(`${label} room store=${store?.id ?? String(store)} except=${except?.id ?? String(except)}`, roomActual, roomExpected);

      const callbackExpected = sim.storageRoomScan(store, except, () => sim.storageGlobalRoomForLotScan(except));
      const callbackActual = cached
        ? sim.storageRoom(store, except, () => sim.storageGlobalRoomForLot(except))
        : callbackExpected;
      assertBits(`${label} callback room`, callbackActual, callbackExpected);
    }
  }
  for (const lot of lots) {
    const expected = sim.storageCanStoreLotScan(lot);
    const actual = cached ? sim.storageCanStoreLot(lot) : expected;
    assert.equal(actual, expected, `${label} canStore lot=${lot.id}`);
  }
}

check('固定枚举：容量/库存/全局占用/原粮 slack/自身预留/停用仓/未知 store', () => {
  resetWorld();
  const a = { id: 'a', type: 'granary', progress: 1, active: true, foodStock: 10, flourStock: 2 };
  const b = { id: 'b', type: 'barn', progress: 1, active: false, foodStock: 4, flourStock: 1 };
  sim.buildings.push(a, b, { id: 'bakery', type: 'bakery', progress: 1, inputs: { flour: 3 } });
  sim.resources.food = 50;
  sim.resources.flour = 7;
  const own = { id: 1, worker: {}, mill: null, foodKind: 'grain', store: a, amount: 4, reserved: 1.25, kind: 'food' };
  const other = { id: 2, worker: {}, mill: null, foodKind: 'grain', store: a, amount: 4, reserved: 2.5, kind: 'food' };
  const millLot = { id: 3, worker: {}, mill: {}, foodKind: 'grain', store: a, reserved: 9, kind: 'food' };
  const raw = { id: 4, worker: {}, mill: null, foodKind: 'grain', store: null, reserved: .5, kind: 'rawGrain', amount: 2 };
  sim.groundLots.push(own, other, millLot, raw);

  sim.withTickDispatchCache(() => {
    dispatch.resetStats();
    for (const store of [undefined, null, a, b, { id: 'removed' }]) {
      for (const except of [undefined, null, own, other, millLot, raw, { id: 'detached' }]) {
        assertBits('fixed local', sim.storageLocalRoom(store, except), sim.storageLocalRoomScan(store, except));
        assertBits('fixed used', sim.storageGlobalUsed(except), sim.storageGlobalUsedScan(except));
        assertBits('fixed global', sim.storageGlobalRoomForLot(except), sim.storageGlobalRoomForLotScan(except));
        assertBits('fixed room', sim.storageRoom(store, except), sim.storageRoomScan(store, except));
      }
    }
    for (const lot of [own, other, raw]) {
      assert.equal(sim.storageCanStoreLot(lot), sim.storageCanStoreLotScan(lot));
    }
    assert.equal(dispatch.stats().memoMissByKey['storageFacts:v1'], 1);
  });
});

check('随机状态：缓存开启时全部仓储查询逐位一致，且事实表每代只构建一次', () => {
  const rand = mulberry32(20270102);
  for (let i = 0; i < 300; i++) {
    const state = randomStorageState(rand);
    sim.withTickDispatchCache(() => {
      dispatch.resetStats();
      compareStorageQueries(`cached#${i}`, state, true);
      assert.equal(dispatch.stats().memoMissByKey['storageFacts:v1'], 1, `facts build once #${i}`);
    });
  }
});

check('随机状态：关闭 dispatch cache 后全部走原扫描', () => {
  const rand = mulberry32(99173);
  dispatch.setDisabled(true);
  dispatch.resetStats();
  try {
    for (let i = 0; i < 120; i++) {
      const state = randomStorageState(rand);
      compareStorageQueries(`disabled#${i}`, state, false);
    }
    assert.equal(dispatch.stats().memoMissByKey['storageFacts:v1'], undefined);
  } finally {
    dispatch.setDisabled(false);
  }
});

check('写入失效：完工/拆除/暂停/库存/面粉输入/预留变化都会清掉共享事实', () => {
  resetWorld();
  const a = { id: 'a', type: 'granary', progress: 1, active: true, foodStock: 10, flourStock: 0 };
  sim.buildings.push(a);
  const lot = { id: 1, worker: {}, mill: null, foodKind: 'grain', store: a, amount: 2, reserved: 1 };
  sim.groundLots.push(lot);

  sim.withTickDispatchCache(() => {
    dispatch.resetStats();
    sim.storageRoom(a, lot);
    assert.equal(dispatch.stats().memoMissByKey['storageFacts:v1'], 1);

    a.foodStock = 11;
    sim.markDispatchDirty('test.foodStock');
    assert.equal(sim.storageLocalRoom(a, lot), sim.storageLocalRoomScan(a, lot));
    assert.equal(dispatch.stats().memoMissByKey['storageFacts:v1'], 2);

    a.active = false;
    sim.markDispatchDirty('test.active');
    assert.equal(sim.storageRoom(a, lot), 0);
    assert.equal(dispatch.stats().memoMissByKey['storageFacts:v1'], 2, '停用建筑在容量查询前短路，不重建事实');

    a.active = true;
    a.progress = 0;
    sim.markDispatchDirty('test.progress');
    assert.equal(sim.granaries().length, 0);
    assert.equal(dispatch.stats().memoMissByKey['storageFacts:v1'], 3);
    assert.equal(sim.storageLocalRoom(a, lot), sim.storageLocalRoomScan(a, lot));
    assert.equal(dispatch.stats().memoMissByKey['storageFacts:v1'], 3);

    a.progress = 1;
    sim.markDispatchDirty('test.progress-complete');
    lot.reserved = 4;
    sim.markDispatchDirty('test.reserved');
    assertBits('reserved invalidation', sim.storageLocalRoom(a, lot), sim.storageLocalRoomScan(a, lot));

    // collectLot 改变 foodLotBacklog 读取的 v.carry；缓存代必须失效。
    const carrier = sim.villagers[0];
    lot.worker = carrier;
    lot.since = sim.gameTime - 1;
    carrier.lot = lot;
    carrier.carry = null;
    sim.foodLotBacklog();
    const backlogBuildsBeforeCollect = dispatch.stats().memoMissByKey['foodLotBacklog:v1'] || 0;
    sim.collectLot(carrier);
    assert.equal(carrier.carry, lot.kind, 'collectLot sets carry');
    sim.foodLotBacklog();
    assert.ok(
      (dispatch.stats().memoMissByKey['foodLotBacklog:v1'] || 0) > backlogBuildsBeforeCollect,
      'collectLot invalidates foodLotBacklog'
    );
  });
});

check('hasRoom：缓存不改变短路、工具分支与失效 mill 的 delete 副作用', () => {
  resetWorld();
  const validMill = { id: 'm-valid', removed: false, active: true };
  const invalidMill = { id: 'm-invalid', removed: true, active: true };
  const validDest = { id: 'd-valid', removed: false, progress: 1, active: true };
  const cases = [
    { id: 1, dest: validDest, mill: invalidMill, foodKind: 'grain' },
    { id: 2, mill: validMill, foodKind: 'grain' },
    { id: 3, mill: invalidMill, foodKind: 'grain', amount: 1 },
    { id: 4, kind: 'tool', amount: 1 },
  ];
  for (const cached of [true, false]) {
    if (!cached) dispatch.setDisabled(true);
    try {
      for (const source of cases) {
        const cachedLot = { ...source, mill: source.mill ? { ...source.mill } : undefined };
        const scanLot = { ...source, mill: source.mill ? { ...source.mill } : undefined };
        const expected = sim.hasRoomScan(scanLot);
        const actual = cached ? sim.hasRoom(cachedLot) : sim.hasRoomScan(cachedLot);
        assert.equal(actual, expected);
        assert.equal(Object.prototype.hasOwnProperty.call(cachedLot, 'mill'),
          Object.prototype.hasOwnProperty.call(scanLot, 'mill'), 'mill deletion');
      }
    } finally {
      dispatch.setDisabled(false);
    }
  }
});

function candidateWorld() {
  resetWorld();
  const lots = [
    { id: 1, kind: 'wood', amount: 1, since: 0, foodKind: null },
    { id: 2, kind: 'food', amount: 1, since: 0, foodKind: 'grain' },
    { id: 3, kind: 'food', amount: 1, since: 0, foodKind: 'grain' },
    { id: 4, kind: 'stone', amount: 1, since: 0, foodKind: null },
  ];
  sim.groundLots.push(...lots);
  return lots;
}
function runOfferSequence(cacheOn) {
  const lots = candidateWorld();
  const v = { id: 'v', x: 0, z: 0, pickupRetry: 0 };
  sim.setTimeForWorkTest(100);
  const routeCalls = [];
  const reserveCalls = [];
  const traces = [];
  const hooks = sim.r2PickupHooks;
  hooks.setRoute((worker, lot) => { routeCalls.push(lot.id); return { x: lot.x, z: lot.z, path: [] }; });
  hooks.setReserve((worker, lot) => { reserveCalls.push(lot.id); lot.worker = worker; return true; });
  const tried = new Set();
  const call = (args) => {
    const result = sim.offerPickup(v, sim.groundLots, tried, args.urgent ?? false, args.foodOnly ?? false);
    traces.push({
      result,
      retry: v.pickupRetry || 0,
      tried: [...tried].map(l => l.id),
      workers: lots.filter(l => l.worker === v).map(l => l.id),
      route: [...routeCalls],
      reserve: [...reserveCalls],
    });
    routeCalls.length = 0; reserveCalls.length = 0;
  };
  const scope = cacheOn ? sim.withTickDispatchCache(() => {
    dispatch.resetStats();
    call({});
    v.pickupRetry = 0;
    call({});
    tried.clear();
    call({ foodOnly: true });
    v.pickupRetry = 0;
    call({ urgent: true });
  }) : (() => {
    dispatch.setDisabled(true);
    try {
      call({});
      v.pickupRetry = 0;
      call({});
      tried.clear();
      call({ foodOnly: true });
      v.pickupRetry = 0;
      call({ urgent: true });
    } finally { dispatch.setDisabled(false); }
  })();
  hooks.reset();
  return { traces, stats: cacheOn ? dispatch.stats() : null };
}

check('offerPickup：共享排序/backlog 不改变尝试顺序、tried、retry、foodOnly/urgent 与成功返回', () => {
  const off = runOfferSequence(false);
  const on = runOfferSequence(true);
  assert.deepEqual(on.traces, off.traces);
  // 第一次普通调用按 food 优先且稳定顺序尝试；无交付站位的食物候选在寻路前被跳过，
  // 因而实际路由到木料批次 1，成功 reserve 后立即返回（tried 仍记录被跳过的 2、3）。
  assert.deepEqual(on.traces[0].route, [1]);
  assert.equal(on.traces[0].result, true);
  assert.deepEqual(on.traces[0].reserve, [1]);
  assert.equal(on.traces[0].workers[0], 1);
});

check('offerPickup：同 tick 多居民共享候选队列构建，但各自 retry/tried/route', () => {
  candidateWorld();
  sim.resources.autoFarm = true;
  const v1 = { id: 'v1', pickupRetry: 0 };
  const v2 = { id: 'v2', pickupRetry: 0 };
  const tried1 = new Set();
  const tried2 = new Set();
  const hooks = sim.r2PickupHooks;
  const routes = [];
  hooks.setRoute((v, l) => { routes.push([v.id, l.id]); return null; });
  hooks.setReserve(() => false);
  sim.withTickDispatchCache(() => {
    dispatch.resetStats();
    assert.equal(sim.offerPickup(v1, sim.groundLots, tried1, true), false);
    assert.equal(sim.offerPickup(v2, sim.groundLots, tried2, true), false);
    const queueMisses = Object.entries(dispatch.stats().memoMissByKey)
      .filter(([k]) => k.startsWith('pickupQueue:')).reduce((n, [, c]) => n + c, 0);
    assert.equal(queueMisses, 1, '队列在同一 dirty 代只排序/构建一次');
    assert.equal(dispatch.stats().memoMissByKey['foodLotBacklog:v1'], 1);
    assert.equal(v1.pickupRetry, 0, 'urgent 路径保持原语义：不写普通 pickupRetry');
    assert.equal(v2.pickupRetry, 0, 'urgent 路径保持原语义：不写普通 pickupRetry');
    assert.notEqual(tried1, tried2, 'tried 是居民级集合');
    assert.deepEqual([...tried1].map(l => l.id), [2, 3, 1, 4]);
    assert.deepEqual([...tried2].map(l => l.id), [2, 3, 1, 4]);
  });
  hooks.reset();
});

check('争抢认领：最终 reserveFoodStore 即时复验，最后仓容不超卖、不双预留', () => {
  resetWorld();
  const granary = { id: 'last-slot', type: 'granary', progress: 1, active: true, foodStock: 110, flourStock: 0 };
  sim.buildings.push(granary);
  const lot1 = { id: 11, amount: 8, kind: 'food', foodKind: 'grain', store: undefined, reserved: 0, worker: {}, mill: null };
  const lot2 = { id: 12, amount: 8, kind: 'food', foodKind: 'grain', store: undefined, reserved: 0, worker: {}, mill: null };
  const lot3 = { id: 13, amount: 8, kind: 'food', foodKind: 'grain', store: undefined, reserved: 0, worker: {}, mill: null };
  sim.groundLots.push(lot1, lot2, lot3);

  sim.withTickDispatchCache(() => {
    sim.markDispatchDirty('reserveLot');
    sim.reserveFoodStore(lot1, granary);
    sim.markDispatchDirty('reserveLot');
    sim.reserveFoodStore(lot2, granary);
    sim.markDispatchDirty('reserveLot');
    sim.reserveFoodStore(lot3, granary);
    assert.equal(lot1.reserved, 8);
    assert.equal(lot2.reserved, 2);
    assert.equal(lot3.reserved, 0);
    assert.equal(granary.foodStock, 110, '认领只预留，不提前入库存');
    assert.ok(lot1.reserved + lot2.reserved + lot3.reserved <= 10 + 1e-9);
  });
});

check('争抢认领：全局面粉输入占用同样在认领时被重新计算', () => {
  resetWorld();
  const granary = { id: 'global', type: 'granary', progress: 1, active: true, foodStock: 0, flourStock: 0 };
  const bakery = { id: 'bakery', type: 'bakery', progress: 1, active: true, inputs: { flour: 380 } };
  sim.buildings.push(granary, bakery);
  sim.resources.food = 0;
  const lot1 = { id: 21, amount: 12, kind: 'food', foodKind: 'grain', store: undefined, reserved: 0, worker: {}, mill: null };
  const lot2 = { id: 22, amount: 12, kind: 'food', foodKind: 'grain', store: undefined, reserved: 0, worker: {}, mill: null };
  sim.groundLots.push(lot1, lot2);
  sim.withTickDispatchCache(() => {
    sim.markDispatchDirty('reserveLot');
    sim.reserveFoodStore(lot1, granary);
    sim.markDispatchDirty('reserveLot');
    sim.reserveFoodStore(lot2, granary);
    assert.equal(lot1.reserved, 10);
    assert.equal(lot2.reserved, 0);
  });
});

check('多仓：不同 store 的本地容量互不挤占', () => {
  resetWorld();
  const a = { id: 'a', type: 'granary', progress: 1, active: true, foodStock: 110, flourStock: 0 };
  const b = { id: 'b', type: 'granary', progress: 1, active: true, foodStock: 110, flourStock: 0 };
  sim.buildings.push(a, b);
  const lotA = { id: 31, amount: 8, kind: 'food', foodKind: 'grain', reserved: 0, worker: {}, mill: null };
  const lotB = { id: 32, amount: 8, kind: 'food', foodKind: 'grain', reserved: 0, worker: {}, mill: null };
  sim.groundLots.push(lotA, lotB);
  sim.withTickDispatchCache(() => {
    sim.reserveFoodStore(lotA, a);
    sim.reserveFoodStore(lotB, b);
    assert.equal(lotA.reserved, 8);
    assert.equal(lotB.reserved, 8);
  });
});

check('未完工/不在粮仓清单的 store：storedFood/storedFlour 仍读自身字段，与扫描一致', () => {
  resetWorld();
  const depot = { id: 'g-depot', type: 'granary', progress: 1, active: true, foodStock: 50, flourStock: 20 };
  const unfinished = { id: 'g-un', type: 'granary', progress: 0.5, active: true, foodStock: 7, flourStock: 3 };
  sim.buildings.push(depot, unfinished);
  sim.resources.food = 80;
  sim.resources.flour = 35;
  sim.withTickDispatchCache(() => {
    sim.markDispatchDirty('storage-facts-unfinished-store');
    assert.equal(sim.storedFood(unfinished), sim.storedFoodScan(unfinished));
    assert.equal(sim.storedFlour(unfinished), sim.storedFlourScan(unfinished));
    assert.equal(sim.storedFood(unfinished), 7);
    assert.equal(sim.storedFlour(unfinished), 3);
    assert.equal(sim.storedFood(null), sim.storedFoodScan(null));
    assert.equal(sim.storedFlour(null), sim.storedFlourScan(null));
    assert.equal(sim.storageLocalRoom(unfinished, null), sim.storageLocalRoomScan(unfinished, null));
  });
});

console.log(`STORAGE-FACTS-SHARED ${failures.length ? 'FAIL' : 'OK'}: ${passed}/${passed + failures.length} checks`);
if (process.exitCode) process.exit(process.exitCode);
