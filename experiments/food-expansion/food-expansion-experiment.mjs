// 29 人村庄合法食物扩产实验（G1 +8 田、G2 +12 田、G3 迁建失效采集小屋）。
// 只通过公开 GameAPI 执行真实操作：不注入资源、不改生产规则、不使用免费建造。
// G0 原布局直接复用已归档的 food-collapse-pop25-3y.json.gz，不重复推进。
//
// 用法：
//   node experiments/food-expansion/food-expansion-experiment.mjs [--arms=G1,G2,G3] [--years=3] [--out=...]
// 依赖：
//   node build.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import {bootGame} from '../game-api.mjs';
import {makeLaborLedger} from '../labor-ledger.mjs';

const HERE = import.meta.dirname;
const REPO = process.env.FROSTHOLD_HEAD || path.resolve(HERE, '../..');
const argv = process.argv.slice(2);
const arg = (name, def) => {
  const hit = argv.find(a => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return def;
  if (hit === '--' + name) return true;
  return hit.slice(name.length + 3);
};
const SAVE = path.resolve(String(arg('save', path.resolve(REPO, 'experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json'))));
const G0_PATH = path.resolve(String(arg('g0', path.resolve(REPO, 'experiments/fixtures/winter-fuel-gate/food-collapse-pop25-3y.json.gz'))));
const YEARS = Math.max(3, Math.min(5, Number(arg('years', 3))));
const SEED = Number(arg('seed', 2027));
const ARMS = String(arg('arms', 'G1,G2,G3')).split(',').map(s => s.trim()).filter(Boolean);
const OUT = path.resolve(String(arg('out', path.resolve(REPO, 'experiments/fixtures/food-expansion/food-expansion-3y.json'))));
const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const round = (v, d = 3) => Number.isFinite(Number(v)) ? +Number(v).toFixed(d) : v;

// 与 food-collapse-diagnose.mjs 相同的即食食物流量口径：逐年/逐季核算 ΔF，并用期初/期末库存校验守恒。
const FOOD_PATCH = `
(function(){
  const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
  const emptyFlow = () => ({
    addOffered: 0, addGained: 0,
    addBySource: {}, addByKind: {}, addBySourceKind: {},
    consume: {}, consumeKind: {}, consumeKindRequested: {}, consumeKindTaken: {}
  });
  const R = globalThis.__FD = {
    ready: false, t0: 0, years: 0, perYear: [], perSeason: [],
    init(t0, years) {
      this.t0 = t0; this.years = years; this.ready = true;
      this.perYear = Array.from({length: years + 2}, emptyFlow);
      this.perSeason = Array.from({length: (years + 2) * 4}, emptyFlow);
    },
    bucket() {
      const t = gameTime - this.t0;
      const seg = Math.max(0, Math.floor((t - 1e-7) / 90));
      return { seg, yi: Math.floor(seg / 4), si: seg % 4 };
    },
    flowFor(yi, si) {
      const y = this.perYear[Math.max(0, Math.min(this.perYear.length - 1, yi))];
      const s = this.perSeason[Math.max(0, Math.min(this.perSeason.length - 1, yi * 4 + si))];
      return [y, s];
    },
    bump(rec, source, kind, offered, gained) {
      rec.addOffered += offered; rec.addGained += gained;
      if (source) rec.addBySource[source] = (rec.addBySource[source] || 0) + gained;
      if (kind) {
        rec.addByKind[kind] = (rec.addByKind[kind] || 0) + gained;
        if (source) {
          const o = rec.addBySourceKind[source] || (rec.addBySourceKind[source] = {});
          o[kind] = (o[kind] || 0) + gained;
        }
      }
    },
    sourceOf(lot) {
      if (!lot) return 'other_or_trade';
      const s = String(lot.source || '');
      if (s === 'plot' || s === 'farm' || s === 'frontierField') return 'farm';
      if (s === 'gather') return 'gather';
      if (s === 'hunter') return 'hunt';
      if (s === 'fisher' || s === 'fishery') return 'fish';
      if (s === 'bakery') return 'bakery';
      return s || 'lot_other';
    },
    recAdd(source, kind, requested, gained) {
      if (!this.ready) return;
      const {yi, si} = this.bucket();
      for (const rec of this.flowFor(yi, si)) this.bump(rec, source, kind, requested, gained);
    },
    recConsume(reason, requested, took) {
      if (!this.ready) return;
      const key = reason || 'unlabeled';
      const {yi, si} = this.bucket();
      for (const rec of this.flowFor(yi, si)) {
        const c = rec.consume[key] || (rec.consume[key] = {requested: 0, taken: 0});
        c.requested += requested; c.taken += took;
      }
    },
    recConsumeKind(kind, requested, took) {
      if (!this.ready) return;
      const k = kind || 'unknown';
      const {yi, si} = this.bucket();
      for (const rec of this.flowFor(yi, si)) {
        rec.consumeKindRequested[k] = (rec.consumeKindRequested[k] || 0) + requested;
        rec.consumeKindTaken[k] = (rec.consumeKindTaken[k] || 0) + took;
      }
    },
    pipeline() {
      let millGrainBuilding = 0, millGrainLots = 0;
      for (const b of buildings) if (b && b.type === 'mill') millGrainBuilding += num(b.millGrain);
      let readyLots = 0, flourLots = 0, otherLots = 0;
      for (const l of groundLots) {
        if (!l) continue;
        const a = num(l.amount);
        if (l.mill) { millGrainLots += a; continue; }
        if (l.kind === 'flour' || l.foodKind === 'flour') { flourLots += a; continue; }
        if (l.foodKind && l.kind !== 'firewood' && l.kind !== 'wood' && l.kind !== 'stone' && l.kind !== 'tools' && l.kind !== 'clothes') readyLots += a;
        else otherLots += a;
      }
      let flourLocal = 0;
      for (const b of buildings) if (b && b.inputs) flourLocal += num(b.inputs.flour);
      return {
        readyLots, millGrainBuilding, millGrainLots, millGrainTotal: millGrainBuilding + millGrainLots,
        flourLocal, flourLots, flourTotal: num(resources.flour) + flourLocal + flourLots, otherLots
      };
    },
    fields() {
      const out = {fieldBuildings: 0, beds: 0, sown: 0, standing: 0, ripe: 0, crops: {}, buildings: {}};
      for (const b of buildings) {
        if (!b || b.removed) continue;
        const type = b.type || '?';
        out.buildings[type + (b.progress >= 1 ? '' : ':site')] = (out.buildings[type + (b.progress >= 1 ? '' : ':site')] || 0) + 1;
        if (typeof isField === 'function' && isField(b)) {
          out.fieldBuildings++;
          const sown = Array.isArray(b.sown) ? b.sown : [];
          out.beds += sown.length;
          for (const crop of sown) {
            if (!crop) continue;
            out.sown++;
            const id = crop.id || 'barley';
            out.crops[id] = (out.crops[id] || 0) + 1;
            if (crop.heat != null) out.standing++;
            const st = typeof cropStage === 'function' ? cropStage(crop) : -1;
            if (st >= 3) out.ripe++;
          }
        }
      }
      return out;
    },
    prod() {
      const out = {};
      for (const type of ['bakery', 'mill', 'woodcutter']) {
        out[type] = buildings.filter(b => b && !b.removed && b.type === type && b.progress >= 1).map(b => {
          const o = {
            id: b.id, active: b.active !== false,
            workers: (b.workers || []).length,
            working: (b.workers || []).filter(w => w && w.state === 'working').length
          };
          if (b.inputs) {
            o.inputs = {};
            for (const k of Object.keys(b.inputs)) o.inputs[k] = +num(b.inputs[k]).toFixed(2);
          }
          try { o.stopped = productionJobStopped(b); } catch (e) {}
          try { o.facts = productionFacts(b); } catch (e) {}
          return o;
        });
      }
      return out;
    },
    snap(tag) {
      const p = this.pipeline();
      const food = num(resources.food);
      const t = gameTime;
      const rel = t - this.t0;
      const seg = Math.max(0, Math.min(this.years * 4 + 3, Math.floor((rel + 1e-9) / 90)));
      const yi = Math.floor(seg / 4), si = seg % 4;
      return {
        tag, t: +t.toFixed(3), rel: +rel.toFixed(2), yearIndex: yi, season: si, seasonTime: +num(seasonTime).toFixed(2),
        pop: villagers.length, popCap: typeof popCap === 'function' ? popCap() : null,
        food: +food.toFixed(3), foodCap: typeof foodCap === 'function' ? +foodCap().toFixed(2) : null,
        foodTypes: {
          grain: +num(resources.foodTypes?.grain).toFixed(3), vegetable: +num(resources.foodTypes?.vegetable).toFixed(3),
          protein: +num(resources.foodTypes?.protein).toFixed(3), fruit: +num(resources.foodTypes?.fruit).toFixed(3),
          bread: +num(resources.foodTypes?.bread).toFixed(3)
        },
        foodPhysical: +(food + p.readyLots + p.millGrainTotal).toFixed(3),
        pipeline: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, +num(v).toFixed(3)])),
        flour: +num(resources.flour).toFixed(3), breadBaked: +num(resources.breadBaked).toFixed(2),
        flourUsed: +num(resources.flourUsed).toFixed(2), bakeryFuelUsed: +num(resources.bakeryFuelUsed).toFixed(2),
        firewood: typeof fuelStockIncludingTransit === 'function' ? +num(fuelStockIncludingTransit()).toFixed(2) : +num(resources.firewood).toFixed(2),
        wood: +num(resources.wood).toFixed(2), stone: +num(resources.stone).toFixed(2), tools: +num(resources.tools).toFixed(2), clothes: +num(resources.clothes).toFixed(2), ore: +num(resources.ore).toFixed(2),
        health: +num(resources.health).toFixed(2), happiness: +num(resources.happiness).toFixed(2),
        fields: this.fields(), prod: this.prod()
      };
    }
  };
  const origAdd = p2.food.add.bind(p2.food);
  p2.food.add = function(kind, amt, store, lot) {
    const req = num(amt);
    const gain = origAdd(kind, amt, store, lot);
    try { if (R.ready) R.recAdd(R.sourceOf(lot), kind || 'unknown', req, num(gain)); } catch (e) {}
    return gain;
  };
  const origConsume = p2.food.consume.bind(p2.food);
  p2.food.consume = function(amt, reason) {
    const req = num(amt);
    const took = origConsume(amt, reason);
    try { if (R.ready) R.recConsume(reason, req, num(took)); } catch (e) {}
    return took;
  };
  const origConsumeKind = p2.food.consumeKind.bind(p2.food);
  p2.food.consumeKind = function(kind, amt, store) {
    const req = num(amt);
    const took = origConsumeKind(kind, amt, store);
    try { if (R.ready) R.recConsumeKind(kind, req, num(took)); } catch (e) {}
    return took;
  };
  GameAPI.__fd = R;
})();
`;

function normalizeFlow(flow) {
  const zero = v => ({requested: 0, taken: 0, ...(v || {})});
  const sumObj = (o, pred = () => true) => Object.entries(o || {}).reduce((n, [k, v]) => n + (pred(k) ? Number(v) || 0 : 0), 0);
  const c = flow.consume || {};
  const daily = zero(c.daily), growth = zero(c.growth), raid = zero(c.raid), unlabeled = zero(c.unlabeled);
  const addOther = Number(flow.addBySource?.other_or_trade || 0) + sumObj(flow.addBySource, k => !['farm','gather','hunt','fish','bakery','other_or_trade'].includes(k));
  const grainToMill = Number(flow.consumeKindTaken?.grain || 0);
  const farmGrain = Number(flow.addBySourceKind?.farm?.grain || 0);
  const farmVeg = sumObj(flow.addBySourceKind?.farm || {}, k => k !== 'grain');
  const gather = Number(flow.addBySource?.gather || 0);
  const hunt = Number(flow.addBySource?.hunt || 0);
  const fish = Number(flow.addBySource?.fish || 0);
  const bakery = Number(flow.addBySource?.bakery || 0);
  const primary = farmGrain + farmVeg + gather + hunt + fish;
  const processingNet = bakery - grainToMill;
  const otherNet = addOther - unlabeled.taken;
  const supply = primary + processingNet + otherNet;
  const dailyReq = daily.requested, dailyTaken = daily.taken, unmet = Math.max(0, dailyReq - dailyTaken);
  const outflowActual = dailyTaken + growth.taken + raid.taken + unlabeled.taken + grainToMill;
  return {
    raw: flow,
    addOffered: flow.addOffered, addGained: flow.addGained,
    addBySource: flow.addBySource, addBySourceKind: flow.addBySourceKind,
    farm: { grain: farmGrain, vegetable: farmVeg, total: farmGrain + farmVeg },
    gather, hunt, fish, wild: gather + hunt + fish,
    primary, bakeryBread: bakery, grainToMill, processingNet, addOther, otherNet,
    daily: { requested: dailyReq, taken: dailyTaken, unmet },
    growth: { requested: growth.requested, taken: growth.taken, people: growth.taken / 10 },
    raid: { requested: raid.requested, taken: raid.taken },
    unlabeled: { requested: unlabeled.requested, taken: unlabeled.taken },
    consumeAll: c, consumeKindTaken: flow.consumeKindTaken || {},
    outflows: { actual: outflowActual, demand: dailyReq + growth.taken + raid.taken + unlabeled.taken + grainToMill },
    structuralBalanceVsDemand: supply - (dailyReq + growth.taken + raid.taken + unlabeled.taken),
    structuralBalanceVsActual: supply - outflowActual,
    identityDelta: flow.addGained - outflowActual
  };
}

function loadG0() {
  const raw = fs.readFileSync(G0_PATH);
  const data = JSON.parse(G0_PATH.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8'));
  assert.ok(Array.isArray(data.yearRows) && data.yearRows.length >= 3 && Array.isArray(data.seasonRows), 'G0 baseline format missing');
  return {
    reused: true,
    source: path.relative(REPO, G0_PATH),
    kind: data.kind,
    generatedAt: data.generatedAt,
    saveFile: data.saveFile,
    seed: data.seed,
    t0: data.t0,
    tEnd: data.tEnd,
    start: data.start,
    end: data.end,
    yearRows: data.yearRows,
    seasonRows: data.seasonRows,
    events: data.events,
    summary: data.summary
  };
}

const CLASSES = ['work', 'walk', 'haul', 'wait', 'idle', 'other'];
const blank = () => Object.fromEntries(CLASSES.map(k => [k, 0]));
const addTime = (dst, src, mult = 1) => { for (const k of CLASSES) dst[k] = (dst[k] || 0) + (Number(src?.[k]) || 0) * mult; dst.total = (dst.total || 0) + CLASSES.reduce((n, k) => n + (Number(src?.[k]) || 0), 0) * mult; return dst; };
const roundTime = o => Object.fromEntries([...CLASSES, 'total'].map(k => [k, round(o[k] || 0, 2)]));

function treeState(sim, t) {
  if (sim.saplingIds.has(t.id)) return 'sapling';
  if (sim.stumps.has(t.id)) return 'stump';
  if (sim.removedTrees.has(t.id)) return 'removed';
  return 'mature';
}
function gatherHistory(sim, x, z, radius) {
  const near = sim.treeRecords.filter(t => Math.hypot(t.x - x, t.z - z) <= radius);
  const counts = {total: near.length, mature: 0, removed: 0, sapling: 0, stump: 0, matureCells: 0, planted: 0};
  const cells = new Set();
  for (const t of near) {
    const s = treeState(sim, t);
    counts[s] = (counts[s] || 0) + 1;
    if (s === 'mature') cells.add(t.cell);
    if (t.planted) counts.planted++;
  }
  counts.matureCells = cells.size;
  let forestTiles = 0, grassTiles = 0;
  for (const c of sim.grid) {
    if (!c) continue;
    const dx = c.wx - x, dz = c.wz - z;
    if (Math.hypot(dx, dz) > radius) continue;
    if (c.type === 'forest') forestTiles++;
    else if (c.type === 'grass') grassTiles++;
  }
  return {...counts, forestTiles, grassTiles};
}
function gatherOptions(api, sim) {
  const spots = api.sites('gather', 2000);
  const rows = spots.map(p => {
    const ex = api.explain({building: 'gather', x: p[0], z: p[1], rot: p[2]});
    const f = ex.building?.forage || null;
    return {
      x: p[0], z: p[1], rot: p[2],
      seasonCapacity: f?.seasonCapacity ?? 0,
      matureTrees: f?.matureTrees ?? 0,
      forestCells: f?.forestCells ?? 0,
      depotDistance: round(Math.hypot(p[0] - sim.depotCenter.x, p[1] - sim.depotCenter.z), 2)
    };
  });
  rows.sort((a, b) => b.seasonCapacity - a.seasonCapacity || a.depotDistance - b.depotDistance || a.x - b.x || a.z - b.z);
  return rows;
}

function runArm(arm) {
  assert.ok(['G1', 'G2', 'G3'].includes(arm), 'unknown arm ' + arm);
  const ledger = makeLaborLedger();
  const h = bootGame(SEED, {challenge: true, tutorial: false, nativeRaw: fs.readFileSync(SAVE, 'utf8'), ledger, experimentPatch: FOOD_PATCH});
  const {api, sim} = h;
  const D = api.__fd;
  const t0 = sim.gameTime;
  const startYear = sim.year;
  const actions = [];
  const newBuildings = [];
  const history = {};
  const initialResources = JSON.parse(JSON.stringify(sim.resources));
  const initialObserve = api.observe();
  const initialBuildings = initialObserve.buildings.map(b => ({id: b.id, type: b.type, x: b.x, z: b.z, progress: b.progress, crew: b.crew?.length ?? 0}));

  function act(action, note) {
    const before = {wood: sim.resources.wood, stone: sim.resources.stone, food: sim.resources.food, buildings: sim.buildings.filter(b => b && !b.removed).length};
    const result = api.execute(action);
    const after = {wood: sim.resources.wood, stone: sim.resources.stone, food: sim.resources.food, buildings: sim.buildings.filter(b => b && !b.removed).length};
    const rec = {
      seq: actions.length + 1, t: round(sim.gameTime, 3), note,
      action,
      ok: !!result.ok, code: result.code || null, error: result.error || null,
      result: result.ok ? (action.type === 'buildArea' ? {
        requested: result.result.requested, succeeded: result.result.succeeded, failed: result.result.failed,
        results: result.result.results, failures: result.result.failures
      } : result.result) : (result.result ? {failed: result.result.failed, failures: result.result.failures} : null),
      before, after,
      woodDelta: round(after.wood - before.wood, 3),
      stoneDelta: round(after.stone - before.stone, 3)
    };
    actions.push(rec);
    return {result, rec};
  }
  function captureNewBuilding(id, note) {
    const b = sim.buildings.find(q => q && q.id === id);
    if (!b) return null;
    const rec = {
      id: b.id, type: b.type, x: b.x, z: b.z, rot: b.rot || 0, note,
      placedAt: round(sim.gameTime - t0, 3), placedTime: round(sim.gameTime, 3),
      materialsRequired: b.materialsRequired || 0,
      obstacles: (b.obstacles || []).map(o => o.kind),
      obstacleTrees: (b.obstacles || []).filter(o => o.kind === 'tree').length,
      obstacleRocks: (b.obstacles || []).filter(o => o.kind === 'rock').length,
      costWood: b.materialsRequired || 0,
      phase: sim.getSiteWorkState(b).phase,
      completeAt: null, completeRel: null, clearingDoneAt: null, clearingDoneRel: null,
      phases: [{t: round(sim.gameTime, 3), rel: 0, phase: sim.getSiteWorkState(b).phase, progress: round(b.progress, 3), delivered: b.materialsDelivered || 0}]
    };
    newBuildings.push(rec);
    return rec;
  }

  // ---- G1 / G2: 合法新增耕地 ----
  if (arm === 'G1' || arm === 'G2') {
    const target = arm === 'G1' ? 8 : 12;
    history.plotPlacementPolicy = '每次只读 api.sites("plot", 5) 的 GameAPI 合法性排序（紧邻现有田块优先、距堆场次之），依序执行 build 直到成功 target 块；被拒绝的尝试也记录，不挑选空地规避清障。';
    let attempts = 0;
    while (newBuildings.filter(b => b.type === 'plot').length < target && attempts < target * 4) {
      attempts++;
      const spots = api.sites('plot', 5);
      if (!spots.length) break;
      let placed = false;
      for (const [x, z, rot] of spots) {
        const {result, rec} = act({type: 'build', building: 'plot', x, z, rot}, `新增耕地 ${newBuildings.filter(b => b.type === 'plot').length + 1}/${target}`);
        if (result.ok && result.result?.buildingId != null) {
          captureNewBuilding(result.result.buildingId, 'plot');
          placed = true;
          break;
        }
      }
      if (!placed) break;
    }
    if (newBuildings.length < target) throw new Error(`${arm}: only placed ${newBuildings.length}/${target} plots`);
  }

  // ---- G3: 先诊断 #34 历史与合法候选，再选择迁建 ----
  if (arm === 'G3') {
    const g34 = sim.buildings.find(b => b && b.id === 34 && !b.removed);
    assert.ok(g34 && g34.type === 'gather', 'G3 requires gather #34 in save');
    const historyRows = {
      buildingId: 34, x: g34.x, z: g34.z,
      radius4_5: gatherHistory(sim, g34.x, g34.z, 4.5),
      radius8: gatherHistory(sim, g34.x, g34.z, 8),
      currentForage: sim.forageRangeStats(g34),
      currentWorkers: (g34.workers || []).length,
      staffLimit: g34.staffLimit ?? null,
      nearestLumber: initialBuildings.filter(b => b.type === 'lumber').map(b => ({id: b.id, x: b.x, z: b.z, distance: round(Math.hypot(b.x - g34.x, b.z - g34.z), 2)})).sort((a, b) => a.distance - b.distance)[0] || null
    };
    const candidatesBefore = gatherOptions(api, sim);
    history.gather34 = historyRows;
    history.gatherCandidatesBefore = candidatesBefore.slice(0, 20);
    history.restoreAssessment = {
      chosen: 'migrate',
      reason: '#34 半径 4.5 格内成熟树 0 棵、生境 0 格；半径 8 格内 52/56 棵记录已移除，当前 0 株树苗（sapling）在范围内，最近的护林小屋在 10 格以外；3 年观察期内靠自然恢复或新建护林小屋补种都来不及形成有效采集容量，因此选择迁建到合法候选里生态容量最高的位置。'
    };
    const top = candidatesBefore[0];
    assert.ok(top && top.seasonCapacity > 0, 'no legal gather candidate with positive capacity');
    const demolish = act({type: 'demolish', buildingId: 34}, '#34 当前生态容量 0，拆除后在同一时点迁建');
    assert.ok(demolish.result.ok, 'demolish #34 failed: ' + JSON.stringify(demolish.result));
    // 拆除后重新读取合法候选，保证选址仍满足入口保护与地形规则。
    const candidatesAfterDemo = gatherOptions(api, sim);
    history.gatherCandidatesAfterDemolish = candidatesAfterDemo.slice(0, 20);
    let chosen = null;
    for (const c of candidatesAfterDemo) {
      if (c.seasonCapacity <= 0) break;
      const r = act({type: 'build', building: 'gather', x: c.x, z: c.z, rot: c.rot}, `迁建采集小屋到生态容量最高合法候选 (${c.x},${c.z}) cap=${c.seasonCapacity}`);
      if (r.result.ok && r.result.result?.buildingId != null) {
        chosen = c;
        const rec = captureNewBuilding(r.result.result.buildingId, 'gather');
        try {
          const b = sim.buildings.find(q => q && q.id === r.result.result.buildingId);
          if (b) rec.plannedForage = sim.forageRangeStats(b);
        } catch (e) {}
        break;
      }
    }
    assert.ok(chosen, 'gather relocation build failed on all candidates');
    history.gatherChosen = chosen;
  }

  // ---- 推进 3 年，复用 G0 同样的逐秒/5 秒采样 ----
  D.init(t0, YEARS);
  const snaps = [];
  const events = [];
  const eventSeen = new Set();
  function absorbEvents() {
    const log = sim.resources && Array.isArray(sim.resources.eventLog) ? sim.resources.eventLog : [];
    for (const ev of log) {
      if (!ev) continue;
      const evT = num(ev.t);
      if (evT < t0 - 1e-3) continue;
      const key = `${ev.id}|${ev.t}|${ev.type}|${ev.cause || ''}`;
      if (eventSeen.has(key)) continue;
      eventSeen.add(key);
      const rel = evT - t0;
      const yi = Math.max(0, Math.floor((rel - 1e-7) / 360));
      const si = Math.max(0, Math.floor((rel - 1e-7) / 90)) % 4;
      events.push({...ev, relYear: yi, relSeason: si});
    }
  }
  function snapshot(tag) { const s = D.snap(tag); snaps.push(s); return s; }
  const startSnap = snapshot('start');
  absorbEvents();
  const TOTAL = YEARS * 360;
  const dense = Array.from({length: YEARS * 4}, () => ({minFood: Infinity, maxFood: -Infinity, zeroSec: 0, low20Sec: 0, popMin: Infinity, popMax: -Infinity}));
  let advanced = 0, failed = null;
  // 跟踪新建筑各阶段时间（每 1 秒）
  for (const rec of newBuildings) {
    if (rec.obstacleTrees + rec.obstacleRocks === 0) { rec.clearingDoneAt = rec.placedTime; rec.clearingDoneRel = 0; }
  }
  for (let sec = 0; sec < TOTAL; sec++) {
    const r = api.advance(1);
    if (!r || !r.ok) { failed = r && r.error || 'advance failed'; break; }
    advanced += 1;
    const foodNow = num(sim.resources.food);
    const popNow = sim.villagers.length;
    const seg = Math.min(dense.length - 1, Math.floor((num(sim.gameTime) - t0 - 1e-7) / 90));
    const d = dense[Math.max(0, seg)];
    d.minFood = Math.min(d.minFood, foodNow); d.maxFood = Math.max(d.maxFood, foodNow);
    if (foodNow <= 1e-6) d.zeroSec++;
    if (foodNow < 20) d.low20Sec++;
    d.popMin = Math.min(d.popMin, popNow); d.popMax = Math.max(d.popMax, popNow);
    for (const rec of newBuildings) {
      if (rec.completeAt != null) continue;
      const b = sim.buildings.find(q => q && q.id === rec.id);
      if (!b) continue;
      const phase = sim.getSiteWorkState(b).phase;
      const tNow = round(sim.gameTime, 3), relNow = round(sim.gameTime - t0, 3);
      if (rec.clearingDoneAt == null && phase !== 'clearing') { rec.clearingDoneAt = tNow; rec.clearingDoneRel = relNow; rec.phases.push({t: tNow, rel: relNow, phase, progress: round(b.progress, 3), delivered: b.materialsDelivered || 0}); }
      if (b.progress >= 1) {
        rec.completeAt = tNow; rec.completeRel = relNow; rec.materialsDeliveredAtCompletion = b.materialsDelivered || 0;
        rec.completePhase = phase;
        rec.phases.push({t: tNow, rel: relNow, phase, progress: 1, delivered: b.materialsDelivered || 0});
      }
    }
    if (sec % 5 === 4 || sec === TOTAL - 1) snapshot('sample');
    absorbEvents();
  }
  const end = snapshot('end');
  const labor = ledger.result();

  // 年度食物账（与 G0 完全同口径）
  const yearRows = [];
  const seasonRows = [];
  for (let yi = 0; yi < YEARS; yi++) {
    const first = snaps.find(s => s.yearIndex === yi) || (yi === 0 ? startSnap : snaps[snaps.length - 1]);
    const nextFirst = snaps.find(s => s.yearIndex === yi + 1) || end;
    const ds = dense.slice(yi * 4, yi * 4 + 4);
    const minFood = Math.min(...ds.map(d => d.minFood), first.food, (yi + 1 === YEARS ? end.food : nextFirst.food));
    const maxFood = Math.max(...ds.map(d => d.maxFood), first.food);
    const zeroSec = ds.reduce((n, d) => n + d.zeroSec, 0);
    const lowSec = ds.reduce((n, d) => n + d.low20Sec, 0);
    const nf = normalizeFlow(D.perYear[yi]);
    const ev = events.filter(e => e.relYear === yi);
    const evCount = {};
    for (const e of ev) evCount[e.type] = (evCount[e.type] || 0) + 1;
    const frost = ev.filter(e => e.type === 'frost_damage').reduce((n, e) => n + (Number(e.amount) || 0), 0);
    const frostLossEst = frost * 8; // 霜害整畦清除；事件 loss 字段为 0.5，但实际少收一整畦 8 份（由 harvest drop 核对）
    const actualDelta = nextFirst.food - first.food;
    yearRows.push({
      yearIndex: yi, label: `Y${yi + 1}`, tStart: first.t, tEnd: nextFirst.t,
      startFood: first.food, endFood: nextFirst.food, deltaFood: round(actualDelta, 3),
      startPhysical: first.foodPhysical, endPhysical: nextFirst.foodPhysical,
      physicalDelta: round(nextFirst.foodPhysical - first.foodPhysical, 3),
      groundLotsEnd: nextFirst.pipeline.readyLots, storageCap: nextFirst.foodCap,
      minFood: round(minFood, 2), maxFood: round(maxFood, 2), zeroSec, low20Sec: lowSec,
      pop: {start: first.pop, end: nextFirst.pop, min: Math.min(...ds.map(d => d.popMin), first.pop), max: Math.max(...ds.map(d => d.popMax), first.pop)},
      pipeline: {
        startFlour: first.pipeline.flourTotal, endFlour: nextFirst.pipeline.flourTotal,
        deltaFlour: round(nextFirst.pipeline.flourTotal - first.pipeline.flourTotal, 3),
        startMillGrain: first.pipeline.millGrainTotal, endMillGrain: nextFirst.pipeline.millGrainTotal,
        endGroundReady: nextFirst.pipeline.readyLots
      },
      demandPerPop: first.pop ? round(nf.daily.requested / first.pop, 3) : null,
      flows: nf,
      conservation: {actualDelta: round(actualDelta, 4), flowDelta: round(nf.identityDelta, 4), residual: round(actualDelta - nf.identityDelta, 4)},
      events: evCount, frostDamagedBeds: frost, frostLossEstimate: round(frostLossEst, 2),
      fieldsStart: (snaps.find(s => s.yearIndex === yi) || (yi === 0 ? startSnap : null))?.fields || null
    });
  }
  for (let seg = 0; seg < YEARS * 4; seg++) {
    const first = snaps.find(s => s.rel >= seg * 90 - 1e-6) || startSnap;
    const ss = snaps.filter(s => s.rel > seg * 90 - 1e-6 && s.rel <= (seg + 1) * 90 + 1e-6);
    const last = [...ss].reverse().find(s => s.rel <= (seg + 1) * 90 + 1e-6) || first;
    const dd = dense[seg] || {minFood: first.food, maxFood: first.food, zeroSec: 0, low20Sec: 0};
    const nf = normalizeFlow(D.perSeason[seg]);
    seasonRows.push({
      seg, yearIndex: Math.floor(seg / 4), season: ['春', '夏', '秋', '冬'][seg % 4],
      tStart: first.t, tEnd: last.t, popStart: first.pop, popEnd: last.pop,
      startFood: first.food, endFood: last.food, minFood: round(dd.minFood, 2), maxFood: round(dd.maxFood, 2),
      zeroSec: dd.zeroSec, low20Sec: dd.low20Sec,
      primary: round(nf.primary, 2), farm: round(nf.farm.total, 2), wild: round(nf.wild, 2),
      bakeryBread: round(nf.bakeryBread, 2), grainToMill: round(nf.grainToMill, 2), processingNet: round(nf.processingNet, 2),
      dailyRequested: round(nf.daily.requested, 2), dailyTaken: round(nf.daily.taken, 2), dailyUnmet: round(nf.daily.unmet, 2),
      growthTaken: round(nf.growth.taken, 2), deltaFood: round(last.food - first.food, 2)
    });
  }

  // ---- 农业指标（来自劳动账本的 sow / drop / frost 事件）----
  const newPlotIds = new Set(newBuildings.filter(b => b.type === 'plot').map(b => b.id));
  const existingPlotIds = new Set(initialBuildings.filter(b => b.type === 'plot').map(b => b.id));
  const allPlotIds = new Set([...existingPlotIds, ...newPlotIds]);
  function relYearOfEvent(e) { return Math.max(0, Math.min(YEARS - 1, Math.floor((num(e.t) - t0 - 1e-7) / 360))); }
  function relSeasonOfEvent(e) { return Math.max(0, Math.floor((num(e.t) - t0 - 1e-7) / 90) % 4); }
  const sowEvents = labor.events.filter(e => e.type === 'sow' && allPlotIds.has(e.buildingId));
  const harvestEvents = labor.events.filter(e => e.type === 'drop' && e.crop && e.kind === 'rawGrain' && allPlotIds.has(e.buildingId));
  const frostEvents = labor.events.filter(e => e.type === 'frost');
  const fieldYears = [];
  for (let yi = 0; yi < YEARS; yi++) {
    const tA = t0 + yi * 360, tB = t0 + (yi + 1) * 360;
    const completedNewBySpringStart = newBuildings.filter(b => b.type === 'plot' && b.completeAt != null && b.completeAt <= tA + 1e-3).length;
    const completedNewBySpringEnd = newBuildings.filter(b => b.type === 'plot' && b.completeAt != null && b.completeAt <= tA + 90 + 1e-3).length;
    const plotsAtSpringStart = existingPlotIds.size + completedNewBySpringStart;
    const plotsCompleteBySpringEnd = existingPlotIds.size + completedNewBySpringEnd;
    const yiSow = sowEvents.filter(e => num(e.t) >= tA - 1e-6 && num(e.t) < tA + 90 - 1e-6);
    const sownIds = new Set(yiSow.map(e => e.buildingId));
    const newSownIds = new Set(yiSow.filter(e => newPlotIds.has(e.buildingId)).map(e => e.buildingId));
    const yiHarvest = harvestEvents.filter(e => num(e.t) >= tA - 1e-6 && num(e.t) < tB - 1e-6);
    const harvestedIds = new Set(yiHarvest.map(e => e.buildingId));
    const newHarvest = yiHarvest.filter(e => newPlotIds.has(e.buildingId));
    const newHarvestIds = new Set(newHarvest.map(e => e.buildingId));
    const harvestAmount = yiHarvest.reduce((n, e) => n + num(e.amount), 0);
    const newHarvestAmount = newHarvest.reduce((n, e) => n + num(e.amount), 0);
    const yiFrost = frostEvents.filter(e => num(e.t) >= tA - 1e-6 && num(e.t) < tB - 1e-6);
    const frostLostBeds = yiFrost.reduce((n, e) => n + (Array.isArray(e.before) ? e.before.length : num(e.lost)), 0);
    const nf = normalizeFlow(D.perYear[yi]);
    fieldYears.push({
      yearIndex: yi, label: `Y${yi + 1}`,
      plotsAtSpringStart, plotsCompleteBySpringEnd, newPlotsCompletedBySpringStart: completedNewBySpringStart,
      newPlotsCompletedBySpringEnd: completedNewBySpringEnd,
      sowEvents: yiSow.length, sownPlots: sownIds.size,
      sowCompletionRate: plotsCompleteBySpringEnd ? round(sownIds.size / plotsCompleteBySpringEnd, 4) : null,
      newPlotsSown: newSownIds.size,
      newPlotSowRate: completedNewBySpringEnd ? round(newSownIds.size / completedNewBySpringEnd, 4) : null,
      harvestEvents: yiHarvest.length, harvestedPlots: harvestedIds.size,
      harvestCompletionRate: sownIds.size ? round(harvestedIds.size / sownIds.size, 4) : null,
      harvestGrainAmount: round(harvestAmount, 2), newPlotsHarvested: newHarvestIds.size, newPlotsHarvestAmount: round(newHarvestAmount, 2),
      actualYieldPerHarvestedPlot: harvestedIds.size ? round(harvestAmount / harvestedIds.size, 3) : null,
      farmFlowGrain: round(nf.farm.grain, 2), wildFlow: round(nf.wild, 2),
      frostLostBeds, frostLossEstimateBeds: yearRows[yi].frostLossEstimate,
      firstSowT: yiSow.length ? round(Math.min(...yiSow.map(e => num(e.t))), 2) : null,
      lastSowT: yiSow.length ? round(Math.max(...yiSow.map(e => num(e.t))), 2) : null,
      firstHarvestT: yiHarvest.length ? round(Math.min(...yiHarvest.map(e => num(e.t))), 2) : null,
      lastHarvestT: yiHarvest.length ? round(Math.max(...yiHarvest.map(e => num(e.t))), 2) : null
    });
  }

  // ---- 劳动与产业产出（按相对年份汇总）----
  const laborYears = [];
  const industryWorkTotals = {};
  for (let yi = 0; yi < YEARS; yi++) {
    const periods = labor.periods.filter(p => (p.year - startYear) === yi);
    const byRole = {};
    let totalWork = 0, totalAll = 0, popSeconds = 0, readySeconds = 0;
    for (const p of periods) {
      popSeconds += num(p.populationSeconds); readySeconds += num(p.readySeconds);
      for (const [role, times] of Object.entries(p.byRole || {})) {
        if (!byRole[role]) byRole[role] = blank();
        addTime(byRole[role], times);
      }
      totalWork += num(p.counts?.work); totalAll += CLASSES.reduce((n, k) => n + num(p.counts?.[k]), 0);
    }
    const roles = {};
    for (const [role, t] of Object.entries(byRole)) {
      roles[role] = roundTime(t);
      if (['farm','gather','lumber','woodcutter','mill','bakery','mine','blacksmith','hunter','stonePit','fisher','tailor','market','tradingPost'].includes(role)) {
        if (!industryWorkTotals[role]) industryWorkTotals[role] = {work: 0, walk: 0, haul: 0, wait: 0, idle: 0, other: 0, total: 0};
        addTime(industryWorkTotals[role], t);
      }
    }
    const constructionClearing = {work: 0, walk: 0, haul: 0, wait: 0, idle: 0, other: 0, total: 0};
    for (const [role, t] of Object.entries(byRole)) {
      if (/^(construction|construction-supply|clear:|transport:clearing)/.test(role)) addTime(constructionClearing, t);
    }
    const farm = roles.farm || {work: 0, walk: 0, haul: 0, wait: 0, idle: 0, other: 0, total: 0};
    laborYears.push({
      yearIndex: yi, label: `Y${yi + 1}`,
      populationSeconds: round(popSeconds, 1), readySeconds: round(readySeconds, 1),
      allRoleWorkSeconds: round(totalWork, 1), allRoleTotalSeconds: round(totalAll, 1),
      farm: farm,
      farmWorkSeconds: farm.work, farmTravelHaulSeconds: round((farm.walk || 0) + (farm.haul || 0), 2), farmWaitSeconds: farm.wait,
      constructionClearing: roundTime(constructionClearing),
      roles
    });
  }
  const industryWorkRounded = Object.fromEntries(Object.entries(industryWorkTotals).map(([k, v]) => [k, roundTime(v)]));

  // 其他产业产出：每年账本商品产出 + 期末资源/建筑
  const commodityProductionYears = [];
  for (let yi = 0; yi < YEARS; yi++) {
    const periods = labor.periods.filter(p => (p.year - startYear) === yi);
    const prod = {}, delivered = {};
    for (const p of periods) {
      for (const [k, v] of Object.entries(p.commodityProduction || {})) prod[k] = round((prod[k] || 0) + num(v), 3);
      for (const [k, v] of Object.entries(p.commodityDelivered || {})) delivered[k] = round((delivered[k] || 0) + num(v), 3);
    }
    commodityProductionYears.push({yearIndex: yi, label: `Y${yi + 1}`, commodityProduction: prod, commodityDelivered: delivered});
  }

  // 采集建筑生态容量（期末）
  const gatherBuildingsEnd = api.observe().buildings.filter(b => b.type === 'gather').map(b => {
    const bb = sim.buildings.find(q => q && q.id === b.id);
    let forage = null;
    try { forage = bb ? sim.forageRangeStats(bb) : null; } catch (e) {}
    return {id: b.id, x: b.x, z: b.z, complete: b.complete, active: b.active, crew: b.crew?.length ?? 0, staffLimit: b.staffLimit ?? null, forage};
  });
  const gatherBuildingsStart = initialBuildings.filter(b => b.type === 'gather').map(b => {
    const bb = sim.buildings.find(q => q && q.id === b.id);
    return {id: b.id, x: b.x, z: b.z};
  });
  // 单块新增田明细：是否完成、何时完成、清障、播收
  const detailsNewPlots = newBuildings.filter(b => b.type === 'plot').map(b => {
    const rec = {...b};
    rec.sowYears = [];
    rec.harvestYears = [];
    for (let yi = 0; yi < YEARS; yi++) {
      const tA = t0 + yi * 360, tB = t0 + (yi + 1) * 360;
      const sw = sowEvents.find(e => e.buildingId === b.id && num(e.t) >= tA - 1e-6 && num(e.t) < tA + 90 - 1e-6);
      if (sw) rec.sowYears.push({yearIndex: yi, t: round(sw.t, 2), rel: round(sw.t - t0, 2)});
      const hv = harvestEvents.filter(e => e.buildingId === b.id && num(e.t) >= tA - 1e-6 && num(e.t) < tB - 1e-6);
      if (hv.length) rec.harvestYears.push({yearIndex: yi, events: hv.length, amount: round(hv.reduce((n, e) => n + num(e.amount), 0), 2)});
    }
    return rec;
  });

  const diagnosis = yearRows.map(y => {
    const f = y.flows;
    const need = f.daily.requested + f.growth.taken + f.raid.taken + f.unlabeled.taken;
    const supply = f.primary + f.processingNet + f.otherNet;
    const annualGap = supply - need;
    return {
      label: y.label, supply: round(supply, 2), need: round(need, 2), annualGap: round(annualGap, 2),
      demandOnly: round(f.daily.requested, 2), primary: round(f.primary, 2), processingNet: round(f.processingNet, 2), otherNet: round(f.otherNet, 2),
      openingStock: y.startFood, closingStock: y.endFood, minStock: y.minFood,
      openingPhysical: y.startPhysical, closingPhysical: y.endPhysical, physicalDelta: y.physicalDelta,
      groundLotsEnd: y.groundLotsEnd, storageCap: y.storageCap,
      unmet: round(f.daily.unmet, 2), zeroSec: y.zeroSec,
      kind: annualGap < -1e-6 ? '年度总量不足' : (f.daily.unmet > 1e-6 || y.minFood <= 1e-6 ? '季节性库存断裂' : '总量可覆盖')
    };
  });

  return {
    arm, kind: 'frosthold-food-expansion-arm', generatedAt: new Date().toISOString(),
    repo: REPO, save: SAVE, saveFile: path.basename(SAVE), seed: SEED, years: YEARS,
    t0, tEnd: sim.gameTime, advancedSeconds: advanced, failed, startYear,
    actions, newBuildings: arm === 'G3' ? newBuildings : detailsNewPlots, history,
    initial: {resources: initialResources, buildings: initialBuildings, observe: {population: initialObserve.population, food: initialObserve.resources.food, storage: initialObserve.storage, firewood: initialObserve.firewood}},
    start: startSnap, end, snaps,
    yearRows, seasonRows, events, laborYears, industryWorkTotals: industryWorkRounded,
    commodityProductionYears, fieldYears, gatherBuildingsStart, gatherBuildingsEnd,
    summary: {
      annualDemand: yearRows.map(y => ({label: y.label, popStart: y.pop.start, popEnd: y.pop.end, demand: round(y.flows.daily.requested, 2)})),
      diagnosis,
      finalPipeline: end.pipeline,
      note: '只通过公开 GameAPI 执行 actions；G0 复用归档数据，不重跑。流量口径与 food-collapse-diagnose.mjs 相同；annualGap 是入仓即食流量口径（G2 Y3 有 39.1 份已收割但期末仍在地面待入库，用 physicalDelta 看物理库存变化）。早霜损失按每畦 8 份估算，不计入守恒残差。'
    }
  };
}

// ---- 主入口 ----
const baseline = loadG0();
const arms = {};
for (const arm of ARMS) {
  const t = Date.now();
  const r = runArm(arm);
  arms[arm] = r;
  console.error(JSON.stringify({arm, ms: Date.now() - t, failed: r.failed, actions: r.actions.length, newBuildings: r.newBuildings.map(b => ({id: b.id, type: b.type, x: b.x, z: b.z, completeRel: b.completeRel, obstacleTrees: b.obstacleTrees})), yearRows: r.yearRows.map((y, i) => ({label: y.label, open: y.startFood, close: y.endFood, min: y.minFood, gap: r.summary.diagnosis[i].annualGap, zeroSec: y.zeroSec})), fieldYears: r.fieldYears}));
}
const result = {
  kind: 'frosthold-food-expansion-legal',
  generatedAt: new Date().toISOString(),
  repo: REPO, save: SAVE, saveFile: path.basename(SAVE), seed: SEED, years: YEARS,
  productionRulesChanged: false,
  g0Baseline: baseline,
  arms,
  note: 'G0 直接复用归档的 food-collapse-pop25-3y.json.gz（同一存档 seed 2027），未重跑；G1/G2/G3 从同一存档出发，各自只通过 GameAPI 执行一次开局合法操作，然后只调用 advance 推进 3 年。'
};
fs.mkdirSync(path.dirname(OUT), {recursive: true});
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1048576).toFixed(2)} MB)`);
for (const arm of ARMS) {
  const r = arms[arm];
  console.log(`\n[${arm}] actions=${r.actions.length} new=${r.newBuildings.map(b => b.type + ':' + b.id).join(',')}`);
  for (const y of r.yearRows) {
    const d = r.summary.diagnosis[y.yearIndex];
    const fy = r.fieldYears[y.yearIndex];
    console.log(`${y.label} pop ${y.pop.start}→${y.pop.end} food ${y.startFood.toFixed(1)}→${y.endFood.toFixed(1)} min ${y.minFood.toFixed(1)} gap ${d.annualGap.toFixed(1)} unmet ${d.unmet.toFixed(1)} zero ${y.zeroSec}s | plots ${fy.plotsCompleteBySpringEnd} sown ${fy.sownPlots} (${(fy.sowCompletionRate * 100).toFixed(1)}%) harvested ${fy.harvestedPlots} (${fy.harvestCompletionRate == null ? '-' : (fy.harvestCompletionRate * 100).toFixed(1)}%) grain ${fy.harvestGrainAmount.toFixed(1)} newHarvest ${fy.newPlotsHarvested}/${r.newBuildings.filter(b => b.type === 'plot').length} newGrain ${fy.newPlotsHarvestAmount.toFixed(1)} | farmWork ${r.laborYears[y.yearIndex].farm.work.toFixed(0)}s farmAll ${r.laborYears[y.yearIndex].farm.total.toFixed(0)}s`);
  }
}
