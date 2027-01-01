// 产业组与自动依赖推导定向回归：只从现有 recipe/建筑定义建立关系，不引入额外配方表。
// 运行：node build.mjs && node tests/industry-graph.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { topologyGraph, topologyProducers, topologyRecipeOf } from '../src/lib/industry-topology.mjs';

let passed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.log('FAIL', name, '-', e.message); process.exitCode = 1; }
}
function boot(overrides = {}) {
  const game = bootGame(11, { search: '?new=1&seed=11' });
  Object.assign(game.sim.resources, { wood: 200, stone: 200, food: 300, ore: 0, tools: 0, firewood: 30, clothes: 0, ...overrides });
  return game;
}
function spot(sim, type) {
  for (let r = 0; r < 16; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
    if (sim.canPlace(type, dx, dz, 0) === true) return [dx, dz];
  }
  return null;
}
function savedWorld(sim) {
  assert.equal(sim.save(), true, '存档应成功');
  const d = JSON.parse(sim.savedRaw);
  delete d.savedAt; if (d.world) delete d.world.id; delete d.tutorial;
  return d;
}
function issue(inf, kind, resource, building) {
  return inf.bottlenecks.find(b => b.kind === kind && (!resource || b.resource === resource) && (!building || b.building === building));
}
function rec(inf, kind, building) {
  return inf.recommendations.find(r => r.kind === kind && (!building || r.building === building));
}

test('IG1 产业图由现有 recipe 自动生成：铁匠铺产出工具、矿场产出矿石、工具消耗边指向生产岗位并有循环',
  () => {
    const { api } = boot();
    const g = api.industry.graph();
    assert.ok(g && Array.isArray(g.edges) && Array.isArray(g.buildings), 'graph 结构完整');
    const edge = (from, to, kind) => g.edges.find(e => e.from === from && e.to === to && e.kind === kind);
    assert.equal(edge('blacksmith', 'tools', 'output')?.qty, 1);
    assert.equal(edge('ore', 'blacksmith', 'input')?.qty, 2);
    assert.equal(edge('mine', 'ore', 'output')?.qty, 1);
    assert.equal(edge('woodcutter', 'firewood', 'output')?.qty, 4);
    assert.ok(edge('tools', 'mine', 'tool_use'), '矿场消耗工具');
    assert.ok(g.cycles.length > 0 && g.cycles.some(c => c.includes('tools')), '工具自身消耗形成循环');
    assert.ok(g.cycles.length < 12, '循环检测有界，不无限递归');
  });

test('IG2 修改生产配方后依赖图与推导自动更新，不需要同步第二份表', () => {
  const { sim, api } = boot();
  const recipe = sim.buildingDefs.blacksmith.recipe;
  const old = recipe.inputs.ore;
  try {
    recipe.inputs.ore = 7;
    const g = api.industry.graph();
    assert.equal(g.edges.find(e => e.from === 'ore' && e.to === 'blacksmith' && e.kind === 'input')?.qty, 7);
    // 初始 2 个护林岗位 + 满效参考春播 9 畦所需 1 岗 = P3。
    // 独立断言新备货口径，仍以固定配方变异验证真正的依赖推导。
    const targets = sim.productionTargets().tools;
    assert.equal(targets.posts, 3, '满效参考计划是 2 护林 + 1 春播岗');
    assert.equal(targets.demand, 4, '零库存 P+1 补货缺 4 件');
    const inf = api.industry.infer('tools');
    assert.equal(issue(inf, 'raw_shortage', 'ore', 'mine')?.required, 28, '4 件工具缺口 × 7 矿石');
  } finally { recipe.inputs.ore = old; }
});

test('IG3 阶段锁已移除：不建水磨也能合法选择矿场/铁匠铺，水磨仍受邻水物理条件约束', () => {
  const { sim, api } = boot();
  assert.equal('buildSequence' in api.observe(), false);
  const builds = api.legalActions({ type: 'build' }).actions;
  for (const a of builds) {
    assert.equal('unlocked' in a, false, `${a.building} 不应含 unlocked`);
    assert.equal('locked' in a, false, `${a.building} 不应含 locked`);
  }
  for (const type of ['mine', 'blacksmith', 'mill']) assert.ok(builds.some(a => a.building === type), `${type} 在统一合法动作目录中`);
  for (const type of ['mine', 'blacksmith']) {
    const site = api.sites(type, 1)[0];
    assert.ok(site, `${type} 应有合法选址`);
    const r = api.execute({ type: 'build', building: type, x: site[0], z: site[1], rot: site[2] });
    assert.equal(r.ok, true, `${type} 无水磨也应可建: ${r.error || ''}`);
  }
  assert.equal(sim.buildings.some(b => b.type === 'mill'), false, '未建设水磨');
  let dry = null;
  for (let r = 5; r <= 16 && !dry; r++) for (let x = -r; x <= r && !dry; x++) for (let z = -r; z <= r && !dry; z++) {
    if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
    if (sim.canPlace('mill', x, z, 0) !== true) dry = [x, z];
  }
  assert.ok(dry, '存在不邻水位置');
  const rejected = api.execute({ type: 'build', building: 'mill', x: dry[0], z: dry[1], rot: 0 });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error || '', /水磨需要紧邻水域/);
  const exp = api.explain({ type: 'build', building: 'blacksmith' }).building;
  assert.equal('unlocked' in exp, false);
  assert.equal('blockReason' in exp, false);
  assert.equal(exp.allowed, exp.funded && exp.hasLegalSite && !exp.disabled);
});

