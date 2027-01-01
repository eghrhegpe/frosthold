// GameAPI 契约回归：只通过核心 GameAPI 验证观察、合法动作、真实成本/解锁、统一入口、拒绝无副作用与解释。
// 运行：node build.mjs && node tests/game-api.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootGame } from '../experiments/game-api.mjs';

let passed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.log('FAIL', name, '-', e.message); process.exitCode = 1; }
}

function savedState(sim) {
  assert.equal(sim.save(), true, '原生存档应成功');
  const d = JSON.parse(sim.savedRaw);
  delete d.savedAt;
  if (d.world) delete d.world.id; // 每次 bootGame 会生成唯一世界 ID；比较玩法规约时排除它
  return d;
}
function liveState(sim) {
  return {
    time: sim.gameTime, year: sim.year, seasonIndex: sim.seasonIndex, seasonTime: sim.seasonTime,
    resources: { ...sim.resources }, deliveries: { ...sim.deliveries }, workOptions: { ...sim.workOptions },
    buildings: sim.buildings.map(b => ({
      id: b.id, type: b.type, x: b.x, z: b.z, rot: b.rot, progress: b.progress, active: b.active,
      priority: b.priority, staffLimit: b.staffLimit, stopAt: b.stopAt ?? null, crop: b.crop ?? null,
      fallow: !!b.fallow, manual: !!b.manual, plantSpecies: b.plantSpecies ?? null,
      forestCut: b.forestCut, forestPlant: b.forestPlant,
    })),
    villagers: sim.villagers.map(v => ({
      x: v.x, z: v.z, tx: v.tx, tz: v.tz, state: v.state, readyAt: v.readyAt,
      job: v.job ? { type: v.job.type, x: v.job.x, z: v.job.z } : null,
      post: v.post ? { x: v.post.x, z: v.post.z } : null,
    })),
    groundLots: sim.groundLots.map(({ worker, store, reserved, mill, dest, ...lot }) => lot),
  };
}
function buildAction(api, type) {
  const spot = api.sites(type, 1)[0];
  assert.ok(spot, `需要 ${type} 的合法选址`);
  return { type: 'build', building: type, x: spot[0], z: spot[1], rot: spot[2] };
}
const CLI_PATH = new URL('../experiments/play-cli.mjs', import.meta.url).pathname;
function runCli(...args) {
  return JSON.parse(execFileSync(process.execPath, [CLI_PATH, ...args], { encoding: 'utf8' }));
}
function directSiteCount(sim, type) {
  let count = 0;
  const seen = new Set();
  for (const t of sim.grid) {
    if (!t || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz), k = x + ',' + z;
    if (seen.has(k)) continue;
    seen.add(k);
    for (const rot of [0, 1, 2, 3]) if (sim.canPlace(type, x, z, rot)) { count++; break; }
  }
  return count;
}
function findSpacedSites(sim, type, rot, count, minSpacing = 0) {
  const spots = [], used = new Set();
  for (const t of sim.grid) {
    if (!t || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz), key = x + ',' + z;
    if (used.has(key) || !sim.canPlace(type, x, z, rot)) continue;
    const ids = sim.footprintCells(type, x, z, rot).filter(Boolean).map(c => c.x + ',' + c.z);
    if (ids.some(id => used.has(id))) continue;
    if (spots.some(sp => Math.hypot(sp.x - x, sp.z - z) < minSpacing)) continue;
    spots.push({ x, z });
    ids.forEach(id => used.add(id));
    if (spots.length >= count) break;
  }
  return spots;
}
function unlockTestWorld(game, { wood = 500, stone = 200, food = 500 } = {}) {
  Object.assign(game.sim.resources, { wood, stone, food });
  return game;
}
function seedCompleted(sim, type, { staffLimit } = {}) {
  const [spot] = findSpacedSites(sim, type, 0, 1, 0);
  assert.ok(spot, `fixture site ${type}`);
  sim.seedBuild(type, spot.x, spot.z);
  const b = sim.buildings.at(-1);
  b.progress = 1; b.active = true; b.materialsRequired = 0;
  b.materialsDelivered = sim.buildingDefs[type].cost?.wood || 0;
  b.staffLimit = staffLimit ?? sim.buildingDefs[type].jobs ?? 0;
  if (type === 'plot' && typeof sim.rebuildPlots === 'function') sim.rebuildPlots();
  return b;
}
function assertSameGameState(a, b, label, { live = true, observe = true } = {}) {
  assert.equal(JSON.stringify(savedState(b.sim)), JSON.stringify(savedState(a.sim)), `${label}: 存档一致`);
  if (live) assert.equal(JSON.stringify(liveState(b.sim)), JSON.stringify(liveState(a.sim)), `${label}: live 状态一致`);
  if (observe) assert.equal(JSON.stringify(b.api.observe()), JSON.stringify(a.api.observe()), `${label}: observe 一致`);
}
function assertLedger(api, sim, label) {
  for (const k of ['food', 'flour', 'wood', 'stone', 'firewood', 'tools', 'ore', 'leather', 'clothes']) {
    const v = sim.resources[k];
    if (typeof v === 'number') assert.ok(Number.isFinite(v) && v >= -1e-9, `${label}: ${k}=${v}`);
  }
  const o = api.observe();
  assert.ok(Number.isFinite(o.storage.used) && o.storage.used >= -1e-9, `${label}: storage.used`);
  assert.ok(Number.isFinite(o.population.health), `${label}: health`);
  const ids = sim.buildings.map(b => b.id);
  assert.equal(new Set(ids).size, ids.length, `${label}: 建筑 ID 唯一`);
  for (const b of sim.buildings) {
    assert.ok(b.progress >= 0 && b.progress <= 1.000001, `${label}: 建筑进度 ${b.id}`);
    assert.ok(Number.isInteger(b.staffLimit) && b.staffLimit >= 0, `${label}: 岗位上限 ${b.id}`);
  }
  assert.ok(Number.isFinite(sim.totalGrain()) && sim.totalGrain() >= 0, `${label}: totalGrain`);
  assert.ok(Number.isFinite(sim.totalFlour()) && sim.totalFlour() >= 0, `${label}: totalFlour`);
  assert.equal(sim.save(), true, `${label}: 存档仍可序列化`);
}

test('GA1 observe 返回经营三层信息：现状、产能窗口、未来风险', () => {
  const { api, sim, worldSeed } = bootGame(11);
  const o = api.observe();
  assert.equal(worldSeed, 11);
  assert.equal(o.resources.food, 0);
  assert.equal(o.population.count, 5);
  assert.equal(o.population.cap, 0, 'strict frontier starts with an unfinished hall blueprint');
  assert.equal(o.needs.annualFoodDemand,40);
  // Independent exact seasonal budget through native save + actual cross-season dt.
  assert.ok(sim.save());const raw=JSON.parse(sim.savedRaw);
  raw.seasonIndex=2;raw.seasonTime=80;raw.gameTime=260;
  raw.resources.food=16;raw.resources.foodTypes={grain:16,vegetable:0,protein:0,fruit:0,bread:0};
  const late=bootGame(11,{nativeRaw:JSON.stringify(raw),tutorial:false});
  assert.ok(Math.abs(late.api.observe().needs.foodCoverageSeconds-95)<1e-8);
  raw.seasonTime=89.75;raw.gameTime=269.75;
  const cross=bootGame(11,{nativeRaw:JSON.stringify(raw),tutorial:false});cross.sim.stepWorld(.5);
  assert.equal(cross.sim.seasonIndex,3);assert.ok(Math.abs(cross.sim.seasonTime-.25)<1e-8);
  assert.ok(Math.abs(cross.sim.resources.food-(16-1/15))<1e-8);
  assert.ok(cross.sim.save());const reopened=bootGame(11,{nativeRaw:cross.sim.savedRaw,tutorial:false});
  assert.ok(Math.abs(reopened.sim.resources.food-cross.sim.resources.food)<1e-8);

  assert.ok('safe' in o.needs.foodOutlook);
  assert.ok('coverage' in o.firewood);
  assert.ok('posts' in o.tools && 'mult' in o.tools);
  assert.ok('utilization' in o.storage);
  assert.ok('working' in o.labor && 'idle' in o.labor);
  assert.equal(o.buildSequence, undefined, 'observe 不再暴露建筑阶段');
  assert.equal(o.buildings.length, 1, 'strict frontier starts with only the hall blueprint');
  assert.equal(o.buildings[0].type, 'hall');
});

