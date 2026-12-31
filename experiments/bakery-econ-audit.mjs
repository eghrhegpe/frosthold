// 面包房经济设计审查：只读静态口径计算器。
// 不加载游戏、不写存档、不改源码；所有常量逐项抄自当前生产源码，
// 实测数据引用 docs/r10-converge-value-report.md 与 docs/bakery-mill-collab-report.md。
//
//   node experiments/bakery-econ-audit.mjs [--json]
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const C = {
  // src/16-fields.js、src/12-p2-tools.js、src/49-economy.js
  farmYieldPerBed: 6,        // 满工具 η=1 时每畦每年原粮
  farmActionsPerYear: 2,     // 春播 + 秋收
  farmActionSec: 6,          // 满工具单动作
  etaNoTool: 0.65,
  seasonsPerYear: 4,
  seasonSec: 90,
  annualFoodPerPop: 8.01,
  rationOther: 0.018,
  rationWinter: 0.035,
  // 手磨/水磨
  handBatch: 2, handCycle: 12,
  waterBatch: 6, waterCycle: 5,
  waterInputBuffer: 24, waterOutputWait: 2,
  // 面包房 src/19-bakery.js
  bakeryFlour: 2, bakeryFuel: 1, bakeryBread: 3, bakeryCycle: 6,
  // 劈柴 src/45-villager-ai.js
  woodcutterWoodIn: 2, woodcutterFirewoodOut: 4, woodcutterCycle: 6,
  // 粮仓/仓容（只取与 5 人口对照相关的常量）
  bakeryMinTarget: 48, bakeryPerPop: 6,
  houseWinterFirewood: 3.24, // 木屋冬季实测耗柴（docs/r10-converge-value-report.md）
};

const yearSec = C.seasonsPerYear * C.seasonSec;
const eta = 1;
const noToolActionSec = C.farmActionSec / C.etaNoTool;
const farmSecPerRaw = (C.farmActionsPerYear * C.farmActionSec) / (C.farmYieldPerBed * eta);
const farmSecPerRawNoTool = (C.farmActionsPerYear * noToolActionSec) / (C.farmYieldPerBed * C.etaNoTool);
const millSecPerRaw = C.waterCycle / C.waterBatch;
const bakerySecPerRaw = C.bakeryCycle / C.bakeryFlour;
const woodcutterSecPerFirewood = C.woodcutterCycle / C.woodcutterFirewoodOut;
const woodPerFirewood = C.woodcutterWoodIn / C.woodcutterFirewoodOut;

function r2(x) { return Math.round(x * 100) / 100; }
function r1(x) { return Math.round(x * 10) / 10; }

function costPath({ raw = 100, bakery = null, pop = 5 } = {}) {
  const farm = raw * farmSecPerRaw;
  const mill = raw * millSecPerRaw;
  if (!bakery) {
    const edible = raw;
    const foodPerYear = pop * C.annualFoodPerPop;
    const stockYears = edible / foodPerYear;
    return {
      raw, edible, farmSec: farm, millSec: 0, bakerySec: 0, woodcutterSec: 0,
      stationSec: farm, stationSecPerFood: farm / edible,
      fuelFirewood: 0, fuelWood: 0, extraFood: 0,
      marginalStationSecPerExtraFood: null,
      stockYearsFor5Pop: stockYears, turnsPerYearAtStock: 1 / stockYears,
    };
  }
  const batches = raw / bakery.flour;
  const bread = batches * bakery.bread;
  const fuel = batches * bakery.fuel;
  const wood = fuel * woodPerFirewood;
  const woodcutter = fuel * woodcutterSecPerFirewood;
  const bakerySec = batches * C.bakeryCycle;
  const station = farm + mill + bakerySec + woodcutter;
  const extra = bread - raw;
  return {
    raw, edible: bread, farmSec: farm, millSec: mill, bakerySec, woodcutterSec: woodcutter,
    stationSec: station, stationSecPerFood: station / bread,
    fuelFirewood: fuel, fuelWood: wood, extraFood: extra,
    marginalStationSecPerExtraFood: extra > 0 ? (mill + bakerySec + woodcutter) / extra : null,
    stockYearsFor5Pop: bread / (pop * C.annualFoodPerPop),
    turnsPerYearAtStock: (pop * C.annualFoodPerPop) / bread,
    batches, woodcutterFirewoodPerExtraFood: extra > 0 ? fuel / extra : null,
  };
}

const variants = [
  { key: 'direct', label: '原粮直接吃', bakery: null },
  { key: 'mill', label: '水磨 1:1 制粉（当前可吃）', bakery: null, millOnly: true },
  { key: 'current', label: '面包 2粉+1柴→3包（现行）', bakery: { flour: 2, fuel: 1, bread: 3 } },
  { key: 'neutral2', label: '面包 2粉+1柴→2包（热量持平）', bakery: { flour: 2, fuel: 1, bread: 2 } },
  { key: 'neutral3', label: '面包 3粉+1柴→3包（热量持平，低耗）', bakery: { flour: 3, fuel: 1, bread: 3 } },
];

