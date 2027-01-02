// 农业经济验证（A3 水利多臂 / A4 轮作）：从合法 F4 32 人中型存档出发，
// 只用公开 GameAPI（build / upgradeWell / setFieldCrop / setFallow / advance / observe）
// 建造真实水利设施并按同一初始状态跑完整年界；探针只读记录灌溉、收获、劳动、磨损与口粮。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {bootGame} from './game-api.mjs';

const FIXTURE = path.resolve(import.meta.dirname, 'fixtures/f4-medium/seed2027-32-baseline.json');
const BASE_RAW = fs.readFileSync(FIXTURE, 'utf8');

const PROBE_PATCH = `
const __agriProbe={
  labor:{total:0,farm:0,construction:0,otherJob:0,farmByAction:{},farmBySeason:{},summerTotal:0,summerFarm:0,summerIrrigate:0},
  sowEvents:[],harvestEvents:[],pendingHarvest:null,
  irrigatedSeen:{},
  delivered:{totalRawGrain:0,totalFood:0,fieldRawGrain:0,fieldFood:0,otherRawGrain:0,otherFood:0},
  consumed:{total:0,byReason:{}},
  toolWear:{total:0,farmByAction:{}},
  stonePitOutput:0
};
globalThis.__agriProbe=__agriProbe;
if(globalThis.GameAPI)GameAPI.__agriProbe=__agriProbe;

const __origSowBed=sowBed;
sowBed=function(b,bed){
  const r=__origSowBed.apply(this,arguments);
  const c=b?.sown?.[bed];
  if(c)__agriProbe.sowEvents.push({time:gameTime,year,seasonIndex,crop:c.id,batchId:c.batchId});
  return r;
};
const __origRecordFieldHarvest=recordFieldHarvest;
recordFieldHarvest=function(b,crop){
  const ev={time:gameTime,year,seasonIndex,batchId:crop?.batchId??null,
    cropId:typeof crop==='string'?crop:(crop?.id||(typeof fieldCropId==='function'?fieldCropId(b):'barley')),
    irrigated:!!crop?.irrigated,
    fertileBefore:typeof fieldSoilBonusActive==='function'?fieldSoilBonusActive(b,year):false,
    soilStateBefore:typeof fieldSoilState==='function'?fieldSoilState(b):null};
  __agriProbe.pendingHarvest=ev;
  __agriProbe.harvestEvents.push(ev);
  return __origRecordFieldHarvest.apply(this,arguments);
};
const __origDropGoods=dropGoods;
dropGoods=function(v,b,kind,amount,leather,clearing,keepWorker,foodKind){
  if(b&&typeof isField==='function'&&isField(b)&&__agriProbe.pendingHarvest){
    const ev=__agriProbe.pendingHarvest;__agriProbe.pendingHarvest=null;
    ev.goods=kind;ev.amount=Number(amount)||0;ev.foodKind=foodKind||null;
  }
  return __origDropGoods.apply(this,arguments);
};
const __origFinishLot=finishLot;
finishLot=function(v){
  const lot=v&&v.lot;
  const rg0=deliveries.rawGrain||0,f0=deliveries.food||0;
  const r=__origFinishLot.apply(this,arguments);
  const drg=(deliveries.rawGrain||0)-rg0,df=(deliveries.food||0)-f0;
  if(drg>0){__agriProbe.delivered.totalRawGrain+=drg;if(lot&&lot.source==='plot')__agriProbe.delivered.fieldRawGrain+=drg;else __agriProbe.delivered.otherRawGrain+=drg;}
  if(df>0){__agriProbe.delivered.totalFood+=df;if(lot&&lot.source==='plot')__agriProbe.delivered.fieldFood+=df;else __agriProbe.delivered.otherFood+=df;}
  return r;
};
if(p2&&p2.food&&typeof p2.food.consume==='function'){
  const __origConsume=p2.food.consume.bind(p2.food);
  p2.food.consume=function(amt,reason){
    const took=__origConsume.apply(this,arguments);
    const n=Number(took)||0;
    if(n>0){__agriProbe.consumed.total+=n;const k=String(reason||'daily');__agriProbe.consumed.byReason[k]=(__agriProbe.consumed.byReason[k]||0)+n;}
    return took;
  };
}
if(p2&&typeof p2.afterCycle==='function'){
  const __origAfterCycle=p2.afterCycle;
  p2.afterCycle=function(v,b,wear=0,action=null){
    if(action===null&&wear>0)__agriProbe.toolWear.total+=wear;
    return __origAfterCycle.apply(this,arguments);
  };
}
if(p2&&typeof p2.toolWearTick==='function'){
  const __origToolWearTick=p2.toolWearTick;
  p2.toolWearTick=function(v,dt){
    if(v&&v.state==='working'&&v.job&&typeof isField==='function'&&isField(v.job)&&typeof p2ToolCoverage==='function'){
      const cov=p2ToolCoverage();
      if(cov>0){
        const a=v.farmAction||'field';
        __agriProbe.toolWear.farmByAction[a]=(__agriProbe.toolWear.farmByAction[a]||0)+cov*dt/${9};
      }
    }
    return __origToolWearTick.apply(this,arguments);
  };
}
const __origStepVillagersImpl=stepVillagersImpl;
stepVillagersImpl=function(dt){
  const P=__agriProbe,si=seasonIndex;
  for(const v of villagers){
    if(!v)continue;
    let labor=false;
    if(v.state==='working')labor=true;
    else if(v.state==='building'||v.state==='clearingSite'||v.state==='workingRock'||v.state==='workingRoad')labor=true;
    if(labor){
      P.labor.total+=dt;
      if(v.state!=='working')P.labor.construction+=dt;
      else if(v.job&&typeof isField==='function'&&isField(v.job)){
        const a=v.farmAction||'field';
        P.labor.farm+=dt;P.labor.farmByAction[a]=(P.labor.farmByAction[a]||0)+dt;
        P.labor.farmBySeason[si]=(P.labor.farmBySeason[si]||0)+dt;
        if(si===1){P.labor.summerFarm+=dt;if(a==='irrigate')P.labor.summerIrrigate+=dt;}
      }else P.labor.otherJob+=dt;
      if(si===1)P.labor.summerTotal+=dt;
    }
  }
  for(const b of buildings){
    if(!b||typeof isField!=='function'||!isField(b)||!b.sown)continue;
    for(const c of b.sown){
      if(c&&c.irrigated&&c.batchId!=null&&!P.irrigatedSeen[c.batchId])
        P.irrigatedSeen[c.batchId]={batchId:c.batchId,crop:c.id||'barley',time:gameTime,year};
    }
  }
  return __origStepVillagersImpl.apply(this,arguments);
};
`;

