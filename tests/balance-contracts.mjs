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
  buildingCosts: {
    house: { wood: 7 },
    stoneHouse: { wood: 7, stone: 8 },
    plot: { wood: 1 },
    farm: { wood: 9 },
    woodcutter: { wood: 4 },
    lumber: { wood: 4 },
    gather: { wood: 3 },
    mill: { wood: 5, stone: 4 },
    granary: { wood: 5 },
    barn: { wood: 8, stone: 5 },
    market: { wood: 7, stone: 3 },
    tradingPost: { wood: 9, stone: 8 },
    hall: {},
    mine: { wood: 5, stone: 5 },
    blacksmith: { wood: 7, stone: 5 },
    stonePit: { wood: 7 },
    watch: { wood: 9 },
    hunter: { wood: 4 },
    fisher: { wood: 3 },
    tailor: { wood: 7 },
    bakery: { wood: 8, stone: 6 },
    school: { wood: 8, stone: 5 },
    dorm: { wood: 5 },
    warehouse: { wood: 8, stone: 5 },
    well: { wood: 2, stone: 4 },
    channel: { wood: 1 },
    waterwheel: { wood: 5, stone: 5 },
  },
  tradeQuotes: { wood_to_stone:[3,1], stone_to_wood:[4,1], food_to_wood:[8,1], food_to_stone:[6,1] },
  upgrades: { granary: { stone: 5 }, blacksmith: { stone: 2 }, watch: { stone: 5 }, watchHigh: { stone: 6 } },
  watchStats: {
    wooden: { range: 6, dps: 1.5 },
    stone: { range: 9, dps: 3 },
    high: { range: 12, dps: 3 },
  },
  roads: { woodLand: { wood: 1 }, woodBridge: { wood: 2 }, stoneLand: { stone: 1 } },
  workInterval: 6,
  farm: { base:12, barley:8, beans:8 },
  toolWearLimit: 40,
  toolCapFloor: 30,
  gatherYield: 1,
  forage: { perTreeSeasonYield: .5, perCellSeasonYield: 1 },
  storage: { depot: 270, granary: 120, barn: 30 },
  beds: {
    hall: 5,
    house: 3,
    stone: 5,
    dorm: 4,
  },
  recipes: {
    gather: { outputs: { food: 1 } },
    fisher: { outputs: { food: 1 } },
    mine: { outputs: { ore: 1 } },
    woodcutter: { inputs: { wood: 1 }, outputs: { firewood: 8 } },
    blacksmith: { inputs: { ore: 2, wood: 1 }, outputs: { tools: 1 } },
    mill: { inputs: { grain: 6 }, outputs: { flour: 6 } },
    lumber: { outputs: { wood: 1 } },
    hall: { inputs: { grain: 2 }, outputs: { flour: 2 } },
    stonePit: { outputs: { stone: 1 } },
    hunter: { outputs: { food: 2.5, leather: 1 } },
    tailor: { inputs: { leather: 2 }, outputs: { clothes: 1 } },
    bakery: { inputs: { flour: 2, firewood: 1 }, outputs: { bread: 3 } },
  },
  buffers: {
    mill: { key: 'grain', batch: 6, capacity: 12, outputWait: 2, fuel: null },
    bakery: { key: 'flour', batch: 2, capacity: 8, outputWait: 2, fuel: { key: 'firewood', batch: 2, capacity: 4, need: 1 } },
    blacksmith: { key: 'ore', batch: 2, capacity: 8, outputWait: 2, fuel: { key: 'wood', batch: 1, capacity: 2, need: 1 } },
    tailor: { key: 'leather', batch: 2, capacity: 4, outputWait: 2, fuel: null },
    woodcutter: { key: 'wood', batch: 1, capacity: 6, outputWait: 2, fuel: null },
    gather: { key: null, batch: null, capacity: null, outputWait: 2, fuel: null },
    hunter: { key: null, batch: null, capacity: null, outputWait: 2, fuel: null },
    mine: { key: null, batch: null, capacity: null, outputWait: 2, fuel: null },
    stonePit: { key: null, batch: null, capacity: null, outputWait: 2, fuel: null },
    hall: { key: null, batch: null, capacity: null, outputWait: 2, fuel: null },
  },
});

