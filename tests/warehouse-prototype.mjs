// Mechanism tests for the in-memory warehouse experiment prototype.
// These tests do not change production src/; they boot the same VM host used by experiments.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {bootGame} from '../experiments/game-api.mjs';
import {warehouseRuntimePatch, warehouseSourcePatch} from '../experiments/warehouse-prototype-patch.mjs';

const R = v => Math.round(v * 1000) / 1000;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const approx = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-5, `${msg || 'approx'}: ${a} vs ${b}`);

function bootWh({seed = 77, capacity = 60} = {}) {
  return bootGame(seed, {tutorial: false, ledger: false, sourcePatch: warehouseSourcePatch, experimentPatch: warehouseRuntimePatch({capacity})});
}
function ensureStorage(sim, b) { sim.experimentProbe.warehouses(); assert.ok(b.storage, 'warehouse storage initialized'); }
function seedWarehouse(sim, api, index = 0) {
  const s = api.sites('warehouse', 12)[index];
  assert.ok(s, 'warehouse site available');
  sim.seedBuild('warehouse', s[0], s[1]);
  const b = sim.buildings.filter(x => x.type === 'warehouse').at(-1);
  ensureStorage(sim, b);
  return b;
}
function walkableNear(sim, b, min = 1.8, max = 5) {
  const hall = sim.buildings.find(x => x.type === 'hall');
  let best = null, bestMargin = -Infinity;
  for (const t of sim.grid) {
    if (t.build) continue;
    if (!sim.experimentProbe.walkableAt(t.wx, t.wz)) continue;
    const d = Math.hypot(t.wx - b.x, t.wz - b.z);
    if (d < min || d > max) continue;
    const margin = Math.hypot(t.wx - hall.x, t.wz - hall.z) - d;
    if (margin > bestMargin) { bestMargin = margin; best = {x: t.wx, z: t.wz}; }
  }
  return best;
}
function clearVillager(sim, v) {
  sim.releaseVillager(v);
  v.state = 'idle'; v.job = null; v.path = []; v.wait = 0;
}
function groundTotal(sim, kind) {
  // Physical wood/ore outside buildings: central + warehouse stored + loose lots + building inputs.
  let sum = sim.experimentProbe.total(kind);
  for (const l of sim.groundLots) if (l.kind === kind) sum += Number(l.amount) || 0;
  for (const b of sim.buildings) sum += Math.max(0, Number(b.inputs?.[kind]) || 0);
  for (const v of sim.villagers) if (!v.lot && v.carry === kind) sum += Math.max(0, Number(v.carryAmount) || 0);
  return sum;
}

// 1. Definition: warehouse does not add food capacity, does not accept food, old barn remains food.
{
  const {sim, api} = bootWh({capacity: 30});
  const cap0 = sim.foodCap();
  seedWarehouse(sim, api);
  assert.equal(sim.foodCap(), cap0, 'industrial warehouse must not add food capacity');
  assert.deepEqual(Array.from(sim.experimentProbe.warehouseDef().storage.accepts), ['wood', 'ore']);
  const lot = {kind: 'food', foodKind: 'grain', amount: 2};
  const ap = sim.experimentProbe.stockpileApproach({x: 1.5, z: 1.5, lot});
  assert.ok(ap, 'grain has a food destination');
  assert.ok(!ap.store || ap.store.type !== 'warehouse', 'grain never selects industrial warehouse');
  const foodLots = sim.groundLots.filter(l => l.kind === 'food' || l.foodKind);
  assert.equal(foodLots.length, 0);
  // old barn still exists and is still food-only storage in defs
  assert.equal(sim.buildingDefs.barn.storageCapacity, 30);
  console.log('ok 1 warehouse definition / food isolation');
}

