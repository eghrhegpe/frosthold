// R10 真实开局经济策略实验：农业优先 / 采集优先 / 混合生产 / 过早扩住宅。
//
// 只读仿真：不修改 src/、tests/、golden 或既有实验；所有新增建筑都调用真实
// placeBuilding()，并由游戏内清障、木材预留、运输、施工、扣费链路完成。
// 脚本不调用 seedBuild()；游戏引导自带的 hall/9 畦/lumber 是基线初始建筑，
// 这里只如实记录，不把它们算作本实验的策略建造。
//
// 运行（先构建；frosthold-threejs.html 不入库）：
//   node build.mjs
//   node experiments/r10-opening-strategies.mjs
//   node experiments/r10-opening-strategies.mjs --seeds 719,101,202 --duration 360
//   node experiments/r10-opening-strategies.mjs --strategies agri,gather --food 86
//   node experiments/r10-opening-strategies.mjs --no-threshold-search
//
// 口径：
// - 时间单位为游戏秒；一季 90s，360s 覆盖完整第一年。
// - 首批可食入库：p2.food.add() 实际 gain>0 的返程/加工事件；“大批量”另报
//   单批 >=10、累计新增可食口粮 >=20 两个预先固定的口径。
// - 首次稳定交付没有唯一游戏阈值，因此同时给“首笔交付/首批>=10/累计>=20/
//   60s 滚动交付覆盖同期消耗”四个可复核指标，不把其中任一指标冒充游戏机制。
// - 初始口粮扫描只改 resources.food（经现有 foodTypes 账本写入），不改消耗、
//   产出、价格、季节、人口或建造参数。木材/石料/木柴保持基线 28/28/12。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const htmlPath = path.join(root, 'frosthold-threejs.html');
if (!fs.existsSync(htmlPath)) {
  console.error('请先运行 node build.mjs（构建产物不入库）。');
  process.exit(2);
}
const html = fs.readFileSync(htmlPath, 'utf8');
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^\s*import .*$/gm, '');

const DT = 0.5;
const DEFAULT_SEEDS = [719, 101, 202];
const DEFAULT_DURATION = 360;
const FOOD_SWEEP = Array.from({ length: 37 }, (_, i) => i * 5); // 0..180，5 粮粒度
const LARGE_BATCH = 5;
const CUMULATIVE_FOOD = 20;
const ROLLING_WINDOW = 60;
const PLOT_TARGET = 12;

function parseArgs(argv) {
  const args = { seeds: DEFAULT_SEEDS, duration: DEFAULT_DURATION, food: null, strategies: null, threshold: true };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-threshold-search') args.threshold = false;
    else if (a.startsWith('--seeds=')) args.seeds = a.split('=')[1].split(',').map(Number);
    else if (a === '--seeds') args.seeds = argv[++i].split(',').map(Number);
    else if (a.startsWith('--duration=')) args.duration = Number(a.split('=')[1]);
    else if (a === '--duration') args.duration = Number(argv[++i]);
    else if (a.startsWith('--food=')) args.food = Number(a.split('=')[1]);
    else if (a === '--food') args.food = Number(argv[++i]);
    else if (a.startsWith('--strategies=')) args.strategies = a.split('=')[1].split(',');
    else if (a === '--strategies') args.strategies = argv[++i].split(',');
  }
  return args;
}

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

function rngFor(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296);
}

