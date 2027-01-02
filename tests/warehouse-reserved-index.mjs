// 工业堆场在途预留统一聚合索引（storageFacts）与旧逐批扫描对拍。
// 运行：node build.mjs && node tests/warehouse-reserved-index.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

let passed = 0;
function check(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.error('FAIL', name, '-', e?.stack || e); process.exitCode = 1; }
}
function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const g = bootGame(20270102, { tutorial: false });
const sim = g.sim;
const dispatch = sim.p2.dispatchCache;
const A = { id: 'wh-a', type: 'warehouse' };
const B = { id: 'wh-b', type: 'warehouse' };
const C = { id: 'wh-removed', type: 'warehouse' };
const stores = [A, B, C];
function valueOf(l) { return Math.max(0, Number(l.reserved) || 0); }
function scanTotal(lots, b, except) {
  return lots.reduce((n, l) => n + (l && l !== except && l.store === b && ['wood', 'stone', 'ore'].includes(l.kind) && !l.dest && !l.mill ? valueOf(l) : 0), 0);
}
function scanByKind(lots, b) {
  const out = { wood: 0, stone: 0, ore: 0 };
  for (const l of lots) if (l && l.store === b && ['wood', 'stone', 'ore'].includes(l.kind) && !l.dest && !l.mill) out[l.kind] += valueOf(l);
  return out;
}
function makeLot(rand, i) {
  const roll = rand();
  const store = roll < 0.18 ? null : roll < 0.30 ? undefined : roll < 0.82 ? A : roll < 0.94 ? B : C;
  const kind = rand() < 0.12 ? 'food' : ['wood', 'stone', 'ore'][Math.floor(rand() * 3)];
  return {
    id: i + 1, store, kind,
    reserved: rand() < 0.08 ? -0 : Math.floor(rand() * 1600) / 16, // 二进制精确小数
    dest: rand() < 0.1 ? {} : undefined,
    mill: rand() < 0.1 ? {} : undefined,
  };
}
function assertSame(actual, expected, label) {
  assert.ok(Object.is(actual, expected), `${label}: got ${actual}, expected ${expected}`);
}

check('固定枚举：共享仓/多仓/排除异常/非工业物资/磨坊/目标批次/零预留', () => {
  const lots = [
    { id: 1, store: A, kind: 'wood', reserved: 1.25 },
    { id: 2, store: A, kind: 'ore', reserved: 2.5 },
    { id: 3, store: A, kind: 'stone', reserved: 4.125, dest: {} },
    { id: 4, store: A, kind: 'stone', reserved: 8, mill: {} },
    { id: 5, store: A, kind: 'food', reserved: 16 },
    { id: 6, store: B, kind: 'ore', reserved: 0.5 },
    { id: 7, store: C, kind: 'wood', reserved: 0.25 },
    { id: 8, store: null, kind: 'wood', reserved: 3 },
    { id: 9, store: A, kind: 'wood', reserved: -0 },
  ];
  sim.groundLots.length = 0;
  sim.groundLots.push(...lots);
  sim.industrialReservedIndexInvalidate();
  sim.markDispatchDirty('index-test-reset');
  const excepts = [undefined, null, {}, ...lots];
  sim.withTickDispatchCache(() => {
    dispatch.resetStats();
    for (const b of [A, B, C]) {
      for (const except of excepts) {
        assertSame(sim.industrialWarehouseReservedTotal(b, except), scanTotal(lots, b, except),
          `total ${b.id} except=${except?.id ?? String(except)}`);
      }
      assert.deepEqual(JSON.parse(JSON.stringify(sim.industrialWarehouseReservedByKind(b))), scanByKind(lots, b), `byKind ${b.id}`);
    }
    assert.equal(Object.keys(dispatch.stats().memoMissByKey).length, 0, '工业预留查询不触发食物/通用仓储 memo 构建');
  });
});

