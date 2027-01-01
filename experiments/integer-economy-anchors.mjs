// Read-only comparison of the current food economy with the proposed integer coordinate system.
// Run from the repository root after `node build.mjs`:
//   node experiments/integer-economy-anchors.mjs
//   node experiments/integer-economy-anchors.mjs --compact
// This script changes no production source, runtime rules, save data, or golden.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { bootGame } from './game-api.mjs';

const source = name => fs.readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');
const numberFromSource = (name, re) => {
  const match = source(name).match(re);
  assert.ok(match, `${name} does not match ${re}`);
  return Number(match[1]);
};
const round = (value, digits = 3) => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};
const pct = value => round(value * 100, 2);
const jsonClone = value => JSON.parse(JSON.stringify(value));

const { sim } = bootGame(719);
const defs = sim.buildingDefs;
const calendar = sim.p2.farmCalendar;
const baseSec = calendar.baseSec;
const seasonLength = calendar.seasonLength;
const yearSec = seasonLength * 4;
const eta = numberFromSource('12-p2-tools.js', /const P2_NO_TOOL_MULT=([.\d]+);/);
const bareActionSec = baseSec / eta;
const population = sim.villagers.length;
const starterPlots = sim.buildings.filter(b => b.type === 'plot').length;

const GRAIN = {
  annualFoodPerPop: 8.01,
  rationRateOther: 0.018,
  rationRateWinter: 0.035,
};
// Read the live values rather than assuming the constants above.
const economySource = source('49-economy.js');
const liveAnnual = Number(economySource.match(/annualFoodPerPop:([.\d]+)/)[1]);
const liveOther = Number(economySource.match(/rationRateOther:([.\d]+)/)[1]);
const liveWinter = Number(economySource.match(/rationRateWinter:([.\d]+)/)[1]);
GRAIN.annualFoodPerPop = liveAnnual;
GRAIN.rationRateOther = liveOther;
GRAIN.rationRateWinter = liveWinter;

const barley = sim.cropDefinitions.barley;
const beans = sim.cropDefinitions.beans;
const gatherBatch = defs.gather.recipe.outputs.food;
const gatherJobSlots = defs.gather.jobs;
const fisherDef = defs.fisher;
const fisherBase = numberFromSource('14c-p2-fisher.js', /const FISHERY_BASE_YIELD=([.\d]+);/);
const fisherBonus = numberFromSource('14c-p2-fisher.js', /const FISHERY_WATER_BONUS=([.\d]+);/);
const fisherMinWater = numberFromSource('14c-p2-fisher.js', /const FISHERY_MIN_WATER=([.\d]+);/);
const fisherMax = numberFromSource('14c-p2-fisher.js', /const FISHERY_MAX_YIELD=([.\d]+);/);
const fisherMinYield = round(fisherBase + fisherBonus * fisherMinWater, 2);
const forage = jsonClone(sim.scenario.policies.forage);
const forestCells = new Set(
  sim.treeRecords
    .filter(t => !sim.removedTrees.has(t.id) && !sim.grid[t.cell].build && !sim.grid[t.cell].road)
    .map(t => t.cell),
).size;
const waterCells = sim.grid.filter(t => t.type === 'water').length;
const barleyCalendar = {
  maturityOffsetSec: calendar.maturityOffsetSec(barley, 2, seasonLength),
  harvestWindowSec: calendar.harvestWindowSec(barley, 2, seasonLength),
};
const beansCalendar = {
  maturityOffsetSec: calendar.maturityOffsetSec(beans, 2, seasonLength),
  harvestWindowSec: calendar.harvestWindowSec(beans, 2, seasonLength),
};
assert.ok(Number.isFinite(barleyCalendar.maturityOffsetSec));
assert.ok(Number.isFinite(barleyCalendar.harvestWindowSec));
assert.ok(Number.isFinite(beansCalendar.maturityOffsetSec));
assert.ok(Number.isFinite(beansCalendar.harvestWindowSec));
const initial = {
  population,
  starterPlots,
  food: sim.resources.food,
  wood: sim.resources.wood,
  firewood: sim.resources.firewood,
  stone: sim.resources.stone,
  tools: sim.resources.tools,
};