const HOOK = `
globalThis.__sim = {
  get gameTime(){return gameTime},
  get season(){return seasonIndex},
  get seasonTime(){return seasonTime},
  get year(){return year},
  get resources(){return resources},
  get deliveries(){return deliveries},
  get buildings(){return buildings},
  get villagers(){return villagers},
  get groundLots(){return groundLots},
  get p2(){return p2},
  get seed(){return seed},
  set seed(v){seed=v},
  placeBuilding, canPlace, footprintCells, rebuildPlots, stepWorld, spawnVillager,
  totalGrain, foodCap, foodTypesSum, storageCapacity, storageRoom, storedFood, grainStock,
  granaries, laborBuckets, readyWorker, jobLimit, cropStage, isField, fieldGroup,
  workingMills, housingHeatRate, popCap,
  setAutoFarm(on){
    resources.autoFarm=!!on;
    if(on){
      for(const v of villagers){
        if(isField(v.job)&&['toWork','working'].includes(v.state))v.farmPost=v.job;
      }
      if(typeof reconcileFarmCrews==='function')reconcileFarmCrews();
    }
  },
  findSite(type, predicate){
    const centerX=1.8, centerZ=1.8;
    const cells=[];
    for(let z=-10;z<=10;z++)for(let x=-10;x<=10;x++){
      if(!canPlace(type,x,z,0))continue;
      if(predicate && !predicate(x,z))continue;
      cells.push({x,z,d:Math.hypot(x-centerX,z-centerZ)});
    }
    cells.sort((a,b)=>a.d-b.d||a.x-b.x||a.z-b.z);
    return cells[0]||null;
  },
  fieldAdjacent(x,z){
    return buildings.some(b=>isField(b)&&Math.abs(b.x-x)+Math.abs(b.z-z)===1);
  },
  snapshot(){
    const lots=groundLots;
    const sum=(arr,fn)=>arr.reduce((n,x)=>n+(fn(x)||0),0);
    const foodLots=lots.filter(l=>l.foodKind||l.kind==='food'||l.kind==='hunter');
    const rawLots=lots.filter(l=>l.kind==='rawGrain');
    const old=l=>gameTime-(l.since||gameTime);
    return {
      foodGround:sum(foodLots,l=>l.amount),
      foodUnclaimed:sum(foodLots.filter(l=>!l.worker),l=>l.amount),
      foodCarried:sum(foodLots.filter(l=>l.worker?.carry),l=>l.amount),
      foodOldestUnclaimed:foodLots.filter(l=>!l.worker).reduce((m,l)=>Math.max(m,old(l)),0),
      rawGround:sum(rawLots,l=>l.amount),
      rawUnclaimed:sum(rawLots.filter(l=>!l.worker),l=>l.amount),
      rawCarried:sum(rawLots.filter(l=>l.worker?.carry),l=>l.amount),
      rawOldestUnclaimed:rawLots.filter(l=>!l.worker).reduce((m,l)=>Math.max(m,old(l)),0),
      lots:lots.map(l=>({kind:l.kind,foodKind:l.foodKind,amount:+l.amount.toFixed(2),
        worker:l.worker?{state:l.worker.state,job:l.worker.job?.type,carry:l.worker.carry,
          retry:l.worker.retryAt,block:l.worker.lastBlockReason||''}:null,
        age:+old(l).toFixed(1),store:l.store?[l.store.x,l.store.z]:null,mill:l.mill?[l.mill.x,l.mill.z]:null})),
      sites:buildings.filter(b=>b.progress<1).map(b=>({type:b.type,x:b.x,z:b.z,progress:+b.progress.toFixed(3),
        stage:b.stage,obstacles:b.obstacles?.length||0,obstacleIndex:b.obstacleIndex||0,
        required:b.materialsRequired||0,delivered:b.materialsDelivered||0,transit:b.materialsInTransit||0,
        workers:(b.workers||[]).map(w=>({state:w.state,block:w.lastBlockReason||'',retry:w.retryAt})),
        delivery:(b.deliveryWorkers||[]).map(w=>({state:w.state,carry:w.carryAmount||0}))})),
      workers:villagers.map(v=>({state:v.state,job:v.job?.type||null,carry:v.carry||null,
        retry:v.retryAt,block:v.lastBlockReason||'',farmPost:!!v.farmPost,post:!!v.post})),
      woodAvailable:p2.woodPolicy.available(),
      woodReserved:buildings.filter(b=>b.progress<1).reduce((n,b)=>n+Math.max(0,(b.materialsRequired||0)-(b.materialsDelivered||0)-(b.materialsInTransit||0)),0),
      foodCap:foodCap(),
      rawStored:totalGrain(),
      firewood:resources.firewood||0,
    };
  }
};
`;

function boot(seed) {
  const els = new Map();
  const store = new Map();
  const math = Object.create(Math);
  math.random = rngFor(seed);
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; },
    querySelector() { return makeStub(); },
    createElement() { return makeStub(); },
    addEventListener() {}, body: makeStub(),
  };
  const sandbox = {
    console, Math: math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt,
    performance, setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { search: '', reload() {} }, navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document, THREE: makeStub(), OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const seeded = gameSrc.replace('let seed=719;', `let seed=${seed} ;`);
  new vm.Script(seeded + '\n' + HOOK, { filename: `r10-opening-${seed}.js` }).runInContext(sandbox);
  const s = sandbox.__sim;
  // 防止本实验意外调用引导用的免费建造入口；初始建筑已经在脚本启动时生成。
  sandbox.seedBuild = () => { throw new Error('本实验禁止 seedBuild 新增建筑'); };
  return { sim: s, sandbox };
}

function f1(n) { return Number.isFinite(n) ? n.toFixed(1) : 'n/a'; }
function f2(n) { return Number.isFinite(n) ? n.toFixed(2) : 'n/a'; }
function countType(s, type) { return s.buildings.filter(b => b.type === type).length; }
function completedType(s, type) { return s.buildings.filter(b => b.type === type && b.progress >= 1).length; }
function activeType(s, type) { return s.buildings.filter(b => b.type === type && b.progress < 1).length; }
function sum(arr, fn) { return arr.reduce((a, x) => a + fn(x), 0); }

function classifyLabor(s) {
  const out = { work: 0, walk: 0, idle: 0, haul: 0, build: 0, other: 0, settling: 0 };
  for (const v of s.villagers) {
    if (!s.readyWorker(v)) { out.settling++; continue; }
    if (v.carry || v.lot) out.haul++;
    else if (v.state === 'working') {
      if (v.job?.type === 'plot' || v.job?.type === 'farm' || v.job?.type === 'mill' || v.job?.type === 'hall') out.work++;
      else if (v.job?.type) out.work++;
      else out.other++;
    } else if (['toBuild', 'building', 'clearingSite'].includes(v.state)) out.build++;
    else if (String(v.state).startsWith('to') || v.state === 'return') out.walk++;
    else if (v.state === 'idle') out.idle++;
    else out.other++;
  }
  return out;
}

