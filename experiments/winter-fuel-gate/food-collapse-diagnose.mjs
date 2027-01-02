// 29 人口粮崩溃只读诊断：用合法存档继续推进 2–3 年，不改规则、不注入资源、不执行玩家动作。
// 用法：
//   node experiments/winter-fuel-gate/food-collapse-diagnose.mjs [--save=...] [--seed=2027] [--years=3] [--out=...]
// 默认：
//   save=experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json, seed=2027, years=3
//   out=experiments/fixtures/winter-fuel-gate/food-collapse-<save-basename>-3y.json
// 依赖：先 node build.mjs（GameAPI 读取构建产物 frosthold-threejs.html）。
//
// 口径：包住 p2.food.add / consume / consumeKind 记录每一笔即食账本流量；每年/每季汇总为
//   ΔF_即食 = Q农业 + Q采集/渔猎 + (面包入账 − 磨粉耗原粮) + 其他入账
//             − 居民日常消耗 − 人口接纳 − 狼袭 − 其他消耗
// 并用期初/期末 resources.food 校验守恒残差。磨粉进入在途/机内/面粉库存的原粮仍留在 pipeline 字段中单列。
import fs from 'node:fs';
import path from 'node:path';

const HERE = import.meta.dirname;
const args = process.argv.slice(2);
const arg = (name, def) => {
  const hit = args.find(a => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return def;
  if (hit === '--' + name) return true;
  return hit.slice(name.length + 3);
};
const REPO = process.env.FROSTHOLD_HEAD || path.resolve(HERE, '../..');
const SAVE = path.resolve(String(arg('save', path.resolve(HERE, '../fixtures/winter-fuel-gate/pop25-legal-save-3240.json'))));
const YEARS = Math.max(1, Math.min(5, Number(arg('years', 3))));
const SEED = Number(arg('seed', /seed77/i.test(SAVE) ? 77 : 2027));
const OUT = path.resolve(String(arg('out', path.resolve(HERE, `../fixtures/winter-fuel-gate/food-collapse-${path.basename(SAVE, '.json')}-${YEARS}y.json`))));
const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;

const PATCH = `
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
        wood: +num(resources.wood).toFixed(2), tools: +num(resources.tools).toFixed(2), clothes: +num(resources.clothes).toFixed(2),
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

const { bootGame } = await import(REPO + '/experiments/game-api.mjs');
const h = bootGame(SEED, {
  challenge: true, tutorial: false,
  nativeRaw: fs.readFileSync(SAVE, 'utf8'),
  experimentPatch: PATCH
});
const { api, sim } = h;
const D = api.__fd;
const t0 = sim.gameTime;
const startYear = typeof sim.year === 'number' ? sim.year : null;

// 存档时刻是春初（t0 为 360 的整数倍）；若不是，仍按相对 90s 季节段切分并在输出里标注。
const snaps = [];
const events = [];
const eventSeen = new Set();
function absorbEvents() {
  const log = sim.resources && Array.isArray(sim.resources.eventLog) ? sim.resources.eventLog : [];
  for (const ev of log) {
    if (!ev) continue;
    const evT = num(ev.t);
    if (evT < t0 - 1e-3) continue; // 存档里已有的历史事件不计入本次推进
    const key = `${ev.id}|${ev.t}|${ev.type}|${ev.cause || ''}`;
    if (eventSeen.has(key)) continue;
    eventSeen.add(key);
    const rel = evT - t0;
    const yi = Math.max(0, Math.floor((rel - 1e-7) / 360));
    const si = Math.max(0, Math.floor((rel - 1e-7) / 90)) % 4;
    events.push({ ...ev, relYear: yi, relSeason: si });
  }
}
function snapshot(tag) { const s = D.snap(tag); snaps.push(s); return s; }
D.init(t0, YEARS);
const start = snapshot('start');
absorbEvents();

// 逐秒记录季节密集指标（精确 stockout 秒数与最低库存），快照仍每 5s 一次用于时间线。
const dense = Array.from({ length: YEARS * 4 }, () => ({ minFood: Infinity, maxFood: -Infinity, zeroSec: 0, low20Sec: 0, popMin: Infinity, popMax: -Infinity }));
const TOTAL = YEARS * 360;
let advanced = 0, failed = null;
for (let sec = 0; sec < TOTAL; sec++) {
  const r = api.advance(1);
  if (!r || !r.ok) { failed = r && r.error || 'advance failed'; break; }
  advanced += 1;
  const foodNow = num(sim.resources.food);
  const popNow = sim.villagers.length;
  const seg = Math.min(dense.length - 1, Math.floor((num(sim.gameTime) - t0 - 1e-7) / 90));
  const d = dense[Math.max(0, seg)];
  d.minFood = Math.min(d.minFood, foodNow);
  d.maxFood = Math.max(d.maxFood, foodNow);
  if (foodNow <= 1e-6) d.zeroSec++;
  if (foodNow < 20) d.low20Sec++;
  d.popMin = Math.min(d.popMin, popNow);
  d.popMax = Math.max(d.popMax, popNow);
  if (sec % 5 === 4 || sec === TOTAL - 1) snapshot('sample');
  absorbEvents();
}
const end = snapshot('end');

// 按秒采样只保留每 5s；但 season min 用 1s 采样更准：这里逐秒只记录 food/pop 到内存数组。
// 为保持脚本简单，上面的 snapshot 每 5s 一次；season 最小库存来自这些样本（±4s 误差）。
// 如果需要逐秒最小值，用 --dense=1 重跑（未设时不变）。
const zero = v => ({ requested: 0, taken: 0, ...(v || {}) });
const sumObj = (o, pred = () => true) => Object.entries(o || {}).reduce((n, [k, v]) => n + (pred(k) ? Number(v) || 0 : 0), 0);
function normalizeFlow(flow) {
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
  const outflowDemand = dailyReq + growth.taken + raid.taken + unlabeled.taken + grainToMill;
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
    outflows: { actual: outflowActual, demand: outflowDemand },
    structuralBalanceVsDemand: supply - (dailyReq + growth.taken + raid.taken + unlabeled.taken),
    structuralBalanceVsActual: supply - outflowActual,
    identityDelta: flow.addGained - outflowActual
  };
}

function eventsForYear(yi) { return events.filter(e => e.relYear === yi); }
function fieldsAtYearStart(yi) {
  const s = snaps.find(x => x.yearIndex === yi) || (yi === 0 ? start : null);
  return s ? s.fields : null;
}
const yearRows = [];
for (let yi = 0; yi < YEARS; yi++) {
  const first = snaps.find(s => s.yearIndex === yi) || (yi === 0 ? start : snaps[snaps.length - 1]);
  const nextFirst = snaps.find(s => s.yearIndex === yi + 1) || end;
  const ys = snaps.filter(s => s.yearIndex === yi);
  const ds = dense.slice(yi * 4, yi * 4 + 4);
  const minFood = Math.min(...ds.map(d => d.minFood), first.food, (yi + 1 === YEARS ? end.food : nextFirst.food));
  const maxFood = Math.max(...ds.map(d => d.maxFood), first.food);
  const zeroSec = ds.reduce((n, d) => n + d.zeroSec, 0);
  const lowSec = ds.reduce((n, d) => n + d.low20Sec, 0);
  const popMin = Math.min(...ds.map(d => d.popMin), first.pop);
  const popMax = Math.max(...ds.map(d => d.popMax), first.pop);
  const nf = normalizeFlow(D.perYear[yi]);
  const ev = eventsForYear(yi);
  const evCount = {};
  for (const e of ev) evCount[e.type] = (evCount[e.type] || 0) + 1;
  const frost = ev.filter(e => e.type === 'frost_damage').reduce((n, e) => n + (Number(e.amount) || 0), 0);
  const frostLossEst = ev.filter(e => e.type === 'frost_damage').reduce((n, e) => n + (Number(e.amount) || 0) * 8 * (Number(e.loss) || 0.5), 0);
  const actualDelta = nextFirst.food - first.food;
  yearRows.push({
    yearIndex: yi, label: `Y${yi + 1}`, tStart: first.t, tEnd: nextFirst.t,
    startFood: first.food, endFood: nextFirst.food, deltaFood: +actualDelta.toFixed(3),
    minFood: +minFood.toFixed(2), maxFood: +maxFood.toFixed(2),
    zeroSec, low20Sec: lowSec,
    pop: { start: first.pop, end: nextFirst.pop, min: popMin, max: popMax },
    pipeline: {
      startFlour: first.pipeline.flourTotal, endFlour: nextFirst.pipeline.flourTotal,
      deltaFlour: +(nextFirst.pipeline.flourTotal - first.pipeline.flourTotal).toFixed(3),
      startMillGrain: first.pipeline.millGrainTotal, endMillGrain: nextFirst.pipeline.millGrainTotal,
      endGroundReady: nextFirst.pipeline.readyLots
    },
    demandPerPop: first.pop ? +(nf.daily.requested / first.pop).toFixed(3) : null,
    flows: nf,
    conservation: { actualDelta: +actualDelta.toFixed(4), flowDelta: +nf.identityDelta.toFixed(4), residual: +(actualDelta - nf.identityDelta).toFixed(4) },
    events: evCount, frostDamagedBeds: frost, frostLossEstimate: +frostLossEst.toFixed(2),
    fieldsStart: fieldsAtYearStart(yi)
  });
}

const seasonRows = [];
for (let seg = 0; seg < YEARS * 4; seg++) {
  const ss = snaps.filter(s => s.rel > seg * 90 - 1e-6 && s.rel <= (seg + 1) * 90 + 1e-6);
  const first = snaps.find(s => s.rel >= seg * 90 - 1e-6) || start;
  const last = [...ss].reverse().find(s => s.rel <= (seg + 1) * 90 + 1e-6) || first;
  const dd = dense[seg] || { minFood: first.food, maxFood: first.food, zeroSec: 0, low20Sec: 0 };
  const nf = normalizeFlow(D.perSeason[seg]);
  seasonRows.push({
    seg, yearIndex: Math.floor(seg / 4), season: ['春', '夏', '秋', '冬'][seg % 4],
    tStart: first.t, tEnd: last.t, popStart: first.pop, popEnd: last.pop,
    startFood: first.food, endFood: last.food,
    minFood: +dd.minFood.toFixed(2), maxFood: +dd.maxFood.toFixed(2),
    zeroSec: dd.zeroSec, low20Sec: dd.low20Sec,
    primary: +nf.primary.toFixed(2), farm: +nf.farm.total.toFixed(2), wild: +nf.wild.toFixed(2),
    bakeryBread: +nf.bakeryBread.toFixed(2), grainToMill: +nf.grainToMill.toFixed(2), processingNet: +nf.processingNet.toFixed(2),
    dailyRequested: +nf.daily.requested.toFixed(2), dailyTaken: +nf.daily.taken.toFixed(2), dailyUnmet: +nf.daily.unmet.toFixed(2),
    growthTaken: +nf.growth.taken.toFixed(2), deltaFood: +(last.food - first.food).toFixed(2)
  });
}

const annualDemand = yearRows.map(y => ({ label: y.label, popStart: y.pop.start, popEnd: y.pop.end, demand: +y.flows.daily.requested.toFixed(2) }));
const diagnosis = yearRows.map(y => {
  const f = y.flows;
  const need = f.daily.requested + f.growth.taken + f.raid.taken + f.unlabeled.taken;
  const supply = f.primary + f.processingNet + f.otherNet;
  const annualGap = supply - need;
  return {
    label: y.label,
    supply: +supply.toFixed(2), need: +need.toFixed(2), annualGap: +annualGap.toFixed(2),
    demandOnly: +f.daily.requested.toFixed(2),
    primary: +f.primary.toFixed(2), processingNet: +f.processingNet.toFixed(2), otherNet: +f.otherNet.toFixed(2),
    openingStock: y.startFood, closingStock: y.endFood, minStock: y.minFood,
    unmet: +f.daily.unmet.toFixed(2), zeroSec: y.zeroSec,
    kind: annualGap < -1e-6 ? '年度总量不足' : (f.daily.unmet > 1e-6 || y.minFood <= 1e-6 ? '季节性库存断裂' : '总量可覆盖')
  };
});

const result = {
  kind: 'frosthold-food-collapse-readonly',
  generatedAt: new Date().toISOString(),
  repo: REPO, save: SAVE, saveFile: path.basename(SAVE), seed: SEED, years: YEARS,
  startYear, t0, tEnd: sim.gameTime, advancedSeconds: advanced, failed,
  start, end, snaps,
  yearRows, seasonRows, events,
  summary: {
    annualDemand, diagnosis,
    finalPipeline: end.pipeline,
    note: '只读推进：无玩家建造/交易/覆盖命令；采集、农业、人口接纳按存档现有规则自动运行。流量来自 p2.food.add/consume/consumeKind 包装；早霜损失为事件估算（受损畦×8×loss），未计入守恒残差。zeroSec/low20Sec 为逐秒统计；snaps 为每 5s 时间线样本。'
  }
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(result, null, 2));

console.log(`save: ${path.basename(SAVE)} seed ${SEED} t ${t0} → ${sim.gameTime.toFixed(0)} (${YEARS}y, advanced ${advanced}s${failed ? ', FAILED ' + failed : ''})`);
console.log(`start: pop ${start.pop} food ${start.food} grain ${start.foodTypes.grain} bread ${start.foodTypes.bread} flour ${start.flour} cap ${start.foodCap} fields ${start.fields.fieldBuildings}/${start.fields.sown} ${JSON.stringify(start.fields.crops)}`);
console.log('year | pop→ | food open→close (min) | 产出总量=农+野+加工净+其他 | 需求=吃+接纳+狼袭+其他 | gap | unmet | zeroSec | 结论');
for (let i = 0; i < yearRows.length; i++) {
  const y = yearRows[i], d = diagnosis[i], f = y.flows;
  console.log(`${y.label} | ${y.pop.start}→${y.pop.end} | ${y.startFood.toFixed(1)}→${y.endFood.toFixed(1)} (${y.minFood.toFixed(1)}) | ` +
    `${d.supply.toFixed(1)}=${f.farm.total.toFixed(1)}+${f.wild.toFixed(1)}+${f.processingNet.toFixed(1)}+${f.otherNet.toFixed(1)} | ` +
    `${d.need.toFixed(1)}=${f.daily.requested.toFixed(1)}+${f.growth.taken.toFixed(1)}+${f.raid.taken.toFixed(1)}+${f.unlabeled.taken.toFixed(1)} | ` +
    `${d.annualGap.toFixed(1)} | ${f.daily.unmet.toFixed(1)} | ${y.zeroSec} | ${d.kind} (resid ${y.conservation.residual.toFixed(2)})`);
}
console.log('season | pop | food start→end (min) | 农 野 包 磨 加工净 | 吃需/吃实/缺口 | 接纳 | events');
for (const s of seasonRows) {
  const ev = events.filter(e => e.relYear === s.yearIndex && e.relSeason === s.season).map(e => e.type + (e.amount != null ? ':' + e.amount : ''));
  console.log(`Y${s.yearIndex + 1}${s.season} | ${s.popStart}→${s.popEnd} | ${s.startFood.toFixed(1)}→${s.endFood.toFixed(1)} (${s.minFood.toFixed(1)}) | ` +
    `${s.farm.toFixed(1)} ${s.wild.toFixed(1)} ${s.bakeryBread.toFixed(1)} ${s.grainToMill.toFixed(1)} ${s.processingNet.toFixed(1)} | ` +
    `${s.dailyRequested.toFixed(1)}/${s.dailyTaken.toFixed(1)}/${s.dailyUnmet.toFixed(1)} | ${s.growthTaken.toFixed(1)} | ${ev.join(',') || '-'}`);
}
console.log(`wrote ${OUT}`);
if (failed) process.exitCode = 1;
