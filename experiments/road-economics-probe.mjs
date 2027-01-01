// P3 独立道路经济探针：使用当前默认开局（非历史夹具），复用真实 roadQuote 判断逐格石路可行性/石料成本，
// 只读交通统计与速度差估算时间收益。不注入资源、不修改生产规则。
import { bootGame } from './game-api.mjs';

const { api, sim } = bootGame(11);
api.advance(180);
const traffic = api.traffic();
let eligibleCells = 0, stoneCost = 0, ineligibleCells = 0;
const W = sim.GRID_W;
for (const c of traffic.cells) {
  if (c.surface === 'stone' || c.surface === 'bridge') continue;
  const t = sim.grid[c.z * W + c.x];
  const q = sim.roadQuote([t], { stone: true });
  // 默认开局石料为 0，roadQuote 的 why 会是“石料还差 N”；只按实际规划结果统计可行格与报价。
  if ((q.upgrades.length || q.fresh.length) && q.stone > 0) {
    eligibleCells++; stoneCost += q.stone;
  } else ineligibleCells++;
}
const out = {
  seed: 11, fixture: 'default-current-world', seconds: 180,
  traffic: { total: traffic.total, loaded: traffic.loaded, cells: traffic.cells.length, top: traffic.cells.slice(0, 8) },
  estimatedStoneRoadSavingSeconds: +traffic.cells.reduce((s, c) => s + (c.estimatedStoneRoadSavingSeconds || 0), 0).toFixed(2),
  stoneQuote: { eligibleCells, ineligibleCells, stoneCost, source: 'roadQuote([tile], {stone:true})' },
  notes: '时间收益按每格通行速度差线性估算，不含寻路变化、施工占用与石料机会成本；需结合真实对局再判断投资回报。'
};
console.log(JSON.stringify(out, null, 2));
