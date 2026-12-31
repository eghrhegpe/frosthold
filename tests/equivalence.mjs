// Phase 6 跨场景等价测试底座：统一场景政策、规范化世界状态投影与差异定位。
// 目标不是比较两场景“默认开局”，而是比较：
//   同初始世界状态 S + 同政策 P + 同随机种子/事件 E + 同一步长
// 从自由经营与五年挑战入口启动时，模拟引擎产生的规范化状态迁移是否一致。
export const COMMON_POLICY = {
  forestry: { defaultPlant: true, cutPlan: 'spatial' },
  immigration: { mode: 'scheduled', arrivalSeason: 2 },
  forage: {
    perTreeSeasonYield: 1.5,
    perBuildingSeasonCap: 9,
    firstSeasonAvailable: true,
    reserveOnAssign: true,
    protectForageTrees: true,
  },
  labor: {
    fixedPosts: false,
    autoFarmHarvest: true,
    teachingRelief: true,
    idleRetryInterval: 0.5,
  },
  production: {
    toolTarget: 'order',
    fuel: {
      perPerson: 0.012, reserve: 4, housingHeat: false,
      trackWinterRemaining: true, includePlannedArrivals: true, ceil: true,
    },
  },
  storage: { depotRawGrainBuffer: 12, millOutputHeadroom: 12 },
};
export const COMMON_FEATURES = { family: false, buildSequence: false, yearbook: false, wildlife: false };

export function applyCommonConfig(sim) {
  const pol = JSON.parse(JSON.stringify(COMMON_POLICY));
  for (const k of Object.keys(sim.SCENARIO.policies)) delete sim.SCENARIO.policies[k];
  Object.assign(sim.SCENARIO.policies, pol);
  sim.SCENARIO.environment.events.raids = false;
  for (const k of Object.keys(sim.SCENARIO.features)) delete sim.SCENARIO.features[k];
  Object.assign(sim.SCENARIO.features, COMMON_FEATURES);
  return pol;
}

// 用一份不依赖入口布局的标准存档作为规范化初始世界 S，再分别 load 进两个场景。
export function makeCanonicalFixture(freeSim) {
  freeSim.save();
  const f = JSON.parse(freeSim.savedRaw);
  delete f.lesson;
  f.scenarioRun = {
    immigration: { quota: 0, quotaYear: 0 },
    toolOrder: 0, protectForage: true, helpUntil: 0,
  };
  f.buildStage = 0;
  f.seasonIndex = 0; f.year = 1; f.seasonTime = 0; f.gameTime = 0;
  f.popTimer = 12; f.population = 5;
  f.readyTimes = [0, 0, 0, 0, 0];
  f.posts = [null, null, null, null, null];
  f.farmPosts = [null, null, null, null, null];
  f.homeHouses = [null, null, null, null, null];
  f.roleCaps = {};
  f.workOptions = { posts: false, haul: true, crops: true, move: false, grid: true };
  f.groundLots = [];
  f.roads = Array.isArray(f.roads) ? f.roads : [];
  f.plantedTrees = []; f.stumps = []; f.saplings = [];
  // 保留装修/开局建筑清障产生的地形修改（例如自由经营初始伐木场地基清掉的岩石），
  // 否则另一入口加载同一建筑时仍会保留岩石格，导致同一格在两边分别是草地和岩石。
  f.removedForest = Array.isArray(f.removedForest) ? f.removedForest : [];
  f.clearedRock = Array.isArray(f.clearedRock) ? f.clearedRock : [];
  f.excavations = Array.isArray(f.excavations) ? f.excavations : [];
  f.resources = { ...f.resources };
  delete f.resources.forestForage;
  delete f.resources.stoneHouseKeys;
  // 三层食物语义：直接写明五类即食账本（原粮在旧夹具里的 20 份加成保留为 grain），不依赖已删除的 rawGrain 迁移。
  const seedTypes = f.resources.foodTypes || {};
  f.resources.foodTypes = {
    grain: (Number(seedTypes.grain) || 0) + 20,
    vegetable: Number(seedTypes.vegetable) || 0,
    protein: Number(seedTypes.protein) || 0,
    fruit: Number(seedTypes.fruit) || 0,
    bread: Number(seedTypes.bread) || 0,
  };
  delete f.resources.rawGrain; delete f.resources.breadStock; delete f.resources.food;
  f.resources.flour = 0;
  Object.assign(f.resources, {
    wood: 180, stone: 60, firewood: 40,
    tools: 6, ore: 4, health: 85, autoFarm: true,
  });
  f.deliveries = { ...f.deliveries };
  // 初始伐木场把两个开关都显式写死，避免入口默认差异伪装成政策差异。
  for (const b of f.buildings || []) {
    if (b.type === 'lumber') {
      b.forestCut = true; b.forestPlant = true;
      delete b.forestCutTokens; delete b.forestCutClock;
    }
  }
  return f;
}

