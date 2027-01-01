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
