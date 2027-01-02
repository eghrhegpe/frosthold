// Formal industrial warehouse V1 tests: production code only, no prototype runtime patch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bootGame} from '../experiments/game-api.mjs';

const near = (a, b, eps = 1e-5) => Math.abs(a - b) <= eps;
const approx = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-5, `${msg || 'approx'}: ${a} vs ${b}`);
let lotSeq = 900000;

function boot(seed = 11) {
  const out = bootGame(seed, {tutorial: false, ledger: false});
  // Strict fresh world is deterministic and has only the hall.
  return out;
}
function clearVillager(sim, v) {
  sim.releaseVillager(v);
  v.state = 'idle'; v.job = null; v.path = []; v.wait = 0;
  v.carry = null; v.carryAmount = 0; v.lot = null; delete v.woodSourceStore;
}
function whSite(sim, api) {
  const sites = api.sites('warehouse', 120);
  for (const s of sites) {
    const cells = sim.footprintCells('warehouse', s[0], s[1], 0) || [];
    if (cells.length && cells.every(t => t && !t.build && !t.road && t.type !== 'water')) return [s[0], s[1]];
  }
  throw new Error('no free warehouse site');
}
function seedWarehouse(sim, api) {
  const s = whSite(sim, api);
  sim.seedBuild('warehouse', s[0], s[1]);
  const b = sim.buildings.filter(x => x.type === 'warehouse').at(-1);
  assert.ok(b && b.storage && b.accept, 'warehouse storage initialized');
  return b;
}
function addLot(sim, spec) {
  const l = {id: ++lotSeq, since: sim.gameTime - 2, ...spec};
  sim.groundLots.push(l);
  return l;
}
function groundTotal(sim, kind) {
  let sum = Math.max(0, Number(sim.resources[kind]) || 0);
  for (const b of sim.buildings) {
    if (b.type === 'warehouse' && b.progress >= 1) sum += Math.max(0, Number(b.storage?.[kind]) || 0);
    else sum += Math.max(0, Number(b.inputs?.[kind]) || 0);
  }
  for (const l of sim.groundLots) if (l.kind === kind) sum += Math.max(0, Number(l.amount) || 0);
  for (const v of sim.villagers) if (v.carry === kind) sum += Math.max(0, Number(v.carryAmount) || 0);
  for (const b of sim.buildings) if (b.progress < 1) sum += Math.max(0, Number(b.materialsDelivered) || 0) * (kind === 'wood' ? 1 : 0);
  return sum;
}
function walkableNear(sim, b, min = 2, max = 6) {
  let best = null, margin = -Infinity;
  const hall = sim.buildings.find(x => x.type === 'hall');
  for (const t of sim.grid) {
    if (t.build) continue;
    if (t.type === 'water') continue;
    const d = Math.hypot(t.wx - b.x, t.wz - b.z);
    if (d < min || d > max) continue;
    const m = Math.hypot(t.wx - hall.x, t.wz - hall.z) - d;
    if (m > margin) { margin = m; best = {x: t.wx, z: t.wz}; }
  }
  return best;
}

// 1. Definition, model registration, UI row, legal build action, food isolation.
{
  const {sim, api} = boot(11);
  const def = sim.buildingDefs.warehouse;
  assert.equal(def.label, '工业堆场');
  assert.deepEqual(JSON.parse(JSON.stringify(def.cost)), {wood: 8, stone: 5});
  assert.equal(def.w, 3); assert.equal(def.d, 3); assert.equal(def.jobs, 0);
  assert.equal(def.storage.capacity, 60);
  assert.deepEqual(Array.from(def.storage.accepts), ['wood', 'stone', 'ore']);
  assert.ok(sim.buildingDefs.warehouse && sim.p2.pages.newBuild.some(r => r[0] === 'warehouse'));
  const mesh = sim.buildings.find(b => b.type === 'hall').mesh;
  assert.ok(mesh, 'world meshes booted'); // model registration is exercised by seedBuild below
  const row = sim.p2.pages.newBuild.find(r => r[0] === 'warehouse');
  assert.ok(row && /8 木材 \+ 5 石料/.test(row[2]), 'build menu row present with cost');
  sim.resources.wood = 100; sim.resources.stone = 100;
  const build = api.legalActions().actions.find(a => a.type === 'build' && a.building === 'warehouse');
  assert.ok(build && build.allowed && build.funded, 'legal build action lists warehouse');
  assert.deepEqual(JSON.parse(JSON.stringify(build.cost)), {wood: 8, stone: 5});
  const foodCap0 = sim.foodCap();
  const wh = seedWarehouse(sim, api);
  assert.equal(sim.foodCap(), foodCap0, 'warehouse adds no food capacity');
  for (const kind of ['wood', 'stone', 'ore']) assert.equal(sim.p2.isWarehouseAccept(wh, kind), true);
  const foodLot = {kind: 'food', foodKind: 'grain', amount: 2};
  const foodAp = sim.stockpileApproach({x: 1.5, z: 1.5, lot: foodLot});
  assert.ok(!foodAp || !foodAp.store || foodAp.store.type !== 'warehouse', 'food never selects industrial warehouse');
  const whAp = sim.stockpileApproach({x: wh.x + 1.5, z: wh.z, lot: {kind: 'ore', amount: 1}});
  assert.ok(whAp && whAp.store === wh, 'ore selects nearby warehouse');
  console.log('ok 1 definition / model / legal build / food isolation');
}