const runtimeFacts = {
  baseSec,
  noToolMultiplier: eta,
  bareActionSec: round(bareActionSec),
  fullActionSec: baseSec,
  seasonLength,
  yearSec,
  starterPlots,
  initialPopulation: population,
  initial,
  consumption: {
    nonWinterPerPopSec: liveOther,
    winterPerPopSec: liveWinter,
    perQuarter: [
      round(liveOther * seasonLength, 3),
      round(liveOther * seasonLength, 3),
      round(liveOther * seasonLength, 3),
      round(liveWinter * seasonLength, 3),
    ],
    annualPerPop: round(3 * liveOther * seasonLength + liveWinter * seasonLength, 3),
    annualConstant: liveAnnual,
  },
  crops: {
    barley: { yield: barley.yield, maturity: barley.maturity, growth: barley.growth, ...barleyCalendar },
    beans: { yield: beans.yield, maturity: beans.maturity, growth: beans.growth, ...beansCalendar },
  },
  gather: { batch: gatherBatch, jobs: gatherJobSlots, costWood: defs.gather.cost.wood },
  fisher: {
    batchMin: fisherMinYield,
    batchMax: fisherMax,
    jobs: fisherDef.jobs,
    costWood: fisherDef.cost.wood,
    waterMin: fisherMinWater,
  },
  forage,
  mapSeed719: { forestCells, waterCells },
};

function makeScenario(name, config) {
  const quarters = config.quarterFood;
  assert.equal(quarters.length, 4);
  const annual = quarters.reduce((a, b) => a + b, 0);
  const fieldYield = config.barleyYield;
  const farmBare = config.sowSecBare + config.harvestSecBare;
  const farmFull = config.sowSecFull + config.harvestSecFull;
  const gatherBare = config.gatherSecBare / config.gatherBatch;
  const gatherFull = config.gatherSecFull / config.gatherBatch;
  const farmBarePerFood = farmBare / fieldYield;
  const farmFullPerFood = farmFull / fieldYield;
  return {
    name,
    label: config.label,
    quarterFood: quarters,
    annualPerPop: annual,
    winterShare: round(quarters[3] / annual, 4),
    barleyYield: fieldYield,
    beansYield: config.beansYield,
    crops: {
      barley: {
        yield: fieldYield,
        maturityOffsetSec: barleyCalendar.maturityOffsetSec,
        harvestWindowSec: barleyCalendar.harvestWindowSec,
      },
      beans: {
        yield: config.beansYield,
        maturityOffsetSec: beansCalendar.maturityOffsetSec,
        harvestWindowSec: beansCalendar.harvestWindowSec,
      },
    },
    gather: {
      batch: config.gatherBatch,
      secBarePerBatch: config.gatherSecBare,
      secFullPerBatch: config.gatherSecFull,
      secBarePerFood: round(gatherBare),
      secFullPerFood: round(gatherFull),
    },
    farm: {
      sowSecBare: config.sowSecBare,
      harvestSecBare: config.harvestSecBare,
      sowSecFull: config.sowSecFull,
      harvestSecFull: config.harvestSecFull,
      secBarePerPlot: farmBare,
      secFullPerPlot: farmFull,
      secBarePerFood: round(farmBarePerFood),
      secFullPerFood: round(farmFullPerFood),
      laborAdvantageVsGatherBare: round(gatherBare / farmBarePerFood),
      laborAdvantageVsGatherFull: round(gatherFull / farmFullPerFood),
      springWindowSec: seasonLength,
      harvestWindowSec: barleyCalendar.harvestWindowSec,
      harvestWindowSource: 'runtime calendar.harvestWindowSec(barley, autumn)',
    },
    forest: {
      foodPerCellSeason: config.forestFoodPerCellSeason,
      foodPerCellYear: config.forestFoodPerCellSeason * 4,
      peoplePerCell: round(config.forestFoodPerCellSeason * 4 / annual),
    },
    water: config.waterFoodPerCellSeason == null ? null : {
      foodPerCellSeason: config.waterFoodPerCellSeason,
      foodPerCellYear: config.waterFoodPerCellSeason * 4,
      peoplePerCell: round(config.waterFoodPerCellSeason * 4 / annual),
    },
    fish: config.fish,
  };
}

