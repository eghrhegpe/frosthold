import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { BALANCE } from './balance-contracts.mjs';
import { fixtureSite, prepositionWorkshopWorker, watchWorkshopBatch } from './workshop-batch-fixture.mjs';

// 分料架铁匠铺（sortingRack）：原地升级只扩大单次补料批（1 炉 → 2 炉），
// 不改建筑对象、占地、炉数/工位、槽位容量与开工所需原料。
const seed = 37;
const stoneCost = 2;
function findSite(sim, api) {
  return fixtureSite({sim,api},'blacksmith');
}

// ============ A) 升级生命周期：下单、在途、存档、完工、防重复 ============
{
  const { sim, api } = bootGame(seed);
  const [x, z] = findSite(sim, api);
  assert.equal(api.execute({ type: 'build', building: 'blacksmith', variant: 'sortingRack', x, z }).code, 'blocked');
  assert.equal(api.execute({ type: 'buildArea', building: 'blacksmith', variant: 'sortingRack', cells: [[x, z]] }).code, 'blocked');
  sim.seedBuild('blacksmith', x, z);
  const old = sim.buildings.at(-1), id = old.id;
  const action = { type: 'upgradeBlacksmith', buildingId: id };
  const legal = () => api.legalActions().actions.find(a => a.type === action.type && a.buildingId === id);
  const observed = () => api.observe().buildings.find(b => b.id === id);
  assert.equal(observed().label, '铁匠铺');
  assert.equal(observed().variant, null);
  const listed = legal();
  assert.ok(listed && listed.cost.stone === stoneCost && /单次补料/.test(listed.effect));
  assert.equal(api.execute({ type: 'upgradeHouse', buildingId: id }).code, 'blocked');
  assert.equal(api.execute({ type: 'upgradeGranary', buildingId: id }).code, 'blocked');

  sim.resources.stone = stoneCost - 1;
  assert.equal(legal().allowed, false);
  assert.equal(api.execute(action).code, 'shortage');
  assert.equal(sim.resources.stone, stoneCost - 1);
  assert.equal(old.upgradeProgress, undefined);

  sim.resources.stone = 10;
  assert.equal(legal().allowed, true);
  assert.ok(api.execute({ type: 'setActive', buildingId: id, active: false }).ok);
  assert.equal(api.execute(action).code, 'blocked');
  assert.ok(api.execute({ type: 'setActive', buildingId: id, active: true }).ok);
  assert.ok(api.execute(action).ok);
  assert.equal(sim.resources.stone, 10 - stoneCost);
  assert.equal(api.execute(action).code, 'blocked');
  assert.equal(legal(), undefined);

  // 改造期间仍是正常铁匠铺：进度不倒退，变体未变。
  assert.equal(old.progress, 1);
  assert.equal(old.active, true);
  for (let i = 0; i < 1200 && old.upgradeProgress < .25; i++) sim.stepWorld(.05);
  assert.ok(old.upgradeProgress >= .25 && old.upgradeProgress < 1);
  assert.equal(old.variant, undefined);
  assert.equal(observed().label, '铁匠铺');

  sim.save();
  const next = bootGame(seed, { nativeRaw: sim.savedRaw });
  const b = next.sim.buildings.find(q => q.id === id);
  assert.equal(b.upgradeProgress, old.upgradeProgress);
  assert.ok(b.site);
  assert.equal(b.variant, undefined);

  // 完工前挂着一批真实在途补料：完工后仍送回同一座铁匠铺，且按新缓存收下。
  for (let i = 0; i < 1400 && b.upgradeProgress < .9; i++) next.sim.stepWorld(.05);
  assert.ok(b.upgradeProgress >= .9 && b.upgradeProgress < 1);
  next.sim.resources.ore = 8;
  b.inputs = b.inputs || { ore: 0, wood: 0 };
  b.inputs.ore = 0; b.inputs.wood = 0;
  const worker = next.sim.villagers[0];
  const lot = next.sim.offerBuildingInputLot(worker, b, 'ore');
  assert.ok(lot && lot.amount === 2, '完工前仍按普通铁匠铺 2 矿下单');
  worker.lot = null; worker.state = 'idle'; worker.path = []; worker.job = null;
  const carrier = { lot };
  const mesh = b.mesh, wood = b.inputs.wood;
  for (let i = 0; i < 600 && !b.variant; i++) next.sim.stepWorld(.05);
  assert.equal(b.variant, 'sortingRack');
  assert.equal(b.upgradeProgress, undefined);
  assert.equal(b.site, null);
  assert.notEqual(b.mesh, mesh);
  assert.equal(b.progress, 1);
  assert.equal(lot.dest, b);
  assert.equal(lot.amount, 2);
  assert.equal(b.inputs.wood, wood);
  assert.ok(next.sim.footprintCells('blacksmith', x, z, 0).every(t => t.build === b));
  const ob = next.api.observe().buildings.find(q => q.id === id);
  assert.equal(ob.label, '分料架铁匠铺');
  assert.equal(ob.variant, 'sortingRack');
  assert.equal(ob.upgradeProgress, undefined);
  const oreBefore = b.inputs.ore;
  next.sim.finishLot(carrier);
  assert.equal(b.inputs.ore, oreBefore + 2);
  assert.ok(!next.sim.groundLots.includes(lot));

  // 升级后不能再升第二次，也不能用别种升级动作处理它。
  assert.equal(next.api.execute(action).code, 'blocked');
  assert.equal(next.api.execute({ type: 'upgradeHouse', buildingId: id }).code, 'blocked');
  const legalAfter = next.api.legalActions().actions.find(a => a.type === action.type && a.buildingId === id);
  assert.equal(legalAfter, undefined);

  next.sim.save();
  const done = bootGame(seed, { nativeRaw: next.sim.savedRaw });
  const restored = done.sim.buildings.find(q => q.id === id);
  assert.equal(restored.variant, 'sortingRack');
  assert.equal(restored.upgradeProgress, undefined);
  assert.equal(restored.inputs.ore, b.inputs.ore);
  assert.equal(done.api.observe().buildings.find(q => q.id === id).label, '分料架铁匠铺');
}

