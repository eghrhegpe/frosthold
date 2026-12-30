#!/usr/bin/env node
// R10 劳动/木柴/断粮收敛实验：只读仿真与运行时插桩。
// 运行：node build.mjs && node experiments/r10-converge-labor.mjs [--json] [--seeds 719,720,721]
//
// 本脚本不修改 src/、既有测试、存档或生产数值。它在内存中加载构建产物，
// 仅包装 dropGoods / p2.food.consume / eventLog.push 做观察，并逐 tick 分类居民状态。
// seedBuild 是测试夹具：直接把完工建筑放入地图，绕过真实建造费用、清障、运料和施工时间。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
const duration = 720;
const dt = 0.5;
let sampleEvery = 5;
const seasonLength = 90;
const eps = 1e-7;

if (!fs.existsSync(htmlPath)) {
  console.error('未找到 frosthold-threejs.html，请先执行：node build.mjs');
  process.exit(2);
}

const html = fs.readFileSync(htmlPath, 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*$/gm, '');

function makeStub() {
  const target = function () {};
  return new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p in t) return t[p];
      const v = makeStub();
      t[p] = v;
      return v;
    },
    set(t, p, v) { t[p] = v; return true; },
    apply() { return makeStub(); },
    construct() { return makeStub(); },
    has() { return true; },
  });
}