check('随机 500 轮：缓存开启与关闭时 total/byKind 与逐批扫描逐位一致', () => {
  const rand = mulberry32(20270102);
  for (let iteration = 0; iteration < 500; iteration++) {
    const lots = Array.from({ length: 1 + Math.floor(rand() * 16) }, (_, i) => makeLot(rand, i));
    sim.groundLots.length = 0;
    sim.groundLots.push(...lots);
    sim.industrialReservedIndexInvalidate();
    sim.markDispatchDirty('index-random-reset');
    const excepts = [undefined, null, { id: 'detached', store: A, kind: 'wood', reserved: 99 }, ...lots];
    sim.withTickDispatchCache(() => {
      for (const b of stores) {
        for (const except of excepts) {
          assertSame(sim.industrialWarehouseReservedTotal(b, except), scanTotal(lots, b, except), `cached #${iteration} ${b.id}`);
        }
        assert.deepEqual(JSON.parse(JSON.stringify(sim.industrialWarehouseReservedByKind(b))), scanByKind(lots, b), `cached byKind #${iteration} ${b.id}`);
      }
    });
    dispatch.setDisabled(true);
    try {
      for (const b of stores) {
        for (const except of excepts) {
          assertSame(sim.industrialWarehouseReservedTotal(b, except), scanTotal(lots, b, except), `disabled #${iteration} ${b.id}`);
        }
        assert.deepEqual(JSON.parse(JSON.stringify(sim.industrialWarehouseReservedByKind(b))), scanByKind(lots, b), `disabled byKind #${iteration} ${b.id}`);
      }
    } finally { dispatch.setDisabled(false); }
  }
});

check('写入失效：追加/修改/删除批次并 markDispatchDirty 后重建，旧聚合不残留', () => {
  sim.groundLots.length = 0;
  const lot = { id: 9001, store: A, kind: 'wood', reserved: 2 };
  sim.groundLots.push(lot);
  sim.industrialReservedIndexInvalidate();
  sim.withTickDispatchCache(() => {
    assertSame(sim.industrialWarehouseReservedTotal(A, null), 2, 'initial');
    const extra = { id: 9002, store: A, kind: 'ore', reserved: 3 };
    sim.groundLots.push(extra);
    sim.industrialReservedIndexAddLot(extra);
    sim.markDispatchDirty('index-test-add');
    assertSame(sim.industrialWarehouseReservedTotal(A, null), 5, 'after add');
    assertSame(sim.industrialWarehouseReservedTotal(A, extra), 2, 'after add except extra');
    sim.industrialReservedIndexRemoveLot(extra);
    extra.reserved = 4;
    sim.industrialReservedIndexAddLot(extra);
    sim.markDispatchDirty('index-test-change');
    assertSame(sim.industrialWarehouseReservedTotal(A, null), 6, 'after reserved change');
    sim.industrialReservedIndexRemoveLot(lot);
    sim.groundLots.splice(sim.groundLots.indexOf(lot), 1);
    sim.markDispatchDirty('index-test-remove');
    assertSame(sim.industrialWarehouseReservedTotal(A, null), 4, 'after remove');
    assertSame(sim.industrialWarehouseReservedTotal(A, extra), 0, 'except only lot');
  });
});

check('缓存关闭时仍读持久索引且不写 tick 统计；leaveLot 写点增量扣减', () => {
  const lots = [{ id: 1, store: A, kind: 'wood', reserved: 1.5 }, { id: 2, store: A, kind: 'stone', reserved: 2.25 }];
  sim.groundLots.length = 0;
  sim.groundLots.push(...lots);
  sim.industrialReservedIndexInvalidate();
  sim.markDispatchDirty('index-noscope-reset');
  dispatch.resetStats();
  dispatch.setDisabled(true);
  try {
    assertSame(sim.industrialWarehouseReservedTotal(A, lots[0]), 2.25, 'disabled cache total');
    assert.deepEqual(JSON.parse(JSON.stringify(sim.industrialWarehouseReservedByKind(A))), { wood: 1.5, stone: 2.25, ore: 0 });
    assert.equal(Object.keys(dispatch.stats().memoMissByKey).length, 0, 'disabled no tick aggregate');
    const v = { lot: lots[1] };
    lots[1].worker = v;
    sim.leaveLot(v);
    assertSame(sim.industrialWarehouseReservedTotal(A, null), 1.5, 'after leaveLot removed stone reservation');
    assert.deepEqual(JSON.parse(JSON.stringify(sim.industrialWarehouseReservedByKind(A))), { wood: 1.5, stone: 0, ore: 0 });
  } finally { dispatch.setDisabled(false); }
});

console.log(`WAREHOUSE RESERVED INDEX OK: ${passed}/4 checks`);