function makeController(strategy) {
  const cfg = {
    agri: { label: '农业优先', autoFarm: true, gather: false, houses: 0, mill: true, plots: PLOT_TARGET, granary: true },
    gather: { label: '采集优先', autoFarm: false, gather: true, houses: 0, mill: false, plots: 0, granary: false },
    mixed: { label: '混合生产', autoFarm: true, gather: true, houses: 0, mill: true, plots: PLOT_TARGET, granary: true },
    housing: { label: '过早扩住宅', autoFarm: true, gather: false, houses: 2, mill: true, plots: PLOT_TARGET, granary: true },
  }[strategy];
  const decisions = [];
  function log(s, action, detail) {
    decisions.push({ t: +s.gameTime.toFixed(1), action, detail });
  }
  function place(s, type, predicate, reason) {
    const site = s.findSite(type, predicate);
    if (!site) {
      log(s, 'placement-blocked', { type, reason, detail: 'no valid site' });
      return false;
    }
    const ok = s.placeBuilding(type, site.x, site.z, 0);
    log(s, ok ? 'placed' : 'placement-rejected', { type, x: site.x, z: site.z, reason, ok,
      wood: +s.resources.wood.toFixed(1), stone: +s.resources.stone.toFixed(1),
      available: +s.p2.woodPolicy.available().toFixed(1) });
    return ok;
  }
  function tick(s) {
    const t = s.gameTime;
    if (cfg.autoFarm && s.resources.autoFarm !== true) {
      s.setAutoFarm(true);
      log(s, 'auto-farm-on', {});
    }

    // 住宅优先：木材预留机制会自然阻止在同一批木材未运达时连续下单。
    if (cfg.houses) {
      const houses = completedType(s, 'house') + activeType(s, 'house');
      if (houses < cfg.houses && s.p2.woodPolicy.available() >= 25) {
        place(s, 'house', null, `early-housing target=${cfg.houses}`);
      }
    }

    if (cfg.gather) {
      const gathers = completedType(s, 'gather') + activeType(s, 'gather');
      if (gathers < 1 && s.p2.woodPolicy.available() >= 10) {
        place(s, 'gather', null, 'gather-first');
      }
    }

    if (cfg.plots && s.season === 0 && s.seasonTime < 82) {
      const plots = countType(s, 'plot');
      if (plots < cfg.plots && activeType(s, 'plot') === 0) {
        place(s, 'plot', (x, z) => s.fieldAdjacent(x, z), 'spring-expansion');
      }
    }

    if (cfg.mill) {
      const mills = completedType(s, 'mill') + activeType(s, 'mill');
      const raw = s.totalGrain();
      const due = raw > 0 || s.season >= 2 || t >= 120;
      if (mills < 1 && due && s.p2.woodPolicy.available() >= 20 && s.resources.stone >= 8) {
        place(s, 'mill', null, `processing-demand raw=${f1(raw)} season=${s.season}`);
      }
    }

    if (cfg.granary) {
      const granaries = completedType(s, 'granary') + activeType(s, 'granary');
      const food = s.resources.food || 0;
      const raw = s.totalGrain();
      const room = s.foodCap() - food - raw;
      // 未认领地面粮堆通常是搬运在途/吞吐饱和，不是仓容不足；只有真实仓容逼近上限才建粮仓。
      const pressure = room < 30;
      if (granaries < 1 && pressure && s.p2.woodPolicy.available() >= 20) {
        place(s, 'granary', null, `storage-capacity room=${f1(room)} food=${f1(food)} raw=${f1(raw)}`);
      }
    }
  }
  return { cfg, decisions, tick };
}

