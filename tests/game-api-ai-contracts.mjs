// 路线 A：AI 试玩依赖的公共 GameAPI 契约（去重字段、revision、挑战账本、清障队列、动作目录、道路、诊断）。
// 关注数据完整性、动作合法性、状态一致性与规模复杂度，不锁死 JSON 字节数。
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import { bootGame } from '../experiments/game-api.mjs';
import { makeLaborLedger } from '../experiments/labor-ledger.mjs';

// Strict-frontier tests start with zero stock and only the hall blueprint.
// Cases that need an existing industry building seed a completed fixture explicitly.
function seedBuilding(sim, type) {
  for (const t of sim.grid) {
    if (!t || t.type === 'water' || t.build) continue;
    const x = Math.round(t.wx), z = Math.round(t.wz);
    if (!sim.canPlace(type, x, z, 0)) continue;
    sim.seedBuild(type, x, z);
    if (type === 'plot' && typeof sim.rebuildPlots === 'function') sim.rebuildPlots();
    return sim.buildings.at(-1);
  }
  throw new Error('no fixture site for ' + type);
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const plotsOf = raw => raw.buildings.filter(b => b.type === 'plot');

test('AC1 农田顶层去重：每格只出现一次，规模增长近似线性', () => {
  const { api, sim } = bootGame(11, { challenge: true });
  if (!sim.buildings.some(b => b.type === 'plot')) {
    for (let z = 1; z <= 3; z++) for (let x = -5; x < -2; x++) sim.seedBuild('plot', x, z);
    sim.rebuildPlots();
  }
  sim.resources.wood = 500; sim.resources.stone = 500;
  const raw0 = api.observe();
  assert.ok(Array.isArray(raw0.fields) && raw0.fields.length >= 1, 'observe 应有顶层 fields');
  assert.ok(!JSON.stringify(raw0.buildings).includes('fieldCells'), '建筑摘要不应重复 fieldCells');
  for (const b of plotsOf(raw0)) {
    assert.equal(typeof b.fieldId, 'number');
    assert.equal(typeof b.sown, 'number');
    assert.equal(b.fieldCells, undefined);
  }
  const n0 = plotsOf(raw0).length;
  assert.equal(raw0.fields.reduce((n, f) => n + f.cells.length, 0), n0, '初始田格恰好列出一次');
  const bytes0 = JSON.stringify(raw0).length;
  const cells = api.sites('plot', 30).map(([x, z]) => ({ x, z }));
  assert.equal(api.execute({ type: 'buildArea', building: 'plot', cells, rot: 0 }).ok, true);
  const raw = api.observe();
  const n = plotsOf(raw).length;
  assert.ok(n >= n0 + 25);
  const listed = raw.fields.flatMap(f => f.cells);
  assert.equal(listed.length, n, 'fields 应覆盖全部已建耕地且不重复');
  assert.equal(new Set(listed.map(c => c.x + ',' + c.z)).size, n);
  const growth = JSON.stringify(raw).length / bytes0;
  const cellGrowth = n / n0;
  assert.ok(growth < cellGrowth * 1.3, `规模增长应近似线性（${growth.toFixed(2)}x vs 田格 ${cellGrowth.toFixed(2)}x）`);
});

test('AC2 revision 同状态稳定、动作后变化、拒绝零副作用、重载一致', () => {
  const { api, sim } = bootGame(11, { challenge: true });
  sim.resources.wood = 500; sim.resources.stone = 500;
  const o1 = api.observe(), o2 = api.observe();
  assert.equal(o1.revision, o2.revision);
  assert.equal(api.revision(), o1.revision);
  assert.equal(api.legalActions({ sites: false }).revision, o1.revision);
  const freshSave = api.snapshot().raw;
  if (freshSave) {
    const reloaded = bootGame(11, { challenge: true, nativeRaw: freshSave });
    assert.equal(reloaded.api.observe().revision, o1.revision, '同存档重载 revision 应一致');
  }
  const bad = api.execute({ type: 'build', building: 'definitely_not_a_building' });
  assert.equal(bad.ok, false);
  assert.equal(api.observe().revision, o1.revision, '被拒绝动作不得改变 revision');
  const site = api.sites('house', 1)[0];
  assert.equal(api.execute({ type: 'build', building: 'house', x: site[0], z: site[1], rot: 0 }).ok, true);
  const r1 = api.observe().revision;
  assert.notEqual(r1, o1.revision, '合法建造后 revision 必须变化');
  assert.equal(api.legalActions({ sites: false }).revision, r1);
  assert.equal(api.advance(1).ok, true);
  const r2 = api.observe().revision;
  assert.notEqual(r2, r1, '推进时间后 revision 必须变化');

  const managed=bootGame(11,{challenge:true}), a=managed.api;
  seedBuilding(managed.sim,'plot'); seedBuilding(managed.sim,'lumber');
  const start=a.observe(), farm=start.buildings.find(b=>b.type==='plot'), lumber=start.buildings.find(b=>b.type==='lumber');
  assert.ok(farm&&lumber,'challenge fixture must have existing plot and forestry building');
  for(const action of [
    ...[0,10.125,'auto'].map(value=>({type:'setStopAt',buildingId:lumber.id,value})),
    {type:'setFieldCrop',buildingId:farm.id,crop:'beans'},
    {type:'setFallow',buildingId:farm.id,fallow:true},
    ...['cut','plant'].map(key=>({type:'setForestOption',buildingId:lumber.id,key,enabled:false})),
    {type:'setForestSpecies',buildingId:lumber.id,species:'pine'},
  ]){
    const before=a.revision();
    assert.ok(a.execute(action).ok,JSON.stringify(action));
    const after=a.revision();
    assert.notEqual(after,before,JSON.stringify(action));
    assert.equal(a.observe().time,start.time,'management action must not advance time');
    assert.equal(a.legalActions({sites:false}).revision,after);
    assert.ok(a.execute(action).ok);
    assert.equal(a.revision(),after,'repeated setting should be stable');
  }
  const final=a.revision();
  assert.equal(a.execute({type:'setStopAt',buildingId:lumber.id,value:-1}).ok,false);
  assert.equal(a.revision(),final);
  assert.ok(managed.sim.save());
  const managedReload=bootGame(11,{challenge:true,nativeRaw:managed.sim.savedRaw});
  assert.equal(managedReload.api.revision(),final,'managed revision must survive native reload');
});

test('AC3 挑战账本完整：年度历史、目标与奖励进度、旧字段兼容', () => {
  const { api } = bootGame(11, { challenge: true });
  const o = api.observe();
  const c = o.challenge, cur = api.challenge.current();
  assert.deepEqual(c, cur, 'observe.challenge 应与 challenge.current() 一致');
  for (const k of ['startYear', 'years', 'result', 'stable', 'durationYears', 'year', 'season', 'annual', 'history', 'bonus', 'goals', 'summary']) assert.ok(k in c, '缺 challenge.' + k);
  for (const k of ['minPop', 'dry', 'cold', 'raw', 'water', 'forest', 'tools', 'bread']) assert.ok(k in c.annual, '年度账本缺 ' + k);
  assert.equal(c.bonus.pop20.target, 20);
  assert.equal(c.bonus.tools6.target, 6);
  assert.equal(c.bonus.water16.target, 16);
  assert.equal(typeof c.bonus.pop20.current, 'number');
  assert.equal(typeof c.bonus.tools6.met, 'boolean');
  assert.equal(c.goals.length, 2);
  assert.ok(c.goals.every(g => typeof g.met === 'boolean'));
  assert.equal(api.advance(360).ok, true);
  const o2 = api.observe();
  assert.ok(o2.challenge.history.length >= 1, '一年后应出现年度账本');
  const row = o2.challenge.history[0];
  assert.equal(row.year, 1);
  assert.equal(typeof row.pop, 'number');
  assert.equal(typeof row.raw, 'number');
  assert.equal(typeof row.forest, 'number');
  assert.equal(o2.challenge.year, 2);
  assert.equal(o2.challenge.years, 1);
});

// Construct mixed and pure-sapling cells through actual normal foresters, not
// a synthetic inventory, direct production callback or manually-set tree state.
function matureClearingQuoteContract(){
 const ledger=makeLaborLedger(),h=bootGame(11,{tutorial:false,ledger}),{api,sim,snapshot}=h;
 // clearingSites is a distance-ranked, capped public catalog. Put the fixture
 // near that catalog rather than at the first row-major site on the map edge.
 const [x,z]=api.sites('lumber',1)[0];sim.seedBuild('lumber',x,z);
 const lumber=sim.buildings.at(-1);assert.equal(lumber.type,'lumber');
 assert.ok(api.execute({type:'setPriority',buildingId:lumber.id,priority:3}).ok);
 function cellClasses(){const by=new Map();for(const r of sim.treeRecords){const sap=sim.saplingIds.has(r.id),live=!sim.removedTrees.has(r.id);if(!sap&&!live)continue;const t=sim.grid[r.cell];if(!t||t.build||t.road||t.roadSite||t.type==='rock'||t.type==='water')continue;let c=by.get(r.cell);if(!c){c={t,ids:[],mature:0,saplings:0};by.set(r.cell,c);}c.ids.push(r.id);c.mature+=Number(live&&!sap);c.saplings+=Number(sap);}
  const listed=new Set(api.clearingSites('fell',64).map(p=>p.x+','+p.z));const cells=[...by.values()].filter(p=>listed.has(p.t.x+','+p.t.z));return [cells.find(c=>c.mature>0&&c.saplings===0),cells.find(c=>c.mature===0&&c.saplings>0),cells.find(c=>c.mature>0&&c.saplings>0)];}
 let cases;for(let s=0;s<90;s++){assert.ok(api.advance(1).ok);cases=cellClasses();if(cases.every(Boolean))break;}
 assert.ok(cases?.every(Boolean),'real foresters must create both mixed and all-sapling cells');
 assert.ok(api.execute({type:'setActive',buildingId:lumber.id,active:false}).ok);
 const coords=cases.map(({t})=>({x:t.x,z:t.z})),key=t=>t.x+','+t.z,expected=new Map(cases.map(c=>[key(c.t),c.mature*sim.CLEAR_TREE_WOOD]));
 const listed=api.clearingSites('fell',64);for(const c of cases){assert.equal(sim.clearingQuote([c.t],'fell').wood,expected.get(key(c.t)));assert.equal(listed.find(t=>key(t)===key(c.t)).wood,expected.get(key(c.t)),'candidate quote must count only mature trees');}
 const sum=[...expected.values()].reduce((a,b)=>a+b,0);
 assert.equal(sim.clearingQuote(cases.map(c=>c.t),'fell').wood,sum);
 const order={type:'clearCells',tool:'fell',cells:[...coords,coords[2]]};const r=api.execute(order);assert.ok(r.ok);assert.equal(r.result.queued,3,'zero-wood sapling cell still queued; repeat coord deduped');
 for(const c of cases){assert.equal(r.result.cells.find(q=>key(q)===key(c.t)).wood,expected.get(key(c.t)),'receipt quote');assert.equal(api.observe().clearing.find(q=>key(q)===key(c.t)).wood,expected.get(key(c.t)),'pending task quote');}
 const negative=()=>{const before=snapshot.capture();assert.equal(api.execute(order).ok,false);const compare=snapshot.compare(before,snapshot.capture());assert.ok(compare.ok&&compare.equal,'duplicate must leave game state unchanged');};
 negative();for(let i=0;i<180;i++){assert.ok(api.advance(.5).ok);if(!sim.excavations.length&&!sim.groundLots.some(l=>l.source==='clearing'&&l.kind==='wood'))break;}
 assert.equal(sim.excavations.length,0);assert.ok(cases.every(c=>c.ids.every(id=>sim.removedTrees.has(id)&&!sim.saplingIds.has(id))));
 negative();const report=ledger.result(),drops=report.events.filter(e=>e.type==='drop'&&e.role==='clearing'&&e.kind==='wood'),delivered=report.events.filter(e=>e.type==='delivery'&&e.source==='clearing').reduce((n,e)=>n+(e.deliveryDelta?.wood||0),0);
 assert.ok(drops.every(e=>e.amount===sim.CLEAR_TREE_WOOD));assert.equal(drops.reduce((n,e)=>n+e.amount,0),sum,'live resource source yields only mature wood');assert.equal(delivered,sum,'actual clearing wood deposited once');
}
test('AC4 清障队列可见且不会重复派单', () => {
  const { api } = bootGame(11, { challenge: true });
  const sites = api.clearingSites('quarry', 4);
  assert.ok(sites.length >= 2);
  const before = api.observe();
  assert.ok(Array.isArray(before.clearing));
  const pick = sites.slice(0, 2).map(s => ({ x: s[0] ?? s.x, z: s[1] ?? s.z }));
  const r = api.execute({ type: 'clearCells', tool: 'quarry', cells: pick });
  assert.equal(r.ok, true);
  const o = api.observe();
  assert.equal(o.clearing.length, 2);
  for (const q of o.clearing) {
    assert.equal(q.kind, 'quarry');
    assert.equal(q.target, 'rock');
    assert.equal(typeof q.progress, 'number');
    assert.equal(typeof q.workTime, 'number');
    assert.ok(q.worker === null || typeof q.worker === 'object');
  }
  const queued = new Set(o.clearing.map(q => q.x + ',' + q.z));
  const again = api.clearingSites('quarry', 10);
  for (const s of again) assert.ok(!queued.has((s[0] ?? s.x) + ',' + (s[1] ?? s.z)), '已排队格不应再次被推荐');
  assert.equal(api.advance(10).ok, true);
  const o2 = api.observe();
  assert.ok(o2.clearing.length === 0 || o2.clearing.some(q => q.workTime > 0 || q.progress > 0 || q.worker), '推进后清障应有施工/派工进展');
  assert.equal(api.advance(40).ok, true);
  assert.equal(api.observe().clearing.length, 0, '清障完工后应从队列移除');
  assert.ok(api.observe().resources.stone > before.resources.stone, '清障产出的石料应入库');
  matureClearingQuoteContract();
  const la = api.legalActions({ sites: false }).actions;
  for (const tool of ['quarry', 'fell', 'clearLand']) {
    const d = la.find(a => a.type === 'clearCells' && a.tool === tool);
    assert.ok(d, '动作目录缺 clearCells ' + tool);
    assert.equal(typeof d.available, 'number');
    assert.equal(d.allowed, d.reasons.length === 0);
  }
});

test('AC5 合法动作目录包含 buildArea / clearCells / planRoad / cancelRoad 且格式统一', () => {
  const { api, sim } = bootGame(11, { challenge: true });
  sim.resources.wood = 500; sim.resources.stone = 500;
  const la = api.legalActions({ sites: false });
  const check = a => { assert.equal(typeof a.allowed, 'boolean'); assert.ok(Array.isArray(a.reasons)); assert.equal(a.allowed, a.reasons.length === 0, a.type + ' allowed/reasons 不一致'); };
  la.actions.forEach(check);
  const ba = la.actions.find(a => a.type === 'buildArea');
  assert.ok(ba && ba.maxCells > 0 && Array.isArray(ba.buildings));
  assert.ok(ba.buildings.includes('plot'));
  const pr = la.actions.find(a => a.type === 'planRoad');
  assert.equal(pr && pr.woodPerTile, sim.roadPriceWood(false));
  assert.equal(pr && pr.bridgeWood, sim.roadPriceWood(true));
  const r0 = api.observe().revision;
  const badRoad = api.execute({ type: 'planRoad', cells: [{ x: -1, z: -1 }] });
  assert.equal(badRoad.ok, false);
  assert.equal(api.observe().revision, r0, '非法道路动作必须零副作用');
  const badClear = api.execute({ type: 'clearCells', tool: 'nope', cells: [{ x: 1, z: 1 }] });
  assert.equal(badClear.ok, false);
  assert.equal(api.observe().revision, r0);
});

test('AC6 道路：查询路径、规划扣料、取消退料与队列一致', () => {
  const { api, sim } = bootGame(11, { challenge: true });
  sim.resources.wood = 500;
  let q = null;
  for (let z = 0; z < 30 && !q; z++) for (let x = 0; x < 30; x++) {
    const r = api.roadPath({ x, z }, { x: x + 2, z });
    if (r.ok && r.fresh.length > 0 && r.wood <= 8) { q = { from: { x, z }, to: { x: x + 2, z }, r }; break; }
  }
  assert.ok(q, '应能找到一个可铺路的短路径');
  const wood0 = api.observe().resources.wood;
  const r0 = api.observe().revision;
  const plan = api.execute({ type: 'planRoad', from: q.from, to: q.to });
  assert.equal(plan.ok, true, plan.error);
  assert.equal(plan.result.wood, q.r.wood);
  const o = api.observe();
  assert.equal(o.resources.wood, wood0 - q.r.wood, '铺路应按报价扣木材');
  assert.equal(o.roads.jobs.length, q.r.fresh.length);
  assert.ok(o.roads.pendingSites >= q.r.fresh.length);
  assert.notEqual(o.revision, r0);
  const la = api.legalActions({ sites: false });
  assert.equal(la.actions.filter(a => a.type === 'cancelRoad').length, q.r.fresh.length);
  const job = o.roads.jobs[0];
  const cancel = api.execute({ type: 'cancelRoad', x: job.x, z: job.z });
  assert.equal(cancel.ok, true, cancel.error);
  const o2 = api.observe();
  assert.equal(o2.resources.wood, o.resources.wood + job.cost, '取消应退还道路木材');
  assert.equal(o2.roads.jobs.length, q.r.fresh.length - 1);
  assert.equal(api.execute({ type: 'cancelRoad', x: job.x, z: job.z }).ok, false, '重复取消应失败');
  assert.equal(api.observe().revision, o2.revision, '失败取消不得改状态');
});

test('AC7 诊断信息与 tutorial.advice 一致并进入 explain issues', () => {
  const { api } = bootGame(11, { challenge: true });
  const check = () => {
    const o = api.observe();
    const adv = o.diagnostics && o.diagnostics.advice;
    assert.ok(adv && typeof adv.title === 'string' && typeof adv.note === 'string' && ['ok', 'warn', 'danger'].includes(adv.level));
    const direct = api.tutorial.advice();
    assert.deepEqual(adv, direct, 'observe.diagnostics.advice 应复用 tutorial.advice');
    const ex = api.explain().issues.find(i => i.code === 'advice_' + adv.level);
    assert.ok(ex, 'explain issues 应包含当前建议');
    assert.ok(ex.severity === (adv.level === 'danger' ? 'high' : adv.level === 'warn' ? 'warning' : 'info'));
    assert.ok(ex.text.includes(adv.title) && ex.text.includes(adv.note));
  };
  check();
  assert.equal(api.advance(120).ok, true);
  check();
  // Standalone short seasonal fixtures. No strategy/policy change: the existing
  // build decision stays first; diagnostics are separately attributed.
  const patch=`let __adviceCalls=0;const __originalAdvice=buildSeqAdvice;
   buildSeqAdvice=(...args)=>{__adviceCalls++;return __originalAdvice(...args);};
   globalThis.__experimentProbe={count:()=>__adviceCalls,buildSeqAdvice,dropGoods};`;
  for(const [season,food,firewood,diagnosticTitle] of [[0,0,0,null],[1,0,40,'断粮了'],[2,50,40,'有粮等人搬'],[3,50,0,'过冬还缺柴']]){
   const h=bootGame(11,{tutorial:false,historicalFrontierFixture:true,experimentPatch:patch}),{sim,api}=h,p=sim.experimentProbe;
   sim.setSeasonForWorkTest(season);sim.resources.food=food;sim.resources.firewood=firewood;sim.resources.wood=30;
   sim.resources.foodTypes={grain:food,bread:0,protein:0,vegetable:0,fruit:0};
   if(season===2){
    const [x,z,r]=api.sites('gather',1)[0];sim.seedBuild('gather',x,z,r);
    const b=sim.buildings.at(-1);sim.setTimeForWorkTest(30);
    p.dropGoods(sim.villagers[0],b,'food',3,0,false,true,'vegetable');sim.groundLots.at(-1).since-=20;
   }
   const decision=p.buildSeqAdvice(),before=p.count(),snap=h.snapshot.capture(),adv=api.tutorial.advice();
   assert.equal(p.count()-before,1,'one decision calculation per public advice call');
   assert.equal(adv.source,'decision');assert.equal(adv.building,decision.type);
   assert.equal(adv.action?.type,decision.action?.type);assert.equal(adv.feasible,Boolean(adv.action));
   assert.ok(adv.id,'decision has stable identity');
   assert.match(adv.title,/劈柴场/);
   if(diagnosticTitle){assert.equal(adv.diagnostic?.title,diagnosticTitle);assert.ok(adv.note.includes(decision.reason));}
   assert.ok(h.snapshot.compare(snap,h.snapshot.capture()).equal);
   assert.deepEqual(api.observe().diagnostics.advice,adv);
  }
  for(const [season,constructing,id] of [[0,false,'wait-sowing'],[1,true,'wait-construction']]){
   const {sim,api}=bootGame(11,{tutorial:false,historicalFrontierFixture:true});
   sim.setSeasonForWorkTest(season);sim.resources.food=0;sim.resources.wood=40;sim.resources.firewood=30;
   sim.resources.foodTypes={grain:0,bread:0,vegetable:0,protein:0,fruit:0};
   const [x,z,r]=api.sites('woodcutter',1)[0];
   if(constructing){assert.ok(api.execute({type:'build',building:'woodcutter',x,z,rot:r}).ok)}
   else sim.seedBuild('woodcutter',x,z,r);
   const a=api.tutorial.advice();assert.equal(a.id,id);assert.equal(a.phase,'wait');
   assert.equal(a.action,null);assert.equal(a.feasible,false);assert.ok(a.blockedReason);
  }
});

test('AC8 optional legal action scope returns exact subset and skips unrelated dispatch', () => {
  const {api,sim,snapshot}=bootGame(11,{challenge:true});
  // Complete building fixtures add both upgrade and management descriptors without running the calendar.
  for(const type of ['house','granary','lumber'])if(!sim.buildings.some(b=>b.type===type))seedBuilding(sim,type);
  const before=snapshot.capture();
  const opts={sites:true,siteLimit:2};
  const baseline=api.legalActions(opts),types=[...new Set(baseline.actions.map(a=>a.type))];
  assert.ok(types.includes('upgradeHouse')&&types.includes('upgradeGranary')&&types.includes('setForestOption'));
  for(const scope of [...types.map(t=>[t]),['build','setStaff','advance'],['buildArea','coverFrost'],['advance','advance'],[],['nonexistentAction']]) {
    const expected={...baseline,actions:baseline.actions.filter(a=>scope.includes(a.type))};
    assert.equal(JSON.stringify(api.legalActions({...opts,types:scope})),JSON.stringify(expected),scope.join(','));
  }
  assert.equal(JSON.stringify(api.legalActions({...opts,types:null})),JSON.stringify(baseline));
  const all=sim.measureLegalQuery(opts),build=sim.measureLegalQuery({...opts,types:['build']}),advance=sim.measureLegalQuery({...opts,types:['advance']}),area=sim.measureLegalQuery({...opts,types:['buildArea']});
  assert.ok(all.calls.site>0&&all.calls.management>0&&all.calls.clear===3&&all.calls.frost===1);
  assert.deepEqual({...build.calls},{site:all.calls.site,clear:0,management:0,frost:0});
  assert.deepEqual({...advance.calls},{site:0,clear:0,management:0,frost:0});
  assert.ok(area.calls.site>0&&area.calls.site<all.calls.site&&area.calls.management===0);
  assert.equal(JSON.stringify(build.result.actions),JSON.stringify(all.result.actions.filter(a=>a.type==='build')));
  // Warm-query measurements are informative only; exact call counts are the regression gate.
  const timing={};for(const [key,query] of [['all',opts],['build',{...opts,types:['build']}],['advance',{...opts,types:['advance']}]] ){
    const ms=[];for(let i=0;i<7;i++)ms.push(sim.measureLegalQuery(query).elapsedMs);timing[key]=ms.sort((a,b)=>a-b)[3];
  }
  assert.ok(snapshot.compare(before,snapshot.capture()).equal,'queries must not change the simulation snapshot');
  console.log('LEGAL QUERY RECEIPT '+JSON.stringify({all:all.calls,build:build.calls,advance:advance.calls,area:area.calls,rows:[all.result.actions.length,build.result.actions.length,advance.result.actions.length],warmMedianMs:timing}));
});

test('AC9 natural growth projection agrees with real tick and preserves independent admission and family gates', () => {
  // Controlled fixtures use the real world, stock ledger and simulation ticks; not a natural-play strategy.
  const run=({name,house=true,food=100,health=85,ripe=false,mode='growth',family=false,timer=.01,code,text,expectedPop=0,expectedTimer=8})=>{
    const {api,sim,snapshot}=bootGame(11,{tutorial:false,variantPatch:s=>{s.policies.immigration.mode=mode}});
    const hall=sim.buildings.find(b=>b.type==='hall');hall.progress=1;hall.materialsRequired=0;hall.materialsDelivered=sim.buildingDefs.hall.cost.wood||0;hall.active=true;
    if(house)seedBuilding(sim,'house');
    if(ripe){for(let z=1;z<=3;z++)for(let x=-5;x<-2;x++)sim.seedBuild('plot',x,z);sim.rebuildPlots();}
    sim.resources.food=food;sim.resources.health=health;
    if(ripe){sim.setSeasonForWorkTest(2);for(const b of sim.buildings.filter(b=>b.type==='plot')){sim.sowBed(b,0);b.sown[0].heat=sim.cropDefinitions[b.sown[0].id].maturity;}}
    if(family)sim.p2.people.setEnabled(true);
    const setup=JSON.parse(JSON.stringify(snapshot.capture()));setup.state.popTimer=timer;
    assert.ok(snapshot.restore(setup).ok,'restore exact timer fixture');
    const before=snapshot.capture(),o=api.observe();assert.equal(before.state.popTimer,timer);
    if(code){assert.equal(o.population.growthBlock.code,code,name);if(text)assert.match(o.population.growthBlock.text,text);}
    assert.ok(api.advance(.05).ok);
    const after=snapshot.capture(),delta=after.state.population-before.state.population;
    assert.equal(delta,expectedPop,name+' population');assert.ok(Math.abs(after.state.popTimer-expectedTimer)<1e-8,name+' popTimer '+after.state.popTimer);
    const foodSpent=before.state.resources.food-after.state.resources.food;
    assert.ok(Math.abs(foodSpent-(before.state.population*.05*(1.6/90)+delta*10))<1e-7,name+' exact food ledger '+foodSpent);
    if(delta){assert.ok(Math.abs(after.runtime.villagers.at(-1).readyAt-(after.state.gameTime+30))<1e-7,'newcomer gets existing settlement delay');}
    const normalized=JSON.parse(JSON.stringify(after));delete normalized.state.world.id;
    console.log('GROWTH RECEIPT '+JSON.stringify({name,pop:[before.state.population,after.state.population],foodSpent,timer:[timer,after.state.popTimer],block:o.population.growthBlock,digest:createHash('sha256').update(JSON.stringify(normalized)).digest('hex')}));
  };
  run({name:'housing-first',house:false,food:10,health:40,code:'housing'});
  run({name:'cash-minimum',food:19,health:40,code:'food',text:/存粮不足/});
  run({name:'forecast-before-health',food:30,health:40,code:'food',text:/撑不到下茬|预计收成到账仍不足/});
  run({name:'health',health:40,code:'health',text:/健康不足/});
  run({name:'ready-countdown',timer:10,code:'ready',expectedTimer:9.95});
  run({name:'admitted',code:'ready',expectedPop:1,expectedTimer:20});
  // Forecast is safe after subtracting 10 food, but the admission transaction still requires a 12-food reserve.
  run({name:'final-cash-reserve',food:22,ripe:true,code:'ready'});
  run({name:'immigration-mode-off',mode:'off',code:'ready'});
  run({name:'family-gate',family:true,expectedTimer:.01});
});

test('AC10 direct build uses a witnessed legal anchor and preserves precise rejected-build priority', () => {
  const action=(building,x,z,rot=0)=>({type:'build',building,x,z,rot});
  const fund=sim=>{sim.resources.wood=500;sim.resources.stone=500;};
  // Cold API cache. Enumerate from the actual world without calling siteCount/sites.
  for(const [w,h] of [[22,22],[23,20],[20,23]]){
    const {api,sim}=bootGame(37,{searchSuffix:`&w=${w}&h=${h}`});
    fund(sim);assert.equal(sim.grid.length,w*h);
    const legal=sim.grid.flatMap(t=>t.type==='water'||t.build?[]:[0,1,2,3]
      .map(rot=>action('mine',Math.round(t.wx),Math.round(t.wz),rot)))
      .filter(a=>sim.canPlace(a.building,a.x,a.z,a.rot));
    assert.ok(legal.length>4,'real map exposes more than one permitted anchor');
    // Verify a nonzero rotation can witness membership too, even when the scan
    // would return a different rotation for the same coordinate.
    const selected=legal.find(a=>a.rot===3);
    assert.ok(selected);
    let evaluations=0;const rule=sim.p2.placeRules.mine;
    sim.p2.placeRules.mine=(...args)=>{evaluations++;return rule(...args);};
    try{
      const built=api.execute(selected);
      assert.equal(built.ok,true,JSON.stringify(built));
      assert.equal(evaluations,2,'one point precheck + authoritative placement, not an all-map catalog');
      assert.deepEqual({...built.result},{buildingId:sim.buildings.at(-1).id,building:'mine',x:selected.x,z:selected.z,rot:3});
    } finally {sim.p2.placeRules.mine=rule;}
  }
  const reject=(s,a,code,error)=>{
    const before=s.snapshot.capture(),reply=s.api.execute(a);
    assert.deepEqual({...reply},{ok:false,code,error});
    assert.ok(s.snapshot.compare(before,s.snapshot.capture()).equal,code+' preserves complete simulation state');
  };
  const s=bootGame(37);fund(s.sim);
  reject(s,action('house',999,999),'blocked','超出地图边界');
  reject(s,action('school',999,999),'disabled','学校是实验功能，当前默认关闭');
  reject(s,{...action('granary',999,999),variant:'raised'},'blocked','该变体只能通过原地升级获得');
  // A funded but disabled school on a map with no eligible cells is still
  // no_legal_site, and shortage wins if both constraints apply.
  for(const t of s.sim.grid)t.type='water';
  reject(s,action('school',0,0),'no_legal_site','地图上没有合法选址');
  s.sim.resources.wood=0;s.sim.resources.stone=0;
  reject(s,action('school',0,0),'shortage',s.sim.buildingShortage(s.sim.buildingDefs.school.cost));
});

test('AC11 shared people gate admits dorm construction only when enabled and preserves existing buildings', () => {
  const root=bootGame(37),{api,sim,snapshot}=root;
  sim.resources.wood=500;sim.resources.stone=500;
  const row=s=>s.api.legalActions({types:['build'],sites:true}).actions.find(a=>a.building==='dorm');
  const area=s=>s.api.legalActions({types:['buildArea']}).actions[0];
  const explain=s=>s.api.explain({building:'dorm'}).building;
  const getCell=s=>{const [x,z,rot]=s.api.sites('dorm',1)[0];return {x,z,rot};};
  const direct=c=>({type:'build',building:'dorm',...c});
  const batch=c=>({type:'buildArea',building:'dorm',rot:c.rot,cells:[{x:c.x,z:c.z}]});
  const deny=(r,a,code,error)=>{
    const saved=r.snapshot.capture(),reply=r.api.execute(a);
    assert.deepEqual({...reply},{ok:false,code,error});
    assert.ok(r.snapshot.compare(saved,r.snapshot.capture()).equal,code+' must preserve full state');
  };
  assert.equal(sim.p2.people.enabled,false);
  assert.equal(row(root),undefined);assert.ok(!area(root).buildings.includes('dorm'));
  const cell=getCell(root),off=explain(root);
  assert.equal(off.funded,true);assert.equal(off.hasLegalSite,true);assert.equal(off.disabled,true);
  assert.equal(off.allowed,false);assert.ok(off.reasons.includes('disabled'));assert.equal(off.sites.length,0);
  const err='宿舍是实验功能，当前默认关闭';
  deny(root,direct(cell),'disabled',err);deny(root,batch(cell),'disabled',err);
  const before=snapshot.capture();
  assert.equal(sim.placeBuilding('dorm',cell.x,cell.z,cell.rot),false,'raw UI placement is gated too');
  assert.ok(snapshot.compare(before,snapshot.capture()).equal);
  sim.resources.wood=0;
  const shortage=sim.buildingShortage(sim.buildingDefs.dorm.cost);
  deny(root,direct(cell),'shortage',shortage);deny(root,batch(cell),'shortage',shortage);
  sim.resources.wood=500;sim.p2.people.setEnabled(true);
  assert.ok(sim.p2.familyBuildRows().some(r=>r[0]==='dorm'));
  const on=row(root),detail=explain(root);
  assert.ok(on&&on.allowed&&detail.allowed&&!detail.disabled);
  assert.equal(on.cost.wood,sim.buildingDefs.dorm.cost.wood);assert.equal(on.siteCount,detail.siteCount);assert.ok(area(root).buildings.includes('dorm'));
  const built=api.execute(direct(cell));assert.ok(built.ok);
  const second=api.execute(batch(getCell(root)));assert.ok(second.ok);assert.equal(second.result.succeeded,1);
  const ids=[built.result.buildingId,second.result.results[0].buildingId];
  sim.p2.people.setEnabled(false);assert.equal(row(root),undefined);assert.equal(explain(root).disabled,true);
  assert.equal(sim.save(),true);
  const reopened=bootGame(37,{nativeRaw:sim.savedRaw});
  assert.equal(reopened.sim.p2.people.enabled,false);
  for(const id of ids){
    assert.ok(reopened.api.observe().buildings.some(b=>b.id===id&&b.type==='dorm'));
    assert.equal(reopened.api.explain({buildingId:id}).ok,true);
    const management=reopened.api.legalActions({types:['setPriority']}).actions.find(a=>a.buildingId===id);
    assert.ok(management&&management.allowed);
    assert.ok(reopened.api.execute({type:'setPriority',buildingId:id,priority:2}).ok);
  }
  const next=getCell(reopened);deny(reopened,direct(next),'disabled',err);deny(reopened,batch(next),'disabled',err);
  for(const t of reopened.sim.grid)t.type='water';
  deny(reopened,direct(next),'no_legal_site','地图上没有合法选址');
  deny(reopened,batch(next),'no_legal_site','地图上没有合法选址');
});

for (const t of tests) { t.fn(); console.log('PASS ' + t.name); }
console.log(`AI CONTRACT TESTS ${tests.length}/${tests.length} passed`);
