// 分料架铁匠铺补料机制契约探针（研究脚本，不改生产规则/不修改构建产物）
// 运行：node build.mjs && node experiments/smithy-refill-contracts.mjs
// 覆盖审查建议里尚未证明的四点：
//   1) 两名搬运工同时补料时 本地+在途 不超过容量；
//   2) 多座铁匠铺竞争有限矿石时升级建筑不会垄断/超发；
//   3) 完整生产循环每炉仍只消耗 2 矿 + 1 木（与补料批量无关）；
//   4) batch 与 need 的耦合：朴素把 batch 2→4 会让 need 变 4、开工被卡在 2~3 矿；refill 方案不会。
import assert from 'node:assert/strict';
import { bootGame } from './game-api.mjs';
const EXPOSE = "p2.__exp={buildingInputEntries, jobLimit, buildingInputReady, buildingConsumeInput, buildingInputRoom, offerBuildingInputSupply, buildingWantsInputSupply};";

const seed = 37;
function findSite(sim, api, type) {
  return api.sites(type, sim.grid.length)
    .filter(([x, z]) => sim.footprintCells(type, x, z, 0).every(t => t.type === 'grass'))
    .sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0];
}
function resetActor(sim, i) {
  const v = sim.villagers[i % sim.villagers.length];
  v.lot = null; v.path = []; v.state = 'idle'; v.job = null; v.planting = false; v.treeId = undefined;
  return v;
}
function finishLots(sim, lots) {
  // 搬运工就是拿到该批次的村民；直接走真实的 finishLot 交付入口。
  for (const v of sim.villagers) {
    if (v.lot && lots.includes(v.lot)) sim.finishLot(v);
  }
}

// ---------- A) 升级后的并发补料：容量 8 矿 / 2 木不被在途批次撑破 ----------
{
  const { sim, api } = bootGame(seed, { experimentPatch: EXPOSE });
  const [x, z] = findSite(sim, api, 'blacksmith');
  sim.seedBuild('blacksmith', x, z);
  const b = sim.buildings.at(-1);
  sim.resources.stone = 2;
  assert.ok(api.execute({ type: 'upgradeBlacksmith', buildingId: b.id }).ok);
  for (let i = 0; i < 2000 && !b.variant; i++) sim.stepWorld(.05);
  assert.equal(b.variant, 'sortingRack');
  b.inputs = { ore: 0, wood: 0 };
  sim.resources.ore = 20; sim.resources.wood = 50;

  const v1 = resetActor(sim, 0), v2 = resetActor(sim, 1), v3 = resetActor(sim, 2);
  const l1 = sim.offerBuildingInputLot(v1, b, 'ore');
  const l2 = sim.offerBuildingInputLot(v2, b, 'ore');
  assert.ok(l1 && l2 && l1.amount === 4 && l2.amount === 4, '两名搬运工各拿 4 矿');
  assert.equal(sim.resources.ore, 12);
  assert.equal(sim.offerBuildingInputLot(v3, b, 'ore'), null, '8 矿在途+本地已满，第三名搬运工不得再接');
  const incoming = () => sim.groundLots.filter(l => l.dest === b && l.kind === 'ore').reduce((n, l) => n + l.amount, 0);
  assert.equal((b.inputs.ore || 0) + incoming(), 8);
  finishLots(sim, [l1, l2]);
  assert.equal(b.inputs.ore, 8);
  assert.equal(incoming(), 0);
  assert.equal(sim.offerBuildingInputLot(resetActor(sim, 3), b, 'ore'), null, '本地满 8 后不能再收矿石');

  // 木槽容量仍为 2：一次 2 木刚好满槽；已有 1 木时只能补 1。
  b.inputs = { ore: 0, wood: 0 }; sim.resources.wood = 50;
  const w1 = sim.offerBuildingInputLot(resetActor(sim, 0), b, 'wood');
  assert.equal(w1?.amount, 2);
  b.inputs.wood = 1; sim.groundLots.length = 0; sim.resources.wood = 50;
  const w2 = sim.offerBuildingInputLot(resetActor(sim, 1), b, 'wood');
  assert.equal(w2?.amount, 1);
  console.log('A concurrent refill capacity: ok', { oreCap: 8, woodCap: 2 });
}

// ---------- B) 完整生产循环：每件工具消耗 2 矿 + 1 木，与补料批量无关 ----------
{
  const { sim, api } = bootGame(seed, { experimentPatch: EXPOSE });
  const [x, z] = findSite(sim, api, 'blacksmith');
  sim.seedBuild('blacksmith', x, z);
  const b = sim.buildings.at(-1);
  b.inputs = { ore: 4, wood: 2 };
  sim.resources.tools = 0;
  const v = resetActor(sim, 0);
  v.post = b;
  // 直接调用真实的铁匠铺作业函数两次（每次完工后需要清掉成品暂存以免 outputFull 拦截）
  const job = sim.p2.jobs.blacksmith;
  const before = sim.groundLots.filter(l => l.kind === 'tool').length;
  assert.equal(job.work(v, b), true);
  assert.equal(b.inputs.ore, 2);
  assert.equal(b.inputs.wood, 1);
  assert.equal(sim.groundLots.filter(l => l.kind === 'tool').length, before + 1);
  // 清掉成品暂存后做第二件
  for (let i = sim.groundLots.length - 1; i >= 0; i--) if (sim.groundLots[i].kind === 'tool') sim.groundLots.splice(i, 1);
  assert.equal(job.work(v, b), true);
  assert.equal(b.inputs.ore, 0);
  assert.equal(b.inputs.wood, 0);
  // 本地只有 3 矿 1 木时仍可开工（need 2/1，不要求整批 4）
  b.inputs = { ore: 3, wood: 1 };
  sim.resources.tools = 0;
  assert.equal(job.work(v, b), true);
  assert.equal(b.inputs.ore, 1);
  assert.equal(b.inputs.wood, 0);
  console.log('B production cycle: ok', { perTool: { ore: 2, wood: 1 } });
}

