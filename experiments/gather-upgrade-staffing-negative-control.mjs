// 升级施工负控：生产工人占用同一 site.workers 数组时，upgradeGather 施工是否会被阻塞/严重延迟。
//
// 场景全部来自同一合法存档 experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json
// （22×22，pop25，seed2027，t3240，石7，目标 34 号普通采集营地 (6,10)，默认岗位 2）。
// 每个条件独立冷启动同一存档，只读观测 camp34 的 upgradeProgress / crew / workers / active / variant。
//
// A empty_immediate：读档后不推进，营地尚无生产班组，立即 upgradeGather。
// B staffed_2：推进到营地有 2 名生产工人并已开始工作，再 upgradeGather，观测 600 秒（验证是永久卡死还是严重延迟）。
// C paused_before_order：推进到 2 名工人，暂停营地（setActive false）后尝试 upgradeGather（看是否合法）。
// D release_partial_1：2 名工人时 setStaff limit=1（释放 1 人，留 1 人），再 upgradeGather。
// E release_all_0：2 名工人时 setStaff limit=0（释放全部），再 upgradeGather。
// F recover_after_120：2 名工人先升级并卡住 120 秒，再 setStaff limit=0（释放全部），观察是否恢复推进。
//
// 用法：node experiments/gather-upgrade-staffing-negative-control.mjs [--json=out.json]
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';

