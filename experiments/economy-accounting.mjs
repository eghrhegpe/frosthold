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
// Independent geology specification for the shared 8-grid mineral ranges. Read the saved ledgers and the original
// terrain records; do not query mineralCells/mineralStock/extractMineral from the engine.
const GEOLOGY_RULES={
  stonePit:{radius:8,cap:60,ledger:'pitLeft',resource:'stone'},
  mine:{radius:8,cap:30,ledger:'oreLeft',resource:'ore'}
};
// Ownership is input state, not an oracle: read the same lightweight metadata
// exposed to a player, but compute cell membership here from world coordinates.
function mineralPermission(territory) {
  if(territory?.terrainVersion===1||territory?.terrainVersion===2)return null;
  if(territory?.terrainVersion!==3||territory.territorySize!==11||!Array.isArray(territory.owned))
    throw Error('unsupported mineral territory metadata');
  const keys=new Set();
  for(const block of territory.owned){
    if(!Array.isArray(block)||block.length!==2||!block.every(Number.isInteger))
      throw Error('invalid mineral territory block');
    keys.add(block.join(','));
  }
  return tile=>keys.has(Math.floor(tile.wx/11)+','+Math.floor(tile.wz/11));
}
function captureMineralSource(sim,b) {
  const spec=GEOLOGY_RULES[b.type];
  const raw=sim.resources[spec.ledger]||{};
  const values={}, eligible=[], allowed=mineralPermission(sim.territory);
  for(const k of Object.keys(raw)) {
    if(!/^(0|[1-9]\d*)$/.test(k)||Number(k)>=sim.grid.length||
       !Number.isFinite(raw[k])||raw[k]<0||raw[k]>spec.cap||
       (b.type==='stonePit'&&!Number.isInteger(raw[k])))throw Error('invalid independent geology ledger '+spec.ledger+':'+k);
  }
  for(const [i,t] of sim.grid.entries()){
    const k=String(i);
    if(t.type==='water'){
      if(Object.hasOwn(raw,k)&&raw[k]!==0)throw Error('underground deposit on water '+k);
      continue;
    }
    if(!Object.hasOwn(raw,k)&&!(t.rockInitial>0))continue;
    values[k]=raw[k]??spec.cap;
    const distance=(t.wx-b.x)**2+(t.wz-b.z)**2;
    // Keep foreign deposits in values: even a fully balanced foreign debit is illegal.
    if(distance<=spec.radius**2&&(!allowed||allowed(t)))eligible.push([k,distance]);
  }
  eligible.sort((a,b)=>a[1]-b[1]||Number(a[0])-Number(b[0]));
  return {keys:eligible.map(([k])=>k),values};
}
function capturePitSource(sim,b){return captureMineralSource(sim,b)}
function availableInRange(record){return record.keys.reduce((n,k)=>n+record.values[k],0)}
function verifyMineralSource(before,after,amount){
  let pending=amount;
  const consumed={};
  for(const key of before.keys){
    const take=Math.min(pending,before.values[key]);consumed[key]=take;
    pending=+(pending-take).toFixed(2);
    if(pending<=0)break;
  }
  if(pending>1e-6)return false;
  const keys=new Set([...Object.keys(before.values),...Object.keys(after.values)]);
  for(const k of keys){
    const expected=(before.values[k]??0)-(consumed[k]??0);
    if(Math.abs((after.values[k]??0)-expected)>1e-6)return false;
  }
  return true;
}
function verifyPitSource(before,after,ok){return verifyMineralSource(before,after,ok?1:0)}
function observeJob(sim,type,rule,fn,v,b,rest=[]) {
  const before=snap(sim), geology=GEOLOGY_RULES[type], sourceBefore=geology?captureMineralSource(sim,b):null;
  // Rate is read from the existing prestate non-tool multiplier contract, never from the produced lot.
  // Tool coverage now affects cycle duration only; hunter's old tool yield multiplier is gone.
  const multiplier=(type==='woodcutter'||type==='mine'||type==='hunter')?sim.p2.nonToolYieldMult(v,b):1;
  const ok=fn.apply(rule,[v,b,...rest]);
  const actual=diffSnap(before,snap(sim)), expected=expectedRecipe(type,ok,multiplier);
  // An exhausted shared range may deliver a partial final ore batch. Derive that
  // amount from the independent pre-state, not the observed lot or engine query.
  if(sourceBefore&&ok)expected[geology.resource]=+Math.min(expected[geology.resource],availableInRange(sourceBefore)).toFixed(2);
  const amount=sourceBefore&&ok?expected[geology.resource]:0;
  const sourceOK=!sourceBefore||((!ok||amount>0)&&verifyMineralSource(sourceBefore,captureMineralSource(sim,b),amount));
  return {ok,actual,expected,sourceOK,matched:!expected||(sameSnap(actual,expected,2e-6)&&sourceOK),multiplier};
}

export {ZERO, KEYS, snap, sameSnap, addEvent, diffSnap, observeJob, EXACT_JOBS, expectedRecipe, capturePitSource, verifyPitSource};
