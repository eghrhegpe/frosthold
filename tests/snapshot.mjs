// Phase C 分支快照回归：模拟状态契约、即时观察、未来轨迹、在途/施工、事件计时、分支隔离与拒绝安全性。
// 运行：node build.mjs && node tests/snapshot.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

let passed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.log('FAIL', name, '-', e.message); process.exitCode = 1; }
}
const stable = v => Array.isArray(v) ? v.map(stable)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
function buildFirst(api, type) {
  const a = api.legalActions({ types: ['build'] }).actions.find(a => a.building === type);
  const site = a?.sites?.[0];
  return site ? api.execute({ type: 'build', building: type, x: site[0], z: site[1], rot: site[2] || 0 }) : null;
}

test('SN1 快照是冻结的模拟状态对象，捕获后不被外部修改', () => {
  const { sim, api, snapshot } = bootGame(11);
  api.advance(120);
  const s = snapshot.capture();
  const before = snapshot.digest(s);
  assert.equal(s.format, 'frosthold-snapshot-v1');
  assert.equal(Object.isFrozen(s), true);
  assert.equal(Object.isFrozen(s.state), true);
  assert.equal(Object.isFrozen(s.runtime), true);
  assert.ok(s.state.rngState !== undefined && s.state.buildings && s.state.trees && s.state.groundLots);
  assert.ok(Array.isArray(s.runtime.villagers) && s.runtime.villagers.length === sim.villagers.length);
  assert.throws(() => { 'use strict'; s.state.gameTime = 0; });
  assert.equal(snapshot.digest(s), before);
});

test('SN2 捕获→恢复→再捕获：观察投影与完整快照状态一致', () => {
  const { api, snapshot } = bootGame(11);
  api.advance(450);
  const s = snapshot.capture();
  const obs = api.observe();
  const restored = snapshot.restore(s);
  assert.equal(restored.ok, true, restored.error);
  assert.equal(same(api.observe(), obs), true, '恢复后 observe() 应与捕获时一致');
  const c = snapshot.capture();
  const cmp = snapshot.compare(s, c);
  assert.equal(cmp.equal, true, JSON.stringify(cmp.differences));
  assert.equal(snapshot.digest(s), snapshot.digest(c));
});

test('SN3 恢复后继续推进 300 秒，观察投影与原分支逐字节一致（含 RNG）', () => {
  const { api, snapshot } = bootGame(11);
  api.advance(600);
  const s = snapshot.capture();
  api.advance(300);
  const expected = api.observe();
  const r = snapshot.restore(s);
  assert.equal(r.ok, true, r.error);
  assert.equal(snapshot.capture().state.rngState, s.state.rngState, '恢复瞬间 RNG 状态应回到快照值');
  api.advance(300);
  assert.equal(same(api.observe(), expected), true, '未来轨迹应与原分支一致');
});

test('SN4 施工中的在途木材与运料工批次原样恢复，未来建造轨迹一致', () => {
  const { sim, api, snapshot } = bootGame(11);
  Object.assign(sim.resources, { wood: 200, stone: 100, food: 150 });
  for (const type of ['gather', 'lumber', 'woodcutter', 'house', 'lumber']) {
    const r = buildFirst(api, type);
    assert.ok(r && r.ok !== false, `应能真实建造 ${type}`);
  }
  // 推进到首个“既有施工进度、又有在途木材”的真实时刻（夹具不再假定固定 25 秒仍处于该窗口）。
  let waited = 0;
  while (waited < 25 && !sim.buildings.some(b => b.progress < 1 && b.materialsInTransit > 0)) {
    api.advance(1); waited += 1;
  }
  assert.ok(sim.buildings.some(b => b.progress < 1 && b.materialsInTransit > 0), '场景应存在施工中且在途木材');
  const s = snapshot.capture();
  const obs = api.observe();
  const wood = sim.resources.wood;
  const transit = sim.buildings.filter(b => b.materialsInTransit > 0).map(b => [b.id, b.materialsInTransit]);
  const r = snapshot.restore(s);
  assert.equal(r.ok, true, r.error);
  assert.equal(same(api.observe(), obs), true);
  assert.equal(sim.resources.wood, wood, '在途木材不能被原生读档的退款规则多退');
  assert.deepEqual(sim.buildings.filter(b => b.materialsInTransit > 0).map(b => [b.id, b.materialsInTransit]), transit);
  api.advance(180);
  const expected = api.observe();
  snapshot.restore(s);
  api.advance(180);
  assert.equal(same(api.observe(), expected), true, '施工完成顺序与结果应一致');
});

