// AI 决策视图契约：压缩视图只从公开 GameAPI 派生，不丢决策关键字段、不含重复 fieldCells。
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { compactView, compactViewWithRaw, compactLegalActions, expandBuildEffects, viewStats } from '../experiments/ai-view.mjs';

const rawOf = api => api.observe();
function completedFixture(seed = 11, { plots = 0, wood = 0, stone = 0, food = 0 } = {}) {
  const game = bootGame(seed, { challenge: true });
  const hall = game.sim.buildings.find(b => b.type === 'hall');
  hall.progress = 1; hall.active = true; hall.materialsRequired = 0; hall.materialsDelivered = 0;
  Object.assign(game.sim.resources, { wood, stone, food });
  for (let n = 0; n < plots; n++) {
    let spot = null;
    for (const t of game.sim.grid) {
      if (!t || t.type === 'water' || t.build) continue;
      const x = Math.round(t.wx), z = Math.round(t.wz);
      if (game.sim.canPlace('plot', x, z, 0)) { spot = [x, z]; break; }
    }
    assert.ok(spot, 'plot fixture site');
    game.sim.seedBuild('plot', spot[0], spot[1]);
    const b = game.sim.buildings.at(-1);
    b.progress = 1; b.active = true; b.materialsRequired = 0; b.materialsDelivered = game.sim.buildingDefs.plot.cost?.wood || 0;
  }
  if (plots) game.sim.rebuildPlots();
  return game;
}
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('AV1 压缩视图保留关键字段并去掉重复 fieldCells', () => {
  const { api } = completedFixture(11, { plots: 2 });
  const raw = rawOf(api), view = compactView(api);
  assert.equal(view.t, raw.time);
  assert.equal(view.year, raw.year);
  assert.equal(view.season, raw.season);
  assert.deepEqual(view.population, raw.population);
  assert.deepEqual(view.resources, raw.resources);
  assert.deepEqual(view.needs, raw.needs);
  assert.deepEqual(view.firewood, raw.firewood);
  assert.equal(view.counts.plot.complete, raw.buildings.filter(b => b.type === 'plot').length);
  assert.equal(view.counts.hall.complete, raw.buildings.filter(b => b.type === 'hall' && b.complete).length);
  assert.ok(!JSON.stringify(view).includes('fieldCells'), '压缩视图不应带 fieldCells');
  assert.ok(!JSON.stringify(raw).includes('fieldCells'), '原始 observe 也不应再重复 fieldCells');
  assert.equal(raw.fields.reduce((n, f) => n + f.cells.length, 0), raw.buildings.filter(b => b.type === 'plot').length);
  const s = viewStats(api);
  assert.ok(s.ratio >= 1.5, 't=0 压缩比应 >=1.5，实际 ' + s.ratio);
});

test('AV2 扩田后字段随田格线性增长，计数与原始一致且无重复表达', () => {
  const { api } = completedFixture(11, { plots: 2, wood: 100 });
  const raw0 = rawOf(api);
  const bytes0 = JSON.stringify(raw0).length;
  const cells = api.sites('plot', 30).map(([x, z]) => ({ x, z }));
  assert.equal(api.execute({ type: 'buildArea', building: 'plot', cells, rot: 0 }).ok, true);
  const raw = rawOf(api), view = compactView(api);
  const n = raw.buildings.filter(b => b.type === 'plot').length;
  assert.equal(view.counts.plot.complete + view.counts.plot.pending, n);
  assert.ok(n >= 30);
  const sealed = raw.fields.flatMap(f => f.cells);
  assert.equal(sealed.length, n, 'fields 应恰好列出每格耕地一次');
  assert.equal(new Set(sealed.map(c => c.x + ',' + c.z)).size, n, 'fields 不应有重复田格');
  const rawBytes = JSON.stringify(raw).length, viewBytes = JSON.stringify(view).length;
  const growth = rawBytes / bytes0, cellGrowth = n / raw0.buildings.filter(b => b.type === 'plot').length;
  assert.ok(growth < cellGrowth * 1.25, `新增田格的字节增长应近似线性（${growth.toFixed(2)}x vs 田格 ${cellGrowth.toFixed(2)}x）`);
  assert.ok(rawBytes / viewBytes >= 1.5, `扩田后压缩比应 >=1.5，实际 ${(rawBytes / viewBytes).toFixed(2)}`);
  assert.ok(!JSON.stringify(view).includes('fieldCells') && !JSON.stringify(raw).includes('fieldCells'));
});

test('AV3 动作后视图反映施工/完工，动作目录保持可执行语义', () => {
  const { api } = completedFixture(11, { wood: 50, food: 100 });
  const s = api.sites('house', 1)[0];
  assert.equal(api.execute({ type: 'build', building: 'house', x: s[0], z: s[1], rot: 0 }).ok, true);
  let view = compactView(api);
  assert.ok(view.counts.house.pending >= 1, '下单后应见 pending');
  assert.equal(api.advance(90).ok, true);
  view = compactView(api);
  assert.ok(view.counts.house.complete >= 1, '完工后应见 complete');
  assert.ok(view.population.count >= 6, '空床与口粮安全时应接纳新人');
});

