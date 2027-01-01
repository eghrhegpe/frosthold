// 生产查询调用次数探针（只读计数；不改规则/构建产物）。
// 用法：node experiments/perf/query-hotspots-probe.mjs [--opt=prodTargetsCache] [--seconds=360] [--out=...]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootGame} from '../game-api.mjs';
import {prodTargetsCachePatch} from './prod-targets-cache-patch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const args = process.argv.slice(2);
const arg = (k, d) => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=').slice(1).join('=') : d; };
const opt = arg('opt', '');
const seconds = Number(arg('seconds', '360'));
const outPath = arg('out', path.join(ROOT, 'experiments/fixtures/scale-query-2027-01-02/query-hotspots-wh60.json'));
const fixture = path.join(ROOT, 'experiments/fixtures/warehouse-fixture-seed77-12y.json');
if (!fs.existsSync(fixture)) throw new Error('missing fixture ' + fixture);
const raw = fs.readFileSync(fixture, 'utf8');

const COUNT_PROBE = `
globalThis.__queryProbe = {calls:{}, lotsScanned:{}, ticks:0};
{
 const S = __queryProbe;
 const wrap = (name, scanLots) => {
  const orig = eval(name);
  eval(name + ' = function(...a) { S.calls[name]=(S.calls[name]||0)+1; ' +
    (scanLots ? 'S.lotsScanned[name]=(S.lotsScanned[name]||0)+groundLots.length; ' : '') +
    'return orig.apply(this,a); }');
 };
}
`
// Note: direct eval of assignment is unreliable inside strict-ish wrappers; build explicit wrappers instead.
const EXPLICIT_PROBE = `
globalThis.__queryProbe = {calls:{}, lotsScanned:{}, ticks:0};
{
 const S = __queryProbe;
 const names = ['productionTargets','productionQueue','buildingInputIncoming','buildingInputIncomingTotal','buildingInputTotal','productionJobStopped','jobLimit','offerBuildingInputSupply','findPath','reachableApproach'];
 const orig = {};
 for (const n of names) orig[n] = eval(n);
 productionTargets = function(...a){S.calls.productionTargets=(S.calls.productionTargets||0)+1;return orig.productionTargets.apply(this,a)};
 productionQueue = function(...a){S.calls.productionQueue=(S.calls.productionQueue||0)+1;return orig.productionQueue.apply(this,a)};
 buildingInputIncoming = function(...a){S.calls.buildingInputIncoming=(S.calls.buildingInputIncoming||0)+1;S.lotsScanned.buildingInputIncoming=(S.lotsScanned.buildingInputIncoming||0)+groundLots.length;return orig.buildingInputIncoming.apply(this,a)};
 buildingInputIncomingTotal = function(...a){S.calls.buildingInputIncomingTotal=(S.calls.buildingInputIncomingTotal||0)+1;S.lotsScanned.buildingInputIncomingTotal=(S.lotsScanned.buildingInputIncomingTotal||0)+groundLots.length;return orig.buildingInputIncomingTotal.apply(this,a)};
 buildingInputTotal = function(...a){S.calls.buildingInputTotal=(S.calls.buildingInputTotal||0)+1;return orig.buildingInputTotal.apply(this,a)};
 productionJobStopped = function(...a){S.calls.productionJobStopped=(S.calls.productionJobStopped||0)+1;return orig.productionJobStopped.apply(this,a)};
 jobLimit = function(...a){S.calls.jobLimit=(S.calls.jobLimit||0)+1;return orig.jobLimit.apply(this,a)};
 offerBuildingInputSupply = function(...a){S.calls.offerBuildingInputSupply=(S.calls.offerBuildingInputSupply||0)+1;return orig.offerBuildingInputSupply.apply(this,a)};
 findPath = function(...a){S.calls.findPath=(S.calls.findPath||0)+1;return orig.findPath.apply(this,a)};
 reachableApproach = function(...a){S.calls.reachableApproach=(S.calls.reachableApproach||0)+1;return orig.reachableApproach.apply(this,a)};
 const origStep = stepWorld;
 stepWorld = function(...a){S.ticks++;return origStep.apply(this,a)};
}
p2.__queryProbe = globalThis.__queryProbe;
`;
const expPatch = EXPLICIT_PROBE + (opt === 'prodTargetsCache' ? '\n' + prodTargetsCachePatch() : '');
const tBoot = performance.now();
const g = bootGame(77, {tutorial: false, nativeRaw: raw, experimentPatch: expPatch});
const bootMs = performance.now() - tBoot;
const sim = g.sim, api = g.api;
const t0 = performance.now();
const r = api.advance(seconds);
const totalMs = performance.now() - t0;
if (!r.ok) throw new Error('advance failed ' + JSON.stringify(r));
const P = sim.p2.__queryProbe;
const C = sim.p2.__prodTargetsCacheStats || null;
const stats = {
  fixture: path.relative(ROOT, fixture), seconds, opt: opt || null, bootMs: +bootMs.toFixed(1), totalMs: +totalMs.toFixed(1),
  ticks: P.ticks, calls: P.calls, lotsScanned: P.lotsScanned,
  callsPerTick: Object.fromEntries(Object.entries(P.calls).map(([k, v]) => [k, +(v / P.ticks).toFixed(2)])),
  lotsScannedPerCall: Object.fromEntries(Object.entries(P.lotsScanned).map(([k, v]) => [k, +(v / (P.calls[k] || 1)).toFixed(2)])),
  cache: C,
  final: {time: +sim.gameTime.toFixed(2), pop: sim.villagers.length, food: Math.round(sim.resources.food), wood: Math.round(sim.resources.wood)},
};
fs.mkdirSync(path.dirname(path.resolve(outPath)), {recursive: true});
fs.writeFileSync(path.resolve(outPath), JSON.stringify(stats, null, 2) + '\n');
console.log(JSON.stringify(stats, null, 2));
