// G2 第三年期末仓储构成诊断（29 人合法 G2 存档 t=4320）：
// 区分“标称容量 270 是否真的满”“仓内/面粉/本地缓存占用”“在途预留”“原粮为磨坊保留的 12 格余量”
// 以及短时推进下运输/认领吞吐，解释仓内 230、地面 39.1、foodCap 270 的实际含义。
// 用法：node experiments/food-growth-50/diagnose-g2-storage.mjs [--save=...] [--out=...] [--advance=120]
import fs from 'node:fs';
import path from 'node:path';
import {bootGame} from '../game-api.mjs';

const REPO = process.env.FROSTHOLD_HEAD || path.resolve(import.meta.dirname, '../..');
const argv = process.argv.slice(2);
const arg = (name, def) => {
  const hit = argv.find(a => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return def;
  return hit === '--' + name ? true : hit.slice(name.length + 3);
};
const SAVE = path.resolve(String(arg('save', path.join(REPO, 'experiments/fixtures/food-growth-50/pop29-g2-legacy-save-4320.json'))));
const OUT = path.resolve(String(arg('out', path.join(REPO, 'experiments/fixtures/food-growth-50/g2-storage-diagnose.json'))));
const ADVANCE = Math.max(0, Number(arg('advance', 120)));

const round = (v, n = 3) => Number.isFinite(Number(v)) ? Number(Number(v).toFixed(n)) : v;
const sum = arr => arr.reduce((a, b) => a + (Number(b) || 0), 0);
const h = bootGame(2027, {challenge: true, tutorial: false, nativeRaw: fs.readFileSync(SAVE, 'utf8')});
const {api, sim} = h;
const t0 = sim.gameTime;

function snapshot() {
  const obs = api.observe();
  const facts = sim.storageFacts();
  const grams = sim.granaries();
  const lots = sim.groundLots.map(l => {
    const worker = l.worker ? {id: l.worker.id ?? null, state: l.worker.state ?? null, role: l.worker.role ?? l.worker.job?.role ?? null} : null;
    return {
      id: l.id, kind: l.kind, foodKind: l.foodKind ?? null, amount: round(l.amount, 4),
      x: round(l.x, 2), z: round(l.z, 2), age: round(sim.gameTime - (l.since ?? sim.gameTime), 2),
      worker, reserved: l.reserved ?? 0, mill: !!l.mill, dest: l.dest ? (l.dest.type ?? l.dest.id ?? true) : null,
      store: l.store ? (l.store.id ?? true) : null,
      roomForThisLot: round(sim.storageRoom(null, l), 4),
      globalRoomForLot: round(sim.storageGlobalRoomForLot(l), 4),
      localRoom: round(sim.storageLocalRoom(null, l), 4),
      canStore: !!sim.storageCanStoreLot(l),
    };
  });
  const rawLots = lots.filter(l => l.kind === 'rawGrain');
  const foodLots = lots.filter(l => l.foodKind);
  const foodTypes = {...(sim.resources.foodTypes || {})};
  return {
    t: round(sim.gameTime),
    year: sim.year, season: sim.seasonIndex, pop: sim.villagers.length,
    foodCap: round(sim.foodCap()),
    depotFoodCapacity: 270,
    granaries: grams.map(b => ({id: b.id, type: b.type, x: b.x, z: b.z, capacity: sim.storedFood ? (b.type === 'granary' ? (b.storageCapacity ?? null) : null) : null, foodStock: b.foodStock ?? 0, flourStock: b.flourStock ?? 0, progress: b.progress, active: b.active !== false})),
    resources: {food: round(sim.resources.food), flour: round(sim.resources.flour), foodTypes: Object.fromEntries(Object.entries(foodTypes).map(([k, v]) => [k, round(v)])), foodTypesSum: round(sum(Object.values(foodTypes)))},
    observeStorage: obs.storage,
    facts: {
      capacityTotal: round(facts.capacityTotal), foodStockTotal: round(facts.foodStockTotal), flourStockTotal: round(facts.flourStockTotal),
      depotFood: round(facts.depotFood), depotFlour: round(facts.depotFlour), depotReserved: round(facts.depotReserved),
      depotBase: round(facts.depotBase), globalReserved: round(facts.globalReserved), globalUsed: round(facts.globalUsed),
      flourInput_cachedInBuildings: round(facts.flourInput), millGrain: round(facts.millGrain),
    },
    queries: {
      storageLocalRoom_null: round(sim.storageLocalRoom(null)),
      storageLocalRoomScan_null: round(sim.storageLocalRoomScan(null)),
      storageGlobalUsed: round(sim.storageGlobalUsed()),
      storageGlobalUsedScan: round(sim.storageGlobalUsedScan()),
      storageGlobalLeft: round(sim.storageGlobalLeft()),
      storageRoom_null: round(sim.storageRoom(null)),
      storageRoomScan_null: round(sim.storageRoomScan(null)),
      reservedFood_undefined: round(sim.reservedFood(undefined)),
      reservedFood_null: round(sim.reservedFood(null)),
      reservedFoodScan_undefined: round(sim.reservedFoodScan(undefined)),
      foodLotBacklog: sim.foodLotBacklog(),
      millGrainTotal: round(sim.millGrainTotal()),
      millSupplyGlobalReady: typeof sim.millSupplyGlobalReady === 'function' ? sim.millSupplyGlobalReady() : null,
      flourCommitted: typeof sim.flourCommitted === 'function' ? round(sim.flourCommitted()) : null,
      buildingInputTotal_flour: round(sim.buildingInputTotal('flour')),
      buildingInputIncomingTotal_flour: typeof sim.buildingInputIncomingTotal === 'function' ? round(sim.buildingInputIncomingTotal('flour')) : null,
    },
    ground: {
      totalLots: lots.length,
      foodLots: foodLots.length, foodLotAmount: round(sum(foodLots.map(l => l.amount))),
      rawLots: rawLots.length, rawAmount: round(sum(rawLots.map(l => l.amount))),
      woodLots: lots.filter(l => l.kind === 'wood').length, woodAmount: round(sum(lots.filter(l => l.kind === 'wood').map(l => l.amount))),
      allFoodLotsClaimed: foodLots.filter(l => !!l.worker).length,
      allFoodLotsReservedSum: round(sum(foodLots.map(l => l.reserved))),
      rawLotsAllCanStore: rawLots.every(l => l.canStore),
      rawRoomForEachLot: [...new Set(rawLots.map(l => l.roomForThisLot))],
      rawGlobalRoomForEachLot: [...new Set(rawLots.map(l => l.globalRoomForLot))],
      lots,
    },
    workers: obs.labor,
    needs: {annualFoodDemand: obs.needs?.annualFoodDemand, foodCoverageSeconds: obs.needs?.foodCoverageSeconds, storage: obs.needs?.storage},
    foodBuildings: sim.buildings.filter(b => ['mill', 'bakery'].includes(b.type)).map(b => ({id: b.id, type: b.type, x: b.x, z: b.z, progress: b.progress, active: b.active !== false, crew: b.workers?.length ?? 0, inputs: b.inputs ? {...b.inputs} : {}, millGrain: b.millGrain ?? 0, foodStock: b.foodStock ?? 0, flourStock: b.flourStock ?? 0})),
    villagersStates: summarizeVillagers(),
  };
}
function summarizeVillagers() {
  const counts = {};
  for (const v of sim.villagers) {
    const k = [v.role || '-', v.state || '-', v.job ? (typeof v.job === 'string' ? v.job : v.job.type || v.job.kind || 'job') : '-'].join('|');
    counts[k] = (counts[k] || 0) + 1;
  }
  return {total: sim.villagers.length, counts, carryingLot: sim.villagers.filter(v => v.lot).length, traveling: sim.villagers.filter(v => v.state === 'traveling' || v.state === 'toPickup').length};
}

const initial = snapshot();
const advanceLog = [];
let firstClaimedAt = null, firstGroundDropAt = null, lastRawClearedAt = null;
const initialRaw = initial.ground.rawAmount;
const deliveriesStart = JSON.parse(JSON.stringify(sim.deliveries || {}));
if (ADVANCE > 0) {
  const checkpoints = new Set([1, 2, 5, 10, 15, 20, 30, 45, 60, 75, 90, 120].filter(x => x <= ADVANCE));
  checkpoints.add(ADVANCE);
  let lastSampleT = 0;
  for (let sec = 1; sec <= ADVANCE; sec++) {
    api.advance(1);
    const rawLots = sim.groundLots.filter(l => l.kind === 'rawGrain');
    const rawAmt = sum(rawLots.map(l => l.amount));
    const claimed = rawLots.filter(l => l.worker).length;
    if (firstClaimedAt == null && claimed > 0) firstClaimedAt = round(sim.gameTime - t0);
    if (firstGroundDropAt == null && rawAmt < initialRaw - 1e-6) firstGroundDropAt = round(sim.gameTime - t0);
    if (lastRawClearedAt == null && rawLots.length === 0) lastRawClearedAt = round(sim.gameTime - t0);
    if (checkpoints.has(sec)) {
      const s = snapshot();
      advanceLog.push({
        elapsed: sec, t: s.t, food: s.resources.food, used: s.observeStorage.used,
        groundRaw: s.ground.rawAmount, rawLots: s.ground.rawLots, rawClaimed: s.ground.lots.filter(l => l.kind === 'rawGrain' && l.worker).length,
        roomRaw: s.ground.rawRoomForEachLot?.[0] ?? null, roomNull: s.queries.storageRoom_null,
        pop: s.pop, workers: s.villagersStates, rawDeliveries: round((Number(sim.deliveries?.rawGrain) || 0) - (Number(deliveriesStart.rawGrain) || 0)),
      });
      lastSampleT = sec;
    }
  }
}
const final = snapshot();
const rawDeliveredDelta = round((Number(sim.deliveries?.rawGrain) || 0) - (Number(deliveriesStart.rawGrain) || 0));
const elapsed = ADVANCE;
const report = {
  kind: 'frosthold-g2-storage-diagnose',
  generatedAt: new Date().toISOString(),
  repo: REPO,
  source: {save: path.basename(SAVE), seed: 2027, t0: round(t0), advanceSeconds: ADVANCE},
  initial,
  summary: {
    nominalFoodCap: initial.foodCap,
    depotFoodCapacity: 270,
    granaryCapacityTotal: 0,
    inStoreFood: initial.resources.food,
    inStoreFlour: initial.resources.flour,
    cachedFlourInBuildings: initial.facts.flourInput_cachedInBuildings,
    totalOccupiedUsingGlobalUsed: initial.facts.globalUsed,
    depotLocalRoom: initial.queries.storageLocalRoom_null,
    effectiveGlobalRoom: initial.queries.storageRoom_null,
    rawGrainRoomAfterMillHeadroom12: initial.ground.rawRoomForEachLot?.[0] ?? null,
    reservedFoodInTransit: initial.facts.globalReserved,
    groundRawGrain: initial.ground.rawAmount,
    physicalEdibleTotal: round(initial.resources.food + initial.ground.rawAmount),
    physicalTotalWithFlourAndCache: round(initial.resources.food + initial.resources.flour + initial.facts.flourInput_cachedInBuildings + initial.ground.rawAmount),
    capacityUtilizationActualOccupied: round(initial.facts.globalUsed / initial.foodCap * 100, 1) + '%',
    capacityUtilizationPhysicalFood: round((initial.resources.food + initial.ground.rawAmount) / initial.foodCap * 100, 1) + '%',
    rawLotsAllIndividuallyEligible: initial.ground.rawLotsAllCanStore,
    rawLotsClaimedAtSnapshot: initial.ground.allFoodLotsClaimed,
    transportTest: {
      seconds: elapsed,
      initialGroundRaw: initialRaw,
      finalGroundRaw: final.ground.rawAmount,
      rawDeliveredDuringTest: rawDeliveredDelta,
      firstRawClaimedAtElapsed: firstClaimedAt,
      firstGroundDropAtElapsed: firstGroundDropAt,
      lastRawLotClearedAtElapsed: lastRawClearedAt,
      finalFood: final.resources.food,
      finalUsed: final.observeStorage.used,
      finalEffectiveRoom: final.queries.storageRoom_null,
      finalRawRoom: final.ground.rawRoomForEachLot?.[0] ?? null,
      averageRawDeliveryRatePerSec: elapsed > 0 ? round(rawDeliveredDelta / elapsed, 3) : null,
    },
  },
  advanceLog,
  final,
  notes: [
    'foodCap = 中央堆场固定 270 + 已完工粮仓/谷仓容量；G2 存档没有粮仓/谷仓，故 270 全是中央堆场容量。',
    '资源 food=229.992 是仓内可食库存；flour=10 独立物理库存要与 food 一起占仓；面包房本地 flour 缓存 2 也计入全局 used（241.992），但它不占本地 depot 的 storageLocalRoom（30.008）。',
    'rawGrain 批次入库时，storageGlobalRoomForLot 额外扣除 SCENARIO.policies.storage.millOutputHeadroom=12，为磨坊成品预留；所以地面原粮实际可用全局余量 = 270 - 241.992 - 12 = 16.008，而不是 28.008（总 foodCap - used）或 30.008（depotLocalRoom）。',
    'reservedFood 只统计已由搬运工认领且未送达的 foodKind 地面批次（worker && !mill）；期末地面 8 个 rawGrain 批次 worker=null、reserved=0，故在途预约为 0，不是预留占仓。',
    '短时推进用于测运输/认领吞吐；存档读入瞬间 GameAPI 观察可能显示村民 idle，但推进后下一批任务才会被认领，故 snapshot 的 claimed=0 不等于永远无人搬。'
  ],
};
fs.mkdirSync(path.dirname(OUT), {recursive: true});
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  out: OUT,
  summary: report.summary,
  resources: initial.resources,
  observeStorage: initial.observeStorage,
  facts: initial.facts,
  queries: initial.queries,
  ground: {totalLots: initial.ground.totalLots, rawLots: initial.ground.rawLots, rawAmount: initial.ground.rawAmount, woodLots: initial.ground.woodLots, foodLots: initial.ground.foodLots, allFoodLotsClaimed: initial.ground.allFoodLotsClaimed, rawLotsAllCanStore: initial.ground.rawLotsAllCanStore, rawRoomForEachLot: initial.ground.rawRoomForEachLot, rawGlobalRoomForEachLot: initial.ground.rawGlobalRoomForEachLot, samples: initial.ground.lots.slice(0, 2)},
  granaries: initial.granaries,
  foodBuildings: initial.foodBuildings,
  workers: initial.workers,
  advanceTail: advanceLog.slice(-6),
}, null, 2));
