// Run with node tests/core.mjs --economy [--growth-only]. JSON goes to stdout.
const step = 0.05;
const stepsPerYear = 7200;

function measure(boot, { area, years = 3, growth = false, mill = false }) {
  const sim = boot(719);
  const starterPlots = sim.buildings.filter(b => b.type === 'plot');
  for (const plot of starterPlots.slice(area)) {
    for (const tile of sim.footprintCells(plot.type, plot.x, plot.z, plot.rot)) tile.build = null;
    sim.buildings.splice(sim.buildings.indexOf(plot), 1);
  }
  for (const [x, z] of [[-3, 4], [-2, 4]].slice(0, Math.max(0, area - starterPlots.length))) {
    if (!sim.canPlace('plot', x, z, 0)) throw new Error(`Unavailable test plot at ${x},${z}`);
    sim.seedBuild('plot', x, z);
  }
  sim.rebuildPlots();
  sim.raidTimer = Infinity;
  // The starter lumber camp remains active to compete for labour as in a normal start.
  if (growth) {
    const tile = sim.grid.find(t => sim.canPlace('house', Math.round(t.wx), Math.round(t.wz), 0));
    if (!tile) throw new Error('No valid house location for growth scenario');
    sim.seedBuild('house', Math.round(tile.wx), Math.round(tile.wz));
  } else {
    sim.p2.wellbeing.declineStep = () => {};
  }
  if (mill) {
    const sites = sim.grid
      .map(tile => [Math.round(tile.wx), Math.round(tile.wz)])
      .filter(([x, z]) => sim.canPlace('mill', x, z, 0))
      .sort(([ax, az], [bx, bz]) => Math.hypot(ax, az) - Math.hypot(bx, bz));
    if (!sites.length) throw new Error('No valid mill location for processing comparison');
    sim.seedBuild('mill', ...sites[0]);
  }
  const activePlots = sim.buildings.filter(b => b.type === 'plot' && b.active);
  if (activePlots.length !== area) throw new Error(`Expected ${area} working plots, found ${activePlots.length}`);

  const round = n => +n.toFixed(3);
  function sample() {
    const row = {
      time: round(sim.gameTime), season: sim.seasonIndex, food: round(sim.resources.food),
      grain: round(sim.totalGrain()),
      millGrain: round(sim.buildings.reduce((sum, b) => sum + (b.millGrain || 0), 0)),
      grainDelivered: round(sim.deliveries.rawGrain || 0),
      foodDelivered: round(sim.deliveries.food), population: sim.villagers.length,
      grainWaiting: 0, grainInTransit: 0, foodWaiting: 0, foodInTransit: 0
    };
    for (const lot of sim.groundLots) {
      if (lot.kind !== 'food' && lot.kind !== 'rawGrain') continue;
      const kind = lot.kind === 'rawGrain' ? 'grain' : 'food';
      row[kind + (lot.worker?.carry ? 'InTransit' : 'Waiting')] += lot.amount;
    }
    return row;
  }

  const annual = [];
  const curve = [sample()];
  const events = [];
  for (let year = 1; year <= years; year++) {
    const start = sample();
    let minimum = start.food;
    let foodlessSteps = 0;
    let winterStart;
    let firstHarvest;
    let wasFoodless = start.food === 0;
    for (let tick = 1; tick <= stepsPerYear; tick++) {
      sim.stepWorld(step);
      minimum = Math.min(minimum, sim.resources.food);
      const foodless = sim.resources.food <= 1e-9;
      if (foodless) foodlessSteps++;
      if (foodless !== wasFoodless) {
        events.push({ kind: foodless ? 'food-depleted' : 'food-restored', ...sample() });
        wasFoodless = foodless;
      }
      if (!firstHarvest && sim.groundLots.some(lot => lot.kind === 'rawGrain' && lot.source === 'plot' && lot.since > start.time)) {
        firstHarvest = sample();
        events.push({ kind: 'harvest', ...firstHarvest });
      }
      if (!winterStart && sim.seasonIndex === 3) {
        winterStart = sample();
        events.push({ kind: 'winter', ...winterStart });
      }
      if (tick % 100 === 0) curve.push(sample());
    }
    const end = sample();
    annual.push({
      year, population: end.population, minimumFood: round(minimum),
      foodlessSeconds: round(foodlessSteps * step), winterStartFood: winterStart?.food,
      firstHarvestFood: firstHarvest?.food, endFood: end.food,
      grainDelivered: round(end.grainDelivered - start.grainDelivered),
      foodDelivered: round(end.foodDelivered - start.foodDelivered),
      endGrain: end.grain
    });
  }
  return { area, growth, mill, raids: false, years: annual, events, curve };
}

export function runEconomy(boot, { growthOnly }) {
  const growthCases = [false, true].map(mill => ({ area: 11, years: 5, growth: true, mill }));
  const fixedCases = [7, 9, 11].map(area => ({ area }));
  return (growthOnly ? growthCases : [...fixedCases, ...growthCases]).map(scenario => measure(boot, scenario));
}