const currentScenario = makeScenario('main-current', {
  label: '当前主线',
  quarterFood: [
    liveOther * seasonLength,
    liveOther * seasonLength,
    liveOther * seasonLength,
    liveWinter * seasonLength,
  ],
  barleyYield: barley.yield,
  beansYield: beans.yield,
  sowSecBare: bareActionSec,
  harvestSecBare: bareActionSec,
  sowSecFull: baseSec,
  harvestSecFull: baseSec,
  gatherBatch,
  gatherSecBare: bareActionSec,
  gatherSecFull: baseSec,
  forestFoodPerCellSeason: forage.perCellSeasonYield,
  waterFoodPerCellSeason: null,
  fish: {
    mode: 'water-cell-yield-range',
    batchMin: fisherMinYield,
    batchMax: fisherMax,
    secBarePerFoodMin: round(bareActionSec / fisherMax),
    secBarePerFoodMax: round(bareActionSec / fisherMinYield),
    secFullPerFoodMin: round(baseSec / fisherMax),
    secFullPerFoodMax: round(baseSec / fisherMinYield),
  },
});

const candidateConfig = {
  barleyYield: 8,
  beansYield: 5, // deliberately held at 5 until the bean/early-maturity tradeoff is decided
  sowSecBare: 20,
  harvestSecBare: 20,
  sowSecFull: 12, // proposed 10s bare -> 6s full is a 0.6 ratio; applied to the 20s sow phase
  harvestSecFull: 12,
  gatherBatch: 1,
  gatherSecBare: 10,
  gatherSecFull: 6,
  forestFoodPerCellSeason: 1,
  waterFoodPerCellSeason: 1,
  fish: {
    mode: 'batch-one-plus-cell-quota',
    batch: 1,
    secBarePerFood: 10,
    secFullPerFood: 6,
    quotaFoodPerCellSeason: 1,
    note: 'candidate changes the live 0.86-2.5 per-batch fishery formula into 1 food/action plus 1 food/cell/season',
  },
};
const flatScenario = makeScenario('candidate-flat-2', {
  ...candidateConfig,
  label: '整数坐标 · 每季 2 粮',
  quarterFood: [2, 2, 2, 2],
});
const winterScenario = makeScenario('candidate-winter-3', {
  ...candidateConfig,
  label: '整数坐标 · 1/2/2/3 粮',
  quarterFood: [1, 2, 2, 3],
});
const tenFoodScenario = makeScenario('candidate-flat-2-winter-4', {
  ...candidateConfig,
  label: '整数坐标 · 2/2/2/4 粮',
  quarterFood: [2, 2, 2, 4],
  barleyYield: 10,
  beansYield: 8,
});

assert.ok(Math.abs(runtimeFacts.consumption.annualPerPop - 8.01) < 1e-9);
assert.ok(Math.abs(currentScenario.annualPerPop - 8.01) < 1e-9);
assert.equal(flatScenario.annualPerPop, 8);
assert.equal(winterScenario.annualPerPop, 8);
assert.equal(tenFoodScenario.annualPerPop, 10);
assert.equal(winterScenario.winterShare, 0.375);
assert.equal(flatScenario.winterShare, 0.25);
assert.equal(tenFoodScenario.winterShare, 0.4);
assert.equal(flatScenario.farm.laborAdvantageVsGatherBare, 2);
assert.equal(flatScenario.farm.laborAdvantageVsGatherFull, 2);
assert.equal(tenFoodScenario.farm.laborAdvantageVsGatherBare, 2.5);
assert.equal(tenFoodScenario.farm.laborAdvantageVsGatherFull, 2.5);
assert.ok(Math.abs(currentScenario.farm.secBarePerFood - currentScenario.gather.secBarePerFood) < 1e-9);
assert.ok(Math.abs(currentScenario.farm.secFullPerFood - currentScenario.gather.secFullPerFood) < 1e-9);
assert.ok(Math.abs(currentScenario.farm.harvestWindowSec - barleyCalendar.harvestWindowSec) < 1e-9);

