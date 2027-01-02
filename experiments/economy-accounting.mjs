import { BALANCE } from '../tests/balance-contracts.mjs';
// Shared independent nine-resource oracle, extracted unchanged from the EC test suite (0e70b0d).
const ZERO = () => ({ food: 0, flour: 0, firewood: 0, tools: 0, clothes: 0, wood: 0, ore: 0, leather: 0, stone: 0 });
const KEYS = Object.keys(ZERO());
// Independent observation: read raw fields directly instead of production aggregates or
// Number(x)||0 coercion, and fail loudly on non-finite/negative physical quantities.
const rawQty = (label, value) => {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`economy oracle invalid raw quantity ${label}=${String(value)}`);
  }
  return value;
};
const rawInputTotal = (bs, key) => bs.reduce((n, b) => {
  if (!b || !b.inputs || b.inputs[key] === undefined) return n;
  return n + rawQty(`building:${b.type || b.id}:inputs.${key}`, b.inputs[key]);
}, 0);
// Warehouse stocks remain physical even when reception is disabled or the warehouse is paused.
const rawWarehouseTotal = (bs, key) => bs.reduce((n, b) =>
  b?.type === 'warehouse' && !b.removed
    ? n + rawQty(`warehouse:${b.id}:storage.${key}`, b.storage?.[key]) : n, 0);