function runOne({ seed, strategy, duration, initialFood }) {
  const { sim: s, sandbox } = boot(seed);
  const controller = makeController(strategy);
  const ev = {
    seed, strategy, initialFood: initialFood ?? 86,
    start: {
      t: 0, pop: s.villagers.length, food: s.resources.food, raw: s.totalGrain(),
      wood: s.resources.wood, stone: s.resources.stone, firewood: s.resources.firewood,
      buildings: s.buildings.map(b => ({ type: b.type, x: b.x, z: b.z, progress: b.progress, required: b.materialsRequired || 0 })),
      cap: s.popCap(), foodCap: s.foodCap(),
    },
    deliveries: [], foodAdds: [], rawAdds: [], drops: [], consumes: [], shortages: [], removals: [],
    foodZeroIntervals: [], events: [], decisions: controller.decisions,
    firstAnyFood: null, firstLargeBatch: null, firstCumulative20: null, firstProcessed: null,
    firstRawDelivery: null, firstHarvestDrop: null, firstGatherDrop: null, firstSustainedRate: null,
    stableAt: null, stableDefinition: '',
    anomalies: [], timeline: [], siteTransitions: [],
    consumedRequested: 0, consumedActual: 0, deliveredFood: 0, deliveredRaw: 0,
    growth: 0, growthEvents: [], raidLoss: 0, maxDeficit: 0, maxRequestedDeficit: 0,
    maxFoodBatch: 0,
    consumedBeforeFirstFood: null, consumedBeforeCumulative20: null,
    actualBeforeCumulative20: null,
    deliveredBeforeFirstFood: 0, deliveredBeforeCumulative20: 0,
    bridgePeakActual: 0, bridgePeakRequested: 0, bridgeWindow: null,
    final: null,
  };

  // 初始口粮扫描。food 是派生 getter，直接赋值会经 foodTypes 分配。
  if (Number.isFinite(initialFood)) s.resources.food = initialFood;

  let cumulativeFoodGain = 0;
  let cumulativeRawGain = 0;
  let zeroStart = null;
  let lastSample = -10;
  let lastSites = new Map();
  const rolling = [];
  const deficitSeries = [];

  const originalFoodAdd = s.p2.food.add.bind(s.p2.food);
  s.p2.food.add = (kind, amount, store, lot) => {
    const gain = originalFoodAdd(kind, amount, store, lot);
    if (gain > 0) {
      if (!ev.firstAnyFood) {
        ev.consumedBeforeFirstFood = ev.consumedRequested;
        ev.deliveredBeforeFirstFood = cumulativeFoodGain;
      }
      const rec = {
        t: +s.gameTime.toFixed(2), kind, amount: +gain.toFixed(3),
        source: lot?.source || null, lotKind: lot?.kind || null,
        store: store ? [store.x, store.z] : null,
        pop: s.villagers.length, foodAfter: +s.resources.food.toFixed(2),
      };
      ev.foodAdds.push(rec);
      ev.maxFoodBatch = Math.max(ev.maxFoodBatch, gain);
      ev.deliveredFood += gain;
      cumulativeFoodGain += gain;
      if (!ev.firstAnyFood) ev.firstAnyFood = rec;
      if (!ev.firstLargeBatch && gain >= LARGE_BATCH) ev.firstLargeBatch = rec;
      if (!ev.firstCumulative20 && cumulativeFoodGain >= CUMULATIVE_FOOD) {
        ev.firstCumulative20 = { t: rec.t, amount: cumulativeFoodGain, rec };
        ev.consumedBeforeCumulative20 = ev.consumedRequested;
        ev.actualBeforeCumulative20 = ev.consumedActual;
        ev.deliveredBeforeCumulative20 = cumulativeFoodGain;
      }
      if ((lot?.source === 'mill' || lot?.source === 'hall') && !ev.firstProcessed) ev.firstProcessed = rec;
      if (lot?.source === 'gather' && !ev.firstGatherDrop) ev.firstGatherDrop = rec;
    }
    return gain;
  };

  const originalConsume = s.p2.food.consume.bind(s.p2.food);
  s.p2.food.consume = (amount, reason) => {
    const took = originalConsume(amount, reason);
    ev.consumedRequested += amount;
    ev.consumedActual += took;
    if (reason === 'growth') {
      ev.growth += took;
      ev.growthEvents.push({ t: +s.gameTime.toFixed(2), amount: +took.toFixed(2), foodAfter: +s.resources.food.toFixed(2), pop: s.villagers.length });
    }
    if (reason === 'raid') ev.raidLoss += took;
    if (took + 1e-6 < amount) {
      const snap = s.snapshot();
      const rec = { t: +s.gameTime.toFixed(2), reason, requested: amount, took,
        food: s.resources.food, pop: s.villagers.length, raw: s.totalGrain(),
        wood: s.resources.wood, firewood: s.resources.firewood,
        ground: { food: snap.foodGround, raw: snap.rawGround, foodUnclaimed: snap.foodUnclaimed, rawUnclaimed: snap.rawUnclaimed },
        labor: classifyLabor(s), workers: snap.workers.slice(0, 8), sites: snap.sites };
      ev.shortages.push(rec);
      if (!ev.anomalies.find(a => a.kind === 'food-shortage')) ev.anomalies.push({ kind: 'food-shortage', ...rec });
    }
    return took;
  };

  // 原粮入库：finishLot 对 rawGrain 也会走 deliveries.rawGrain；包装 changeGrainStock
  // 更直接，但用 deliveries 差值与事件记录双口径。
  const originalChangeGrain = sandbox.changeGrainStock;
  if (typeof originalChangeGrain === 'function') {
    sandbox.changeGrainStock = (store, delta) => {
      const before = store ? (store.rawGrain || 0) : (s.resources.rawGrain || 0);
      const out = originalChangeGrain(store, delta);
      if (delta > 0) {
        cumulativeRawGain += delta;
        ev.deliveredRaw += delta;
        if (!ev.firstRawDelivery) ev.firstRawDelivery = { t: +s.gameTime.toFixed(2), amount: +delta.toFixed(2), store: store ? [store.x, store.z] : null };
      }
      return out;
    };
  }

  // 生产落地事件。
  const originalDrop = sandbox.dropGoods;
  sandbox.dropGoods = (v, b, kind, amount, ...rest) => {
    const out = originalDrop(v, b, kind, amount, ...rest);
    if (kind === 'rawGrain' && b && (b.type === 'plot' || b.type === 'farm')) {
      if (!ev.firstHarvestDrop) ev.firstHarvestDrop = { t: +s.gameTime.toFixed(2), amount, x: b.x, z: b.z };
      ev.drops.push({ t: +s.gameTime.toFixed(2), kind, amount: +amount.toFixed(2), source: b.type });
    }
    if (kind === 'food' && b?.type === 'gather') {
      ev.drops.push({ t: +s.gameTime.toFixed(2), kind, amount: +amount.toFixed(2), source: 'gather' });
    }
    return out;
  };

  const originalDecline = s.p2.wellbeing.declineStep;
  s.p2.wellbeing.declineStep = dt => {
    const before = s.villagers.length;
    const out = originalDecline.call(s.p2.wellbeing, dt);
    if (s.villagers.length < before) {
      const snap = s.snapshot();
      const rec = { t: +s.gameTime.toFixed(2), before, after: s.villagers.length,
        food: s.resources.food, raw: s.totalGrain(), firewood: s.resources.firewood,
        health: s.resources.health, happiness: s.resources.happiness,
        ground: { food: snap.foodGround, raw: snap.rawGround, foodUnclaimed: snap.foodUnclaimed, rawUnclaimed: snap.rawUnclaimed },
        labor: classifyLabor(s), workers: snap.workers, sites: snap.sites };
      ev.removals.push(rec);
      ev.anomalies.push({ kind: 'villager-removed', ...rec });
    }
    return out;
  };

  function detectLotBacklog(snap) {
    const labor = classifyLabor(s);
    const storageRoom = s.foodCap() - (s.resources.food + s.totalGrain());
    const lotClass = (unclaimed, oldest) => {
      if (storageRoom <= 0) return 'storage-full';
      if (labor.idle > 0) return 'idle-worker-dispatch-gap';
      if (labor.haul > 0) return 'haul-capacity-saturation';
      return 'no-active-hauler';
    };
    if (snap.foodUnclaimed > 1 && snap.foodOldestUnclaimed >= 15) {
      const subtype = lotClass(snap.foodUnclaimed, snap.foodOldestUnclaimed);
      const key = `food-${subtype}`;
      if (!ev.anomalies.find(a => a.key === key)) {
        ev.anomalies.push({ kind: 'food-lot-backlog', subtype, key, t: +s.gameTime.toFixed(2), oldest: snap.foodOldestUnclaimed,
          amount: snap.foodUnclaimed, food: s.resources.food, raw: s.totalGrain(), labor,
          workers: snap.workers, sites: snap.sites, storageRoom });
      }
    }
    if (snap.rawUnclaimed > 1 && snap.rawOldestUnclaimed >= 20) {
      const subtype = lotClass(snap.rawUnclaimed, snap.rawOldestUnclaimed);
      const key = `raw-${subtype}`;
      if (!ev.anomalies.find(a => a.key === key)) {
        ev.anomalies.push({ kind: 'raw-lot-backlog', subtype, key, t: +s.gameTime.toFixed(2), oldest: snap.rawOldestUnclaimed,
          amount: snap.rawUnclaimed, food: s.resources.food, raw: s.totalGrain(), labor,
          workers: snap.workers, sites: snap.sites, storageRoom });
      }
    }
    for (const site of snap.sites) {
      const remaining = site.required - site.delivered - site.transit;
      const waiting = site.obstacleIndex >= site.obstacles && remaining > 0;
      if (waiting && s.resources.wood < remaining && site.transit === 0) {
        const key = `wood-${site.type}-${site.x}-${site.z}`;
        if (!ev.anomalies.find(a => a.key === key)) {
          const lumberActive = s.villagers.some(v => v.job?.type === 'lumber' || v.carry === 'wood');
          ev.anomalies.push({ kind: 'construction-material', subtype: lumberActive ? 'wood-production-or-reservation' : 'no-lumber-worker',
            key, t: +s.gameTime.toFixed(2), site, wood: s.resources.wood, available: s.p2.woodPolicy.available(),
            lumberActive, labor });
        }
      }
    }
  }

  for (let t = 0; t < duration; t += DT) {
    controller.tick(s);
    s.stepWorld(DT);

    // 零粮区间：以实际消耗后 food<=0 且仍有消耗请求为边沿。
    if (s.resources.food <= 1e-6 && ev.consumedRequested > 0) {
      if (zeroStart == null) zeroStart = s.gameTime;
    } else if (zeroStart != null) {
      ev.foodZeroIntervals.push({ start: +zeroStart.toFixed(2), end: +s.gameTime.toFixed(2), duration: +(s.gameTime - zeroStart).toFixed(2) });
      zeroStart = null;
    }

    const requestedBefore = ev.consumedRequested;
    const deliveredBefore = ev.deliveredFood;
    const deficit = Math.max(0, ev.consumedActual - ev.deliveredFood);
    const requestedDeficit = Math.max(0, ev.consumedRequested - ev.deliveredFood);
    ev.maxDeficit = Math.max(ev.maxDeficit, deficit);
    ev.maxRequestedDeficit = Math.max(ev.maxRequestedDeficit, requestedDeficit);
    deficitSeries.push({ t: +s.gameTime.toFixed(1), deficit: +deficit.toFixed(2), requested: +requestedDeficit.toFixed(2) });

    // 60s 滚动交付覆盖：只在已经有交付事件后判断，避免把初始库存当成交付。
    rolling.push({ t: s.gameTime, gain: ev.deliveredFood });
    while (rolling.length && s.gameTime - rolling[0].t > ROLLING_WINDOW) rolling.shift();
    if (!ev.firstSustainedRate && rolling.length >= 2) {
      const gain = ev.deliveredFood - (rolling[0].gain || 0);
      const rate = gain / ROLLING_WINDOW;
      const need = s.villagers.length * (s.season === 3 ? 0.035 : 0.018);
      if (gain > 0 && rate >= need && s.gameTime >= ROLLING_WINDOW) {
        ev.firstSustainedRate = { t: +s.gameTime.toFixed(2), gain: +gain.toFixed(2), rate: +rate.toFixed(3), need: +need.toFixed(3), pop: s.villagers.length };
      }
    }

    // 工地状态迁移。
    for (const b of s.buildings) {
      if (b.progress >= 1) continue;
      const key = `${b.type}:${b.x},${b.z}`;
      const prev = lastSites.get(key);
      const now = { t: +s.gameTime.toFixed(1), type: b.type, x: b.x, z: b.z, stage: b.stage,
        obstacles: b.obstacleIndex || 0, obstacleTotal: b.obstacles?.length || 0,
        delivered: b.materialsDelivered || 0, transit: b.materialsInTransit || 0, progress: +b.progress.toFixed(3) };
      if (!prev) ev.siteTransitions.push({ event: 'placed', ...now });
      else {
        if (prev.obstacles < now.obstacles) ev.siteTransitions.push({ event: 'obstacle-cleared', ...now });
        if (prev.delivered < now.delivered) ev.siteTransitions.push({ event: 'material-delivered', ...now, amount: +(now.delivered - prev.delivered).toFixed(2) });
        if (prev.stage !== now.stage) ev.siteTransitions.push({ event: `stage-${now.stage}`, ...now });
        if (now.progress >= 1) ev.siteTransitions.push({ event: 'complete', ...now });
      }
      lastSites.set(key, now);
    }

    if (s.gameTime - lastSample >= 10) {
      lastSample = s.gameTime;
      const snap = s.snapshot();
      detectLotBacklog(snap);
      ev.timeline.push({
        t: +s.gameTime.toFixed(1), season: s.season, year: s.year, pop: s.villagers.length,
        food: +s.resources.food.toFixed(2), raw: +s.totalGrain().toFixed(2), wood: +s.resources.wood.toFixed(1),
        stone: +s.resources.stone.toFixed(1), firewood: +(s.resources.firewood || 0).toFixed(1),
        deliveriesFood: +s.deliveries.food.toFixed(2), deliveriesRaw: +(s.deliveries.rawGrain || 0).toFixed(2),
        labor: classifyLabor(s), foodLots: { ground: +snap.foodGround.toFixed(1), unclaimed: +snap.foodUnclaimed.toFixed(1), oldest: +snap.foodOldestUnclaimed.toFixed(1) },
        rawLots: { ground: +snap.rawGround.toFixed(1), unclaimed: +snap.rawUnclaimed.toFixed(1), oldest: +snap.rawOldestUnclaimed.toFixed(1) },
        sites: snap.sites.length, cap: s.popCap(), health: +(s.resources.health || 0).toFixed(1),
      });
    }
  }
  if (zeroStart != null) ev.foodZeroIntervals.push({ start: +zeroStart.toFixed(2), end: null, duration: +(duration - zeroStart).toFixed(2), open: true });

  // 稳定交付口径：累计新增 >=20，或 60s 滚动速率覆盖当期消耗；二者分别记录。
  ev.stableAt = ev.firstCumulative20?.t ?? ev.firstSustainedRate?.t ?? null;
  ev.stableDefinition = ev.firstCumulative20 ? 'cumulative-delivered>=20' : (ev.firstSustainedRate ? 'rolling-60s-rate>=daily-need' : 'none-before-horizon');
  if (!ev.firstCumulative20 && ev.firstSustainedRate) ev.stableAt = ev.firstSustainedRate.t;

  const bridgeEnd = ev.stableAt ?? duration;
  ev.firstShortageAt = ev.shortages[0]?.t ?? null;
  ev.firstRemovalAt = ev.removals[0]?.t ?? null;
  ev.bridgeShortageCount = ev.shortages.filter(x => x.t <= bridgeEnd + 1e-6).length;
  ev.bridgeRemovalCount = ev.removals.filter(x => x.t <= bridgeEnd + 1e-6).length;
  const bridgePoints = deficitSeries.filter(d => d.t <= bridgeEnd + 1e-6);
  ev.bridgePeakActual = Math.max(0, ...bridgePoints.map(d => d.deficit));
  ev.bridgePeakRequested = Math.max(0, ...bridgePoints.map(d => d.requested));
  ev.bridgeWindow = {
    start: 0, end: +bridgeEnd.toFixed(1),
    requestedDeficitPeak: ev.bridgePeakRequested,
    actualDeficitPeak: ev.bridgePeakActual,
    deliveredBeforeEnd: cumulativeFoodGain,
  };

  const endSnap = s.snapshot();
  ev.final = {
    t: +s.gameTime.toFixed(1), pop: s.villagers.length, food: +s.resources.food.toFixed(2),
    raw: +s.totalGrain().toFixed(2), wood: +s.resources.wood.toFixed(1), stone: +s.resources.stone.toFixed(1),
    firewood: +(s.resources.firewood || 0).toFixed(1), health: +(s.resources.health || 0).toFixed(1),
    happiness: +(s.resources.happiness || 0).toFixed(1), deliveriesFood: +s.deliveries.food.toFixed(2),
    deliveriesRaw: +(s.deliveries.rawGrain || 0).toFixed(2),
    buildings: s.buildings.map(b => ({ type: b.type, progress: +b.progress.toFixed(2), x: b.x, z: b.z,
      sown: b.sown ? Object.keys(b.sown).length : 0, active: b.active !== false })),
    labor: classifyLabor(s), foodLots: endSnap.foodGround, rawLots: endSnap.rawGround,
  };
  ev.consumedRequested = +ev.consumedRequested.toFixed(2);
  ev.consumedActual = +ev.consumedActual.toFixed(2);
  ev.deliveredFood = +ev.deliveredFood.toFixed(2);
  ev.deliveredRaw = +ev.deliveredRaw.toFixed(2);
  ev.maxDeficit = +ev.maxDeficit.toFixed(2);
  ev.maxRequestedDeficit = +ev.maxRequestedDeficit.toFixed(2);
  ev.foodZeroSec = +ev.foodZeroIntervals.reduce((n, x) => n + x.duration, 0).toFixed(1);
  ev.removalsCount = ev.removals.length;
  ev.shortageCount = ev.shortages.length;
  ev.anomalyKinds = ev.anomalies.reduce((m, a) => { m[a.kind] = (m[a.kind] || 0) + 1; return m; }, {});
  return ev;
}

