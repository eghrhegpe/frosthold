// Single test-side contract for player-facing balance values. Mechanism tests import
// these expected inputs instead of scattering tuning numbers across suites. The
// assertions below pin production state to this contract; updating a balance value
// should only require changing production config and this file.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { bootGame } from '../experiments/game-api.mjs';

const deepFreeze = value => {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
};

export const BALANCE = deepFreeze({
  workInterval: 6,
  toolWearLimit: 40,
  toolCapFloor: 30,
  gatherYield: 3,
  forage: { perTreeSeasonYield: .75, perCellSeasonYield: 2 },
  storage: { depot: 270, granary: 120, barn: 30 },
  beds: {
    hall: 5,
    house: 3,
    stone: 5,
    dorm: 4,
  },
  recipes: {
    gather: { outputs: { food: 3 } },
    mine: { outputs: { ore: 1 } },
    woodcutter: { inputs: { wood: 2 }, outputs: { firewood: 4 } },
    blacksmith: { inputs: { ore: 2, wood: 1 }, outputs: { tools: 1 } },
    mill: { inputs: { grain: 6 }, outputs: { flour: 6 } },
    lumber: { outputs: { wood: 2 } },
    stonePit: { outputs: { stone: 1 } },
    hunter: { outputs: { food: 2.5, leather: 1 } },
    tailor: { inputs: { leather: 2 }, outputs: { clothes: 1 } },
    bakery: { inputs: { flour: 2, firewood: 1 }, outputs: { bread: 3 } },
  },
  buffers: {
    mill: { key: 'grain', batch: 6, capacity: 12, outputWait: 2, fuel: null },
    bakery: { key: 'flour', batch: 2, capacity: 8, outputWait: 2, fuel: { key: 'firewood', batch: 2, capacity: 4, need: 1 } },
    blacksmith: { key: 'ore', batch: 2, capacity: 8, outputWait: 2, fuel: { key: 'wood', batch: 2, capacity: 2, need: 1 } },
    tailor: { key: 'leather', batch: 2, capacity: 4, outputWait: 2, fuel: null },
    woodcutter: { key: 'wood', batch: 2, capacity: 6, outputWait: 2, fuel: null },
    gather: { key: null, batch: null, capacity: null, outputWait: 2, fuel: null },
    hunter: { key: null, batch: null, capacity: null, outputWait: 2, fuel: null },
    mine: { key: null, batch: null, capacity: null, outputWait: 2, fuel: null },
    stonePit: { key: null, batch: null, capacity: null, outputWait: 2, fuel: null },
  },
});

// Mechanism constants are intentionally separate from balance values: changing these
// changes a rule, not a tuning number.
export const TOOL_RULE = deepFreeze({
  noToolMult: 0.65,
  fullSpan: 0.35,
  serviceTypes: ['school', 'market', 'tradingPost'],
});

function normalizedBuffer(spec = {}) {
  const fuel = spec.fuel ? {
    key: spec.fuel.key,
    batch: spec.fuel.batch,
    capacity: spec.fuel.capacity,
    need: spec.fuel.need,
  } : null;
  return {
    key: spec.key ?? null,
    batch: spec.batch ?? null,
    capacity: spec.capacity ?? null,
    outputWait: spec.outputWait ?? null,
    fuel,
  };
}

