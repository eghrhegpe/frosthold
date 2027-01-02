// 农业集约化实验原型 2：水井原址升级为蓄水井（半径 3→5，成本 4 石，工时/产量不变）。
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const PROBE = 'globalThis.__experimentProbe={buildingUpgrades,buildingUpgradeActions,buildingUpgrade,buildingUpgradeRows,buildingUpgradeEffect,fieldHasIrrigation,irrigationCoveredFields,irrigationCoveredBeds,irrigationRadiusFor,fieldAction,finishBuildingUpgrade,irrigationYieldMult};';
const boot = (seed = 37, opts = {}) => bootGame(seed, { tutorial: false, experimentPatch: PROBE, ...opts });
let passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('PASS', name); }
  catch (e) { console.error('FAIL', name); throw e; }
}
function stepUntil(sim, cond, max = 8000) {
  for (let i = 0; i < max && !cond(); i++) sim.stepWorld(0.05);
  return cond();
}

check('C1 蓄水井定义：升级规格、变体注册、4 石成本与 3→5 半径', () => {
  const { sim } = boot();
  const p = sim.experimentProbe;
  const up = p.buildingUpgrades.well;
  assert.ok(up, 'well upgrade registered');
  assert.equal(up.action, 'upgradeWell');
  assert.equal(up.variant, 'cistern');
  assert.equal(up.label, '蓄水井');
  assert.equal(up.stone, 4);
  assert.equal(up.radius, 5);
  assert.ok(p.buildingUpgradeActions.includes('upgradeWell'), 'action list includes upgradeWell');
  const variants = sim.getBuildingVariants('well');
  const cistern = variants.find(v => v.key === 'cistern');
  assert.ok(cistern && cistern.label === '蓄水井' && cistern.upgradeOnly === true, JSON.stringify(variants));
  assert.equal(sim.buildingDefs.well.w, 1); assert.equal(sim.buildingDefs.well.d, 1); assert.equal(sim.buildingDefs.well.jobs, 0);
  assert.equal(sim.p2.irrigation.radius, 3);
  assert.equal(sim.p2.irrigation.storageRadius, 5);
  assert.equal(sim.p2.irrigation.actionSec, 12);
  assert.equal(sim.p2.irrigation.yieldMult, 1.5);
  assert.equal(sim.p2.irrigation.upgradeCost.stone, 4);
  assert.ok(sim.buildingDefs.well.desc.includes('蓄水井'));
});

