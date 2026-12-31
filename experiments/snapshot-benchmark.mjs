// Phase C 快照基准：动作账本重放 vs 原生 JSON 存读档 vs 结构化分支快照。
// 运行：node build.mjs && node experiments/snapshot-benchmark.mjs [--rounds 20]
import { bootGame } from './game-api.mjs';

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : def; };
const rounds = Math.max(3, arg('rounds', 20));
const advanceSeconds = arg('time', 450);
const seed = arg('seed', 11);
const stable = v => Array.isArray(v) ? v.map(stable)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const quant = (a) => { const b = [...a].sort((x, y) => x - y); return { median: b[Math.floor(b.length / 2)], p95: b[Math.min(b.length - 1, Math.floor(b.length * 0.95))], mean: a.reduce((x, y) => x + y, 0) / a.length }; };
const fmt = (n) => `${n.toFixed(2)} ms`;

function playTimeline() {
  const { sim, api, snapshot } = bootGame(seed);
  const spot = api.sites('gather', 1)[0];
  const actions = spot ? [{ type: 'build', building: 'gather', x: spot[0], z: spot[1], rot: spot[2] || 0 }] : [];
  for (const a of actions) api.execute(a);
  api.advance(advanceSeconds);
  return { sim, api, snapshot, actions };
}

// 1) 动作账本重放（每次从新世界启动并重新执行动作+推进）
const replayTimes = [];
let replayFinal = null;
for (let i = 0; i < 3; i++) {
  const t0 = performance.now();
  const { api, actions } = playTimeline();
  const replay = bootGame(seed);
  for (const a of actions) replay.api.execute(a);
  replay.api.advance(advanceSeconds);
  const t1 = performance.now();
  replayTimes.push(t1 - t0);
  replayFinal = replay.api.observe();
}

// 2) 在同一个推进后的世界做结构性快照、原生 JSON 存读档、结构化快照 JSON 往返
const live = playTimeline();
const { sim, api, snapshot } = live;
const beforeObs = api.observe();
const snap = snapshot.capture();
const snapBytes = Buffer.byteLength(JSON.stringify(snap));
const snapJson = JSON.stringify(snap);
const caps = [], rests = [], jsonRests = [], saves = [], loads = [];
let snapRestoreOk = 0, nativeExact = 0, snapExact = 0;
for (let i = 0; i < rounds; i++) {
  let t0 = performance.now();
  const c = snapshot.capture();
  caps.push(performance.now() - t0);
  t0 = performance.now();
  const rr = snapshot.restore(c);
  rests.push(performance.now() - t0);
  if (rr.ok && same(api.observe(), beforeObs)) snapRestoreOk++;
  // 序列化快照（JSON 文本跨进程传输形式）解析后直接恢复
  const parsed = JSON.parse(snapJson);
  t0 = performance.now();
  const jr = snapshot.restore(parsed);
  jsonRests.push(performance.now() - t0);
  if (jr.ok && same(api.observe(), beforeObs)) snapExact++;
  // 现网原生 save/load（会重建派生网格，按旧存档语义迁移字段）
  const okBefore = api.observe();
  t0 = performance.now(); const sOk = sim.save(); saves.push(performance.now() - t0);
  t0 = performance.now(); const lOk = sim.load(); loads.push(performance.now() - t0);
  if (sOk && lOk && same(api.observe(), okBefore)) nativeExact++;
  snapshot.restore(c); // 下一轮从同一状态继续
}
// 内存：快照为结构化对象，原生存档为 JSON 字符串
const nativeRaw = sim.savedRaw || '';
const c = snapshot.capture();
const snapCounts = { villagers: c.runtime.villagers.length, buildings: c.state.buildings.length, lots: c.state.groundLots.length, ledger: c.runtime.timers.economyLedger.length };
console.log('Frosthold Phase C snapshot benchmark');
console.log(`seed=${seed} advance=${advanceSeconds}s rounds=${rounds}`);
console.log(`replay(action ledger + full boot/advance): median ${fmt(quant(replayTimes).median)}  (n=3: ${replayTimes.map(x => x.toFixed(1)).join(', ')} ms)`);
console.log(`structured snapshot capture: median ${fmt(quant(caps).median)} p95 ${fmt(quant(caps).p95)}`);
console.log(`structured snapshot restore: median ${fmt(quant(rests).median)} p95 ${fmt(quant(rests).p95)}`);
console.log(`structured snapshot JSON.parse+restore: median ${fmt(quant(jsonRests).median)} p95 ${fmt(quant(jsonRests).p95)}`);
console.log(`native JSON save: median ${fmt(quant(saves).median)}  load: median ${fmt(quant(loads).median)}`);
console.log(`snapshot restore speedup vs replay: ${(quant(replayTimes).median / quant(rests).median).toFixed(0)}x`);
console.log(`exact observe match: structured ${snapRestoreOk}/${rounds}, snapshot JSON ${snapExact}/${rounds}, native save/load ${nativeExact}/${rounds}`);
console.log(`size: structured snapshot ${snapBytes} B (JSON text), native save ${Buffer.byteLength(nativeRaw)} B; counts=${JSON.stringify(snapCounts)}`);
console.log(`replay final time=${replayFinal.time}s; live time=${beforeObs.time}s`);