// 2. Output delivery picks the closer warehouse and conserves material.
{
  const {sim, api} = bootWh({capacity: 30});
  const wh = seedWarehouse(sim, api);
  const v = sim.villagers[0];
  const pos = walkableNear(sim, wh);
  assert.ok(pos, 'walkable tile near warehouse');
  v.x = pos.x; v.z = pos.z; clearVillager(sim, v);
  const lot = sim.experimentProbe.addLot({kind: 'wood', amount: 8, x: pos.x, z: pos.z, source: 'lumber'});
  const before = groundTotal(sim, 'wood');
  const pick = sim.experimentProbe.stockpileApproach({x: pos.x, z: pos.z, lot});
  assert.equal(pick.store, wh, 'nearest warehouse selected over depot');
  const path = sim.experimentProbe.pickupPath(v, lot);
  assert.ok(path, 'pickup path exists');
  assert.equal(sim.experimentProbe.reserveLot(v, lot, path), true);
  assert.equal(lot.store, wh);
  assert.equal(lot.reserved, 8);
  for (let i = 0; i < 40 && sim.groundLots.includes(lot); i++) api.advance(0.5);
  assert.equal(sim.groundLots.includes(lot), false, 'lot delivered');
  assert.equal(sim.experimentProbe.stockOf(wh.id, 'wood'), 8, 'warehouse received wood');
  approx(groundTotal(sim, 'wood'), before, 'wood conserved across transport');
  assert.equal(sim.resources.wood, 0, 'central stock not credited');
  console.log('ok 2 output delivery + conservation');
}

// 3. Capacity reservation and partial delivery: stored + reserved <= capacity; overflow stays on ground.
{
  const {sim, api} = bootWh({capacity: 30});
  const wh = seedWarehouse(sim, api);
  const v = sim.villagers[0];
  const pos = walkableNear(sim, wh);
  assert.ok(pos);
  v.x = pos.x; v.z = pos.z; clearVillager(sim, v);
  wh.storage.wood = 24; // 6 room left
  const lot = sim.experimentProbe.addLot({kind: 'ore', amount: 8, x: pos.x, z: pos.z, source: 'mine'});
  const before = groundTotal(sim, 'ore');
  const path = sim.experimentProbe.pickupPath(v, lot);
  assert.equal(sim.experimentProbe.reserveLot(v, lot, path), true);
  assert.equal(lot.store, wh);
  assert.equal(lot.reserved, 6, 'reservation capped by remaining room');
  const ws = sim.experimentProbe.warehouses()[0];
  assert.ok(ws.total + ws.reservedWood <= 30 + 1e-6, 'capacity invariant after reservation');
  const lot2 = sim.experimentProbe.addLot({kind: 'ore', amount: 4, x: pos.x, z: pos.z, source: 'mine'});
  const ap2 = sim.experimentProbe.stockpileApproach({x: pos.x, z: pos.z, lot: lot2});
  assert.ok(!ap2.store, 'second lot must not over-reserve full warehouse; routed to depot');
  sim.groundLots.splice(sim.groundLots.indexOf(lot2), 1);
  for (let i = 0; i < 80 && sim.experimentProbe.stockOf(wh.id, 'ore') < 6 - 1e-6; i++) api.advance(0.5);
  // partial delivery: 6 in warehouse, 2 remains as loose lot
  assert.equal(sim.experimentProbe.stockOf(wh.id, 'ore'), 6);
  const rem = sim.groundLots.find(l => l.kind === 'ore');
  assert.ok(rem, 'remaining lot stays on ground');
  approx(rem.amount, 2, 'remaining ore');
  approx(groundTotal(sim, 'ore'), before, 'ore conserved across partial delivery');
  assert.ok(sim.experimentProbe.warehouses()[0].total <= 30 + 1e-6);
  console.log('ok 3 capacity reservation + partial delivery');
}

