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
        id:l.id, site:b?.id, kind:l.kind, produced:l.amount, received:0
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

export function watchWorkshopBatch({sim, api}, b, v, kind) {
  const rows = outputLedger(sim), prior = new Set(rows.keys());
  const lots = () => [...rows.values()].filter(r => !prior.has(r.id) && r.site === b.id && r.kind === kind);
  const tick = () => { sim.stepVillagers(dt); sim.setTimeForWorkTest(sim.gameTime + dt); };
  const status = () => {
    const p = api.explain({buildingId:b.id}).building?.production;
    const reason = !p ? 'notCompletedOrNotProduction' : p.reason?.code ||
      (v.job !== b || v.state !== 'working' ? 'workerNotAtPost' :
        b.type === 'mill' && !(b.millGrain > 0) ? 'noAcceptedGrain' : null);
    return {type:b.type,id:b.id,reason,progress:b.progress,active:b.active,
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
