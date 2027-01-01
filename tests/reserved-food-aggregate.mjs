// reservedFood 的 tick 聚合缓存与旧线性扫描对拍。
// 运行：node build.mjs && node tests/reserved-food-aggregate.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const KEY = 'reservedFoodAggregate:v1';
let passed = 0;
function check(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.error('FAIL', name, '-', e?.stack || e); process.exitCode = 1; }
}

const g = bootGame(20270102, { tutorial: false });
const sim = g.sim;
const dispatch = sim.p2.dispatchCache;
const stores = [undefined, null, { id: 'granary-a' }, { id: 'granary-b' }];
const truthy = [true, {}, 'worker'];
const falsy = [false, null, undefined, 0, ''];
// 仅使用二进制可精确表示的非负小数，避免把 JS 浮点非结合性误当成聚合实现缺陷。
function reservedValue(rand) {
  return Math.floor(rand() * 1600) / 16;
}
function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function makeLot(rand, index) {
  const worker = rand() < 0.72 ? truthy[Math.floor(rand() * truthy.length)] : falsy[Math.floor(rand() * falsy.length)];
  const mill = rand() < 0.18 ? truthy[Math.floor(rand() * truthy.length)] : falsy[Math.floor(rand() * falsy.length)];
  const foodKind = rand() < 0.78 ? ['grain', 'flour', 'protein'][Math.floor(rand() * 3)] : falsy[Math.floor(rand() * falsy.length)];
  const storeRoll = rand();
  const store = storeRoll < 0.28 ? undefined : storeRoll < 0.58 ? null : stores[2 + Math.floor(rand() * 2)];
  return {
    id: index + 1,
    worker, mill, foodKind, store,
    reserved: rand() < 0.08 ? -0 : reservedValue(rand),
  };
}
function expectedFor(lots, store, except) {
  return lots.reduce((sum, l) => sum + (
    l !== except && l.worker && !l.mill && l.foodKind &&
    (store === undefined || l.store === store) ? (l.reserved || 0) : 0
  ), 0);
}
function assertSame(label, actual, expected) {
  assert.ok(Object.is(actual, expected), `${label}: got ${actual}, expected ${expected}`);
}

check('固定枚举：undefined/null/粮仓/未认领/磨坊/非食物/零预留/except 自身', () => {
  const b1 = { id: 'b1' }, b2 = { id: 'b2' };
  const lots = [
    { id: 1, worker: {}, mill: null, foodKind: 'grain', store: undefined, reserved: 1.25 },
    { id: 2, worker: {}, mill: null, foodKind: 'flour', store: null, reserved: 2.5 },
    { id: 3, worker: {}, mill: null, foodKind: 'protein', store: b1, reserved: 3.75 },
    { id: 4, worker: {}, mill: {}, foodKind: 'grain', store: b1, reserved: 4.125 },
    { id: 5, worker: null, mill: null, foodKind: 'grain', store: b2, reserved: 5.5 },
    { id: 6, worker: {}, mill: null, foodKind: null, store: b2, reserved: 6.25 },
    { id: 7, worker: {}, mill: null, foodKind: 'grain', store: b2, reserved: 0 },
  ];
  sim.groundLots.length = 0;
  sim.groundLots.push(...lots);
  const excepts = [undefined, null, {}, ...lots];
  sim.withTickDispatchCache(() => {
    dispatch.resetStats();
    for (const store of stores) {
      for (const except of excepts) {
        assertSame(`cached fixed store=${String(store)} except=${except?.id ?? String(except)}`,
          sim.reservedFood(store, except), expectedFor(lots, store, except));
      }
    }
    assert.equal(dispatch.stats().memoMissByKey[KEY], 1, '同一 dirty 代只能构建一次聚合表');
  });
});

