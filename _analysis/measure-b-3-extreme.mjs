// 实验 c：极限压力与长时稳态。
//  c1 地图容量：22x22=484 格上，贪心可放的民居（2x2）与耕地（1x1）上限（含/不含森林岩石）。
//  c2 村民实例上限：直接 spawn 到 125/250/500，验证超 96 渲染槽后的模拟行为与 slot=-1 隐藏。
//  c3 60 游戏分钟（3600s=10 年）长时运行：30 民居（容量 95）+60 田+3 磨坊，
//     食物保供（仅作人口/稳态隔离，不代表真实产能），看人口是否在住房上限封顶、指标是否漂移。
// 命令：node _analysis/measure-b-3-extreme.mjs
import { boot, resetResources, clearWorld, runYears, sample, fmtTable } from './measure-b-lib.mjs';

function mapCapacity() {
  const sim = boot(719);
  const terrain = sim.tileStats();

  // 民居：允许压在森林/岩石上（真实建造会先清障），以及仅草地两种口径。
  clearWorld(sim);
  const housesAll = sim.pack('house', { max: 9999 });
  const capAll = 5 + housesAll.length * 3;
  const usedAll = sim.grid.filter(t => t.build).length;

  clearWorld(sim);
  const housesGrass = sim.pack('house', { grassOnly: true, max: 9999 });
  const capGrass = 5 + housesGrass.length * 3;
  const usedGrass = sim.grid.filter(t => t.build).length;

  // 耕地：仅草地 vs 全部非水/非占用（canPlace 已挡水/路/堆场/重叠）。
  clearWorld(sim);
  const plotsGrass = sim.pack('plot', { grassOnly: true, max: 9999 });
  sim.rebuildPlots();
  const regionsGrass = sim.buildings.filter(b => b.region && b.region[0] === b)
    .map(h => ({ tiles: h.region.length, posts: sim.maxJobs(h) }));
  const postsGrass = regionsGrass.reduce((n, r) => n + r.posts, 0);

  clearWorld(sim);
  const plotsAll = sim.pack('plot', { max: 9999 });
  sim.rebuildPlots();
  const regionsAll = sim.buildings.filter(b => b.region && b.region[0] === b)
    .map(h => ({ tiles: h.region.length, posts: sim.maxJobs(h) }));
  const postsAll = regionsAll.reduce((n, r) => n + r.posts, 0);

  return {
    terrain,
    houses: { all: housesAll.length, grassOnly: housesGrass.length, capAll, capGrass, usedTilesAll: usedAll, usedTilesGrass: usedGrass },
    plots: {
      grassOnly: plotsGrass.length, postsGrass, regionsGrass: regionsGrass.length,
      all: plotsAll.length, postsAll, regionsAll: regionsAll.length,
    },
    gridTotal: 22 * 22,
  };
}

function instanceStress() {
  const sim = boot(719);
  resetResources(sim);
  const out = [];
  for (const target of [96, 125, 250, 500]) {
    while (sim.villagers.length < target) sim.spawnVillager();
    const hidden = sim.villagers.filter(v => v.slot === -1).length;
    const t0 = process.hrtime.bigint();
    let err = null;
    try {
      for (let i = 0; i < 200; i++) sim.stepWorld(0.05); // 10s
    } catch (e) { err = String(e && e.stack || e); }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    out.push({ target, actual: sim.villagers.length, hiddenSlots: hidden,
      rendered: sim.villagers.length - hidden, steps: 200, ms10s: +ms.toFixed(1),
      msPerStep: +(ms / 200).toFixed(3), noException: !err, err: err?.slice(0, 300),
      finite: Number.isFinite(sim.resources.food) });
  }
  return out;
}