// 2. Legal GameAPI construction, stone/wood payment, completion, observe + accept toggle action.
{
  const {sim, api} = boot(11);
  sim.resources.wood = 100; sim.resources.stone = 100;
  const build = api.legalActions().actions.find(a => a.type === 'build' && a.building === 'warehouse');
  const s = build.sites[0];
  const res = api.execute({type: 'build', building: 'warehouse', x: s[0], z: s[1], rot: 0});
  assert.equal(res.ok, true, 'warehouse placed legally');
  const wh = sim.buildings.find(b => b.type === 'warehouse');
  assert.ok(wh && wh.progress < 1);
  approx(sim.resources.stone, 95, 'stone cost paid at placement from central');
  for (let i = 0; i < 160 && wh.progress < 1; i++) api.advance(0.5);
  assert.equal(wh.progress, 1, 'warehouse construction completes through normal supply');
  approx(sim.resources.wood, 92, '8 wood consumed through construction delivery');
  // Site had no accept actions; completed warehouse exposes three independent switches.
  const obs = api.observe();
  const wb = obs.buildings.find(b => b.id === wh.id);
  assert.ok(wb.warehouse, 'observe exposes warehouse block');
  assert.equal(wb.warehouse.capacity, 60);
  assert.deepEqual(JSON.parse(JSON.stringify(wb.warehouse.accept)), {wood: true, stone: true, ore: true});
  const acts = api.legalActions().actions.filter(a => a.type === 'setWarehouseAccept' && a.buildingId === wh.id);
  assert.equal(acts.length, 3, 'three accept switches are legal actions');
  const off = api.execute({type: 'setWarehouseAccept', buildingId: wh.id, kind: 'ore', enabled: false});
  assert.equal(off.ok, true);
  assert.equal(sim.p2.isWarehouseAccept(wh, 'ore'), false);
  assert.equal(api.observe().buildings.find(b => b.id === wh.id).warehouse.accept.ore, false);
  const offRevision=api.observe().revision;
  assert.notEqual(offRevision,obs.revision,'accept policy changes decision revision without advancing time');
  const oreAction=api.legalActions().actions.find(a=>a.type==='setWarehouseAccept'&&a.buildingId===wh.id&&a.kind==='ore');
  assert.equal(oreAction.current,false);assert.equal(oreAction.enabled,true);
  const detail = sim.buildingDetails(wh)[1];
  assert.ok(detail.includes('各物资占用'), 'building detail shows per-item occupancy');
  assert.ok(detail.includes('在途'), 'building detail shows in-transit reservation');
  assert.ok(detail.includes('剩余'), 'building detail shows remaining capacity');
  assert.ok(detail.includes('已停收'), 'building detail explains stopped reception');
  const bad = api.execute({type: 'setWarehouseAccept', buildingId: wh.id, kind: 'food', enabled: false});
  assert.equal(bad.ok, false, 'unsupported kind rejected');
  assert.equal(api.revision(),offRevision,'rejected switch leaves decision revision unchanged');
  sim.save();
  const cold=bootGame(11,{nativeRaw:sim.savedRaw,tutorial:false,ledger:false});
  assert.equal(cold.api.observe().revision,offRevision,'native read preserves acceptance revision');
  assert.ok(api.execute({type:'setWarehouseAccept',buildingId:wh.id,kind:'ore',enabled:true}).ok);
  assert.equal(api.revision(),obs.revision,'restoring all-open policy restores baseline revision');
  console.log('ok 2 legal build / completion / GameAPI switches');
}