check('随机状态：缓存开启时所有 store/except 组合与旧 reduce 逐位一致', () => {
  const rand = mulberry32(20270102);
  for (let iteration = 0; iteration < 500; iteration++) {
    const n = 1 + Math.floor(rand() * 14);
    const lots = Array.from({ length: n }, (_, i) => makeLot(rand, i));
    sim.groundLots.length = 0;
    sim.groundLots.push(...lots);
    const excepts = [undefined, null, { id: 'detached' }, ...lots];
    sim.withTickDispatchCache(() => {
      dispatch.resetStats();
      for (const store of stores) {
        for (const except of excepts) {
          assertSame(`random#${iteration} store=${String(store)} except=${except?.id ?? String(except)}`,
            sim.reservedFood(store, except), expectedFor(lots, store, except));
        }
      }
      assert.equal(dispatch.stats().memoMissByKey[KEY], 1,
        `random#${iteration} 聚合表构建次数应为 1`);
    });
  }
});

check('缓存关闭：p2.dispatchCache.setDisabled(true) 始终走 reservedFoodScan', () => {
  const rand = mulberry32(9981);
  dispatch.setDisabled(true);
  dispatch.resetStats();
  try {
    for (let iteration = 0; iteration < 200; iteration++) {
      const lots = Array.from({ length: 1 + Math.floor(rand() * 10) }, (_, i) => makeLot(rand, i));
      sim.groundLots.length = 0;
      sim.groundLots.push(...lots);
      for (const store of stores) {
        for (const except of [undefined, ...lots]) {
          assertSame(`disabled#${iteration}`, sim.reservedFood(store, except),
            sim.reservedFoodScan(store, except));
        }
      }
    }
    assert.equal(dispatch.stats().memoMissByKey[KEY], undefined);
  } finally {
    dispatch.setDisabled(false);
  }
});

check('无活动缓存作用域：直接调用不构建 tick 聚合，结果仍等于扫描', () => {
  const lots = [
    { id: 1, worker: {}, mill: null, foodKind: 'grain', store: null, reserved: 7.5 },
    { id: 2, worker: {}, mill: null, foodKind: 'grain', store: { id: 'b' }, reserved: 1.25 },
  ];
  sim.groundLots.length = 0;
  sim.groundLots.push(...lots);
  dispatch.resetStats();
  for (const store of stores) {
    assertSame('no-scope', sim.reservedFood(store), sim.reservedFoodScan(store));
  }
  assert.equal(dispatch.stats().memoMissByKey[KEY], undefined);
});

check('写入失效：修改 reserved 后 markDispatchDirty 才允许重建聚合', () => {
  const lot = { id: 9001, worker: {}, mill: null, foodKind: 'grain', store: null, reserved: 1 };
  sim.groundLots.length = 0;
  sim.groundLots.push(lot);
  sim.withTickDispatchCache(() => {
    dispatch.resetStats();
    assert.equal(sim.reservedFood(null), 1);
    assert.equal(dispatch.stats().memoMissByKey[KEY], 1);
    lot.reserved = 2;
    assert.equal(sim.reservedFood(null), 1, '未失效时读取旧聚合（测试显式验证代际边界）');
    sim.markDispatchDirty('reservedFoodTest');
    assert.equal(sim.reservedFood(null), 2);
    assert.equal(dispatch.stats().memoMissByKey[KEY], 2);
  });
});

check('真实写入点：reserveFoodStore 赋值后标记 dirty，后续查询不会保留旧 reserved', () => {
  const lot = { id: 9002, worker: {}, mill: null, foodKind: 'grain', store: undefined, amount: 10, reserved: 0 };
  sim.groundLots.length = 0;
  sim.groundLots.push(lot);
  sim.withTickDispatchCache(() => {
    dispatch.resetStats();
    sim.reservedFood(null);
    assert.equal(dispatch.stats().memoMissByKey[KEY], 1);
    sim.reserveFoodStore(lot, null);
    assert.ok(dispatch.stats().dirtyBySource.reserveFoodStore > 0,
      'reserveFoodStore 必须记录 reserveFoodStore dirty source');
    const expected = sim.reservedFoodScan(null, lot);
    assertSame('after reserveFoodStore', sim.reservedFood(null, lot), expected);
  });
});

console.log(`RESERVED-FOOD-AGGREGATE ${passed === 6 ? 'OK' : 'FAIL'}: ${passed}/6 checks`);
if (process.exitCode) process.exit(process.exitCode);