test('SN5 狼群事件进行中捕获：狼群位置/血量/计时与后续轨迹一致', () => {
  const { sim, api, snapshot } = bootGame(11);
  let s = null;
  for (let t = 0; t < 220; t += 5) {
    api.advance(5);
    const c = snapshot.capture();
    if (c.runtime.timers.raid) { s = c; break; }
  }
  assert.ok(s, '应能在狼群出现后捕获快照');
  const raid = { ...s.runtime.timers.raid };
  const obs = api.observe();
  const r = snapshot.restore(s);
  assert.equal(r.ok, true, r.error);
  assert.equal(same(api.observe(), obs), true);
  assert.equal(same(snapshot.capture().runtime.timers.raid, raid), true);
  api.advance(120);
  const expected = api.observe();
  snapshot.restore(s);
  api.advance(120);
  assert.equal(same(api.observe(), expected), true, '事件后续轨迹应一致');
});

test('SN6 从高人口分支回档到早期快照：裁剪多余村民，分支互不污染', () => {
  const { sim, api, snapshot } = bootGame(11);
  Object.assign(sim.resources, { wood: 200, stone: 100, food: 300 });
  const early = snapshot.capture();
  const earlyObs = api.observe();
  for (const type of ['house', 'house', 'house']) assert.ok(buildFirst(api, type)?.ok !== false);
  api.advance(400);
  assert.ok(sim.villagers.length > early.runtime.villagers.length, '后续分支人口应多于早期快照');
  const later = snapshot.capture();
  const laterDigest = snapshot.digest(later);
  const laterObs = api.observe();
  let r = snapshot.restore(early);
  assert.equal(r.ok, true, r.error);
  assert.equal(sim.villagers.length, early.runtime.villagers.length);
  assert.equal(same(api.observe(), earlyObs), true);
  // 两个分支做不同动作
  assert.ok(buildFirst(api, 'gather')?.ok !== false);
  api.advance(60);
  const branchA = snapshot.capture();
  assert.equal(snapshot.restore(early).ok, true);
  api.advance(120);
  const branchB = snapshot.capture();
  assert.notEqual(snapshot.digest(branchA), snapshot.digest(branchB));
  assert.equal(snapshot.restore(early).ok, true);
  assert.equal(same(api.observe(), earlyObs), true);
  assert.equal(snapshot.digest(later), laterDigest, '原始快照不可变');
  assert.equal(snapshot.restore(later).ok, true);
  assert.equal(same(api.observe(), laterObs), true, '高人口分支可重新恢复');
});