check('C2 水井/蓄水井覆盖半径按等级查询：3 格边界、4~5 格只由蓄水井覆盖', () => {
  const { sim } = boot();
  const p = sim.experimentProbe;
  const keep = sim.buildings.splice(0);
  try {
    const base = { type: 'well', x: 0, z: 0, progress: 1, active: true };
    const cistern = { type: 'well', x: 0, z: 0, progress: 1, active: true, variant: 'cistern' };
    const field = (x, z, type = 'plot') => ({ type, x, z, progress: 1, active: true, sown: [null, null] });
    assert.equal(p.irrigationRadiusFor(base), 3);
    assert.equal(p.irrigationRadiusFor(cistern), 5);
    sim.buildings.push(base);
    assert.equal(p.fieldHasIrrigation(field(3, 0)), true, 'base 3 boundary');
    assert.equal(p.fieldHasIrrigation(field(3.01, 0)), false, 'base outside 3');
    assert.equal(p.fieldHasIrrigation(field(4, 0)), false, 'base cannot reach 4');
    base.variant = 'cistern';
    assert.equal(p.fieldHasIrrigation(field(4, 0)), true, 'cistern reaches 4');
    assert.equal(p.fieldHasIrrigation(field(5, 0)), true, 'cistern 5 boundary');
    assert.equal(p.fieldHasIrrigation(field(5.01, 0)), false, 'cistern outside 5');
    assert.equal(p.fieldHasIrrigation(field(3.5, 3.5)), true, 'euclidean 4.95 inside');
    assert.equal(p.fieldHasIrrigation(field(3.6, 3.6)), false, 'euclidean 5.09 outside');
    assert.equal(p.fieldHasIrrigation(field(3.01, 0, 'farm')), true, 'cistern covers farm center');
    base.progress = 0.99; assert.equal(p.fieldHasIrrigation(field(4, 0)), false, 'unfinished cistern');
    base.progress = 1; base.active = false; assert.equal(p.fieldHasIrrigation(field(4, 0)), false, 'paused cistern');
    base.active = true; base.removed = true; assert.equal(p.fieldHasIrrigation(field(4, 0)), false, 'removed cistern');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('C3 升级界面与 API 元数据：3→5 格、工时与产量倍率不变', () => {
  const { sim } = boot();
  const p = sim.experimentProbe;
  const up = p.buildingUpgrades.well;
  const base = { type: 'well', x: 0, z: 0, progress: 1, active: true };
  const cistern = { ...base, variant: 'cistern' };
  assert.equal(p.buildingUpgrade(base), up);
  assert.equal(p.buildingUpgrade(cistern), null, 'cistern has no further upgrade');
  const rows = p.buildingUpgradeRows(up);
  assert.ok(rows.some(r => r.label === '灌溉半径' && r.from === '3' && r.to === '5' && r.unit === '格'), JSON.stringify(rows));
  const effect = p.buildingUpgradeEffect(up);
  assert.ok(effect.includes('3') && effect.includes('5'), effect);
  assert.ok(effect.includes('工时') && effect.includes('产量'), 'effect states unchanged labor/yield');
});

check('C4 GameAPI 合法升级：扣 4 石、施工期间维持半径 3、完工后同一建筑变半径 5', () => {
  const { sim, api } = boot();
  const p = sim.experimentProbe;
  const [wx, wz] = api.sites('well', sim.grid.length)[0];
  sim.resources.stone = 10; sim.resources.wood = 10;
  sim.seedBuild('well', wx, wz);
  const well = sim.buildings.at(-1);
  const fieldsBefore = p.irrigationCoveredFields(well).length;
  const legal = api.legalActions({ types: ['upgradeWell'], sites: false }).actions.find(a => a.buildingId === well.id);
  assert.ok(legal, 'legalActions exposes upgradeWell');
  assert.equal(legal.cost.stone, 4);
  assert.ok(legal.effect.includes('3') && legal.effect.includes('5'));
  const beforeStone = sim.resources.stone, beforeBuildings = sim.buildings.length;
  const r = api.execute({ type: 'upgradeWell', buildingId: well.id });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(sim.resources.stone, beforeStone - 4, 'upgrade deducts 4 stone');
  assert.equal(sim.buildings.length, beforeBuildings, 'upgrade never creates a new building');
  assert.ok(well.upgradeProgress != null && well.site, 'upgrade construction site active');
  assert.equal(well.variant, undefined, 'still base during upgrade');
  assert.equal(p.irrigationRadiusFor(well), 3, 'coverage remains radius 3 during upgrade');
  assert.equal(p.irrigationCoveredFields(well).length, fieldsBefore, 'covered fields unchanged during upgrade');
  const ok = stepUntil(sim, () => well.variant === 'cistern');
  assert.equal(ok, true, `upgrade should complete, progress=${well.upgradeProgress}`);
  assert.equal(well.upgradeProgress, undefined);
  assert.equal(well.site, null);
  assert.equal(well.progress, 1);
  assert.equal(p.irrigationRadiusFor(well), 5, 'coverage becomes radius 5 after completion');
  assert.ok(p.irrigationCoveredFields(well).length >= fieldsBefore, 'coverage does not shrink after upgrade');
  assert.ok(sim.buildingInfo(well).detail.includes('半径 5 格'));
  assert.equal(api.observe().buildings.find(b => b.id === well.id).label, '蓄水井');
});

check('C5 未完工/石料不足/已升级/停用/直接建变体均拒绝升级', () => {
  const { sim, api } = boot();
  const [wx, wz] = api.sites('well', sim.grid.length)[0];
  sim.seedBuild('well', wx, wz);
  const well = sim.buildings.at(-1);
  sim.resources.stone = 3;
  const short = api.execute({ type: 'upgradeWell', buildingId: well.id });
  assert.equal(short.ok, false); assert.equal(short.code, 'shortage');
  assert.equal(well.upgradeProgress, undefined);
  sim.resources.stone = 10;
  well.active = false;
  const inactive = api.execute({ type: 'upgradeWell', buildingId: well.id });
  assert.equal(inactive.ok, false); assert.equal(inactive.code, 'blocked');
  well.active = true; well.progress = 0.5;
  const unfinished = api.execute({ type: 'upgradeWell', buildingId: well.id });
  assert.equal(unfinished.ok, false); assert.equal(unfinished.code, 'blocked');
  well.progress = 1;
  const builtVariant = api.execute({ type: 'build', building: 'well', variant: 'cistern', x: wx, z: wz, rot: 0 });
  assert.equal(builtVariant.ok, false, 'cistern is upgradeOnly, cannot be built directly');
  assert.equal(api.execute({ type: 'upgradeWell', buildingId: well.id }).ok, true);
  stepUntil(sim, () => well.variant === 'cistern');
  assert.equal(well.variant, 'cistern');
  const again = api.execute({ type: 'upgradeWell', buildingId: well.id });
  assert.equal(again.ok, false); assert.equal(again.code, 'blocked');
});

check('C6 升级施工中存档/读档：升级进度与一级覆盖恢复，读档后继续完工变二级', () => {
  const { sim, api } = boot();
  const [wx, wz] = api.sites('well', sim.grid.length)[0];
  sim.seedBuild('well', wx, wz);
  const well = sim.buildings.at(-1);
  sim.resources.stone = 10;
  assert.equal(api.execute({ type: 'upgradeWell', buildingId: well.id }).ok, true);
  for (let i = 0; i < 40; i++) sim.stepWorld(0.05);
  const saved = sim.save();
  assert.ok(sim.savedRaw);
  const reopened = boot(37, { nativeRaw: sim.savedRaw });
  const rw = reopened.sim.buildings.find(b => b.id === well.id);
  assert.ok(rw, 'well restored');
  assert.equal(rw.variant, undefined);
  assert.equal(rw.upgradeProgress != null, true, 'upgradeProgress persisted');
  assert.equal(reopened.sim.experimentProbe.irrigationRadiusFor(rw), 3);
  const ok2 = stepUntil(reopened.sim, () => rw.variant === 'cistern');
  assert.equal(ok2, true, 'upgrade can finish after reload');
  assert.equal(reopened.sim.experimentProbe.irrigationRadiusFor(rw), 5);
});

check('C7 升级、停用、拆除不撤销已完成灌溉收益；升级后农田动作仍走原执行器', () => {
  const { sim } = boot();
  const p = sim.experimentProbe;
  const keep = sim.buildings.splice(0);
  try {
    const well = { type: 'well', x: 0, z: 0, progress: 1, active: true };
    const field4 = { type: 'plot', x: 4, z: 0, progress: 1, active: true, sownYears: [1], sown: [{ id: 'barley', batchId: 501, heat: 0, start: sim.gameTime, duration: 90, irrigated: true }] };
    const field5 = { type: 'plot', x: 0, z: 5, progress: 1, active: true, sownYears: [1], sown: [{ id: 'barley', batchId: 502, heat: 0, start: sim.gameTime, duration: 90 }] };
    sim.buildings.push(well, field4, field5);
    sim.setSeasonForWorkTest(1);
    assert.equal(p.fieldAction(field4, 0), null, 'base well cannot irrigate at distance 4');
    assert.equal(p.fieldAction(field5, 0), null);
    well.variant = 'cistern';
    assert.equal(p.fieldAction(field4, 0), null, 'already irrigated crop is not re-irrigated');
    assert.equal(p.fieldAction(field5, 0), 'irrigate', 'cistern reaches distance 5 and offers irrigation');
    assert.equal(p.irrigationYieldMult(field4.sown[0]), 1.5, 'completed irrigation yield survives upgrade');
    well.active = false;
    assert.equal(p.irrigationYieldMult(field4.sown[0]), 1.5, 'disabling well never revokes completed mark');
    well.removed = true;
    assert.equal(p.irrigationYieldMult(field4.sown[0]), 1.5, 'demolition never revokes completed mark');
  } finally { sim.buildings.length = 0; sim.buildings.push(...keep); }
});

check('C8 变体模型入口：蓄水井登记为 well/cistern 且 makeBuilding 返回正确身份', () => {
  const { sim } = boot();
  const variants = sim.getBuildingVariants('well');
  const cistern = variants.find(v => v.key === 'cistern');
  assert.ok(cistern && cistern.label === '蓄水井' && cistern.upgradeOnly === true);
  const base = sim.makeBuilding('well', 0, 0, 0, 1);
  const upgraded = sim.makeBuilding('well', 0, 0, 0, 1, 'cistern');
  assert.equal(base.userData.type, 'well');
  assert.equal(base.userData.variant, undefined);
  assert.equal(upgraded.userData.type, 'well');
  assert.equal(upgraded.userData.variant, 'cistern');
  // 无头 makeBuilding 返回简化网格占位，几何差异由浏览器/模型源码审查确认；此处保证变体路由不抛错。
});
