// P3 独立道路经济探针：复用 bootGame 夹具，测真实通行流量、石路建设报价与按实际跨格估算的时间收益。
// 不注入资源、不修改生产规则；结论只描述本夹具 seed 下的观测事实。
import { bootGame } from './game-api.mjs';

const { api, sim } = bootGame(11, { historicalFrontierFixture: true });
api.advance(180);
const traffic = api.traffic();
const out = {
  seed: 11, fixture: 'historicalFrontierFixture', seconds: 180,
  traffic: { total: traffic.total, loaded: traffic.loaded, cells: traffic.cells.length, top: traffic.cells.slice(0, 8) },
  estimatedStoneRoadSavingSeconds: +traffic.cells.reduce((s, c) => s + (c.estimatedStoneRoadSavingSeconds || 0), 0).toFixed(2),
  stoneCostForTraversedCells: traffic.cells.filter(c => c.surface !== 'stone' && c.surface !== 'bridge').length,
  notes: '时间收益按每格通行速度差线性估算，不含寻路变化、施工占用与石料机会成本；需结合真实对局再判断投资回报。'
};
console.log(JSON.stringify(out, null, 2));