test('GA2 legalActions 只按资金/选址真实条件判断并精确计数，不再有阶段锁字段', () => {
  const { sim, api } = bootGame(11);
  seedCompleted(sim, 'plot'); // explicit completed field fixture for the farm role cap
  const la = api.legalActions({ sites: true, siteLimit: 2 });
  const gather = la.actions.find(a => a.type === 'build' && a.building === 'gather');
  const mill = la.actions.find(a => a.type === 'build' && a.building === 'mill');
  assert.ok(gather.allowed && gather.funded && gather.hasLegalSite);
  assert.equal(gather.reasons.length, 0);
  assert.equal('unlocked' in gather, false);
  assert.equal('locked' in gather, false);
  assert.equal(gather.siteCount, api.siteCount('gather'));
  assert.equal(gather.siteCountExact, true);
  assert.equal(gather.siteCountCapped, false);
  assert.ok(gather.siteCount > 2 && gather.sites.length === 2 && gather.sitesTruncated === true);
  assert.ok(!mill.allowed && !mill.funded);
  assert.ok(mill.reasons.includes('shortage'));
  assert.equal('blockReason' in mill, false);
  assert.equal(mill.allowed, mill.funded && mill.hasLegalSite && !mill.disabled);
  for (const a of la.actions.filter(x => x.type === 'build')) {
    assert.equal(a.allowed, a.funded && a.hasLegalSite && !a.disabled, `${a.building} allowed 公式`);
    assert.equal(a.hasLegalSite, a.siteCount > 0, `${a.building} 选址计数`);
    assert.equal(a.reasons.length === 0, a.allowed, `${a.building} reasons`);
    assert.equal(a.siteCountExact, true);
  }
  const [x, z, rot] = gather.sites[0];
  assert.ok(Number.isInteger(x) && Number.isInteger(z) && rot >= 0 && rot <= 3);
  assert.ok(la.actions.some(a => a.type === 'setRoleCap' && a.role === 'farm'));
});

test('GA3 execute build 与真实建造同规则：缺料/非法位置都失败，合法下单成功', () => {
  const { sim, api } = bootGame(11);
  sim.resources.wood = 4; // explicit budget: gather 0 + woodcutter 4 succeeds, house 7 stays short
  const shortage = api.execute(buildAction(api, 'mill'));
  assert.equal(shortage.ok, false);
  assert.equal(shortage.code, 'shortage');
  const spot = api.sites('gather', 1)[0];
  assert.ok(spot);
  const ok = api.execute({ type: 'build', building: 'gather', x: spot[0], z: spot[1], rot: spot[2] });
  assert.equal(ok.ok, true);
  assert.ok(Number.isInteger(ok.result.buildingId));
  const dup = api.execute({ type: 'build', building: 'gather', x: spot[0], z: spot[1], rot: spot[2] });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'blocked');
  // 第二个工地的木材需要预留：真实 placeBuilding 会按可用木材拒绝，不能绕过成本。
  const wcSpot = api.sites('woodcutter', 1)[0];
  assert.ok(wcSpot);
  const wc = api.execute({ type: 'build', building: 'woodcutter', x: wcSpot[0], z: wcSpot[1], rot: wcSpot[2] });
  assert.equal(wc.ok, true);
  const third = api.sites('house', 1)[0];
  const house = api.execute({ type: 'build', building: 'house', x: third[0], z: third[1], rot: third[2] });
  assert.equal(house.ok, false); // 7 木超出剩余可用木材
  assert.equal(house.code, 'shortage');
});

test('GA4 advance 是确定性时间步进：同一动作序列两次观察完全一致', () => {
  const run = () => {
    const { api } = bootGame(37);
    api.execute(buildAction(api, 'gather'));
    api.advance(300);
    return api.observe();
  };
  const a = run(), b = run();
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.time, 300);
});

test('GA5 管理动作走真实玩家入口：岗位、职业上限、暂停/恢复、优先级、拆除守卫', () => {
  const { api } = bootGame(23);
  const built = api.execute(buildAction(api, 'gather'));
  const id = built.result.buildingId;
  api.advance(300);
  assert.equal(api.execute({ type: 'setStaff', buildingId: id, limit: 0 }).ok, true);
  assert.equal(api.observe().buildings.find(b => b.id === id).staffLimit, 0);
  assert.equal(api.execute({ type: 'setStaff', buildingId: id, limit: 1 }).ok, true);
  assert.equal(api.execute({ type: 'setRoleCap', role: 'gather', limit: 0 }).ok, true);
  const cap0 = api.execute({ type: 'setRoleCap', role: 'gather', limit: 'reset' });
  assert.equal(cap0.ok, true);
  assert.equal(api.execute({ type: 'setActive', buildingId: id, active: false }).ok, true);
  assert.equal(api.observe().buildings.find(b => b.id === id).active, false);
  assert.equal(api.execute({ type: 'setActive', buildingId: id, active: true }).ok, true);
  assert.equal(api.execute({ type: 'setPriority', buildingId: id, priority: 3 }).ok, true);
  assert.equal(api.observe().buildings.find(b => b.id === id).priority, 3);
  assert.equal(api.execute({ type: 'demolish', buildingId: 1 }).ok, false); // 议事厅不可拆
  assert.equal(api.execute({ type: 'setStopAt', buildingId: 99999, value: 5 }).ok, false); // 不存在建筑

  // 入住后的民居：legalActions 必须分别描述“启用”和“暂停”两个目标状态。
  const occupied = unlockTestWorld(bootGame(11), { wood: 50, stone: 10, food: 50 });
  const houseSpot = occupied.api.sites('house', 1)[0];
  const houseBuild = occupied.api.execute({ type: 'build', building: 'house', x: houseSpot[0], z: houseSpot[1], rot: houseSpot[2] });
  assert.equal(houseBuild.ok, true);
  occupied.api.advance(300);
  for (let i = 0; i < 3; i++) occupied.sim.spawnVillager(); // 8 residents: closing the house would leave only 5 hall beds
  const house = occupied.api.observe().buildings.find(b => b.type === 'house');
  const activeTargets = occupied.api.legalActions({ sites: false }).actions.filter(a => a.type === 'setActive' && a.buildingId === house.id);
  const enable = activeTargets.find(a => a.active === true), pause = activeTargets.find(a => a.active === false);
  assert.ok(enable && pause);
  assert.equal(enable.allowed, true);
  assert.equal(pause.allowed, false);
  assert.equal(JSON.stringify(pause.reasons), JSON.stringify(['resident_guard']));
  const pauseAttempt = occupied.api.execute({ type: 'setActive', buildingId: house.id, active: false });
  assert.equal(pauseAttempt.ok, false);
  assert.equal(pauseAttempt.code, 'blocked');
});

