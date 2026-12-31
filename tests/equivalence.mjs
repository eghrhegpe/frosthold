// 跨入口等价测试底座：规范化世界状态投影与差异定位。
// 自由经营入口与附加五年挑战任务的真入口从同一世界创建路径、同一基线配置启动；
// 不覆盖政策、不使用共享夹具或借另一入口存档制造等价条件。
// projectSimulation 只投影世界与模拟核心状态（不含任务进度、世界实例 id），任务对象有无不影响结果。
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

  // 公共林食账本只有世界库存这一份，与 challenge 任务是否存在无关。
  const st = sim.resources.forestForage;
  const ledger = st ? { storedKey: st.key ?? null, used: st.used, huts: st.huts } : { storedKey: null, used: {}, huts: {} };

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
      // 过期账本等价于空账本：采集账本在换季后可能保留到下次访问才重置，规范化投影只比较当前季有效账本。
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

// 存档守恒比较只归一化「明确不持久化/读档按默认补齐」的派生字段：
// - resources.yearbookShownYear：年鉴弹窗去重 UI 标记，读档缺字段时按当前年份对齐，不参与模拟事实；
// - groundLots[].reserved：在途批次的暂定预留量，存档本来就不保存，读档后由工人/仓库重新计算，旧值只是缓存。
// 其他任何差异都必须原样暴露，不能在这里过滤。
export function normalizePersistence(snapshot) {
  const out = structuredClone(snapshot);
  if (out.resources) delete out.resources.yearbookShownYear;
  for (const lot of out.groundLots || []) lot.reserved = null;
  // 村民投影里的 v.lot 是同一个批次的引用副本，同样不比较派生 reserved。
  for (const v of out.villagers || []) if (v.lot) v.lot.reserved = null;
  return out;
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