function boot(seed) {
  const els = new Map();
  const store = new Map();
  // 与 experiments/balance/sim.mjs 相同：运行时 Math.random 也固定到 719；
  // 源码内部 rnd() 则由初始 let seed=... 控制。
  const rng = (() => {
    let state = 719;
    return () => ((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296);
  })();
  const math = Object.create(Math);
  math.random = rng;
  const sandbox = {
    console, Math: math, Date, JSON, Number, String, Array, Object, Map, Set,
    isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener: () => {}, removeEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { reload() {} }, navigator: { userAgent: 'node' },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
      clear: () => store.clear(),
    },
    document: {
      getElementById(id) {
        if (!els.has(id)) els.set(id, makeStub());
        return els.get(id);
      },
      querySelectorAll: () => [],
      querySelector: () => makeStub(),
      createElement: () => makeStub(),
      addEventListener: () => {},
      removeEventListener: () => {},
      body: makeStub(),
    },
    THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);

  // 仅在内存源码中替换初始 RNG；不写盘、不改 src。默认游戏本身也是 719。
  const seededSrc = gameSrc.replace(/let seed=719;/, `let seed=${Number(seed) || 719};`);
  if (!seededSrc.includes(`let seed=${Number(seed) || 719};`)) {
    throw new Error('未能替换初始种子；游戏源码中的 seed 声明已变化。');
  }

  const hook = `
  globalThis.__r10 = (() => {
    const __consume = [];
    const __drops = [];
    const __foodAdds = [];
    const __events = [];

    function num(v, digits = 2) {
      return Number.isFinite(Number(v)) ? Number(Number(v).toFixed(digits)) : null;
    }

    function classify(v) {
      if (!readyWorker(v)) return 'settling';
      const state = v.state;
      const jobType = v.job?.type || null;
      if (state === 'working' || state === 'building' || state === 'workingRock' || state === 'clearingSite') {
        if (state === 'building') return 'build';
        if (state === 'clearingSite') return 'clear';
        if (state === 'workingRock') return 'mine_work';
        if (jobType === 'plot' || jobType === 'farm') return 'field_work';
        if (jobType === 'hall') return 'handmill_work';
        if (jobType === 'mill') return 'watermill_work';
        if (jobType === 'woodcutter') return 'woodcutter_work';
        if (jobType === 'lumber') return 'lumber_work';
        if (jobType === 'gather') return 'gather_work';
        if (jobType) return jobType + '_work';
        return 'other_work';
      }
      if (state === 'toPickup' || state === 'return') {
        const lot = v.lot;
        const kind = v.carry || lot?.kind || 'unknown';
        if (lot?.mill) return 'haul_raw_to_mill';
        if (kind === 'rawGrain') return 'haul_raw';
        if (kind === 'food' || kind === 'hunter') return 'haul_food';
        if (kind === 'firewood') return 'haul_firewood';
        if (kind === 'wood') return 'haul_wood';
        if (kind === 'stone') return 'haul_stone';
        if (kind === 'tool') return 'haul_tool';
        return 'haul_other';
      }
      if (state === 'toWork') return jobType ? 'walk_to_' + jobType : 'walk_work';
      if (state === 'toSupply' || state === 'toSite' || state === 'toBuild') return 'construction_transport';
      if (state === 'toRock') return 'walk_to_rock';
      if (state === 'idle') return v.wandering ? 'idle_wander' : 'idle_wait';
      return state || 'unknown';
    }

    function laborCounts() {
      const out = {};
      for (const v of villagers) {
        const k = classify(v);
        out[k] = (out[k] || 0) + 1;
      }
      return out;
    }

    function lotSummary() {
      const out = {
        rawStore: num(totalGrain(), 3),
        firewoodGroundWaiting: 0,
        firewoodGroundClaimed: 0,
        rawMillMachine: 0,
        rawToMill: 0,
        rawToMillWaiting: 0,
        rawToMillClaimed: 0,
        rawFieldWaiting: 0,
        rawFieldClaimed: 0,
        rawWaitingAmount: 0,
        rawClaimedAmount: 0,
        rawWaitingLots: 0,
        rawOldestWaitingAge: null,
        rawOldestAllAge: null,
        foodGroundWaiting: 0,
        foodGroundClaimed: 0,
        foodGroundWaitingLots: 0,
        foodOldestWaitingAge: null,
        foodOldestAllAge: null,
        foodWaitingByKind: {},
      };
      for (const b of buildings) if (b.type === 'mill') out.rawMillMachine += b.millGrain || 0;
      for (const l of groundLots) {
        const amount = Number(l.amount) || 0;
        const age = Math.max(0, gameTime - (l.since || gameTime));
        if (l.kind === 'firewood') {
          if (l.worker) out.firewoodGroundClaimed += amount;
          else out.firewoodGroundWaiting += amount;
        }
        if (l.kind === 'rawGrain') out.rawOldestAllAge = Math.max(out.rawOldestAllAge || 0, age);
        if (l.kind === 'food' || l.kind === 'hunter') out.foodOldestAllAge = Math.max(out.foodOldestAllAge || 0, age);
        if (l.kind === 'rawGrain') {
          if (l.mill) {
            out.rawToMill += amount;
            if (l.worker) out.rawToMillClaimed += amount;
            else out.rawToMillWaiting += amount;
          } else if (l.worker) {
            out.rawFieldClaimed += amount;
          } else {
            out.rawFieldWaiting += amount;
            out.rawWaitingAmount += amount;
            out.rawWaitingLots += 1;
            out.rawOldestWaitingAge = Math.max(out.rawOldestWaitingAge || 0, age);
          }
          if (l.worker) out.rawClaimedAmount += amount;
        } else if (l.kind === 'food' || l.kind === 'hunter') {
          if (l.worker) {
            out.foodGroundClaimed += amount;
          } else {
            out.foodGroundWaiting += amount;
            out.foodGroundWaitingLots += 1;
            out.foodOldestWaitingAge = Math.max(out.foodOldestWaitingAge || 0, age);
            const kind = l.foodKind || l.kind;
            out.foodWaitingByKind[kind] = (out.foodWaitingByKind[kind] || 0) + amount;
          }
        }
      }
      for (const k of ['firewoodGroundWaiting','firewoodGroundClaimed','rawMillMachine','rawToMill','rawToMillWaiting','rawToMillClaimed','rawFieldWaiting','rawFieldClaimed','rawWaitingAmount','rawClaimedAmount','foodGroundWaiting','foodGroundClaimed']) {
        out[k] = num(out[k], 3);
      }
      for (const k of ['rawOldestWaitingAge','rawOldestAllAge','foodOldestWaitingAge','foodOldestAllAge']) {
        if (out[k] != null) out[k] = num(out[k], 1);
      }
      return out;
    }

    function cropSummary() {
      const out = { fields: 0, beds: 0, sown: 0, mature: 0, stages: {}, activeFields: 0, staffLimit: 0, workers: 0 };
      for (const b of buildings) {
        if (!isField(b)) continue;
        out.fields += 1;
        if (b.active !== false) out.activeFields += 1;
        out.staffLimit += b.staffLimit ?? maxJobs(b);
        out.workers += (b.workers || []).length;
        for (const c of b.sown || []) {
          if (!c) continue;
          out.beds += 1;
          out.sown += 1;
          const stage = cropStage(c);
          out.stages[stage] = (out.stages[stage] || 0) + 1;
          if (stage === 4) out.mature += 1;
        }
      }
      return out;
    }

    function siteSummary(type) {
      return buildings.filter(b => b.type === type).map(b => {
        const workers = b.workers || [];
        const waitingFood = type === 'mill' || type === 'hall'
          ? fieldLots(b).filter(l => l.kind === 'food' && !l.worker)
          : [];
        return {
          x: b.x, z: b.z, progress: b.progress, active: b.active !== false,
          staffLimit: b.staffLimit ?? null,
          stopAt: b.stopAt ?? null,
          stockReached: b.stopAt != null && resources.firewood >= b.stopAt,
          workers: workers.length,
          working: workers.filter(w => w.state === 'working').length,
          traveling: workers.filter(w => ['toWork','toPickup','return','toSupply','toSite','toBuild'].includes(w.state)).length,
          idle: workers.filter(w => w.state === 'idle').length,
          millGrain: num(b.millGrain || 0, 2),
          foodWaitingLots: waitingFood.length,
          foodWaitingAmount: num(waitingFood.reduce((s,l) => s + (l.amount || 0), 0), 2),
          occupants: b.occupants ?? 0,
        };
      });
    }

    function forestSummary() {
      try {
        return {
          cells: grid.filter(t => t.type === 'forest').length,
          trees: Array.isArray(treePositions) ? treePositions.length : (treePositions?.size ?? null),
          stumps: stumps?.size ?? null,
          saplings: saplings?.size ?? null,
          removed: removedForest?.size ?? null,
          lumber: buildings.filter(b => b.type === 'lumber').map(b => ({
            x: b.x, z: b.z, forestMode: b.forestMode ?? 0,
            workers: (b.workers || []).length,
            active: b.active !== false,
          })),
        };
      } catch {
        return null;
      }
    }

    function peopleDetail() {
      return villagers.map((v, i) => ({
        i,
        state: v.state,
        job: v.job?.type || null,
        post: v.post?.type || null,
        farmPost: v.farmPost?.type || null,
        carry: v.carry || null,
        carryAmount: num(v.carryAmount || 0, 2),
        lotKind: v.lot?.kind || null,
        lotMill: !!v.lot?.mill,
        lotAmount: num(v.lot?.amount || 0, 2),
        x: num(v.x, 1), z: num(v.z, 1),
        ready: readyWorker(v),
        wait: num(v.wait || 0, 1),
        blockReason: v.lastBlockReason || null,
      }));
    }

    function snapshot() {
      const r = resources;
      const nutritionRate = r.nutritionRate || {};
      const nutritionPct = Object.keys(nutritionRate).length
        ? Math.round((Object.values(nutritionRate).reduce((a, b) => a + (Number(b) || 0), 0) / Object.keys(nutritionRate).length) * 100)
        : null;
      return {
        t: num(gameTime, 2),
        year, season: seasonIndex, seasonTime: num(seasonTime, 2),
        food: num(r.food, 3),
        foodTypes: Object.fromEntries(Object.entries(r.foodTypes || {}).map(([k,v]) => [k, num(v, 3)])),
        raw: lotSummary(),
        wood: num(r.wood, 3),
        stone: num(r.stone, 3),
        firewood: num(r.firewood, 3),
        tools: num(r.tools || 0, 3),
        pop: villagers.length,
        health: num(r.health, 2),
        happiness: num(r.happiness, 2),
        nutritionPct,
        nutritionRate: Object.fromEntries(Object.entries(nutritionRate).map(([k,v]) => [k, num(v, 3)])),
        heatRate: p2.housingHeat?.rate ? num(p2.housingHeat.rate(), 5) : null,
        clothes: num(r.clothes || 0, 2),
        woodAvailable: p2.woodPolicy?.available ? num(p2.woodPolicy.available(), 2) : null,
        woodReserve: p2.woodPolicy?.playerReserve ? num(p2.woodPolicy.playerReserve(), 2) : null,
        delivered: {
          food: num(deliveries.food || 0, 3),
          rawGrain: num(deliveries.rawGrain || 0, 3),
          wood: num(deliveries.wood || 0, 3),
          firewood: num(deliveries.firewood || 0, 3),
          stone: num(deliveries.stone || 0, 3),
        },
        labor: laborCounts(),
        crops: cropSummary(),
        forest: forestSummary(),
        sites: {
          house: siteSummary('house'),
          woodcutter: siteSummary('woodcutter'),
          lumber: siteSummary('lumber'),
          mill: siteSummary('mill'),
          hall: siteSummary('hall'),
        },
        roleCaps: { ...(roleCaps || {}) },
        handmill: handmillPlan ? {
          target: handmillPlan.target,
          nextAt: num(handmillPlan.nextAt, 1),
          last: handmillPlan.last ? { ...handmillPlan.last } : null,
        } : null,
        eventCount: (r.eventLog || []).length,
      };
    }

    const originalDrop = dropGoods;
    dropGoods = function(v, b, kind, amount, leather = 0, clearing = false, keepWorker = false) {
      __drops.push({
        t: num(gameTime, 2),
        kind,
        amount: Number(amount) || 0,
        source: clearing ? 'clearing' : (b?.type || 'unknown'),
        x: num(v?.x, 1), z: num(v?.z, 1),
      });
      return originalDrop.apply(this, arguments);
    };

    const originalConsume = p2.food.consume;
    p2.food.consume = function(amount, reason) {
      const before = resources.food;
      const took = originalConsume.apply(this, arguments);
      __consume.push({
        t: num(gameTime, 2),
        requested: Number(amount) || 0,
        took: Number(took) || 0,
        before: num(before, 3),
        after: num(resources.food, 3),
        reason: reason || 'unspecified',
        pop: villagers.length,
      });
      return took;
    };

    const originalAdd = p2.food.add;
    p2.food.add = function(kind, amount, store, lot) {
      const gain = originalAdd.apply(this, arguments);
      if (gain > 0) {
        __foodAdds.push({
          t: num(gameTime, 2), kind, amount: gain,
          source: lot?.source || null,
          fx: lot?.fx ?? null, fz: lot?.fz ?? null,
          store: store?.type || (store === null ? 'central' : 'unknown'),
        });
      }
      return gain;
    };

    const originalEventPush = resources.eventLog.push.bind(resources.eventLog);
    resources.eventLog.push = function(ev) {
      __events.push(ev);
      return originalEventPush(ev);
    };

    return {
      get gameTime() { return gameTime; },
      get seasonIndex() { return seasonIndex; },
      get seasonTime() { return seasonTime; },
      get year() { return year; },
      get resources() { return resources; },
      get villagers() { return villagers; },
      get buildings() { return buildings; },
      get groundLots() { return groundLots; },
      get deliveries() { return deliveries; },
      get p2() { return p2; },
      get GRAIN_PROCESS() { return GRAIN_PROCESS; },
      get roleCaps() { return roleCaps; },
      classify, laborCounts, snapshot, peopleDetail,
      drain() {
        return {
          consume: __consume.splice(0),
          drops: __drops.splice(0),
          foodAdds: __foodAdds.splice(0),
        };
      },
      events() { return __events.slice(); },
      seed(n) { seed = Number(n) || 719; },
      step(dt) { stepWorld(dt); },
      seedBuild(type, x, z) { seedBuild(type, x, z); },
    };
  })();
  `;

  new vm.Script(seededSrc + '\n' + hook, { filename: `r10-converge-labor-${seed}.js` })
    .runInContext(sandbox);
  return sandbox.__r10;
}