function bootBase() {
  return bootGame(2027, {nativeRaw: BASE_RAW, experimentPatch: PROBE_PATCH});
}

function baseObs() {
  const {api} = bootBase();
  return api.observe();
}

function channelPlan(obs, sourceType, src, radius, maxChannels = 12) {
  const {api} = bootBase();
  const plots = obs.fields.flatMap(f => f.cells).map(c => ({x: c.x, z: c.z}));
  const legal = new Map(api.sites('channel', 2000).map(([x, z]) => [x + ',' + z, {x, z}]));
  legal.delete(src.x + ',' + src.z);
  const ch = [], used = new Set();
  const covered = () => {
    const s = new Set();
    for (const p of plots) {
      if ((p.x - src.x) ** 2 + (p.z - src.z) ** 2 <= radius * radius + 1e-9 ||
          ch.some(c => Math.abs(p.x - c.x) + Math.abs(p.z - c.z) <= 2)) s.add(p.x + ',' + p.z);
    }
    return s;
  };
  while (ch.length < maxChannels) {
    const cur = covered();
    const targets = [...legal.values()].filter(c => !used.has(c.x + ',' + c.z) &&
      plots.some(p => !cur.has(p.x + ',' + p.z) && Math.abs(p.x - c.x) + Math.abs(p.z - c.z) <= 2));
    if (!targets.length) break;
    const targetSet = new Set(targets.map(c => c.x + ',' + c.z));
    const prev = new Map(), q = [];
    const starts = [...legal.values()].filter(c => !used.has(c.x + ',' + c.z) &&
      ((Math.abs(c.x - src.x) + Math.abs(c.z - src.z) === 1) ||
       ch.some(h => Math.abs(c.x - h.x) + Math.abs(c.z - h.z) === 1)));
    for (const c of starts) {
      const k = c.x + ',' + c.z;
      if (!prev.has(k)) { prev.set(k, null); q.push(c); }
    }
    let hit = null;
    while (q.length && !hit) {
      const c = q.shift(), k = c.x + ',' + c.z;
      if (targetSet.has(k)) { hit = c; break; }
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = (c.x + dx) + ',' + (c.z + dz);
        if (prev.has(nk) || !legal.has(nk) || used.has(nk)) continue;
        prev.set(nk, c); q.push(legal.get(nk));
      }
    }
    if (!hit) break;
    const path = [];
    let curc = hit;
    while (curc) { path.push(curc); curc = prev.get(curc.x + ',' + curc.z); }
    path.reverse();
    for (const c of path) {
      if (ch.length >= maxChannels) break;
      ch.push(c); used.add(c.x + ',' + c.z);
    }
    if (!path.length) break;
  }
  return {channels: ch, covered: covered().size, direct: plots.filter(p => (p.x - src.x) ** 2 + (p.z - src.z) ** 2 <= radius * radius + 1e-9).length};
}

