// Mechanism tests only. Callers supply the world, accepted inputs and worker.
// Nothing here spawns a resident, fills stock, overrides a gate or fabricates a delivery.
// Bind after loading a fresh test world: snapshot rewind may reuse lot IDs.
import assert from 'node:assert/strict';

const dt = .05;
const receiptKey = kind => kind === 'tool' ? 'tools' : kind === 'hunter' ? 'food' : kind;
const ledgers = new WeakMap();
function outputLedger(sim) {
  if (ledgers.has(sim)) return ledgers.get(sim);
  const rows = new Map();
  sim.installLaborEvents({
    drop(_v, b, _job, created) {
      for (const l of created) rows.set(l.id, {
        id:l.id, site:b?.id, kind:l.kind, foodKind:l.foodKind, produced:l.amount, received:0
      });
    },
    finishLot(_v, l, _remaining, before, after) {
      const row = l && rows.get(l.id);
      if (!row) return;
      const key = receiptKey(l.kind);
      // A successful finish may be partial. Use the actual receipt, not the dropped amount.
      row.received += (after[key] || 0) - (before[key] || 0);
    },
    sow() {}, frost() {}
  });
  ledgers.set(sim, rows);
  return rows;
}

// The real seedBuild signature fixes rotation at 0 and does not pay construction
// costs. Require a legally buildable rot=0 site; a nonzero rotation from sites()
// must never be passed to seedBuild as if it supported that argument.
export function fixtureSite({sim,api}, type, {grass=true}={}) {
  const site = api.sites(type,sim.grid.length)
    .filter(([x,z,rot]) => rot === 0 && (!grass || sim.footprintCells(type,x,z,0).every(t=>t.type==='grass')))
    .sort((a,b)=>Math.hypot(a[0],a[1])-Math.hypot(b[0],b[1]))[0];
  assert.ok(site, 'no legal rotation-0 fixture site for '+type);
  assert.ok(sim.canPlace(type,...site), 'fixture site ceased to be legal for '+type);
  return site;
}

// Explicit work-cycle fixture, not a player action. Skip travel only after
// finding a real reachable work point. Keep the production gates and resources
// unchanged and suspend unrelated residents' automatic dispatch.
export function prepositionWorkshopWorker({sim},b) {
  assert.ok(sim.buildings.includes(b) && b.progress>=1 && b.active!==false);
  for(const v of sim.villagers){
    sim.releaseVillager(v);
    Object.assign(v,{retryAt:1e9,readyAt:0,path:[],wandering:false});
  }
  for(const q of sim.buildings)q.workers=[];
  const v=sim.villagers[0];
  assert.ok(v,'fixture must have a worker');
  const ap=sim.buildingApproach(b,v,'worker');
  assert.ok(ap,'unreachable fixture worker at '+b.type);
  b.workers=[v];
  Object.assign(v,{job:b,state:'working',wait:0,x:ap.x,z:ap.z,tx:ap.x,tz:ap.z});
  return v;
}

export function watchWorkshopBatch({sim, api}, b, v, kind) {
  const rows = outputLedger(sim), prior = new Set(rows.keys());
  const lots = () => [...rows.values()].filter(r => !prior.has(r.id) && r.site === b.id && r.kind === kind);
  const tick = () => { sim.stepVillagers(dt); sim.setTimeForWorkTest(sim.gameTime + dt); };
  const status = () => {
    const p = api.explain({buildingId:b.id}).building?.production;
    const atPost=v.job===b && v.state==='working';
    const observationReason=p?.reason?.code;
    // Public handmill is excluded from primaryCrew's permanent roster.
    // PF8 reproduces its advisory "waitingWorkers" while the native actor is
    // actually working. Ignore only this advisory, never a real gate.
    const ap=b.type==='hall' && observationReason==='waitingWorkers' && atPost
      && p.working>0 && p.limit>0 && sim.jobLimit(b)>0 && sim.productionJobOpen(b,v)
      ?sim.buildingApproach(b,v,'worker'):null;
    const hallAdvisory=!!ap && Math.hypot(ap.x-v.x,ap.z-v.z)<1e-7;
    const reason = !p ? 'notCompletedOrNotProduction' : (!hallAdvisory && observationReason) ||
      (!atPost ? 'workerNotAtPost' :
        b.type === 'mill' && !(b.millGrain > 0) ? 'noAcceptedGrain' : null);
    return {type:b.type,id:b.id,reason,observationReason,progress:b.progress,active:b.active,
      workerState:v.state,workerJob:v.job?.id,workSeconds:v.wait,jobLimit:p?.limit,stop:p?.stop,
      inputs:p?.inputs,millGrain:b.millGrain,
      ...(b.type === 'mill' ? {flourTarget:sim.flourBufferTarget(),flourCommitted:sim.flourCommitted()} : {}),
      lots:lots(),centralStock:sim.resources[receiptKey(kind)]};
  };
  const until = (predicate, maxTicks, label) => {
    assert.ok(Number.isSafeInteger(maxTicks) && maxTicks > 0);
    for (let n = 0; n <= maxTicks; n++) {
      if (predicate()) return n;
      if (n < maxTicks) tick();
    }
    assert.fail(label + ' timed out: ' + JSON.stringify(status()));
  };
  return {status,lots,tick,
    runToDrop(maxTicks) {
      const s = status();
      assert.ok(!s.reason, 'production blocked: ' + JSON.stringify(s));
      return until(() => lots().length > 0, maxTicks, 'production');
    },
    // No forced finishLot: the caller must assign a reachable carrier or enable hauling.
    runToReceipt(lotId, amount, maxTicks) {
      assert.ok(lots().some(r => r.id === lotId), 'not an observed output lot');
      assert.ok(Number.isFinite(amount) && amount > 0, 'positive receipt amount required');
      return until(() => rows.get(lotId).received >= amount, maxTicks, 'delivery');
    }
  };
}