const rows = variants.map(v => {
  const c = costPath({ raw: 100, bakery: v.bakery });
  if (v.millOnly) {
    const farm = c.farmSec, mill = 100 * millSecPerRaw;
    return {
      key: v.key, label: v.label, raw: 100, edible: 100,
      farmSec: r1(farm), millSec: r1(mill), bakerySec: 0, woodcutterSec: 0,
      stationSec: r1(farm + mill), stationSecPerFood: r2((farm + mill) / 100),
      fuelFirewood: 0, fuelWood: 0, extraFood: 0,
      marginalStationSecPerExtraFood: null,
      stockYearsFor5Pop: r2(100 / (5 * C.annualFoodPerPop)),
      turnsPerYearAtStock: r2((5 * C.annualFoodPerPop) / 100),
      batches: 0, woodcutterFirewoodPerExtraFood: null,
    };
  }
  return {
    key: v.key, label: v.label,
    raw: c.raw, edible: r1(c.edible),
    farmSec: r1(c.farmSec), millSec: r1(c.millSec), bakerySec: r1(c.bakerySec), woodcutterSec: r1(c.woodcutterSec),
    stationSec: r1(c.stationSec), stationSecPerFood: r2(c.stationSecPerFood),
    fuelFirewood: r1(c.fuelFirewood), fuelWood: r1(c.fuelWood), extraFood: r1(c.extraFood),
    marginalStationSecPerExtraFood: c.marginalStationSecPerExtraFood == null ? null : r2(c.marginalStationSecPerExtraFood),
    stockYearsFor5Pop: r2(c.stockYearsFor5Pop), turnsPerYearAtStock: r2(c.turnsPerYearAtStock),
    batches: c.batches ?? 0,
    woodcutterFirewoodPerExtraFood: c.woodcutterFirewoodPerExtraFood == null ? null : r2(c.woodcutterFirewoodPerExtraFood),
  };
});

const derived = {
  yearSec, farmSecPerRaw: r2(farmSecPerRaw), farmSecPerRawNoTool: r2(farmSecPerRawNoTool),
  millSecPerRaw: r2(millSecPerRaw), bakerySecPerRaw: r2(bakerySecPerRaw),
  handSecPerRaw: r2(C.handCycle / C.handBatch),
  woodcutterSecPerFirewood: r2(woodcutterSecPerFirewood), woodPerFirewood: r2(woodPerFirewood),
  fivePopAnnualFood: r2(5 * C.annualFoodPerPop),
  fivePopNonWinterPerSec: Math.round(5 * C.rationOther * 1000) / 1000,
  fivePopWinterPerSec: Math.round(5 * C.rationWinter * 1000) / 1000,
  bakeryBatchFuelPerSec: r2(C.bakeryFuel / C.bakeryCycle),
  woodcutterFirewoodPerSec: r2(C.woodcutterFirewoodOut / C.woodcutterCycle),
  millRawPerSec: r2(C.waterBatch / C.waterCycle),
  bakeryRawPerSec: r2(C.bakeryFlour / C.bakeryCycle),
  millToBakeryCapacityRatio: r2((C.waterBatch / C.waterCycle) / (C.bakeryFlour / C.bakeryCycle)),
  woodcutterToBakeryCapacityRatio: r2((C.woodcutterFirewoodOut / C.woodcutterCycle) / (C.bakeryFuel / C.bakeryCycle)),
  bedsPerBakery: r2((C.bakeryFlour / C.bakeryCycle) / (C.farmYieldPerBed / yearSec)),
  currentBakeryTarget5Pop: Math.min(270, Math.max(C.bakeryMinTarget, Math.ceil(5 * C.bakeryPerPop))),
  // 水磨实测链外变量（r10-converge-value-report.md：126 口粮、319 总劳动秒）
  measuredWatermillLaborSecPerFood: r2(319 / 126),
  measuredWatermillBatchOutput: 126,
  measuredWatermillLaborSec: 319,
  // 实测协同数据（docs/bakery-mill-collab-report.md）
  collab: {
    A: { windowSec: 480, bread: 15, breadStockEnd: 0, targetStallSec: 440.8, noBreadStallSec: 298.25, flourEnd: 146.65, millBatches: 30, bakeryBatches: 5 },
    B: { windowSec: 240, bread: 12, breadStockEnd: 0, targetStallSec: 185.95, noBreadStallSec: 65, flourEnd: 104.05, millBatches: 20, bakeryBatches: 4 },
    C: { windowSec: 250, bread: 30, depletionSec: 72.1, afterSec: 177.9 },
  },
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ constants: C, derived, rows }, null, 2));
} else {
  console.log('=== 单位成本：100 原粮、满工具 η=1、仅工位劳动（不含走路与搬运）===');
  console.table(rows.map(r => ({
    路径: r.label, 产出可食: r.edible, 农田s: r.farmSec, 水磨s: r.millSec,
    面包s: r.bakerySec, 劈柴s: r.woodcutterSec, 工位总s: r.stationSec,
    's/可食': r.stationSecPerFood, 木柴: r.fuelFirewood, 木材: r.fuelWood,
    净增食: r.extraFood, '边际s/净增食': r.marginalStationSecPerExtraFood,
    '5人可吃年': r.stockYearsFor5Pop,
  })));
  console.log('\n=== 关键推导 ===');
  for (const [k, v] of Object.entries(derived)) {
    if (k === 'collab') continue;
    console.log(`${k}: ${v}`);
  }
  console.log('\n=== 实测引用 ===');
  console.log(`水磨短场景：${derived.measuredWatermillBatchOutput} 口粮 / ${derived.measuredWatermillLaborSec}s 总劳动 = ${derived.measuredWatermillLaborSecPerFood}s/口粮（含送料与成品搬运，不含农田）`);
  for (const [k, v] of Object.entries(derived.collab)) console.log(k, v);
}