// Arm specs: same legal baseline save. Channel layouts are computed from the same base map.
const ARM_SPECS = {
  baseline: {kind: 'water', spec: {type: null, channels: []}, years: 2},
  well: {kind: 'water', spec: {type: 'well', x: -1, z: 8, channels: []}, years: 2},
  cistern: {kind: 'water', spec: {type: 'well', x: -1, z: 8, upgradeWell: true, channels: []}, years: 2},
  waterwheel: {kind: 'water', spec: {type: 'waterwheel', x: -2, z: 8, channels: []}, years: 2},
  well_channel: {kind: 'water', spec: {type: 'well', x: -1, z: 8, plan: {radius: 3, maxChannels: 12}}, years: 2},
  cistern_channel: {kind: 'water', spec: {type: 'well', x: -1, z: 8, upgradeWell: true, plan: {radius: 5, maxChannels: 12}}, years: 2},
  waterwheel_channel: {kind: 'water', spec: {type: 'waterwheel', x: -2, z: 8, plan: {radius: 6, maxChannels: 12}}, years: 2},
  rot_barley_barley_barley: {kind: 'rotation', spec: {type: 'waterwheel', x: -2, z: 8, channels: []}, years: 3, crops: ['barley', 'barley', 'barley']},
  rot_beans_barley_beans: {kind: 'rotation', spec: {type: 'waterwheel', x: -2, z: 8, channels: []}, years: 3, crops: ['beans', 'barley', 'beans']},
  rot_fallow_barley_barley: {kind: 'rotation', spec: {type: 'waterwheel', x: -2, z: 8, channels: []}, years: 3, crops: ['fallow', 'barley', 'barley']},
};

function round(v, d = 3) { return Number.isFinite(Number(v)) ? Number(Number(v).toFixed(d)) : v; }

function summarizeObs(o) {
  const cells = o.fields.flatMap(f => f.cells || []);
  return {
    time: round(o.time), year: o.year, season: o.season, seasonIndex: o.seasonIndex, seasonTime: round(o.seasonTime),
    pop: o.population.count, beds: o.population.cap, health: round(o.population.health), happiness: round(o.population.happiness),
    food: round(o.resources.food), grain: round(o.resources.grain), flour: round(o.resources.flour), bread: round(o.resources.bread),
    wood: round(o.resources.wood), stone: round(o.resources.stone), ore: round(o.resources.ore),
    tools: round(o.tools.stock), toolCoverage: round(o.tools.coverage), toolPosts: o.tools.posts, toolWear: round(o.tools.toolWear),
    soilState: o.fields[0]?.soilState || 'normal', soilBonus: o.fields[0]?.soilBonus ?? 0,
    crop: o.fields[0]?.crop || null, fallow: !!o.fields[0]?.fallow,
    cells: cells.length,
    sownNow: cells.filter(c => c.sown).length,
    counts: o.buildings.reduce((m, b) => { m[b.type] = (m[b.type] || 0) + 1; return m; }, {}),
  };
}

