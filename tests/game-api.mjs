// GameAPI 契约回归：只通过核心 GameAPI 验证观察、合法动作、真实成本/解锁、统一入口与解释。
// 运行：node build.mjs && node tests/game-api.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';

let passed = 0;
function test(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.log('FAIL', name, '-', e.message); process.exitCode = 1; }
}

test('GA1 observe 返回经营三层信息：现状、产能窗口、未来风险', () => {
  const { api, worldSeed } = bootGame(11);
  const o = api.observe();
  assert.equal(worldSeed, 11);
  assert.equal(o.resources.food, 86);
  assert.equal(o.population.count, 5);
  assert.equal(o.population.cap, 5);
  assert.ok(o.needs.annualFoodDemand > 40 && o.needs.annualFoodDemand < 41);
  assert.ok('safe' in o.needs.foodOutlook);
  assert.ok('coverage' in o.firewood);
  assert.ok('posts' in o.tools && 'mult' in o.tools);
  assert.ok('utilization' in o.storage);
  assert.ok('working' in o.labor && 'idle' in o.labor);
  assert.equal(o.buildSequence.index, 0);
  assert.ok(o.buildings.length >= 11);
});

test('GA2 legalActions 遵守建造阶段锁定，并可给出 1–4 轴选址', () => {
  const { api } = bootGame(11);
  const la = api.legalActions({ sites: true, siteLimit: 2 });
  const gather = la.actions.find(a => a.type === 'build' && a.building === 'gather');
  const stone = la.actions.find(a => a.type === 'build' && a.building === 'stoneHouse');
  assert.ok(gather.allowed && gather.unlocked && gather.sites.length > 0);
  assert.ok(!stone.unlocked && !stone.allowed && /阶段 3/.test(stone.blockReason));
  const [x, z, rot] = gather.sites[0];
  assert.ok(Number.isInteger(x) && Number.isInteger(z) && rot >= 0 && rot <= 3);
  assert.ok(la.actions.some(a => a.type === 'setRoleCap' && a.role === 'farm'));
});

test('GA3 execute build 与真实建造同规则：锁定/缺料/非法位置都失败，合法下单成功', () => {
  const { api } = bootGame(11);
  const locked = api.execute({ type: 'build', building: 'stoneHouse', x: 0, z: 0, rot: 0 });
  assert.equal(locked.ok, false);
  assert.equal(locked.code, 'locked');
  const spot = api.sites('gather', 1)[0];
  assert.ok(spot);
  const ok = api.execute({ type: 'build', building: 'gather', x: spot[0], z: spot[1], rot: spot[2] });
  assert.equal(ok.ok, true);
  assert.ok(Number.isInteger(ok.result.buildingId));
  const dup = api.execute({ type: 'build', building: 'gather', x: spot[0], z: spot[1], rot: spot[2] });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'blocked');
  // 第二个工地的木材需要预留：真实 placeBuilding 会按可用木材拒绝，不能绕过成本。
  const wcSpot = api.sites('woodcutter', 1)[0];
  assert.ok(wcSpot);
  const wc = api.execute({ type: 'build', building: 'woodcutter', x: wcSpot[0], z: wcSpot[1], rot: wcSpot[2] });
  assert.equal(wc.ok, true);
  const third = api.sites('house', 1)[0];
  const house = api.execute({ type: 'build', building: 'house', x: third[0], z: third[1], rot: third[2] });
  assert.equal(house.ok, false); // 25 木超出剩余可用木材
  assert.equal(house.code, 'shortage');
});

test('GA4 advance 是确定性时间步进：同一动作序列两次观察完全一致', () => {
  const run = () => {
    const { api } = bootGame(37);
    const spot = api.sites('gather', 1)[0];
    api.execute({ type: 'build', building: 'gather', x: spot[0], z: spot[1], rot: spot[2] });
    api.advance(300);
    return api.observe();
  };
  const a = run(), b = run();
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.time, 300);
});

test('GA5 管理动作走真实玩家入口：岗位、职业上限、暂停/恢复、优先级、拆除守卫', () => {
  const { api } = bootGame(23);
  const spot = api.sites('gather', 1)[0];
  const built = api.execute({ type: 'build', building: 'gather', x: spot[0], z: spot[1], rot: spot[2] });
  const id = built.result.buildingId;
  api.advance(300);
  assert.equal(api.execute({ type: 'setStaff', buildingId: id, limit: 0 }).ok, true);
  assert.equal(api.observe().buildings.find(b => b.id === id).staffLimit, 0);
  assert.equal(api.execute({ type: 'setStaff', buildingId: id, limit: 1 }).ok, true);
  assert.equal(api.execute({ type: 'setRoleCap', role: 'gather', limit: 0 }).ok, true);
  const cap0 = api.execute({ type: 'setRoleCap', role: 'gather', limit: 'reset' });
  assert.equal(cap0.ok, true);
  assert.equal(api.execute({ type: 'setActive', buildingId: id, active: false }).ok, true);
  assert.equal(api.observe().buildings.find(b => b.id === id).active, false);
  assert.equal(api.execute({ type: 'setActive', buildingId: id, active: true }).ok, true);
  assert.equal(api.execute({ type: 'setPriority', buildingId: id, priority: 3 }).ok, true);
  assert.equal(api.observe().buildings.find(b => b.id === id).priority, 3);
  assert.equal(api.execute({ type: 'demolish', buildingId: 1 }).ok, false); // 议事厅不可拆
  assert.equal(api.execute({ type: 'setStopAt', buildingId: 99999, value: 5 }).ok, false); // 不存在建筑
});

test('GA6 explain 给出资源缺口与建筑阻塞原因，且区分静态需求/预测', () => {
  const { api } = bootGame(11);
  const ex = api.explain();
  assert.ok(ex.ok);
  assert.ok(ex.issues.some(i => i.code === 'growth_housing'));
  assert.ok(ex.needs.annualFoodDemand > 0);
  const b = api.explain({ building: 'gather' });
  assert.ok(b.building.allowed && b.building.sites.length > 0);
  assert.match(b.note, /不是扩建后的净余量预测/);
  const spot = api.sites('gather', 1)[0];
  const r = api.execute({ type: 'build', building: 'gather', x: spot[0], z: spot[1], rot: spot[2] });
  api.advance(300);
  const eb = api.explain({ buildingId: r.result.buildingId });
  assert.ok(eb.ok);
  assert.ok(Array.isArray(eb.blockers));
  assert.ok(eb.building.status);
});

test('GA7 CLI 状态文件动作账本可重放，且分段步进与连续步进一致', async () => {
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const cli = new URL('../experiments/play-cli.mjs', import.meta.url).pathname;
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' }));
  const a = '/tmp/ga-cli-a.json', b = '/tmp/ga-cli-b.json';
  for (const f of [a, b]) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
    assert.equal(run('--file', f, 'init', '--seed=37').ok, true);
    assert.equal(run('--file', f, 'build', 'gather').ok, true);
  }
  run('--file', a, 'advance', '120');
  run('--file', b, 'advance', '60');
  run('--file', b, 'advance', '60');
  const oa = run('--file', a, 'observe').observation;
  const ob = run('--file', b, 'observe').observation;
  assert.equal(JSON.stringify(oa), JSON.stringify(ob));
  const ex = run('--file', a, 'explain');
  assert.ok(Array.isArray(ex.issues));
});

console.log(`GAME-API: ${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
