// Read-only building labor ledger for the headless GameAPI experiment host.
// It wraps the existing labor-ledger hooks and only reads simulation state; it never changes
// worker decisions, buffers, building rules, or public GameAPI actions.
// Outputs: summary() = building work/open-state account; flowSummary() = villager job-entry
// ledger with exit reasons, lumber cut/plant split, and every failed gatherWork call (gatherFailures).
const TYPES = new Set(['gather', 'hunter', 'woodcutter', 'lumber', 'mine', 'stonePit', 'mill', 'bakery', 'blacksmith', 'tailor']);
const HAUL_STATES = new Set(['toPickup', 'return', 'toSupply', 'toSite']);
const WALK_STATES = new Set(['toWork', 'toBuild', 'toRock', 'toRoad', 'toWork']);
const CATEGORIES = ['working', 'lackingInputWithWorker', 'lackingInputNoWorker', 'selfHaulCommute', 'waitingOutput', 'demandIdle', 'noWorker', 'other'];
const WORKER_CATEGORIES = ['working', 'hauling', 'walking', 'idleWaiting', 'other'];
const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
const round = v => Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v;
const pct = (a, b) => b > 0 ? Math.round(1000 * a / b) / 10 : 0;


const ROLE_OF_TASK = v => {
  if(!v) return 'none';
  const j = v.job;
  if(j && TYPES.has(j.type)) return 'production:' + j.type;
  if(j && (j.type === 'plot' || j.type === 'farm')) return 'farm';
  if(j && j.type) return 'job:' + j.type;
  const st = v.state || 'none';
  if(HAUL_STATES.has(st)) return 'haul';
  if(WALK_STATES.has(st)) return 'commute';
  if(st === 'working' || st === 'clearingSite' || st === 'workingRock' || st === 'workingRoad' || st === 'building') return 'work:' + st;
  if(st === 'idle') return 'idle';
  return st;
};
const median = arr => {
  if(!arr.length) return 0;
  const a = [...arr].sort((x,y)=>x-y);
  return a[Math.floor((a.length-1)/2)];
};
const q90 = arr => {
  if(!arr.length) return 0;
  const a = [...arr].sort((x,y)=>x-y);
  return a[Math.floor(.9*(a.length-1))];
};
const mean = arr => arr.length ? arr.reduce((s,x)=>s+x,0)/arr.length : 0;
const pct2 = (a,b) => b > 0 ? Math.round(1000*a/b)/10 : 0;

