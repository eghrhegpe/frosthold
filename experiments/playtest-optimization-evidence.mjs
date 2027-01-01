// 证据脚本：2027-01-01 试玩（seed=2027 五年挑战）三个复核点，只走公开 GameAPI。
// 用法：node experiments/playtest-optimization-evidence.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootGame } from './game-api.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const ledger = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/playtest-2027-01-01/actions.json'), 'utf8'));

// 1) t=650：护林小屋面板/explain 口径 + 空闲劳力
{
  const { api } = bootGame(ledger.seed, { challenge: true, tutorial: false });
  for (const a of ledger.actions) {
    const t = api.observe().time, maybe = api.observe().time; void maybe;
    if (t >= 650 - 1e-6) break;
    if (a.type === 'advance') { const rem = 650 - t; api.advance(Math.min(a.seconds, rem)); if (a.seconds > rem) break; }
    else api.execute(a);
  }
  const o = api.observe(), ex = api.explain({ buildingId: 11 });
  console.log('Q1 t=650 idle', o.labor.idle, '/', o.labor.total, '| blockers', ex.blockers.map(b => b.code).join(','), '| detail:', ex.detail);
}

function runLedger(untilStopAt) {
  const { api } = bootGame(ledger.seed, { challenge: true, tutorial: false });
  const stopIdx = ledger.actions.findIndex(a => a.type === 'setStopAt');
  const actions = untilStopAt ? ledger.actions : ledger.actions.slice(0, stopIdx);
  for (const a of actions) { if (a.type === 'advance') api.advance(a.seconds); else api.execute(a); }
  let t = api.observe().time;
  while (t < 1800 - 1e-6) { const s = Math.min(30, 1800 - t); api.advance(s); t += s; }
  const ch = api.challenge.current(), s = ch.summary;
  return { result: ch.result, stable: ch.stable, bonus: Object.fromEntries(Object.entries(ch.bonus).map(([k, v]) => [k, v.met])), pop: s.pop, raw: s.raw, water: s.water, bestWater: +s.bestWater.toFixed(2), bread: s.bread, tools: s.tools, dry: s.dry, cold: s.cold, minPop: s.minPop };
}
// 2) 原始 46 条账本（含 t=1345 手动 setStopAt 30）
console.log('Q2 original ledger:', JSON.stringify(runLedger(true)));
// 3) 默认规则反事实：去掉 setStopAt 及其后动作，看面包/水磨链能否自己转起来
console.log('Q3 default rules (no manual stopAt):', JSON.stringify(runLedger(false)));
