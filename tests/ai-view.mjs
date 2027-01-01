// AI 决策视图契约：压缩视图只从公开 GameAPI 派生，不丢决策关键字段、不含重复 fieldCells。
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { compactView, compactLegalActions, viewStats } from '../experiments/ai-view.mjs';

const rawOf = api => api.observe();
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('AV1 压缩视图保留关键字段并去掉重复 fieldCells', () => {
  const { api } = bootGame(11, { challenge: true });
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
  const s = viewStats(api);
  assert.ok(s.ratio >= 4, 't=0 压缩比应 >=4，实际 ' + s.ratio);
});

test('AV2 扩田后压缩比随重复数据增大，计数与原始一致', () => {
  const { api } = bootGame(11, { challenge: true });
  const cells = api.sites('plot', 30).map(([x, z]) => ({ x, z }));
  assert.equal(api.execute({ type: 'buildArea', building: 'plot', cells, rot: 0 }).ok, true);
  const raw = rawOf(api), view = compactView(api);
  const n = raw.buildings.filter(b => b.type === 'plot').length;
  assert.equal(view.counts.plot.complete + view.counts.plot.pending, n);
  assert.ok(n >= 30);
  const rawBytes = JSON.stringify(raw).length, viewBytes = JSON.stringify(view).length;
  assert.ok(rawBytes / viewBytes >= 8, `39 格田时压缩比应 >=8，实际 ${(rawBytes / viewBytes).toFixed(1)}`);
  assert.ok(!JSON.stringify(view).includes('fieldCells'));
});

test('AV3 动作后视图反映施工/完工，动作目录保持可执行语义', () => {
  const { api } = bootGame(11, { challenge: true });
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
  const { api } = bootGame(11, { challenge: true });
  const raw = api.legalActions({ sites: false });
  const c = compactLegalActions(api, { sites: false });
  const rawBuilds = raw.actions.filter(a => a.type === 'build');
  assert.equal(c.builds.length, rawBuilds.length);
  for (const a of rawBuilds) {
    const b = c.builds.find(x => x.building === a.building);
    assert.ok(b, '缺 build ' + a.building);
    assert.equal(b.allowed, a.allowed);
    assert.deepEqual(b.reasons, a.reasons);
    assert.deepEqual(b.cost, a.cost);
    assert.equal(b.shortage, a.shortage || '');
  }
  assert.equal(c.roles.length, raw.actions.filter(a => a.type === 'setRoleCap').length);
  assert.ok(c.advance && c.advance.stepSeconds > 0);
  const ratio = JSON.stringify(raw).length / JSON.stringify(c).length;
  assert.ok(ratio >= 2, '动作目录应明显变小，实际 ' + ratio.toFixed(2));
});

for (const t of tests) { t.fn(); console.log('PASS ' + t.name); }
console.log(`AI VIEW TESTS ${tests.length}/${tests.length} passed`);