function longSteady() {
  const sim = boot(719);
  resetResources(sim);
  const place = (type, n, opts = {}) => {
    let ok = 0;
    for (let i = 0; i < n; i++) {
      const s = sim.findSite(type, { grass: true, ...opts });
      if (!s) break;
      sim.seed(type, s.x, s.z); ok++;
    }
    return ok;
  };
  const built = {
    house: place('house', 30),
    lumber: place('lumber', 3, { forest: true, forestRadius: 2.8, forestMin: 1 }),
    woodcutter: place('woodcutter', 3),
    gather: place('gather', 2, { forest: true, forestRadius: 4.5, forestMin: 3 }),
    hunter: place('hunter', 1, { forest: true, forestRadius: 4.5, forestMin: 3 }),
    mill: place('mill', 3, { water: true }),
    granary: place('granary', 3),
    watch: place('watch', 3),
  };
  const plots = sim.pack('plot', { grassOnly: true, max: 60 });
  sim.rebuildPlots();
  for (const b of sim.buildings.filter(b => b.type === 'plot' && b.region && b.region[0] === b)) sim.setFieldAuto(b);
  sim.rebuildPlots();

  const cap = sim.popCap();
  // 保供：每 5 游戏秒补到 300 粮，确保人口增长只受住房/健康门控（健康也由充足食物维持）。
  const result = runYears(sim, 10, {
    sampleEvery: 20,
    onTick: (s, i) => { if (i % 100 === 0 && s.resources.food < 300) s.p2.food.add('grain', 300 - s.resources.food); },
  });
  const pops = result.samples.map(s => s.pop);
  const foods = result.samples.map(s => s.food);
  return {
    built, plots: plots.length, cap,
    annual: result.annual,
    avgStates: result.avgStates,
    end: result.end,
    popMin: Math.min(...pops), popMax: Math.max(...pops),
    foodMin: +Math.min(...foods).toFixed(1), foodMax: +Math.max(...foods).toFixed(1),
    // 最后两个完整年的人口/食物变化，判断是否还在漂移
    lastTwoYears: result.annual.slice(-2),
  };
}

const out = { meta: { script: 'measure-b-3-extreme.mjs', grid: '22x22', longSec: 3600 }, c1: mapCapacity(), c2: instanceStress(), c3: longSteady() };

console.log('===== c1 地图容量 =====');
console.log('地形:', JSON.stringify(out.c1.terrain));
console.log('民居(含压林/石):', JSON.stringify(out.c1.houses));
console.log('耕地:', JSON.stringify(out.c1.plots));

console.log('\n===== c2 实例/性能（10s 模拟） =====');
console.table(out.c2.map(r => ({ target: r.target, actual: r.actual, hidden: r.hiddenSlots, rendered: r.rendered, ms: r.ms10s, msStep: r.msPerStep, ok: r.noException })));

console.log('\n===== c3 60 游戏分钟长时稳态（保供，10 年） =====');
console.log('建造:', JSON.stringify(out.c3.built), '田:', out.c3.plots, '住房上限:', out.c3.cap);
console.log(fmtTable(out.c3.annual, [
  { h: '年', k: 'year', w: 3 },
  { h: '人口', f: y => `${y.popStart}→${y.popEnd}`, w: 8 },
  { h: '出生', k: 'births', w: 4 },
  { h: '最低粮', k: 'minFood', w: 7 },
  { h: '消耗', k: 'consumed', w: 7 },
  { h: '口粮入', f: y => y.deliv.food, w: 7 },
  { h: '年末粮', k: 'endFood', w: 7 },
  { h: '年末柴', k: 'firewoodEnd', w: 7 },
  { h: '健康', k: 'health', w: 5 },
  { h: '幸福', k: 'happy', w: 5 },
  { h: '完工', k: 'completed', w: 5 },
]));
console.log('状态%:', JSON.stringify(out.c3.avgStates));
console.log('人口区间:', out.c3.popMin, '-', out.c3.popMax, ' 食物区间:', out.c3.foodMin, '-', out.c3.foodMax);
console.log('最终:', JSON.stringify(out.c3.end));
console.log('最后两年:', JSON.stringify(out.c3.lastTwoYears));

console.log('\n===JSON===');
console.log(JSON.stringify(out, null, 1));