function populationRow(scenario, pop) {
  const demandAnnual = pop * scenario.annualPerPop;
  const plotsExact = demandAnnual / scenario.barleyYield;
  const plotsRequired = Math.ceil(plotsExact - 1e-9);
  const capacity = plotsRequired * scenario.barleyYield;
  const starterCapacity = starterPlots * scenario.barleyYield;
  const starterPeople = starterCapacity / scenario.annualPerPop;
  const farmLaborBare = plotsRequired * scenario.farm.secBarePerPlot;
  const farmLaborFull = plotsRequired * scenario.farm.secFullPerPlot;
  return {
    population: pop,
    annualDemand: round(demandAnnual),
    plotsExact: round(plotsExact),
    plotsRequired,
    capacityWithIntegerPlots: round(capacity),
    integerPlotSurplusPct: pct(capacity / demandAnnual - 1),
    plotsPerPerson: round(plotsExact / pop),
    peoplePerPlot: round(scenario.barleyYield / scenario.annualPerPop),
    starterCapacity: round(starterCapacity),
    starterPeopleFed: round(starterPeople),
    starterSurplusPct: pct(starterCapacity / demandAnnual - 1),
    farmLaborBareSecPerYearForVillage: round(farmLaborBare),
    farmLaborFullSecPerYearForVillage: round(farmLaborFull),
    farmLaborBarePctOfVillageYear: pct(farmLaborBare / (pop * yearSec)),
    farmLaborFullPctOfVillageYear: pct(farmLaborFull / (pop * yearSec)),
    farmLaborBasis: 'ceil(annualDemand / barleyYield) plots * per-plot sow+harvest seconds',
  };
}

function starterSweep(scenario, pop = population) {
  const demand = pop * scenario.annualPerPop;
  return [3, 5, 9].map(plots => ({
    starterPlots: plots,
    capacity: round(plots * scenario.barleyYield),
    peopleFed: round(plots * scenario.barleyYield / scenario.annualPerPop),
    marginVsFivePct: pct(plots * scenario.barleyYield / demand - 1),
    additionalPlotsForFive: Math.max(0, Math.ceil(demand / scenario.barleyYield - 1e-9) - plots),
  }));
}

function workersForWindow(plots, actionSec, windowSec) {
  if (!(windowSec > 0)) return null;
  const capacity = Math.floor(windowSec / actionSec + 1e-9);
  if (capacity <= 0) return null;
  return { maxPlotsPerWorker: capacity, workers: Math.ceil(plots / capacity) };
}

function seasonalLabor(scenario, pop) {
  const row = populationRow(scenario, pop);
  const plots = row.plotsRequired;
  const springWindow = scenario.farm.springWindowSec;
  const harvestWindow = scenario.farm.harvestWindowSec;
  const springBare = workersForWindow(plots, scenario.farm.sowSecBare, springWindow);
  const autumnBare = workersForWindow(plots, scenario.farm.harvestSecBare, harvestWindow);
  const springFull = workersForWindow(plots, scenario.farm.sowSecFull, springWindow);
  const autumnFull = workersForWindow(plots, scenario.farm.harvestSecFull, harvestWindow);
  return {
    population: pop,
    plotsRequired: plots,
    sowSecBare: round(scenario.farm.sowSecBare),
    harvestSecBare: round(scenario.farm.harvestSecBare),
    springWindowSec: springWindow,
    harvestWindowSec: harvestWindow,
    maxPlotsPerWorkerBareSpring: springBare?.maxPlotsPerWorker ?? 0,
    maxPlotsPerWorkerBareHarvest: autumnBare?.maxPlotsPerWorker ?? 0,
    springWorkersBare: springBare?.workers ?? null,
    autumnWorkersBare: autumnBare?.workers ?? null,
    springWorkersBarePctOfPop: springBare ? pct(springBare.workers / pop) : null,
    autumnWorkersBarePctOfPop: autumnBare ? pct(autumnBare.workers / pop) : null,
    maxPlotsPerWorkerFullSpring: springFull?.maxPlotsPerWorker ?? 0,
    maxPlotsPerWorkerFullHarvest: autumnFull?.maxPlotsPerWorker ?? 0,
    springWorkersFull: springFull?.workers ?? null,
    autumnWorkersFull: autumnFull?.workers ?? null,
    springWorkersFullPctOfPop: springFull ? pct(springFull.workers / pop) : null,
    autumnWorkersFullPctOfPop: autumnFull ? pct(autumnFull.workers / pop) : null,
  };
}