// 3. Output deposit routing, capacity reservation, shared capacity, filters and in-transit reserved arrival.
{
  const {sim, api} = boot(11);
  const wh = seedWarehouse(sim, api);
  const v = sim.villagers[0];
  clearVillager(sim, v);
  const pos = walkableNear(sim, wh);
  assert.ok(pos);
  v.x = pos.x; v.z = pos.z;
  const lot = addLot(sim, {kind: 'wood', amount: 8, x: pos.x, z: pos.z, source: 'lumber'});
  const before = groundTotal(sim, 'wood');
  const pick = sim.stockpileApproach({x: pos.x, z: pos.z, lot});
  assert.equal(pick.store, wh, 'nearest warehouse selected over central depot');
  assert.equal(sim.reserveLot(v, lot, null), true);
  assert.equal(lot.store, wh);
  assert.equal(lot.reserved, 8);
  for (let i = 0; i < 80 && sim.groundLots.includes(lot); i++) api.advance(0.5);
  assert.equal(sim.groundLots.includes(lot), false, 'lot delivered');
  approx(wh.storage.wood, 8);
  approx(sim.resources.wood, 0);
  approx(groundTotal(sim, 'wood'), before, 'wood conserved');

  // Shared capacity: reserved wood blocks overfill; ore partially fills the remaining 5 slots.
  wh.storage.wood = 55;
  const v2 = sim.villagers[1]; clearVillager(sim, v2); v2.x = pos.x; v2.z = pos.z;
  const oreLot = addLot(sim, {kind: 'ore', amount: 8, x: pos.x, z: pos.z, source: 'mine'});
  const oreBefore = groundTotal(sim, 'ore');
  const oreAp = sim.stockpileApproach({x: pos.x, z: pos.z, lot: oreLot});
  assert.equal(oreAp.store, wh);
  assert.equal(sim.reserveLot(v2, oreLot, null), true);
  assert.equal(oreLot.reserved, 5, 'reservation capped by shared remaining capacity');
  const byKind = sim.industrialWarehouseReservedByKind(wh);
  approx(byKind.ore, 5, 'per-kind reserved reports in-transit ore');
  approx(byKind.wood, 0, 'per-kind reserved has no stale wood');
  approx(sim.industrialWarehouseRoom(wh, 'stone', null), 0, 'room reports zero when shared capacity is full');
  const v3 = sim.villagers[2]; clearVillager(sim, v3); v3.x = pos.x; v3.z = pos.z;
  const oreLot2 = addLot(sim, {kind: 'stone', amount: 3, x: pos.x, z: pos.z, source: 'stonePit'});
  const ap2 = sim.stockpileApproach({x: pos.x, z: pos.z, lot: oreLot2});
  assert.notEqual(ap2.store, wh, 'full warehouse is not offered to another lot');
  sim.groundLots.splice(sim.groundLots.indexOf(oreLot2), 1);
  for (let i = 0; i < 100 && (wh.storage.ore || 0) < 5 - 1e-6; i++) api.advance(0.5);
  approx(wh.storage.ore, 5, 'partial ore delivery fills room');
  assert.ok(wh.storage.wood + wh.storage.ore <= 60 + 1e-6, 'shared capacity invariant');
  const rem = sim.groundLots.find(l => l.kind === 'ore');
  assert.ok(rem, 'overflow ore stays on ground');
  approx(rem.amount, 3);
  approx(groundTotal(sim, 'ore'), oreBefore, 'ore conserved across partial delivery');

  // Closing ore reception keeps existing stock and blocks new inbound lots.
  sim.p2.setWarehouseAccept(wh, 'ore', false);
  approx(wh.storage.ore, 5, 'closing filter does not destroy stock');
  const v4 = sim.villagers[3]; clearVillager(sim, v4); v4.x = pos.x; v4.z = pos.z;
  const blockedLot = addLot(sim, {kind: 'ore', amount: 1, x: pos.x, z: pos.z, source: 'mine'});
  const blockedAp = sim.stockpileApproach({x: pos.x, z: pos.z, lot: blockedLot});
  assert.notEqual(blockedAp?.store, wh, 'closed ore filter blocks new deposit');
  sim.groundLots.splice(sim.groundLots.indexOf(blockedLot), 1);
  // Outbound remains legal while reception is closed.
  sim.resources.stone = 200;
  const bsSite = api.sites('blacksmith', 12)[0];
  sim.seedBuild('blacksmith', bsSite[0], bsSite[1]);
  const smith = sim.buildings.find(b => b.type === 'blacksmith');
  wh.storage.ore = 2;
  clearVillager(sim, v4);
  const inputLot = sim.offerBuildingInputLot(v4, smith, 'ore');
  assert.ok(inputLot && inputLot.amount === 2, 'closed reception still allows withdrawing existing ore');
  approx(wh.storage.ore, 0, 'outbound debits real warehouse stock');

  // In-transit lot reserved before closing still arrives into its reserved slot (isolated fresh world).
  {
    const fresh = boot(11);
    const fsim = fresh.sim, fapi = fresh.api;
    const fwh = seedWarehouse(fsim, fapi);
    const fv = fsim.villagers[0]; clearVillager(fsim, fv);
    const fpos = walkableNear(fsim, fwh);
    fv.x = fpos.x; fv.z = fpos.z;
    const transit = addLot(fsim, {kind: 'ore', amount: 2, x: fpos.x, z: fpos.z, source: 'mine'});
    assert.equal(fsim.reserveLot(fv, transit, null), true);
    assert.equal(transit.store, fwh);
    fsim.p2.setWarehouseAccept(fwh, 'ore', false);
    for (let i = 0; i < 80 && fsim.groundLots.includes(transit); i++) fapi.advance(0.5);
    approx(fwh.storage.ore, 2, 'reserved in-transit lot completes after closing reception');
    assert.equal(fsim.groundLots.includes(transit), false);
  }
  console.log('ok 3 output routing / capacity / partial / filter / in-transit');
}

