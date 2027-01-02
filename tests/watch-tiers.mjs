// 三级哨塔（木质/石基/高层）定向验证：成本、原址升级、旧档迁移、施工/升级期间防御、单次狼袭与建造预览预测。
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const near = (a, b, eps = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b}, got ${a}`);
const boot = () => bootGame(37, { historicalFrontierFixture: true });

function clearWatchSite(game) {
  const { sim, api } = game;
  const spot = api.sites('watch', sim.grid.length)
    .filter(([x, z]) => sim.footprintCells('watch', x, z, 0).every(t => t && t.type !== 'water' && t.type !== 'forest' && t.type !== 'rock' && !t.build))
    .sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]))[0];
  assert.ok(spot, '需要一处可放置哨塔的空地');
  return spot;
}

// 1. 木质哨塔成本：9 木、不预扣石料、2×2、0 岗位；施工中不能直接升级。
{
  const game = boot(), { sim, api } = game;
  sim.resources.wood = 50; sim.resources.stone = 30;
  const [x, z] = clearWatchSite(game);
  const r = api.execute({ type: 'build', building: 'watch', x, z, rot: 0 });
  assert.equal(r.ok, true, JSON.stringify(r));
  const b = sim.buildings.at(-1);
  assert.equal(b.type, 'watch');
  assert.equal(b.variant, undefined, '新建筑默认是无变体木质哨塔');
  assert.equal(b.materialsRequired, 9, '木质哨塔需要 9 木材');
  assert.equal(sim.resources.wood, 50, '木材按送达进度支付，不在开工时预扣');
  assert.equal(sim.resources.stone, 30, '木质哨塔不消耗石料');
  assert.deepEqual({ w: sim.buildingDefs.watch.w, d: sim.buildingDefs.watch.d, jobs: sim.buildingDefs.watch.jobs }, { w: 2, d: 2, jobs: 0 });
  assert.equal(api.execute({ type: 'upgradeWatch', buildingId: b.id }).code, 'blocked', '在建哨塔不能升级');
  const st = sim.watchStatsFor(b);
  assert.deepEqual({ range: st.range, dps: st.dps }, { range: 6, dps: 1.5 });
}

// 2. 原址升级链：木材 9 木 → 石基 +5 石 → 高层 +6 石；升级对比/检查器/GameAPI 共用同一属性源。
{
  const game = boot(), { sim, api } = game;
  sim.resources.stone = 20;
  const [x, z] = clearWatchSite(game);
  sim.seedBuild('watch', x, z);
  const b = sim.buildings.at(-1);
  const finish = () => { for (let i = 0; i < 1600 && b.upgradeProgress !== undefined; i++) sim.stepWorld(.05); assert.equal(b.upgradeProgress, undefined, '升级应完工'); };

  assert.equal(b.variant, undefined);
  assert.equal(sim.watchLabelForVariant(b.variant), '木质哨塔');
  assert.equal(sim.getBuildingVariants('watch').length, 2);
  const first = sim.buildingUpgrade(b);
  assert.equal(first.action, 'upgradeWatch');
  assert.equal(first.stone, 5);
  assert.equal(sim.buildingUpgradeEffect(first), '射程 6 → 9 格，每秒伤害 1.5 → 3');
  assert.deepEqual(JSON.parse(JSON.stringify(sim.buildingUpgradeRows(first))), [
    { label: '射程', from: '6', to: '9', unit: '格' },
    { label: '每秒伤害', from: '1.5', to: '3', unit: '' },
  ]);
  assert.equal(sim.buildingUpgradeHint('watch'), '可升级 石基哨塔 · 5 石料');
  assert.match(sim.buildingInfo(b).detail, /木质哨塔 · 射程 6 格 · 每秒伤害 1\.5/);
  assert.deepEqual(JSON.parse(JSON.stringify(sim.siteStatTiles(b))).slice(0, 2), [{ label: '射程', value: '6 格' }, { label: '伤害', value: '1.5/秒' }]);

  const r1 = api.execute({ type: 'upgradeWatch', buildingId: b.id });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(sim.resources.stone, 15);
  assert.equal(b.variant, undefined, '施工期间仍保留木塔变体');
  assert.ok(b.upgradeProgress >= 0 && b.upgradeProgress < 1);
  finish();
  assert.equal(b.variant, 'stone');
  assert.equal(sim.watchLabelForVariant(b.variant), '石基哨塔');
  assert.equal(b.mesh.userData.variant, 'stone');
  near(sim.watchStatsFor(b).range, 9); near(sim.watchStatsFor(b).dps, 3);
  assert.match(sim.buildingInfo(b).detail, /石基哨塔 · 射程 9 格 · 每秒伤害 3/);
  assert.deepEqual(JSON.parse(JSON.stringify(sim.siteStatTiles(b))).slice(0, 2), [{ label: '射程', value: '9 格' }, { label: '伤害', value: '3/秒' }]);
  assert.equal(api.execute({ type: 'upgradeWatch', buildingId: b.id }).code, 'blocked', '石基塔不能再执行木→石升级');

  const second = sim.buildingUpgrade(b);
  assert.equal(second.action, 'upgradeWatchHigh');
  assert.equal(second.stone, 6);
  assert.equal(sim.buildingUpgradeEffect(second), '射程 9 → 12 格（每秒伤害维持 3）');
  assert.deepEqual(JSON.parse(JSON.stringify(sim.buildingUpgradeRows(second))), [
    { label: '射程', from: '9', to: '12', unit: '格' },
    { label: '每秒伤害', from: '3', to: '3', unit: '' },
  ]);
  const r2 = api.execute({ type: 'upgradeWatchHigh', buildingId: b.id });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.equal(sim.resources.stone, 9);
  finish();
  assert.equal(b.variant, 'high');
  assert.equal(sim.watchLabelForVariant(b.variant), '高层石塔');
  assert.equal(b.mesh.userData.variant, 'high');
  near(sim.watchStatsFor(b).range, 12); near(sim.watchStatsFor(b).dps, 3);
  assert.match(sim.buildingInfo(b).detail, /高层石塔 · 射程 12 格 · 每秒伤害 3/);
  assert.deepEqual(JSON.parse(JSON.stringify(sim.siteStatTiles(b))).slice(0, 2), [{ label: '射程', value: '12 格' }, { label: '伤害', value: '3/秒' }]);
  assert.equal(sim.buildingUpgrade(b), null);
  assert.equal(api.execute({ type: 'upgradeWatchHigh', buildingId: b.id }).code, 'blocked');

  // 模型工厂支持三级变体 × 四朝向；默认木塔 userData 不带变体。
  for (const variant of [undefined, 'stone', 'high']) {
    for (let rot = 0; rot < 4; rot++) {
      const g = sim.makeBuilding('watch', 3, 4, rot, 1, variant);
      assert.equal(g.userData.type, 'watch');
      assert.equal(g.userData.variant, variant);
      assert.equal(g.userData.rot, rot);
    }
  }
}

// 3. 建造预览：实际射程圆 + 按真实狼群路线计算的可拦截/剩余生命预测。
{
  const game = boot(), { sim } = game;
  const on = sim.watchInterceptForecast(-4, 0, 'wooden');
  assert.equal(on.intercept, true);
  near(on.killSec, 32 / 3, 1e-9, '木塔来路击杀时间');
  near(on.effectiveSec, 8.8 / .35, 1e-9, '木塔来路有效覆盖时间');
  near(on.damage, on.effectiveSec * 1.5, 1e-9);
  const off = sim.watchInterceptForecast(0, 4, 'wooden');
  assert.equal(off.intercept, false);
  near(off.effectiveSec, (Math.sqrt(20) - 1.2) / .35, 1e-9);
  near(off.remainingHp, 16 - off.effectiveSec * 1.5, 1e-9);
  assert.equal(sim.watchInterceptForecast(0, 6, 'wooden').damage, 0);
  assert.equal(sim.watchInterceptForecast(0, 6, 'wooden').intercept, false);
  const stone6 = sim.watchInterceptForecast(0, 6, 'stone');
  assert.equal(stone6.intercept, true);
  near(stone6.killSec, Math.max(0, 10 - Math.sqrt(81 - 36)) / .35 + 16 / 3, 1e-9);
  const high6 = sim.watchInterceptForecast(0, 6, 'high');
  assert.equal(high6.intercept, true);
  near(high6.killSec, 16 / 3, 1e-9);

  // 现有哨塔协同：单木塔不足时，叠加一座同覆盖木塔应提示可拦截（与实际双塔模拟一致）。
  const pair = sim.watchInterceptForecast(0, 4, 'wooden', [{ type: 'watch', x: 0, z: -4, variant: undefined }]);
  assert.equal(pair.soloIntercept, false);
  assert.equal(pair.supportTowers, 1);
  assert.equal(pair.intercept, true);
  near(pair.otherDamage, off.damage, 1e-9);
  near(pair.totalDamage, off.damage * 2, 1e-9);
  near(pair.killSec, (10 - Math.sqrt(20)) / .35 + 16 / 3, 1e-9);
  const ignored = sim.watchInterceptForecast(0, 6, 'wooden', [{ type: 'watch', x: 0, z: 20, variant: undefined }]);
  assert.equal(ignored.supportTowers, 0);
  assert.equal(ignored.intercept, false);
  const unfinished = sim.watchInterceptForecast(0, 4, 'wooden', [{ type: 'watch', x: 0, z: -4, variant: undefined, progress: .5 }]);
  assert.equal(unfinished.supportTowers, 0, '在建或停用的哨塔不应计入协同');
  assert.equal(unfinished.intercept, false);

  sim.setMode('watch'); sim.rotation = 0;
  const onText = sim.showWorkRange(-4, 0);
  assert.match(onText, /射程 6 格 · 每秒伤害 1\.5 · 预计可拦截狼群（约 10\.7 秒）/);
  assert.ok(!onText.includes('半径 6 格'), '预览不再重复输出抽象半径');
  const offText = sim.showWorkRange(0, 4);
  assert.match(offText, /射程 6 格 · 每秒伤害 1\.5 · 预计无法拦截（预计伤害 14\.0\/16，狼群剩余生命 2\.0）/);
  sim.seedBuild('watch', 0, -4);
  const pairText = sim.showWorkRange(0, 4);
  assert.match(pairText, /射程 6 格 · 每秒伤害 1\.5 · 单塔不足，配合现有 1 座哨塔可拦截（约 21\.1 秒）/);
  const aloneText = sim.showWorkRange(-4, 0);
  assert.match(aloneText, /预计可拦截狼群（约 10\.7 秒，含现有 1 座哨塔）/, '现有塔尚未接敌时仍按单塔击杀时间并标注协同对象');
}

function raidOutcome({ variant, x, z, progress = 1, upgrade = null } = {}) {
  const game = boot(), { sim, api } = game;
  sim.buildings.splice(0, sim.buildings.length);
  sim.resources.wood = 60; sim.resources.stone = 60;
  sim.seedBuild('watch', x, z);
  const b = sim.buildings.at(-1);
  if (variant) b.variant = variant;
  if (progress !== 1) b.progress = progress;
  if (upgrade) {
    const r = api.execute({ type: upgrade, buildingId: b.id });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  const breachBefore = sim.resources.lastBreachAt;
  sim.raidTimer = 0;
  sim.stepWorld(.05);
  assert.ok(sim.raid, '狼群应在首 tick 生成');
  const hpAtSpawn = sim.raid.hp;
  let t = 0;
  for (let i = 0; i < 1600 && sim.raid; i++) { sim.stepWorld(.05); t += .05; }
  return { sim, b, t, hpAtSpawn, breached: sim.resources.lastBreachAt !== breachBefore };
}

// 4. 单次狼袭拦截：木塔来路可击杀；木塔偏轴只磨血会破门；石基/高层恢复并扩大拦截窗口。
{
  const woodOnPath = raidOutcome({ x: -4, z: 0 });
  assert.equal(woodOnPath.breached, false);
  near(woodOnPath.t, 10.67, .1, '木塔来路击杀时间');
  const woodOffAxis = raidOutcome({ x: 0, z: 4 });
  assert.equal(woodOffAxis.breached, true);
  near(woodOffAxis.t, 25.15, .1, '木塔偏轴破门时间');
  const stone6 = raidOutcome({ variant: 'stone', x: 0, z: 6 });
  assert.equal(stone6.breached, false);
  near(stone6.t, 14.75, .15, '石基塔(0,6)击杀时间');
  const high6 = raidOutcome({ variant: 'high', x: 0, z: 6 });
  assert.equal(high6.breached, false);
  near(high6.t, 5.33, .1, '高层塔(0,6)击杀时间');

  // 两座偏轴木塔叠加：实际狼袭应拦截，与预览预测的 21.1 秒一致。
  {
    const game = boot(), { sim } = game;
    sim.buildings.splice(0, sim.buildings.length);
    sim.seedBuild('watch', 0, 4);
    sim.seedBuild('watch', 0, -4);
    const breachBefore = sim.resources.lastBreachAt;
    sim.raidTimer = 0;
    sim.stepWorld(.05);
    assert.ok(sim.raid);
    let t = 0;
    for (let i = 0; i < 1600 && sim.raid; i++) { sim.stepWorld(.05); t += .05; }
    assert.equal(sim.resources.lastBreachAt, breachBefore, '双木塔应击退狼群');
    near(t, 21.1, .25, '双木塔击杀时间');
  }

  // 在建工地不提供防御：进度 < 1 时生成 tick 不应造成伤害。
  const building = raidOutcome({ x: -4, z: 0, progress: .5 });
  assert.equal(building.hpAtSpawn, 16, '在建哨塔不应开火');
  assert.equal(building.breached, true);
}

// 5. 原址升级施工期间维持旧档能力，不会提前享受新档射程/伤害。
{
  const woodDuring = raidOutcome({ x: -4, z: 0, upgrade: 'upgradeWatch' });
  assert.equal(woodDuring.breached, false);
  near(woodDuring.t, 10.67, .15, '升级石基期间维持木塔火力');
  assert.ok(woodDuring.b.upgradeProgress > 0 && woodDuring.b.upgradeProgress < 1, '狼袭结束时升级仍在施工');
  assert.equal(woodDuring.b.variant, undefined);

  const stoneDuring = raidOutcome({ variant: 'stone', x: 0, z: 6, upgrade: 'upgradeWatchHigh' });
  assert.equal(stoneDuring.breached, false);
  near(stoneDuring.t, 14.75, .15, '升级高层期间维持石基火力');
  assert.ok(stoneDuring.b.upgradeProgress > 0 && stoneDuring.b.upgradeProgress < 1, '狼袭结束时升级仍在施工');
  assert.equal(stoneDuring.b.variant, 'stone');
}

// 6. 新档木塔不被误迁移；旧档已建/在建哨塔迁移为石基，保留完工后的 9 格/3 伤害。
{
  // 新档：无 variant 的木质哨塔 + watchTierVersion=2 读档后仍是木塔。
  const game = boot(), { sim } = game;
  const [x, z] = clearWatchSite(game);
  sim.seedBuild('watch', x, z);
  const b = sim.buildings.at(-1);
  sim.save();
  const raw = JSON.parse(sim.savedRaw);
  assert.equal(raw.watchTierVersion, 2);
  assert.equal(raw.buildings.find(q => q.id === b.id).variant, undefined);
  const modern = bootGame(37, { nativeRaw: JSON.stringify(raw) });
  const mb = modern.sim.buildings.find(q => q.id === b.id);
  assert.equal(mb.variant, undefined);
  near(modern.sim.watchStatsFor(mb).range, 6);
  near(modern.sim.watchStatsFor(mb).dps, 1.5);

  // 旧档完整哨塔：缺 watchTierVersion 且无 variant → 迁移为石基，不能降级成木塔。
  const legacyRaw = JSON.parse(JSON.stringify(raw));
  delete legacyRaw.watchTierVersion;
  const lw = legacyRaw.buildings.find(q => q.id === b.id);
  delete lw.variant;
  const legacy = bootGame(37, { nativeRaw: JSON.stringify(legacyRaw) });
  const lb = legacy.sim.buildings.find(q => q.id === b.id);
  assert.equal(lb.variant, 'stone');
  near(legacy.sim.watchStatsFor(lb).range, 9);
  near(legacy.sim.watchStatsFor(lb).dps, 3);
  legacy.sim.save();
  const migrated = JSON.parse(legacy.sim.savedRaw);
  assert.equal(migrated.watchTierVersion, 2);
  assert.equal(migrated.buildings.find(q => q.id === b.id).variant, 'stone');

  // 新档在建木塔：有 watchTierVersion=2，读档保持木塔在建并可完工为木塔。
  const newSiteGame = boot(), ns = newSiteGame.sim;
  ns.resources.wood = 100; ns.resources.stone = 100;
  const [sx, sz] = clearWatchSite(newSiteGame);
  assert.equal(ns.placeBuilding('watch', sx, sz, 0, false), true);
  const site = ns.buildings.at(-1);
  ns.save();
  const nsRaw = JSON.parse(ns.savedRaw);
  const nsSaved = nsRaw.buildings.find(q => q.id === site.id);
  Object.assign(nsSaved, { progress: .25, materialsDelivered: nsSaved.materialsRequired, obstacles: [] });
  const nsLoaded = bootGame(37, { nativeRaw: JSON.stringify(nsRaw) });
  const nsb = nsLoaded.sim.buildings.find(q => q.id === site.id);
  assert.equal(nsb.variant, undefined, '新档在建木塔不应被迁移为石基');
  assert.equal(nsb.progress, .25);
  for (let i = 0; i < 1600 && nsb.progress < 1; i++) nsLoaded.sim.stepWorld(.05);
  assert.equal(nsb.progress, 1);
  assert.equal(nsb.variant, undefined);
  near(nsLoaded.sim.watchStatsFor(nsb).range, 6);

  // 旧档在建哨塔（已付 9 木+5 石）→ 迁移为在建石基，可继续完工并保留石基能力。
  const oldSiteGame = boot(), os = oldSiteGame.sim;
  os.resources.wood = 100; os.resources.stone = 100;
  const [ox, oz] = clearWatchSite(oldSiteGame);
  assert.equal(os.placeBuilding('watch', ox, oz, 0, false), true);
  const oldSite = os.buildings.at(-1);
  os.save();
  const osRaw = JSON.parse(os.savedRaw);
  delete osRaw.watchTierVersion;
  const osSaved = osRaw.buildings.find(q => q.id === oldSite.id);
  delete osSaved.variant;
  Object.assign(osSaved, { progress: .25, materialsDelivered: osSaved.materialsRequired, obstacles: [] });
  const osLoaded = bootGame(37, { nativeRaw: JSON.stringify(osRaw) });
  const osb = osLoaded.sim.buildings.find(q => q.id === oldSite.id);
  assert.equal(osb.variant, 'stone', '旧档在建哨塔应迁移为石基');
  assert.equal(osb.progress, .25);
  assert.equal(osb.upgradeProgress, undefined);
  assert.ok(osb.site, '旧档在建工地保留');
  for (let i = 0; i < 1800 && osb.progress < 1; i++) osLoaded.sim.stepWorld(.05);
  assert.equal(osb.progress, 1, '旧档在建石基哨塔可继续施工至完工');
  assert.equal(osb.variant, 'stone');
  assert.equal(osb.site, null);
  near(osLoaded.sim.watchStatsFor(osb).range, 9);
  near(osLoaded.sim.watchStatsFor(osb).dps, 3);
}

console.log('WATCH-TIERS PASS');