const snap = sim => {
  const r = sim.resources, lots = sim.groundLots, bs = sim.buildings;
  const millGrain = bs.reduce((n, b) => n + (b.type === 'mill' ? rawQty('building:millGrain', b.millGrain) : 0), 0)
    + lots.reduce((n, l) => n + (l.mill ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0);
  const readyLots = lots.reduce((n, l) => n + (l.foodKind && l.foodKind !== 'flour' && l.kind !== 'flour' && !l.mill ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0);
  const food = rawQty('resources.food', r.food) + millGrain + readyLots;
  const flour = rawQty('resources.flour', r.flour) + rawInputTotal(bs, 'flour')
    + lots.reduce((n, l) => n + ((l.kind === 'flour' || l.foodKind === 'flour') ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0);
  const firewood = rawQty('resources.firewood', r.firewood) + rawInputTotal(bs, 'firewood')
    + lots.reduce((n, l) => n + (l.kind === 'firewood' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0);
  const tools = rawQty('resources.tools', r.tools) + lots.reduce((n, l) => n + (l.kind === 'tool' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0);
  const clothes = rawQty('resources.clothes', r.clothes) + lots.reduce((n, l) => n + (l.kind === 'clothes' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0);
  const wood = rawQty('resources.wood', r.wood) + rawInputTotal(bs, 'wood') + rawWarehouseTotal(bs, 'wood')
    + lots.reduce((n, l) => n + (l.kind === 'wood' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0)
    + bs.reduce((n, b) => n + (b && !b.removed && b.progress < 1
      ? rawQty(`building:${b.type || b.id}:materialsInTransit`, b.materialsInTransit)
        + rawQty(`building:${b.type || b.id}:materialsDelivered`, b.materialsDelivered) : 0), 0);
  const ore = rawQty('resources.ore', r.ore) + rawInputTotal(bs, 'ore') + rawWarehouseTotal(bs, 'ore')
    + lots.reduce((n, l) => n + (l.kind === 'ore' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0);
  const leather = rawQty('resources.leather', r.leather) + rawInputTotal(bs, 'leather')
    + lots.reduce((n, l) => n + (l.kind === 'leather' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0) + rawQty(`lot:${l.id}:leather`, l.leather), 0);
  const stone = rawQty('resources.stone', r.stone) + rawWarehouseTotal(bs, 'stone') + lots.reduce((n, l) => n + (l.kind === 'stone' ? rawQty(`lot:${l.id}:amount`, l.amount) : 0), 0);
  const out = { food, flour, firewood, tools, clothes, wood, ore, leather, stone };
  for (const k of KEYS) out[k] = +out[k].toFixed(6);
  return out;
};
const sameSnap = (a, b, eps = 1e-4) => KEYS.every(k => Number.isFinite(a[k]) && Number.isFinite(b[k]) && Math.abs(a[k] - b[k]) <= eps);
const addEvent = (ev, delta, sign = 1) => { for (const k of KEYS) ev[k] += sign * (delta[k] || 0); };
const diffSnap = (a, b) => Object.fromEntries(KEYS.map(k => [k, +((b[k] || 0) - (a[k] || 0)).toFixed(6)]));
// A narrow independently specified recipe oracle. Numbers are the pinned rules,
// not before/after deltas. Other jobs retain the existing transport audit until
// their independent input/yield/season contracts are added.
const EXACT_JOBS = new Set(['woodcutter','blacksmith','tailor','bakery','mine','stonePit','hunter']);
function expectedRecipe(type, ok, multiplier) {
  if (!EXACT_JOBS.has(type)) return null;
  if (!ok) return ZERO();
  const d = ZERO();
  const recipe = type => BALANCE.recipes[type] || { inputs: {}, outputs: {} };
  const inputs = type => Object.fromEntries(Object.entries(recipe(type).inputs || {}).map(([k, v]) => [k, -v]));
  const outputs = type => ({ ...recipe(type).outputs });
  switch (type) {
    case 'woodcutter': return {...d,...inputs(type),...outputs(type)};
    case 'blacksmith': return {...d, ...inputs(type), ...outputs(type)};
    case 'tailor': return {...d, ...inputs(type), ...outputs(type)};
    case 'bakery': return {...d, ...inputs(type), food:recipe(type).outputs.bread ?? recipe(type).outputs.food};
    case 'mine': return {...d, ore:+multiplier.toFixed(2)};
    case 'stonePit': return {...d, ...outputs(type)};
    case 'hunter': return {...d, food:+(recipe(type).outputs.food * multiplier).toFixed(6), leather:+(recipe(type).outputs.leather * multiplier).toFixed(6)};
  }
}
function capturePitSource(sim,b) {
  const cells = sim.footprintCells(b.type,b.x,b.z,b.rot);
  const width = Math.max(...sim.grid.map(t=>t.x))+1;
  return {keys:Array.from(cells,t=>String(t.z*width+t.x)), values:{...(sim.resources.pitLeft||{})}};
}
function verifyPitSource(before, after, ok) {
  const count = (record,k)=>record[k]??15;
  const first = before.keys.find(k=>count(before.values,k)>0);
  const keys = new Set([...before.keys,...Object.keys(before.values),...Object.keys(after.values)]);
  if (ok && first===undefined) return false;
  for (const k of keys) {
    const previous=count(before.values,k),next=count(after.values,k);
    if (!Number.isInteger(previous)||previous<0||previous>15||!Number.isInteger(next)||next<0||next>15) return false;
    if (next!==previous-(ok&&k===first?1:0)) return false;
  }
  return true;
}
function observeJob(sim,type,rule,fn,v,b,rest=[]) {
  const before=snap(sim), pitBefore=type==='stonePit'?capturePitSource(sim,b):null;
  // Rate is read from the existing prestate non-tool multiplier contract, never from the produced lot.
  // Tool coverage now affects cycle duration only; hunter's old tool yield multiplier is gone.
  const multiplier=(type==='woodcutter'||type==='mine'||type==='hunter')?sim.p2.nonToolYieldMult(v,b):1;
  const ok=fn.apply(rule,[v,b,...rest]);
  const actual=diffSnap(before,snap(sim)), expected=expectedRecipe(type,ok,multiplier);
  const sourceOK=!pitBefore||verifyPitSource(pitBefore,capturePitSource(sim,b),!!ok);
  return {ok,actual,expected,sourceOK,matched:!expected||(sameSnap(actual,expected,2e-6)&&sourceOK),multiplier};
}

export {ZERO, KEYS, snap, sameSnap, addEvent, diffSnap, observeJob, EXACT_JOBS, expectedRecipe, capturePitSource, verifyPitSource};