test('IG4 没有水磨时矿场→铁匠铺能实际产出工具', () => {
  const { sim, api } = boot();
  const mineSpot = spot(sim, 'mine'), smithSpot = spot(sim, 'blacksmith');
  sim.seedBuild('mine', mineSpot[0], mineSpot[1]);
  sim.seedBuild('blacksmith', smithSpot[0], smithSpot[1]);
  const mine = sim.buildings.find(b => b.type === 'mine');
  const smith = sim.buildings.find(b => b.type === 'blacksmith');
  mine.inputs = {}; smith.inputs = { ore: 2, wood: 1 };
  for (let i = 0; i < 700 && !(sim.resources.tools > 0); i++) {
    for (const v of sim.villagers) if (v.state === 'idle' || !v.job) try { sim.assignIdle(v); } catch (e) {}
    sim.stepWorld(0.05);
  }
  assert.ok(sim.resources.tools >= 1, `工具产出 ${sim.resources.tools}`);
  assert.equal(sim.buildings.some(b => b.type === 'mill'), false);
  assert.ok(api.industry.infer('tools').stock >= 0);
});

test('IG5 反向推导区分建筑缺失、已有库存、充足与循环', () => {
  let { api } = boot();
  let inf = api.industry.infer('tools');
  assert.equal(inf.primary.kind, 'building_missing');
  assert.equal(inf.primary.building, 'blacksmith');
  assert.ok(rec(inf, 'build', 'blacksmith') && rec(inf, 'build', 'mine'));
  assert.ok(inf.cycles.some(c => c.path.includes('tools')), '推导记录循环并停止');
  assert.ok(inf.cycles.length <= 4);

  ({ api } = boot({ ore: 10 }));
  inf = api.industry.infer('tools');
  assert.ok(rec(inf, 'build', 'blacksmith'));
  assert.equal(rec(inf, 'build', 'mine'), undefined, '已有矿石库存不应强制先建矿场');
  assert.ok(inf.satisfied.some(s => s.resource === 'ore'));

  ({ api } = boot({ tools: 5 }));
  inf = api.industry.infer('tools');
  assert.equal(inf.sufficient, true);
  assert.equal(inf.status, 'sufficient');
  assert.equal(inf.recommendations.length, 0, '工具充足不重复推荐扩建');
});

test('IG6 推导区分缺工人、容量不足、原料在途与生产目标限制', () => {
  let { sim, api } = boot({ ore: 10, wood: 20 });
  let [x, z] = spot(sim, 'blacksmith');
  sim.seedBuild('blacksmith', x, z);
  let smith = sim.buildings.find(b => b.type === 'blacksmith');
  smith.inputs = { ore: 2, wood: 1 };
  let inf = api.industry.infer('tools');
  assert.equal(inf.status, 'worker_shortage');
  assert.equal(inf.primary.building, 'blacksmith');
  assert.ok(rec(inf, 'staff', 'blacksmith'));

  smith.workers = [sim.spawnVillager()];
  inf = api.industry.infer('tools');
  assert.equal(inf.status, 'capacity_shortage');
  assert.ok(rec(inf, 'expand', 'blacksmith'));

  smith.workers = []; smith.stopAt = 0;
  inf = api.industry.infer('tools');
  assert.equal(inf.status, 'target_limit');
  assert.ok(rec(inf, 'adjust_target', 'blacksmith'));

  ({ sim, api } = boot({ ore: 10, wood: 0 }));
  [x, z] = spot(sim, 'blacksmith');
  sim.seedBuild('blacksmith', x, z);
  smith = sim.buildings.find(b => b.type === 'blacksmith');
  smith.inputs = { ore: 2, wood: 0 };
  sim.groundLots.push({ id: 99999, kind: 'wood', amount: 5, x: 1, z: 1, source: 'test' });
  inf = api.industry.infer('tools');
  assert.equal(inf.status, 'in_transit');
  assert.equal(inf.primary.resource, 'wood');
  assert.ok(rec(inf, 'deliver', 'blacksmith'));
});

