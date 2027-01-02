// 复用 0a63acc 实验口径：即食食物流量埋点与归一化（与旧 food-expansion 完全相同）。
export const FOOD_PATCH = `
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

export function normalizeFlow(flow) {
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