function evaluateFood({ seed, strategy, duration, food, criterion }) {
  const ev = runOne({ seed, strategy, duration, initialFood: food });
  const ok = criterion === 'bridge-no-removal'
    ? ev.bridgeRemovalCount === 0
    : ev.bridgeShortageCount === 0;
  return { food, ok, removals: ev.removalsCount, bridgeRemovals: ev.bridgeRemovalCount,
    zeroSec: ev.foodZeroSec, shortages: ev.shortageCount, bridgeShortages: ev.bridgeShortageCount,
    firstShortageAt: ev.firstShortageAt, firstRemovalAt: ev.firstRemovalAt,
    stableAt: ev.stableAt, consumedRequested: ev.consumedRequested, consumed: ev.consumedActual,
    delivered: ev.deliveredFood, maxRequestedDeficit: ev.maxRequestedDeficit,
    bridgePeakRequested: ev.bridgePeakRequested, finalFood: ev.final.food, pop: ev.final.pop };
}

function thresholdSearch({ seed, strategy, duration, criterion }) {
  // 先用 20 粮粗扫验证单调性；若单调，再在首个成功档前用 5 粮细化。
  // 若粗扫出现非单调（高粮触发额外人口增长等），回退到完整 5 粮网格。
  let runs = [];
  const coarse = [0, 20, 40, 60, 80, 100, 120, 140, 160, 180];
  for (const food of coarse) runs.push(evaluateFood({ seed, strategy, duration, food, criterion }));
  let monotonic = runs.every((r, i) => i === 0 || !runs[i - 1].ok || r.ok);
  let firstSuccess = runs.find(r => r.ok)?.food ?? null;
  let lastFailure = [...runs].reverse().find(r => !r.ok)?.food ?? null;

  if (monotonic && firstSuccess != null && firstSuccess > 0) {
    const lower = lastFailure ?? 0;
    for (let food = lower + 5; food < firstSuccess; food += 5) {
      runs.push(evaluateFood({ seed, strategy, duration, food, criterion }));
    }
    runs.sort((a, b) => a.food - b.food);
    firstSuccess = runs.find(r => r.ok)?.food ?? null;
    lastFailure = [...runs].reverse().find(r => !r.ok)?.food ?? null;
    // 5 粮边界内再做整数粒度确认；只补测相邻失败档与成功档之间的少量值。
    if (lastFailure != null && firstSuccess != null && firstSuccess - lastFailure > 1) {
      for (let food = lastFailure + 1; food < firstSuccess; food++) {
        if (!runs.some(r => r.food === food)) {
          runs.push(evaluateFood({ seed, strategy, duration, food, criterion }));
        }
      }
      runs.sort((a, b) => a.food - b.food);
      firstSuccess = runs.find(r => r.ok)?.food ?? null;
      lastFailure = [...runs].reverse().find(r => !r.ok)?.food ?? null;
    }
  } else if (!monotonic) {
    runs = [];
    for (const food of FOOD_SWEEP) runs.push(evaluateFood({ seed, strategy, duration, food, criterion }));
    firstSuccess = runs.find(r => r.ok)?.food ?? null;
    lastFailure = [...runs].reverse().find(r => !r.ok)?.food ?? null;
  }

  return { seed, strategy, criterion, firstSuccess, lastFailure, monotonic, granularity: 1, runs };
}

