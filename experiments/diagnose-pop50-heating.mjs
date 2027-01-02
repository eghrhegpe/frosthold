// Read-only diagnosis of per-house winter heating in the legal 50-person save.
// Loads pop50-reached-save-t5280.json, advances to winter start, then observes
// local firewood, central fallback, heat need and sealed entrances for 90 s.
// It does not change game rules or write the save.
//   node experiments/diagnose-pop50-heating.mjs [--out=path.json]
import fs from 'node:fs';
import { bootGame } from './game-api.mjs';

const arg = k => process.argv.find(x => x.startsWith('--' + k + '='))?.split('=').slice(1).join('=');
const savePath = arg('save') || 'experiments/fixtures/food-growth-50/saves/pop50-reached-save-t5280.json';
const raw = fs.readFileSync(savePath, 'utf8');
const seed = JSON.parse(raw).world.seed;
const DIAG_PATCH = `
globalThis.__experimentProbe=globalThis.__experimentProbe||{};
globalThis.__experimentProbe.diag={woodcutterMade:0,residentialOffers:0,residentialFilled:0,residentialFillAmount:0};
globalThis.__experimentProbe.diagnose=()=>diagnoseWorldSpatialConflicts();
globalThis.__experimentProbe.serviceAccess=b=>buildingServiceAccessDiagnostic(b);
(function(){
 const D=globalThis.__experimentProbe.diag;
 const od=dropGoods;
 dropGoods=function(v,b,kind,amount,...rest){const r=od.call(this,v,b,kind,amount,...rest);if(kind==='firewood'&&b&&b.type==='woodcutter')D.woodcutterMade+=Number(amount)||0;return r;};
 const of=offerResidentialFuelSupply;
 offerResidentialFuelSupply=function(v,homes,tried){const r=of.call(this,v,homes,tried);if(r)D.residentialOffers++;return r;};
 const ofl=finishLot;
 finishLot=function(v){const l=v.lot;const isHome=!!(l&&l.kind==='firewood'&&l.dest&&isResidentialHeatBuilding(l.dest));const amt=l?Number(l.amount)||0:0;const r=ofl.call(this,v);if(isHome){D.residentialFilled++;D.residentialFillAmount+=amt;}return r;};
})();
`;
const { sim, api } = bootGame(seed, { nativeRaw: raw, tutorial: false, ledger: false, experimentPatch: DIAG_PATCH });
const diag = sim.experimentProbe.diag;

const isHome = b => !!sim.p2.housingHeat.spec(b) && b.progress >= 1 && (b.occupants || 0) > 0;
const homes = sim.buildings.filter(isHome);
const round = (v, d = 3) => Number.isFinite(v) ? +v.toFixed(d) : null;
const physicalFirewood = () => {
  let n = Number(sim.resources.firewood) || 0;
  for (const l of sim.groundLots) if (l.kind === 'firewood') n += Number(l.amount) || 0;
  for (const b of sim.buildings) if (b.inputs) n += Number(b.inputs.firewood) || 0;
  return n;
};

let guard = 0;
while (!(sim.seasonIndex === 3 && sim.seasonTime < 0.35) && guard++ < 2000) api.advance(0.25);
const center = { x: 1.8, z: 1.8, state: 'idle' };
const boundaryStats = b => {
  const cells = sim.footprintCells(b.type, b.x, b.z, b.rot || 0);
  const foot = new Set(cells.map(t => t.z * sim.GRID_W + t.x));
  const boundary = new Set();
  for (const k of foot) {
    const gx = k % sim.GRID_W, gz = Math.floor(k / sim.GRID_W);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = gx + dx, z = gz + dz;
      if (x < 0 || z < 0 || x >= sim.GRID_W || z >= sim.GRID_H) continue;
      const nk = z * sim.GRID_W + x;
      if (foot.has(nk) || !sim.grid[nk]) continue;
      boundary.add(nk);
    }
  }
  let blocked = 0;
  for (const k of boundary) {
    const gx = k % sim.GRID_W, gz = Math.floor(k / sim.GRID_W);
    if (sim.walkBlockReason(gx, gz)) blocked++;
  }
  return { total: boundary.size, blocked };
};
const rows = homes.map(b => {
  const cap = sim.p2.housingHeat.capacity(b);
  const ap = sim.buildingApproach(b, center, 'input');
  const incoming = sim.groundLots.filter(l => l.kind === 'firewood' && l.dest === b).reduce((n, l) => n + (Number(l.amount) || 0), 0);
  const boundary = boundaryStats(b);
  return {
    id: b.id, type: b.type, x: b.x, z: b.z, occupants: b.occupants,
    rate: round(sim.p2.housingHeat.building(b)),
    cap, startLocal: round(b.inputs?.firewood || 0), incoming: round(incoming),
    boundaryCells: boundary.total, boundaryBlocked: boundary.blocked, reachableFromCenter: !!ap,
    need: 0, cold: 0,
  };
});
const byId = new Map(rows.map(r => [r.id, r]));
const startGround = sim.groundLots.filter(l => l.kind === 'firewood').map(l => ({ id: l.id, amount: l.amount, dest: l.dest?.id ?? null, picked: !!l.worker }));
const start = {
  time: round(sim.gameTime, 2), season: sim.seasonIndex, seasonTime: round(sim.seasonTime, 2),
  pop: sim.villagers.length, homes: rows.length,
  centralFirewood: round(sim.resources.firewood),
  localFirewood: round(rows.reduce((n, r) => n + r.startLocal, 0)),
  physicalFirewood: round(physicalFirewood()),
  heatingSupply: round(sim.p2.fuelCover.supply()),
  heatingTarget: round(sim.productionTargets().firewood.target),
  candidates: sim.residentialFuelCandidates ? sim.residentialFuelCandidates(homes).length : null,
  deliveriesFirewood: round(sim.deliveries.firewood || 0),
  woodcutters: sim.buildings.filter(b => b.type === 'woodcutter').map(b => {
    const facts = {};
    return { id: b.id, jobLimit: sim.jobLimit(b, facts), stopped: sim.productionJobStopped(b), reason: facts.code || null };
  }),
  groundFirewoodLots: startGround,
  sealedHomes: rows.filter(r => r.reachableFromCenter === false).map(r => r.id),
  accessBlockedDiagnostics: (() => {
   try {
    const d = sim.experimentProbe.diagnose();
    return d.items.filter(i => i.kind === 'building-access-blocked').map(i => ({kind:i.kind,buildingIds:i.buildingIds,message:i.message}));
   } catch (e) { return {error: String(e?.message || e)}; }
  })(),
};

