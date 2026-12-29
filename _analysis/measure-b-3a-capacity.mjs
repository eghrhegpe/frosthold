// 实验 c1+c2：地图容量与村民实例/性能。
// 命令：node _analysis/measure-b-3a-capacity.mjs
import { boot, resetResources, clearWorld } from './measure-b-lib.mjs';

const sim = boot(719);
const terrain = sim.tileStats();

clearWorld(sim);
const housesAll = sim.pack('house', { max: 9999 });
const usedAll = sim.grid.filter(t => t.build).length;
clearWorld(sim);
const housesGrass = sim.pack('house', { grassOnly: true, max: 9999 });
const usedGrass = sim.grid.filter(t => t.build).length;

clearWorld(sim);
const plotsGrass = sim.pack('plot', { grassOnly: true, max: 9999 });
sim.rebuildPlots();
const regionsGrass = sim.buildings.filter(b => b.region && b.region[0] === b)
  .map(h => ({ tiles: h.region.length, posts: sim.maxJobs(h) }));
clearWorld(sim);
const plotsAll = sim.pack('plot', { max: 9999 });
sim.rebuildPlots();
const regionsAll = sim.buildings.filter(b => b.region && b.region[0] === b)
  .map(h => ({ tiles: h.region.length, posts: sim.maxJobs(h) }));

const capacity = {
  gridTotal: 484, terrain,
  houses: {
    allFootprint: housesAll.length, capAll: 5 + housesAll.length * 3, usedTiles: usedAll,
    grassOnly: housesGrass.length, capGrass: 5 + housesGrass.length * 3, usedTilesGrass: usedGrass,
  },
  plots: {
    grassOnly: plotsGrass.length, posts: regionsGrass.reduce((n, r) => n + r.posts, 0),
    regions: regionsGrass.length, largestRegion: Math.max(...regionsGrass.map(r => r.tiles), 0),
    all: plotsAll.length, postsAll: regionsAll.reduce((n, r) => n + r.posts, 0),
    regionsAll: regionsAll.length, largestAll: Math.max(...regionsAll.map(r => r.tiles), 0),
  },
};
console.log('=== c1 地图容量 ===');
console.log(JSON.stringify(capacity, null, 1));

// c2 实例压力：每档只跑 50 步（2.5s），避免大人口寻路过久。
resetResources(sim);
const stress = [];
for (const target of [96, 125, 250]) {
  while (sim.villagers.length < target) sim.spawnVillager();
  const hidden = sim.villagers.filter(v => v.slot === -1).length;
  const t0 = process.hrtime.bigint();
  let err = null;
  try { for (let i = 0; i < 50; i++) sim.stepWorld(0.05); }
  catch (e) { err = String(e && e.stack || e).slice(0, 400); }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  stress.push({ target, actual: sim.villagers.length, hidden, rendered: sim.villagers.length - hidden,
    steps: 50, ms2_5s: +ms.toFixed(1), msPerStep: +(ms / 50).toFixed(3), noException: !err, err });
  console.log(`c2 pop=${target} hidden=${hidden} ${ms.toFixed(0)}ms/50step err=${err ? 'YES' : 'no'}`);
}
console.log('=== c2 实例压力 ===');
console.log(JSON.stringify(stress, null, 1));
console.log('===JSON===');
console.log(JSON.stringify({ capacity, stress }, null, 1));