function cropHarvestRow(scenario, cropKey, pop) {
  const crop = scenario.crops[cropKey];
  const demand = pop * scenario.annualPerPop;
  const plotsRequired = Math.ceil(demand / crop.yield - 1e-9);
  const bare = workersForWindow(plotsRequired, scenario.farm.harvestSecBare, crop.harvestWindowSec);
  const full = workersForWindow(plotsRequired, scenario.farm.harvestSecFull, crop.harvestWindowSec);
  return {
    population: pop,
    crop: cropKey,
    yieldPerPlot: crop.yield,
    maturityOffsetSec: round(crop.maturityOffsetSec),
    harvestWindowSec: round(crop.harvestWindowSec),
    plotsRequired,
    autumnWorkersBare: bare?.workers ?? null,
    autumnWorkersFull: full?.workers ?? null,
  };
}

function lowFoodTable(scenario) {
  return [5, 20, 30, 100].map(pop => {
    const averageQuarter = scenario.annualPerPop / 4;
    const averageSeasons = 20 / (pop * averageQuarter);
    const winterSeasons = 20 / (pop * scenario.quarterFood[3]);
    return {
      population: pop,
      averageQuarterSeasonsCoveredBy20: round(averageSeasons, 3),
      winterQuarterSeasonsCoveredBy20: round(winterSeasons, 3),
      secondsAtAverageQuarterRate: Math.round(averageSeasons * seasonLength),
    };
  });
}

function coverageFromStock(scenario, pop, stock, startSeason = 0) {
  let foodLeft = stock;
  let covered = 0;
  let endedInSeason = null;
  const maxSeasons = 200;
  for (let i = 0; i < maxSeasons; i++) {
    const season = (startSeason + i) % 4;
    const need = pop * scenario.quarterFood[season];
    assert.ok(need > 0);
    if (foodLeft >= need - 1e-9) {
      foodLeft -= need;
      covered += 1;
    } else {
      covered += foodLeft / need;
      endedInSeason = season;
      foodLeft = 0;
      break;
    }
  }
  return {
    seasons: round(covered, 3),
    fullYears: round(covered / 4, 2),
    endedInSeason,
    foodLeft: round(foodLeft),
  };
}

function hudCoverageTable(scenario, stock, populations, startSeason = 0) {
  return populations.map(pop => {
    const coverage = coverageFromStock(scenario, pop, stock, startSeason);
    const worstQuarter = pop * Math.max(...scenario.quarterFood);
    return {
      population: pop,
      stock,
      startSeason: ['spring', 'summer', 'autumn', 'winter'][startSeason],
      seasonsCovered: coverage.seasons,
      yearsCovered: coverage.fullYears,
      endedInSeason: coverage.endedInSeason == null ? null : ['spring', 'summer', 'autumn', 'winter'][coverage.endedInSeason],
      conservativeWorstSeasonCoverageSeasons: round(stock / worstQuarter, 3),
    };
  });
}

const populations = [5, 20, 30, 100];
const scenarios = [currentScenario, flatScenario, winterScenario, tenFoodScenario];
const populationTables = Object.fromEntries(scenarios.map(s => [
  s.name,
  populations.map(pop => populationRow(s, pop)),
]));

const seasonalTables = Object.fromEntries(scenarios.map(s => [
  s.name,
  populations.map(pop => seasonalLabor(s, pop)),
]));

const cropHarvestTables = Object.fromEntries(scenarios.map(s => [
  s.name,
  populations.map(pop => ({
    population: pop,
    barley: cropHarvestRow(s, 'barley', pop),
    beans: cropHarvestRow(s, 'beans', pop),
  })),
]));

const landTable = populations.map(pop => ({
  population: pop,
  currentFieldCellsRequired: populationRow(currentScenario, pop).plotsRequired,
  candidate8FieldCellsRequired: populationRow(flatScenario, pop).plotsRequired,
  candidate10FieldCellsRequired: populationRow(tenFoodScenario, pop).plotsRequired,
  candidate8ForestCellsForAllFood: Math.ceil(pop * flatScenario.annualPerPop / flatScenario.forest.foodPerCellYear - 1e-9),
  candidate8WaterCellsForAllFood: Math.ceil(pop * flatScenario.annualPerPop / flatScenario.water.foodPerCellYear - 1e-9),
  candidate10ForestCellsForAllFood: Math.ceil(pop * tenFoodScenario.annualPerPop / tenFoodScenario.forest.foodPerCellYear - 1e-9),
  candidate10WaterCellsForAllFood: Math.ceil(pop * tenFoodScenario.annualPerPop / tenFoodScenario.water.foodPerCellYear - 1e-9),
}));

