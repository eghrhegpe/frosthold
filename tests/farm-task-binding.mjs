import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const seed = 37;
const probe = 'globalThis.__experimentProbe={captureProductionCycle,restoreProductionCycle};';
const boot = (nativeRaw) => bootGame(seed, {tutorial:false, experimentPatch:probe, ...(nativeRaw ? {nativeRaw} : {})});
const a = boot(), {sim} = a;
sim.seedBuild('well', 2, 1);
sim.seedBuild('plot', 1, 2);
const plot = sim.buildings.at(-1);
plot.sown = [{id:'beans', batchId:9021, heat:0, start:sim.gameTime}];
plot.sownYears = [sim.year];
sim.setSeasonForWorkTest(1);
sim.setSeasonTimeForWorkTest(0);
Object.assign(sim.resources, {happiness:100, tools:10, toolWear:0, autoFarm:false});
const v = sim.villagers[0];
for(const b of sim.buildings)b.workers=[];
for(const actor of sim.villagers)Object.assign(actor, {
  state:'idle', job:null, path:[], retryAt:0, readyAt:actor===v?0:10000
});
assert.ok(sim.assignProduction(v, null, false, new Set()));
assert.equal(v.job, plot);
assert.equal(v.farmAction, 'irrigate');
Object.assign(v, {state:'working', wait:0, path:[], x:plot.x+1, z:plot.z+1, tx:plot.x+1, tz:plot.z+1});
const tick = ({sim:s}) => {
  s.stepVillagers(.05);
  s.setTimeForWorkTest(s.gameTime + .05);
  s.setSeasonTimeForWorkTest(s.seasonTime + .05);
};
for(let i=0;i<20;i++)tick(a);
const record = sim.experimentProbe.captureProductionCycle(v);
assert.equal(record.farmAction,'irrigate');
assert.equal(record.cropBatch,9021);
assert.ok(record.wait>.95);

const hot = a.snapshot.capture();
const b = boot();
assert.ok(b.snapshot.restore(hot).ok);
const bv = b.sim.villagers[0], bp = b.sim.buildings.find(x=>x.id===plot.id);
assert.equal(bv.job,bp);
assert.equal(bv.cropBatchId,9021);
assert.equal(bv.farmAction,'irrigate');
assert.equal(bv.wait,v.wait);
tick(a); tick(b);
assert.equal(bv.wait,v.wait,'valid unchanged crop resumes partial work');
assert.equal(b.sim.resources.toolWear,sim.resources.toolWear);
console.log('PASS FTB1 same-action same-batch hot snapshot preserves progress and tool wear');

plot.sown[0].heat = 72;
assert.equal(sim.experimentProbe.captureProductionCycle(v),null,'save must not relabel irrigation time as harvest');
sim.save();
const raw = sim.savedRaw;
assert.ok(!(JSON.parse(raw).productionCycles||[]).some(r=>r?.jobId===plot.id));
const c = boot(raw), cp = c.sim.buildings.find(x=>x.id===plot.id);
assert.equal(cp.sown[0].batchId,9021);
assert.notEqual(cp.sown[0].irrigated,true);
assert.ok(!c.sim.villagers.some(w=>w.job===cp&&w.wait>0));
const oldWear = sim.resources.toolWear;
tick(a);
assert.equal(v.wait,0);
assert.notEqual(v.farmAction,'irrigate');
assert.equal(sim.resources.toolWear,oldWear,'invalidated work must not consume wear');
console.log('PASS FTB2 maturity before save and next tick neither migrates progress nor charges wear');

bp.sown[0].batchId++;
assert.equal(b.sim.experimentProbe.captureProductionCycle(bv),null,'same action on different batch is new work');
b.sim.experimentProbe.restoreProductionCycle(bv,record);
assert.equal(bv.wait,0,'cycle cannot restore across batch replacement');
console.log('PASS FTB3 same-action crop replacement invalidates cycle capture and restore');
