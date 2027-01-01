// 缓存开关对拍：同一 seed、同一初始夹具、同一串合法操作，分别以派工缓存开启/关闭运行，
// 在每个关键状态变化后比较完整存档、可观察 API 与存活居民/地面批次快照。
// 运行：node build.mjs && node tests/dispatch-cache-parity.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

let passed = 0;
function check(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.log('FAIL', name, '-', e.message); process.exitCode = 1; }
}
const DT = 0.05;
function stripSave(sim) {
  assert.equal(sim.save(), true);
  const d = JSON.parse(sim.savedRaw);
  delete d.savedAt;
  if (d.world) delete d.world.id;
  return d;
}
function liveFacts(sim) {
  return {
    time: sim.gameTime, year: sim.year, seasonIndex: sim.seasonIndex, seasonTime: sim.seasonTime,
    resources: { ...sim.resources },
    buildings: sim.buildings.map(b => ({ id: b.id, type: b.type, active: b.active, progress: b.progress, staffLimit: b.staffLimit })),
    villagers: sim.villagers.map(v => ({ x: v.x, z: v.z, tx: v.tx, tz: v.tz, state: v.state, job: v.job ? { type: v.job.type, x: v.job.x, z: v.job.z } : null })),
    lots: sim.groundLots.map(l => ({ id: l.id, kind: l.kind, amount: l.amount, x: l.x, z: l.z, dest: l.dest?.id ?? null })),
  };
}
function firstDiff(a, b, path = '') {
  if (typeof a !== typeof b) return `${path}: ${typeof a} != ${typeof b}`;
  if (a && typeof a === 'object') {
    const ak = Object.keys(a), bk = Object.keys(b);
    if (ak.length !== bk.length) return `${path}: keys ${ak.length} != ${bk.length}`;
    for (const k of ak) { const d = firstDiff(a[k], b[k], path ? `${path}.${k}` : k); if (d) return d; }
    return '';
  }
  return a === b ? '' : `${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`;
}
function assertParity(label, a, b) {
  const sa = stripSave(a.sim), sb = stripSave(b.sim);
  const ds = firstDiff(sa, sb, 'save');
  assert.equal(ds, '', `${label}: 存档差异 ${ds}`);
  const da = firstDiff(liveFacts(a.sim), liveFacts(b.sim), 'live');
  assert.equal(da, '', `${label}: live 差异 ${da}`);
  if (typeof a.api?.observe === 'function' && typeof b.api?.observe === 'function') {
    const oa = a.api.observe(), ob = b.api.observe();
    const d = firstDiff(oa, ob, 'observe');
    assert.equal(d, '', `${label}: observe 差异 ${d}`);
  }
}
function advanceBoth(a, b, seconds) {
  const action = { type: 'advance', seconds };
  const ra = a.api.execute(action), rb = b.api.execute(action);
  assert.equal(ra.ok, true, 'advance failed: ' + JSON.stringify(ra));
  assert.equal(rb.ok, true, 'advance failed: ' + JSON.stringify(rb));
}
function executeBoth(a, b, action) {
  const ra = a.api.execute(action), rb = b.api.execute(action);
  assert.equal(ra.ok, true, 'action failed: ' + JSON.stringify(action) + ' -> ' + JSON.stringify(ra));
  assert.equal(rb.ok, true, 'action failed: ' + JSON.stringify(action) + ' -> ' + JSON.stringify(rb));
  assert.equal(JSON.stringify(ra.result), JSON.stringify(rb.result), 'action result differs: ' + JSON.stringify(action));
  return ra.result;
}
function findSpots(sim, type, rot, count, used = new Set()) {
  const spots = [];
  for (const t of sim.grid) {
    if (!t || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (!sim.canPlace(type, x, z, rot)) continue;
    const cells = sim.footprintCells(type, x, z, rot).filter(Boolean).map(c => c.x + ',' + c.z);
    if (cells.some(id => used.has(id))) continue;
    cells.forEach(id => used.add(id));
    spots.push({ x, z });
    if (spots.length >= count) break;
  }
  assert.equal(spots.length, count, `需要 ${count} 个 ${type} 合法选址，只有 ${spots.length}`);
  return spots;
}
function seedComplete(sim, type, spot, extra = {}) {
  sim.seedBuild(type, spot.x, spot.z);
  const b = sim.buildings.at(-1);
  b.progress = 1; b.active = true; b.stage = 'complete'; b.materialsRequired = 0;
  b.materialsDelivered = sim.buildingDefs[type].cost?.wood || 0;
  if (b.staffLimit == null) b.staffLimit = sim.buildingDefs[type].jobs ?? 0;
  Object.assign(b, extra);
  if (type === 'plot' && typeof sim.rebuildPlots === 'function') sim.rebuildPlots();
  return b;
}
function buildWorld(seed, { disabled = false, population = 24 } = {}) {
  const g = bootGame(seed, { tutorial: false, experimentPatch: 'p2.__paritySetSeason=(season,time)=>{seasonIndex=season;seasonTime=time;};' });
  const sim = g.sim;
  if (disabled) {
    assert.ok(sim.p2.dispatchCache, '缺少 p2.dispatchCache 测试开关');
    sim.p2.dispatchCache.setDisabled(true);
  }
  const used = new Set();
  const houses = findSpots(sim, 'house', 0, Math.ceil(population / 3), used).map(s => seedComplete(sim, 'house', s));
  for (const type of ['gather', 'lumber', 'lumber', 'woodcutter', 'mine', 'blacksmith', 'mill', 'bakery', 'barn', 'granary', 'granary', 'market', 'tradingPost', 'plot', 'plot']) {
    const [spot] = findSpots(sim, type, 0, 1, used);
    seedComplete(sim, type, spot);
  }
  while (sim.villagers.length < population) sim.spawnVillager();
  Object.assign(sim.resources, { food: 600, wood: 500, stone: 300, firewood: 240, tools: 20, ore: 80, leather: 20, clothes: 10 });
  return g;
}

check('DC1 真实夹具动作序列缓存开关逐检查点对拍', () => {
  const a = buildWorld(37, { disabled: false, population: 24 });
  const b = buildWorld(37, { disabled: true, population: 24 });
  assertParity('setup', a, b);

  advanceBoth(a, b, 1);
  assertParity('advance 1s initial dispatch', a, b);

  // 建筑暂停/恢复（岗位与生产候选缓存）
  const bakery = a.sim.buildings.find(x => x.type === 'bakery');
  const bakeryB = b.sim.buildings.find(x => x.type === 'bakery');
  assert.equal(bakeryB.id, bakery.id);
  executeBoth(a, b, { type: 'setActive', buildingId: bakery.id, active: false });
  assertParity('pause bakery', a, b);
  advanceBoth(a, b, 0.5);
  assertParity('advance after pause', a, b);
  executeBoth(a, b, { type: 'setActive', buildingId: bakery.id, active: true });
  assertParity('resume bakery', a, b);
  advanceBoth(a, b, 0.5);
  assertParity('advance after resume', a, b);

  // 贸易站非食物交易：stone -> wood 直接写 resources，验证派工缓存不会读到旧库存
  const tradePost = a.sim.buildings.find(x => x.type === 'tradingPost');
  assert.ok(tradePost && tradePost.progress >= 1, '需要已完工贸易站');
  for (const g of [a, b]) {
    const visit = g.sim.p2.trade.openVisit();
    assert.ok(visit && visit.quotes.length > 0, '商队报价生成失败');
  }
  assertParity('opened trade visit', a, b);
  for (const g of [a, b]) {
    const q = g.sim.p2.trade.activeVisit().quotes.find(q => q.id === 'stone_to_wood');
    assert.ok(q && g.sim.p2.trade.maxBatches(q) >= 1, 'stone_to_wood 报价不可成交');
    const res = g.sim.p2.trade.execute(q.id, 1);
    assert.equal(res.ok, true, 'trade execute failed: ' + JSON.stringify(res));
  }
  assertParity('trade stone_to_wood', a, b);
  advanceBoth(a, b, 0.5);
  assertParity('advance after trade', a, b);

  // 森林：移除活树（森林候选缓存失效）后继续派工/行走
  const treeId = a.sim.treeRecords.findIndex(p => p && p.state !== 'removed');
  assert.ok(treeId >= 0, '需要活树样本');
  for (const g of [a, b]) assert.equal(g.sim.removeTreeInstance(treeId), true, 'removeTreeInstance failed');
  assertParity('felling tree', a, b);
  advanceBoth(a, b, 0.5);
  assertParity('advance after felling', a, b);

  // 建筑拆除（建筑列表与岗位候选缓存）
  const extra = a.sim.buildings.find(x => x.type === 'lumber');
  executeBoth(a, b, { type: 'setActive', buildingId: extra.id, active: false });
  executeBoth(a, b, { type: 'demolish', buildingId: extra.id });
  assertParity('demolish lumber', a, b);
  advanceBoth(a, b, 0.5);
  assertParity('advance after demolish', a, b);

  // 新居民加入（岗位人数与空间桶）
  for (const g of [a, b]) g.sim.spawnVillager();
  assertParity('spawn resident', a, b);
  advanceBoth(a, b, 0.5);
  assertParity('advance after spawn', a, b);

  // 读档后继续推进（缓存不落盘，读档重建）
  for (const g of [a, b]) { g.sim.save(); g.sim.load(); }
  assertParity('save/load', a, b);
  advanceBoth(a, b, 0.5);
  assertParity('advance after load', a, b);

  // 跨季节：把状态推到秋末，stepWorld 触发冬季清作物/森林生长与食物投影变化
  for (const g of [a, b]) g.sim.p2.__paritySetSeason(2, 89.5);
  advanceBoth(a, b, 1);
  assertParity('season rollover to winter', a, b);
  advanceBoth(a, b, 0.5);
  assertParity('advance after season rollover', a, b);

});
console.log('DISPATCH-CACHE-PARITY', passed === 1 ? 'OK' : 'FAIL');
if (!passed) process.exitCode = 1;