test('GA6 explain 给出资源缺口与建筑阻塞原因，且区分静态需求/预测', () => {
  const { api } = bootGame(11);
  const ex = api.explain();
  assert.ok(ex.ok);
  assert.ok(ex.issues.some(i => i.code === 'growth_housing'));
  assert.ok(ex.needs.annualFoodDemand > 0);
  const b = api.explain({ building: 'gather' });
  assert.ok(b.building.allowed && b.building.sites.length > 0);
  assert.equal(b.building.siteCountExact, true);
  assert.match(b.note, /不是扩建后的净余量预测/);
  const r = api.execute(buildAction(api, 'gather'));
  api.advance(300);
  const eb = api.explain({ buildingId: r.result.buildingId });
  assert.ok(eb.ok);
  assert.ok(Array.isArray(eb.blockers));
  assert.ok(eb.building.status);
});

test('GA7 CLI 动作账本可重放，状态文件不保存未使用快照，分段与连续后续结果一致', () => {
  const a = '/tmp/ga-cli-a.json', b = '/tmp/ga-cli-b.json';
  for (const f of [a, b]) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
    assert.equal(runCli('--file', f, 'init', '--seed=37').ok, true);
    assert.equal(runCli('--file', f, 'build', 'gather').ok, true);
  }
  runCli('--file', a, 'advance', '120');
  runCli('--file', b, 'advance', '60');
  runCli('--file', b, 'advance', '60');
  const oa = runCli('--file', a, 'observe').observation;
  const ob = runCli('--file', b, 'observe').observation;
  assert.equal(JSON.stringify(oa), JSON.stringify(ob));
  const stateA = JSON.parse(fs.readFileSync(a, 'utf8'));
  assert.equal('snapshot' in stateA, false);
  assert.equal(stateA.format, 'tianyuan-play-cli-v2');
  assert.ok(Array.isArray(stateA.actions) && stateA.actions.length === 2);
  runCli('--file', a, 'advance', '120');
  runCli('--file', b, 'advance', '120');
  assert.equal(JSON.stringify(runCli('--file', a, 'observe').observation), JSON.stringify(runCli('--file', b, 'observe').observation));
  const ex = runCli('--file', a, 'explain');
  assert.ok(Array.isArray(ex.issues));
  // fork 只为新分支写干净状态，不改写带有旧 snapshot 的源文件；源文件下一次写操作才清理。
  const legacy = JSON.parse(fs.readFileSync(a, 'utf8'));
  legacy.snapshot = { legacy: true };
  fs.writeFileSync(a, JSON.stringify(legacy, null, 2));
  const forked = '/tmp/ga-cli-fork.json';
  if (fs.existsSync(forked)) fs.unlinkSync(forked);
  runCli('--file', a, 'fork', forked);
  assert.equal('snapshot' in JSON.parse(fs.readFileSync(forked, 'utf8')), false);
  assert.equal('snapshot' in JSON.parse(fs.readFileSync(a, 'utf8')), true);
  runCli('--file', a, 'advance', '0.05');
  assert.equal('snapshot' in JSON.parse(fs.readFileSync(a, 'utf8')), false);
  const before = fs.readFileSync(a, 'utf8');
  let failed = false;
  try { runCli('--file', a, 'advance', '0.06'); } catch (e) { failed = true; }
  assert.equal(failed, true);
  assert.equal(fs.readFileSync(a, 'utf8'), before);
});

test('GA8 所有动作类型可从 legalActions 发现，允许的动作可执行且拒绝有明确原因', () => {
  const { sim, api } = bootGame(11);
  seedCompleted(sim, 'plot'); seedCompleted(sim, 'lumber');
  assert.equal(api.execute(buildAction(api, 'gather')).ok, true);
  assert.equal(api.advance(300).ok, true);
  const expected = ['build', 'setActive', 'setPriority', 'demolish', 'setStaff', 'setStopAt', 'setFieldCrop', 'setFallow', 'setFieldAuto', 'setForestOption', 'setForestSpecies', 'setRoleCap', 'setWorkOption', 'coverFrost', 'advance'];
  const la = api.legalActions({ sites: false });
  for (const type of expected) assert.ok(la.actions.some(a => a.type === type), `动作目录缺少 ${type}`);
  for (const a of la.actions) {
    assert.equal(typeof a.allowed, 'boolean', `${a.type} allowed 类型`);
    assert.ok(Array.isArray(a.reasons), `${a.type} reasons`);
    assert.equal(a.allowed, a.reasons.length === 0, `${a.type} allowed/reasons 一致`);
  }
  const activeTargets = la.actions.filter(a => a.type === 'setActive');
  assert.ok(activeTargets.length >= 2, 'setActive 应分别列出启用与暂停两个目标状态');
  assert.ok(activeTargets.some(a => a.active === true) && activeTargets.some(a => a.active === false), 'setActive 应包含 active true/false');
  const order = ['build', 'advance', 'setActive', 'setPriority', 'setStaff', 'setRoleCap', 'setStopAt', 'setFieldCrop', 'setFallow', 'setFieldAuto', 'setForestOption', 'setForestSpecies', 'setWorkOption', 'demolish'];
  for (const type of order) {
    const all = api.legalActions({ sites: true, siteLimit: 1 }).actions;
    const desc = all.find(a => a.type === type && a.allowed);
    assert.ok(desc, `没有可执行的 ${type}`);
    let action;
    if (type === 'build') {
      const b = all.find(a => a.type === 'build' && a.allowed && a.sites && a.sites.length);
      assert.ok(b, '没有可建造且有合法选址的建筑');
      action = { type: 'build', building: b.building, x: b.sites[0][0], z: b.sites[0][1], rot: b.sites[0][2] };
    } else if (type === 'advance') action = { type, seconds: desc.stepSeconds };
    else if (type === 'setActive') action = { type, buildingId: desc.buildingId, active: desc.active };
    else if (type === 'setPriority') action = { type, buildingId: desc.buildingId, priority: desc.current === 1 ? 2 : 1 };
    else if (type === 'setStaff') action = { type, buildingId: desc.buildingId, limit: desc.current > 0 ? Math.max(0, desc.current - 1) : Math.min(1, desc.max) };
    else if (type === 'setRoleCap') action = { type, role: desc.role, limit: desc.current === 0 ? 1 : 0 };
    else if (type === 'setStopAt') action = { type, buildingId: desc.buildingId, value: desc.current === null ? 5 : null };
    else if (type === 'setFieldCrop') action = { type, buildingId: desc.buildingId, crop: desc.options.find(o => o !== desc.current) || desc.options[0] };
    else if (type === 'setFallow') action = { type, buildingId: desc.buildingId, fallow: desc.fallow };
    else if (type === 'setFieldAuto') action = { type, buildingId: desc.buildingId };
    else if (type === 'setForestOption') action = { type, buildingId: desc.buildingId, key: desc.key, enabled: desc.enabled };
    else if (type === 'setForestSpecies') action = { type, buildingId: desc.buildingId, species: desc.options.find(o => o !== desc.current) || desc.options[0] };
    else if (type === 'setWorkOption') action = { type, key: desc.key, enabled: !desc.current };
    else if (type === 'demolish') action = { type, buildingId: desc.buildingId };
    const r = api.execute(action);
    assert.equal(r.ok, true, `${type} 应可执行：${r.error}`);
  }
});