// reset winter-only production/delivery counters after reaching winter start
Object.assign(diag, {woodcutterMade:0, residentialOffers:0, residentialFilled:0, residentialFillAmount:0});
let steps = 0;
while (sim.seasonIndex === 3 && steps < 900) {
  const dt = 0.1;
  const before = new Map(homes.map(b => [b.id, Number(b.inputs?.firewood) || 0]));
  const gBefore = Number(sim.resources.firewood) || 0;
  api.advance(dt); steps++;
  for (const b of homes) {
    const r = byId.get(b.id);
    const prev = before.get(b.id);
    const need = r.rate * dt;
    r.need += need;
    // Read-only observation: if this house's local store was already empty and the
    // central pool was also empty at step start, this step's heat need is unfilled.
    // It is an observational 0.1 s accounting, not an engine per-house ledger.
    if (prev <= 1e-12 && gBefore <= 1e-12) r.cold += need;
  }
}

const end = {
  steps, season: sim.seasonIndex,
  centralFirewood: round(sim.resources.firewood),
  localFirewood: round(homes.reduce((n, b) => n + (Number(b.inputs?.firewood) || 0), 0)),
  physicalFirewood: round(physicalFirewood()),
  groundFirewoodLots: sim.groundLots.filter(l => l.kind === 'firewood').length,
  deliveriesFirewood: round(sim.deliveries.firewood || 0),
  winterWoodcutterMade: round(diag.woodcutterMade),
  winterDeliveriesFirewood: round((sim.deliveries.firewood || 0) - (start.deliveriesFirewood || 0)),
  residentialOffers: diag.residentialOffers,
  residentialFilled: diag.residentialFilled,
  residentialFillAmount: round(diag.residentialFillAmount),
  refillCandidatesEnd: sim.residentialFuelCandidates ? sim.residentialFuelCandidates(homes).length : null,
  woodcuttersEnd: sim.buildings.filter(b => b.type === 'woodcutter').map(b => {
    const facts = {};
    const running = sim.jobLimit(b, facts) > 0 && !sim.productionJobStopped(b);
    return { id: b.id, jobLimit: sim.jobLimit(b, facts), stopped: sim.productionJobStopped(b), reason: facts.code || null, running };
  }),
};
for (const r of rows) {
  r.endLocal = round(sim.buildings.find(b => b.id === r.id)?.inputs?.firewood || 0);
  r.need = round(r.need); r.cold = round(r.cold);
}
const totalNeed = round(rows.reduce((n, r) => n + r.need, 0));
const totalCold = round(rows.reduce((n, r) => n + r.cold, 0));
const summary = {
  schema: 'frosthold-pop50-heating-diagnose-v1',
  save: savePath,
  caveat: 'Cold seconds are 0.1 s observational accounting (local empty and central empty at step start), not an engine ledger; sealed homes are legacy blocked entrances present in this save, not a newly placed seal.',
  start, end,
  totalNeed, totalCold, coldSharePct: totalNeed > 0 ? round(100 * totalCold / totalNeed, 1) : 0,
  homes: rows,
};
console.log(JSON.stringify(summary, null, 2));
if (arg('out')) fs.writeFileSync(arg('out'), JSON.stringify(summary, null, 2) + '\n');