// 4. Input supply batches: no false fragmenting when local has none, top-up partial when local has 1.
{
  const {sim, api} = boot(11);
  sim.resources.stone = 300;
  const bsSite = api.sites('blacksmith', 12)[0];
  sim.seedBuild('blacksmith', bsSite[0], bsSite[1]);
  const smith = sim.buildings.find(b => b.type === 'blacksmith');
  const wh = seedWarehouse(sim, api);
  const v = sim.villagers[0]; clearVillager(sim, v);
  const v2 = sim.villagers[1]; clearVillager(sim, v2);
  // Only 1 ore in the world, blacksmith has 0: must wait for a full recipe batch (fixes 20->38 trips).
  wh.storage.ore = 1; sim.resources.ore = 0;
  assert.equal(sim.offerBuildingInputLot(v, smith, 'ore'), null, 'no partial dispatch from zero local stock');
  approx(wh.storage.ore, 1);
  const stockTarget = sim.productionTargets().ore;
  assert.ok(stockTarget.stock >= 1 - 1e-6, 'production target total includes warehouse ore');
  // A second ore makes a full batch in one warehouse -> one 2-ore trip.
  wh.storage.ore = 2;
  const full = sim.offerBuildingInputLot(v, smith, 'ore');
  assert.ok(full && full.amount === 2, 'full 2-ore batch dispatched from warehouse');
  approx(wh.storage.ore, 0);
  // Local already has 1 ore: taking the remaining 1 is a legal top-up.
  sim.groundLots.splice(sim.groundLots.indexOf(full), 1); clearVillager(sim, v);
  smith.inputs = {...(smith.inputs || {}), ore: 1};
  wh.storage.ore = 1;
  const top = sim.offerBuildingInputLot(v, smith, 'ore');
  assert.ok(top && top.amount === 1, 'local 1 ore permits topping up 1 ore');
  approx(wh.storage.ore, 0);
  // Distributed 1+1 with local 0 is not a false full-batch shortage (accepts two 1-ore batches).
  sim.groundLots.splice(sim.groundLots.indexOf(top), 1); clearVillager(sim, v);
  smith.inputs = {...(smith.inputs || {}), ore: 0};
  const whB = seedWarehouse(sim, api);
  wh.storage.ore = 1; whB.storage.ore = 1; sim.resources.ore = 0;
  const partA = sim.offerBuildingInputLot(v, smith, 'ore');
  const partB = sim.offerBuildingInputLot(v2, smith, 'ore');
  assert.ok(partA && partB && partA.amount === 1 && partB.amount === 1, 'distributed 1+1 moves as two batches');
  approx(wh.storage.ore + whB.storage.ore, 0);

  // Sorting rack keeps 4-ore refill and falls back to one 2-ore batch when only 3 exist.
  for (const l of sim.groundLots.slice()) sim.groundLots.splice(sim.groundLots.indexOf(l), 1);
  clearVillager(sim, v); clearVillager(sim, v2);
  smith.variant = 'sortingRack';
  wh.storage.ore = 3; whB.storage.ore = 0;
  const fallback = sim.offerBuildingInputLot(v, smith, 'ore');
  assert.ok(fallback && fallback.amount === 2, 'sorting rack falls back to 2-ore batch');
  wh.storage.ore = 4;
  const v3 = sim.villagers[2]; clearVillager(sim, v3);
  const big = sim.offerBuildingInputLot(v3, smith, 'ore');
  assert.ok(big && big.amount === 4, 'sorting rack requests 4 ore when full stock exists');
  // Wood input uses warehouse stock and woodPolicy totals.
  sim.resources.wood = 0; wh.storage.wood = 2;
  clearVillager(sim, v);
  const woodLot = sim.offerBuildingInputLot(v, smith, 'wood');
  assert.ok(woodLot && woodLot.amount === 2, 'blacksmith wood input sourced from warehouse');
  approx(wh.storage.wood, 0);
  console.log('ok 4 input batch integrity / top-up / distributed / sorting rack / wood');
}

// 5. Construction uses warehouse wood; stone is spent only when upgrading the wooden watch tower; cancellation refunds to source; completion conserves.
{
  const {sim, api} = boot(11);
  sim.resources.wood = 0; sim.resources.stone = 0;
  const wh = seedWarehouse(sim, api);
  wh.storage.wood = 20; wh.storage.stone = 20;
  const clearSites = api.sites('watch', 80).filter(s => {
    const cells = sim.footprintCells('watch', s[0], s[1], 0) || [];
    return cells.length && cells.every(t => t && t.type !== 'forest' && t.type !== 'rock' && t.type !== 'water' && !t.build);
  }).sort((a, b) => Math.hypot(a[0] - wh.x, a[1] - wh.z) - Math.hypot(b[0] - wh.x, b[1] - wh.z));
  assert.ok(clearSites.length);
  const beforeWood = groundTotal(sim, 'wood');
  const beforeStone = groundTotal(sim, 'stone');
  const br = api.execute({type: 'build', building: 'watch', x: clearSites[0][0], z: clearSites[0][1], rot: 0});
  assert.equal(br.ok, true, 'wooden watch construction site created');
  const site = sim.buildings.find(b => b.type === 'watch');
  const stonePaid = beforeStone - groundTotal(sim, 'stone');
  assert.equal(stonePaid, 0, 'wooden watch costs no stone upfront');
  let sawWhSource = false, cancelled = false;
  for (let i = 0; i < 160 && site.progress < 1; i++) {
    api.advance(0.5);
    for (const vv of sim.villagers) {
      if (vv.state === 'toSupply' && vv.job === site && vv.woodSourceStore === wh) sawWhSource = true;
      if (!cancelled && vv.state === 'toSite' && vv.job === site && vv.carry === 'wood' && vv.woodSourceStore === wh) {
        const woodBefore = groundTotal(sim, 'wood');
        const transitBefore = site.materialsInTransit, carry = vv.carryAmount;
        sim.releaseVillager(vv);
        cancelled = true;
        approx(site.materialsInTransit, Math.max(0, transitBefore - carry), 'cancel clears in-transit');
        approx(groundTotal(sim, 'wood'), woodBefore, 'cancel refunds wood to warehouse without loss');
      }
    }
  }
  assert.ok(sawWhSource, 'construction dispatcher chose warehouse wood source');
  assert.ok(cancelled, 'in-flight construction load cancelled for refund test');
  for (let i = 0; i < 180 && site.progress < 1; i++) api.advance(0.5);
  assert.equal(site.progress, 1, 'watch completed from warehouse wood');
  const woodBeforeFinal = groundTotal(sim, 'wood');
  // At completion the delivered wood has become construction progress (wood delivered count is in groundTotal helper).
  // Removing the site's delivered credit reveals exactly 9 consumed.
  approx(site.materialsDelivered, 9);
  assert.ok(wh.storage.wood >= 0);
  // 石基升级在原址进行，升级石料同样从工业堆场扣款。
  const stoneBeforeUpgrade = groundTotal(sim, 'stone');
  const up = api.execute({type: 'upgradeWatch', buildingId: site.id});
  assert.equal(up.ok, true, 'watch stone upgrade paid from warehouse stone');
  approx(stoneBeforeUpgrade - groundTotal(sim, 'stone'), 5, 'watch upgrade drew 5 stone from warehouse');
  assert.ok(wh.storage.stone <= 15, 'warehouse stone debited for watch upgrade');
  // woodPolicy generic spend: central first, then warehouses.
  sim.resources.wood = 3; wh.storage.wood = 4;
  assert.equal(sim.p2.woodPolicy.spend(5), true);
  approx(sim.resources.wood, 0, 'spend drains central first');
  approx(wh.storage.wood, 2, 'spend then drains warehouse');
  // Direct stone spend across warehouse (used by roads/upgrades after shortage checks).
  sim.resources.stone = 1; wh.storage.stone = 4;
  approx(sim.industrialSpendCentralFirst('stone', 3), 3);
  approx(sim.resources.stone, 0);
  approx(wh.storage.stone, 2);
  console.log('ok 5 construction supply / cancel refund / wood & stone spending');
}