test('GA9 非法参数被拒绝且世界状态完全不变（持久状态、账本、在途、瞬态）', () => {
  const { sim, api } = bootGame(11);
  sim.resources.wood = 10;
  seedCompleted(sim, 'lumber');
  assert.equal(api.execute(buildAction(api, 'gather')).ok, true);
  assert.equal(api.execute(buildAction(api, 'woodcutter')).ok, true);
  assert.equal(api.advance(120).ok, true);
  const fresh = api.execute(buildAction(api, 'plot'));
  assert.equal(fresh.ok, true);
  const incompleteId = fresh.result.buildingId;
  const o = api.observe();
  const ids = t => o.buildings.filter(b => b.type === t).map(b => b.id);
  const gatherId = ids('gather')[0], plotId = ids('plot')[0], lumberId = ids('lumber')[0];
  assert.ok(gatherId && plotId && lumberId);
  assert.equal(sim.save(), true);
  const rawBefore = sim.savedRaw;
  const liveBefore = liveState(sim);
  const invalid = [
    null, {}, { type: 'nope' },
    { type: 'build' }, { type: 'build', building: 'gather', x: 0 },
    { type: 'build', building: 'gather', x: 0.5, z: 1.5 },
    { type: 'build', building: 'gather', x: 0, z: 0, rot: 4 },
    { type: 'build', building: 'house', x: 0, z: 0, rot: 0, variant: 123 },
    { type: 'build', building: 'house', x: 0, z: 0, rot: 0, variant: 'noSuchVariant' },
    { type: 'build', building: 'stoneHouse', x: 0, z: 0, rot: 0 },
    { type: 'build', building: 'gather', x: 0, z: 0, rot: 0 },
    { type: 'build', building: 'noSuchBuilding', x: 0, z: 0, rot: 0 },
    { type: 'advance' }, { type: 'advance', seconds: 0 }, { type: 'advance', seconds: 0.06 },
    { type: 'advance', seconds: 3600.05 }, { type: 'advance', seconds: 3601 }, { type: 'advance', seconds: Infinity },
    { type: 'demolish', buildingId: 1 }, { type: 'demolish', buildingId: 9999 }, { type: 'demolish', buildingId: '1' },
    { type: 'setActive', buildingId: gatherId, active: 'false' }, { type: 'setActive', buildingId: 9999, active: false },
    { type: 'setPriority', buildingId: gatherId, priority: 0 }, { type: 'setPriority', buildingId: gatherId, priority: 4 },
    { type: 'setPriority', buildingId: gatherId, priority: '2' }, { type: 'setPriority', buildingId: gatherId, priority: 1.5 },
    { type: 'setStaff', buildingId: gatherId }, { type: 'setStaff', buildingId: gatherId, limit: -1 },
    { type: 'setStaff', buildingId: gatherId, limit: 999 }, { type: 'setStaff', buildingId: gatherId, limit: 1.5 },
    { type: 'setStaff', buildingId: gatherId, limit: 0, delta: 1 }, { type: 'setStaff', buildingId: gatherId, delta: 1.5 },
    { type: 'setStaff', buildingId: incompleteId, limit: 0 }, { type: 'setStaff', buildingId: 9999, limit: 0 },
    { type: 'setRoleCap', role: 'nope', limit: 1 }, { type: 'setRoleCap', role: 'lumber', limit: -1 },
    { type: 'setRoleCap', role: 'lumber', limit: '1' }, { type: 'setRoleCap', role: 'lumber', limit: 1.5 },
    { type: 'setRoleCap', role: '', limit: 1 },
    { type: 'setStopAt', buildingId: plotId, value: 5 }, { type: 'setStopAt', buildingId: gatherId, value: -1 },
    { type: 'setStopAt', buildingId: gatherId, value: '5' }, { type: 'setStopAt', buildingId: 9999, value: 5 },
    { type: 'setFieldCrop', buildingId: lumberId, crop: 'barley' }, { type: 'setFieldCrop', buildingId: plotId, crop: 'nope' },
    { type: 'setFieldCrop', buildingId: plotId }, { type: 'setFallow', buildingId: lumberId, fallow: true },
    { type: 'setFallow', buildingId: plotId, fallow: 'yes' }, { type: 'setFieldAuto', buildingId: lumberId },
    { type: 'setForestOption', buildingId: lumberId, key: 'burn', enabled: true },
    { type: 'setForestOption', buildingId: lumberId, key: 'cut', enabled: 'yes' },
    { type: 'setForestOption', buildingId: gatherId, key: 'cut', enabled: true },
    { type: 'setForestSpecies', buildingId: lumberId, species: 'bamboo' },
    { type: 'setForestSpecies', buildingId: gatherId, species: 'oak' },
    { type: 'setWorkOption', key: 'nope', enabled: true }, { type: 'setWorkOption', key: 'posts', enabled: 'yes' },
    { type: 'buildArea' }, { type: 'buildArea', building: 'plot' },
    { type: 'buildArea', building: 'plot', cells: [] }, { type: 'buildArea', building: 'plot', cells: 'nope' },
    { type: 'buildArea', building: 'plot', cells: [{ x: 0, z: 4, rot: 0 }], rot: 4 },
    { type: 'buildArea', building: 'plot', cells: [{ x: 0.5, z: 4 }], rot: 0 },
    { type: 'buildArea', building: 'plot', cells: [{ x: 0, z: 4 }, null], rot: 0 },
    { type: 'buildArea', building: 'noSuchBuilding', cells: [{ x: 0, z: 4 }], rot: 0 },
    { type: 'buildArea', building: 'stoneHouse', cells: [{ x: 0, z: 4 }], rot: 0 },
    { type: 'buildArea', building: 'house', cells: [{ x: 0, z: 4 }], rot: 0, variant: 123 },
    { type: 'buildArea', building: 'house', cells: [{ x: 0, z: 4 }], rot: 0, variant: '' },
    { type: 'buildArea', building: 'house', cells: [{ x: 0, z: 4 }], rot: 0, variant: 'noSuchVariant' },
    { type: 'buildArea', building: 'plot', cells: Array.from({ length: 4097 }, () => ({ x: 0, z: 4 })), rot: 0 },
  ];
  for (const action of invalid) {
    const r = api.execute(action);
    assert.equal(r.ok, false, `应拒绝 ${JSON.stringify(action)}`);
    assert.equal(typeof r.code, 'string', `拒绝应带 code：${JSON.stringify(action)}`);
    assert.equal(sim.savedRaw, rawBefore, `拒绝动作不得写存档：${JSON.stringify(action)}`);
    assert.equal(JSON.stringify(liveState(sim)), JSON.stringify(liveBefore), `拒绝动作不得改变状态：${JSON.stringify(action)}`);
  }
});