function emptyLabor() {
  return {};
}

function addTo(bucket, key, seconds) {
  bucket[key] = (bucket[key] || 0) + seconds;
}

function groupLabor(counts) {
  const groups = {
    field_work: ['field_work'],
    handmill_work: ['handmill_work'],
    watermill_work: ['watermill_work'],
    woodcutter_work: ['woodcutter_work'],
    lumber_work: ['lumber_work'],
    gather_work: ['gather_work'],
    other_production: [],
    food_haul: ['haul_food', 'haul_raw', 'haul_raw_to_mill'],
    other_haul: ['haul_firewood', 'haul_wood', 'haul_stone', 'haul_tool', 'haul_other'],
    travel_build: [],
    build_clear: ['build', 'clear', 'mine_work'],
    idle: ['idle_wait', 'idle_wander'],
    settling: ['settling'],
  };
  const out = Object.fromEntries(Object.keys(groups).map(k => [k, 0]));
  for (const [key, secs] of Object.entries(counts)) {
    if (groups.field_work.includes(key)) out.field_work += secs;
    else if (groups.handmill_work.includes(key)) out.handmill_work += secs;
    else if (groups.watermill_work.includes(key)) out.watermill_work += secs;
    else if (groups.woodcutter_work.includes(key)) out.woodcutter_work += secs;
    else if (groups.lumber_work.includes(key)) out.lumber_work += secs;
    else if (groups.gather_work.includes(key)) out.gather_work += secs;
    else if (key.startsWith('haul_')) {
      if (['haul_food', 'haul_raw', 'haul_raw_to_mill'].includes(key)) out.food_haul += secs;
      else out.other_haul += secs;
    } else if (key.startsWith('walk_to_') || key === 'construction_transport') {
      out.travel_build += secs;
    } else if (['build', 'clear', 'mine_work'].includes(key)) {
      out.build_clear += secs;
    } else if (key.startsWith('idle')) {
      out.idle += secs;
    } else if (key === 'settling') {
      out.settling += secs;
    } else {
      out.other_production += secs;
    }
  }
  return out;
}