// 6. Demolition releases stock and unbinds in-transit lots; save/load preserves storage, switches, bindings.
{
  const {sim, api, worldSeed} = boot(11);
  const wh = seedWarehouse(sim, api);
  wh.storage.wood = 4; wh.storage.stone = 3; wh.storage.ore = 2;
  sim.p2.setWarehouseAccept(wh, 'stone', false);
  sim.p2.setWarehouseAccept(wh, 'ore', true);
  const pos = walkableNear(sim, wh);
  const inTransit = addLot(sim, {kind: 'ore', amount: 2, x: pos.x, z: pos.z, store: wh, reserved: 2});
  // save/load round trip before demolition
  sim.save();
  const savedRaw = sim.savedRaw;
  assert.ok(savedRaw && /"storeId"/.test(savedRaw) && /"accept"/.test(savedRaw), 'save stores warehouse fields and storeId');
  const loaded = bootGame(worldSeed, {nativeRaw: savedRaw, tutorial: false, ledger: false});
  const lsim = loaded.sim;
  const lwh = lsim.buildings.find(b => b.type === 'warehouse');
  assert.ok(lwh, 'warehouse persists after load');
  approx(lwh.storage.wood, 4); approx(lwh.storage.stone, 3); approx(lwh.storage.ore, 2);
  assert.equal(lsim.p2.isWarehouseAccept(lwh, 'stone'), false, 'closed switch persists');
  assert.equal(lsim.p2.isWarehouseAccept(lwh, 'wood'), true);
  const llot = lsim.groundLots.find(l => l.kind === 'ore' && l.store && l.store.type === 'warehouse');
  assert.ok(llot, 'in-transit lot rebinds to persisted warehouse by stable id');
  assert.equal(llot.store.id, lwh.id);
  approx(llot.reserved, 2);
  assert.equal(llot.storeId, undefined, 'temporary storeId removed after binding');

  // Demolition on original sim: stored materials return to central, inbound lot loses binding and retargets central.
  const beforeTotals = {wood: groundTotal(sim, 'wood'), stone: groundTotal(sim, 'stone'), ore: groundTotal(sim, 'ore')};
  const r = api.execute({type: 'demolish', buildingId: wh.id});
  assert.equal(r.ok, true, 'warehouse demolition allowed with stock and in-transit lot');
  assert.equal(sim.buildings.some(b => b.id === wh.id), false);
  approx(sim.resources.wood, beforeTotals.wood, 'stored wood released to central');
  approx(sim.resources.stone, beforeTotals.stone, 'stored stone released to central');
  approx(sim.resources.ore, beforeTotals.ore - 2, 'only in-transit ore remains outside central');
  assert.equal(inTransit.store, undefined, 'in-transit lot binding cleared');
  assert.equal(inTransit.reserved, undefined);
  approx(groundTotal(sim, 'ore'), beforeTotals.ore, 'ore total conserved after demolition');
  const ap = sim.stockpileApproach({x: pos.x, z: pos.z, lot: inTransit});
  assert.ok(!ap || !ap.store, 'unbound lot now falls back to central depot');
  console.log('ok 6 demolition release / save-load persistence');
}