// 4. Input supply picks source by full route and global totals include all warehouses.
{
  const {sim, api} = bootWh({capacity: 30});
  sim.resources.stone = 200; sim.resources.wood = 200;
  const bs = api.sites('blacksmith', 12)[0];
  sim.seedBuild('blacksmith', bs[0], bs[1]);
  const smith = sim.buildings.find(b => b.type === 'blacksmith');
  const wh = seedWarehouse(sim, api);
  wh.storage.ore = 4;
  sim.resources.ore = 6;
  const beforeOre = groundTotal(sim, 'ore');
  const oreTarget = sim.productionTargets().ore;
  assert.ok(oreTarget.stock >= 10 - 1e-6, 'warehouse ore counted in production target supply');
  const v = sim.villagers[0]; const vpos = walkableNear(sim, wh); v.x = vpos.x; v.z = vpos.z; clearVillager(sim, v);
  const lot = sim.experimentProbe.offerBuildingInputLot(v, smith, 'ore');
  assert.ok(lot, 'blacksmith ore batch created');
  assert.equal(lot.kind, 'ore');
  assert.equal(lot.amount, 2);
  assert.equal(sim.experimentProbe.stockOf(wh.id, 'ore'), 2, 'selected physical warehouse was debited');
  approx(sim.resources.ore, 6, 'central ore untouched');
  approx(groundTotal(sim, 'ore'), beforeOre, 'ore conserved before delivery');
  for (let i = 0; i < 30 && sim.groundLots.includes(lot); i++) api.advance(0.5);
  assert.equal(sim.groundLots.includes(lot), false);
  assert.ok((smith.inputs.ore || 0) >= 2 - 1e-6, 'ore delivered into blacksmith input buffer');
  approx(groundTotal(sim, 'ore'), beforeOre, 'ore conserved after delivery');

  // distributed global wood: 5 in central, 5+5 in two warehouses; no false shortage
  sim.buildings.filter(b => b.type === 'warehouse').forEach(b => b.storage && (b.storage.wood = 0));
  const wh2s = api.sites('warehouse', 24);
  // use legal seedBuild at distinct free sites
  let placed = 0;
  for (const s of wh2s) {
    if (placed >= 1) break;
    if (sim.buildings.some(b => b.x === s[0] && b.z === s[1])) continue;
    sim.seedBuild('warehouse', s[0], s[1]);
    const b = sim.buildings.at(-1); ensureStorage(sim, b);
    placed++;
  }
  const whs = sim.buildings.filter(b => b.type === 'warehouse');
  assert.ok(whs.length >= 2, 'two warehouses for distributed test');
  sim.resources.wood = 5; whs[0].storage.wood = 5; whs[1].storage.wood = 5;
  sim.resources.woodReserve = 0;
  approx(sim.p2.woodPolicy.available(), 15 - (sim.buildings.filter(b => b.progress < 1).reduce((n, b) => n + Math.max(0, (b.materialsRequired || 0) - (b.materialsDelivered || 0) - (b.materialsInTransit || 0)), 0)), 'wood policy totals all warehouses');
  const spent = sim.p2.woodPolicy.spend(7);
  assert.equal(spent, true);
  approx(sim.resources.wood + whs[0].storage.wood + whs[1].storage.wood, 8, 'spend draws central first then warehouses');
  console.log('ok 4 input source / global totals / distributed stock');
}

// 5. Distributed ore (1+1) does not produce a false full-batch shortage; construction uses warehouse and refunds on cancel.
{
  const {sim, api} = bootWh({capacity: 30});
  sim.resources.stone = 300;
  const bs = api.sites('blacksmith', 12)[0];
  sim.seedBuild('blacksmith', bs[0], bs[1]);
  const smith = sim.buildings.find(b => b.type === 'blacksmith');
  const whA = seedWarehouse(sim, api);
  let s2 = api.sites('warehouse', 16).find(s => !(s[0] === whA.x && s[1] === whA.z));
  sim.seedBuild('warehouse', s2[0], s2[1]);
  const whB = sim.buildings.at(-1); ensureStorage(sim, whB);
  assert.ok(whB.type === 'warehouse');
  whA.storage.ore = 1; whB.storage.ore = 1; sim.resources.ore = 0;
  const v = sim.villagers[0]; clearVillager(sim, v);
  const lotA = sim.experimentProbe.offerBuildingInputLot(v, smith, 'ore');
  assert.ok(lotA, 'partial warehouse batch accepted instead of false shortage');
  assert.equal(lotA.amount, 1);
  const v2 = sim.villagers[1]; clearVillager(sim, v2);
  const lotB = sim.experimentProbe.offerBuildingInputLot(v2, smith, 'ore');
  assert.ok(lotB, 'second partial warehouse batch accepted');
  assert.equal(lotB.amount, 1);
  approx(whA.storage.ore + whB.storage.ore, 0, 'both warehouse stocks debited');

  // construction source + cancel refund (fresh world without blacksmith interference)
  {
   const c = bootWh({capacity: 30});
   const csim = c.sim, capi = c.api;
   csim.resources.stone = 200; csim.resources.wood = 0;
   const whC = seedWarehouse(csim, capi);
   whC.storage.wood = 20;
   const clearSites = capi.sites('watch', 60).filter(s => {
     const cells = csim.footprintCells('watch', s[0], s[1], 0) || [];
     return cells.length && cells.every(t => t && t.type !== 'forest' && t.type !== 'rock' && t.type !== 'water' && !t.build);
   });
   assert.ok(clearSites.length, 'clear watch site available for clean construction test');
   const siteSpec = clearSites
     .map(s => [s[0], s[1]])
     .sort((a, b) => Math.hypot(a[0] - whC.x, a[1] - whC.z) - Math.hypot(b[0] - whC.x, b[1] - whC.z))[0];
   const br = capi.execute({type: 'build', building: 'watch', x: siteSpec[0], z: siteSpec[1], rot: 0});
   assert.equal(br.ok, true, 'watch construction site created');
   const site = csim.buildings.find(b => b.type === 'watch');
   const beforeWood = groundTotal(csim, 'wood');
   let sawWhSource = false, cancelled = false;
   for (let i = 0; i < 120 && site.progress < 1; i++) {
     capi.advance(0.5);
     for (const vv of csim.villagers) {
       if (vv.state === 'toSupply' && vv.job === site && vv.woodSourceStore === whC) sawWhSource = true;
       if (!cancelled && vv.state === 'toSite' && vv.job === site && vv.carry === 'wood' && (vv.woodSourceStore === whC || vv.woodSourceStore === null)) {
         const carry = vv.carryAmount;
         const inTransitBefore = site.materialsInTransit;
         const woodBeforeRelease = groundTotal(csim, 'wood');
         csim.releaseVillager(vv);
         cancelled = true;
         approx(site.materialsInTransit, Math.max(0, inTransitBefore - carry), 'cancel clears site in-transit');
         approx(groundTotal(csim, 'wood'), woodBeforeRelease, 'cancel refunds wood without loss');
       }
     }
   }
   assert.ok(sawWhSource, 'construction dispatcher chose warehouse wood source');
   assert.ok(cancelled, 'an in-flight construction load was cancelled for refund test');
   for (let i = 0; i < 160 && site.progress < 1; i++) capi.advance(0.5);
   assert.equal(site.progress, 1, 'watch construction completed from warehouse wood');
   approx(site.materialsDelivered, 9, 'watch consumed 9 wood');
   approx(groundTotal(csim, 'wood'), beforeWood - 9, 'construction consumed exactly delivered wood');
  }
  console.log('ok 5 distributed partial input / construction source + refund');
}

