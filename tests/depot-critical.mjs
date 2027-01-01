import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const { sim } = bootGame(11, { historicalFrontierFixture: true });
// 构造单格咽喉：只保留议事厅和紧邻堆场的一格可走，其余地表改为水域。
const hall=sim.buildings.find(b=>b.type==='hall');
const hallCells=new Set(sim.footprintCells('hall',hall.x,hall.z,hall.rot||0).map(t=>t.z*sim.GRID_W+t.x));
const anchor=10*sim.GRID_W+12; // 议事厅东侧可用于站人的锚点格
const choke=11*sim.GRID_W+12; // 连接锚点与堆场交付格的唯一通路格
const wall={id:99999,type:'dorm',x:99,z:99,rot:0,progress:1};
for(const t of sim.grid){t.road=false;t.bridge=false;delete t.roadStone;delete t.roadUpgrade;}
for(let k=0;k<sim.grid.length;k++)if(!hallCells.has(k)&&k!==choke&&k!==anchor)sim.grid[k].build=wall;
sim.buildings.push(wall);
const crit = sim.depotCriticalDeliveryCells();
assert.ok(Array.isArray(crit) && crit.length > 0, 'fixture should have at least one single-cell delivery choke');
const critSet = new Set(crit);
let checked = 0;
for (let z = 0; z < sim.GRID_H; z++) for (let x = 0; x < sim.GRID_W; x++) {
  const t = sim.grid[z * sim.GRID_W + x];
  if (!t) continue;
  const sealed = !!sim.depotSealReason('plot', t.wx, t.wz, 0, [t]);
  assert.equal(critSet.has(t.z * sim.GRID_W + t.x), sealed, `single-cell seal mismatch at ${t.x},${t.z}`);
  if (sealed) checked++;
}
assert.equal(checked, crit.length);
assert.equal(sim.depotCriticalDeliveryCells(), crit, 'critical cells should cache by guard signature');
console.log(`DEPOT CRITICAL OK ${crit.length} cells (${crit.map(k => `${k % sim.GRID_W},${Math.floor(k / sim.GRID_W)}`).join(' ')})`);