// 7. Multiple warehouse competition and demolished/fake-store fallback to central.
{
  const {sim, api} = boot(11);
  const a = seedWarehouse(sim, api);
  const b = seedWarehouse(sim, api);
  a.storage.wood = 60; // full: cannot accept more
  for (const w of sim.villagers) { sim.releaseVillager(w); w.state = 'idle'; w.job = null; w.path = []; w.retryAt = 1e9; }
  const v = sim.villagers[0]; clearVillager(sim, v);
  const pos = walkableNear(sim, b);
  v.x = pos.x; v.z = pos.z;
  const lot = addLot(sim, {kind: 'ore', amount: 1, x: pos.x, z: pos.z, source: 'mine'});
  const ap = sim.stockpileApproach({x: pos.x, z: pos.z, lot});
  assert.ok(ap && ap.store === b, 'full warehouse loses competition to the available warehouse');
  // Fake/removed warehouse binding: approach falls back to central; finish deposits centrally without loss.
  sim.groundLots.splice(sim.groundLots.indexOf(lot), 1);
  const ghost = {type: 'warehouse', id: 99999, progress: 1, removed: true, x: 999, z: 999,
    storage: {wood: 0, stone: 0, ore: 0}, accept: {wood: true, stone: true, ore: true}};
  const orphan = addLot(sim, {kind: 'ore', amount: 2, x: pos.x, z: pos.z, store: ghost, reserved: 2});
  const oap = sim.stockpileApproach({x: pos.x, z: pos.z, lot: orphan});
  assert.ok(oap && !oap.store, 'removed warehouse binding falls back to central');
  const beforeOre = groundTotal(sim, 'ore');
  const worker = sim.villagers[1]; clearVillager(sim, worker);
  worker.lot = orphan; orphan.worker = worker;
  sim.finishLot(worker);
  assert.equal(sim.groundLots.includes(orphan), false);
  approx(groundTotal(sim, 'ore'), beforeOre, 'orphan lot credited to central without loss');
  console.log('ok 7 warehouse competition / removed-store fallback');
}


// 8. Central staging stations occupied must not route ore to a distant warehouse.
// The central depot still has storage capacity; occupancy is a waiting cost, not a capacity loss.
{
  const {sim, api} = boot(11);
  // Choose a far warehouse site so the old buggy behavior (only warehouse candidate) is observable.
  const farSite = api.sites('warehouse', 200)
    .map(s => ({s, d: Math.hypot(s[0] - sim.depotCenter.x, s[1] - sim.depotCenter.z)}))
    .filter(o => o.d > 7)
    .sort((a, b) => b.d - a.d)[0];
  assert.ok(farSite, 'far warehouse site exists');
  sim.seedBuild('warehouse', farSite.s[0], farSite.s[1]);
  const wh = sim.buildings.filter(b => b.type === 'warehouse').at(-1);
  assert.ok(wh && wh.progress >= 1);
  for (const v of sim.villagers) clearVillager(sim, v);
  // Occupy every free central ring station with synthetic working villagers.
  const geom = sim.depotGeometry();
  const fakes = [];
  for (const k of geom.ring) {
    const t = sim.grid[k];
    fakes.push({x: t.wx, z: t.wz, state: 'working', path: [], job: null, lot: null, carry: null, carryAmount: 0});
  }
  sim.villagers.push(...fakes);
  try {
    // A neutral lot near the village center: central depot is much closer than the far warehouse.
    let lotPos = null;
    for (const t of sim.grid) {
      if (t.build || t.type === 'water') continue;
      if (Math.hypot(t.wx - sim.depotCenter.x, t.wz - sim.depotCenter.z) < 3.5) { lotPos = {x: t.wx, z: t.wz}; break; }
    }
    assert.ok(lotPos, 'walkable lot position near center');
    const lot = addLot(sim, {kind: 'ore', amount: 2, x: lotPos.x, z: lotPos.z, source: 'mine'});
    const ap = sim.stockpileApproach({x: lotPos.x, z: lotPos.z, lot});
    assert.ok(ap, 'deposit approach exists');
    assert.ok(!ap.store, 'crowded central ring still selects central shared fallback, not far warehouse');
    assert.ok((ap.pathCost || 0) < Math.hypot(wh.x - lotPos.x, wh.z - lotPos.z), 'central fallback is nearer than far warehouse');
    // When a warehouse actually is near the lot, it still wins over the central fallback.
    const near = api.sites('warehouse', 120)
      .map(s => { const w = {x: s[0], z: s[1]}; return {x: s[0], z: s[1], d: Math.hypot(s[0] - lotPos.x, s[1] - lotPos.z)}; })
      .sort((a, b) => a.d - b.d)[0];
    const prevLen = sim.buildings.length;
    sim.seedBuild('warehouse', near.x, near.z);
    const nearWh = sim.buildings.slice(prevLen).find(b => b.type === 'warehouse');
    if (nearWh) {
      const nearLot = addLot(sim, {kind: 'ore', amount: 2, x: near.x + 1.5, z: near.z, source: 'mine'});
      const nearAp = sim.stockpileApproach({x: nearLot.x, z: nearLot.z, lot: nearLot});
      assert.equal(nearAp && nearAp.store, nearWh, 'near warehouse still beats central fallback when closer');
    }
  } finally {
    for (const f of fakes) { const i = sim.villagers.indexOf(f); if (i >= 0) sim.villagers.splice(i, 1); }
  }
  console.log('ok 8 crowded central ring vs distant warehouse competition');
}