test('GA10 legalActions 与 execute 的允许条件一致，含无合法选址与资金不足', () => {
  {
    const { sim, api } = bootGame(11);
    sim.resources.wood = 4;
    const gather = api.legalActions({ sites: true, siteLimit: 1 }).actions.find(a => a.type === 'build' && a.building === 'gather');
    assert.equal(gather.allowed, true);
    assert.equal(api.execute(buildAction(api, 'gather')).ok, true);
    assert.equal(api.execute(buildAction(api, 'woodcutter')).ok, true);
    const house = api.legalActions({ sites: true, siteLimit: 1 }).actions.find(a => a.type === 'build' && a.building === 'house');
    assert.equal(house.funded, false);
    assert.equal(house.allowed, false);
    assert.ok(house.reasons.includes('shortage'));
    const spot = house.sites[0];
    const r = api.execute({ type: 'build', building: 'house', x: spot[0], z: spot[1], rot: spot[2] });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'shortage');

    const hallAction = api.legalActions({ sites: false }).actions.find(a => a.type === 'demolish' && a.buildingId === 1);
    assert.equal(hallAction.allowed, false);
    assert.ok(hallAction.reasons.includes('demolish_guard'));
    assert.equal(api.execute({ type: 'demolish', buildingId: 1 }).ok, false);
  }
  {
    const { sim, api } = bootGame(11);
    sim.resources.wood = 999; sim.resources.stone = 999;
    for (let round = 0; round < 6 && api.siteCount('mill') > 0; round++) {
      const candidates = [], seen = new Set();
      for (const t of sim.grid) {
        if (!t || t.type === 'water' || t.build) continue;
        const x = Math.round(t.wx), z = Math.round(t.wz), k = x + ',' + z;
        if (seen.has(k)) continue; seen.add(k);
        for (const rot of [0, 1, 2, 3]) if (sim.canPlace('mill', x, z, rot)) { candidates.push([x, z, rot]); break; }
      }
      for (const [x, z, rot] of candidates) {
        if (!sim.canPlace('mill', x, z, rot)) continue;
        assert.equal(sim.placeBuilding('mill', x, z, rot, true, true), true);
        const b = sim.buildings[sim.buildings.length - 1];
        b.progress = 1; b.active = false; b.materialsRequired = 0;
      }
    }
    assert.equal(api.siteCount('mill'), 0);
    assert.equal(api.execute(buildAction(api, 'gather')).ok, true);
    assert.equal(api.execute(buildAction(api, 'woodcutter')).ok, true);
    assert.equal(api.advance(300).ok, true);
    const mill = api.legalActions({ sites: false }).actions.find(a => a.type === 'build' && a.building === 'mill');
    assert.equal(mill.funded, true);
    assert.equal(mill.hasLegalSite, false);
    assert.equal(mill.siteCount, 0);
    assert.equal(mill.allowed, false);
    assert.ok(mill.reasons.includes('no_legal_site'));
    const r = api.execute({ type: 'build', building: 'mill', x: 0, z: 0, rot: 0 });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'no_legal_site');
  }
});

test('GA11 各类动作执行后资源账本、建筑 ID/范围与存档可序列化不变量保持', () => {
  const { sim, api } = unlockTestWorld(bootGame(11), { wood: 200, stone: 200, food: 500 });
  seedCompleted(sim, 'plot'); seedCompleted(sim, 'lumber');
  const step = (action, label) => {
    const r = api.execute(action);
    assert.equal(r.ok, true, `${label}: ${r.error}`);
    assertLedger(api, sim, label);
    return r;
  };
  step(buildAction(api, 'gather'), '建采集');
  step({ type: 'advance', seconds: 300 }, '推进300');
  const o1 = api.observe();
  const gatherId = o1.buildings.find(b => b.type === 'gather').id;
  step({ type: 'setStaff', buildingId: gatherId, limit: 0 }, '岗位0');
  step({ type: 'setStaff', buildingId: gatherId, delta: 1 }, '岗位+1');
  step({ type: 'setPriority', buildingId: gatherId, priority: 2 }, '优先级');
  step({ type: 'setActive', buildingId: gatherId, active: false }, '暂停');
  step({ type: 'setActive', buildingId: gatherId, active: true }, '恢复');
  step({ type: 'setStopAt', buildingId: gatherId, value: 5 }, '停产线');
  step({ type: 'setStopAt', buildingId: gatherId, value: 'auto' }, '停产线auto');
  step({ type: 'setRoleCap', role: 'gather', limit: 1 }, '职业上限');
  step({ type: 'setRoleCap', role: 'gather', limit: 'reset' }, '职业上限重置');
  step({ type: 'setWorkOption', key: 'posts', enabled: false }, '工作开关关');
  step({ type: 'setWorkOption', key: 'posts', enabled: true }, '工作开关开');
  const plot = api.legalActions({ sites: false }).actions.find(a => a.type === 'setFieldCrop');
  assert.ok(plot);
  const plotId = plot.buildingId;
  step({ type: 'setFieldCrop', buildingId: plotId, crop: plot.options.find(c => c !== plot.current) || plot.options[0] }, '换作物');
  step({ type: 'setFallow', buildingId: plotId, fallow: true }, '休耕');
  step({ type: 'setFallow', buildingId: plotId, fallow: false }, '恢复播种');
  step({ type: 'setFieldAuto', buildingId: plotId }, '农田自动');
  const lumber = api.legalActions({ sites: false }).actions.find(a => a.type === 'setForestSpecies');
  assert.ok(lumber);
  step({ type: 'setForestOption', buildingId: lumber.buildingId, key: 'cut', enabled: false }, '停采伐');
  step({ type: 'setForestOption', buildingId: lumber.buildingId, key: 'cut', enabled: true }, '恢复采伐');
  step({ type: 'setForestSpecies', buildingId: lumber.buildingId, species: lumber.options.find(s => s !== lumber.current) || lumber.options[0] }, '换树种');
  step(buildAction(api, 'plot'), '扩田');
  step({ type: 'advance', seconds: 120 }, '推进120');
  const builtPlot = api.observe().buildings.filter(b => b.type === 'plot').at(-1);
  step({ type: 'demolish', buildingId: builtPlot.id }, '拆除新田');
  const freshPlot = api.execute(buildAction(api, 'plot'));
  assert.equal(freshPlot.ok, true);
  assertLedger(api, sim, '再建一块田');
});

test('GA12 executeBatch 明确为顺序部分成功语义：失败不回滚已成功步骤', () => {
  const { api } = bootGame(11);
  const spot = api.sites('gather', 1)[0];
  const b = api.executeBatch([
    { type: 'build', building: 'gather', x: spot[0], z: spot[1], rot: spot[2] },
    { type: 'setWorkOption', key: 'posts', enabled: false },
    { type: 'advance', seconds: 0.06 },
    { type: 'advance', seconds: 0.05 },
  ]);
  assert.equal(b.ok, false);
  assert.equal(b.mode, 'partial_sequential');
  assert.equal(b.rolledBack, false);
  assert.equal(b.completed, 2);
  assert.equal(b.failedAt, 2);
  assert.equal(b.results.length, 3);
  assert.equal(b.results[0].ok, true);
  assert.equal(b.results[1].ok, true);
  assert.equal(b.results[2].ok, false);
  const o = api.observe();
  assert.equal(o.time, 0);
  assert.equal(o.buildings.filter(x => x.type === 'gather').length, 1);
  const work = api.legalActions({ sites: false }).actions.find(a => a.type === 'setWorkOption' && a.key === 'posts');
  assert.equal(work.current, false);

  const ok = api.executeBatch([{ type: 'advance', seconds: 0.05 }, { type: 'advance', seconds: 0.05 }]);
  assert.equal(ok.ok, true);
  assert.equal(ok.mode, 'partial_sequential');
  assert.equal(ok.rolledBack, false);
  assert.equal(ok.completed, 2);
  assert.equal(ok.results.length, 2);
  const bad = api.executeBatch('nope');
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'badArguments');
  assert.equal(bad.completed, 0);
});