test('SN9 分支清障后恢复早期快照：岩石消除与挖掘任务不泄漏，后续建造轨迹一致', () => {
  const { sim, api, snapshot } = bootGame(37);
  // 测试资源夹具：保证 house/gather/woodcutter 施工流程可执行；不用于经济结论。
  Object.assign(sim.resources, { wood: 200, stone: 100, food: 150 });
  // 从当前地图合法站点选 house，避免依赖历史地图的固定坐标。
  assert.ok(buildFirst(api, 'house')?.ok);
  api.advance(60);
  const early = snapshot.capture();
  const earlyObs = api.observe();
  const rocksAtEarly = sim.grid.filter(t => t.type === 'rock').length;
  // 另一分支：在 (4,2) 建采集小屋并推进，当前 seed 37 会清掉岩石并改变石料库存。
  assert.ok(api.execute({ type: 'build', building: 'gather', x: 4, z: 2, rot: 0 }).ok);
  api.advance(60);
  assert.ok(sim.grid.filter(t => t.type === 'rock').length < rocksAtEarly || sim.resources.stone !== early.state.resources.stone,
    '测试前提：分支应改变岩石/石料状态');
  const r = snapshot.restore(early);
  assert.equal(r.ok, true, r.error);
  assert.equal(same(api.observe(), earlyObs), true, '回档瞬间应完全回到早期快照');
  assert.equal(sim.grid.filter(t => t.type === 'rock').length, rocksAtEarly, '被后续分支清掉的岩石应恢复');
  // 回档后再建劈柴场，与全新世界执行 house→woodcutter 的终局一致。
  assert.ok(api.execute({ type: 'build', building: 'woodcutter', x: 4, z: 2, rot: 0 }).ok);
  api.advance(60);
  const branch = api.observe();
  const fresh = bootGame(37);
  Object.assign(fresh.sim.resources, { wood: 200, stone: 100, food: 150 });
  assert.ok(buildFirst(fresh.api, 'house')?.ok);
  fresh.api.advance(60);
  assert.ok(fresh.api.execute({ type: 'build', building: 'woodcutter', x: 4, z: 2, rot: 0 }).ok);
  fresh.api.advance(60);
  assert.equal(same(branch, fresh.api.observe()), true, '回档后的后续轨迹应等于全新重放');
});

test('SN7 非法快照拒绝且不改变当前世界', () => {
  const a = bootGame(11), b = bootGame(37);
  a.api.advance(60); b.api.advance(60);
  const s = a.snapshot.capture();
  const before = a.snapshot.digest(a.snapshot.capture());
  const beforeObs = a.api.observe();
  for (const bad of [null, {}, { format: 'x' }, { ...s, version: 99 }, { ...s, runtime: {} },
    b.snapshot.capture(), { ...s, state: { ...s.state, world: { ...s.state.world, seed: 999 } } }]) {
    const r = a.snapshot.restore(bad);
    assert.equal(r.ok, false);
    assert.ok(r.error);
  }
  assert.equal(a.snapshot.digest(a.snapshot.capture()), before);
  assert.equal(same(a.api.observe(), beforeObs), true);
});

test('SN7b 移除 farmSpeed 死字段后新快照不写回，旧快照携带该字段仍可恢复且轨迹一致', () => {
  const { api, snapshot } = bootGame(11);
  api.advance(120);
  const s = snapshot.capture(), baseObs = api.observe();
  assert.equal('farmSpeedCache' in s.runtime.timers, false, '新快照不再写入 farmSpeedCache');
  assert.equal('farmSpeedComputing' in s.runtime.timers, false, '新快照不再写入 farmSpeedComputing');
  const legacy = JSON.parse(JSON.stringify(s));
  legacy.runtime.timers.farmSpeedCache = 0.25;
  legacy.runtime.timers.farmSpeedComputing = true;
  api.advance(120);
  const expected = api.observe();
  const r = snapshot.restore(legacy);
  assert.equal(r.ok, true, r.error);
  assert.equal(same(api.observe(), baseObs), true, '恢复瞬间应与原快照捕获状态一致');
  const rec = snapshot.capture();
  assert.equal('farmSpeedCache' in rec.runtime.timers, false);
  assert.equal('farmSpeedComputing' in rec.runtime.timers, false);
  const cmp = snapshot.compare(legacy, rec);
  assert.equal(cmp.equal, true, '旧快照的已移除字段应按等价规范化：' + JSON.stringify(cmp.differences));
  api.advance(120);
  assert.equal(same(api.observe(), expected), true, '旧快照中的已移除字段应被忽略，后续轨迹一致');
});