// 9. Regression on the real F3 midgame fixture: central ring cells can be covered by
// buildings while still reporting freeStation=true (occupancy checks villagers only).
// With an active warehouse candidate, those unreachable ring cells must not let the
// warehouse win: the central shared depot cells compete in the same shortest-path pass.
{
  const raw = fs.readFileSync('experiments/fixtures/wilderness/f3-mid719-32.json', 'utf8');
  const {sim, api} = bootGame(719, {nativeRaw: raw, tutorial: false, ledger: false});
  const geom = sim.depotGeometry();
  assert.ok(geom.ring.length > 0, 'fixture has central ring');
  assert.ok(geom.ring.every(k => { const t = sim.grid[k]; return t.build || t.type === 'water'; }),
    'fixture central ring is covered by buildings/water (unwalkable but freeStation-true candidates)');
  const site = api.sites('warehouse', 300)
    .map(s => ({s, d: Math.hypot(s[0] - sim.depotCenter.x, s[1] - sim.depotCenter.z)}))
    .filter(o => o.d > 8)
    .sort((a, b) => b.d - a.d)[0];
  assert.ok(site, 'far warehouse site exists on F3 fixture');
  const prevLen = sim.buildings.length;
  sim.seedBuild('warehouse', site.s[0], site.s[1]);
  const wh = sim.buildings.slice(prevLen).find(b => b.type === 'warehouse');
  assert.ok(wh && wh.progress >= 1, 'far warehouse active');
  let lotPos = null;
  for (const t of sim.grid) {
    if (t.build || t.type === 'water' || t.type === 'rock') continue; // rock may be impassable; use plain walkable
    if (Math.hypot(t.wx - sim.depotCenter.x, t.wz - sim.depotCenter.z) < 5) { lotPos = {x: t.wx, z: t.wz}; break; }
  }
  assert.ok(lotPos, 'walkable lot near center');
  const lot = addLot(sim, {kind: 'ore', amount: 2, x: lotPos.x, z: lotPos.z, source: 'mine'});
  const ap = sim.stockpileApproach({x: lotPos.x, z: lotPos.z, lot});
  assert.ok(ap, 'central shared approach exists');
  assert.ok(!ap.store, 'unreachable ring cells must not route ore to far warehouse');
  console.log('ok 9 unreachable central ring cells vs reachable far warehouse');
}


// 10. Food shared-depot fallback must compete with a reachable granary when central ring
// candidates are occupied (freeStation=false) or unwalkable (freeStation=true).
{
  const raw = fs.readFileSync('experiments/fixtures/wilderness/f3-mid719-32.json', 'utf8');
  const {sim} = bootGame(719, {nativeRaw: raw, tutorial: false, ledger: false});
  sim.villagers.length = 0;
  const geom = sim.depotGeometry();
  const fakes = [];
  for (const k of geom.ring) {
    const t = sim.grid[k];
    if (t.build && t.build.type === 'plot') {
      fakes.push({x: t.wx, z: t.wz, state: 'working', path: [], job: null, lot: null, carry: null, carryAmount: 0});
    }
  }
  assert.ok(fakes.length > 0, 'fixture has walkable plot ring tiles to occupy');
  sim.villagers.push(...fakes);
  sim.seedBuild('granary', 5, 7);
  const granary = sim.buildings.filter(b => b.type === 'granary').at(-1);
  assert.ok(granary && granary.progress >= 1);
  let pos = null;
  for (const t of sim.grid) {
    if (t.build || t.type === 'water' || t.type === 'rock') continue;
    const d = Math.hypot(t.wx - sim.depotCenter.x, t.wz - sim.depotCenter.z);
    if (d > 5 && d < 10) { pos = {x: t.wx, z: t.wz}; break; }
  }
  assert.ok(pos, 'walkable lot position outside the ring');
  const lot = {id: 999991, kind: 'rawGrain', foodKind: 'grain', amount: 2, since: sim.gameTime - 2};
  const v = {x: pos.x, z: pos.z, state: 'idle', path: [], lot};
  const ap = sim.stockpileApproach(v);
  assert.ok(ap, 'food delivery approach exists');
  assert.ok(!ap.store, 'far granary must not beat the reachable shared central depot fallback');
  console.log('ok 10 food shared central fallback vs far granary');
}

// 11. Two adjacent warehouses sharing a boundary cell keep an eligible warehouse identity
// when reachableApproach keys goals by grid cell.
{
  const {sim, api} = boot(11);
  for (const v of sim.villagers) clearVillager(sim, v);
  sim.seedBuild('warehouse', -6, 0);
  sim.seedBuild('warehouse', -2, 0);
  const wss = sim.buildings.filter(b => b.type === 'warehouse');
  assert.equal(wss.length, 2, 'two warehouses seeded');
  const [a, b] = wss;
  // The shared gap column between the two 3x3 footprints is a boundary cell for both.
  const aCells = sim.footprintCells('warehouse', a.x, a.z, a.rot || 0);
  const bCells = sim.footprintCells('warehouse', b.x, b.z, b.rot || 0);
  assert.ok(aCells.length && bCells.length);
  const v = sim.villagers[0]; clearVillager(sim, v);
  const lot = addLot(sim, {kind: 'ore', amount: 2, x: -4.5, z: 0, source: 'mine'});
  v.x = -4.5; v.z = 0;
  const ap = sim.stockpileApproach({x: -4.5, z: 0, lot});
  assert.ok(ap && (ap.store === a || ap.store === b), 'shared boundary selects one eligible warehouse');
  assert.equal(sim.reserveLot(v, lot, null), true);
  assert.equal(lot.store, ap.store, 'lot binds to the selected warehouse identity');
  approx(sim.industrialWarehouseReservedTotal(lot.store, lot), 0);
  assert.equal(sim.industrialWarehouseReservedTotal(ap.store, null), 2, 'reservation charged to chosen store only');
  // Reverse building order: still a valid eligible binding on the same shared cell.
  sim.buildings.reverse();
  const lot2 = addLot(sim, {kind: 'ore', amount: 2, x: -4.5, z: 0, source: 'mine'});
  const ap2 = sim.stockpileApproach({x: -4.5, z: 0, lot: lot2});
  assert.ok(ap2 && (ap2.store === a || ap2.store === b), 'reversed order still binds an eligible warehouse');
  console.log('ok 11 adjacent warehouse shared boundary identity');
}

