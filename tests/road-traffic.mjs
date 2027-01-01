import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

const { api, sim } = bootGame(11, { historicalFrontierFixture: true });
api.advance(90);
const traffic = api.traffic();
assert.equal(traffic.ok, true);
assert.ok(traffic.total > 0, 'villagers should have crossed cells');
assert.ok(traffic.cells.length > 0);
assert.ok(traffic.loaded <= traffic.total && traffic.loaded > 0, 'hauling should contribute loaded crossings');
assert.ok(traffic.cells.some(c => c.surface === 'ground' || c.surface === 'wood' || c.surface === 'stone'));
assert.ok(traffic.cells[0].count >= traffic.cells.at(-1).count);
const before = JSON.stringify(traffic.cells);

assert.equal(api.snapshot().saved, true);
const raw = JSON.parse(api.snapshot().raw);
assert.ok(Array.isArray(raw.traffic) && raw.traffic.length > 0);
assert.ok(raw.traffic.length < sim.GRID_W * sim.GRID_H, 'sparse save should omit zero cells');
assert.ok(raw.traffic.every(([k, n]) => Number.isInteger(k) && n > 0));

const reopened = bootGame(11, { nativeRaw: JSON.stringify(raw) });
const after = reopened.api.traffic();
assert.equal(JSON.stringify(after.cells), before, 'traffic counts survive save/load exactly');
assert.equal(reopened.sim.grid.length, sim.GRID_W * sim.GRID_H);
console.log(`ROAD TRAFFIC OK total=${traffic.total} loaded=${traffic.loaded} cells=${traffic.cells.length} sparse=${raw.traffic.length}`);

// 独立定向：让居民沿已知五格路径行走，逐格验证计数；并覆盖首次移动即跨格的回归。
{
  const { api, sim } = bootGame(11);
  const W = sim.GRID_W, z = 10, xs = [5, 6, 7, 8, 9];
  const centers = xs.map(x => sim.grid[z * W + x]);
  const v = { x: centers[0].wx, z: centers[0].wz, path: centers.map(t => ({ x: t.wx, z: t.wz })), pathIndex: 0, tx: centers[0].wx, tz: centers[0].wz, state: 'idle', _trafficCell: null };
  for (let i = 0; i < 5000; i++) if (sim.moveAlongPath(v, 0.05, 2)) break;
  const byCell = new Map(api.traffic().cells.map(c => [`${c.x},${c.z}`, c.count]));
  for (const x of xs.slice(1)) assert.equal(byCell.get(`${x},${z}`) ?? 0, 1, `crossing counted once at ${x},${z}`);
  assert.equal(byCell.get(`${xs[0]},${z}`) ?? 0, 0, 'starting cell not counted');
}
{
  const { api, sim } = bootGame(11);
  const W = sim.GRID_W, z = 10, a = sim.grid[z * W + 5], b = sim.grid[z * W + 6];
  const v = { x: a.wx + 0.42, z: a.wz, path: [{ x: b.wx, z: b.wz }], pathIndex: 0, tx: b.wx, tz: b.wz, state: 'idle', _trafficCell: null };
  sim.moveAlongPath(v, 0.1, 2);
  const cells = api.traffic().cells;
  assert.equal(cells.find(c => c.x === 6 && c.z === z)?.count, 1, 'first movement crossing counted even when _trafficCell is null');
}
console.log('ROAD TRAFFIC PATH/CROSSING OK');