test('SN8 compare/digest 能定位分支差异并识别同一状态', () => {
  const { api, snapshot } = bootGame(11);
  api.advance(100);
  const s = snapshot.capture();
  const sameCmp = snapshot.compare(s, snapshot.capture());
  assert.equal(sameCmp.equal, true);
  snapshot.restore(s);
  api.advance(30);
  const other = snapshot.capture();
  const cmp = snapshot.compare(s, other);
  assert.equal(cmp.ok, true);
  assert.equal(cmp.equal, false);
  assert.ok(cmp.differences.some(d => d.path === 'state.gameTime'), JSON.stringify(cmp.differences));
  assert.notEqual(snapshot.digest(s), snapshot.digest(other));
});

test('SN10 待建道路与施工中的村民任务可精确恢复，恢复后继续推进轨迹一致', () => {
  const { sim, api, snapshot } = bootGame(11);
  const W = sim.grid.length ? 22 : 22, grid = sim.grid;
  let a = null, b = null;
  for (const t of grid) {
    if (a || !sim.roadLand(t) || t.road || t.build || t.type === 'forest') continue;
    const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => grid[(t.z + dz) * W + (t.x + dx)])
      .find(n => n && sim.roadLand(n) && !n.road && !n.build && n.type === 'grass');
    if (nb && t.x !== Math.floor(W / 2)) { a = t; b = nb; break; }
  }
  assert.ok(a && b, '应找到相邻可铺路陆地格');
  sim.resources.wood = 100;
  assert.equal(sim.pave([a, b]), true);
  assert.equal(sim.roadJobs.length, 2);
  api.advance(3);
  assert.ok(sim.villagers.some(v => v.job && sim.roadJobs.includes(v.job)), '场景应有村民已接道路任务');
  const s = snapshot.capture();
  assert.equal(s.state.roadJobs.length, 2);
  assert.ok(s.runtime.roadJobs && s.runtime.roadJobs.length === 2);
  assert.ok(s.runtime.villagers.some(v => v.job && v.job.kind === 'road'));
  assert.equal(snapshot.restore(s).ok, true);
  const cmp = snapshot.compare(s, snapshot.capture());
  assert.equal(cmp.equal, true, JSON.stringify(cmp.differences));
  api.advance(90);
  const expected = api.observe();
  assert.equal(snapshot.restore(s).ok, true);
  api.advance(90);
  assert.equal(same(api.observe(), expected), true, '道路施工恢复后的未来轨迹应一致');
});