// 12. In-transit warehouse lifecycle: pausing does not strand reserved delivery;
// demolition/destination removal and cancellation conserve material and release reservations.
{
  const {sim, api} = boot(11);
  const wh = seedWarehouse(sim, api);
  const v = sim.villagers[0]; clearVillager(sim, v);
  const pos = walkableNear(sim, wh);
  v.x = pos.x; v.z = pos.z;
  const lot = addLot(sim, {kind: 'ore', amount: 2, x: pos.x, z: pos.z, source: 'mine'});
  const before = groundTotal(sim, 'ore');
  assert.equal(sim.reserveLot(v, lot, null), true);
  assert.equal(lot.store, wh);
  const paused = api.execute({type: 'setActive', buildingId: wh.id, active: false});
  assert.equal(paused.ok, true, 'warehouse paused during transit');
  for (let i = 0; i < 100 && sim.groundLots.includes(lot); i++) api.advance(0.5);
  assert.equal(sim.groundLots.includes(lot), false, 'reserved in-transit lot still arrives at paused warehouse');
  approx(wh.storage.ore, 2, 'paused warehouse holds arrived stock');
  approx(groundTotal(sim, 'ore'), before, 'ore conserved through paused arrival');

  // Cancellation of a bound warehouse haul clears binding/reservation and keeps ground stock.
  assert.equal(api.execute({type: 'setActive', buildingId: wh.id, active: true}).ok, true, 'reactivate warehouse before new binding');
  const v2 = sim.villagers[1]; clearVillager(sim, v2);
  v2.x = pos.x; v2.z = pos.z;
  const lot2 = addLot(sim, {kind: 'wood', amount: 2, x: pos.x, z: pos.z, source: 'lumber'});
  const beforeWood = groundTotal(sim, 'wood');
  assert.equal(sim.reserveLot(v2, lot2, null), true);
  assert.equal(lot2.store, wh);
  assert.equal(sim.industrialWarehouseReservedTotal(wh, null), 2);
  sim.releaseVillager(v2);
  assert.equal(lot2.store, undefined, 'cancelled lot loses warehouse binding');
  assert.equal(lot2.reserved, undefined, 'cancelled lot releases reservation');
  assert.equal(sim.groundLots.includes(lot2), true, 'cancelled lot remains on ground');
  approx(groundTotal(sim, 'wood'), beforeWood, 'cancelled wood conserved');

  // Destination building demolished while input batch is in transit: refund to central without loss.
  sim.resources.stone = 300;
  const bsSite = api.sites('blacksmith', 12)[0];
  sim.seedBuild('blacksmith', bsSite[0], bsSite[1]);
  const smith = sim.buildings.find(b => b.type === 'blacksmith');
  wh.storage.ore = 2;
  const v3 = sim.villagers[2]; clearVillager(sim, v3);
  const oreBefore = groundTotal(sim, 'ore');
  const inputLot = sim.offerBuildingInputLot(v3, smith, 'ore');
  assert.ok(inputLot && inputLot.dest === smith && v3.lot === inputLot, 'in-transit input batch bound to smith');
  assert.equal(api.execute({type: 'demolish', buildingId: smith.id}).ok, true, 'destination demolished in transit');
  sim.finishLot(v3);
  assert.equal(sim.groundLots.includes(inputLot), false, 'failed-destination batch settled');
  assert.equal(v3.lot, null, 'carrier released after destination loss');
  approx(groundTotal(sim, 'ore'), oreBefore, 'ore returns to central without loss');
  console.log('ok 12 in-transit pause / cancel / destination-demolished lifecycle');
}

// 13. Warehouse demolished while a bound lot is in transit: finish settles to central without loss.
{
  const {sim, api} = boot(11);
  const wh = seedWarehouse(sim, api);
  const v = sim.villagers[0]; clearVillager(sim, v);
  const pos = walkableNear(sim, wh);
  v.x = pos.x; v.z = pos.z;
  const lot = addLot(sim, {kind: 'ore', amount: 2, x: pos.x, z: pos.z, source: 'mine'});
  const before = groundTotal(sim, 'ore');
  assert.equal(sim.reserveLot(v, lot, null), true);
  assert.equal(api.execute({type: 'demolish', buildingId: wh.id}).ok, true);
  assert.equal(lot.store, undefined, 'bound lot unbound on demolition');
  sim.finishLot(v);
  assert.equal(sim.groundLots.includes(lot), false);
  approx(groundTotal(sim, 'ore'), before, 'ore conserved after in-transit warehouse demolition');
  console.log('ok 13 in-transit warehouse demolition settlement');
}

console.log('industrial warehouse V1 tests passed');