export function verifyBalanceContracts() {
  let passed = 0, failed = 0;
  const check = (name, fn) => {
    try { fn(); passed++; console.log('PASS ' + name); }
    catch (error) { failed++; console.error('FAIL ' + name, error.stack); }
  };
  const fresh = () => bootGame(37, { tutorial: false }).sim;

  check('B1 every recipe-bearing building is covered by balance contract', () => {
    const sim = fresh();
    const recipeDefs = Object.fromEntries(Object.entries(sim.buildingDefs).filter(([, d]) => d.recipe));
    assert.deepEqual(Object.keys(recipeDefs).sort(), Object.keys(BALANCE.recipes).sort(),
      'new recipe building must be added to BALANCE.recipes');
    for (const type of Object.keys(recipeDefs)) {
      const actual = JSON.parse(JSON.stringify(recipeDefs[type].recipe));
      assert.deepEqual(actual, BALANCE.recipes[type], type);
    }
    assert.equal(sim.buildingDefs.gather.recipe.outputs.food, BALANCE.gatherYield);
  });
  check('B2 base work interval matches balance contract', () => {
    const sim = fresh();
    assert.equal(sim.p2.workInterval(sim.villagers[0]), BALANCE.workInterval);
  });
  check('B3 tool cap floor applies with no tool-using posts', () => {
    const sim = fresh();
    for (const building of sim.buildings) building.active = false;
    assert.equal(sim.p2.tools.posts(), 0);
    assert.equal(sim.p2.tools.cap(), BALANCE.toolCapFloor);
  });
  check('B4 tool wear limit spends exactly one tool at the threshold', () => {
    const sim = fresh();
    sim.resources.tools = 1;
    sim.resources.toolWear = BALANCE.toolWearLimit - 2;
    sim.p2.afterCycle(null, null, 1);
    assert.equal(sim.resources.tools, 1);
    assert.equal(sim.resources.toolWear, BALANCE.toolWearLimit - 1);
    sim.p2.afterCycle(null, null, 1);
    assert.equal(sim.resources.tools, 0);
    assert.equal(sim.resources.toolWear, 0);
  });
  check('B5 zero tools preserve historical wear remainder without negative stock', () => {
    const sim = fresh();
    sim.resources.tools = 0;
    sim.resources.toolWear = BALANCE.toolWearLimit - 1;
    sim.p2.afterCycle(null, null, 1);
    assert.equal(sim.resources.tools, 0);
    assert.equal(sim.resources.toolWear, BALANCE.toolWearLimit - 1);
  });
  check('B6 building buffer table matches balance contract', () => {
    const sim = fresh();
    const table = sim.p2.buildingBuffers;
    assert.deepEqual(Object.keys(table).sort(), Object.keys(BALANCE.buffers).sort());
    for (const [type, expected] of Object.entries(BALANCE.buffers)) {
      assert.deepEqual(normalizedBuffer(table[type]), expected, type);
    }
  });
  check('B7 bed constants, descriptions and per-building capacity match balance contract', () => {
    const sim = fresh();
    const { beds } = BALANCE;
    assert.equal(sim.popCap(), beds.hall, 'initial hall beds');
    assert.equal(sim.p2.family.constants.houseCap, beds.house, 'family house cap');
    assert.equal(sim.p2.family.constants.dormCap, beds.dorm, 'family dorm cap');
    assert.equal(sim.buildingDefs.house.beds, beds.house, 'wood house definition beds');
    assert.equal(sim.buildingDefs.stoneHouse.beds, beds.stone, 'stone house definition beds');
    for (const [type, expected] of [['house', beds.house], ['stoneHouse', beds.stone]]) {
      assert.ok(sim.buildingDefs[type].desc.includes(`人口上限 +${expected}`), `${type} description ${expected}`);
    }
    const spots = [];
    for (const t of sim.grid) {
      if (spots.length >= 2) break;
      if (t.water || t.build) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      if (sim.canPlace('house', x, z, 0)) spots.push([x, z]);
    }
    assert.equal(spots.length, 2, 'two legal house spots');
    sim.seedBuild('house', spots[0][0], spots[0][1]);
    assert.equal(sim.popCap(), beds.hall + beds.house, 'capacity after one wood house');
    // Same building type, stone variant: capacity must follow each building's definition, not a global constant.
    sim.buildings.at(-1).variant = 'stone';
    assert.equal(sim.popCap(), beds.hall + beds.stone, 'capacity after one stone house');
    sim.seedBuild('house', spots[1][0], spots[1][1]);
    assert.equal(sim.popCap(), beds.hall + beds.stone + beds.house, 'mixed stone + wood capacity');
  });
  check('B8 shared forage policy matches balance contract', () => {
    const sim = fresh();
    const actual = sim.foragePolicy();
    assert.equal(actual.perTreeSeasonYield, BALANCE.forage.perTreeSeasonYield);
    assert.equal(actual.perCellSeasonYield, BALANCE.forage.perCellSeasonYield);
  });
  check('B9 storage capacities, derived totals and descriptions match balance contract', () => {
    const sim = fresh();
    const { depot, granary, barn } = BALANCE.storage;
    assert.equal(sim.foodCap(), depot, 'initial depot only capacity');
    assert.equal(sim.buildingDefs.granary.storageCapacity, granary, 'granary definition capacity');
    assert.equal(sim.buildingDefs.barn.storageCapacity, barn, 'barn definition capacity');
    assert.ok(sim.buildingDefs.granary.desc.includes(`${granary} 原粮`), 'granary description uses contract capacity');
    assert.ok(sim.buildingDefs.barn.desc.includes('独立食物仓'), 'barn description states independent storage');
    assert.ok(sim.buildingDefs.barn.desc.includes(`${barn} 容量`), 'barn description uses contract capacity');
    assert.ok(!sim.buildingDefs.barn.desc.includes('中央堆场可用空间'), 'barn must not claim to expand depot capacity');
    const rows = sim.p2.pages.newBuild;
    const granaryRow = rows.find(r => r[0] === 'granary');
    const barnRow = rows.find(r => r[0] === 'barn');
    assert.ok(granaryRow && granaryRow[3].includes(`${granary} 仓容`), 'granary build row description uses contract capacity');
    assert.ok(barnRow && barnRow[3].includes('独立食物仓') && barnRow[3].includes(`${barn}`), 'barn build row description uses contract capacity');
    const add = (type, progress = 1) => sim.buildings.push({ type, progress, foodStock: 0, flourStock: 0, active: true, x: 0, z: 0 });
    add('granary'); add('barn'); add('barn');
    assert.equal(sim.foodCap(), depot + granary + 2 * barn, 'completed storage adds independent capacity');
    add('barn', 0.5);
    assert.equal(sim.foodCap(), depot + granary + 2 * barn, 'unfinished storage adds no capacity');
  });
  check('B10 watermill anchors per-worker rate to six-person annual ration and exposes two jobs; hall loses handmill', () => {
    const sim = fresh();
    const gp = sim.GRAIN_PROCESS, v = sim.villagers[0], base = sim.p2.workInterval(v);
    assert.equal(sim.buildingDefs.mill.jobs, 2, 'watermill job slots');
    assert.equal(gp.waterAnchorPeople, 6, 'anchor population');
    assert.equal(gp.yearSeconds, 4 * (sim.p2.farmCalendar?.seasonLength || 90), 'year seconds');
    const expectedRate = gp.waterAnchorPeople * gp.annualFoodPerPop / gp.yearSeconds;
    assert.ok(Math.abs(gp.waterRatePerJob - expectedRate) < 1e-12, 'anchored rate');
    assert.ok(Math.abs(gp.waterCycle - gp.waterBatch / expectedRate) < 1e-9, 'cycle derived from anchored rate');
    sim.resources.tools = 0;
    const zero = sim.p2.jobs.mill.cycle(v) * 0.65;
    sim.resources.tools = 100;
    const full = sim.p2.jobs.mill.cycle(v);
    assert.ok(Math.abs(zero - gp.waterCycle) < 1e-9 && Math.abs(full - gp.waterCycle) < 1e-9, 'tools scale cycle only');
    assert.equal(base, BALANCE.workInterval);
    assert.equal(sim.buildingDefs.hall.jobs, 0, 'hall has no handmill post');
    assert.equal(sim.p2.jobs.hall, undefined, 'hall handmill job is removed');
    assert.equal(sim.buildingDefs.hall.recipe, undefined, 'hall has no flour recipe');
  });
  console.log(`BALANCE-CONTRACTS ${passed}/${passed + failed}`);
  return failed === 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = verifyBalanceContracts() ? 0 : 1;
}