test('GA13 连续与分段推进得到相同完整存档状态，继续推进后的观察与事件也一致', () => {
  const run = split => {
    const { sim, api } = bootGame(37);
    assert.equal(api.execute(buildAction(api, 'gather')).ok, true);
    if (split) { assert.equal(api.advance(60).ok, true); assert.equal(api.advance(60).ok, true); }
    else assert.equal(api.advance(120).ok, true);
    return { sim, api };
  };
  const a = run(false), b = run(true);
  assertSameGameState(a, b, 'GA13 120s');
  assert.equal(a.api.advance(180).ok, true);
  assert.equal(b.api.advance(180).ok, true);
  assert.equal(JSON.stringify(b.api.observe()), JSON.stringify(a.api.observe()));
  assert.equal(JSON.stringify(savedState(b.sim)), JSON.stringify(savedState(a.sim)));
});

test('GA14 浏览器底层 placeBuilding 与 GameAPI.execute 同规则同结果', () => {
  const A = bootGame(11);
  const action = buildAction(A.api, 'gather');
  assert.equal(A.api.execute(action).ok, true);
  assert.equal(A.api.advance(120).ok, true);

  const B = bootGame(11);
  const spot = B.api.sites('gather', 1)[0];
  assert.equal(JSON.stringify(spot), JSON.stringify([action.x, action.z, action.rot]));
  assert.equal(B.sim.placeBuilding('gather', spot[0], spot[1], spot[2]), true);
  for (let i = 0; i < 2400; i++) B.sim.stepWorld(0.05);
  assert.equal(JSON.stringify(B.api.observe()), JSON.stringify(A.api.observe()));
  assert.equal(JSON.stringify(savedState(B.sim)), JSON.stringify(savedState(A.sim)));
});


test('GA15 选址缓存随世界变化失效，siteCount/sites 与整图直接扫描一致', () => {
  const { sim, api } = bootGame(11);
  sim.resources.wood = 10;
  const directCount = type => directSiteCount(sim, type);
  const check = label => {
    for (const type of ['gather', 'woodcutter', 'house', 'plot', 'lumber', 'mill']) {
      const cached = api.siteCount(type), direct = directCount(type);
      assert.equal(cached, direct, `${label} ${type} siteCount 应为精确值`);
      const sites = api.sites(type, 5);
      assert.ok(sites.length <= Math.min(5, cached));
      for (const [x, z, rot] of sites) assert.equal(sim.canPlace(type, x, z, rot), true, `${label} ${type} 示例选址仍应合法`);
    }
  };
  check('初始');
  const g = api.execute(buildAction(api, 'gather'));
  assert.equal(g.ok, true);
  const w = api.execute(buildAction(api, 'woodcutter'));
  assert.equal(w.ok, true);
  check('建造后');
  api.advance(600); // 伐木会改变 removedForest，森林依赖的 gather/hunter 必须失效重算
  check('推进后');
  const d = api.execute({ type: 'demolish', buildingId: g.result.buildingId });
  assert.equal(d.ok, true);
  check('拆除后');
});

test('GA16 森林种植会增加 forestPositionsVersion，gather 选址缓存随之失效', () => {
  const { sim, api } = bootGame(11,{experimentPatch:'globalThis.__forestProbe={growForest};'});
  const directCount = type => directSiteCount(sim, type);
  const before = api.siteCount('gather');
  assert.equal(before, directCount('gather'));
  let target = null;
  for (const tile of sim.grid) {
    if (!tile || tile.type === 'water') continue;
    const x = Math.round(tile.wx), z = Math.round(tile.wz);
    for (let rot = 0; rot < 4; rot++) {
      const why = sim.placeBlockReason('gather', x, z, rot);
      if (why && why.includes('森林')) { target = { x, z, rot }; break; }
    }
    if (target) break;
  }
  assert.ok(target, '应能找到仅因森林不足而不能建采集小屋的位置');
  assert.equal(sim.canPlace('gather', target.x, target.z, target.rot), false);
  const blocked = new Set(sim.footprintCells('gather', target.x, target.z, target.rot));
  const plantable = sim.grid
    .map(tile => ({ tile, d: Math.hypot(tile.wx - target.x, tile.wz - target.z) }))
    .filter(o => o.tile && o.tile.type === 'grass' && !o.tile.build && !blocked.has(o.tile))
    .filter(o => o.d <= 4.4)
    .sort((a, b) => a.d - b.d)
    .slice(0, 4);
  assert.ok(plantable.length >= 3, '目标附近应有可种植的新树位');
  let planted = 0;
  for (const o of plantable) {
    const id = sim.plantedTreeSlot(sim.grid.indexOf(o.tile));
    if (id != null) planted++;
  }
  assert.ok(planted >= 3, '应能种下至少 3 棵新树');
  assert.equal(sim.canPlace('gather', target.x, target.z, target.rot), false, '幼苗尚未提供成熟森林');
  for(let i=0;i<6;i++)sim.forestProbe.growForest();
  assert.equal(sim.canPlace('gather', target.x, target.z, target.rot), true, '真实生长成熟后原本缺森林的选址应变为合法');
  const after = api.siteCount('gather');
  assert.equal(after, directCount('gather'), '种植后 siteCount 必须重算并与整图直接扫描一致');
  assert.ok(after > before, '新增森林应增加合法采集小屋选址数量');
  const sites = api.sites('gather', 5);
  assert.ok(sites.length > 0);
  for (const [x, z, rot] of sites) assert.equal(sim.canPlace('gather', x, z, rot), true);
});

test('GA17 浏览器玩家 UI 生产写操作统一走 GameAPI，无绕过入口', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const files = ['30-bootstrap-input.js', '31-placement.js', '31-site-inspector.js', '32-map-input.js', '35-hud.js', '69-mobile-tools.js', '70-pages.js'];
  const allowedLegacy = {
    '30-bootstrap-input.js': ['demolishSelected', 'demolishBuildingCore', 'setForestOption', 'setForestPlantSpecies', 'setFieldCrop'],
  };
  const stripFunction = (src, name) => {
    const re = new RegExp(`function\\s+${name}\\s*\\([^)]*\\)\\s*\\{`);
    const m = re.exec(src);
    if (!m) return src;
    let i = m.index + m[0].length, depth = 1;
    while (i < src.length && depth) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
      i++;
    }
    return src.slice(0, m.index) + src.slice(i);
  };
  const forbidden = /\b(placeBuilding|demolishSelected|adjustStaff|changeRoleCap|setFieldAuto|setForestOption|setForestPlantSpecies|setFieldCrop)\s*\(/;
  const directWrite = /\b(?:b|head|selected)\.(?:active|priority|stopAt|fallow|crop|plantSpecies|staffLimit|manual)\s*(?:=(?!=)|\+=|-=)/;
  for (const file of files) {
    let text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const name of allowedLegacy[file] || []) text = stripFunction(text, name);
    text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      if (file === '30-bootstrap-input.js' && /^if\(!placeBuilding\('hall',0,0,0,true,true\)\)/.test(line.trim())) return; // starter world bootstrap, not a player UI write
      assert.ok(!forbidden.test(line), `${file}:${i + 1} 仍有绕过 GameAPI 的生产写调用: ${line.trim()}`);
      assert.ok(!directWrite.test(line), `${file}:${i + 1} 仍有直接状态写入: ${line.trim()}`);
    });
  }
  const uiText = files.map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
  for (const action of ['build', 'buildArea', 'demolish', 'setActive', 'setPriority', 'setStaff', 'setRoleCap', 'setStopAt', 'setFieldCrop', 'setFallow', 'setFieldAuto', 'setForestOption', 'setForestSpecies', 'setWorkOption']) {
    assert.ok(new RegExp(`type\\s*:\\s*'${action}'`).test(uiText), `玩家 UI 未接入 GameAPI 动作 ${action}`);
  }
});
test('GA18 buildArea 顺序部分成功、逐格等价于 build，并保留统一建造实现', () => {
  const cells = [{ x: 0, z: 4 }, { x: 1, z: 4 }, { x: 2, z: 4 }, { x: 1, z: 4 }, { x: 3, z: 4 }];
  const A = unlockTestWorld(bootGame(11), { wood: 10 }), B = unlockTestWorld(bootGame(11), { wood: 10 });
  const seq = [];
  for (const c of cells) {
    const r = A.api.execute({ type: 'build', building: 'plot', x: c.x, z: c.z, rot: 0 });
    seq.push(r);
  }
  assert.equal(seq.filter(r => r.ok).length, 4);
  assert.equal(seq[3].ok, false);
  const area = B.api.execute({ type: 'buildArea', building: 'plot', cells, rot: 0 });
  assert.equal(area.ok, true);
  assert.equal(area.result.mode, 'partial_sequential');
  assert.equal(area.result.building, 'plot');
  assert.equal(area.result.rot, 0);
  assert.equal(area.result.requested, cells.length);
  assert.equal(area.result.succeeded, 4);
  assert.equal(area.result.failed, 1);
  assert.equal(area.result.complete, false);
  assert.equal(area.result.partial, true);
  assert.equal(area.result.results.length, cells.length);
  assert.equal(area.result.failures.length, 1);
  assert.equal(area.result.results[3].ok, false);
  assert.equal(area.result.results[3].code, 'blocked');
  assert.ok(area.result.results[3].error);
  assert.deepEqual(area.result.failures[0], area.result.results[3]);
  assert.equal(JSON.stringify(area.result.results.filter(r => r.ok).map(r => r.buildingId)), JSON.stringify(seq.filter(r => r.ok).map(r => r.result.buildingId)));
  assertSameGameState(A, B, 'GA18');
  assertLedger(B.api, B.sim, 'buildArea plot');
});

