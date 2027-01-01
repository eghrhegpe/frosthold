// Read-only building labor ledger for the headless GameAPI experiment host.
// It wraps the existing labor-ledger hooks and only reads simulation state; it never changes
// worker decisions, buffers, building rules, or public GameAPI actions.
const TYPES = new Set(['gather', 'hunter', 'woodcutter', 'lumber', 'mine', 'stonePit', 'mill', 'bakery', 'blacksmith', 'tailor']);
const HAUL_STATES = new Set(['toPickup', 'return', 'toSupply', 'toSite']);
const WALK_STATES = new Set(['toWork', 'toBuild', 'toRock', 'toRoad', 'toWork']);
const CATEGORIES = ['working', 'lackingInputWithWorker', 'lackingInputNoWorker', 'selfHaulCommute', 'waitingOutput', 'demandIdle', 'noWorker', 'other'];
const WORKER_CATEGORIES = ['working', 'hauling', 'walking', 'idleWaiting', 'other'];
const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
const round = v => Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v;
const pct = (a, b) => b > 0 ? Math.round(1000 * a / b) / 10 : 0;

export function makeBuildingLaborLedger(){
  let sim = null, fn = null, tickDt = 0, lastSampleT = 0, nextSample = 1;
  const rows = {};
  const row = type => rows[type] ||= {
    seconds: 0, ...Object.fromEntries(CATEGORIES.map(k => [k, 0])), workerSeconds: 0,
    worker: Object.fromEntries(WORKER_CATEGORIES.map(k => [k, 0])), buildingsSeen: new Set()
  };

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
      tok._bldJob = v?.job && TYPES.has(v.job.type) ? v.job : null;
      tok._bldState = v?.state || '';
      return tok;
    };
    base.actorEnd = function(v, tok, ...rest){
      if(tok?._bldJob && tickDt > 0){
        const r = row(tok._bldJob.type);
        r.workerSeconds += tickDt;
        const st = tok._bldState;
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
  }

  function finish(s){
    if(!s) return;
    const t = Number(s.gameTime) || 0;
    const step = Math.max(0, t - lastSampleT);
    if(step > 0){ sampleBuildings(s, step); lastSampleT = t; }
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

  return {wrap, attach, finish, summary};
}