// 5b. Sorting-rack blacksmith keeps 4-ore/2-wood refill and falls back to one 2-ore batch.
{
  const {sim, api} = bootWh({capacity: 30});
  sim.resources.stone = 200; sim.resources.wood = 2;
  const bs = api.sites('blacksmith', 12)[0];
  sim.seedBuild('blacksmith', bs[0], bs[1]);
  const smith = sim.buildings.find(b => b.type === 'blacksmith');
  smith.variant = 'sortingRack';
  const wh = seedWarehouse(sim, api);
  wh.storage.ore = 3;
  const v = sim.villagers[0]; clearVillager(sim, v);
  const lotFallback = sim.experimentProbe.offerBuildingInputLot(v, smith, 'ore');
  assert.ok(lotFallback, 'fallback batch offered');
  assert.equal(lotFallback.amount, 2, '4-ore refill falls back to one 2-ore batch when only 3 ore exists');
  assert.equal(wh.storage.ore, 1);
  wh.storage.ore = 4;
  const v2 = sim.villagers[1]; clearVillager(sim, v2);
  const lotFull = sim.experimentProbe.offerBuildingInputLot(v2, smith, 'ore');
  assert.ok(lotFull);
  assert.equal(lotFull.amount, 4, 'sorting rack requests 4 ore when stock is available');
  assert.equal(wh.storage.ore, 0);
  const v3 = sim.villagers[2]; clearVillager(sim, v3);
  const lotWood = sim.experimentProbe.offerBuildingInputLot(v3, smith, 'wood');
  assert.ok(lotWood);
  assert.equal(lotWood.amount, 2, 'sorting rack wood refill is 2');
  approx(sim.resources.wood, 0, 'central wood debited for wood refill');
  console.log('ok 5b sorting-rack refill + fallback');
}

// 7. Shared footprint-boundary geometry covers all four warehouse sides (no hand-written
// east/south-only coordinates).
{
  const {sim, api} = bootWh({capacity: 60});
  assert.ok(api.sites('warehouse', 200).some(s => s[0] === 4 && s[1] === 2), 'fixed test site is legal');
  sim.seedBuild('warehouse', 4, 2);
  const wh = sim.buildings.filter(b => b.type === 'warehouse').at(-1);
  const p = sim.experimentProbe, v = sim.villagers[0];
  for (const w of sim.villagers) {
    if (w === v) continue;
    sim.releaseVillager(w); w.state = 'idle'; w.job = null; w.path = []; w.retryAt = 1e9;
  }
  clearVillager(sim, v);
  const boundary = p.accessApi().boundaryCells(wh);
  assert.equal(boundary.length, 12, '3x3 warehouse has 12 exterior boundary cells');
  const north = boundary.reduce((a, b) => (b.gz < a.gz || (b.gz === a.gz && b.gx < a.gx)) ? b : a);
  v.x = north.x; v.z = north.z;
  const ap = p.sourceApproach(v, wh);
  assert.ok(ap, 'warehouse stop approach exists');
  assert.ok(Math.abs(ap.x - north.x) < 1e-9 && Math.abs(ap.z - north.z) < 1e-9,
    'nearest north boundary stop is selectable (old east/south-only formula missed it)');
  console.log('ok 7 shared boundary exposes all four warehouse sides');
}

