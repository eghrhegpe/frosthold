// 实验 a：正常开局（默认初始状态）静置 5 个游戏年（360s/年）。
// 命令：node _analysis/measure-b-1-default.mjs
// 不建任何新建筑、不干预；狼袭保持默认（每 ~190s 一次，破门抢 12 食物）。
// 另跑一组 raidTimer 持续置大的无狼袭对照。
import { boot, resetResources, runYears, sample, fmtTable, YEAR_SEC } from './measure-b-lib.mjs';

function runOne({ raids, years = 5 }) {
  const sim = boot(719);
  resetResources(sim);
  const initial = {
    tiles: sim.tileStats(),
    buildings: sim.buildings.map(b => b.type),
    pop: sim.villagers.length,
    resources: { ...sim.resources },
  };
  // 初始建筑清单（类型+坐标）
  const sites = sim.buildings.map(b => ({ type: b.type, x: b.x, z: b.z, progress: b.progress }));

  const result = runYears(sim, years, {
    sampleEvery: 10,
    onTick: raids ? null : (s) => { s.raidTimer = 1e9; },
  });

  return {
    scenario: raids ? 'default-raids-on' : 'raid-free-control',
    years,
    initial,
    sites,
    annual: result.annual,
    avgStates: result.avgStates,
    breaches: result.breaches,
    end: result.end,
    // 每 30s 的采样（压缩：每年取 0/90/180/270 秒附近）
    yearlySamples: result.samples.filter((_, i) => i % 36 === 0).map(s => ({
      t: s.t, y: s.year, season: s.season, pop: s.pop, cap: s.cap, food: s.food,
      grain: s.grain, firewood: s.firewood, health: s.health, happy: s.happy,
      completed: s.completed, states: s.states,
    })),
  };
}

const out = {
  meta: { script: 'measure-b-1-default.mjs', dt: 0.05, yearSec: YEAR_SEC, note: '默认开局；5 游戏年=1800s；食物消耗 非冬0.018/人/秒、冬0.035；冬木柴0.012/人/秒' },
  runs: [runOne({ raids: true }), runOne({ raids: false })],
};

for (const r of out.runs) {
  console.log(`\n===== ${r.scenario} =====`);
  console.log('初始地块:', JSON.stringify(r.initial.tiles));
  console.log('初始建筑:', JSON.stringify(r.sites));
  console.log('初始资源:', JSON.stringify({
    food: r.initial.resources.food, wood: r.initial.resources.wood,
    stone: r.initial.resources.stone, firewood: r.initial.resources.firewood,
    tools: r.initial.resources.tools, health: r.initial.resources.health, happy: r.initial.resources.happiness,
  }));
  console.log(fmtTable(r.annual, [
    { h: '年', k: 'year', w: 3 },
    { h: '人口起→终', f: y => `${y.popStart}→${y.popEnd}`, w: 9 },
    { h: '出生', k: 'births', w: 4 },
    { h: '狼袭破门', k: 'breaches', w: 7 },
    { h: '最低粮', k: 'minFood', w: 7 },
    { h: '断粮秒', k: 'foodlessSec', w: 7 },
    { h: '总消耗', k: 'consumed', w: 7 },
    { h: '口粮入库', k: 'foodDelivered', w: 8 },
    { h: '原粮入库', k: 'grainDelivered', w: 8 },
    { h: '年末粮', k: 'endFood', w: 7 },
    { h: '年末柴', k: 'firewoodEnd', w: 7 },
    { h: '健康', k: 'health', w: 5 },
    { h: '幸福', k: 'happy', w: 5 },
    { h: '完工数', k: 'completed', w: 6 },
  ]));
  console.log('状态时间占比%:', JSON.stringify(r.avgStates));
  console.log('最终采样:', JSON.stringify(r.end));
}

console.log('\n===JSON===');
console.log(JSON.stringify(out, null, 1));
