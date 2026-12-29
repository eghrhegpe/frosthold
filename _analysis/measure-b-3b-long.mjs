// 实验 c3：60 游戏分钟（3600s = 10 年）长时稳态。
// 30 民居（容量 95）+60 田+3 磨坊等；食物保供以隔离“住房/人口上限”，
// 观察人口是否在 cap 封顶、年末指标是否还在漂移、是否进入季节循环稳态。
// 命令：node _analysis/measure-b-3b-long.mjs
import { boot, resetResources, runYears, fmtTable } from './measure-b-lib.mjs';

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
  mine: place('mine', 1, { rock: true }),
  blacksmith: place('blacksmith', 1),
  mill: place('mill', 3, { water: true }),
  granary: place('granary', 3),
  watch: place('watch', 3),
};
const plots = sim.pack('plot', { grassOnly: true, max: 60 });
sim.rebuildPlots();
sim.resources.autoFarm = true;
for (const b of sim.buildings.filter(b => b.type === 'plot' && b.region && b.region[0] === b)) sim.setFieldAuto(b);
sim.rebuildPlots();

const cap = sim.popCap();
const t0 = Date.now();
const result = runYears(sim, 10, {
  sampleEvery: 20,
  onTick: (s, i) => { if (i % 100 === 0 && s.resources.food < 300) s.p2.food.add('grain', 300 - s.resources.food); },
});
const wallMs = Date.now() - t0;

const pops = result.samples.map(s => s.pop);
const foods = result.samples.map(s => s.food);
const annual = result.annual;

console.log('=== c3 60 游戏分钟长时稳态（保供） ===');
console.log('建造:', JSON.stringify(built), '田:', plots, '住房上限:', cap, '墙钟ms:', wallMs);
console.log(fmtTable(annual, [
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
console.log('状态%:', JSON.stringify(result.avgStates));
console.log('人口 min/max:', Math.min(...pops), Math.max(...pops), ' 食物 min/max:', +Math.min(...foods).toFixed(1), +Math.max(...foods).toFixed(1));
console.log('最终采样:', JSON.stringify(result.end));
console.log('最后两年:', JSON.stringify(annual.slice(-2)));

// 年度环比：人口、年末粮、消耗的漂移
const drift = annual.map((y, i) => {
  const p = annual[i - 1];
  return {
    year: y.year,
    popDelta: p ? y.popEnd - p.popEnd : null,
    foodEndDelta: p ? +(y.endFood - p.endFood).toFixed(1) : null,
    consumed: y.consumed,
  };
});
console.log('年度环比:', JSON.stringify(drift));

console.log('===JSON===');
console.log(JSON.stringify({ built, plots, cap, wallMs, annual, avgStates: result.avgStates, end: result.end,
  popMin: Math.min(...pops), popMax: Math.max(...pops), foodMin: Math.min(...foods), foodMax: Math.max(...foods), drift }, null, 1));
