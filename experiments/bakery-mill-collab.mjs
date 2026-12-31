// 面包房 × 水磨协同验证探针（只读观察，不改生产逻辑）。
// 运行：node build.mjs && node experiments/bakery-mill-collab.mjs [--json out.json]
// 三个场景：
//   A. 水磨、面包房同时工作（原粮/木柴/仓容充足，持续供料）
//   B. 原粮充足、面粉不足（起始 0 面粉，观察水磨启动与面包房恢复生产）
//   C. 原粮不足、面粉充足（观察面包房消耗库存后停工与岗位切换）
// 记录：水磨原粮缓冲、面包房等面粉时间、水磨/面包房实际工作时间占比与岗位切换次数。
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
const gameSrc = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^\s*import .*$/gm, '');

function makeStub() {
  const target = function () {};
  return new Proxy(target, {
    get(t, p) {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator) return function* () {};
      if (p === 'then') return undefined;
      if (p === 'length') return 0;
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

const HOOK = `
globalThis.__probe = { drops: { mill: 0, bakery: 0 } };
const __origDropGoods = dropGoods;
dropGoods = function(v, b, kind, amount, ...rest) {
  if (b && ((kind === 'flour' && b.type === 'mill') || (kind === 'food' && b.type === 'bakery'))) globalThis.__probe.drops[b.type] += Number(amount) || 0;
  return __origDropGoods(v, b, kind, amount, ...rest);
};
globalThis.__sim = {
  get villagers(){return villagers}, get buildings(){return buildings},
  get resources(){return resources}, get groundLots(){return groundLots},
  get gameTime(){return gameTime}, get p2(){return p2}, get grid(){return grid},
  get GRAIN_PROCESS(){return GRAIN_PROCESS}, get drops(){return globalThis.__probe.drops},
  get workOptions(){return workOptions},
  stepWorld, seedBuild, canPlace, footprintCells, spawnVillager, totalGrain,
  productionJobOpen, productionJobStopped, productionTargets,
  resetDrops(){ globalThis.__probe.drops.mill = 0; globalThis.__probe.drops.bakery = 0; },
  findSpot(type, requireWater, minDist) {
    let best = null, bestD = Infinity;
    for (let z = 0; z < SIZE; z++) for (let x = 0; x < SIZE; x++) {
      if (!canPlace(type, x, z, 0)) continue;
      const cells = footprintCells(type, x, z, 0);
      if (requireWater && !cells.some(c => c && [[1,0],[-1,0],[0,1],[0,-1]]
        .some(([dx,dz]) => grid[(c.z+dz)*SIZE + (c.x+dx)] && grid[(c.z+dz)*SIZE + (c.x+dx)].type === 'water'))) continue;
      const cx = cells.reduce((s,c) => s + (c?.wx || 0), 0) / Math.max(1, cells.length);
      const cz = cells.reduce((s,c) => s + (c?.wz || 0), 0) / Math.max(1, cells.length);
      const d = Math.hypot(cx, cz);
      if (d < (minDist || 0)) continue;
      if (d < bestD) { bestD = d; best = [x, z]; }
    }
    return best;
  },
  prep(millSpot, bakerySpot, granarySpot) {
    raidTimer = 1e9; popTimer = 1e9;
    seasonIndex = 1; seasonTime = 0;
    for (const b of buildings) b.active = false;
    for (const v of villagers) { v.job = null; v.state = 'idle'; v.path = []; v.carry = null; v.carryAmount = 0; v.lot = null; v.wait = 0; }
    groundLots.splice(0, groundLots.length);
    resources.health = 100;
    resources.wood = 200; resources.stone = 100; resources.tools = 20;
    resources.foodTypes = { grain: 0, vegetable: 0, protein: 0, fruit: 0, bread: 0 };
    resources.flour = 0;
    resources.breadBaked = 0; resources.flourUsed = 0; resources.bakeryFuelUsed = 0;
    resources.firewood = 0;
    deliveries.food = 0; deliveries.rawGrain = 0; deliveries.flour = 0; deliveries.firewood = 0; deliveries.wood = 0; deliveries.stone = 0;
    if (granarySpot) seedBuild('granary', granarySpot[0], granarySpot[1], 0);
    seedBuild('mill', millSpot[0], millSpot[1], 0);
    seedBuild('bakery', bakerySpot[0], bakerySpot[1], 0);
    for (const b of buildings) b.active = (b.type === 'mill' || b.type === 'bakery');
    for (const v of villagers) { v.job = null; v.state = 'idle'; v.path = []; v.carry = null; v.carryAmount = 0; v.lot = null; v.wait = 0; }
    globalThis.__probe.drops.mill = 0; globalThis.__probe.drops.bakery = 0;
  },
  setFood(grain, raw, firewood, vegetable, flour = 0) {
    resources.foodTypes = { grain: grain + raw, vegetable, protein: 0, fruit: 0, bread: 0 };
    resources.flour = flour;
    resources.firewood = firewood;
  },
};
`;

function boot() {
  const els = new Map();
  const document = {
    getElementById(id) { if (!els.has(id)) els.set(id, makeStub()); return els.get(id); },
    querySelectorAll() { return []; },
    querySelector() { return makeStub(); },
    createElement() { return makeStub(); },
    addEventListener() {}, body: makeStub(),
  };
  const store = new Map();
  const sandbox = {
    console, Math, Date, JSON, Number, String, Array, Object, Map, Set, isFinite, parseFloat, parseInt, performance,
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    location: { search: '', reload() {} }, navigator: { userAgent: 'node' },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() },
    document, THREE: makeStub(),
    OrbitControls: class { constructor() { this.target = makeStub(); } update() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  new vm.Script(gameSrc + '\n' + HOOK, { filename: 'bakery-mill-collab.js' }).runInContext(sandbox);
  return sandbox.__sim;
}

const DT = 0.05;
const n2 = x => +Number(x).toFixed(2);
const n3 = x => +Number(x).toFixed(3);
const pct = (x, total) => total > 0 ? +(x / total * 100).toFixed(1) : 0;

function summarize(label, s, mill, bakery, duration, track, extra = {}) {
  const run = track.ticks * DT;
  const millWork = track.millWorking * DT;
  const bakeryWork = track.bakeryWorking * DT;
  const millCycles = s.drops.mill / 6;
  const bakeryBatches = (s.resources.breadBaked || 0) / 3;
  const millProductive = millCycles * 5;
  const bakeryProductive = bakeryBatches * 6;
  return {
    label,
    duration: n2(run),
    millRawBuffer: {
      machineAvg: n2(track.millGrainSum / Math.max(1, track.ticks)),
      machineMax: n2(track.millGrainMax),
      pipelineAvg: n2(track.millPipelineSum / Math.max(1, track.ticks)),
      pipelineMax: n2(track.millPipelineMax),
      pipelineLimit: 24,
      rawStockEnd: n2(s.resources.foodTypes?.grain || 0),
      machineZeroShare: pct(track.millGrainZero, track.ticks),
    },
    bakeryWaitFlour: {
      seconds: n2(track.flourWaitWorking * DT),
      shareOfRun: pct(track.flourWaitWorking, track.ticks),
      workFailsFlour: track.workFailsFlour,
      workCalls: track.workCalls,
    },
    workShare: {
      millOnStationSec: n2(millWork),
      millOnStationPct: pct(track.millWorking, track.ticks),
      millProductivePct: pct(millProductive, run),
      millOutput: n2(s.drops.mill),
      millCycles: n3(millCycles),
      bakeryOnStationSec: n2(bakeryWork),
      bakeryOnStationPct: pct(track.bakeryWorking, track.ticks),
      bakeryProductivePct: pct(bakeryProductive, run),
      bakeryBatches: n3(bakeryBatches),
      bakeryBread: n3(s.resources.breadBaked || 0),
    },
    jobTransitions: track.jobTransitions,
    end: {
      grain: n2(s.resources.foodTypes?.grain || 0),
      breadStock: n2(s.resources.foodTypes?.bread || 0),
      flourAvailable: n2((s.p2.flour.total ? s.p2.flour.total() : s.resources.flour || 0) + (s.p2.flour.pending ? s.p2.flour.pending() : 0)),
      food: n2(s.resources.food || 0),
      firewood: n2(s.resources.firewood || 0),
      flourUsed: n2(s.resources.flourUsed || 0),
      fuelUsed: n2(s.resources.bakeryFuelUsed || 0),
      bakeryWorkers: bakery.workers?.length || 0,
      millWorkers: mill.workers?.length || 0,
      bakeryJobOpen: s.productionJobOpen(bakery),
      bakeryJobStopped: s.productionJobStopped(bakery),
      millJobOpen: s.productionJobOpen(mill),
    },
    extra,
  };
}

function runScenario(label, opts) {
  const s = boot();
  const millSpot = s.findSpot('mill', true, 0);
  const bakerySpot = s.findSpot('bakery', false, 0);
  const granarySpot = s.findSpot('granary', false, 0);
  if (!millSpot || !bakerySpot || !granarySpot) throw new Error('无法找到测试建筑位置');
  s.prep(millSpot, bakerySpot, granarySpot);
  const mill = s.buildings.find(b => b.type === 'mill');
  const bakery = s.buildings.find(b => b.type === 'bakery');
  s.setFood(opts.grain, opts.raw, opts.firewood, opts.vegetable, opts.flour || 0);
  if (opts.disableBakery) bakery.active = false;
  const track = {
    ticks: 0, millWorking: 0, bakeryWorking: 0,
    millGrainSum: 0, millGrainMax: 0, millPipelineSum: 0, millPipelineMax: 0, millGrainZero: 0,
    flourWaitWorking: 0, workFailsFlour: 0, workCalls: 0,
    flourShortNoWorker: 0, targetStall: 0, noBreadTargetStall: 0,
    depletedAt: null, postDepletionBakeryIn: 0, postDepletionBakeryOut: 0,
    jobTransitions: { bakeryIn: 0, bakeryOut: 0, millIn: 0, millOut: 0 },
  };
  const prevJob = new Map(s.villagers.map((v, i) => [i, v.job?.type || null]));
  const origBakeryWork = s.p2.jobs.bakery.work;
  s.p2.jobs.bakery.work = function (v, b) {
    track.workCalls++;
    const flour = s.resources.flour || 0;
    const fuel = s.resources.firewood || 0;
    const ok = origBakeryWork.apply(this, arguments);
    if (!ok) {
      if (flour < 2 - 1e-9) track.workFailsFlour++;
    }
    return ok;
  };
  const firewood0 = s.resources.firewood;
  const t0 = s.gameTime;
  let firstBreadAt = null, firstMillAt = null, firstFlourAt = null, lastBakeryBatchAt = null;
  let prevBread = 0, prevMillOutput = 0;
  const steps = Math.round(opts.duration / DT);
  for (let i = 0; i < steps; i++) {
    s.seasonIndex = 1; s.seasonTime = 0; // 固定夏季，隔离冬季取暖对木柴的额外消耗
    const millAssigned = s.villagers.some(v => v.job && v.job.type === 'mill');
    const bakeryAssigned = s.villagers.some(v => v.job && v.job.type === 'bakery');
    const millWorking = !!(mill.workers && mill.workers.some(v => v.state === 'working'));
    const bakeryWorking = !!(bakery.workers && bakery.workers.some(v => v.state === 'working'));
    const machine = mill.millGrain || 0;
    const inTransit = s.groundLots.reduce((sum, l) => sum + (l.mill === mill ? (Number(l.amount) || 0) : 0), 0);
    const pipeline = machine + inTransit;
    track.ticks++;
    if (millWorking) track.millWorking++;
    if (bakeryWorking) track.bakeryWorking++;
    const fAvail = s.resources.flour || 0;
    if (firstFlourAt === null && fAvail >= 2 - 1e-9) firstFlourAt = s.gameTime - t0;
    const bakeryLots = s.groundLots.some(l => l.source === 'bakery');
    if (bakery.active !== false && fAvail < 2 - 1e-9 && !bakeryLots && !s.productionJobStopped(bakery) && !bakeryWorking) track.flourShortNoWorker++;
    if (bakery.active !== false && s.productionJobStopped(bakery)) {
      track.targetStall++;
      if ((s.resources.foodTypes?.bread || 0) < 3 - 1e-9) track.noBreadTargetStall++;
    }
    if (track.depletedAt === null && (s.resources.breadBaked || 0) >= 3 && fAvail < 2 - 1e-9 && !bakeryLots && !bakeryWorking) {
      track.depletedAt = s.gameTime - t0;
    }
    track.millGrainSum += machine; track.millGrainMax = Math.max(track.millGrainMax, machine);
    track.millPipelineSum += pipeline; track.millPipelineMax = Math.max(track.millPipelineMax, pipeline);
    if (machine <= 1e-9) track.millGrainZero++;
    if (bakeryWorking && (s.resources.flour || 0) < 2 - 1e-9) track.flourWaitWorking++;
    for (let vi = 0; vi < s.villagers.length; vi++) {
      const cur = s.villagers[vi].job?.type || null, was = prevJob.get(vi) || null;
      if (cur !== was) {
        if (cur === 'bakery') track.jobTransitions.bakeryIn++;
        if (was === 'bakery') track.jobTransitions.bakeryOut++;
        if (cur === 'mill') track.jobTransitions.millIn++;
        if (was === 'mill') track.jobTransitions.millOut++;
        if (track.depletedAt !== null) {
          if (cur === 'bakery') track.postDepletionBakeryIn++;
          if (was === 'bakery') track.postDepletionBakeryOut++;
        }
        prevJob.set(vi, cur);
      }
    }
    s.stepWorld(DT);
    const now = s.gameTime;
    if (firstMillAt === null && s.drops.mill >= 6 - 1e-9) firstMillAt = now - t0;
    const baked = s.resources.breadBaked || 0;
    if (baked > prevBread) { lastBakeryBatchAt = now - t0; prevBread = baked; }
    if (firstBreadAt === null && baked >= 3 - 1e-9) firstBreadAt = now - t0;
    if (opts.stopWhen && opts.stopWhen({ s, mill, bakery, track, t: now - t0, firstBreadAt, firstMillAt })) break;
  }
  s.p2.jobs.bakery.work = origBakeryWork;
  const result = summarize(label, s, mill, bakery, opts.duration, track, {
    firstMillDeliveryAt: firstMillAt === null ? null : n2(firstMillAt),
    firstFlourAvailableAt: firstFlourAt === null ? null : n2(firstFlourAt),
    firstBreadAt: firstBreadAt === null ? null : n2(firstBreadAt),
    flourShortNoWorkerSec: n2(track.flourShortNoWorker * DT),
    targetStallSec: n2(track.targetStall * DT),
    noBreadTargetStallSec: n2(track.noBreadTargetStall * DT),
    depletedAtSec: track.depletedAt === null ? null : n2(track.depletedAt),
    postDepletionObservedSec: track.depletedAt === null ? null : n2((track.ticks * DT) - track.depletedAt),
    postDepletionTransitions: { bakeryIn: track.postDepletionBakeryIn, bakeryOut: track.postDepletionBakeryOut },
    lastBakeryBatchAt: lastBakeryBatchAt === null ? null : n2(lastBakeryBatchAt),
    firewoodStart: firewood0,
    millRawEnd: n2(s.resources.foodTypes?.grain || 0),
    millGrainMachineEnd: n2(mill.millGrain || 0),
    granarySpots: { mill: millSpot, bakery: bakerySpot, granary: granarySpot },
  });
  return result;
}

const results = [];
// A. 水磨、面包房同时工作：原粮 180、面粉 8、木柴 120、蔬菜 60，一座粮仓（总仓容 390），跑 480 s。
results.push(runScenario('A 原粮高于目标·面粉补到缓冲', {
  grain: 8, raw: 180, flour: 8, firewood: 120, vegetable: 60, duration: 480,
}));
// B. 原粮充足、面粉不足：从 0 面粉起步，观察水磨启动、首次交付与面包房恢复生产，跑 240 s。
results.push(runScenario('B 原粮充足·面粉从0补齐后仍不烘焙', {
  grain: 0, raw: 120, firewood: 60, vegetable: 80, duration: 240,
}));
// C. 原粮不足、面粉充足：无原粮、20 面粉，观察库存耗尽后停工与岗位切换，跑 420 s；
// 并在耗尽后再观察 180 s，确认没有无意义反复开关岗位。
// C 固定 250 s：约 70 s 耗尽 20 面粉后，仍留约 180 s 观察是否出现无意义岗位切换。
results.push(runScenario('C 原粮不足·面粉充足', {
  grain: 0, raw: 0, flour: 20, firewood: 30, vegetable: 100, duration: 250,
}));
// D. 紧平衡：原粮 40（低于 5 人面包房目标 48），观察水磨→面粉→面包是否持续协同。
results.push(runScenario('D 紧平衡·原粮低于目标', {
  grain: 40, raw: 0, firewood: 60, vegetable: 0, duration: 240,
}));
// E. 没有面包房：水磨仍会按固定面粉缓冲把 12 份可食原粮磨成不可食面粉并长期占仓。
results.push(runScenario('E 无面包房·水磨单独运行', {
  grain: 100, raw: 0, firewood: 60, vegetable: 0, duration: 120, disableBakery: true,
}));

const out = {
  generatedAt: new Date().toISOString(),
  dt: DT,
  seasonFixed: 'summer (seasonIndex=1)',
  grainProcess: { waterBatch: 6, waterCycle: 5, waterInputBuffer: 24, waterOutputWait: 2 },
  metricsDefinition: {
    millRawBuffer: 'mill.millGrain（机内）+ 去磨坊在途 rawGrain lot 求和；waterInputBuffer=24',
    bakeryWaitFlour: '面包房有工人在岗（state=working）且 flourAvailable < 2 的模拟秒数；另记 work 调用因缺面粉返回 false 的次数',
    workShare: '在岗作业态占比 = state=working 的模拟秒数 / 总运行秒数；有效生产时间占比 = 完成批次 × 周期 / 总运行秒数',
    shortageAndStall: 'flourShortNoWorkerSec = 面包房开工但无工人在岗且可用面粉<2（也无待运面包）的秒数；targetStallSec = 生产目标已达成而停产的秒数；noBreadTargetStallSec = 目标已达成但面包库存<3（不足一批）的秒数',
    jobTransitions: '村民 job.type 进入/离开 mill 或 bakery 的次数（含初始派工；场景 C 可看耗尽后是否反复切换）',
  },
  scenarios: results,
};
console.log(JSON.stringify(out, null, 2));
const jsonArg = process.argv.indexOf('--json');
if (jsonArg >= 0 && process.argv[jsonArg + 1]) {
  fs.writeFileSync(path.resolve(process.argv[jsonArg + 1]), JSON.stringify(out, null, 2) + '\n');
}