test('SN11 统一拆除入口生成的树木/岩石清障任务：未中断执行与快照恢复后的身份绑定、即时状态和未来轨迹一致', () => {
  const { sim, api, snapshot } = bootGame(37);
  let tree = null, rock = null;
  for (const tp of sim.treeRecords) {
    if (tp.cell === undefined || sim.removedTrees.has(tp.id) || sim.saplingIds.has(tp.id)) continue;
    const t = sim.grid[tp.cell];
    if (!t || t.build || t.road || t.roadSite || t.type === 'water' || sim.excavations.some(q => q.t === t)) continue;
    tree = t; break;
  }
  rock = sim.grid.find(t => t && t.type === 'rock' && !t.build && !t.road && !t.roadSite && !sim.excavations.some(q => q.t === t));
  assert.ok(tree && rock, '世界应同时存在可清障的树木与岩石格');
  const quote = sim.demolishTilesQuote([tree, rock]);
  assert.equal(quote.clearJobs.size, 2, '统一拆除报价应把树木与岩石列成两个清障任务');
  assert.equal(quote.clearJobs.has(tree), true, '报价应包含具体树木格');
  assert.equal(quote.clearJobs.has(rock), true, '报价应包含具体岩石格');
  assert.equal(sim.applyDemolishTiles([tree, rock]), true, '统一拆除入口应实际排队清障');
  assert.equal(sim.excavations.length, 2, '真实入口应生成两个清障任务');
  const treeTask = sim.excavations.find(e => e.t === tree);
  const rockTask = sim.excavations.find(e => e.t === rock);
  assert.ok(treeTask && rockTask, '任务应绑定到实际树木与岩石地块');
  assert.equal(sim.grid[treeTask.key], tree, '任务 key 应直接定位到该树木格');
  assert.equal(sim.grid[rockTask.key], rock, '任务 key 应直接定位到该岩石格');
  assert.ok(Array.isArray(treeTask.trees) && treeTask.trees.length > 0, '树木任务应记录具体树木 ID');
  assert.ok(rockTask.stone > 0 && rockTask.t.type === 'rock', '岩石任务应记录石料与岩石地块');
  const treeIds = treeTask.trees.slice();
  for (const id of treeIds) {
    const rec = sim.treeRecords[id];
    assert.ok(rec && rec.id === id && rec.cell === treeTask.key, `树木 ID ${id} 应真实落在这块清障格上`);
  }
  assert.equal(sim.clearedRock.has(rockTask.key), false, '清障前岩石格尚未记入已清理集合');
  // 推进到两项任务都被真实村民接手且有进度，但尚未完成；不能靠手动赋值绑定引用。
  let waited = 0;
  while (waited < 40 && !(treeTask.worker && rockTask.worker && (treeTask.progress > 0 || treeTask.workTime > 0) && (rockTask.progress > 0 || rockTask.workTime > 0))) {
    api.advance(0.25); waited += 0.25;
  }
  assert.equal(sim.excavations.length, 2, '捕获前两项清障任务都应仍在进行');
  assert.ok(treeTask.worker && rockTask.worker, '两项清障任务都应有村民接手');
  assert.ok(treeTask.worker.job === treeTask, '树木任务 worker 与村民 job 应双向引用');
  assert.ok(rockTask.worker.job === rockTask, '岩石任务 worker 与村民 job 应双向引用');
  assert.notEqual(treeTask.worker.slot, rockTask.worker.slot, '两项任务应由不同稳定 slot 的村民承担');
  assert.ok(treeTask.progress > 0 || treeTask.workTime > 0, '捕获前树木任务应已产生真实进度');
  assert.ok(rockTask.progress > 0 || rockTask.workTime > 0, '捕获前岩石任务应已产生真实进度');

  function clearingState() {
    const tasks = sim.excavations.map(q => {
      const idx = q.worker ? sim.villagers.indexOf(q.worker) : -1;
      return {
        key: q.key, x: q.t.x, z: q.t.z, progress: q.progress, workTime: q.workTime || 0,
        trees: q.trees ? q.trees.slice() : [], stone: q.stone || 0, tileType: q.t.type,
        worker: q.worker ? {
          slot: q.worker.slot, colorIndex: q.worker.colorIndex, index: idx, state: q.worker.state,
          jobIsTask: q.worker.job === q, jobKey: q.worker.job ? q.worker.job.key : null,
          jobTileMatches: q.worker.job ? q.worker.job.t === q.t : false
        } : null
      };
    }).sort((a, b) => a.key - b.key);
    const villagerJobs = [];
    sim.villagers.forEach((v, i) => {
      if (!v.job || v.job.key === undefined || !v.job.t) return;
      villagerJobs.push({ i, slot: v.slot, key: v.job.key, ownsTask: v.job.worker === v });
    });
    villagerJobs.sort((a, b) => a.slot - b.slot);
    return { tasks, villagerJobs };
  }

  const obs = api.observe();
  const s = snapshot.capture();
  const digest = snapshot.digest(s);
  const initialClearing = clearingState();
  assert.equal(initialClearing.tasks.length, 2, '捕获时应保留两项清障任务');
  assert.equal(initialClearing.tasks.find(e => e.key === treeTask.key).trees.join(','), treeIds.join(','), '捕获时应保留具体树木 ID 列表');
  assert.equal(initialClearing.tasks.find(e => e.key === rockTask.key).x, rockTask.t.x, '捕获时应保留岩石坐标');
  assert.equal(initialClearing.tasks.every(e => e.worker && e.worker.jobIsTask && e.worker.jobTileMatches), true, '捕获时每项任务都有双向绑定的村民');
  assert.equal(initialClearing.villagerJobs.length, 2, '捕获时两个村民都指向各自清障任务');
  assert.equal(initialClearing.villagerJobs.every(v => v.ownsTask), true, '村民 job 应反向指向本人');

  // 1) 原始世界不经过恢复，直接推进并记录各关键时点的观察投影、完整快照与清障身份状态。
  const segments = [1, 2, 4, 8, 16, 32, 64];
  const original = [];
  for (const seconds of segments) {
    assert.equal(api.advance(seconds).ok, true, `原始分支推进 ${seconds}s 应成功`);
    const observe = api.observe();
    const snap = snapshot.capture();
    original.push({
      seconds, observe, snapshot: snap,
      digest: snapshot.digest(snap), clearing: clearingState()
    });
  }
  assert.equal(sim.excavations.length, 0, '清障任务应在推进后完成');
  assert.equal(treeIds.every(id => sim.removedTrees.has(id)), true, '树木任务完成后所有具体树木 ID 应被移除');
  assert.equal(sim.clearedRock.has(rockTask.key), true, '岩石任务完成后岩石格应记入已清理集合');
  assert.equal(sim.grid[rockTask.key].type, 'grass', '岩石格清理后应变为草地');

  // 2) 恢复同一初始快照：即时状态、完整快照、摘要与清障任务双向身份都必须回到捕获点。
  const restored = snapshot.restore(s);
  assert.equal(restored.ok, true, restored.error || '快照恢复应成功');
  assert.equal(same(api.observe(), obs), true, '恢复瞬间 observe() 应与未中断原世界捕获时一致');
  const restoredCapture = snapshot.capture();
  const instantCmp = snapshot.compare(s, restoredCapture);
  assert.equal(instantCmp.equal, true, '恢复瞬间完整快照应与初始快照一致：' + JSON.stringify(instantCmp.differences));
  assert.equal(snapshot.digest(restoredCapture), digest, '恢复瞬间快照摘要应与初始快照一致');
  assert.deepEqual(clearingState(), initialClearing, '恢复瞬间清障任务、具体树木 ID、岩石坐标与村民双向引用应一致');

  // 3) 恢复分支执行相同推进：逐关键时点比较观察投影、完整快照、摘要与清障身份状态。
  for (const expected of original) {
    assert.equal(api.advance(expected.seconds).ok, true, `恢复分支推进 ${expected.seconds}s 应成功`);
    const actualObserve = api.observe();
    assert.equal(same(actualObserve, expected.observe), true, `+${expected.seconds}s 观察投影应与未中断分支一致`);
    const actual = snapshot.capture();
    const cmp = snapshot.compare(expected.snapshot, actual);
    assert.equal(cmp.equal, true, `+${expected.seconds}s 完整快照应与未中断分支一致：` + JSON.stringify(cmp.differences));
    assert.equal(snapshot.digest(actual), expected.digest, `+${expected.seconds}s 快照摘要应一致`);
    assert.deepEqual(clearingState(), expected.clearing, `+${expected.seconds}s 清障任务身份与进度应一致`);
  }
  assert.equal(sim.excavations.length, 0, '恢复分支重复相同推进后清障任务也应完成');
  assert.equal(treeIds.every(id => sim.removedTrees.has(id)), true, '恢复分支完成后具体树木 ID 同样被移除');
  assert.equal(sim.clearedRock.has(rockTask.key), true, '恢复分支完成后岩石格同样记入已清理集合');
});

console.log(`SNAPSHOT: ${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