test('GA19 buildArea 全局限制只检查一次式拒绝，批内资源耗尽按顺序部分成功，全失败无副作用', () => {
  {
    const { sim, api } = bootGame(11);
    sim.resources.wood = 5; // funded legend: the rejection below is location, not shortage
    const before = { saved: (sim.save(), sim.savedRaw), live: JSON.stringify(liveState(sim)) };
    const blocked = api.execute({ type: 'buildArea', building: 'plot', cells: [{ x: 0, z: 0 }, { x: 0, z: 0 }], rot: 0 });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'blocked');
    assert.equal(blocked.result.succeeded, 0);
    assert.equal(blocked.result.failed, 2);
    assert.equal(blocked.result.results.length, 2);
    assert.ok(blocked.result.failures.every(f => f.code === 'blocked' && f.error));
    assert.equal(sim.savedRaw, before.saved);
    assert.equal(JSON.stringify(liveState(sim)), before.live);
  }
  {
    const { sim, api } = bootGame(11);
    sim.resources.wood = 0;
    const sp = api.sites('woodcutter', 1)[0];
    assert.ok(sp);
    const before = { saved: (sim.save(), sim.savedRaw), live: JSON.stringify(liveState(sim)) };
    const shortage = api.execute({ type: 'buildArea', building: 'woodcutter', cells: [{ x: sp[0], z: sp[1] }], rot: 0 });
    assert.equal(shortage.ok, false);
    assert.equal(shortage.code, 'shortage');
    assert.equal(sim.savedRaw, before.saved);
    assert.equal(JSON.stringify(liveState(sim)), before.live);
  }
  {
    const { sim, api } = bootGame(11);
    sim.resources.wood = 4; // woodcutter costs 4, deliberately only one affordable
    const spots = findSpacedSites(sim, 'woodcutter', 0, 2, 3);
    assert.equal(spots.length, 2, '应有两个同朝向且不重叠的劈柴场选址');
    const area = api.execute({ type: 'buildArea', building: 'woodcutter', cells: spots, rot: 0 });
    assert.equal(area.ok, true);
    assert.equal(area.result.succeeded, 1);
    assert.equal(area.result.failed, 1);
    assert.equal(area.result.partial, true);
    assert.equal(area.result.results[0].ok, true);
    assert.equal(area.result.results[1].code, 'shortage');
    assert.ok(area.result.results[1].error);
    assert.ok(Number.isInteger(area.result.results[0].buildingId));
    assertLedger(api, sim, 'buildArea woodcutter partial shortage');
  }
});
function midgameWorld(seed = 11) {
  const h = bootGame(seed, { tutorial: false });
  Object.assign(h.sim.resources, { wood: 500, stone: 200, food: 500 });
  const [gx, gz] = h.sim.grid.frontierLayoutPlan.selectedCamp;
  h.sim.seedBuild('gather', gx, gz);
  h.sim.buildings.at(-1).staffLimit = 1;
  const [spot] = findSpacedSites(h.sim, 'lumber', 0, 1, 0);
  assert.ok(spot, 'midgame fixture lumber site');
  h.sim.seedBuild('lumber', spot.x, spot.z);
  h.sim.buildings.at(-1).staffLimit = 2;
  assert.equal(h.api.advance(220).ok, true);
  assert.ok(h.sim.groundLots.length > 0, '中期夹具应生成地面批次，覆盖 clearDropFootprint 路径');
  h.sim.resources.wood = 8; // exactly two woodcutters: gathered ground lots do not bypass the shortage boundary
  return h;
}
test('GA20 buildArea 与逐格 build 在中期地面批次/施工队列/资源边界下完整等价且失败码优先级一致', () => {
  const A = midgameWorld(11), B = midgameWorld(11);
  const cells = findSpacedSites(A.sim, 'woodcutter', 0, 3, 3);
  assert.equal(cells.length, 3, '中期应能找齐 3 个不重叠的劈柴场选址');
  // 第 3 格放非法位置：此时前两座已抢占 8 木材，全村可用木材不足下一座；
  // 单格 build 会先判 shortage 再判选址阻塞，buildArea 必须保持相同失败码优先级。
  const batchCells = [cells[0], cells[1], { x: 0, z: 0 }, cells[2]];
  const seq = [];
  for (const c of batchCells) {
    const r = A.api.execute({ type: 'build', building: 'woodcutter', x: c.x, z: c.z, rot: 0 });
    seq.push(r.ok ? { ok: true, buildingId: r.result.buildingId } : { ok: false, code: r.code, error: r.error });
  }
  assert.deepEqual(seq.map(r => r.ok), [true, true, false, false]);
  assert.equal(seq[2].code, 'shortage', '单格 build 在批内资源不足时先报 shortage');
  assert.equal(seq[3].code, 'shortage');
  const area = B.api.execute({ type: 'buildArea', building: 'woodcutter', cells: batchCells, rot: 0 });
  assert.equal(area.ok, true);
  assert.equal(area.result.succeeded, 2);
  assert.equal(area.result.failed, 2);
  assert.equal(area.result.partial, true);
  assert.equal(area.result.results[2].ok, false);
  assert.equal(area.result.results[2].code, seq[2].code, '非法格在批内缺料时仍应与 build 同报 shortage');
  assert.equal(area.result.results[3].code, seq[3].code);
  assert.equal(JSON.stringify(area.result.results.filter(r => r.ok).map(r => r.buildingId)), JSON.stringify(seq.filter(r => r.ok).map(r => r.buildingId)));
  assertSameGameState(A, B, 'GA20 中期');
});

