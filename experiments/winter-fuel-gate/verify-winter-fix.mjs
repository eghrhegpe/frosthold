// 冬季门禁修正后的跨年复验（只读模拟，不改规则）：
// 用法：node experiments/winter-fuel-gate/verify-winter-fix.mjs [save.json] [out.json]
// 默认 save=experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json；
// 默认 out=experiments/fixtures/winter-fuel-gate/verify-winter-fix-2y.json。只读模拟，不改规则。
import fs from 'node:fs';
import path from 'node:path';
const HERE = import.meta.dirname;
const REPO = process.env.FROSTHOLD_HEAD || path.resolve(HERE, '../..');
const SAVE = process.argv[2] || path.resolve(HERE, '../fixtures/winter-fuel-gate/pop25-legal-save-3240.json');
const OUT = process.argv[3] || path.resolve(HERE, '../fixtures/winter-fuel-gate/verify-winter-fix-2y.json');
if (!SAVE || !OUT) { console.error('usage: node experiments/winter-fuel-gate/verify-winter-fix.mjs [save.json] [out.json]'); process.exit(2); }
const PATCH = `
GameAPI.__vf = {
 gate(){ return typeof fuelReserveGate==='function' ? fuelReserveGate() : fuelCoverTarget(); },
 wcTarget(){ return typeof woodcutterAutoStopTarget==='function' ? woodcutterAutoStopTarget() : null; },
 fuelTotal(){ return typeof fuelStockIncludingTransit==='function' ? fuelStockIncludingTransit() : 0; },
 heating(){ return typeof heatingFuelSupply==='function' ? heatingFuelSupply() : 0; }
};`;
const { bootGame } = await import(REPO + '/experiments/game-api.mjs');
const SEED = Number(process.env.SEED || 2027);
const h = bootGame(SEED, { challenge: true, tutorial: false, nativeRaw: fs.readFileSync(SAVE, 'utf8'), experimentPatch: PATCH });
const { api, sim } = h;
const t0 = sim.gameTime;
const rows = [];
function snap(tag) {
  const bk = sim.buildings.find(b => b && b.type === 'bakery' && b.progress >= 1 && !b.removed);
  const mill = sim.buildings.find(b => b && b.type === 'mill' && b.progress >= 1 && !b.removed);
  const fuelReady = bk ? sim.p2.bakery.fuelReady(bk) : null;
  return {
    tag, t: +sim.gameTime.toFixed(1), season: sim.seasonIndex, seasonTime: +sim.seasonTime.toFixed(1), pop: sim.villagers.length,
    food: +Number(sim.resources.food || 0).toFixed(1), grain: +Number(sim.resources.foodTypes?.grain || 0).toFixed(1),
    bread: +Number(sim.resources.foodTypes?.bread || 0).toFixed(1), flour: +Number(sim.resources.flour || 0).toFixed(1),
    firewoodGlobal: +Number(sim.resources.firewood || 0).toFixed(1),
    firewoodTotal: +api.__vf.fuelTotal().toFixed(1),
    heatingSupply: +api.__vf.heating().toFixed(1),
    cover: +(sim.p2.fuelCover.target() || 0).toFixed(2), gate: +api.__vf.gate().toFixed(2),
    fuelReady, baked: +Number(sim.resources.breadBaked || 0).toFixed(1),
    flourUsed: +Number(sim.resources.flourUsed || 0).toFixed(1), bakeryFuelUsed: +Number(sim.resources.bakeryFuelUsed || 0).toFixed(1),
    millGrain: mill ? +Number(mill.millGrain || 0).toFixed(1) : 0,
    wcTarget: api.__vf.wcTarget(),
    wood: +Number(sim.resources.wood || 0).toFixed(1), tools: +Number(sim.resources.tools || 0).toFixed(1),
    clothes: +Number(sim.resources.clothes || 0).toFixed(1),
  };
}
const TICKS = Number(process.env.HORIZON || 900);
rows.push(snap('start'));
for (let i = 0; i < TICKS && sim.gameTime < t0 + TICKS - 1e-9; i++) {
  const before = sim.gameTime;
  const r = api.advance(1);
  if (!r.ok) { console.log('advance failed at', sim.gameTime, r.error); break; }
  if (Math.floor(sim.gameTime / 45) > Math.floor(before / 45)) rows.push(snap('tick'));
}
fs.writeFileSync(OUT, JSON.stringify({ save: SAVE.split('/').pop(), seed: SEED, t0, rows }, null, 2));
console.log(`wrote ${OUT}: ${rows.length} samples, t ${t0.toFixed(0)} → ${sim.gameTime.toFixed(0)}`);
for (const r of rows) if (r.season === 3) {
  console.log(`${r.t} S3+${r.seasonTime.toFixed(0)} pop${r.pop} food${r.food} grain${r.grain} bread${r.bread} flour${r.flour} fw${r.firewoodGlobal}/${r.firewoodTotal}/${r.heatingSupply} cover${r.cover} gate${r.gate} ready${r.fuelReady} baked${r.baked} wood${r.wood} tools${r.tools}`);
}