// Unit-cost coupling is a warning, not a proposed final price list.
// Existing wood yield is oak 4 / pine 5 per cut; use the simple average 4.5 for this comparison.
const oldWoodPerTree = 4.5;
const oldTreeCycleBare = bareActionSec + baseSec; // cut bare + current 6s planting action
const oldWoodSecBare = oldTreeCycleBare / oldWoodPerTree;
const candidateTreeCycleBare = 10 + 6;
const candidateWoodSecBare = candidateTreeCycleBare / 1;
const oldStoneSecBare = 24 / 5; // current surface rock cell batches 5 stone in one 24s bare job
const candidateStoneSecBare = 10; // proposed one stone-producing rock action
const unitCoupling = {
  wood: {
    oldAverageWoodPerTree: oldWoodPerTree,
    oldTreeCycleBareSec: round(oldTreeCycleBare),
    oldSecPerWoodBare: round(oldWoodSecBare),
    candidateWoodPerTree: 1,
    candidateTreeCycleBareSec: candidateTreeCycleBare,
    candidateSecPerWoodBare: candidateWoodSecBare,
    relativeLaborCost: round(candidateWoodSecBare / oldWoodSecBare),
    roughPriceScaleToPreserveLabor: round(oldWoodSecBare / candidateWoodSecBare),
    note: 'same-number prices are not neutral: old costs/initial wood must be re-anchored or the tree-unit change multiplies their labor cost',
  },
  stone: {
    oldStonePerCellBatch: 5,
    oldSecPerStoneBare: round(oldStoneSecBare),
    candidateSecPerStoneBare: candidateStoneSecBare,
    relativeLaborCost: round(candidateStoneSecBare / oldStoneSecBare),
    roughPriceScaleToPreserveLabor: round(oldStoneSecBare / candidateStoneSecBare),
  },
};

assert.equal(flatScenario.forest.foodPerCellYear, 4);
assert.equal(flatScenario.forest.peoplePerCell, 0.5);
assert.equal(populationRow(flatScenario, 5).plotsRequired, 5);
assert.equal(populationRow(flatScenario, 5).starterSurplusPct, 80);
assert.equal(populationRow(currentScenario, 5).farmLaborBareSecPerYearForVillage, round(7 * bareActionSec * 2));
assert.equal(seasonalLabor(flatScenario, 5).springWorkersBare, 2);
assert.equal(seasonalLabor(flatScenario, 20).springWorkersBare, 5);
assert.equal(seasonalLabor(flatScenario, 30).springWorkersBare, 8);
assert.equal(seasonalLabor(flatScenario, 5).springWorkersFull, 1);
assert.equal(seasonalLabor(flatScenario, 20).springWorkersFull, 3);
assert.equal(seasonalLabor(flatScenario, 30).springWorkersFull, 5);
assert.equal(seasonalLabor(tenFoodScenario, 5).plotsRequired, 5);
assert.equal(seasonalLabor(tenFoodScenario, 20).plotsRequired, 20);
assert.equal(seasonalLabor(tenFoodScenario, 30).plotsRequired, 30);
assert.equal(seasonalLabor(tenFoodScenario, 100).plotsRequired, 100);
assert.equal(seasonalLabor(tenFoodScenario, 100).autumnWorkersBare, 25);
assert.equal(seasonalLabor(tenFoodScenario, 100).autumnWorkersFull, 15);
assert.equal(seasonalLabor(tenFoodScenario, 5).harvestWindowSec, barleyCalendar.harvestWindowSec);
assert.equal(cropHarvestRow(tenFoodScenario, 'barley', 5).harvestWindowSec, round(barleyCalendar.harvestWindowSec));
assert.equal(cropHarvestRow(tenFoodScenario, 'beans', 5).harvestWindowSec, round(beansCalendar.harvestWindowSec));
assert.equal(lowFoodTable(flatScenario).find(x => x.population === 5).averageQuarterSeasonsCoveredBy20, 2);
assert.equal(lowFoodTable(flatScenario).find(x => x.population === 100).averageQuarterSeasonsCoveredBy20, 0.1);
assert.equal(lowFoodTable(tenFoodScenario).find(x => x.population === 5).averageQuarterSeasonsCoveredBy20, 1.6);
assert.equal(lowFoodTable(tenFoodScenario).find(x => x.population === 5).winterQuarterSeasonsCoveredBy20, 1);
assert.ok(lowFoodTable(currentScenario).find(x => x.population === 5).winterQuarterSeasonsCoveredBy20 < 1.3);
assert.ok(landTable.find(x => x.population === 30).candidate8WaterCellsForAllFood > waterCells);
assert.ok(landTable.find(x => x.population === 30).candidate8ForestCellsForAllFood < forestCells);
assert.equal(landTable.find(x => x.population === 30).candidate10FieldCellsRequired, 30);
assert.equal(landTable.find(x => x.population === 30).candidate10WaterCellsForAllFood, 75);
assert.equal(coverageFromStock(tenFoodScenario, 5, 86, 0).seasons, 7.3);
assert.equal(coverageFromStock(tenFoodScenario, 20, 86, 0).seasons, 2.15);

