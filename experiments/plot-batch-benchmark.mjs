// 连片耕地（plantRectangle）性能基准：逐格走 GameAPI.execute(build) 的全图选址扫描成本。
// 用法：node build.mjs && node experiments/plot-batch-benchmark.mjs [--rounds=5]
import { bootGame } from './game-api.mjs';

const roundsArg = process.argv.find(a => a.startsWith('--rounds='));
const rounds = Math.max(1, Number(roundsArg?.slice(9)) || 5);
// 种子 11 的 22x22 地图上，(0,4)-(7,11) 是 8x8 全合法连续耕地（无岩石/水/建筑）。
const ORIGIN = { x: 0, z: 4 };
const sides = [1, 2, 3, 4, 5, 6, 7, 8];
const median = xs => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
console.log(`Frosthold contiguous plot benchmark (seed=11, 8x8 free rectangle at (0,4)-(7,11), rounds=${rounds})`);
console.log('side\tcells\tplanted\tmedian_ms\tms/cell\tmin_ms\tmax_ms');
const rows = [];
for (const side of sides) {
  const samples = [];
  let planted = 0, previewCells = 0;
  for (let r = 0; r < rounds; r++) {
    const { sim } = bootGame(11);
    sim.rotation = 0;
    const a = { x: ORIGIN.x, z: ORIGIN.z }, b = { x: ORIGIN.x + side - 1, z: ORIGIN.z + side - 1 };
    previewCells = sim.plotRectangle(a, b).length;
    const t0 = performance.now();
    planted = sim.plantRectangle(a, b);
    samples.push(performance.now() - t0);
  }
  const med = median(samples);
  rows.push({ side, cells: previewCells, planted, med });
  console.log(`${side}\t${previewCells}\t${planted}\t${med.toFixed(1)}\t${(med / Math.max(1, planted)).toFixed(2)}\t${Math.min(...samples).toFixed(1)}\t${Math.max(...samples).toFixed(1)}`);
}
const last = rows[rows.length - 1], first = rows[0];
console.log(`summary: 1 cell median ${first.med.toFixed(1)}ms; 64 cells median ${last.med.toFixed(1)}ms (${(last.med / 64).toFixed(2)}ms/cell)`);