test('GA21 buildArea 与逐格 build 的确定性差分用例：全建筑类型可建后成功模式、失败码与最终状态一致', () => {
  let r = 0x5eed1234;
  const rng = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
  const seeds = [11, 23, 37, 719];
  const targets = ['plot', 'gather', 'woodcutter', 'house', 'farm', 'lumber', 'granary', 'watch', 'barn', 'market',
    'tradingPost', 'school', 'dorm', 'hunter', 'mill', 'bakery', 'mine', 'blacksmith', 'stonePit', 'tailor'];
  const globalCode = c => ['shortage', 'no_legal_site', 'disabled'].includes(c);
  let exercised = 0;
  for (let n = 0; n < 40; n++) {
    const seed = seeds[n % seeds.length], target = targets[n % targets.length], rot = n % 4;
    const probe = unlockTestWorld(bootGame(seed));
    const pos = [[0, 4], [1, 4], [2, 4], [3, 4], [0, 0], [30, 30], [-7, -10]];
    for (const [x, z] of probe.api.sites(target, 3)) pos.push([x, z]);
    for (let i = 0; i < 3; i++) pos.push([Math.floor(rng() * 16) - 8, Math.floor(rng() * 16) - 8]);
    const cells = [];
    const count = 1 + Math.floor(rng() * 5);
    for (let i = 0; i < count; i++) { const p = pos[Math.floor(rng() * pos.length)]; cells.push({ x: p[0], z: p[1] }); }
    if (n % 4 === 0) cells.push({ ...cells[0] });
    const A = unlockTestWorld(bootGame(seed)), B = unlockTestWorld(bootGame(seed));
    const seq = [];
    for (const c of cells) {
      const res = A.api.execute({ type: 'build', building: target, x: c.x, z: c.z, rot });
      seq.push(res.ok ? { ok: true, buildingId: res.result.buildingId } : { ok: false, code: res.code });
    }
    const area = B.api.execute({ type: 'buildArea', building: target, cells, rot });
    const okCount = seq.filter(x => x.ok).length;
    if (okCount === 0 && seq.every(x => x.code === seq[0].code) && globalCode(seq[0].code)) {
      // 全局门槛拒绝：与逐格 build 首个失败码一致，且没有逐格结果或任何状态变化。
      assert.equal(area.ok, false, `case ${n}: 全局拒绝 ok`);
      assert.equal(area.code, seq[0].code, `case ${n}: 全局拒绝码`);
      assert.equal((area.result?.results || []).length, 0, `case ${n}: 全局拒绝不应返回逐格结果`);
    } else {
      if (okCount > 0) exercised++;
      assert.equal(area.ok, okCount > 0, `case ${n}: 顶层 ok 与是否存在成功格一致`);
      const results = area.result?.results || [];
      assert.equal(JSON.stringify(results.map(x => x.ok)), JSON.stringify(seq.map(x => x.ok)), `case ${n}: 成功模式一致`);
      for (let i = 0; i < seq.length; i++) {
        if (seq[i].ok) assert.equal(results[i].buildingId, seq[i].buildingId, `case ${n}#${i}: 建筑 ID 一致`);
        else assert.equal(results[i].code, seq[i].code, `case ${n}#${i}: 失败码一致`);
      }
      if (okCount === 0) assert.equal(area.code, seq.find(x => !x.ok).code, `case ${n}: 全失败顶层失败码一致`);
    }
    assertSameGameState(A, B, `GA21 case ${n}`);
  }
  assert.ok(exercised >= 20, `差分用例应实际覆盖多种成功路径（实际 ${exercised}）`);
});
test('GA22 CLI buildarea 支持反向坐标矩形，全失败不写动作账本，API 接受 buildingType 别名', () => {
  const f = '/tmp/ga-cli-buildarea.json';
  if (fs.existsSync(f)) fs.unlinkSync(f);
  assert.equal(runCli('--file', f, 'init', '--seed=11').ok, true);
  // 零库存首局：首个采集营地免木，其余 8 格因木材不足顺序部分失败；同时验证反向坐标展开顺序。
  const r = runCli('--file', f, 'buildarea', 'gather', '2', '6', '0', '4', '0');
  assert.equal(r.ok, true);
  assert.equal(r.result.succeeded, 1);
  assert.equal(r.result.failed, 8);
  assert.deepEqual(r.action.cells[0], { x: 0, z: 4 });
  assert.deepEqual(r.action.cells.at(-1), { x: 2, z: 6 });
  const stateBefore = fs.readFileSync(f, 'utf8');
  let failed = false;
  try { runCli('--file', f, 'buildarea', 'plot', '0', '0', '0', '0', '0'); } catch (e) { failed = true; }
  assert.equal(failed, true);
  assert.equal(fs.readFileSync(f, 'utf8'), stateBefore, '全失败 buildarea 不应写入动作账本');
  const hist = runCli('--file', f, 'history');
  assert.equal(hist.actions.length, 1);
  assert.equal(hist.actions[0].type, 'buildArea');
  // API 同时接受 buildingType 别名；cells 顺序与结果、状态一致。
  const A = unlockTestWorld(bootGame(11), { wood: 5 }), B = unlockTestWorld(bootGame(11), { wood: 5 });
  const a = A.api.execute({ type: 'buildArea', buildingType: 'plot', cells: [{ x: 0, z: 4 }, { x: 1, z: 4 }], rot: 0 });
  const b = B.api.execute({ type: 'buildArea', building: 'plot', cells: [{ x: 0, z: 4 }, { x: 1, z: 4 }], rot: 0 });
  assert.equal(a.ok, true); assert.equal(a.result.succeeded, 2);
  assert.equal(JSON.stringify(savedState(A.sim)), JSON.stringify(savedState(B.sim)));
});
test('GA23 石基住宅只能原地升级：即使资金足、位置合法，也拒绝直接单建和批建', () => {
  for (const stone of [0, 100]) {
    const { sim, api } = unlockTestWorld(bootGame(11), { wood: 200, stone });
    const cells = findSpacedSites(sim, 'house', 0, 2, 3);
    assert.equal(cells.length, 2, '普通民居有两个合法且不重叠的选址');
    const [{ x, z }] = cells;
    const rows = api.legalActions({ types: ['build', 'buildArea'], sites: false }).actions;
    assert.ok(rows.some(a => a.type === 'build' && a.building === 'house' && a.allowed));
    assert.ok(!rows.some(a => a.type === 'build' && a.building === 'stoneHouse'));
    const area = rows.find(a => a.type === 'buildArea');
    assert.ok(area.buildings.includes('house') && !area.buildings.includes('stoneHouse'));
    assert.equal(api.siteCount('stoneHouse'), 0);
    assert.equal(api.sites('stoneHouse', 2).length, 0);

    const savedBefore = JSON.stringify(savedState(sim));
    const rawBefore = sim.savedRaw;
    const liveBefore = JSON.stringify(liveState(sim));
    for (const target of [{ building: 'stoneHouse' }, { building: 'house', variant: 'stone' }]) {
      for (const action of [{ type: 'build', x, z }, { type: 'buildArea', cells }]) {
        const receipt = api.execute({ ...action, ...target, rot: 0 });
        assert.equal(receipt.ok, false);
        assert.equal(receipt.code, 'blocked', JSON.stringify({ stone, ...target, ...action }));
        assert.equal(sim.savedRaw, rawBefore);
        assert.equal(JSON.stringify(liveState(sim)), liveBefore);
      }
      assert.equal(sim.placeBuilding(target.building, x, z, 0, false, false, target.variant), false);
    }
    assert.equal(JSON.stringify(liveState(sim)), liveBefore);
    assert.equal(JSON.stringify(savedState(sim)), savedBefore);
  }
});
console.log(`GAME-API: ${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