function probeSummary(sim) {
  const P = sim.api?.__agriProbe || sim.experimentProbe?.agri || globalThis.__agriProbe;
  if (!P) throw new Error('agri probe missing');
  const harvests = P.harvestEvents;
  const sum = (list, pred) => list.filter(pred).reduce((n, e) => n + (Number(e.amount) || 0), 0);
  const byYear = {};
  for (const e of harvests) {
    const key = String(e.year);
    byYear[key] ??= {rawGrain: 0, food: 0, harvests: 0, irrigated: 0, fertile: 0, byCrop: {}};
    const y = byYear[key];
    y.harvests++;
    if (e.irrigated) y.irrigated++;
    if (e.fertileBefore) y.fertile++;
    y.byCrop[e.cropId] ??= {amount: 0, harvests: 0, irrigated: 0, fertile: 0};
    y.byCrop[e.cropId].amount += Number(e.amount) || 0;
    y.byCrop[e.cropId].harvests++;
    if (e.irrigated) y.byCrop[e.cropId].irrigated++;
    if (e.fertileBefore) y.byCrop[e.cropId].fertile++;
    if (e.goods === 'rawGrain') y.rawGrain += Number(e.amount) || 0;
    else y.food += Number(e.amount) || 0;
  }
  for (const y of Object.values(byYear)) {
    y.rawGrain = round(y.rawGrain); y.food = round(y.food);
    for (const c of Object.values(y.byCrop)) { c.amount = round(c.amount); }
  }
  return {
    labor: {
      total: round(P.labor.total), farm: round(P.labor.farm), construction: round(P.labor.construction),
      otherJob: round(P.labor.otherJob), farmByAction: Object.fromEntries(Object.entries(P.labor.farmByAction).map(([k, v]) => [k, round(v)])),
      farmBySeason: Object.fromEntries(Object.entries(P.labor.farmBySeason).map(([k, v]) => [k, round(v)])),
      summerTotal: round(P.labor.summerTotal), summerFarm: round(P.labor.summerFarm), summerIrrigate: round(P.labor.summerIrrigate),
    },
    sowCount: P.sowEvents.length,
    sowByYear: P.sowEvents.reduce((m, e) => { const k = String(e.year) + ':' + e.crop; m[k] = (m[k] || 0) + 1; return m; }, {}),
    irrigatedCompleted: Object.keys(P.irrigatedSeen).length,
    irrigatedByCrop: Object.values(P.irrigatedSeen).reduce((m, e) => { m[e.crop] = (m[e.crop] || 0) + 1; return m; }, {}),
    harvests: harvests.map(e => ({year: e.year, crop: e.cropId, irrigated: e.irrigated, fertile: e.fertileBefore, goods: e.goods, amount: round(e.amount)})),
    harvestByYear: byYear,
    harvestTotal: {
      rawGrain: round(sum(harvests, e => e.goods === 'rawGrain')),
      food: round(sum(harvests, e => e.goods !== 'rawGrain')),
      harvests: harvests.length,
    },
    delivered: {
      totalRawGrain: round(P.delivered.totalRawGrain), totalFood: round(P.delivered.totalFood),
      fieldRawGrain: round(P.delivered.fieldRawGrain), fieldFood: round(P.delivered.fieldFood),
      otherRawGrain: round(P.delivered.otherRawGrain), otherFood: round(P.delivered.otherFood),
    },
    consumed: {total: round(P.consumed.total), byReason: Object.fromEntries(Object.entries(P.consumed.byReason).map(([k, v]) => [k, round(v)]))},
    toolWear: {
      total: round(P.toolWear.total),
      farmByAction: Object.fromEntries(Object.entries(P.toolWear.farmByAction).map(([k, v]) => [k, round(v)])),
    },
  };
}

