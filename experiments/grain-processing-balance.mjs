// Grain-processing chain balance experiment (grain -> flour -> bread + firewood).
// Design model only: reads live full-tool runtime facts, changes no production source,
// writes no save and does not record a golden. Run after `node build.mjs`:
//   node experiments/grain-processing-balance.mjs
//   node experiments/grain-processing-balance.mjs --json
// Sibling economies can be plugged in as ratios:
//   node experiments/grain-processing-balance.mjs --agri-sec=2 --grain-per-cell=6
//   node experiments/grain-processing-balance.mjs --wood-sec=9.23 --wood-land=0.5
// where --agri-sec = annual farm labor seconds / annual net grain,
// --grain-per-cell = annual net grain / occupied farm cells,
// --wood-sec = annual forestry labor seconds / annual net usable wood (default 0: excluded),
// --wood-land = occupied forestry cells / annual net usable wood (default 0: excluded).
import assert from 'node:assert/strict';
import { bootGame } from './game-api.mjs';

function parseArgs(argv) {
  const out = { json: false, agriSecPerGrain: null, grainPerCellYear: null, yearSeconds: null, foodPerPerson: null, woodSecPerWood: 0, woodLandPerWood: 0 };
  for (const a of argv) {
    if (a === '--json') out.json = true;
    else if (a.startsWith('--agri-sec=')) out.agriSecPerGrain = Number(a.slice(11));
    else if (a.startsWith('--grain-per-cell=')) out.grainPerCellYear = Number(a.slice(17));
    else if (a.startsWith('--year=')) out.yearSeconds = Number(a.slice(7));
    else if (a.startsWith('--food-per-person=')) out.foodPerPerson = Number(a.slice(18));
    else if (a.startsWith('--wood-sec=')) out.woodSecPerWood = Number(a.slice(11));
    else if (a.startsWith('--wood-land=')) out.woodLandPerWood = Number(a.slice(12));
    else throw Error('unknown argument: ' + a);
  }
  for (const [k, v] of Object.entries(out)) {
    if (k === 'json' || v === null) continue;
    if (k === 'woodSecPerWood' || k === 'woodLandPerWood') {
      if (!(Number.isFinite(v) && v >= 0)) throw Error('invalid non-negative number for ' + k + ': ' + v);
    } else if (!(Number.isFinite(v) && v > 0)) throw Error('invalid positive number for ' + k + ': ' + v);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const { sim } = bootGame(37, { tutorial: false });
const defs = sim.buildingDefs;
const gp = sim.GRAIN_PROCESS;
const cal = sim.p2.farmCalendar;
const cropYield = Number(sim.cropDefinitions?.barley?.yield) || 6;
const farmActionSec = Number(cal?.actionSec) || 6;
const yearSeconds = args.yearSeconds ?? (Number(gp?.yearSeconds) || 360);
const foodPerPerson = args.foodPerPerson ?? (Number(gp?.annualFoodPerPop) || 8.01);
// Full-tool default: two farm actions (sow + harvest) per barley plot-year.
const agriSecPerGrain = args.agriSecPerGrain ?? (2 * farmActionSec / cropYield);
const grainPerCellYear = args.grainPerCellYear ?? cropYield;
const woodcutterCycleSec = 6; // full-tool work interval, matching 12-p2-tools / 45-villager-ai
const liveBakery = defs.bakery.recipe;
const liveWood = defs.woodcutter.recipe;

const oldMill = { batchGrain: 6, flourOut: 6, cycleSec: 5, jobsPerBuilding: 1, footprint: 4 };
const oldBakery = {
  flourIn: liveBakery.inputs.flour,
  firewoodIn: liveBakery.inputs.firewood,
  breadOut: liveBakery.outputs.bread,
  cycleSec: 6,
  jobsPerBuilding: 1,
  footprint: 9,
};
const oldWoodcutter = {
  woodIn: liveWood.inputs.wood,
  firewoodOut: liveWood.outputs.firewood,
  cycleSec: woodcutterCycleSec,
  jobsPerBuilding: 1,
  footprint: 4,
};
const woodcutter = {
  woodIn: liveWood.inputs.wood,
  firewoodOut: liveWood.outputs.firewood,
  cycleSec: woodcutterCycleSec,
  jobsPerBuilding: 1,
  footprint: 4,
};
const liveMill = {
  batchGrain: gp?.waterBatch ?? 6,
  flourOut: defs.mill.recipe.outputs.flour,
  cycleSec: gp?.waterCycle ?? 44.94382022471909,
  jobsPerBuilding: defs.mill.jobs,
  footprint: defs.mill.w * defs.mill.d,
};

const scenarios = [
  {
    id: 'main-old-1.5x',
    label: '正式主线旧配方：水磨5秒/1岗 + 面包房2粉→3包/6秒',
    mill: oldMill,
    bakery: oldBakery,
    woodcutter: oldWoodcutter,
  },
  {
    id: 'branch-anchor6-1.5x',
    label: '设计分支候选：水磨按6人/岗锚定（液面参数）+ 旧面包房',
    mill: liveMill,
    bakery: oldBakery,
    woodcutter,
  },
  {
    id: 'theory-2x-24s',
    label: '理论候选：水磨6粮/3秒 + 面包房3粉→6包/3秒 + 每6粮2柴',
    mill: { batchGrain: 6, flourOut: 6, cycleSec: 3, jobsPerBuilding: 1, footprint: 4 },
    bakery: { flourIn: 3, firewoodIn: 1, breadOut: 6, cycleSec: 3, jobsPerBuilding: 1, footprint: 9 },
    woodcutter,
  },
];

function analyze(s) {
  const N = 6; // normalize to one six-grain watermill charge
  const millBatches = N / s.mill.batchGrain;
  const flour = millBatches * s.mill.flourOut;
  const millLabor = millBatches * s.mill.cycleSec;
  const bakeryBatches = flour / s.bakery.flourIn;
  const bakeryLabor = bakeryBatches * s.bakery.cycleSec;
  const bread = bakeryBatches * s.bakery.breadOut;
  const fuel = bakeryBatches * s.bakery.firewoodIn;
  const woodBatches = fuel / s.woodcutter.firewoodOut;
  const rodWood = woodBatches * s.woodcutter.woodIn;
  const fuelLabor = woodBatches * s.woodcutter.cycleSec;
  const woodHarvestLabor = rodWood * args.woodSecPerWood;
  const farmLabor = N * agriSecPerGrain;
  const processingLabor = millLabor + bakeryLabor + fuelLabor;
  const totalLabor = farmLabor + processingLabor + woodHarvestLabor;
  const netAdded = bread - N;

  // Annual full-time reference: one full-time bakery job-year.
  const bakeryBatchesYear = yearSeconds / s.bakery.cycleSec;
  const breadYear = bakeryBatchesYear * s.bakery.breadOut;
  const flourYear = bakeryBatchesYear * s.bakery.flourIn;
  const grainYear = flourYear * (N / flour);
  const farmCells = grainYear / grainPerCellYear;
  const millLaborYear = (grainYear / s.mill.batchGrain) * s.mill.cycleSec;
  const millJobsYear = millLaborYear / yearSeconds;
  const millBuildingsYear = millJobsYear / s.mill.jobsPerBuilding;
  const millCells = millBuildingsYear * s.mill.footprint;
  const bakeryCells = s.bakery.footprint;
  const processingCells = millCells + bakeryCells;
  const woodYear = (grainYear / s.mill.batchGrain) * (s.mill.flourOut / s.bakery.flourIn) * s.bakery.firewoodIn / s.woodcutter.firewoodOut * s.woodcutter.woodIn;
  const forestCells = woodYear * args.woodLandPerWood;
  const totalLand = farmCells + processingCells + forestCells;
  const netYear = breadYear - grainYear;
  const landPerFinal = totalLand / breadYear;
  const directLandPerFood = 1 / grainPerCellYear;

  return {
    id: s.id,
    label: s.label,
    conversionMultiplier: bread / N,
    rawGrainPerBatch: N,
    finalBreadPerBatch: bread,
    netAddedFoodPerBatch: netAdded,
    farmSecPerBatch: farmLabor,
    millSecPerBatch: millLabor,
    bakerySecPerBatch: bakeryLabor,
    fuelSecPerBatch: fuelLabor,
    woodHarvestSecPerBatch: woodHarvestLabor,
    processingSecPerBatch: processingLabor,
    totalSecPerBatch: totalLabor,
    secondsPerFinalFood: totalLabor / bread,
    relativeLaborToDirectAgri: (totalLabor / bread) / agriSecPerGrain,
    breakEvenConversionMultiplier: totalLabor / (N * agriSecPerGrain),
    processingSecPerNetAddedFood: netAdded > 0 ? processingLabor / netAdded : null,
    annualReference: {
      bakeryJobSeconds: yearSeconds,
      breadPerYear: breadYear,
      grainPerYear: grainYear,
      netAddedFoodPerYear: netYear,
      farmCells,
      millJobsFullTime: millJobsYear,
      millBuildingsFullTime: millBuildingsYear,
      millCells,
      bakeryCells,
      processingCells,
      forestCells,
      totalCells: totalLand,
      landPerFinalFood: landPerFinal,
      directAgriLandPerFood: directLandPerFood,
      landRatioVsDirectAgri: landPerFinal / directLandPerFood,
      landSavedPct: 1 - landPerFinal / directLandPerFood,
      processingCellsPerNetAddedFood: netYear > 0 ? processingCells / netYear : null,
      netPeoplePerYear: netYear / foodPerPerson,
      grossPeoplePerYear: breadYear / foodPerPerson,
    },
  };
}

const rows = scenarios.map(analyze);

// Conversion sweep using main-old processing labor (watermill 5s + bakery 18s + fuel 4.5s per six grain).
// Only the bakery's bread output per batch changes; cycle, fuel, mill and farm labor stay fixed.
const sweepRatios = [1.5, 2, 2.5, 3, 3.292, 4];
const sweep = sweepRatios.map(r => {
  const s = {
    ...scenarios[0],
    id: 'conversion-sweep-' + r + 'x',
    bakery: { ...oldBakery, breadOut: 2 * r }, // 3 batches per 6 flour -> 6r final bread
  };
  const a = analyze(s);
  return {
    conversionMultiplier: r,
    finalBreadPerBatch: a.finalBreadPerBatch,
    netAddedFoodPerBatch: a.netAddedFoodPerBatch,
    secondsPerFinalFood: a.secondsPerFinalFood,
    relativeLaborToDirectAgri: a.relativeLaborToDirectAgri,
    landRatioVsDirectAgri: a.annualReference.landRatioVsDirectAgri,
    landSavedPct: a.annualReference.landSavedPct,
  };
});

// Internal invariants: these pin the experiment's arithmetic, not production balance.
for (const r of rows) {
  assert.ok(Math.abs(r.secondsPerFinalFood - r.totalSecPerBatch / r.finalBreadPerBatch) < 1e-9);
  assert.ok(Math.abs(r.breakEvenConversionMultiplier - r.totalSecPerBatch / (r.rawGrainPerBatch * agriSecPerGrain)) < 1e-9);
}
assert.ok(sweep.every((r, i) => i === 0 || r.secondsPerFinalFood < sweep[i - 1].secondsPerFinalFood));
const defaultInputs = Math.abs(agriSecPerGrain - 2) < 1e-12 && grainPerCellYear === 6 && args.woodSecPerWood === 0 && args.woodLandPerWood === 0;
if (defaultInputs) {
  // Confirms reproduction of the published main-old baseline and the user's 24s/12-bread theory probe.
  assert.ok(Math.abs(rows[0].totalSecPerBatch - 39.5) < 1e-9);
  assert.ok(Math.abs(rows[0].secondsPerFinalFood - 39.5 / 9) < 1e-9);
  assert.ok(Math.abs(rows[0].breakEvenConversionMultiplier - 39.5 / 12) < 1e-9);
  assert.ok(Math.abs(rows[0].annualReference.landRatioVsDirectAgri - 1.0037) < 0.002);
  const cand = rows.find(r => r.id === 'theory-2x-24s');
  assert.ok(Math.abs(cand.totalSecPerBatch - 24) < 1e-9);
  assert.ok(Math.abs(cand.finalBreadPerBatch - 12) < 1e-9);
  assert.ok(Math.abs(cand.secondsPerFinalFood - 2) < 1e-9);
  assert.ok(Math.abs(cand.breakEvenConversionMultiplier - 2) < 1e-9);
}

const source = sim.p2?.runtimeSnapshot ? { worldSeed: 37, branch: 'design/productivity-stages' } : { worldSeed: 37 };
const model = {
  kind: 'grain-processing-balance-experiment-not-golden',
  scope: 'full-tool station labor, excluding hauling, walking, tools/wear, building construction and wood harvest; annual land includes farm + watermill + bakery, excludes woodcutter/forester land unless noted',
  inputs: {
    agriSecPerGrain,
    grainPerCellYear,
    yearSeconds,
    foodPerPerson,
    farmActionSec,
    cropYield,
    woodcutterCycleSec,
    woodSecPerWood: args.woodSecPerWood,
    woodLandPerWood: args.woodLandPerWood,
    liveMillCycleSec: liveMill.cycleSec,
    liveMillJobs: liveMill.jobsPerBuilding,
    liveBakeryRecipe: liveBakery,
    liveWoodRecipe: liveWood,
    source,
  },
  siblingRatioContract: {
    agriSecPerGrain: 'annual farm labor seconds / annual net grain',
    grainPerCellYear: 'annual net grain / occupied farm cells',
    woodSecPerWood: 'annual forestry labor seconds / annual net usable wood (optional; default 0 excludes logging labor)',
    woodLandPerWood: 'occupied forestry cells / annual net usable wood (optional; default 0 excludes forest land)',
    normalizedOutputs: ['relativeLaborToDirectAgri', 'breakEvenConversionMultiplier', 'annualReference.landRatioVsDirectAgri', 'processingSecPerNetAddedFood'],
  },
  rows,
  conversionSweep: sweep,
  limitations: [
    'All numbers are full-tool station labor; real transport, walking, season windows, tool replacement, building construction and wolf/consumption effects are not included.',
    'The theory candidate changes mill cycle, bakery recipe/cycle and fuel intensity together; it is a design probe, not a production patch.',
    'Land accounting uses current barley yield per cell-year and counts farm + mill + bakery footprint; fuel-chain footprint and logging labor are excluded by default (pass --wood-sec/--wood-land to include sibling forestry ratios).',
    'The branch anchor6 row reads the live design branch GRAIN_PROCESS; main-old and theory rows are reference scenarios, not runtime state.',
  ],
};

const f = n => n === null || !Number.isFinite(n) ? '-' : n.toFixed(3);
const pct = n => (n * 100).toFixed(1) + '%';

if (args.json) {
  console.log(JSON.stringify(model, null, 2));
} else {
  console.log(`inputs: agri=${f(agriSecPerGrain)}s/grain, grain/cell-year=${f(grainPerCellYear)}, year=${yearSeconds}s, food/person=${f(foodPerPerson)}`);
  console.log('\nSCENARIOS (per 6 raw grain, full tool)');
  console.log('id\tconv\tbread\tnet\tfarm\tmill\tbakery\tfuel\twood\ttotal\ts/final\trelAgri\tbreakEven\ts/netAdded');
  for (const r of rows) {
    console.log([r.id, f(r.conversionMultiplier) + 'x', f(r.finalBreadPerBatch), f(r.netAddedFoodPerBatch), f(r.farmSecPerBatch), f(r.millSecPerBatch), f(r.bakerySecPerBatch), f(r.fuelSecPerBatch), f(r.woodHarvestSecPerBatch), f(r.totalSecPerBatch), f(r.secondsPerFinalFood), f(r.relativeLaborToDirectAgri) + 'x', f(r.breakEvenConversionMultiplier) + 'x', f(r.processingSecPerNetAddedFood)].join('\t'));
  }
  console.log('\nANNUAL LAND (one full-time bakery job-year; farm + mill + bakery)');
  console.log('id\tbread/y\tgrain/y\tnet/y\tfarmCells\tmillJobs\tmillCells\tprocCells\tforestCells\ttotalCells\tland/final\tvsDirect\tlandSaved');
  for (const r of rows) {
    const a = r.annualReference;
    console.log([r.id, f(a.breadPerYear), f(a.grainPerYear), f(a.netAddedFoodPerYear), f(a.farmCells), f(a.millJobsFullTime), f(a.millCells), f(a.processingCells), f(a.forestCells), f(a.totalCells), f(a.landPerFinalFood), f(a.landRatioVsDirectAgri) + 'x', pct(a.landSavedPct)].join('\t'));
  }
  console.log('\nCONVERSION SWEEP (main-old processing labor fixed: 39.5s per 6 grain incl. farm)');
  console.log('conv\tbread\tnet\ts/final\trelAgri\tlandRatio\tlandSaved');
  for (const r of sweep) {
    console.log([f(r.conversionMultiplier) + 'x', f(r.finalBreadPerBatch), f(r.netAddedFoodPerBatch), f(r.secondsPerFinalFood), f(r.relativeLaborToDirectAgri) + 'x', f(r.landRatioVsDirectAgri) + 'x', pct(r.landSavedPct)].join('\t'));
  }
  console.log('\nJSON');
  console.log(JSON.stringify(model));
}