function aggregateBySegment(events, keyFn, valueFn, segments = 8) {
  const out = Array.from({ length: segments }, () => ({}));
  for (const ev of events) {
    const seg = Math.min(segments - 1, Math.floor((ev.t + eps) / seasonLength));
    const k = keyFn(ev);
    out[seg][k] = (out[seg][k] || 0) + valueFn(ev);
  }
  return out;
}

function runSeed(seed) {
  const s = boot(seed);
  const initial = {
    seed,
    food: s.resources.food,
    foodTypes: { ...s.resources.foodTypes },
    wood: s.resources.wood,
    firewood: s.resources.firewood,
    stone: s.resources.stone,
    rawGrain: s.resources.rawGrain,
    pop: s.villagers.length,
    autoFarm: s.resources.autoFarm ?? null,
    season: s.seasonIndex,
    buildings: s.buildings.map(b => ({ type: b.type, x: b.x, z: b.z, staffLimit: b.staffLimit ?? null, stopAt: b.stopAt ?? null })),
  };

  // 与 r10-playable-smoke.mjs 完全相同的测试夹具；绕过真实建造费用。
  s.seedBuild('house', -2, -3);
  s.seedBuild('woodcutter', 4, 4);
  s.seedBuild('mill', 6, 4);

  const samples = [s.snapshot()];
  const laborSegments = Array.from({ length: Math.ceil(duration / seasonLength) }, emptyLabor);
  const laborDetailedSegments = Array.from({ length: Math.ceil(duration / seasonLength) }, emptyLabor);
  const consumeSegments = Array.from({ length: Math.ceil(duration / seasonLength) }, () => ({}));
  const consumeRequestSegments = Array.from({ length: Math.ceil(duration / seasonLength) }, () => ({}));
  const dropSegments = Array.from({ length: Math.ceil(duration / seasonLength) }, () => ({}));
  const foodAddSegments = Array.from({ length: Math.ceil(duration / seasonLength) }, () => ({}));
  const lastConsume = [];
  const zeros = [];
  let zeroActive = false;
  let zeroStart = null;
  let zeroSamples = [];
  let prevFood = s.resources.food;
  const woodThresholds = [50, 100, 150, 200].map(threshold => ({ threshold, reachedAt: null }));
  const woodRuns = [];
  const productionTiming = {
    firewood: { firstAt: null, lastAt: null, amount: 0 },
    wood: { firstAt: null, lastAt: null, amount: 0 },
    rawGrain: { firstAt: null, lastAt: null, amount: 0 },
    food: { firstAt: null, lastAt: null, amount: 0 },
  };
  let currentPositiveRun = null;

  for (let t = 0; t < duration; t += dt) {
    const beforeT = s.gameTime;
    s.step(dt);
    const now = s.gameTime;
    const seg = Math.min(laborSegments.length - 1, Math.floor((now - eps) / seasonLength));

    for (const v of s.villagers) {
      const key = s.classify(v);
      addTo(laborDetailedSegments[seg], key, dt);
      addTo(laborSegments[seg], key, dt);
    }

    const drained = s.drain();
    for (const ev of drained.consume) {
      lastConsume.push(ev);
      if (lastConsume.length > 24) lastConsume.shift();
      const reason = ev.reason || 'unspecified';
      consumeSegments[seg][reason] = (consumeSegments[seg][reason] || 0) + ev.took;
      consumeRequestSegments[seg][reason] = (consumeRequestSegments[seg][reason] || 0) + ev.requested;
    }
    for (const ev of drained.drops) {
      const source = `${ev.kind}:${ev.source}`;
      dropSegments[seg][source] = (dropSegments[seg][source] || 0) + ev.amount;
      const timing = productionTiming[ev.kind];
      if (timing) {
        timing.firstAt ??= ev.t;
        timing.lastAt = ev.t;
        timing.amount += ev.amount;
      }
    }
    for (const ev of drained.foodAdds) {
      const key = `${ev.kind}:${ev.source || 'unknown'}`;
      foodAddSegments[seg][key] = (foodAddSegments[seg][key] || 0) + ev.amount;
    }

    const food = s.resources.food;
    if (food <= eps) {
      if (!zeroActive) {
        zeroActive = true;
        zeroStart = {
          t: num(now, 2),
          previousFood: num(prevFood, 3),
          consume: lastConsume.slice(-12),
          snapshot: s.snapshot(),
          people: s.peopleDetail(),
        };
        zeroSamples = [];
      }
      if (Math.abs(now / sampleEvery - Math.round(now / sampleEvery)) < eps || now >= duration - eps) {
        zeroSamples.push({ t: num(now, 2), snapshot: s.snapshot() });
      }
    } else if (zeroActive) {
      zeroActive = false;
      zeros.push({ ...zeroStart, endAt: num(now, 2), recovered: true, samples: zeroSamples });
      zeroStart = null;
      zeroSamples = [];
    }

    for (const th of woodThresholds) {
      if (th.reachedAt == null && s.resources.firewood >= th.threshold) th.reachedAt = num(now, 2);
    }
    const alignedSample = Math.abs(now / sampleEvery - Math.round(now / sampleEvery)) < eps;
    if (alignedSample || now >= duration - eps) {
      const snap = s.snapshot();
      samples.push(snap);
      const prev = samples.length > 1 ? samples[samples.length - 2].firewood : initial.firewood;
      if (snap.firewood > prev + eps) {
        if (!currentPositiveRun) currentPositiveRun = { start: snap.t, end: snap.t, startWood: prev, endWood: snap.firewood, samples: 1 };
        else {
          currentPositiveRun.end = snap.t;
          currentPositiveRun.endWood = snap.firewood;
          currentPositiveRun.samples += 1;
        }
      } else if (currentPositiveRun) {
        if (currentPositiveRun.samples >= 3) woodRuns.push({ ...currentPositiveRun, gain: num(currentPositiveRun.endWood - currentPositiveRun.startWood, 2) });
        currentPositiveRun = null;
      }
    }

    prevFood = food;
  }
  if (zeroActive && zeroStart) {
    zeros.push({ ...zeroStart, endAt: duration, recovered: false, samples: zeroSamples });
  }
  if (currentPositiveRun && currentPositiveRun.samples >= 3) {
    woodRuns.push({ ...currentPositiveRun, gain: num(currentPositiveRun.endWood - currentPositiveRun.startWood, 2) });
  }

  const seasonEnds = [];
  for (let t = 90; t <= duration; t += 90) {
    const snap = samples.find(x => Math.abs(x.t - t) < eps) || samples.at(-1);
    if (snap) seasonEnds.push(snap);
  }

  const cumulativeLabor = {};
  for (const mark of [180, 360, 540, 720]) {
    const n = mark / seasonLength;
    const sum = emptyLabor();
    for (let i = 0; i < n; i++) {
      for (const [k, v] of Object.entries(laborSegments[i] || {})) addTo(sum, k, v);
    }
    cumulativeLabor[mark] = groupLabor(sum);
  }

  const events = s.events();
  return {
    initial,
    duration, dt, sampleEvery,
    final: s.snapshot(),
    seasonEnds,
    samples,
    labor: {
      perSeason: laborSegments.map(groupLabor),
      detailedPerSeason: laborDetailedSegments,
      cumulativeAt: cumulativeLabor,
    },
    consume: {
      actualBySeason: consumeSegments,
      requestedBySeason: consumeRequestSegments,
    },
    dropsBySeason: dropSegments,
    foodAddsBySeason: foodAddSegments,
    zeros,
    wood: { thresholds: woodThresholds, sustainedRuns: woodRuns, productionTiming },
    events,
  };
}