// 8. No-warehouse carrier fallback: when every free depot ring station is occupied by
// other returning haulers, an accepted-kind carrier still gets the shared depot fallback
// instead of an empty route (regression: prototype previously stranded wood/ore haulers).
{
  const {sim} = bootWh({capacity: 60});
  const geom = sim.depotGeometry();
  assert.ok(geom.ring.length >= 4 && geom.depot.length >= geom.ring.length);
  while (sim.villagers.length < geom.ring.length + 1) sim.spawnVillager();
  for (let i = 0; i < geom.ring.length; i++) {
    const t = sim.grid[geom.ring[i]];
    const w = sim.villagers[i];
    w.state = 'return'; w.job = null; w.path = [{x: t.wx, z: t.wz}];
    w.x = t.wx; w.z = t.wz;
    delete w.lot;
  }
  const carrier = sim.villagers[geom.ring.length];
  clearVillager(sim, carrier);
  const startTile = sim.grid[geom.ring[0]];
  carrier.x = startTile.wx; carrier.z = startTile.wz;
  carrier.lot = {kind: 'wood', amount: 1, x: startTile.wx, z: startTile.wz, store: null};
  const ap = sim.experimentProbe.stockpileApproach(carrier);
  assert.ok(ap, 'accepted-kind carrier gets fallback approach when free ring stations are full');
  assert.ok(Number.isFinite(ap.pathCost), 'fallback approach has a finite path cost');
  const k = Math.floor(ap.z + sim.HALF_Z) * sim.GRID_W + Math.floor(ap.x + sim.HALF_W);
  assert.ok(geom.depot.includes(k), 'fallback destination lies inside depot delivery cells');
  console.log('ok 8 no-warehouse hauling fallback when ring stations are occupied');
}

// 6. No warehouse: short run matches unpatched game decisions exactly (diagnostic field excluded)
// and the full persisted save state matches byte-for-byte after canonicalising volatile metadata.
{
  const canonicalSaveDigest = sim => {
    sim.save();
    const data = JSON.parse(sim.savedRaw);
    delete data.savedAt;
    if (data.world) delete data.world.id;
    return createHash('sha256').update(JSON.stringify(data)).digest('hex');
  };
  const a = bootGame(77, {tutorial: false, ledger: false});
  const b = bootWh({capacity: 60});
  const checkpoints = [];
  for (let i = 0; i < 10; i++) {
    a.api.advance(30); b.api.advance(30);
    if ([0, 1, 4, 9].includes(i)) {
      const da = canonicalSaveDigest(a.sim), db = canonicalSaveDigest(b.sim);
      checkpoints.push({t:(i+1)*30, digest:da, match:da===db});
    }
  }
  const saveParity = checkpoints.every(c => c.match);
  const oa = a.api.observe(), ob = b.api.observe();
  delete ob.production.targets.ore.warehouse; // extra read-only diagnostic field
  const observeParity = JSON.stringify(ob) === JSON.stringify(oa);
  assert.ok(saveParity, 'no-warehouse saves must match the unpatched world at every checkpoint');
  assert.ok(observeParity, 'no-warehouse behavior must be identical');
  // Negative control: a real state divergence must change the canonical digest.
  const beforeNeg = canonicalSaveDigest(b.sim);
  b.sim.experimentProbe.addLot({kind:'wood', amount:1, x:0, z:0, source:'lumber'});
  const afterNeg = canonicalSaveDigest(b.sim);
  assert.notEqual(beforeNeg, afterNeg, 'digest must detect a real state divergence');
  console.log('ok 6 no-warehouse behavior + full save digest parity + negative control', JSON.stringify(checkpoints.map(c=>({t:c.t,sha256:c.digest,match:c.match}))));
}

console.log('warehouse prototype mechanism tests passed');