export function loadCanonicalFixture(sim, fixture, seed = 1234567) {
  sim.savedRaw = JSON.stringify(fixture);
  sim.load();
  sim.rngState = seed;
}

const round = (n, d = 4) => Number.isFinite(Number(n)) ? Number(Number(n).toFixed(d)) : null;

function sortedPairs(obj, digits = 4) {
  if (!obj || typeof obj !== 'object') return [];
  return Object.keys(obj).sort((a, b) => {
    const na = Number(a), nb = Number(b);
    return Number.isFinite(na) && Number.isFinite(nb) ? na - nb : String(a).localeCompare(String(b));
  }).map(k => [k, round(obj[k], digits)]);
}

function sortedNumbers(set) {
  return [...(set || [])].filter(Number.isFinite).sort((a, b) => a - b);
}

export function projectSimulation(sim) {
  const vIndex = new Map();
  sim.villagers.forEach((v, i) => vIndex.set(v, i));
  const vRef = v => v ? (vIndex.has(v) ? vIndex.get(v) : '<missing-villager>') : null;

  const liveBuildings = sim.buildings.filter(b => !b.removed);
  const sortedBuildings = [...liveBuildings].sort((a, b) =>
    String(a.type).localeCompare(String(b.type)) || (a.x || 0) - (b.x || 0) || (a.z || 0) - (b.z || 0)
    || (a.rot || 0) - (b.rot || 0) || String(a.variant ?? '').localeCompare(String(b.variant ?? '')));
  const bKey = new Map(), counts = {};
  for (const b of sortedBuildings) {
    const base = `${b.type}@${b.x},${b.z},${b.rot || 0}${b.variant ? ':' + b.variant : ''}`;
    const n = counts[base] || 0; counts[base] = n + 1;
    bKey.set(b, n ? `${base}#${n}` : base);
  }
  const bRef = b => {
    if (!b) return null;
    if (b.removed) return `<removed:${b.type}>`;
    return bKey.get(b) || `<missing-building:${b.type || '?'}>`;
  };
  const storeRef = s => {
    if (s === undefined) return '<undefined>';
    if (s === null) return null;
    if (bKey.has(s)) return bKey.get(s);
    return typeof s === 'string' ? s : `<missing-store:${s.type || '?'}>`;
  };
  const sortedRefs = arr => (arr || []).map(vRef).sort((a, b) =>
    (typeof a === 'number' && typeof b === 'number') ? a - b : String(a).localeCompare(String(b)));

  const projectLot = l => l ? {
    logicalId: Number.isFinite(l.id) ? l.id : null,
    kind: l.kind ?? null, foodKind: l.foodKind ?? null, amount: round(l.amount),
    source: l.source ?? null, fx: round(l.fx), fz: round(l.fz),
    x: round(l.x), z: round(l.z), since: round(l.since), leather: round(l.leather || 0),
    worker: vRef(l.worker), store: storeRef(l.store), mill: bRef(l.mill),
    dest: bRef(l.dest), destKey: l.destKey ?? null,
    millSite: Array.isArray(l.millSite) ? l.millSite.slice() : null,
    reserved: l.reserved === undefined ? '<undefined>' : round(l.reserved),
  } : null;

  const resources = { ...sim.resources };
  delete resources.forestForage;

  let ledger;
  if (sim.lesson) {
    ledger = { storedKey: sim.lesson.forestForageKey ?? null, used: sim.lesson.forestUsed, huts: sim.lesson.huts };
  } else {
    const st = sim.resources.forestForage;
    ledger = st ? { storedKey: st.key ?? null, used: st.used, huts: st.huts } : { storedKey: null, used: {}, huts: {} };
  }

  const lots = sim.groundLots.map(projectLot).sort((a, b) =>
    String(a.kind).localeCompare(String(b.kind)) || (a.logicalId ?? 0) - (b.logicalId ?? 0)
    || (a.x ?? 0) - (b.x ?? 0) || (a.z ?? 0) - (b.z ?? 0) || (a.since ?? 0) - (b.since ?? 0));

  const buildings = sortedBuildings.map(b => ({
    key: bKey.get(b), type: b.type, x: b.x, z: b.z, rot: b.rot || 0, variant: b.variant ?? null,
    progress: round(b.progress), active: b.active !== false, priority: b.priority ?? 1,
    staffLimit: b.staffLimit ?? null, stopAt: b.stopAt ?? null, fallow: b.fallow ?? null, manual: b.manual ?? null,
    workers: sortedRefs(b.workers), deliveryWorkers: sortedRefs(b.deliveryWorkers),
    occupants: b.occupants ?? null,
    forestCut: b.forestCut ?? null, forestPlant: b.forestPlant ?? null,
    forestCutTokens: round(b.forestCutTokens), forestCutClock: round(b.forestCutClock),
    materialsRequired: round(b.materialsRequired ?? 0), materialsDelivered: round(b.materialsDelivered ?? 0),
    materialsInTransit: round(b.materialsInTransit ?? 0),
    rawGrain: round(b.rawGrain ?? 0), millGrain: round(b.millGrain ?? 0), foodStock: round(b.foodStock ?? 0),
    flourStock: round(b.flourStock ?? 0), plantSpecies: b.plantSpecies ?? null, crop: b.crop ?? null,
    inputs: Object.fromEntries(Object.entries(b.inputs && typeof b.inputs === 'object' ? b.inputs : {}).sort(([a], [c]) => a.localeCompare(c)).map(([k, v]) => [k, round(v)])),
    sown: (b.sown || []).map(c => c ? JSON.parse(JSON.stringify(c)) : null),
    sownYears: Array.isArray(b.sownYears) ? b.sownYears.slice() : null,
    regionCount: Array.isArray(b.region) ? b.region.length : null,
  }));

  const villagers = sim.villagers.map((v, i) => ({
    id: i, x: round(v.x), z: round(v.z), state: v.state,
    job: bRef(v.job), post: bRef(v.post), farmPost: bRef(v.farmPost),
    readyAt: round(v.readyAt), retryAt: round(v.retryAt), checkHarvestAt: round(v.checkHarvestAt),
    wait: round(v.wait), carry: v.carry ?? null, carryAmount: round(v.carryAmount || 0),
    lot: projectLot(v.lot), treeId: v.treeId ?? null, planting: !!v.planting,
    bed: v.bed ?? null,
    forage: Array.isArray(v.forage) ? v.forage.map(t => ({
      hut: t.hut, i: t.i, amount: round(t.amount), season: t.season ?? null,
    })).sort((a, b) => (a.i - b.i) || String(a.hut).localeCompare(String(b.hut))) : null,
  }));

  return {
    version: 1,
    time: {
      gameTime: round(sim.gameTime), year: sim.year, seasonIndex: sim.seasonIndex,
      seasonTime: round(sim.seasonTime), popTimer: round(sim.popTimer),
    },
    scenarioRun: { ...sim.scenarioRun },
    rngState: sim.rngState,
    resources,
    deliveries: { ...sim.deliveries },
    forestLedger: (() => {
      // 过期账本等价于空账本：自由经营把旧季账本留在 resources.forestForage 直到下次采集懒重置，
      // 五年挑战在换季时立即清空 lesson 账本；规范化投影必须忽略已过期存储，只比较有效当前季账本。
      const seasonKey = sim.year * 4 + sim.seasonIndex;
      const valid = ledger.storedKey === seasonKey;
      return {
        seasonKey,
        storedKey: valid ? ledger.storedKey : null,
        used: valid ? sortedPairs(ledger.used) : [],
        huts: valid ? sortedPairs(ledger.huts) : [],
      };
    })(),
    resourcesAutoFarm: sim.resources.autoFarm,
    groundLots: lots,
    buildings,
    villagers,
    trees: {
      records: (typeof sim.serializeTreeRecords === 'function' ? sim.serializeTreeRecords() : []).map(r => ({
        id: r.id, species: r.species || 'oak', cell: r.cell,
        x: round(r.x), z: round(r.z), s: round(r.s), ageSeasons: r.ageSeasons ?? 0,
        health: round(r.health ?? 1), state: r.state ?? null, growLeft: r.growLeft ?? 0, planted: !!r.planted,
      })).sort((a, b) => a.id - b.id),
      nextId: sim.treeIdSeq ?? null,
      removed: sortedNumbers(sim.removedForest),
      stumps: sortedNumbers(sim.stumps),
      saplings: [...(sim.saplings || new Map())].map(([id, left]) => [id, round(left)]).sort((a, b) => a[0] - b[0]),
      planted: [...(sim.plantedTreeIds || new Map())].sort((a, b) => a[0] - b[0]).map(([cell, id]) => [cell, id]),
    },
    workOptions: { ...sim.workOptions },
    wildlife: {
      herds: (typeof sim.serializedHerds === 'function' ? sim.serializedHerds() : [])
        .map(h => ({ ...h, habitatCellKeys: [...(h.habitatCellKeys || [])].sort((a, b) => a - b) }))
        .sort((a, b) => a.id - b.id),
      nextHerdId: sim.herdIdSeq ?? null,
      ledger: sim.wildlifeLedger ? { ...sim.wildlifeLedger } : null,
    },
  };
}