export function runArm(armId) {
  const cfg = ARM_SPECS[armId];
  if (!cfg) throw new Error('unknown arm ' + armId);
  const {api, sim} = bootBase();
  const startObs = api.observe();
  const start = {time: startObs.time, year: startObs.year, season: startObs.season};
  const actions = [];
  const act = (a, why) => {
    const r = api.execute(a);
    actions.push({t: round(sim.gameTime), why, action: a, ok: !!r.ok, error: r.ok ? null : r.error, result: r.ok ? r.result : null});
    return r;
  };
  const spec = {...cfg.spec};
  let planInfo = null;
  if (spec.plan) {
    const plan = channelPlan(startObs, spec.type, {x: spec.x, z: spec.z}, spec.plan.radius, spec.plan.maxChannels);
    spec.channels = plan.channels;
    planInfo = {plannedChannels: plan.channels.length, coveredBeds: plan.covered, directBeds: plan.direct, channelCells: plan.channels.map(c => [c.x, c.z])};
  }
  if (spec.channels === undefined) spec.channels = [];
  let sourceId = null;
  if (spec.type) {
    const r = act({type: 'build', building: spec.type, x: spec.x, z: spec.z, rot: 0}, 'infra-source');
    if (!r.ok) throw new Error('source build failed: ' + r.error);
    sourceId = r.result.buildingId;
    for (const c of spec.channels) {
      const cr = act({type: 'build', building: 'channel', x: c.x, z: c.z, rot: 0}, 'infra-channel');
      if (!cr.ok) actions.push({t: round(sim.gameTime), why: 'infra-channel-failed', action: {building: 'channel', x: c.x, z: c.z}, ok: false, error: cr.error});
    }
    if (spec.upgradeWell) {
      // Legal upgrade requires completed, active well; advance until completion.
      for (let i = 0; i < 30; i++) {
        api.advance(5);
        const o = api.observe();
        const b = o.buildings.find(x => x.id === sourceId);
        if (b?.complete) break;
      }
      const ur = act({type: 'upgradeWell', buildingId: sourceId}, 'upgrade-cistern');
      if (!ur.ok) actions.push({t: round(sim.gameTime), why: 'upgrade-failed', error: ur.error});
    }
  }
  const afterBuildObs = api.observe();
  // Year loop: apply crop/fallow at each spring boundary, then advance exactly one year (360s).
  const yearSummaries = [];
  const startYear = startObs.year;
  for (let i = 0; i < cfg.years; i++) {
    if (cfg.kind === 'rotation') {
      const wanted = cfg.crops[i];
      const fieldId = api.observe().fields[0].id;
      if (wanted === 'fallow') act({type: 'setFallow', buildingId: fieldId, fallow: true}, `year-${startYear + i}-fallow`);
      else {
        act({type: 'setFallow', buildingId: fieldId, fallow: false}, `year-${startYear + i}-unfallow`);
        act({type: 'setFieldCrop', buildingId: fieldId, crop: wanted}, `year-${startYear + i}-crop-${wanted}`);
      }
    }
    const target = startObs.time + 360 * (i + 1);
    while (sim.gameTime < target - 1e-6) {
      const dt = Math.min(90, target - sim.gameTime);
      api.advance(dt);
    }
    const o = api.observe();
    yearSummaries.push({yearIndex: i, ...summarizeObs(o)});
  }
  const endObs = api.observe();
  const prob = probeSummary(sim);
  const woodCost = actions.filter(a => a.ok && a.action?.type === 'build').reduce((n, a) => n + (a.action.building === 'channel' ? 1 : ({well: 2, waterwheel: 5}[a.action.building] || 0)), 0);
  const stoneCost = actions.filter(a => a.ok && (a.action?.type === 'build' || a.action?.type === 'upgradeWell')).reduce((n, a) => n + (a.action.type === 'upgradeWell' ? 4 : ({well: 4, waterwheel: 5}[a.action.building] || 0)), 0);
  return {
    kind: 'agriculture-economy-arm',
    schema: 1,
    arm: armId,
    armKind: cfg.kind,
    fixture: path.relative(path.resolve(import.meta.dirname, '..'), FIXTURE),
    fixtureSha256: crypto.createHash('sha256').update(BASE_RAW).digest('hex'),
    engineSha256: crypto.createHash('sha256').update(fs.readFileSync(path.resolve(import.meta.dirname, '../frosthold-threejs.html'))).digest('hex'),
    spec: {...cfg, spec, planInfo},
    years: cfg.years,
    start,
    startObs: summarizeObs(startObs),
    afterBuildObs: summarizeObs(afterBuildObs),
    actions,
    infraCost: {wood: woodCost, stone: stoneCost, channels: actions.filter(a => a.ok && a.action?.building === 'channel').length},
    yearSummaries,
    endObs: summarizeObs(endObs),
    probe: prob,
  };
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const arg = k => process.argv.slice(2).find(a => a.startsWith('--' + k + '='))?.split('=').slice(1).join('=');
  const arm = arg('arm');
  const out = arg('out');
  if (!arm) throw new Error('use --arm=<id> --out=<file.json>');
  const result = runArm(arm);
  if (out) fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({
    arm: result.arm, start: result.start, end: {time: result.endObs.time, year: result.endObs.year, season: result.endObs.season},
    infra: {cost: result.infraCost, plan: result.spec.planInfo},
    irrigatedCompleted: result.probe.irrigatedCompleted,
    harvestByYear: result.probe.harvestByYear,
    harvestTotal: result.probe.harvestTotal,
    delivered: result.probe.delivered,
    labor: result.probe.labor,
    toolWear: result.probe.toolWear,
    consumed: result.probe.consumed,
    endObs: result.endObs,
  }, null, 2));
}