// Mechanism constants are intentionally separate from balance values: changing these
// changes a rule, not a tuning number.
export const TOOL_RULE = deepFreeze({
  noToolMult: 0.6,
  fullSpan: 0.4,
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
    const { sim, api } = bootGame(37, { tutorial: false });
    const { beds } = BALANCE;
    assert.equal(sim.popCap(),0,'blueprint provides no beds');
    for(let i=0;i<2000&&sim.buildings[0].progress<1;i++)sim.stepWorld(.05);
    assert.equal(sim.popCap(), beds.hall, 'completed initial hall beds');
    assert.equal(sim.p2.family.constants.houseCap, beds.house, 'family house cap');
    assert.equal(sim.p2.family.constants.dormCap, beds.dorm, 'family dorm cap');
    assert.equal(sim.buildingDefs.house.beds, beds.house, 'wood house definition beds');
    assert.equal(sim.buildingDefs.stoneHouse.beds, beds.stone, 'stone house definition beds');
    for (const [type, expected] of [['house', beds.house], ['stoneHouse', beds.stone]]) {
      assert.ok(sim.buildingDefs[type].desc.includes(`人口上限 +${expected}`), `${type} description ${expected}`);
    }
    const spot = () => api.sites('house', sim.grid.length)
      .filter(([x, z, rot]) => rot === 0 && sim.footprintCells('house', x, z, 0).every(t => t.type === 'grass'))
      .sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0];
    sim.seedBuild('house', ...spot());
    assert.equal(sim.popCap(), beds.hall + beds.house, 'capacity after one wood house');
    // Same building type, stone variant: capacity must follow each building's definition, not a global constant.
    const house = sim.buildings.at(-1);
    sim.resources.stone = sim.buildingDefs.stoneHouse.cost.stone;
    assert.ok(api.execute({ type: 'upgradeHouse', buildingId: house.id }).ok, 'start stone upgrade');
    for (let i = 0; i < 1500 && !house.variant; i++) sim.stepWorld(.05);
    assert.equal(house.variant, 'stone', 'finish stone upgrade');
    assert.equal(sim.popCap(), beds.hall + beds.stone, 'capacity after one stone house');
    sim.seedBuild('house', ...spot());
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
  check('B10 building/upgrade costs match balance contract', () => {
    const { sim } = bootGame(37, { historicalFrontierFixture: true, sourcePatch: s => s + '\nglobalThis.__experimentProbe={granaryUpgrade,blacksmithUpgrade,watchUpgrade,watchHighUpgrade};\n' });
    const clean = cost => Object.fromEntries(Object.entries(cost || {}).filter(([, v]) => v > 0));
    for (const [type, expected] of Object.entries(BALANCE.buildingCosts)) {
      assert.ok(sim.buildingDefs[type], `missing building def ${type}`);
      assert.deepEqual(clean(sim.buildingDefs[type].cost), expected, `cost ${type}`);
    }
    for (const [type, expected] of Object.entries(BALANCE.upgrades)) {
      const up = sim.experimentProbe?.[`${type}Upgrade`];
      assert.ok(up, `missing upgrade def ${type}`);
      assert.deepEqual(Object.fromEntries(['wood', 'stone'].filter(k => up[k] > 0).map(k => [k, up[k]])), expected, `upgrade ${type}`);
    }
  });
  check('B11 build card prices follow building definitions (stonePit 7 wood)', () => {
    const sim = fresh();
    const row = sim.p2.pages.newBuild.find(r => r[0] === 'stonePit');
    assert.ok(row, 'stonePit build row missing');
    assert.equal(row[2], `${sim.buildingDefs.stonePit.cost.wood} 木材`);
    assert.ok(!row[2].includes('25'), 'stale 25 wood copy must not return');
  });
  check('B12 watch tier stats match balance contract and share one source', () => {
    const { sim } = bootGame(37, { historicalFrontierFixture: true });
    assert.deepEqual(Object.keys(sim.WATCH_STATS), Object.keys(BALANCE.watchStats));
    for (const [tier, expected] of Object.entries(BALANCE.watchStats)) {
      const stats = sim.watchStatsFor(tier);
      assert.deepEqual({ range: stats.range, dps: stats.dps }, expected, `watch tier ${tier}`);
      assert.equal(sim.WATCH_STATS[tier], stats, `watch tier identity ${tier}`);
    }
  });
  console.log(`BALANCE-CONTRACTS ${passed}/${passed + failed}`);
  return failed === 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = verifyBalanceContracts() ? 0 : 1;
}