// ---------- C) 多座铁匠铺竞争有限矿石：升级建筑不垄断，按批次上限分完即止 ----------
{
  const { sim, api } = bootGame(seed, { experimentPatch: EXPOSE });
  const sA = findSite(sim, api, 'blacksmith');
  sim.seedBuild('blacksmith', sA[0], sA[1]);
  const rack = sim.buildings.at(-1);
  const sB = findSite(sim, api, 'blacksmith');
  sim.seedBuild('blacksmith', sB[0], sB[1]);
  const plain = sim.buildings.at(-1);
  sim.resources.stone = 2;
  assert.ok(api.execute({ type: 'upgradeBlacksmith', buildingId: rack.id }).ok);
  for (let i = 0; i < 2000 && !rack.variant; i++) sim.stepWorld(.05);
  assert.equal(rack.variant, 'sortingRack');
  for (const b of [rack, plain]) { b.inputs = { ore: 0, wood: 0 }; b.staffLimit = 1; b.active = true; }
  api.execute({ type: 'setRoleCap', role: 'blacksmith', limit: 2 });
  sim.resources.tools = 0; sim.resources.wood = 100; sim.resources.ore = 6;
  const tried = new Set();
  // 真实补料入口：先给两座楼依次派工，直到矿石分完；升级楼一次最多 4，普通楼一次最多 2。
  const offers = [];
  for (let i = 0; i < 4; i++) {
    const v = resetActor(sim, i);
    tried.clear();
    const ok = sim.p2.__exp.offerBuildingInputSupply(v, [rack, plain], tried, false);
    if (!ok) break;
    const lot = sim.groundLots.find(l => l.worker === v && l.dest);
    if (!lot) break;
    offers.push({ key: lot.kind, dest: lot.dest === rack ? 'rack' : 'plain', amount: lot.amount });
  }
  const oreOffers = offers.filter(o => o.key === 'ore');
  const rackAmount = oreOffers.filter(o => o.dest === 'rack').reduce((n, o) => n + o.amount, 0);
  const plainAmount = oreOffers.filter(o => o.dest === 'plain').reduce((n, o) => n + o.amount, 0);
  assert.equal(rackAmount + plainAmount, 6, '有限 6 矿被两座楼分完，没有超发/吞矿');
  assert.ok(rackAmount <= 4 && plainAmount <= 2, '升级楼单次补料不超过 4、普通楼不超过 2');
  assert.ok(plainAmount > 0, '升级楼没有把有限矿石全部垄断');
  console.log('C competition: ok', { ore: 6, oreOffers, rackAmount, plainAmount });
}

// ---------- D) batch/need 耦合：朴素 batch 2→4 会连带 need=4 卡住开工 ----------
{
  // 当前实现：batch=2/need=2/refill=4；本地 3 矿 1 木时 jobLimit 仍为 1。
  const cur = bootGame(seed, { experimentPatch: EXPOSE });
  const [x, z] = findSite(cur.sim, cur.api, 'blacksmith');
  cur.sim.seedBuild('blacksmith', x, z);
  const b = cur.sim.buildings.at(-1);
  b.inputs = { ore: 3, wood: 1 };
  assert.equal(cur.sim.jobLimit(b), 1, 'refill 方案 need 仍为 2:1，3 矿 1 木可开工');
  const curEntries = cur.sim.p2.__exp.buildingInputEntries('blacksmith', 'sortingRack');
  const curOre = curEntries.find(e => e.key === 'ore'), curWood = curEntries.find(e => e.key === 'wood');
  assert.deepEqual([curOre.batch, curOre.need, curOre.refill, curOre.capacity], [2, 2, 4, 8]);
  assert.deepEqual([curWood.batch, curWood.need, curWood.refill, curWood.capacity], [1, 1, 2, 2]);

  // 朴素实现：只把 BUILDING_BUFFERS 的 batch 2→4、fuel.batch 1→2（没有 refill 字段），
  // buildingInputEntries 的 need=spec.batch 会把开工门槛抬高到 4 矿/2 木。
  const naive = bootGame(seed, {
    experimentPatch: EXPOSE,
    sourcePatch: src => {
      const anchor = "blacksmith: { key: 'ore',      batch: 2, capacity: 8,  outputWait: 2, label: '铁矿石',";
      if (!src.includes(anchor)) throw new Error('naive batch anchor missing');
      return src.replace(anchor, anchor.replace('batch: 2', 'batch: 4'));
    },
  });
  const [x2, z2] = findSite(naive.sim, naive.api, 'blacksmith');
  naive.sim.seedBuild('blacksmith', x2, z2);
  const b2 = naive.sim.buildings.at(-1);
  b2.inputs = { ore: 3, wood: 1 };
  const naiveEntries = naive.sim.p2.__exp.buildingInputEntries('blacksmith');
  const naiveOre = naiveEntries.find(e => e.key === 'ore');
  assert.deepEqual([naiveOre.batch, naiveOre.need, naiveOre.capacity], [4, 4, 8]);
  assert.equal(naive.sim.jobLimit(b2), 0, '朴素改 batch 会把 need 耦合到 4，3 矿时不许开工');
  console.log('D batch/need coupling: ok', {
    current: { batch: curOre.batch, need: curOre.need, refill: curOre.refill, jobLimitAt3Ore: cur.sim.jobLimit(b) },
    naiveBatch4: { batch: naiveOre.batch, need: naiveOre.need, jobLimitAt3Ore: naive.sim.jobLimit(b2) },
  });
}

console.log('smithy refill contracts passed');