function printSummary(results, thresholds) {
  const strategies = [...new Set(results.map(r => r.strategy))];
  console.log('# R10 真实开局策略实验输出');
  console.log(`duration=${results[0]?.duration || 360}s; seeds=${[...new Set(results.map(r => r.seed))].join(',')}; initialFood=86 unless threshold scan`);
  console.log('');
  for (const strategy of strategies) {
    const rs = results.filter(r => r.strategy === strategy && r.initialFood === 86);
    console.log(`## ${strategy}`);
    console.log('| seed | pop | food末 | raw末 | 首笔口粮 | 首批>=5 | 累计>=20 | 首加工 | 首原粮入库 | 首采集 | 稳定口径 | 消耗请求/实扣 | 口粮交付 | 原粮交付 | 断粮s | 缺粮事件 | 离开 | 最大请求缺口 |');
    console.log('|---|---:|---:|---:|---|---|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const e of rs) {
      const t = x => x ? `${x.t}s` : '—';
      console.log(`| ${e.seed} | ${e.final.pop} | ${f1(e.final.food)} | ${f1(e.final.raw)} | ${t(e.firstAnyFood)} | ${t(e.firstLargeBatch)} | ${t(e.firstCumulative20)} | ${t(e.firstProcessed)} | ${t(e.firstRawDelivery)} | ${t(e.firstGatherDrop)} | ${e.stableAt == null ? '未达到' : `${e.stableAt}s/${e.stableDefinition}`} | ${e.consumedRequested}/${e.consumedActual} | ${f1(e.deliveredFood)} | ${f1(e.deliveredRaw)} | ${e.foodZeroSec} | ${e.shortageCount} | ${e.removalsCount} | ${e.maxRequestedDeficit} |`);
    }
    const agg = aggregate(rs);
    console.log(`**聚合**：离开种子 ${agg.removalSeeds}/${rs.length}；断粮种子 ${agg.zeroSeeds}/${rs.length}；首笔口粮中位 ${agg.medianAny}s；累计20中位 ${agg.median20}s；首加工中位 ${agg.medianProcessed}s；实际消耗中位 ${agg.medianConsumed}；口粮交付中位 ${agg.medianDelivered}；最大请求缺口中位 ${agg.medianReqDeficit}。`);
    if (thresholds.length) {
      const ts = thresholds.filter(x => x.strategy === strategy);
      console.log('');
      console.log('### 初始口粮扫描（粗扫 20、边界 5、最后整数确认；截止首次累计交付20，无离开/无缺粮）');
      for (const c of ts) {
        console.log(`- seed ${c.seed} / ${c.criterion}: 首个成功=${c.firstSuccess ?? '未找到'}，最后失败=${c.lastFailure ?? '无'}，单调=${c.monotonic}；失败/成功明细见 JSON。`);
      }
    }
    console.log('');
  }
}

