// design-duel 契约测试：只验证变体注入的隔离性、可观察性与异常见沟通，不跑完整 5 年模拟（快）。
// 运行：node build.mjs && node tests/design-duel.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import { VARIANTS, applyVariant } from '../experiments/design-duel.mjs';

let passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`PASS ${name}`); }
  catch (e) { console.error(`FAIL ${name}: ${e.message}`); process.exitCode = 1; }
}

check('DD1 基线 SCENARIO 开关为默认值', () => {
  const { sim } = bootGame(11, { challenge: true });
  const s = sim.scenario;
  assert.equal(s.environment.events.raids, true);
  assert.equal(s.features.wildlife, true);
  assert.equal(s.features.family, true);
});

check('DD2 no-raids 变体只关闭狼群且不串改其他开关', () => {
  const { sim } = bootGame(11, { challenge: true, variantPatch: VARIANTS['no-raids'].patch });
  const s = sim.scenario;
  assert.equal(s.environment.events.raids, false);
  assert.equal(s.features.wildlife, true);
  assert.equal(s.features.family, true);
});

check('DD3 no-wildlife / no-family 变体各自生效且互不泄漏', () => {
  const w = bootGame(11, { challenge: true, variantPatch: VARIANTS['no-wildlife'].patch }).sim.scenario;
  assert.equal(w.features.wildlife, false);
  assert.equal(w.environment.events.raids, true);
  assert.equal(w.features.family, true);
  const f = bootGame(11, { challenge: true, variantPatch: VARIANTS['no-family'].patch }).sim.scenario;
  assert.equal(f.features.family, false);
  assert.equal(f.features.wildlife, true);
  assert.equal(f.environment.events.raids, true);
});

check('DD4 baseline 变体不改任何开关', () => {
  const { sim } = bootGame(11, { challenge: true, variantPatch: VARIANTS.baseline.patch });
  const s = sim.scenario;
  assert.equal(s.environment.events.raids, true);
  assert.equal(s.features.wildlife, true);
  assert.equal(s.features.family, true);
});

check('DD5 未知变体显式抛错', () => {
  assert.throws(() => applyVariant('no-such-variant', {}), /未知变体/);
});

check('DD6 applyVariant 可重复应用到独立对象且不改共享表', () => {
  const a = applyVariant('no-raids', { environment: { events: { raids: true } }, features: { wildlife: true, family: true } });
  const b = applyVariant('no-wildlife', { environment: { events: { raids: true } }, features: { wildlife: true, family: true } });
  assert.equal(a.environment.events.raids, false);
  assert.equal(b.features.wildlife, false);
  assert.equal(b.environment.events.raids, true);
});

console.log(`\nDESIGN-DUEL CONTRACT ${passed}/${Object.keys(VARIANTS).length + 2} passed`);