function num(v, digits = 2) {
  return Number.isFinite(Number(v)) ? Number(Number(v).toFixed(digits)) : null;
}

function printHuman(result) {
  const r = result;
  console.log(`\n=== seed ${r.initial.seed} ===`);
  console.log('初始:', JSON.stringify({ food: r.initial.food, types: r.initial.foodTypes, wood: r.initial.wood, firewood: r.initial.firewood, pop: r.initial.pop, autoFarm: r.initial.autoFarm }));
  console.log('季末:', r.seasonEnds.map(x => `t${x.t}:粮${x.food}/原${x.raw.rawStore + x.raw.rawMillMachine + x.raw.rawToMill}/柴${x.firewood}/木${x.wood}/人${x.pop}/健${x.health}/福${x.happiness}`).join(' | '));
  console.log('断粮区间:', r.zeros.length ? r.zeros.map(z => `${z.t}-${z.endAt}${z.recovered ? '' : '(未恢复)'}`).join(', ') : '无');
  console.log('木柴阈值:', r.wood.thresholds.map(x => `${x.threshold}@${x.reachedAt}`).join(', '));
  console.log('累计劳动:', JSON.stringify(r.labor.cumulativeAt[720]));
  console.log('事件:', r.events.filter(e => ['food_empty','food_short','food_low','villager_left','villager_grew','health_critical','winter_start','firewood_empty_winter'].includes(e.type))
    .map(e => `t${e.t}:${e.type}/${e.cause}/pop${e.pop}/粮${e.food}/柴${e.firewood}/健${e.health}`).join(' | ') || '无关键事件');
}

const args = process.argv.slice(2);
const json = args.includes('--json');
const seedArg = args.find(a => a.startsWith('--seeds='));
const sampleArg = args.find(a => a.startsWith('--sample-every='));
if (sampleArg) {
  const requested = Number(sampleArg.split('=')[1]);
  if (![1, 5].includes(requested)) {
    console.error('--sample-every 仅支持 1 或 5 秒');
    process.exit(2);
  }
  sampleEvery = requested;
}
const seeds = seedArg ? seedArg.split('=')[1].split(',').map(Number) : [719, 720, 721];
const results = seeds.map(runSeed);

if (json) {
  console.log(JSON.stringify({
    generatedAt: new Date().toISOString(),
    command: `node experiments/r10-converge-labor.mjs --json --sample-every=${sampleEvery}`,
    sampleEvery,
    results,
  }, null, 2));
} else {
  for (const r of results) printHuman(r);
}
