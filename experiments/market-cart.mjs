import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';

const dt = 0.05;
const batchCount = 12;

function run(staffLimit) {
  const {sim} = bootGame(719, {
    experimentPatch: `
      globalThis.__experimentProbe = {
        makeLots(tile, count) {
          for(let i=0;i<count;i++){
            groundLots.push({id:groundLotId(),x:tile.wx,z:tile.wz,kind:'stone',amount:1,since:gameTime});
          }
          markDispatchDirty('marketCartExperiment');
        },
        reachable(tile) { return findPath(1.8,1.8,tile.wx,tile.wz).length>0; },
        cartWorkers() { return villagers.filter(villagerUsesCart); },
      };
    `,
  });
  const plot = sim.grid.find(t => sim.canPlace('market', t.wx, t.wz, 0));
  assert.ok(plot, 'market needs a legal footprint');
  sim.seedBuild('market', plot.wx, plot.wz);
  const market = sim.buildings.find(b => b.type === 'market');
  assert.ok(market);
  for (const b of sim.buildings) b.active = b === market;
  market.staffLimit = staffLimit;
  market.active = staffLimit > 0;
  sim.raidTimer = 1e6;
  const tile = sim.grid.filter(t => t.type === 'grass' && !t.build)
    .sort((a,b) => Math.hypot(b.wx-1.8,b.wz-1.8)-Math.hypot(a.wx-1.8,a.wz-1.8))
    .find(sim.experimentProbe.reachable);
  assert.ok(tile);
  for (let i=0;i<300;i++) sim.stepWorld(dt);
  assert.equal(market.workers.length, staffLimit);
  sim.experimentProbe.makeLots(tile,batchCount);
  const initial = sim.resources.stone;
  let elapsed = 0;
  let haulingSeconds = 0;
  let cartSeconds = 0;
  let peakCarts = 0;
  for (let i=0;i<4800 && sim.resources.stone-initial<batchCount;i++) {
    sim.stepWorld(dt);
    elapsed += dt;
    const carts = sim.experimentProbe.cartWorkers().length;
    peakCarts = Math.max(peakCarts,carts);
    cartSeconds += carts*dt;
    haulingSeconds += sim.villagers.filter(v => v.lot).length*dt;
  }
  assert.equal(sim.resources.stone-initial,batchCount);
  assert.equal(sim.groundLots.filter(l => l.kind==='stone').length,0);
  assert.equal(peakCarts,staffLimit);
  return {staffLimit,elapsed:+elapsed.toFixed(2),haulingSeconds:+haulingSeconds.toFixed(2),
    cartSeconds:+cartSeconds.toFixed(2),peakCarts};
}

console.table([0,2,3].map(run));