// 对象键排序、undefined 归一，使比较不依赖对象插入顺序或引用地址。
export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] === undefined) out[k] = '<undefined>';
      else out[k] = canonicalize(value[k]);
    }
    return out;
  }
  if (typeof value === 'number' && Object.is(value, -0)) return 0;
  return value;
}
export function snapshotJSON(snapshot) { return JSON.stringify(canonicalize(snapshot)); }

export function diffSnapshots(a, b, limit = 20) {
  const ca = canonicalize(a), cb = canonicalize(b);
  const diffs = [];
  const walk = (x, y, path) => {
    if (diffs.length >= limit) return;
    if (x === y) return;
    if (typeof x === 'number' && typeof y === 'number' && Object.is(x, y)) return;
    const ax = Array.isArray(x), ay = Array.isArray(y);
    if (ax && ay) {
      const n = Math.min(x.length, y.length);
      if (x.length !== y.length) diffs.push({ path: path + '.length', a: x.length, b: y.length });
      for (let i = 0; i < n && diffs.length < limit; i++) walk(x[i], y[i], `${path}[${i}]`);
      return;
    }
    if (x && y && typeof x === 'object' && typeof y === 'object' && !ax && !ay) {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of [...keys].sort()) {
        if (diffs.length >= limit) return;
        if (!(k in x) || !(k in y)) {
          diffs.push({ path: `${path}.${k}`, a: k in x ? x[k] : '<missing>', b: k in y ? y[k] : '<missing>' });
        } else walk(x[k], y[k], `${path}.${k}`);
      }
      return;
    }
    diffs.push({ path, a: typeof x === 'object' ? '[object]' : x, b: typeof y === 'object' ? '[object]' : y });
  };
  walk(ca, cb, '$');
  return diffs;
}
