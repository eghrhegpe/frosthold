// 在最新主干生产代码上重放已归档 G2 合法经营（+12 田，3 年），导出 29 人合法存档作为 50 人增长实验起点。
// 只调用公开 GameAPI：build plot ×12，然后 api.advance(1) 1080 秒；不注入资源、不改生产规则。
// 用法：node experiments/food-growth-50/make-g2-save.mjs [--out=...]
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {bootGame} from '../game-api.mjs';

const HERE = import.meta.dirname;
const REPO = process.env.FROSTHOLD_HEAD || path.resolve(HERE, '../..');
const argv = process.argv.slice(2);
const arg = (name, def) => {
  const hit = argv.find(a => a === '--' + name || a.startsWith('--' + name + '='));
  if (!hit) return def;
  return hit === '--' + name ? true : hit.slice(name.length + 3);
};
const SAVE = path.resolve(String(arg('save', path.resolve(REPO, 'experiments/fixtures/winter-fuel-gate/pop25-legal-save-3240.json'))));
const OUT = path.resolve(String(arg('out', path.resolve(REPO, 'experiments/fixtures/food-growth-50/pop29-g2-legal-save-4320.json'))));
const SEED = 2027;
const YEARS = 3;

const h = bootGame(SEED, {challenge: true, tutorial: false, nativeRaw: fs.readFileSync(SAVE, 'utf8')});
const {api, sim} = h;
const t0 = sim.gameTime;
const actions = [];
// G2：每次读 api.sites('plot', 1) 的第一个合法位置，连续建 12 块（与 0a63acc G2 策略一致）。
while (actions.filter(a => a.ok).length < 12) {
  const spot = api.sites('plot', 1)[0];
  if (!spot) break;
  const [x, z, rot] = spot;
  const r = api.execute({type: 'build', building: 'plot', x, z, rot});
  actions.push({t: sim.gameTime, action: {type: 'build', building: 'plot', x, z, rot}, ok: !!r.ok, code: r.code || null, error: r.error || null, result: r.ok ? r.result : null});
  if (!r.ok) break;
}
assert.equal(actions.filter(a => a.ok).length, 12, 'G2 replay must place 12 plots');
const startObs = api.observe();
const yearly = [];
let lastFood = startObs.resources.food, lastT = sim.gameTime;
const marks = [];
for (let yi = 0; yi < YEARS; yi++) {
  const tA = t0 + yi * 360, tB = tA + 360;
  let minFood = Infinity, zeroSec = 0;
  for (let s = 0; s < 360; s++) {
    const a = api.advance(1);
    assert.ok(a && a.ok, 'advance failed: ' + JSON.stringify(a));
    const f = sim.resources.food;
    minFood = Math.min(minFood, f);
    if (f <= 1e-6) zeroSec++;
  }
  let ground = 0, mill = 0;
  for (const l of sim.groundLots) if (l && l.foodKind) ground += Number(l.amount) || 0;
  for (const b of sim.buildings) if (b && b.type === 'mill') mill += Number(b.millGrain) || 0;
  marks.push({yi, tStart: tA, tEnd: tB, openFood: lastFood, closeFood: sim.resources.food, minFood, zeroSec, groundReady: ground, millGrain: mill, physical: sim.resources.food + ground + mill, pop: sim.villagers.length, foodCap: sim.foodCap()});
  lastFood = sim.resources.food;
}
sim.save();
const raw = sim.savedRaw;
assert.ok(typeof raw === 'string' && raw.length > 1000, 'save raw missing');
fs.mkdirSync(path.dirname(OUT), {recursive: true});
fs.writeFileSync(OUT, raw);
const end = api.observe();
const meta = {
  kind: 'frosthold-g2-save-replay',
  generatedAt: new Date().toISOString(),
  repo: REPO, seed: SEED, save: path.basename(SAVE), out: path.basename(OUT),
  t0, tEnd: sim.gameTime, actions,
  yearly: marks,
  end: {pop: end.population.count, cap: end.population.cap, food: end.resources.food, foodCap: sim.foodCap(), plots: end.buildings.filter(b => b.type === 'plot').length, buildings: end.buildings.length, foodTypes: end.resources, storage: end.storage, groundLots: sim.groundLots.length},
  rawBytes: raw.length
};
fs.writeFileSync(OUT.replace(/\.json$/, '.replay.json'), JSON.stringify(meta, null, 2));
console.log(JSON.stringify(meta, null, 2));