test('AV4 compactLegalActions 与原始等价且更小', () => {
  const { api } = completedFixture(11, { plots: 3 });
  const raw = api.legalActions({ sites: false });
  const c = JSON.parse(JSON.stringify(compactLegalActions(api, { sites: false })));
  const rawBuilds = raw.actions.filter(a => a.type === 'build');
  assert.equal(c.builds.length, rawBuilds.length);
  for (const a of rawBuilds) {
    const b = c.builds.find(x => x.building === a.building);
    assert.ok(b, '缺 build ' + a.building);
    assert.equal(b.allowed, a.allowed);
    assert.deepEqual(b.reasons, Array.from(a.reasons));
    assert.deepEqual(b.cost, { ...a.cost });
    assert.deepEqual(expandBuildEffects(b.effects), { ...a.effects }, 'wire defaults must recover every build effect: '+a.building);
    for(const k of ['funded','hasLegalSite','siteCount','label']) assert.equal(b[k],a[k]);
    assert.equal(b.shortage, a.shortage || '');
  }
  assert.equal(c.roles.length, raw.actions.filter(a => a.type === 'setRoleCap').length);
  assert.ok(c.advance && c.advance.stepSeconds > 0);
  const r=JSON.stringify(raw),wire=JSON.stringify(c);
  const ratio=r.length/wire.length, rawBytes=Buffer.byteLength(r), compactBytes=Buffer.byteLength(wire);
  assert.ok(ratio>=2,'动作目录字符长度压缩比 '+ratio.toFixed(2));
  assert.ok(rawBytes/compactBytes>=2,'动作目录 UTF-8 字节压缩比 '+(rawBytes/compactBytes).toFixed(2));
  console.log('LEGAL VIEW SIZE '+JSON.stringify({rawChars:r.length,compactChars:wire.length,rawBytes,compactBytes}));
  const future=compactLegalActions({legalActions:()=>({time:0,actions:[{type:'build',effects:{jobs:0,beds:2,annualFoodDemandDelta:0,futureBonus:0,penalty:-1}}]})});
  assert.deepEqual(future.builds[0].effects,{beds:2,futureBonus:0,penalty:-1},'unknown/negative effects are never stripped');
});

test('AV5 paired observation and explanation match separate public reads, with one real projection', () => {
  const {api,sim,snapshot}=completedFixture(11,{wood:100});
  const legacy={observe:()=>api.observe(),explain:()=>api.explain(),challenge:api.challenge};
  const check=(phase)=>{
    const before=snapshot.capture();
    const old=sim.measureObserveQuery(()=>({observation:api.observe(),explanation:api.explain()}));
    const pair=sim.measureObserveQuery(()=>api.observeAndExplain());
    assert.deepEqual({...old.calls},{observe:2,explain:1});
    assert.deepEqual({...pair.calls},{observe:1,explain:1});
    assert.equal(JSON.stringify(pair.result),JSON.stringify(old.result),phase+' full projection');
    // Old API adapters and the actual modern compact-view path produce exactly the same JSON.
    const legacyView=sim.measureObserveQuery(()=>compactView(legacy));
    const compact=sim.measureObserveQuery(()=>compactView(api));
    assert.deepEqual({...legacyView.calls},{observe:2,explain:1});
    assert.deepEqual({...compact.calls},{observe:1,explain:1});
    assert.equal(JSON.stringify(compact.result),JSON.stringify(legacyView.result),phase+' compact view');
    assert.equal(JSON.stringify(compactView({...legacy,observeAndExplain(){throw Error('unavailable')}})),JSON.stringify(compact.result));
    // No external observation can inject fabricated resources or suppress issues.
    const fake=JSON.parse(JSON.stringify(pair.result.observation));fake.resources.food=-999;fake.buildings=[];
    assert.equal(JSON.stringify(api.observeAndExplain(fake)),JSON.stringify(pair.result));
    assert.equal(api.explainFromObservation,undefined);
    pair.result.observation.resources.food=-999;
    assert.equal(JSON.stringify(api.observeAndExplain()),JSON.stringify(old.result),'fresh projection ignores altered return object');
    assert.ok(snapshot.compare(before,snapshot.capture()).equal,'paired and separate queries must preserve simulation snapshot');
    const median=fn=>{const a=Array.from({length:7},()=>sim.measureObserveQuery(fn).elapsedMs).sort((a,b)=>a-b);return a[3]};
    console.log('OBSERVE REUSE RECEIPT '+JSON.stringify({phase,buildings:old.result.observation.buildings.length,observationBytes:JSON.stringify(old.result.observation).length,compactBytes:JSON.stringify(compact.result).length,legacy:legacyView.calls,paired:compact.calls,medianMs:{legacy:median(()=>compactView(legacy)),paired:median(()=>compactView(api))}}));
  };
  check('initial');
  const cells=api.sites('plot',30).map(([x,z])=>({x,z}));assert.ok(api.execute({type:'buildArea',building:'plot',cells,rot:0}).ok);
  assert.ok(api.advance(.1).ok);check('expanded pending sites');
});

test('AV6 raw metrics and compact view share one authentic observation', () => {
  const {api,sim,snapshot}=bootGame(37,{challenge:true});
  const before=snapshot.capture(), original={raw:api.observe(),view:compactView(api)};
  const paired=sim.measureObserveQuery(()=>compactViewWithRaw(api));
  assert.deepEqual({...paired.calls},{observe:1,explain:1});
  assert.equal(JSON.stringify(paired.result),JSON.stringify(original));
  const stats=sim.measureObserveQuery(()=>viewStats(api));
  assert.deepEqual({...stats.calls},{observe:1,explain:1});
  assert.equal(stats.result.rawObserveBytes,JSON.stringify(original.raw).length);
  assert.equal(stats.result.viewBytes,JSON.stringify(original.view).length);
  assert.ok(snapshot.compare(before,snapshot.capture()).equal);
});

for (const t of tests) { t.fn(); console.log('PASS ' + t.name); }
console.log(`AI VIEW TESTS ${tests.length}/${tests.length} passed`);