export function makeBuildingLaborLedger(){
  let sim = null, fn = null, tickDt = 0, lastSampleT = 0, nextSample = 1;
  const rows = {};
  const actorRecs = new Map();
  const flowEntries = [];
  const gatherFailures = [];
  const lastExit = new Map();
  let actorSeq = 0, hookedSim = null;
  const actorState = v => {
    let a = actorRecs.get(v);
    if(!a){ a = {id: ++actorSeq, current: null, pending: [], entries: 0}; actorRecs.set(v, a); }
    return a;
  };
  const row = type => rows[type] ||= {
    seconds: 0, ...Object.fromEntries(CATEGORIES.map(k => [k, 0])), workerSeconds: 0,
    worker: Object.fromEntries(WORKER_CATEGORIES.map(k => [k, 0])), buildingsSeen: new Set()
  };


  function openEntry(v, b, t){
    const a = actorState(v);
    const key = a.id + '|' + b.id;
    const prevExit = lastExit.get(key);
    const reentryGap = Number.isFinite(prevExit) ? t - prevExit : null;
    const e = {actor: a.id, buildingId: b.id, type: b.type, enterT: t, exitT: null,
      firstWorkT: null, workSeconds: 0, cycles: 0, reentryGap, nextTask: null,
      mode: b.type === 'lumber' ? 'unknown' : 'default', exitReason: null, sinceCycle: 0};
    flowEntries.push(e);
    a.current = e;
    a.entries++;
  }

  function hasInputMissing(b){
    if(b.type === 'mill'){
      const local = Number(b.millGrain) || 0;
      if(local > 1e-9) return false;
      const target = Number(fn?.flourBufferTarget?.() || 0);
      const committed = Number(fn?.flourCommitted?.() || 0);
      const millable = Number(fn?.millableGrain?.() || 0);
      return !(target <= 0 || millable <= 1e-9 || committed >= target - 1e-9);
    }
    if(typeof fn?.buildingHasInputBuffer === 'function' && fn.buildingHasInputBuffer(b)){
      for(const e of fn.buildingInputEntries(b.type)){
        const need = Number(e.need || e.batch || 1);
        if(typeof fn.buildingInputReady === 'function' && !fn.buildingInputReady(b, e.key, need)) return true;
      }
    }
    return false;
  }
  function classifyExitReason(e, v, t){
    const b = (sim?.buildings || []).find(x => x && x.id === e.buildingId);
    if(!b || b.removed || !(b.progress >= 1)) return 'buildingRemoved';
    if(b.active === false || (b.staffLimit ?? 1) <= 0) return 'disabled';
    if(typeof fn?.productionStockStopped === 'function' && fn.productionStockStopped(b)) return 'targetStopped';
    if(typeof fn?.buildingOutputFull === 'function' && fn.buildingOutputFull(b)) return 'outputFull';
    const limit = typeof fn?.jobLimit === 'function' ? fn.jobLimit(b) : 1;
    if(!(limit > 0)){
      if(e.type === 'mill'){
        const target = Number(fn?.flourBufferTarget?.() || 0);
        if(target <= 0) return 'demandClosed';
      }
      if(hasInputMissing(b)) return 'inputMissingClosed';
      return 'jobLimit0';
    }
    if(e.cycles > 0) return 'batchDoneReleased';
    if(e.type === 'lumber' && e.mode === 'plant') return e.workSeconds > 0 ? 'plantingDone' : 'leftBeforeWork';
    if(e.workSeconds > 0) return 'interruptedMidCycle';
    return 'leftBeforeWork';
  }

  function closeEntry(v, a, t){
    const e = a.current;
    if(!e) return;
    e.exitT = t;
    e.exitReason = classifyExitReason(e, v, t);
    const key = a.id + '|' + e.buildingId;
    lastExit.set(key, t);
    a.pending.push(e);
    a.current = null;
  }
  function observeActorStart(v, t){
    const a = actorState(v);
    for(const e of a.pending){ e.nextTask = ROLE_OF_TASK(v); }
    a.pending.length = 0;
    const b = v?.job && TYPES.has(v.job.type) && v.job.progress >= 1 && !v.job.removed ? v.job : null;
    if(a.current && b && a.current.buildingId === b.id && a.current.type === 'lumber'){
      a.current.mode = v.planting ? 'plant' : (Number.isInteger(v.treeId) ? (v.treeId < 0 ? 'plant' : 'cut') : 'unknown');
    }
    if(a.current && (!b || a.current.buildingId !== b.id)){
      closeEntry(v, a, t);
    }
    if(b && (!a.current || a.current.buildingId !== b.id)){
      openEntry(v, b, t);
    }
  }
  function recordCycle(v, b, type, t){
    if(!v || !b) return;
    const a = actorRecs.get(v);
    const e = a?.current;
    if(e && e.buildingId === b.id && e.type === type){ e.cycles++; e.sinceCycle = 0; }
  }
  function hookJobs(s){
    if(hookedSim === s) return;
    hookedSim = s;
    const jobs = s?.p2?.jobs || {};
    for(const type of TYPES){
      const rule = jobs[type];
      if(!rule || typeof rule.work !== 'function') continue;
      const orig = rule.work;
      rule.work = function(v, b, ...rest){
        const ok = orig.apply(this, arguments);
        if(ok && b) recordCycle(v, b, type, Number(sim?.gameTime) || 0);
        if(!ok && b && type === 'gather'){
          let diag = null;
          try{ diag = typeof fn?.gatherDiag === 'function' ? fn.gatherDiag(b) : null; }catch(e){}
          const e = actorRecs.get(v)?.current;
          const failedCycleSec = Number(e?.sinceCycle) || 0;
          gatherFailures.push({t: Number(sim?.gameTime) || 0, workSeconds: e?.workSeconds || 0, cycles: e?.cycles || 0, failedCycleSec, ...(diag || {})});
        }
        return ok;
      };
    }
  }
  function finalizeActors(t){
    for(const [v, a] of actorRecs){
      if(a.current) closeEntry(v, a, t);
      for(const e of a.pending) if(!e.nextTask || e.nextTask === 'none') e.nextTask = 'end';
      a.pending.length = 0;
    }
  }

  function sampleBuildings(s, dt){
    if(!s || !(dt > 0)) return;
    for(const b of s.buildings || []){
      if(!b || b.removed || !(b.progress >= 1) || !TYPES.has(b.type)) continue;
      const r = row(b.type);
      r.seconds += dt;
      r.buildingsSeen.add(b.id);
      const workers = (s.villagers || []).filter(v => v && v.job === b);
      const working = workers.some(v => v.state === 'working');
      const hauling = workers.some(v => HAUL_STATES.has(v.state) || WALK_STATES.has(v.state));
      const active = b.active !== false && (b.staffLimit ?? 1) > 0;
      const stopped = active && typeof fn?.productionStockStopped === 'function' && fn.productionStockStopped(b);
      const outputFull = active && typeof fn?.buildingOutputFull === 'function' && fn.buildingOutputFull(b);
      const limit = active && typeof fn?.jobLimit === 'function' ? fn.jobLimit(b) : 1;

      let cat = 'other';
      if(!active || stopped){
        cat = 'demandIdle';
      } else if(outputFull){
        cat = 'waitingOutput';
      } else if(b.type === 'mill'){
        const local = Number(b.millGrain) || 0;
        const target = Number(fn?.flourBufferTarget?.() || 0);
        const committed = Number(fn?.flourCommitted?.() || 0);
        const millable = Number(fn?.millableGrain?.() || 0);
        if(target <= 0 || (local <= 1e-9 && (millable <= 1e-9 || committed >= target - 1e-9))){
          cat = 'demandIdle';
        } else if(local <= 1e-9){
          cat = workers.length ? 'lackingInputWithWorker' : 'lackingInputNoWorker';
        } else if(!(limit > 0)){
          cat = 'demandIdle';
        } else if(working){
          cat = 'working';
        } else if(hauling){
          cat = 'selfHaulCommute';
        } else if(workers.length){
          cat = 'other';
        } else {
          cat = 'noWorker';
        }
      } else {
        let missing = false;
        if(typeof fn?.buildingHasInputBuffer === 'function' && fn.buildingHasInputBuffer(b)){
          for(const e of fn.buildingInputEntries(b.type)){
            const need = Number(e.need || e.batch || 1);
            if(typeof fn.buildingInputReady === 'function' && !fn.buildingInputReady(b, e.key, need)){ missing = true; break; }
          }
        }
        if(missing){
          cat = workers.length ? 'lackingInputWithWorker' : 'lackingInputNoWorker';
        } else if(!(limit > 0)){
          cat = 'demandIdle';
        } else if(working){
          cat = 'working';
        } else if(hauling){
          cat = 'selfHaulCommute';
        } else if(workers.length){
          cat = 'other';
        } else {
          cat = 'noWorker';
        }
      }
      add(r, cat, dt);
    }
  }

  function wrap(base){
    const bw = base.worldBegin.bind(base);
    const bs = base.actorStart.bind(base);
    const be = base.actorEnd.bind(base);
    const bwe = base.worldEnd.bind(base);
    base.worldBegin = function(dt, ...rest){
      tickDt = Number(dt) || 0;
      return bw(dt, ...rest);
    };
    base.actorStart = function(v, ready, ...rest){
      const tok = bs(v, ready, ...rest);
      const now = Number(sim?.gameTime) || 0;
      observeActorStart(v, now);
      tok._bldJob = v?.job && TYPES.has(v.job.type) && v.job.progress >= 1 && !v.job.removed ? v.job : null;
      tok._bldState = v?.state || '';
      return tok;
    };
    base.actorEnd = function(v, tok, ...rest){
      if(tok?._bldJob && tickDt > 0){
        const r = row(tok._bldJob.type);
        r.workerSeconds += tickDt;
        const st = tok._bldState;
        const a = actorRecs.get(v);
        const e = a?.current;
        if(e && e.buildingId === tok._bldJob.id && st === 'working'){
          e.workSeconds += tickDt;
          e.sinceCycle += tickDt;
          const now = Number(sim?.gameTime) || 0;
          if(e.firstWorkT == null) e.firstWorkT = now;
        }
        if(st === 'working') add(r.worker, 'working', tickDt);
        else if(HAUL_STATES.has(st)) add(r.worker, 'hauling', tickDt);
        else if(WALK_STATES.has(st)) add(r.worker, 'walking', tickDt);
        else if(st === 'idle') add(r.worker, 'idleWaiting', tickDt);
        else add(r.worker, 'other', tickDt);
      }
      return be(v, tok, ...rest);
    };
    base.worldEnd = function(...rest){
      const s = sim;
      if(s){
        const t = Number(s.gameTime) || 0;
        if(t + 1e-9 >= nextSample){
          const step = Math.max(0, t - lastSampleT);
          if(step > 0) sampleBuildings(s, step);
          lastSampleT = t;
          nextSample = Math.floor(t / 1 + 1e-9) * 1 + 1;
        }
      }
      return bwe(...rest);
    };
  }

  function attach(s, f){
    sim = s;
    fn = f;
    lastSampleT = Number(s?.gameTime) || 0;
    nextSample = Math.floor(lastSampleT / 1 + 1e-9) * 1 + 1;
    hookJobs(s);
  }

  function finish(s){
    if(!s) return;
    const t = Number(s.gameTime) || 0;
    const step = Math.max(0, t - lastSampleT);
    if(step > 0){ sampleBuildings(s, step); lastSampleT = t; }
    finalizeActors(t);
  }

  function summary(){
    const out = {};
    for(const [type, r] of Object.entries(rows)){
      if(!(r.seconds > 0) && !(r.workerSeconds > 0)) continue;
      const total = r.seconds;
      const o = {buildingsSeen: r.buildingsSeen.size, seconds: round(total), pctOfOpen: {}};
      for(const k of CATEGORIES){
        o[k] = round(r[k]);
        o.pctOfOpen[k] = pct(r[k], total);
      }
      const lackingTotal = (r.lackingInputWithWorker || 0) + (r.lackingInputNoWorker || 0);
      o.lackingInput = round(lackingTotal);
      o.pctOfOpen.lackingInput = pct(lackingTotal, total);
      o.worker = {seconds: round(r.workerSeconds)};
      for(const k of WORKER_CATEGORIES) o.worker[k] = round(r.worker[k]);
      o.workerPct = {};
      for(const k of WORKER_CATEGORIES) o.workerPct[k] = pct(r.worker[k], r.workerSeconds);
      out[type] = o;
    }
    return out;
  }


  function flowSummary(s){
    const horizon = Math.max(1, Number(s?.gameTime) || 1);
    const years = horizon / 360;
    const active = flowEntries.filter(e => e.workSeconds > 0 || e.cycles > 0 || e.exitT != null);
    const byType = {};
    for(const e of active){
      const r = byType[e.type] ||= {entries: 0, work: [], batches: [], delays: [], noWork: 0, zeroBatch: 0,
        short10s: 0, reentry10: 0, reentry30: 0, nextTasks: {}};
      r.entries++;
      r.work.push(e.workSeconds); r.batches.push(e.cycles);
      if(e.firstWorkT != null) r.delays.push(Math.max(0, e.firstWorkT - e.enterT)); else r.noWork++;
      if(e.cycles === 0) r.zeroBatch++;
      if(e.workSeconds < 10) r.short10s++;
      if(e.reentryGap != null && e.reentryGap <= 10) r.reentry10++;
      if(e.reentryGap != null && e.reentryGap <= 30) r.reentry30++;
      const nt = e.nextTask || 'unknown'; r.nextTasks[nt] = (r.nextTasks[nt] || 0) + 1;
      const er = e.exitReason || 'unknown'; r.exitReasons = r.exitReasons || {}; r.exitReasons[er] = (r.exitReasons[er] || 0) + 1;
      if(e.mode && e.mode !== 'default'){
        const mr = (r.modes ||= {}); const mid = e.mode;
        const m = mr[mid] ||= {entries: 0, zeroBatch: 0, work: [], batches: [], exitReasons: {}};
        m.entries++; if(e.cycles === 0) m.zeroBatch++; m.work.push(e.workSeconds); m.batches.push(e.cycles);
        m.exitReasons[er] = (m.exitReasons[er] || 0) + 1;
      }
    }
    const out = {};
    for(const [type, r] of Object.entries(byType)){
      out[type] = {
        entries: r.entries,
        entriesPerYear: Math.round(1000 * r.entries / years) / 1000,
        batchesAvg: Math.round(1000 * mean(r.batches)) / 1000,
        batchesMedian: median(r.batches),
        batchesP90: q90(r.batches),
        zeroBatchPct: pct2(r.zeroBatch, r.entries),
        workSecAvg: Math.round(10 * mean(r.work)) / 10,
        workSecMedian: Math.round(10 * median(r.work)) / 10,
        workSecP90: Math.round(10 * q90(r.work)) / 10,
        short10sPct: pct2(r.short10s, r.entries),
        firstWorkDelaySecAvg: r.delays.length ? Math.round(10 * mean(r.delays)) / 10 : null,
        firstWorkDelaySecMedian: r.delays.length ? Math.round(10 * median(r.delays)) / 10 : null,
        firstWorkDelaySecP90: r.delays.length ? Math.round(10 * q90(r.delays)) / 10 : null,
        noWorkPct: pct2(r.noWork, r.entries),
        reentryWithin10s: r.reentry10,
        reentryWithin30s: r.reentry30,
        reentryWithin30sPct: pct2(r.reentry30, r.entries),
        nextTasks: r.nextTasks,
        exitReasons: r.exitReasons || {},
        modes: r.modes ? Object.fromEntries(Object.entries(r.modes).map(([k,m])=>[k,{entries:m.entries, zeroBatchPct:pct2(m.zeroBatch,m.entries), workSecMedian:Math.round(10*median(m.work))/10, batchesMedian:median(m.batches), exitReasons:m.exitReasons}])) : undefined
      };
    }
    return {
      definition: 'Read-only villager job-flow ledger. Entry = assignment to a completed production building (progress>=1, not removed); construction-site jobs are excluded. Work/batches only count time/cycles inside that entry. exitReason is classified at exit; lumber entries split into cut/plant. nextTasks is sampled on the next villager tick after leaving. gatherFailures counts every failed gatherWork call (including failures after completed batches) with its cause.',
      actorsSeen: actorRecs.size,
      entries: active.length,
      entriesPerActorYear: actorRecs.size ? Math.round(1000 * active.length / actorRecs.size / years) / 1000 : 0,
      byType: out,
      gatherFailures: summarizeGatherFailures(gatherFailures)
    };
  }
  function summarizeGatherFailures(list){
    const out = {total: list.length, byCause: {}, bySeason: {}, byYear: {}, failedCycleSecTotal: 0, failedCycleSecAvg: 0, failedCycleSecMax: 0, samples: []};
    for(const f of list){
      out.failedCycleSecTotal += Number(f.failedCycleSec) || 0;
      out.failedCycleSecMax = Math.max(out.failedCycleSecMax, Number(f.failedCycleSec) || 0);
      const st = f.stats || {};
      let cause = 'unknown';
      if((st.matureTrees || 0) <= 0) cause = 'forestGone';
      else if((st.seasonRemaining || 0) <= 1e-7) cause = 'seasonQuotaExhausted';
      else if(f.left === false) cause = 'noQuotaLeft';
      out.byCause[cause] = (out.byCause[cause] || 0) + 1;
      const sk = String(f.year) + '-s' + String(f.seasonIndex);
      out.bySeason[sk] = (out.bySeason[sk] || 0) + 1;
      if(f.year != null) out.byYear[f.year] = (out.byYear[f.year] || 0) + 1;
      if(out.samples.length < 8) out.samples.push({t: Math.round((f.t || 0) * 10) / 10, workSeconds: Math.round((f.workSeconds || 0) * 10) / 10, failedCycleSec: Math.round((f.failedCycleSec || 0) * 10) / 10, cycles: f.cycles || 0, cause, year: f.year, seasonIndex: f.seasonIndex, seasonTime: Math.round((f.seasonTime || 0) * 10) / 10, matureTrees: st.matureTrees, seasonCapacity: st.seasonCapacity, seasonUsed: st.seasonUsed, seasonRemaining: st.seasonRemaining});
    }
    out.failedCycleSecTotal = Math.round(out.failedCycleSecTotal * 10) / 10;
    out.failedCycleSecAvg = list.length ? Math.round(10 * out.failedCycleSecTotal / list.length) / 10 : 0;
    out.failedCycleSecMax = Math.round(out.failedCycleSecMax * 10) / 10;
    return out;
  }

  return {wrap, attach, finish, summary, flowSummary};
}