function median(nums) {
  const a = nums.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function aggregate(rs) {
  return {
    removalSeeds: rs.filter(e => e.removalsCount > 0).length,
    zeroSeeds: rs.filter(e => e.foodZeroSec > 0).length,
    medianAny: median(rs.map(e => e.firstAnyFood?.t)),
    median20: median(rs.map(e => e.firstCumulative20?.t)),
    medianProcessed: median(rs.map(e => e.firstProcessed?.t)),
    medianConsumed: median(rs.map(e => e.consumedActual)),
    medianDelivered: median(rs.map(e => e.deliveredFood)),
    medianReqDeficit: median(rs.map(e => e.maxRequestedDeficit)),
  };
}

function printEvidence(results) {
  console.log('\n## 异常与决策证据（每策略每种子只打印最早一条关键异常）');
  for (const e of results) {
    const first = e.anomalies[0];
    const decisions = e.decisions.filter(d => ['placed', 'placement-rejected', 'placement-blocked'].includes(d.action));
    console.log(`\n### ${e.strategy} seed=${e.seed} food=${e.initialFood}`);
    console.log('建造决策:');
    for (const d of decisions.slice(0, 20)) console.log(`- t=${d.t} ${d.action} ${d.detail.type || ''} ${d.detail.x ?? ''},${d.detail.z ?? ''} ${d.detail.reason || ''} wood=${d.detail.wood ?? ''} stone=${d.detail.stone ?? ''} avail=${d.detail.available ?? ''}`);
    if (first) {
      console.log(`最早异常 ${first.kind} @${first.t}s:`, JSON.stringify({
        food: first.food, raw: first.raw, wood: first.wood, firewood: first.firewood,
        requested: first.requested, took: first.took, reason: first.reason,
        oldest: first.oldest, amount: first.amount, storageRoom: first.storageRoom,
        labor: first.labor, workers: first.workers?.slice(0, 6), sites: first.sites?.slice(0, 4),
      }));
    } else console.log('无记录到的缺粮/积压/缺木异常。');
    if (e.removals.length) console.log('离开现场:', JSON.stringify(e.removals[0]));
    if (e.foodZeroIntervals.length) console.log('断粮区间:', JSON.stringify(e.foodZeroIntervals.slice(0, 5)));
  }
}

function main() {
  const args = parseArgs(process.argv);
  const strategies = args.strategies || ['agri', 'gather', 'mixed', 'housing'];
  const results = [];
  for (const seed of args.seeds) {
    for (const strategy of strategies) {
      results.push(runOne({ seed, strategy, duration: args.duration, initialFood: args.food ?? 86 }));
    }
  }
  const thresholds = [];
  if (args.threshold && args.food == null) {
    for (const seed of args.seeds) {
      for (const strategy of strategies) {
        for (const criterion of ['bridge-no-removal', 'bridge-no-shortage']) {
          thresholds.push(thresholdSearch({ seed, strategy, duration: args.duration, criterion }));
        }
      }
    }
  }
  printSummary(results, thresholds);
  printEvidence(results);

  // 机器可读摘要，便于把实际数字复制进报告；不写文件。
  const json = {
    generatedAt: new Date().toISOString(),
    args,
    results: results.map(e => ({
      seed: e.seed, strategy: e.strategy, initialFood: e.initialFood, duration: e.duration,
      start: e.start, final: e.final, firstAnyFood: e.firstAnyFood, firstLargeBatch: e.firstLargeBatch,
      firstCumulative20: e.firstCumulative20, firstProcessed: e.firstProcessed, firstRawDelivery: e.firstRawDelivery,
      firstHarvestDrop: e.firstHarvestDrop, firstGatherDrop: e.firstGatherDrop, firstSustainedRate: e.firstSustainedRate,
      stableAt: e.stableAt, stableDefinition: e.stableDefinition,
      consumedRequested: e.consumedRequested, consumedActual: e.consumedActual, deliveredFood: e.deliveredFood,
      deliveredRaw: e.deliveredRaw, growth: e.growth, growthEvents: e.growthEvents, raidLoss: e.raidLoss,
      maxFoodBatch: e.maxFoodBatch, maxDeficit: e.maxDeficit,
      maxRequestedDeficit: e.maxRequestedDeficit, foodZeroSec: e.foodZeroSec, foodZeroIntervals: e.foodZeroIntervals,
      shortageCount: e.shortageCount, firstShortageAt: e.firstShortageAt, firstRemovalAt: e.firstRemovalAt,
      bridgeShortageCount: e.bridgeShortageCount, bridgeRemovalCount: e.bridgeRemovalCount,
      consumedBeforeFirstFood: e.consumedBeforeFirstFood, deliveredBeforeFirstFood: e.deliveredBeforeFirstFood,
      consumedBeforeCumulative20: e.consumedBeforeCumulative20, actualBeforeCumulative20: e.actualBeforeCumulative20,
      deliveredBeforeCumulative20: e.deliveredBeforeCumulative20, bridgeWindow: e.bridgeWindow,
      shortages: e.shortages.slice(0, 3), removals: e.removals, anomalies: e.anomalies.slice(0, 4),
      decisions: e.decisions.filter(d => ['placed', 'placement-rejected', 'placement-blocked'].includes(d.action)),
      timelineSamples: e.timeline.length, siteTransitions: e.siteTransitions.filter(x => x.event === 'complete' || x.event === 'material-delivered').slice(0, 20),
    })),
    thresholds,
  };
  console.log('\n## JSON_BEGIN');
  console.log(JSON.stringify(json));
  console.log('## JSON_END');
}

main();