// ============ B) 补料批：普通 2 矿/1 木 → 分料架 4 矿/2 木；容量与开工所需不变 ============
{
  const { sim, api } = bootGame(seed);
  const siteA = findSite(sim, api);
  sim.seedBuild('blacksmith', siteA[0], siteA[1]);
  const upgraded = sim.buildings.at(-1);
  const siteB = findSite(sim, api);
  sim.seedBuild('blacksmith', siteB[0], siteB[1]);
  const plain = sim.buildings.at(-1);
  sim.resources.stone = 10;
  assert.ok(api.execute({ type: 'upgradeBlacksmith', buildingId: upgraded.id }).ok);
  for (let i = 0; i < 2000 && !upgraded.variant; i++) sim.stepWorld(.05);
  assert.equal(upgraded.variant, 'sortingRack');
  assert.equal(plain.variant, undefined);
  assert.ok(sim.save());
  const productionRoot=sim.savedRaw;
  // Same native world and material recipe, only the existing upgrade differs.
  const forgeBatch=(id,checkStop=false)=>{
    const game=bootGame(seed,{nativeRaw:productionRoot}),{sim}=game,b=sim.buildings.find(q=>q.id===id);
    const expected=BALANCE.recipes.blacksmith;
    Object.assign(b.inputs,expected.inputs);
    sim.resources.happiness=100; sim.resources.toolWear=0;
    b.stopAt=2; // explicit fixture order: one new tool from one stocked tool
    if(checkStop){
      sim.resources.tools=2;
      const v=prepositionWorkshopWorker(game,b),batch=watchWorkshopBatch(game,b,v,'tool');
      assert.equal(batch.status().reason,'stockReached');
      assert.throws(()=>batch.runToDrop(1),/stockReached/);
      batch.tick();
      assert.notEqual(v.job,b);
      assert.equal(batch.lots().length,0);
      for(const [key,amount] of Object.entries(expected.inputs))assert.equal(b.inputs[key],amount);
    }
    sim.resources.tools=1;
    const v=prepositionWorkshopWorker(game,b),batch=watchWorkshopBatch(game,b,v,'tool');
    const ticks=batch.runToDrop(250),[lot]=batch.lots();
    assert.equal(batch.lots().length,1);
    assert.equal(lot.produced,expected.outputs.tools);
    assert.equal(lot.received,0);
    assert.equal(sim.resources.tools,1);
    for(const key of Object.keys(expected.inputs))assert.equal(b.inputs[key],0);
    const actual=sim.groundLots.find(l=>l.id===lot.id);
    assert.ok(actual);
    if(!actual.worker)assert.ok(sim.offerPickup(sim.villagers[1],[actual],new Set(),false,false),'no reachable tool carrier');
    batch.runToReceipt(lot.id,expected.outputs.tools,1200);
    assert.equal(sim.resources.tools,1+expected.outputs.tools);
    assert.ok(!sim.groundLots.some(l=>l.id===lot.id));
    return ticks;
  };
  const normalTicks=forgeBatch(plain.id,true), rackTicks=forgeBatch(upgraded.id);
  assert.equal(rackTicks,normalTicks,'refill upgrade must not speed up forging');
  console.log('smithy physical batch+receipt and stock guard OK; work ticks '+normalTicks+' → '+rackTicks);

  let vi = 0;
  function clearInputs(b) { b.inputs = { ore: 0, wood: 0 }; sim.groundLots.length = 0; }
  function actor() {
    const v = sim.villagers[vi++ % sim.villagers.length];
    v.lot = null; v.path = []; v.state = 'idle'; v.job = null;
    return v;
  }
  function offer(b, key, ore, wood) {
    clearInputs(b);
    sim.resources.ore = ore; sim.resources.wood = wood;
    const lot = sim.offerBuildingInputLot(actor(), b, key);
    return { amount: lot ? lot.amount : 0, ore: sim.resources.ore, wood: sim.resources.wood };
  }

  const plainOre = offer(plain, 'ore', 8, 50);
  assert.equal(plainOre.amount, 2);
  assert.equal(plainOre.ore, 6);
  const plainWood = offer(plain, 'wood', 8, 50);
  assert.equal(plainWood.amount, 1);
  assert.equal(plainWood.wood, 49);

  const rackOre = offer(upgraded, 'ore', 8, 50);
  assert.equal(rackOre.amount, 4);
  assert.equal(rackOre.ore, 4);
  const rackWood = offer(upgraded, 'wood', 8, 50);
  assert.equal(rackWood.amount, 2);
  assert.equal(rackWood.wood, 48);

  // 全村矿石不够一整次翻倍补料时退回旧的一批（2 矿），不会把矿石锁在堆场。
  const fallback = offer(upgraded, 'ore', 3, 50);
  assert.equal(fallback.amount, 2);
  assert.equal(fallback.ore, 1);
  const none = offer(upgraded, 'ore', 1, 50);
  assert.equal(none.amount, 0);

  // 槽位容量不变：矿 8、木 2；已装 6 矿时只剩 2 空位，只能补 2 矿（不是整份 4）。
  clearInputs(upgraded);
  sim.resources.ore = 8; sim.resources.wood = 50;
  upgraded.inputs.ore = 6;
  const partial = sim.offerBuildingInputLot(actor(), upgraded, 'ore');
  assert.equal(partial?.amount, 2);
  assert.equal(sim.resources.ore, 6);
  // 木槽容量 2：已有 1 木时只剩 1 空位，按 1 木补。
  clearInputs(upgraded);
  sim.resources.ore = 8; sim.resources.wood = 50;
  upgraded.inputs.wood = 1;
  const woodRoom = sim.offerBuildingInputLot(actor(), upgraded, 'wood');
  assert.equal(woodRoom?.amount, 1);
  // 矿槽满 8 后不能再收。
  clearInputs(upgraded);
  sim.resources.ore = 8; sim.resources.wood = 50;
  upgraded.inputs.ore = 8;
  assert.equal(sim.offerBuildingInputLot(actor(), upgraded, 'ore'), null);
}

console.log('smithy upgrade passed (2 → 4 ore / 1 → 2 wood per refill)');
