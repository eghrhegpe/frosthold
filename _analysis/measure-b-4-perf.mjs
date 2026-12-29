// 实验 d：Node 单步耗时画像（无浏览器/无 WebGL；THREE/DOM 均为惰性桩）。
// 另输出从真实模块读到的关键平衡常数，供换算。
// 命令：node _analysis/measure-b-4-perf.mjs
import { boot, resetResources, DT } from './measure-b-lib.mjs';

function timeSteps(sim, steps, warmup = 200) {
  for (let i = 0; i < warmup; i++) sim.stepWorld(DT);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < steps; i++) sim.stepWorld(DT);
  const ns = Number(process.hrtime.bigint() - t0);
  return { steps, ms: +(ns / 1e6).toFixed(1), perStepMs: +(ns / 1e6 / steps).toFixed(3),
    gameSec: +(steps * DT).toFixed(0), stepsPerGameSec: +(1 / DT) };
}

const sim = boot(719);
resetResources(sim);
const rows = [];
for (const target of [5, 20, 35, 50, 96]) {
  while (sim.villagers.length < target) sim.spawnVillager();
  // 维持一个中等规模的农田/建筑负载
  rows.push({ pop: sim.villagers.length, ...timeSteps(sim, 1000) });
}

// 建筑密度负载：在 35 人基础上再铺 100 块田与若干生产建筑（用 seedBuild 瞬时完成）。
const sim2 = boot(719);
resetResources(sim2);
for (let i = 0; i < 30; i++) sim2.spawnVillager();
sim2.pack('plot', { grassOnly: true, max: 120 });
sim2.rebuildPlots();
for (let i = 0; i < 6; i++) { const s = sim2.findSite('house', { grass: true }); if (s) sim2.seed('house', s.x, s.z); }
const dense = { buildings: sim2.buildings.length, plots: sim2.buildings.filter(b => b.type === 'plot').length, ...timeSteps(sim2, 1000) };

// 关键常数（直接读真实模块）
const c = sim.cropDefinitions.barley;
const constants = {
  seasonSec: 90, yearSec: 360,
  foodConsumePerSec: { nonWinter: 0.018, winter: 0.035 },
  foodPerPersonYear: +(270 * 0.018 + 90 * 0.035).toFixed(3),
  firewoodPerPersonWinterSec: 0.012,
  firewoodPerPersonWinter: +(90 * 0.012).toFixed(2),
  grainYieldPerTile: c.yield,
  cropMaturity: c.maturity,
  growthBySeason: c.growth,
  fieldPosts: 'ceil(regionTiles/5)',
  workIntervalNormal: sim.p2.workInterval(),
  workIntervalMopey: 9,
  housePopBonus: 3,
  growthIntervalSec: 20, growthFoodCost: 10, growthFoodGate: 20, growthHealthGate: 50,
  declineHealthMax: 25, declineIntervalSec: 40, declineMinPop: 1,
  foodCapBase: sim.depotFoodCapacity, granaryCap: sim.granaryCapacity,
  villagerRenderCap: sim.VILLAGER_CAPACITY,
  millBatch: 6, hallBatch: 2,
  initial: { food: 86, wood: 72, stone: 28, firewood: 30, tools: 20, pop: 5 },
};

console.log('=== 单步耗时（1000 步=50 游戏秒，warmup 200） ===');
console.table(rows.map(r => ({ pop: r.pop, ms: r.ms, msStep: r.perStepMs, gameSec: r.gameSec })));
console.log('高密度负载:', JSON.stringify(dense));
console.log('=== 关键常数 ===');
console.log(JSON.stringify(constants, null, 1));
console.log('===JSON===');
console.log(JSON.stringify({ rows, dense, constants }, null, 1));