const args = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => {
  const i = a.indexOf('=');
  return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const savePath = 'experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json';
const seed = 2027, campId = 34;
const raw = fs.readFileSync(savePath, 'utf8');
const round = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;

function boot(){ return bootGame(seed, {nativeRaw: raw}); }
function campOf(sim){ return sim.buildings.find(b => b.id === campId); }
function snap(api, sim, label){
  const b = campOf(sim), o = api.observe().buildings.find(x => x.id === campId);
  return {
    label, time: round(api.observe().time), season: api.observe().season,
    progress: round(b.upgradeProgress ?? -1, 4), variant: b.variant || null,
    active: b.active !== false, crew: o?.crew ?? null, status: o?.status ?? null,
    siteWorkers: Array.isArray(b.workers) ? b.workers.length : null,
    siteWorkerIds: Array.isArray(b.workers) ? b.workers.map(w => w.id ?? null) : null,
    freeWorkers: (b.workers || []).filter(w => w.state === 'idle').length,
    workState: o?.work ?? null,
    stone: round(api.observe().resources?.stone ?? NaN, 2),
  };
}
function advanceUntil(api, seconds, stop){
  const end = api.observe().time + seconds;
  const samples = [];
  while(api.observe().time < end - 1e-6){
    const r = api.execute({type:'advance', seconds:1});
    if(!r?.ok) throw new Error('advance failed: ' + JSON.stringify(r));
    if(stop && stop()) break;
  }
  return samples;
}
function waitForStaff(api, sim, minCrew = 2){
  for(let i = 0; i < 30; i++){
    const o = api.observe().buildings.find(x => x.id === campId);
    if((o?.crew ?? 0) >= minCrew && (campOf(sim).workers || []).length >= minCrew) return true;
    api.execute({type:'advance', seconds:1});
  }
  return false;
}
function runCase(name, build){
  const {api, sim} = boot();
  const ctx = {api, sim, notes: []};
  const res = build(ctx);
  return res;
}

const cases = [];

// A 空营地立即升级
cases.push(runCase('empty_immediate', ({api, sim}) => {
  const before = snap(api, sim, 'before_order');
  const order = api.execute({type:'upgradeGather', buildingId: campId});
  const ordered = snap(api, sim, 'ordered');
  let completedAt = null;
  for(let i = 0; i < 180; i++){
    api.execute({type:'advance', seconds:1});
    const b = campOf(sim);
    if(b.variant === 'sortingShelf'){ completedAt = round(api.observe().time); break; }
  }
  return {case:'empty_immediate', before, order, ordered, completedAt, end: snap(api, sim, 'end'), stone: round(api.observe().resources?.stone ?? NaN,2)};
}));

// B 已派满 2 名工人后升级
cases.push(runCase('staffed_2', ({api, sim}) => {
  const staffReady = waitForStaff(api, sim, 2);
  const before = snap(api, sim, 'before_order');
  const order = api.execute({type:'upgradeGather', buildingId: campId});
  const ordered = snap(api, sim, 'ordered');
  const timeline = [];
  let completedAt = null;
  for(let i = 1; i <= 600; i++){
    api.execute({type:'advance', seconds:1});
    if([1,2,3,5,10,20,30,60,120,300,600].includes(i)) timeline.push(snap(api, sim, 't+' + i));
    const b = campOf(sim);
    if(b.variant === 'sortingShelf'){ completedAt = round(api.observe().time); break; }
  }
  return {case:'staffed_2', staffReady, before, order, ordered, timeline, completedAt, end: snap(api, sim, 'end')};
}));

// C 暂停营地后尝试升级
cases.push(runCase('paused_before_order', ({api, sim}) => {
  waitForStaff(api, sim, 2);
  const pause = api.execute({type:'setActive', buildingId: campId, active: false});
  const before = snap(api, sim, 'paused');
  const order = api.execute({type:'upgradeGather', buildingId: campId});
  api.execute({type:'advance', seconds:10});
  return {case:'paused_before_order', pause, before, order, end: snap(api, sim, 'after10')};
}));

// D 释放部分工人（留 1 岗）后升级
cases.push(runCase('release_partial_1', ({api, sim}) => {
  waitForStaff(api, sim, 2);
  const staff = api.execute({type:'setStaff', buildingId: campId, limit: 1});
  api.execute({type:'advance', seconds:1});
  const before = snap(api, sim, 'staff1');
  const order = api.execute({type:'upgradeGather', buildingId: campId});
  const ordered = snap(api, sim, 'ordered');
  const timeline = [];
  let completedAt = null;
  for(let i = 1; i <= 180; i++){
    api.execute({type:'advance', seconds:1});
    if([1,5,10,30,60,120,180].includes(i)) timeline.push(snap(api, sim, 't+' + i));
    const b = campOf(sim);
    if(b.variant === 'sortingShelf'){ completedAt = round(api.observe().time); break; }
  }
  return {case:'release_partial_1', staff, before, order, ordered, timeline, completedAt, end: snap(api, sim, 'end')};
}));

// E 释放全部工人（0 岗）后升级
cases.push(runCase('release_all_0', ({api, sim}) => {
  waitForStaff(api, sim, 2);
  const staff = api.execute({type:'setStaff', buildingId: campId, limit: 0});
  api.execute({type:'advance', seconds:1});
  const before = snap(api, sim, 'staff0');
  const order = api.execute({type:'upgradeGather', buildingId: campId});
  const ordered = snap(api, sim, 'ordered');
  const timeline = [];
  let completedAt = null;
  for(let i = 1; i <= 180; i++){
    api.execute({type:'advance', seconds:1});
    if([1,5,10,30,60,120,180].includes(i)) timeline.push(snap(api, sim, 't+' + i));
    const b = campOf(sim);
    if(b.variant === 'sortingShelf'){ completedAt = round(api.observe().time); break; }
  }
  return {case:'release_all_0', staff, before, order, ordered, timeline, completedAt, end: snap(api, sim, 'end')};
}));

// F 卡住 120 秒后释放全部工人，验证因果是否可恢复
cases.push(runCase('recover_after_120', ({api, sim}) => {
  waitForStaff(api, sim, 2);
  const order = api.execute({type:'upgradeGather', buildingId: campId});
  api.execute({type:'advance', seconds:120});
  const stuck = snap(api, sim, 'stuck_120');
  const staff = api.execute({type:'setStaff', buildingId: campId, limit: 0});
  api.execute({type:'advance', seconds:1});
  const released = snap(api, sim, 'released_all');
  let completedAt = null;
  for(let i = 1; i <= 180; i++){
    api.execute({type:'advance', seconds:1});
    const b = campOf(sim);
    if(b.variant === 'sortingShelf'){ completedAt = round(api.observe().time); break; }
  }
  return {case:'recover_after_120', order, stuck, staff, released, completedAt, end: snap(api, sim, 'end')};
}));

for(const c of cases){
  console.log('\n==', c.case);
  console.log(JSON.stringify({order:c.order, before:c.before, completedAt:c.completedAt, end:c.end, timeline:c.timeline?.slice(0,5)}, null, 2));
}
const out = {meta:{save:savePath, seed, campId, generatedAt:new Date().toISOString()}, cases};
if(args.json){ fs.writeFileSync(args.json, JSON.stringify(out, null, 2)); console.log('wrote', args.json); }