const report = {
  kind: 'design-experiment-not-golden',
  source: {
    head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).trim(),
    sourceTree: execFileSync('git', ['rev-parse', 'HEAD:src'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).trim(),
  },
  runtimeFacts,
  scenarios: Object.fromEntries(scenarios.map(s => [s.name, s])),
  populationTables,
  starterSweep: Object.fromEntries(scenarios.map(s => [s.name, starterSweep(s, population)])),
  seasonalLabor: seasonalTables,
  cropHarvest: cropHarvestTables,
  landTable,
  mapAvailability: {
    seed: 719,
    forestCells,
    waterCells,
    note: 'raw 22x22 map cell counts only; not adjusted for building footprints, radius 4.5, overlapping fishery claims, travel, or locked water corners',
  },
  lowFood20: Object.fromEntries(scenarios.map(s => [s.name, lowFoodTable(s)])),
  hudSurvival: {
    formula: 'phase-aware continuous quarters from a fixed stock, starting in spring; no per-tick rounding; also shows conservative stock / (pop * largest quarterly ration)',
    startingStock: initial.food,
    byScenario: Object.fromEntries(scenarios.map(s => [s.name, hudCoverageTable(s, initial.food, populations, 0)])),
    byStockExample: {
      note: 'same 5-pop village at illustrative stocks; starting stock itself is a separate difficulty variable',
      rows: [20, 40, 80, 86, 120].map(stock => ({
        stock,
        current: coverageFromStock(currentScenario, 5, stock, 0).seasons,
        candidate8Flat: coverageFromStock(flatScenario, 5, stock, 0).seasons,
        candidate10: coverageFromStock(tenFoodScenario, 5, stock, 0).seasons,
      })),
    },
  },
  unitCoupling,
  limitations: [
    'analytical steady-state model plus assertions; no production source, map, initial resources, or golden changed',
    'farm/fisher/gather labor is direct station work only; excludes walking, hauling, mood, tool production, tool wear, and frost/season miss',
    'field labor uses ceil(annualDemand / barleyYield) integer plots; unlike a pure per-food multiplication this reflects small-settlement rounding',
    'maturity offset and autumn harvest window come from runtime calendar.maturityOffsetSec/harvestWindowSec for each crop; in the current crop curves both barley and beans are mature by autumn start and have a 90s window, so wiring the real functions does not change today’s number but will if maturity/growth curves change',
    'candidate fishing requires a new per-cell quota/claim rule; current main fishery is 0.86-2.5 protein per batch and cannot be obtained by only changing the recipe output',
    'candidate A/B beans stay at 5; candidate C sets beans to 8; early maturity may still justify choosing beans over barley, but this was not balanced here',
    'candidate quarter consumption is a rate policy, not a per-tick discrete meal; continuous integration remains unchanged',
    'prices, starting wood, stock capacity, trade quotes, arrival costs and raid losses are not frozen by this experiment',
  ],
};

if (process.argv.includes('--compact')) {
  const compact = {
    runtimeFacts,
    scenarios: report.scenarios,
    populationTables: report.populationTables,
    starterSweep: report.starterSweep,
    seasonalLabor: report.seasonalLabor,
    cropHarvest: report.cropHarvest,
    landTable: report.landTable,
    lowFood20: report.lowFood20,
    hudSurvival: report.hudSurvival,
    unitCoupling: report.unitCoupling,
  };
  console.log(JSON.stringify(compact, null, 2));
} else {
  console.log(JSON.stringify(report, null, 2));
}