test('IG7 同一套方法可推导粮食、供暖、服装产业，不新增专用配方表', () => {
  const { sim, api } = boot({ food: 0, firewood: 0, clothes: 0 });
  for (const [group, expected] of [['food', 'plot'], ['heating', 'woodcutter'], ['clothes', 'tailor']]) {
    const g = api.industry.graph();
    const r = api.industry.infer(group);
    assert.equal(r.ok, true, `${group} 应可推导`);
    assert.equal(r.group, group);
    assert.ok(g.edges.some(e => e.to === r.resource && e.kind === 'output'), `${group} 图里有产出建筑`);
    assert.ok(Array.isArray(r.recommendations) && r.recommendations.length > 0, `${group} 缺货时应给出经营建议`);
    assert.ok(r.primary && r.primary.kind !== 'raw_shortage', `${group} 应定位到产能/岗位/建筑瓶颈: ${JSON.stringify(r.primary)}`);
    if (group !== 'food') assert.ok(r.bottlenecks.some(b => b.building === expected), `${group} 指向 ${expected}`);
  }
  assert.ok(sim.buildings.length > 0);
});

test('IG8 教程主动状态随存档持久化，世界派生目标仍由 done(ctx) 计算', () => {
  const { sim, api } = boot();
  api.tutorial.setEnabled(false);
  api.tutorial.skip('water');
  api.tutorial.markKnown('winter_check');
  const plain = x => JSON.parse(JSON.stringify(x));
  const before = plain(api.tutorial.state());
  assert.deepEqual(before, { enabled: false, skipped: ['water'], known: ['winter_check'] });
  sim.save();
  api.tutorial.reset();
  assert.deepEqual(plain(api.tutorial.state()), { enabled: true, skipped: [], known: [] });
  assert.equal(sim.load(), true);
  assert.deepEqual(plain(api.tutorial.state()), before);
  assert.equal(api.tutorial.pending().some(p => p.id === 'water'), false, '跳过的提示不再出现');
  assert.equal(api.tutorial.goals().find(g => g.id === 'winter_check')?.done, true, '知识确认恢复');
  const beforeSave = JSON.parse(sim.savedRaw);
  assert.equal(beforeSave.tutorial.enabled, false);
  assert.equal('overrides' in beforeSave.tutorial, false);
  assert.equal('stallSince' in beforeSave.tutorial, false);
});

test('IG9 教程关闭/跳过/文案变化不改变合法动作与世界模拟结果，玩家与 Policy 共用 GameAPI', () => {
  const a = boot(), b = boot();
  b.api.tutorial.setEnabled(false);
  b.api.tutorial.skip('water');
  b.api.tutorial.setGoalCopy('water', '任意改写文案');
  b.api.tutorial.setGoalPriority('water', 999);
  const plain = x => JSON.parse(JSON.stringify(x));
  assert.deepEqual(plain(a.api.legalActions({ type: 'build' })), plain(b.api.legalActions({ type: 'build' })), '合法动作一致');
  assert.deepEqual(plain(a.api.observe().resources), plain(b.api.observe().resources));
  a.api.advance(40); b.api.advance(40);
  assert.deepEqual(savedWorld(a.sim), savedWorld(b.sim), '相同种子与推进时间下世界状态一致');
  assert.equal(a.api.tutorial.state().enabled, true);
  assert.equal(b.api.tutorial.state().enabled, false);
  // 同一 GameAPI 合法动作接口：Policy 也通过 legalActions/execute，而不是绕过合法性。
  const legal = b.api.legalActions({ type: 'build' }).actions.find(x => x.building === 'mine' && x.allowed);
  assert.ok(legal, '合法矿场动作可直接执行');
});

test('IG10 纯拓扑模块与打包单 HTML 内的产业图/recipe/生产者逐项一致', () => {
  const { sim, api } = boot();
  const ctx = { defs: sim.buildingDefs, crops: sim.cropDefinitions, defaultCropId: 'barley', toolConsumerTypes: sim.industryToolConsumerTypes(), wearLimit: 40 };
  const bundled = JSON.parse(JSON.stringify(api.industry.graph()));
  const topo = topologyGraph(ctx);
  assert.deepEqual(topo.buildings.map(n => [n.id, n.label, n.jobs, n.recipe]), bundled.buildings.map(n => [n.id, n.label, n.jobs, n.recipe]), '节点/配方一致');
  assert.deepEqual(topo.edges, bundled.edges, '依赖边一致');
  assert.deepEqual(topo.cycles, bundled.cycles, '循环一致');
  assert.deepEqual(topo.resources, bundled.resources.map(r => r.id), '资源集合一致');
  for (const type of Object.keys(sim.buildingDefs)) {
    assert.equal(JSON.stringify(topologyRecipeOf(type, ctx)), JSON.stringify(sim.industryRecipeOf(type)), 'recipe: ' + type);
  }
  for (const res of ['tools', 'ore', 'wood', 'food', 'grain', 'bread', 'flour', 'firewood', 'clothes', 'stone', 'leather']) {
    const pick = list => JSON.stringify((list || []).map(p => [p.type, p.amount, p.recipe]));
    assert.equal(pick(topologyProducers(res, { defs: sim.buildingDefs })), pick(sim.industryProducers(res)), 'producers: ' + res);
  }
});

console.log(`INDUSTRY-SUMMARY: ${passed} passed`);
