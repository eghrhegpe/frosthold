// 农业集约化实验原型：水井服务覆盖 + 夏季单畦单次灌溉 + 复用农业执行器/工具磨损/存档。
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const PROBE = 'globalThis.__experimentProbe={fieldAction,fieldHasIrrigation,irrigationServiceFor,irrigationLockStillValid,lockIrrigationTask,irrigationYieldMult,farmPendingBeds,farmSummerLaborNeed,fieldJobsAtSpeed,maxJobs,farmPhase,irrigationCoveredBeds,growFields,cropStage,load,loadOnce,captureProductionCycle,restoreProductionCycle,fieldHarvestForecast};';
const boot = (seed = 37) => bootGame(seed, { tutorial: false, experimentPatch: PROBE });
const bootF4 = (seed = 2027) => bootGame(seed, { tutorial: false, experimentPatch: PROBE, search: `?new=1&seed=${seed}&terrain=f4&tutorial=0` });
const bootF4Large = (seed = 2027) => bootGame(seed, { tutorial: false, experimentPatch: PROBE, search: `?new=1&seed=${seed}&terrain=f4&size=44&tutorial=0` });
const DT = 0.05;
let passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('PASS', name); }
  catch (e) { console.error('FAIL', name); throw e; }
}

check('I1 水井定义、建目录与 1×1 原型参数一致', () => {
  const { sim } = boot();
  const d = sim.buildingDefs.well;
  assert.ok(d, 'well definition');
  assert.deepEqual([d.w, d.d, d.jobs], [1, 1, 0]);
  assert.equal(d.cost.wood, 2); assert.equal(d.cost.stone, 4);
  assert.ok(sim.p2.pages.newBuild.some(r => r[0] === 'well'), 'well build row');
  const g = sim.makeBuilding('well', 2, 1, 0, 1);
  assert.equal(g?.userData?.type, 'well', 'well model registered');
  assert.equal(sim.p2.irrigation.radius, 3);
  assert.equal(sim.p2.irrigation.yieldMult, 1.5);
  assert.equal(sim.p2.irrigation.actionSec, 12);
});

check('I2 水井覆盖：半径 3 欧氏距离、边界、完工/启用/未拆除约束', () => {
  const { sim } = boot();
  const { fieldHasIrrigation, irrigationCoveredBeds } = sim.experimentProbe;
  const keep = sim.buildings.splice(0);
  try {
    const well = { type: 'well', x: 0, z: 0, progress: 1, active: true };
    const field = (x, z, type = 'plot') => ({ type, x, z, progress: 1, active: true, sown: [null, null] });
    sim.buildings.push(well);
    assert.equal(fieldHasIrrigation(field(3, 0)), true, 'x=3 boundary');
    assert.equal(fieldHasIrrigation(field(3.01, 0)), false, 'just outside radius');
    assert.equal(fieldHasIrrigation(field(2.2, 2.2)), false, 'euclidean 3.11 > 3');
    assert.equal(fieldHasIrrigation(field(1, 1, 'farm')), true, 'farm center covered');
    sim.buildings.push(field(1, 1, 'farm'));
    assert.equal(irrigationCoveredBeds(well), 2, '3x3 farm counts 2 beds');
    well.progress = 0.99; assert.equal(fieldHasIrrigation(field(1, 0)), false, 'unfinished well');
    well.progress = 1; well.active = false; assert.equal(fieldHasIrrigation(field(1, 0)), false, 'paused well');
    well.active = true; well.removed = true; assert.equal(fieldHasIrrigation(field(1, 0)), false, 'removed well');
    well.removed = false;
    sim.buildings.push({ ...well, x: 0, z: 0 });
    assert.equal(sim.experimentProbe.irrigationCoveredBeds(well), 2, 'overlap must not double count');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('I3 fieldAction 唯一判定：春播/夏灌/秋收/已灌/成熟优先/无井', () => {
  const { sim } = boot();
  const p = sim.experimentProbe;
  const keep = sim.buildings.splice(0);
  try {
    const well = { type: 'well', x: 0, z: 0, progress: 1, active: true };
    const field = { type: 'plot', x: 1, z: 0, progress: 1, active: true, sown: [null], sownYears: [] };
    sim.buildings.push(well);
    sim.setSeasonForWorkTest(0);
    assert.equal(p.fieldAction(field, 0), 'sow');
    sim.setSeasonForWorkTest(1);
    field.sown = [{ id: 'barley', batchId: 9, heat: 0, start: sim.gameTime, duration: 90 }];
    assert.equal(p.fieldAction(field, 0), 'irrigate');
    field.sown[0].irrigated = true;
    assert.equal(p.fieldAction(field, 0), null, 'already irrigated');
    field.sown[0].irrigated = false; field.sown[0].heat = 90;
    assert.equal(p.fieldAction(field, 0), 'harvest', 'mature crop must harvest, never irrigate');
    field.sown[0].heat = 0; well.active = false;
    assert.equal(p.fieldAction(field, 0), null, 'no active well');
    well.active = true; sim.setSeasonForWorkTest(2); field.sown[0].heat = 90;
    assert.equal(p.fieldAction(field, 0), 'harvest', 'autumn harvest');
    assert.equal(p.irrigationYieldMult({ irrigated: true }), 1.5);
    assert.equal(p.irrigationYieldMult({ irrigated: false }), 1);
    assert.equal(p.irrigationYieldMult(null), 1);
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('I4 夏季自动编制：18 畦满工具 4 人 / 徒手 6 人；豆类 72 秒期限更紧且成熟后只算收割', () => {
  const { sim } = boot();
  const p = sim.experimentProbe;
  const keep = sim.buildings.splice(0);
  try {
    const plots = Array.from({ length: 18 }, (_, i) => ({
      type: 'plot', x: 0, z: 0, progress: 1, active: true, sownYears: [1],
      sown: [{ id: i < 9 ? 'barley' : 'beans', batchId: i + 1, heat: 0, start: sim.gameTime, duration: 90 }],
    }));
    plots.forEach(t => { t.region = plots; });
    const head = plots[0], well = { type: 'well', x: 0, z: 0, progress: 1, active: true };
    sim.buildings.push(...plots, well);
    sim.setSeasonForWorkTest(1); sim.setSeasonTimeForWorkTest(0);
    assert.equal(p.farmPendingBeds(head, 'summer'), 18);
    assert.equal(p.fieldJobsAtSpeed(head, 1, 12), 4, '18 barley full tools: ceil(18*12/(90*.75))=4');
    assert.equal(p.fieldJobsAtSpeed(head, 0.6, 12), 6, '18 barley bare hands: ceil(18*20/(90*.75))=6');
    assert.equal(p.fieldJobsAtSpeed(head, 1, 12), 4, 'mixed 9 barley + 9 beans at t=0 still 4');
    sim.setSeasonTimeForWorkTest(65);
    plots.forEach(t => { t.sown[0].heat = 65; });
    assert.equal(p.fieldJobsAtSpeed(head, 1, 12), 18, 'near maturity urgent demand capped at 18 beds');
    plots.slice(9).forEach(t => { t.sown[0].heat = 72; });
    assert.equal(p.fieldAction(plots[9], 0), 'harvest');
    assert.equal(p.farmPendingBeds(head, 'summer'), 18, 'mature beans remain pending as harvest, not irrigate');
    plots.forEach(t => { if (t.sown[0]) t.sown[0].irrigated = true; });
    // 已灌溉但未成熟的大麦不再待办；成熟豆类仍需收割。
    const pending = p.farmPendingBeds(head, 'summer');
    assert.ok(pending >= 1 && pending <= 9, 'irrigated growing barley leaves summer queue; mature beans stay');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

function workingFixture(seed = 37) {
  const { sim, api } = boot(seed);
  // Use grass cells adjacent to the hall blueprint; seedBuild is the standard fixture path.
  sim.seedBuild('well', 2, 1); const well = sim.buildings.at(-1);
  sim.seedBuild('plot', 1, 2); const plot = sim.buildings.at(-1);
  plot.active = true;
  const crop = { id: 'barley', batchId: 9001, heat: 0, start: sim.gameTime, duration: 90 };
  plot.sown = [crop]; plot.sownYears = [sim.year];
  for (const b of sim.buildings) b.workers = [];
  for (const v of sim.villagers) Object.assign(v, { job: null, state: 'idle', wait: 0, readyAt: 0, retryAt: 0, path: [], wandering: false });
  sim.resources.happiness = 100; sim.resources.tools = 10; sim.resources.toolWear = 0; sim.resources.autoFarm = false;
  sim.setSeasonForWorkTest(1); sim.setSeasonTimeForWorkTest(0);
  const v = sim.villagers[0];
  const step = (n = 1) => {
    for (let i = 0; i < n; i++) {
      sim.stepVillagers(DT);
      sim.setTimeForWorkTest(sim.gameTime + DT);
      sim.setSeasonTimeForWorkTest(sim.seasonTime + DT);
    }
  };
  const assign = (target, cropObj = plot.sown?.[0]) => {
    if (cropObj) { cropObj.start = sim.gameTime; }
    const ok = sim.assignProduction(v, null, false, new Set());
    if (!ok) return false;
    if (v.job !== target) { sim.releaseVillager(v); return false; }
    if (!target.workers.includes(v)) target.workers.push(v);
    Object.assign(v, { state: 'working', wait: 0, x: target.x + 1, z: target.z + 1, tx: target.x + 1, tz: target.z + 1, path: [] });
    return true;
  };
  return { sim, api, well, plot, crop, v, step, assign };
}

check('I5 执行器：灌溉 12 秒完成、工具连续磨损一次、重复灌溉被拒绝', () => {
  const { sim, well, plot, crop, v, step, assign } = workingFixture();
  assert.equal(assign(plot), true, 'irrigation job assigned');
  assert.equal(v.farmAction, 'irrigate');
  assert.equal(v.cropBatchId, 9001);
  let t = 0, ticks = 0;
  while (!crop.irrigated && ticks < 400) { step(); t += DT; ticks++; }
  assert.equal(crop.irrigated, true, 'crop irrigated flag set');
  assert.ok(Math.abs(t - 12) <= 0.11, `standard irrigation duration ~12s, got ${t.toFixed(2)}`);
  assert.ok(sim.resources.toolWear > 1.2 && sim.resources.toolWear < 1.5, `continuous wear ~12/9, got ${sim.resources.toolWear}`);
  assert.equal(v.farmAction, undefined, 'action binding cleared');
  assert.equal(v.job, null, 'no pending field action releases worker');
  assert.equal(assign(plot), false, 'one irrigation per crop batch; duplicate rejected');
  // Pausing/removing the well after completion must not revoke the earned yield.
  well.active = false;
  assert.equal(plot.sown[0].irrigated, true);
});

check('I6 收获结算：已灌溉 12 粮 / 未灌溉 8 粮；水井停用不撤销收益；预测同源', () => {
  const { sim, api, well, plot, crop, v, step, assign } = workingFixture();
  sim.seedBuild('plot', 2, 3); const second = sim.buildings.at(-1);
  second.active = true; second.sown = [{ id: 'barley', batchId: 9002, heat: 0, start: sim.gameTime, duration: 90 }]; second.sownYears = [sim.year];
  crop.irrigated = true; well.active = false; // 已灌溉收益保留
  const forecast = sim.experimentProbe.fieldHarvestForecast();
  const fIrr = forecast.items.find(x => x.buildingId === plot.id);
  const fPlain = forecast.items.find(x => x.buildingId === second.id);
  assert.equal(fIrr.raw, 12, 'forecast reads irrigated factor');
  assert.equal(fPlain.raw, 8, 'forecast plain yield');
  const grainTotal = () => sim.groundLots.filter(l => l.kind === 'rawGrain').reduce((s, l) => s + l.amount, 0)
    + (sim.resources.foodTypes?.grain || 0);
  const baseGrain = grainTotal();
  // harvest plot (irrigated)
  crop.heat = 90;
  assert.equal(assign(plot), true, 'irrigated harvest assigned');
  assert.equal(v.farmAction, 'harvest');
  let n = 0; while (v.job && n < 400) { step(); n++; }
  assert.equal(grainTotal() - baseGrain, 12, 'irrigated harvest amount 12');
  // harvest second (plain)
  second.sown[0].heat = 90;
  assert.equal(assign(second, second.sown[0]), true, 'plain harvest assigned');
  n = 0; while (v.job && n < 400) { step(); n++; }
  assert.equal(grainTotal() - baseGrain, 20, 'plain harvest adds 8 (12 + 8)');
});

check('I7 成熟抢占：豆类在灌溉投入途中成熟时释放岗位，wait 不继承给收割；新任务从 0 开始', () => {
  const { sim, well, plot, crop, v, step, assign } = workingFixture();
  crop.id = 'beans'; crop.heat = 71.5; crop.batchId = 9010;
  assert.equal(assign(plot), true, 'irrigation starts before maturity');
  assert.equal(v.farmAction, 'irrigate');
  // 0.5s until maturity; use growFields + stepVillagers so season clock stays under test control.
  for (let i = 0; i < 12; i++) {
    sim.experimentProbe.growFields(DT);
    step();
  }
  assert.equal(sim.experimentProbe.cropStage(crop), 4, 'beans matured');
  assert.notEqual(crop.irrigated, true, 'irrigation must not complete after maturity');
  assert.equal(v.wait, 0, 'partial irrigation time discarded, not reused');
  assert.notEqual(v.farmAction, 'irrigate', 'irrigation binding gone');
  if (v.job) {
    // 释放后同一 tick 的空闲派工可以立刻改派收割，但必须是新任务、从头计时。
    assert.equal(v.job, plot);
    assert.equal(v.farmAction, 'harvest');
    assert.equal(v.state, 'toWork');
    assert.equal(v.wait, 0, 'harvest starts from zero');
  } else {
    assert.equal(assign(plot), true, 'harvest job can be assigned now');
    assert.equal(v.farmAction, 'harvest');
    assert.equal(v.wait, 0, 'harvest starts from zero');
  }
});

check('I8 水井中途停用：灌溉动作失效并释放，重新启用后从零开始', () => {
  const { sim, well, plot, crop, v, step, assign } = workingFixture();
  assert.equal(assign(plot), true);
  step(40); // 2s
  assert.ok(v.wait > 1.5 && !crop.irrigated);
  well.active = false;
  step(1);
  assert.equal(v.job, null, 'paused well invalidates irrigation action');
  assert.equal(v.wait, 0);
  assert.ok(!crop.irrigated, 'partial irrigation not completed');
  well.active = true;
  assert.equal(assign(plot), true, 're-enabled well eligible again');
  assert.equal(v.wait, 0, 'restarts at zero');
});

check('I9 生产周期记录：捕获 farmAction/cropBatch，旧记录缺 action 时不继承 wait', () => {
  const { sim, plot, crop, v, step, assign } = workingFixture();
  assert.equal(assign(plot), true);
  step(100); // 5s
  const p = sim.experimentProbe;
  const record = p.captureProductionCycle(v);
  assert.equal(record.farmAction, 'irrigate');
  assert.equal(record.cropBatch, 9001);
  assert.ok(Math.abs(record.wait - 5) < 0.2);
  // 匹配记录可恢复 5 秒进度
  v.wait = 0; v.workCycleBasis = 12;
  p.restoreProductionCycle(v, record);
  assert.ok(Math.abs(v.wait - record.wait) < 1e-9);
  assert.equal(v.farmAction, 'irrigate');
  // 旧档记录缺少 farmAction：绝不继承旧 wait
  const legacy = { ...record }; delete legacy.farmAction;
  v.wait = 0; p.restoreProductionCycle(v, legacy);
  assert.equal(v.wait, 0, 'legacy record without action resets wait');
  assert.equal(v.farmAction, undefined);
  // 记录仍为灌溉，但作物已成熟：动作不匹配，同样不继承
  v.wait = 0; crop.heat = 90;
  p.restoreProductionCycle(v, record);
  assert.equal(v.wait, 0, 'mismatched action resets wait');
});

check('I10 原生存档读档：灌溉中进度写入周期记录，冷读档按原语义重新派工，irrigated 标记持久化', () => {
  const { sim, well, plot, crop, v, step, assign } = workingFixture();
  crop.batchId = 777;
  assert.equal(assign(plot), true);
  step(100); // 5s
  sim.save();
  const raw = sim.savedRaw;
  assert.ok(raw, 'saved raw exists');
  const saved = JSON.parse(raw);
  const rec = (saved.productionCycles || []).find(r => r && r.jobId === plot.id && r.farmAction === 'irrigate');
  assert.ok(rec, 'save productionCycles includes farmAction=irrigate');
  assert.ok(Math.abs(rec.wait - 5) < 0.25, `saved partial wait ~5s, got ${rec.wait}`);
  assert.equal(rec.cropBatch, 777);
  // 冷读档：原版不保存 actor 路径，worker 回到正常派工；作物批次与标记必须完整恢复。
  const restored = bootGame(37, { nativeRaw: raw, experimentPatch: PROBE });
  const rp = restored.sim.buildings.find(b => b.type === 'plot' && b.x === plot.x && b.z === plot.z);
  const rc = rp?.sown?.[0];
  assert.ok(rc && rc.id === 'barley' && rc.batchId === 777, 'crop batch persisted');
  assert.ok(!rc.irrigated, 'mid-irrigation partial work did not mark crop irrigated');
  assert.ok(!restored.sim.villagers.some(w => w.job === rp && w.wait > 0), 'cold reopen never carries old partial wait');
  // 读档后重新派工并完成灌溉
  const rv = restored.sim.villagers.find(w => !w.job) || restored.sim.villagers[0];
  Object.assign(rv, { job: null, state: 'idle', wait: 0, readyAt: 0, retryAt: 0, path: [], wandering: false });
  const ok = restored.sim.assignProduction(rv, null, false, new Set());
  assert.equal(ok, true, 'irrigation can be redispatched after load');
  assert.equal(rv.job, rp);
  if (!rp.workers.includes(rv)) rp.workers.push(rv);
  Object.assign(rv, { state: 'working', wait: 0, x: rp.x + 1, z: rp.z + 1, tx: rp.x + 1, tz: rp.z + 1, path: [] });
  let n = 0;
  while (!rc.irrigated && n < 400) {
    restored.sim.stepVillagers(DT);
    restored.sim.setTimeForWorkTest(restored.sim.gameTime + DT);
    restored.sim.setSeasonTimeForWorkTest(restored.sim.seasonTime + DT);
    n++;
  }
  assert.equal(rc.irrigated, true, 'irrigation completes after reload');
  // 再次存档读档：已经完成的 irrigated 标记必须随 sown 持久化
  restored.sim.save();
  const reopened = bootGame(37, { nativeRaw: restored.sim.savedRaw, experimentPatch: PROBE });
  const rp2 = reopened.sim.buildings.find(b => b.type === 'plot' && b.x === plot.x && b.z === plot.z);
  assert.equal(rp2?.sown?.[0]?.irrigated, true, 'irrigated flag persisted across save/load');
  assert.equal(rp2?.sown?.[0]?.batchId, 777);
});

check('I11 真实建造入口：水井可经 GameAPI 建造，检查面板/卡片不抛错', () => {
  const { sim, api } = boot(37);
  sim.resources.wood = 20; sim.resources.stone = 20;
  const r = api.execute({ type: 'build', building: 'well', x: 2, z: 1, rot: 0 });
  assert.equal(r.ok, true, JSON.stringify(r.error));
  const well = sim.buildings.find(b => b.id === r.result.buildingId);
  assert.equal(well.type, 'well');
  // Completed fixture path for site inspector / HUD text (the build just placed is a blueprint).
  well.progress = 1; well.active = true;
  assert.ok(sim.buildingDefs.plot.desc.includes('水井实验原型'), 'plot card mentions optional irrigation');
  const tiles = sim.siteStatTiles(well);
  assert.ok(Array.isArray(tiles) && tiles.some(x => x.label === '覆盖农田'), 'well site tiles');
  const info = sim.buildingInfo(well);
  assert.ok(String(info?.detail || '').includes('半径 3 格'), 'well building info detail');
});

check('I12 检查器与 HUD 使用相同的覆盖，待灌数仅统计合格夏季作物', () => {
  const { sim } = boot();
  const crop = (irrigated = false) => ({ id: 'barley', heat: 0, start: sim.gameTime, duration: 90, irrigated });
  const well = { type: 'well', x: 0, z: 0, progress: 1, active: true };
  const field = (x, z, type = 'plot', extra = {}) =>
    ({ type, x, z, progress: 1, active: true, sown: [crop()], ...extra });
  sim.buildings.splice(0, sim.buildings.length,
    well,
    field(3, 0),
    field(1, 1, 'farm', { sown: [crop(), crop(true)] }),
    field(3.01, 0),
    field(1, 0, 'plot', { progress: 0.99 }),
    field(0, 1, 'plot', { active: false }),
    field(-1, 0, 'plot', { removed: true }));
  const checkCounts = (fields, beds) => {
    const [coverage, eligible] = sim.siteStatTiles(well);
    assert.equal(coverage.value, fields + ' 格');
    assert.equal(eligible.value, beds + ' 畦');
    const [, detail] = sim.buildingDetails(well);
    assert.ok(detail.includes('覆盖 ' + fields + ' 格农田 / ' + beds + ' 畦'));
    return detail;
  };
  sim.setSeasonForWorkTest(1);
  assert.ok(checkCounts(2, 3).includes('本季待灌溉 2 畦'));
  well.active = false;
  assert.ok(checkCounts(0, 0).includes('本季待灌溉 0 畦'));
  well.active = true;
  sim.setSeasonForWorkTest(0);
  assert.ok(!checkCounts(2, 3).includes('本季待灌溉'));
});

// ── 供水层 Stage A：服务描述 / 稳定选源 / 任务锁源 / 周期与快照持久化 ──
function serviceFixture(opts = {}) {
  const a = boot(37);
  const { sim } = a;
  sim.seedBuild('well', 2, 1); const well = sim.buildings.at(-1);
  sim.seedBuild('plot', 1, 2); const plot = sim.buildings.at(-1);
  plot.sown = [{ id: 'barley', batchId: 7001, heat: 0, start: sim.gameTime, duration: 90 }];
  plot.sownYears = [sim.year];
  sim.setSeasonForWorkTest(1); sim.setSeasonTimeForWorkTest(0);
  Object.assign(sim.resources, { happiness: 100, tools: opts.tools ?? 10, toolWear: 0, autoFarm: false });
  const v = sim.villagers[0];
  for (const b of sim.buildings) b.workers = [];
  for (const actor of sim.villagers) Object.assign(actor, { state: 'idle', job: null, path: [], retryAt: 0, readyAt: actor === v ? 0 : 10000 });
  assert.ok(sim.assignProduction(v, null, false, new Set()));
  assert.equal(v.job, plot);
  Object.assign(v, { state: 'working', wait: 0, path: [], x: plot.x + 1, z: plot.z + 1, tx: plot.x + 1, tz: plot.z + 1 });
  const tick = (game, n = 1) => {
    for (let i = 0; i < n; i++) {
      game.sim.stepVillagers(DT);
      game.sim.setTimeForWorkTest(game.sim.gameTime + DT);
      game.sim.setSeasonTimeForWorkTest(game.sim.seasonTime + DT);
    }
  };
  return { a, sim, well, plot, v, tick };
}

check('S1 水井服务描述：资格/来源/基础12秒/有效工时随工具/倍率1.5，范围外无服务', () => {
  const { sim } = boot();
  const { irrigationServiceFor, fieldHasIrrigation } = sim.experimentProbe;
  const keep = sim.buildings.splice(0);
  try {
    const well = { id: 42, type: 'well', x: 0, z: 0, progress: 1, active: true };
    sim.buildings.push(well);
    sim.resources.tools = 0; sim.resources.toolWear = 0;
    const inside = { type: 'plot', x: 1, z: 0, progress: 1, active: true, sown: [null] };
    const svc = irrigationServiceFor(inside);
    assert.ok(svc, 'well in range gives service');
    assert.equal(svc.eligible, true);
    assert.equal(svc.sourceType, 'well');
    assert.equal(svc.sourceId, '42');
    assert.equal(svc.baseWorkSeconds, 12);
    assert.equal(svc.irrigationMultiplier, 1.5);
    assert.equal(svc.effectiveWorkSeconds, +sim.farmActionDuration(null).toFixed(4), 'effective work uses existing farmActionDuration path');
    assert.equal(fieldHasIrrigation(inside), true);
    assert.equal(irrigationServiceFor({ type: 'plot', x: 3.01, z: 0, progress: 1, active: true }), null);
    well.progress = 0.99;
    assert.equal(irrigationServiceFor(inside), null, 'unfinished well has no service');
    well.progress = 1; well.active = false;
    assert.equal(irrigationServiceFor(inside), null, 'paused well has no service');
    well.active = true; well.removed = true;
    assert.equal(irrigationServiceFor(inside), null, 'removed well has no service');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('S2 蓄水井沿用同一服务接口：半径5覆盖、基础工时仍12秒', () => {
  const { sim } = boot();
  const { irrigationServiceFor } = sim.experimentProbe;
  const keep = sim.buildings.splice(0);
  try {
    const well = { id: 7, type: 'well', variant: 'cistern', x: 0, z: 0, progress: 1, active: true };
    sim.buildings.push(well);
    assert.ok(irrigationServiceFor({ type: 'plot', x: 1, z: 0, progress: 1, active: true }), 'cistern covers near');
    const svc = irrigationServiceFor({ type: 'plot', x: 4, z: 0, progress: 1, active: true });
    assert.ok(svc, 'cistern covers distance 4');
    assert.equal(svc.sourceType, 'well');
    assert.equal(svc.baseWorkSeconds, 12, 'cistern does not change base work seconds');
    assert.equal(svc.sourceId, '7');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('S3 多水源不叠加：同效时按距离、再按数字 id 稳定选择', () => {
  const { sim } = boot();
  const { irrigationServiceFor } = sim.experimentProbe;
  const keep = sim.buildings.splice(0);
  try {
    const field = { type: 'plot', x: 4, z: 0, progress: 1, active: true };
    sim.buildings.push(
      { id: 10, type: 'well', x: 1, z: 0, progress: 1, active: true },
      { id: 9, type: 'well', x: 3, z: 1, progress: 1, active: true },
    );
    assert.equal(irrigationServiceFor(field).sourceId, '9', 'nearer well wins');
    sim.buildings.length = 0;
    sim.buildings.push(
      { id: 10, type: 'well', x: 4, z: -3, progress: 1, active: true },
      { id: 9, type: 'well', x: 4, z: 3, progress: 1, active: true },
    );
    assert.equal(irrigationServiceFor(field).sourceId, '9', 'equal distance picks smaller numeric id');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('S4 任务开始锁定来源/工时；热快照与原生存档都保留锁', () => {
  const { a, sim, plot, v, tick } = serviceFixture();
  const expected = sim.experimentProbe.irrigationServiceFor(plot, { v });
  assert.equal(v.farmAction, 'irrigate');
  assert.equal(v.irrigationSourceId, expected.sourceId, 'source locked at assignment');
  assert.equal(v.irrigationSourceType, 'well');
  assert.equal(v.irrigationBaseSeconds, 12);
  assert.equal(v.irrigationEffectiveSeconds, expected.effectiveWorkSeconds);
  tick(a, 20);
  assert.ok(v.wait > 0.9, 'work progressed');
  const record = sim.experimentProbe.captureProductionCycle(v);
  assert.equal(record.irrigationSourceId, expected.sourceId, 'native cycle records source');
  assert.equal(record.irrigationBaseSeconds, 12);
  assert.equal(record.irrigationSourceType, 'well');
  const hot = a.snapshot.capture();
  const b = boot(37);
  assert.ok(b.snapshot.restore(hot).ok);
  const bv = b.sim.villagers[0];
  const bp = b.sim.buildings.find(x => x.id === plot.id);
  assert.equal(bv.job, bp);
  assert.equal(bv.irrigationSourceId, expected.sourceId, 'hot snapshot restores lock source');
  assert.equal(bv.irrigationSourceType, 'well');
  assert.equal(bv.irrigationBaseSeconds, 12);
  assert.equal(bv.irrigationEffectiveSeconds, expected.effectiveWorkSeconds);
  assert.equal(bv.wait, v.wait);
  assert.equal(b.sim.experimentProbe.irrigationLockStillValid(bv, bp), true);
  tick(a); tick(b);
  assert.equal(bv.wait, v.wait, 'locked irrigation resumes in lockstep');
  assert.equal(b.sim.resources.toolWear, sim.resources.toolWear);
  sim.save();
  const saved = JSON.parse(sim.savedRaw);
  const savedCycle = (saved.productionCycles || []).find(r => r?.jobId === plot.id);
  assert.ok(savedCycle, 'native save includes working cycle');
  assert.equal(savedCycle.irrigationSourceId, expected.sourceId);
  assert.equal(savedCycle.irrigationBaseSeconds, 12);
});

check('S5 停用锁定来源使任务失效并清锁归零；重新启用后重新锁源从零开始', () => {
  const { a, sim, well, plot, v, tick } = serviceFixture();
  tick(a, 10);
  assert.ok(v.wait > 0);
  well.active = false;
  tick(a, 1);
  assert.equal(v.job, null, 'invalid source releases worker');
  assert.equal(v.wait, 0);
  assert.equal(v.farmAction, undefined);
  assert.equal(v.irrigationSourceId, undefined, 'lock cleared on release');
  well.active = true;
  assert.ok(sim.assignProduction(v, null, false, new Set()));
  Object.assign(v, { state: 'working', wait: 0, path: [], x: plot.x + 1, z: plot.z + 1, tx: plot.x + 1, tz: plot.z + 1 });
  assert.equal(v.farmAction, 'irrigate');
  assert.ok(v.irrigationSourceId != null, 'reacquires lock');
  assert.equal(v.wait, 0, 'starts from zero after invalidation');
});

// ── Stage B：河岸水车（临河放置、8 秒服务、与井竞争/回退、锁源失效、读档） ──
const gridAnchor = (sim, t) => ({ x: t.x - sim.HALF_W + 1, z: t.z - sim.HALF_Z + 1 });
function findRiverbank(sim, type = 'waterwheel') {
  for (const t of sim.grid) {
    if (t.type === 'water' || t.build || t.road || t.roadSite) continue;
    const a = gridAnchor(sim, t);
    if (sim.canPlace(type, a.x, a.z, 0)) return { ...a, tile: t };
  }
  return null;
}
function findLandNear(sim, origin, { min = 1, max = 6 } = {}) {
  let best = null, bestD = Infinity;
  for (const t of sim.grid) {
    if (t.type === 'water' || t.build || t.road || t.roadSite) continue;
    const d = Math.hypot(t.x - origin.x, t.z - origin.z);
    if (d < min || d > max || d >= bestD) continue;
    if (!sim.canPlace('plot', t.x, t.z, 0)) continue;
    best = t; bestD = d;
  }
  return best;
}

check('B1 河岸水车定义/目录/地形放置：1×1、临水才可建、水域/内陆拒绝', () => {
  const { sim } = bootF4();
  const def = sim.buildingDefs.waterwheel;
  assert.ok(def, 'waterwheel def');
  assert.equal(def.label, '河岸水车');
  assert.deepEqual([def.w, def.d, def.jobs], [1, 1, 0]);
  assert.equal(def.cost.wood, 5); assert.equal(def.cost.stone, 5);
  assert.ok(sim.p2.pages.newBuild.some(r => r[0] === 'waterwheel'), 'build catalog row');
  assert.equal(sim.p2.irrigation.waterwheelRadius, 6);
  assert.equal(sim.p2.irrigation.waterwheelWorkSeconds, 8);
  const g = sim.makeBuilding('waterwheel', 0, 0, 0, 1);
  assert.equal(g?.userData?.type, 'waterwheel', 'model registered');
  const bank = findRiverbank(sim);
  assert.ok(bank, 'seed map has a buildable owned riverbank cell');
  assert.equal(sim.canPlace('waterwheel', bank.x, bank.z, 0), true, 'actual riverbank cell allowed');
  assert.equal(sim.p2.irrigation.waterwheelRiverAdjacent({ x: bank.x, z: bank.z, rot: 0 }), true);
  const water = sim.grid.find(t => t.type === 'water');
  assert.ok(water);
  assert.ok(sim.placeBlockReason('waterwheel', water.x, water.z, 0), 'empty water tile rejected');
  let inland = null;
  for (const t of sim.grid) {
    if (t.type === 'water' || t.build || t.road || t.roadSite) continue;
    if (!sim.canPlace('waterwheel', t.x, t.z, 0)) {
      const why = sim.placeBlockReason('waterwheel', t.x, t.z, 0);
      if (why.includes('河岸水车需要紧邻实际水域')) { inland = { t, why }; break; }
    }
  }
  assert.ok(inland, 'inland owned cell rejected with riverbank reason');
});

check('B2 水车服务：半径6/基础8秒/实际临河校验/未完工停用移除无效', () => {
  const { sim } = bootF4();
  const bank = findRiverbank(sim);
  assert.ok(bank);
  const keep = sim.buildings.splice(0);
  try {
    const w = { id: 501, type: 'waterwheel', x: bank.x, z: bank.z, rot: 0, progress: 1, active: true };
    sim.buildings.push(w);
    const near = { type: 'plot', x: bank.x + 2, z: bank.z + 1, progress: 1, active: true };
    const far = { type: 'plot', x: bank.x + 6, z: bank.z + 1, progress: 1, active: true };
    const svc = sim.p2.irrigation.irrigationServiceFor(near);
    assert.ok(svc, 'waterwheel service in range');
    assert.equal(svc.eligible, true);
    assert.equal(svc.sourceType, 'waterwheel');
    assert.equal(svc.sourceId, '501');
    assert.equal(svc.baseWorkSeconds, 8);
    assert.equal(svc.irrigationMultiplier, 1.5);
    const normal = +sim.farmActionDuration(null).toFixed(4);
    assert.ok(Math.abs(svc.effectiveWorkSeconds - normal * 8 / 12) < 1e-3, 'effective work scales existing duration by 8/12');
    assert.equal(sim.p2.irrigation.irrigationServiceFor(far), null, 'outside radius 6');
    w.progress = 0.99; assert.equal(sim.p2.irrigation.irrigationServiceFor(near), null, 'unfinished');
    w.progress = 1; w.active = false; assert.equal(sim.p2.irrigation.irrigationServiceFor(near), null, 'paused');
    w.active = true; w.removed = true; assert.equal(sim.p2.irrigation.irrigationServiceFor(near), null, 'removed');
    w.removed = false;
    // 同坐标但没有实际临水地形（移到内陆）时不提供资格。
    const inland = { ...w, x: 0, z: 0, rot: 0 };
    assert.equal(sim.p2.irrigation.waterwheelRiverAdjacent(inland), false, 'inland coordinates lose river adjacency');
    assert.equal(sim.p2.irrigation.irrigationServiceFor({ type: 'plot', x: 1, z: 0, progress: 1, active: true }), null);
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

function waterwheelFixture() {
  const a = bootF4(2027);
  const { sim } = a;
  const bank = findRiverbank(sim);
  assert.ok(bank, 'riverbank');
  sim.seedBuild('waterwheel', bank.x, bank.z); const ww = sim.buildings.at(-1);
  const v = sim.villagers[0];
  for (const b of sim.buildings) b.workers = [];
  for (const actor of sim.villagers) Object.assign(actor, { state: 'idle', job: null, path: [], retryAt: 0, readyAt: actor === v ? 0 : 10000 });
  // 在半径内寻找一块从聚落可达的耕地（河岸附近有些格子临水但无可达工作位）。
  let plot = null;
  const candidates = sim.grid.filter(t => t.type !== 'water' && !t.build && !t.road && !t.roadSite)
    .map(t => ({ t, ...gridAnchor(sim, t) }))
    .map(o => ({ ...o, d: Math.hypot(o.x - bank.x, o.z - bank.z) }))
    .filter(o => o.d >= 1.5 && o.d <= 5.9 && sim.canPlace('plot', o.x, o.z, 0))
    .sort((a, c) => a.d - c.d);
  for (const { t, x, z } of candidates) {
    sim.seedBuild('plot', x, z);
    const p = sim.buildings.at(-1);
    if (sim.buildingApproach(p, v, 'worker')?.path?.length) { plot = p; break; }
    sim.buildings.pop(); t.build = null;
  }
  assert.ok(plot, 'reachable field within waterwheel radius');
  plot.sown = [{ id: 'barley', batchId: 7101, heat: 0, start: sim.gameTime, duration: 90 }];
  plot.sownYears = [sim.year];
  sim.setSeasonForWorkTest(1); sim.setSeasonTimeForWorkTest(0);
  Object.assign(sim.resources, { happiness: 100, tools: 10, toolWear: 0, autoFarm: false });
  const tick = (game, n = 1) => {
    for (let i = 0; i < n; i++) {
      game.sim.stepVillagers(DT);
      game.sim.setTimeForWorkTest(game.sim.gameTime + DT);
      game.sim.setSeasonTimeForWorkTest(game.sim.seasonTime + DT);
    }
  };
  const assign = () => {
    const cell = sim.nearestWalkableCell(plot.x + 1, plot.z + 1) || { x: plot.x, z: plot.z };
    Object.assign(v, { state: 'idle', job: null, path: [], x: cell.x, z: cell.z, tx: cell.x, tz: cell.z });
    assert.ok(sim.assignProduction(v, null, false, new Set()));
    assert.equal(v.job, plot);
    Object.assign(v, { state: 'working', wait: 0, path: [], x: plot.x + 1, z: plot.z + 1, tx: plot.x + 1, tz: plot.z + 1 });
  };
  return { a, sim, ww, plot, v, tick, assign };
}

check('B3 水车执行：基础8秒完成灌溉并计磨损，锁源工时=8', () => {
  const { a, sim, plot, v, tick, assign } = waterwheelFixture();
  assign();
  const svc = sim.p2.irrigation.irrigationServiceFor(plot, { v });
  assert.equal(svc.sourceType, 'waterwheel');
  assert.equal(v.farmAction, 'irrigate');
  assert.equal(v.irrigationSourceType, 'waterwheel');
  assert.equal(v.irrigationBaseSeconds, 8);
  const expected = sim.farmActionDuration(v) * 8 / 12;
  assert.ok(Math.abs(expected - 8) < 1e-6, 'fixture full tools gives 8s effective');
  let t = 0, ticks = 0;
  while (!plot.sown[0].irrigated && ticks < 400) { tick(a); t += DT; ticks++; }
  assert.equal(plot.sown[0].irrigated, true, 'waterwheel irrigation completes');
  assert.ok(Math.abs(t - 8) <= 0.11, `waterwheel irrigation ~8s, got ${t.toFixed(2)}`);
  assert.ok(sim.resources.toolWear > 0, 'continuous wear charged while irrigating');
});

check('B4 多水源选择与回退：水车优先8秒；停用水车回退井12秒；锁定水车失效则归零而非中途换源', () => {
  const { a, sim, ww, plot, v, tick, assign } = waterwheelFixture();
  sim.seedBuild('well', plot.x, plot.z - 2); // 半径 3 内且不占耕地工作位；水车与井都覆盖
  const wellBuilding = sim.buildings.at(-1);
  assert.equal(sim.p2.irrigation.irrigationServiceFor(plot).sourceType, 'waterwheel');
  ww.active = false;
  assert.equal(sim.p2.irrigation.irrigationServiceFor(plot).sourceType, 'well');
  assert.equal(sim.p2.irrigation.irrigationServiceFor(plot).baseWorkSeconds, 12);
  ww.active = true;
  assign();
  assert.equal(v.irrigationSourceId, String(ww.id));
  tick(a, 20);
  assert.ok(v.wait > 0.9);
  ww.active = false;
  tick(a, 1);
  assert.equal(v.job, null, 'locked waterwheel loss cancels task even though well exists');
  assert.equal(v.wait, 0);
  assert.equal(v.irrigationSourceId, undefined);
  assign();
  assert.equal(v.irrigationSourceId, String(wellBuilding.id), 'next task falls back to well');
  assert.equal(v.irrigationBaseSeconds, 12);
});

check('B4b 同会话读档只恢复原锁定水源，不因新增更快水车丢进度', () => {
 const {a,sim,ww,plot,v,tick,assign}=waterwheelFixture();
 const p=sim.experimentProbe;
 sim.seedBuild('well',plot.x,plot.z-2);
 const well=sim.buildings.at(-1),key=String(well.id);
 ww.active=false;
 assign();tick(a,20);
 const wait=v.wait;assert.ok(wait>.9);assert.equal(v.irrigationSourceId,key);
 ww.active=true;
 assert.equal(sim.p2.irrigation.irrigationServiceFor(plot).sourceType,'waterwheel');
 assert.ok(p.irrigationLockStillValid(v,plot));
 sim.save();const raw=sim.savedRaw;
 const saved=JSON.parse(raw),rec=saved.productionCycles[0];
 assert.equal(rec.wait,wait);assert.equal(rec.irrigationSourceId,key);
 assert.ok(p.load());
 assert.equal(v.wait,wait);assert.equal(v.workCycleBasis,12);assert.equal(v.irrigationSourceId,key);
 const hot=a.snapshot.capture();assert.ok(a.snapshot.restore(hot).ok);
 const actor=sim.villagers[0];assert.equal(actor.wait,wait);assert.equal(actor.irrigationSourceId,key);
 const cold=bootGame(2027,{experimentPatch:PROBE,nativeRaw:raw});
 assert.ok(!cold.sim.villagers.some(w=>w.job?.id===plot.id&&w.wait>0),'fresh cold open redispatches');
 saved.buildings.find(b=>b.id===well.id).active=false;
 assert.ok(p.loadOnce(JSON.stringify(saved)));
 assert.equal(sim.villagers[0].wait,0);assert.equal(sim.villagers[0].irrigationSourceId,undefined);
});

check('B5 水车原生存档读档后服务恢复，临水校验仍基于地形', () => {
  const { sim, plot } = waterwheelFixture();
  const svcBefore = sim.p2.irrigation.irrigationServiceFor(plot);
  assert.equal(svcBefore.sourceType, 'waterwheel');
  sim.save();
  const c = bootGame(2027, { tutorial: false, experimentPatch: PROBE, nativeRaw: sim.savedRaw });
  const loadedPlot = c.sim.buildings.find(b => b.id === plot.id);
  assert.ok(loadedPlot, 'plot restored');
  const loadedWw = c.sim.buildings.find(b => b.type === 'waterwheel');
  assert.ok(loadedWw, 'waterwheel restored');
  const svc = c.sim.p2.irrigation.irrigationServiceFor(loadedPlot);
  assert.ok(svc);
  assert.equal(svc.sourceType, 'waterwheel');
  assert.equal(svc.baseWorkSeconds, 8);
});

// ── Stage C：水渠图（建筑格节点、四邻 BFS、脏标记重建、实际地形放置、失效事件） ──
check('C1 水渠定义/模型/目录与实际地形放置：陆地可建，水域/建筑/道路/树石/领土外拒绝', () => {
  const { sim,api } = bootF4Large();
  const def = sim.buildingDefs.channel;
  assert.ok(def, 'channel def');
  assert.equal(def.label, '水渠');
  assert.deepEqual([def.w, def.d, def.jobs], [1, 1, 0]);
  assert.equal(def.cost.wood, 1);
  assert.ok(sim.p2.pages.newBuild.some(r => r[0] === 'channel'), 'channel catalog row');
  assert.equal(sim.p2.channels.accessManhattan, 2);
  const g = sim.makeBuilding('channel', 0, 0, 0, 1);
  assert.equal(g?.userData?.type, 'channel', 'channel model registered');
  const anchor = t => ({ x: t.x - sim.HALF_W + 1, z: t.z - sim.HALF_Z + 1 });
  assert.ok(Number.isFinite(sim.HALF_W) && Number.isFinite(sim.HALF_Z), 'grid offset available');
  const valid = sim.grid.find(t => {
    const a = anchor(t);
    return t.type !== 'water' && !t.build && !t.road && !t.roadSite && sim.canPlace('channel', a.x, a.z, 0);
  });
  assert.ok(valid, 'owned clear land allows channel');
  const reasons = { water: null, building: null, road: null, tree: null, rock: null, territory: null };
  for (const t of sim.grid) {
    const a = anchor(t);
    const why = sim.placeBlockReason('channel', a.x, a.z, 0);
    if (!reasons.water && t.type === 'water' && why && !why.includes('领土')) reasons.water = why;
    if (!reasons.building && t.build && !t.road) reasons.building = why;
    if (!reasons.road && t.road && !t.build) reasons.road = why;
    if (!reasons.rock && t.type === 'rock' && why.includes('岩石')) reasons.rock = why;
    if (!reasons.tree && why.includes('树木')) reasons.tree = why;
    if (!reasons.territory && why.includes('领土')) reasons.territory = why;
    if (Object.values(reasons).every(Boolean)) break;
  }
  if (!reasons.road) {
    const roadTile = sim.grid.find(t => {
      const a = anchor(t);
      return t.type !== 'water' && !t.build && !t.road && !t.roadSite && sim.canPlace('channel', a.x, a.z, 0);
    });
    assert.ok(roadTile, 'available tile for road rejection test');
    const a = anchor(roadTile);
    roadTile.road = true;
    try { reasons.road = sim.placeBlockReason('channel', a.x, a.z, 0); }
    finally { roadTile.road = false; }
  }
  assert.ok(reasons.water && reasons.building && reasons.road, 'water/building/road rejected: ' + JSON.stringify(reasons));
  assert.ok(reasons.rock, 'rock rejected with rock reason');
  assert.ok(reasons.tree, 'standing tree rejected with tree reason');
  assert.ok(reasons.territory, 'outside owned territory rejected');
  // Actual standing tree at a deterministic owned F4 tile: cut makes exactly
  // one new site, and a seedling in the same tree record occupies it again.
  const [x,z]=[-10,-10],treeId=319;
  const legalCount=()=>api.legalActions({types:['build'],sites:false}).actions.find(a=>a.building==='channel').siteCount;
  const listed=()=>api.sites('channel',sim.grid.length).some(([xx,zz])=>xx===x&&zz===z);
  const before=legalCount();assert.ok(!listed());
  assert.match(sim.placeBlockReason('channel',x,z,0),/树木/);
  assert.ok(sim.removeTreeInstance(treeId));
  assert.equal(sim.placeBlockReason('channel',x,z,0),'');
  assert.equal(legalCount(),before+1,'warm legal site cache follows the actual cleared cell');assert.ok(listed());
  sim.saplingIds.set(treeId,6);
  assert.match(sim.placeBlockReason('channel',x,z,0),/树木/);
  assert.equal(legalCount(),before,'same record planted again invalidates site count');assert.ok(!listed());
});

check('C2 水渠四邻 BFS 与农田曼哈顿≤2 资格：对角不连、孤立/未接水源无资格、停用断网', () => {
  const { sim } = boot();
  const keep = sim.buildings.splice(0);
  try {
    const well = { id: 900, type: 'well', x: 0, z: 0, rot: 0, progress: 1, active: true };
    const chan = (id, x, z, extra = {}) => ({ id, type: 'channel', x, z, rot: 0, progress: 1, active: true, ...extra });
    const c1 = chan(101, 1, 0);
    const c2 = chan(102, 2, 0);
    const isolated = chan(103, 4, 1); // 与 (2,0) 对角，四邻不连
    const unfinished = chan(104, 1, -1, { progress: 0.4 });
    sim.buildings.push(well, c1, c2, isolated, unfinished);
    sim.p2.channels.markChannelNetworkDirty('C2');
    const dbg = sim.p2.channels.channelNetworkDebug();
    assert.equal(dbg.nodes, 3, 'only completed channels are nodes');
    assert.equal(dbg.components.length, 2, 'connected pair + isolated diagonal = 2 components');
    const main = dbg.components.find(c => c.cells === 2);
    assert.equal(main.supplied, true);
    assert.equal(main.sources.join(','), '900');
    const iso = dbg.components.find(c => c.cells === 1);
    assert.equal(iso.supplied, false);
    const field = (x, z) => ({ type: 'plot', x, z, progress: 1, active: true, sown: [null] });
    const near = field(2, 2); // 距 (2,0) 曼哈顿 2
    const near2 = field(4, 0); // 距 (2,0) 曼哈顿 2
    const far = field(4, 1); // 距 (2,0) 3、距孤立水渠 0 但未接水源
    let svc = sim.p2.irrigation.irrigationServiceFor(near);
    assert.ok(svc, 'field within manhattan 2 of supplied channel gets service');
    assert.equal(svc.sourceType, 'well');
    assert.equal(svc.baseWorkSeconds, 12);
    assert.ok(sim.p2.irrigation.irrigationServiceFor(near2));
    assert.equal(sim.p2.irrigation.irrigationServiceFor(far), null, 'unsupplied isolated or manhattan 3 gives no service');
    // 渠道停用断网：末段失效后远田失去资格；首段仍邻接水井，近首段的田仍有资格
    const nearFirst = field(1, 2); // 距 (1,0) 曼哈顿 2
    const farFromFirst = field(2, 2); // 距 (1,0) 3，需经 (2,0)
    assert.ok(sim.p2.channels.channelFieldAccess(nearFirst));
    c2.active = false;
    assert.equal(sim.p2.channels.channelNetworkDirtyFlag(), false, 'no dirty flag until event');
    sim.p2.channels.markChannelNetworkDirty('disable-c2');
    assert.equal(sim.p2.channels.channelNetworkDirtyFlag(), true);
    assert.ok(sim.p2.channels.channelFieldAccess(nearFirst), 'first segment still supplied by well');
    assert.equal(sim.p2.channels.channelFieldAccess(farFromFirst), null, 'gap disconnects far field');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('C3 脏标记：重复查询不重建，失效事件后下一次查询统一 BFS 重建', () => {
  const { sim } = boot();
  const keep = sim.buildings.splice(0);
  try {
    const well = { id: 910, type: 'well', x: 0, z: 0, rot: 0, progress: 1, active: true };
    const c = { id: 111, type: 'channel', x: 1, z: 0, rot: 0, progress: 1, active: true };
    sim.buildings.push(well, c);
    sim.p2.channels.markChannelNetworkDirty('C3-init');
    sim.p2.channels.channelNetworkDebug();
    const r1 = sim.p2.channels.channelNetworkDebug().rebuilds;
    sim.p2.channels.channelNetworkDebug();
    sim.p2.channels.channelNetwork();
    assert.equal(sim.p2.channels.channelNetworkDebug().rebuilds, r1, 'cache reused while clean');
    sim.p2.channels.markChannelNetworkDirty('C3-event');
    assert.equal(sim.p2.channels.channelNetworkDirtyFlag(), true);
    const dbg = sim.p2.channels.channelNetworkDebug();
    assert.equal(sim.p2.channels.channelNetworkDirtyFlag(), false, 'next query clears dirty');
    assert.equal(dbg.rebuilds, r1 + 1, 'exactly one rebuild after event');
    assert.equal(dbg.reason, 'C3-event');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('C4 水车+水渠送远：渠道继承水车轮基础8秒，超出水车半径仍可灌；多水源不叠加', () => {
  const { sim } = bootF4();
  const keep = sim.buildings.splice(0);
  try {
    const bank = findRiverbank(sim);
    assert.ok(bank);
    const ww = { id: 920, type: 'waterwheel', x: bank.x, z: bank.z, rot: 0, progress: 1, active: true };
    sim.buildings.push(ww);
    const nodes = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ id: 200 + i, type: 'channel', x: bank.x + i, z: bank.z, rot: 0, progress: 1, active: true }));
    sim.buildings.push(...nodes);
    const farField = { type: 'plot', x: bank.x + 10, z: bank.z, progress: 1, active: true, sown: [null] };
    sim.p2.channels.markChannelNetworkDirty('C4');
    const svc = sim.p2.irrigation.irrigationServiceFor(farField);
    assert.ok(svc, 'far field served through channel');
    assert.equal(svc.sourceType, 'waterwheel');
    assert.equal(svc.baseWorkSeconds, 8);
    assert.equal(svc.viaChannel, true);
    assert.equal(svc.channelDistance, 2);
    assert.ok(Math.hypot(farField.x - ww.x, farField.z - ww.z) > 6, 'beyond direct waterwheel radius');
    const dbg = sim.p2.channels.channelNetworkDebug();
    assert.equal(dbg.components.length, 1);
    assert.equal(dbg.components[0].cells, 8);
    assert.equal(dbg.components[0].supplied, true);
    // 多水源（井相邻同一网络）不叠加；水车8秒优先于井12秒
    sim.buildings.push({ id: 921, type: 'well', x: bank.x + 1, z: bank.z + 1, rot: 0, progress: 1, active: true });
    sim.p2.channels.markChannelNetworkDirty('C4-well');
    const svc2 = sim.p2.irrigation.irrigationServiceFor(farField);
    assert.equal(svc2.sourceType, 'waterwheel');
    assert.equal(svc2.baseWorkSeconds, 8);
    // 水车停用后同网络改由井供水（12秒），资格保留
    sim.api.execute({ type: 'setActive', buildingId: ww.id, active: false });
    assert.equal(sim.p2.channels.channelNetworkDirtyFlag(), true, 'setActive marks dirty');
    const svc3 = sim.p2.irrigation.irrigationServiceFor(farField);
    assert.equal(svc3.sourceType, 'well');
    assert.equal(svc3.baseWorkSeconds, 12);
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('C5 生命周期失效事件：水渠建成/拆除、水源启停、领土扩张、读档均标脏并重建', () => {
  const { sim } = bootF4Large();
  const valid = sim.grid.find(t => {
    const ax = t.x - sim.HALF_W + 1, az = t.z - sim.HALF_Z + 1;
    return t.type !== 'water' && !t.build && !t.road && !t.roadSite && sim.canPlace('channel', ax, az, 0);
  });
  assert.ok(valid);
  sim.seedBuild('channel', valid.x - sim.HALF_W + 1, valid.z - sim.HALF_Z + 1);
  assert.equal(sim.p2.channels.channelNetworkDirtyFlag(), true, 'seedBuild channel marks dirty');
  let dbg = sim.p2.channels.channelNetworkDebug();
  assert.equal(dbg.nodes, 1);
  // 拆除建成水渠：applyDemolishTiles 走建筑拆除核心，标脏后节点消失
  const tile = sim.grid.find(t => t.build && t.build.type === 'channel');
  assert.ok(tile);
  sim.applyDemolishTiles([tile]);
  assert.equal(sim.p2.channels.channelNetworkDirtyFlag(), true, 'demolish channel marks dirty');
  dbg = sim.p2.channels.channelNetworkDebug();
  assert.equal(dbg.nodes, 0, 'channel node removed');
  // 领土扩张标脏
  const target = sim.territory.unlockable?.[0];
  if (target) {
    const r = sim.api.execute({ type: 'unlockTerritory', tx: target[0], tz: target[1] });
    assert.ok(r?.ok, 'unlock territory ok');
    assert.equal(sim.p2.channels.channelNetworkDirtyFlag(), true, 'territory expansion marks dirty');
    sim.p2.channels.channelNetworkDebug();
  }
  // 读档标脏
  sim.p2.channels.channelNetworkDebug();
  sim.save();
  const c = bootGame(2027, { tutorial: false, experimentPatch: PROBE, nativeRaw: sim.savedRaw });
  assert.equal(c.sim.p2.channels.channelNetworkDirtyFlag(), true, 'load marks dirty');
});


function rolloverFieldYear(sim) {
  sim.setSeasonForWorkTest(3);
  sim.setSeasonTimeForWorkTest(89.95);
  const before = sim.year;
  sim.stepWorld(0.05);
  assert.equal(sim.seasonIndex, 0);
  assert.equal(sim.year, before + 1, 'year rolled over');
  return sim.year;
}
check('E1 地力有限状态机：豆类收获→养地；同年多畦不叠加；下一年作物 +1 后消耗；休耕恢复；连作大麦无罚', () => {
  const { sim, plot: f } = workingFixture();
  const soil = sim.p2.soil;
  sim.seedBuild('plot', 2, 3);
  const rest = sim.buildings.at(-1);
  rest.active = true; rest.fallow = true; rest.sown = []; rest.sownYears = [];
  assert.equal(soil.state(f), 'normal');
  assert.equal(soil.yieldAmount({ id: 'barley', irrigated: false }, { fertile: false }), 8);
  assert.equal(soil.yieldAmount({ id: 'barley', irrigated: true }, { fertile: false }), 12);
  assert.equal(soil.yieldAmount({ id: 'barley', irrigated: true }, { fertile: true }), 13, '加法 8+4+1');
  assert.equal(soil.yieldAmount({ id: 'barley', irrigated: true }, { fertile: false }) + 1, 13, '不是新乘数链');
  const y0 = sim.year;
  f.sown = []; f.sownYears = [];
  soil.recordHarvest(f, { id: 'beans' });
  assert.equal(soil.state(f), 'fertile');
  assert.equal(soil.year(f), y0);
  soil.recordHarvest(f, { id: 'beans' });
  soil.recordHarvest(f, { id: 'beans' });
  assert.equal(soil.state(f), 'fertile', 'multiple bean beds same year stay fertile');
  assert.equal(soil.bonusActive(f), false, 'same-year extra beds do not consume or stack');
  assert.equal(soil.rawYield(f, { id: 'barley', irrigated: false }), 8, 'same year no bonus');
  assert.equal(soil.rawYield(f, { id: 'beans', irrigated: false }), 8, 'same year beans not boosted');
  const y1 = rolloverFieldYear(sim);
  assert.equal(y1, y0 + 1);
  assert.equal(soil.bonusActive(f), true, 'fertile active next year');
  assert.equal(soil.rawYield(f, { id: 'barley', irrigated: false }), 9, 'next barley base8+soil1');
  assert.equal(soil.state(rest), 'fertile', 'one fallow year recovers fertility');
  soil.recordHarvest(f, { id: 'barley' });
  assert.equal(soil.state(f), 'normal', 'used by next barley -> normal');
  assert.equal(soil.rawYield(f, { id: 'barley', irrigated: false }), 8);
  for (let i = 0; i < 3; i++) {
    soil.recordHarvest(f, { id: 'barley' });
    assert.equal(soil.state(f), 'normal');
    assert.equal(soil.rawYield(f, { id: 'barley', irrigated: false }), 8);
  }
});

check('E2 实际收割走加法结算：养地+灌溉 13；真实豆类收获才授予养地', () => {
  const { sim, plot, crop, v, step, assign } = workingFixture();
  const soil = sim.p2.soil;
  const grainTotal = () => sim.groundLots.filter(l => l.kind === 'rawGrain').reduce((s, l) => s + l.amount, 0)
    + (sim.resources.foodTypes?.grain || 0);
  soil.setFertile(plot, sim.year - 1);
  crop.irrigated = true; crop.heat = 90;
  const forecast = sim.experimentProbe.fieldHarvestForecast();
  assert.equal(forecast.items.find(x => x.buildingId === plot.id).raw, 13, 'forecast reads additive yield');
  const base = grainTotal();
  assert.equal(assign(plot), true);
  let n = 0; while (v.job && n < 400) { step(); n++; }
  assert.ok(Math.abs(grainTotal() - base - 13) < 1e-6, `actual harvest 13, got ${grainTotal() - base}`);
  assert.equal(soil.state(plot), 'normal', 'fertility consumed by next barley harvest');
  // 豆类：真实收获成功才授予
  soil.setNormal(plot);
  plot.sown = [{ id: 'beans', batchId: 8201, heat: 0, start: sim.gameTime, duration: 90 }];
  plot.sownYears = [sim.year];
  plot.sown[0].heat = 72;
  assert.equal(soil.state(plot), 'normal', 'not fertile before beans harvested');
  assert.equal(assign(plot), true);
  assert.equal(v.farmAction, 'harvest');
  n = 0; while (v.job && n < 400) { step(); n++; }
  assert.equal(soil.state(plot), 'fertile', 'beans actual harvest grants fertile');
  assert.equal(soil.year(plot), sim.year);
  assert.equal(soil.bonusActive(plot), false, 'not active until next year');
});

check('E3 地力随田区持久化与迁移：改作物/读档/部分拆除重建不丢失；拆分不复制加成', () => {
  const { sim, plot } = workingFixture();
  const soil = sim.p2.soil;
  soil.setFertile(plot, sim.year - 1);
  const rCrop = sim.api.execute({ type: 'setFieldCrop', buildingId: plot.id, crop: 'beans' });
  assert.ok(rCrop?.ok);
  assert.equal(soil.state(plot), 'fertile', 'changing crop keeps soil state');
  // 原生存档往返
  sim.save();
  const loaded = bootGame(37, { tutorial: false, experimentPatch: PROBE, nativeRaw: sim.savedRaw });
  const lp = loaded.sim.buildings.find(b => b.id === plot.id);
  assert.ok(lp);
  assert.equal(loaded.sim.p2.soil.state(lp), 'fertile', 'native save preserves soil');
  assert.equal(loaded.sim.p2.soil.bonusActive(lp), true);
  // 三格连片田区，中间拆除（不再连通）→ 拆分只让一个片段保留养地，避免复制
  const makePlot = (id, x, z) => ({ id, type: 'plot', x, z, rot: 0, progress: 1, active: true, sown: [{ id: 'barley', batchId: 8300 + id, heat: 0, start: sim.gameTime, duration: 90 }], sownYears: [sim.year] });
  const keep = sim.buildings.splice(0);
  try {
    const a = makePlot(601, 0, 0), b = makePlot(602, 1, 0), c = makePlot(603, 2, 0);
    sim.buildings.push(a, b, c);
    sim.rebuildPlots();
    soil.setFertile(a, sim.year - 1);
    sim.rebuildPlots(); // sync initial group
    assert.equal(soil.state(a), 'fertile');
    // 拆除中格：重建后只剩两个不连通片段
    sim.buildings.splice(sim.buildings.indexOf(b), 1);
    sim.rebuildPlots();
    const states = [a, c].map(t => soil.state(t));
    assert.equal(states.filter(s => s === 'fertile').length, 1, 'split does not clone soil bonus');
    const keeper = soil.state(a) === 'fertile' ? a : c;
    assert.equal(soil.state(keeper), 'fertile');
    // 重建中格并合并：养地仍只保留一份且恢复为整组状态
    const b2 = makePlot(604, 1, 0);
    sim.buildings.push(b2);
    sim.rebuildPlots();
    assert.equal(soil.state(a), 'fertile');
    assert.equal(soil.state(b2), 'fertile');
    // 再拆掉一格，剩余片段仍保留
    sim.buildings.splice(sim.buildings.indexOf(b2), 1);
    sim.rebuildPlots();
    assert.ok([a, c].some(t => soil.state(t) === 'fertile'), 'partial demolish keeps soil in remaining group');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('E4 地力可见性：观察/田区摘要/检查器/HUD 输出一致且不抛错', () => {
  const { sim, plot } = workingFixture();
  const soil = sim.p2.soil;
  soil.setFertile(plot, sim.year - 1);
  const obs = sim.api.observe();
  const row = obs.buildings.find(b => b.id === plot.id);
  assert.equal(row.soilState, 'fertile');
  assert.equal(row.soilBonus, 1);
  const group = obs.fields?.find(g => g.cells.some(c => c.id === plot.id)) || sim.api.fields?.().find?.(g => g.cells.some(c => c.id === plot.id));
  if (group) { assert.equal(group.soilState, 'fertile'); assert.equal(group.soilBonus, 1); }
  assert.doesNotThrow(() => sim.siteFacts(plot));
  assert.match(sim.siteFacts(plot)[3], /地力 养地/);
  assert.doesNotThrow(() => sim.buildingInfo(plot));
});

function findReachableIrrigationPlot(sim, v, predicate = () => true) {
  const candidates = sim.grid.filter(t => t.type !== 'water' && !t.build && !t.road && !t.roadSite)
    .map(t => ({ t, ...gridAnchor(sim, t) }))
    .filter(o => predicate(o) && sim.canPlace('plot', o.x, o.z, 0));
  for (const { t, x, z } of candidates) {
    sim.seedBuild('plot', x, z);
    const p = sim.buildings.at(-1);
    if (sim.buildingApproach(p, v, 'worker')?.path?.length) return p;
    sim.buildings.pop(); t.build = null;
  }
  return null;
}
function prepareChannelWorker(sim) {
  const v = sim.villagers[0];
  for (const b of sim.buildings) b.workers = [];
  for (const actor of sim.villagers) Object.assign(actor, { state: 'idle', job: null, path: [], retryAt: 0, readyAt: actor === v ? 0 : 10000 });
  Object.assign(sim.resources, { happiness: 100, tools: 10, toolWear: 0, autoFarm: false });
  const tick = (game, n = 1) => {
    for (let i = 0; i < n; i++) {
      game.sim.stepVillagers(DT);
      game.sim.setTimeForWorkTest(game.sim.gameTime + DT);
      game.sim.setSeasonTimeForWorkTest(game.sim.seasonTime + DT);
    }
  };
  const assign = (plot) => {
    const cell = sim.nearestWalkableCell(plot.x + 1, plot.z + 1) || { x: plot.x, z: plot.z };
    Object.assign(v, { state: 'idle', job: null, path: [], x: cell.x, z: cell.z, tx: cell.x, tz: cell.z });
    assert.ok(sim.assignProduction(v, null, false, new Set()));
    assert.equal(v.job, plot);
    Object.assign(v, { state: 'working', wait: 0, path: [], x: plot.x + 1, z: plot.z + 1, tx: plot.x + 1, tz: plot.z + 1 });
  };
  const plantSummerCrop = (plot, batchId) => {
    plot.sown = [{ id: 'barley', batchId, heat: 0, start: sim.gameTime, duration: 90 }];
    plot.sownYears = [sim.year];
    sim.setSeasonForWorkTest(1); sim.setSeasonTimeForWorkTest(0);
  };
  return { v, tick, assign, plantSummerCrop };
}
function straightChannelPath(from, to) {
  const pts = [];
  let x = from.x, z = from.z;
  const sx = Math.sign(to.x - x), sz = Math.sign(to.z - z);
  while (x !== to.x) { x += sx; pts.push({ x, z }); }
  while (z !== to.z) { z += sz; pts.push({ x, z }); }
  return pts;
}

check('D1 水井+水渠执行：田在水井直供半径外、距水渠≤2格，农民按锁定的12秒完成灌溉并计磨损', () => {
  const { sim } = bootF4(2027);
  const { v, tick, assign, plantSummerCrop } = prepareChannelWorker(sim);
  const plot = findReachableIrrigationPlot(sim, v);
  assert.ok(plot, 'reachable plot');
  plantSummerCrop(plot, 8101);
  const well = { id: 930, type: 'well', x: plot.x - 6, z: plot.z, rot: 0, progress: 1, active: true };
  const nodes = [1, 2, 3, 4].map(i => ({ id: 930 + i, type: 'channel', x: plot.x - 6 + i, z: plot.z, rot: 0, progress: 1, active: true }));
  sim.buildings.push(well, ...nodes);
  sim.p2.channels.markChannelNetworkDirty('D1');
  const svc = sim.p2.irrigation.irrigationServiceFor(plot, { v });
  assert.ok(svc, 'channel service exists');
  assert.equal(svc.sourceType, 'well');
  assert.equal(svc.viaChannel, true);
  assert.equal(svc.baseWorkSeconds, 12);
  assert.equal(svc.channelDistance, 2);
  assert.ok(Math.hypot(plot.x - well.x, plot.z - well.z) > 4, 'outside direct well radius');
  const coverage=sim.p2.irrigation.irrigationCoveredFields(well).length;
  const before=sim.siteStatTiles(well);
  assert.ok(coverage>=1);assert.equal(before[0].value,coverage+' 格');
  assert.match(before[0].sub,/直供半径 3 格.*水渠/);
  assert.match(before[2].sub,/基础产量.*地力另计/);
  const [,detail]=sim.buildingDetails(well);
  assert.ok(detail.includes('覆盖 '+coverage+' 格农田'));
  assert.match(detail,/直供半径 3 格.*水渠/);
  assert.match(detail,/基础产量 ×1\.5，地力另计/);
  for(const type of ['well','waterwheel','plot'])assert.match(sim.buildingDefs[type].desc,/基础产量 ×1\.5，地力另计/);
  assign(plot);
  assert.equal(v.farmAction, 'irrigate');
  assert.equal(v.irrigationSourceId, '930');
  assert.equal(v.irrigationSourceType, 'well');
  assert.equal(v.irrigationBaseSeconds, 12);
  let t = 0, ticks = 0;
  while (!plot.sown[0].irrigated && ticks < 400) { tick({ sim }); t += DT; ticks++; }
  assert.equal(plot.sown[0].irrigated, true, 'channel irrigation completes');
  assert.ok(Math.abs(t - 12) <= 0.11, `channel well irrigation ~12s, got ${t.toFixed(2)}`);
  assert.ok(sim.resources.toolWear > 0, 'tool wear charged');
});

check('D2 渠道中途断网：锁定渠道任务后拆除渠格，任务取消、进度归零、不把灌溉标记写入作物', () => {
  const { sim } = bootF4(2027);
  const { v, tick, assign, plantSummerCrop } = prepareChannelWorker(sim);
  const plot = findReachableIrrigationPlot(sim, v);
  assert.ok(plot);
  plantSummerCrop(plot, 8102);
  const well = { id: 931, type: 'well', x: plot.x - 6, z: plot.z, rot: 0, progress: 1, active: true };
  const nodes = [1, 2, 3, 4].map(i => ({ id: 931 + i, type: 'channel', x: plot.x - 6 + i, z: plot.z, rot: 0, progress: 1, active: true }));
  sim.buildings.push(well, ...nodes);
  sim.p2.channels.markChannelNetworkDirty('D2');
  assign(plot);
  assert.equal(v.irrigationSourceId, '931');
  tick({ sim }, 25);
  assert.ok(v.wait > 1 && v.wait < 12, 'partial channel irrigation accrued');
  // 拆除末段渠格：网络断开，服务消失，锁源失效必须取消并归零
  const idx = sim.buildings.findIndex(b => b.id === 933 || b.x === plot.x - 2);
  assert.ok(idx >= 0);
  sim.buildings.splice(idx, 1);
  sim.p2.channels.markChannelNetworkDirty('D2-demolish');
  tick({ sim }, 1);
  assert.equal(v.job, null, 'task cancelled after channel break');
  assert.equal(v.wait, 0, 'progress reset');
  assert.equal(v.irrigationSourceId, undefined, 'lock cleared');
  assert.notEqual(plot.sown[0].irrigated, true, 'crop not marked irrigated');
});

check('D2b 同会话读档先恢复水渠网络，再验证跨直供半径的已锁定灌溉任务',()=>{
 // F4 additionally dirties the network during territory restoration. F3 must
 // not depend on that separate feature to restore a connected task.
 for(const dx of [1,-1]){
 const h=dx===1?boot(2027):bootF4Large(2027),{sim,api}=h,p=sim.experimentProbe;
 const {v,tick,assign,plantSummerCrop}=prepareChannelWorker(sim);
 const [x,z]=[1,2];assert.ok(sim.canPlace('plot',x,z,0));
 sim.seedBuild('plot',x,z);const plot=sim.buildings.at(-1);plantSummerCrop(plot,8201);
 assert.ok(sim.canPlace('well',x+6*dx,z,0));sim.seedBuild('well',x+6*dx,z);
 const well=sim.buildings.at(-1),nodes=[];
 for(let i=5;i>=2;i--){assert.ok(sim.canPlace('channel',x+i*dx,z,0));sim.seedBuild('channel',x+i*dx,z);nodes.push(sim.buildings.at(-1));}
 const middle=nodes[1],plotId=plot.id;
 const service=()=>sim.p2.irrigation.irrigationServiceFor(sim.buildings.find(b=>b.id===plotId));
 assert.ok(service()?.viaChannel);assign(plot);tick(h,20);const elapsed=v.wait,key=String(well.id);
 assert.ok(elapsed>.9);assert.equal(v.irrigationSourceId,key);
 sim.save();const raw=sim.savedRaw;
 assert.ok(api.execute({type:'setActive',buildingId:middle.id,active:false}).ok);
 assert.equal(service(),null,'warm disconnected network');
 assert.ok(p.loadOnce(raw));
 assert.equal(v.wait,elapsed,'connected saved task retains prior work despite stale disconnected cache');
 assert.equal(v.irrigationSourceId,key);assert.ok(service()?.viaChannel);
 const broken=JSON.parse(raw);broken.buildings.find(b=>b.id===middle.id).active=false;
 // Explicitly keep the cycle record while its saved connection is disabled.
 assert.ok(p.loadOnce(JSON.stringify(broken)));
 assert.equal(sim.villagers[0].wait,0);assert.equal(sim.villagers[0].irrigationSourceId,undefined);
 assert.equal(service(),null,'saved disconnected layout cancels lock despite warm connected cache');
 }
});

check('D3 水车+水渠执行：河岸水车经渠道送水至半径6外农田，按8秒完成灌溉', () => {
  const { sim } = bootF4(2027);
  const bank = findRiverbank(sim);
  assert.ok(bank);
  const { v, tick, assign, plantSummerCrop } = prepareChannelWorker(sim);
  const plot = findReachableIrrigationPlot(sim, v, o => {
    const d = Math.hypot(o.x - bank.x, o.z - bank.z);
    return d > 6.4 && d <= 18;
  });
  assert.ok(plot, 'reachable plot beyond waterwheel radius');
  plantSummerCrop(plot, 8103);
  const ww = { id: 940, type: 'waterwheel', x: bank.x, z: bank.z, rot: 0, progress: 1, active: true };
  sim.buildings.push(ww);
  const target = { x: plot.x, z: plot.z - 2 };
  let pts = straightChannelPath(bank, target);
  // 保证第一格紧邻水车锚点且路径连续；若目标恰在河岸线同列，直接 vertical 路径也可用
  assert.ok(pts.length >= 2, 'channel path length');
  const nodes = pts.map((p, i) => ({ id: 941 + i, type: 'channel', x: p.x, z: p.z, rot: 0, progress: 1, active: true }));
  sim.buildings.push(...nodes);
  sim.p2.channels.markChannelNetworkDirty('D3');
  const svc = sim.p2.irrigation.irrigationServiceFor(plot, { v });
  assert.ok(svc, 'waterwheel channel service');
  assert.equal(svc.sourceType, 'waterwheel');
  assert.equal(svc.viaChannel, true);
  assert.equal(svc.baseWorkSeconds, 8);
  assert.ok(svc.channelDistance <= 2);
  assign(plot);
  assert.equal(v.irrigationSourceId, '940');
  assert.equal(v.irrigationBaseSeconds, 8);
  let t = 0, ticks = 0;
  while (!plot.sown[0].irrigated && ticks < 400) { tick({ sim }); t += DT; ticks++; }
  assert.equal(plot.sown[0].irrigated, true);
  assert.ok(Math.abs(t - 8) <= 0.11, `channel waterwheel irrigation ~8s, got ${t.toFixed(2)}`);
});

check('A1a 任务契约工时：50% 时工具覆盖变化不重算剩余工时，热快照也恢复锁定契约', () => {
  const { a, sim, plot, v, tick } = serviceFixture();
  assert.equal(v.irrigationEffectiveSeconds, 12, 'full tools locks 12s at assignment');
  tick(a, 120); // 6s = 50%
  assert.ok(Math.abs(v.wait - 6) <= 0.11, `half progress ~6s, got ${v.wait}`);
  sim.resources.tools = 0;
  const recomputed = sim.experimentProbe.irrigationServiceFor(plot, { v });
  assert.ok(recomputed && Math.abs(recomputed.effectiveWorkSeconds - 20) < 0.05, 'new task would recompute to 20s');
  assert.equal(v.irrigationEffectiveSeconds, 12, 'active task keeps locked 12s contract');
  const record = sim.experimentProbe.captureProductionCycle(v);
  assert.equal(record.irrigationEffectiveSeconds, 12, 'cycle snapshot records locked effective seconds');
  const hot = a.snapshot.capture();
  const b = boot(37);
  assert.ok(b.snapshot.restore(hot).ok);
  const bv = b.sim.villagers[0], bp = b.sim.buildings.find(x => x.id === plot.id);
  assert.equal(bv.irrigationEffectiveSeconds, 12, 'hot snapshot restores locked effective seconds');
  assert.equal(bv.wait, v.wait);
  let elapsed = 6, guard = 0;
  const bTick = () => {
    b.sim.stepVillagers(DT);
    b.sim.setTimeForWorkTest(b.sim.gameTime + DT);
    b.sim.setSeasonTimeForWorkTest(b.sim.seasonTime + DT);
  };
  while ((!plot.sown[0].irrigated || !bp.sown?.[0]?.irrigated) && guard < 400) { tick(a); bTick(); elapsed += DT; guard++; }
  assert.equal(plot.sown[0].irrigated, true);
  assert.equal(bp.sown[0].irrigated, true, 'snapshot branch finishes with same contract');
  assert.ok(Math.abs(elapsed - 12) <= 0.12, `total stays ~12s after tool drop, got ${elapsed}`);
  assert.ok(Math.abs(b.sim.resources.toolWear - sim.resources.toolWear) < 1e-9, 'snapshot branch matches wear');
  // 反向负控：低覆盖时锁定 20s，中途恢复满工具也不得加速本次任务
  const low = serviceFixture({ tools: 0 });
  assert.ok(Math.abs(low.v.irrigationEffectiveSeconds - 20) < 0.05, 'bare hands locks ~20s');
  low.tick(low.a, 120);
  assert.ok(Math.abs(low.v.wait - 6) <= 0.11);
  low.sim.resources.tools = 10;
  const faster = low.sim.experimentProbe.irrigationServiceFor(low.plot, { v: low.v });
  assert.ok(faster && Math.abs(faster.effectiveWorkSeconds - 12) < 0.05, 'new task would recompute to 12s');
  assert.ok(Math.abs(low.v.irrigationEffectiveSeconds - 20) < 0.05, 'active low-coverage contract stays ~20s');
  let lowElapsed = 6, lowGuard = 0;
  while (!low.plot.sown[0].irrigated && lowGuard < 600) { low.tick(low.a); lowElapsed += DT; lowGuard++; }
  assert.equal(low.plot.sown[0].irrigated, true);
  assert.ok(Math.abs(lowElapsed - 20) <= 0.16, `total stays ~20s after tool gain, got ${lowElapsed}`);
});

check('A1b 来源锁负控：50% 时关闭原水车，即使旁边水井仍有效也不自动接管，新任务才改用井', () => {
  const { a, sim, ww, plot, v, tick, assign } = waterwheelFixture();
  sim.seedBuild('well', plot.x, plot.z - 2);
  assert.ok(sim.buildings.some(b => b.type === 'well' && b.id !== ww.id), 'second valid source exists');
  assert.equal(sim.p2.irrigation.irrigationServiceFor(plot).sourceType, 'waterwheel');
  assign();
  assert.equal(v.irrigationSourceType, 'waterwheel');
  assert.equal(v.irrigationEffectiveSeconds, 8);
  tick(a, 80); // 4s of 8s = 50%
  assert.ok(Math.abs(v.wait - 4) <= 0.11, `half progress ~4s, got ${v.wait}`);
  ww.active = false;
  tick(a, 1);
  assert.equal(v.job, null, 'locked source loss cancels task');
  assert.equal(v.wait, 0, 'progress reset to zero');
  assert.equal(v.irrigationSourceId, undefined, 'lock cleared');
  assert.notEqual(plot.sown[0].irrigated, true, 'no auto handover to second source');
  assert.equal(sim.p2.irrigation.irrigationServiceFor(plot).sourceType, 'well', 'well remains a valid next source');
  assign();
  assert.equal(v.irrigationSourceType, 'well');
  assert.equal(v.irrigationBaseSeconds, 12);
  assert.equal(v.irrigationEffectiveSeconds, 12);
});

console.log(`AGRICULTURE-IRRIGATION ${passed} passed`);
