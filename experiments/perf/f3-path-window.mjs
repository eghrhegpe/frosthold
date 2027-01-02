// 36×36 F3 合法 32 人存档的寻路固定窗口诊断（20 秒）。
// 只读探针统计 findPath 调用/成功/失败、开放表 push/pop、walkBlockReason 调用；
// --variant=candidate 在内存中替换 findPath 的逐格通行性/移动成本查询为按拓扑 epoch 缓存
// （Float64Array 移动成本保持原数值），不修改 src/ 或构建产物；与 baseline 的最终快照与
// 探针状态对照，用于验证行为等价和实际耗时。
//
// 用法：
//   node experiments/perf/f3-path-window.mjs --variant=baseline --out=experiments/fixtures/perf-f3-path-window/baseline.json
//   node experiments/perf/f3-path-window.mjs --variant=candidate --out=experiments/fixtures/perf-f3-path-window/candidate.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {bootGame} from '../game-api.mjs';
import {makeF3SourcePatch} from './f3-wilderness-source.mjs';

const args = process.argv.slice(2);
const param = k => args.find(a => a.startsWith('--' + k + '='))?.split('=').slice(1).join('=');
const fixturePath = param('fixture') || path.resolve(import.meta.dirname, '../fixtures/wilderness/f3-mid719-32.json');
const seconds = Number(param('seconds') || 20);
const variant = param('variant') || 'baseline';
const outPath = param('out') || path.resolve(import.meta.dirname, `../fixtures/perf-f3-path-window/${variant}.json`);
const seed = Number(param('seed') || 719);
const raw = fs.readFileSync(fixturePath, 'utf8');
const round = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;

// 仅在候选实验中替换 findPath 的查询部分；开放表、稳定 tie-break、邻居顺序与路径重建保持不变。
const candidateTransform = src => {
  const anchor = 'function findPath(sx,sz,tx,tz){';
  if (!src.includes(anchor)) throw new Error('findPath anchor missing');
  const helper = `
var __pathCellStamp=new Uint32Array(0),__pathCellWalkable=new Uint8Array(0),__pathCellCost=new Float64Array(0),__pathCellGeneration=0,__pathCellEpoch=-1;
function __pathCellPrepare(){
 const total=GRID_W*GRID_H;
 if(__pathCellStamp.length!==total){
  __pathCellStamp=new Uint32Array(total);__pathCellWalkable=new Uint8Array(total);__pathCellCost=new Float64Array(total);
  __pathCellGeneration=1;__pathCellEpoch=walkConnectivityEpoch;return;
 }
 if(__pathCellEpoch!==walkConnectivityEpoch){
  __pathCellEpoch=walkConnectivityEpoch;
  __pathCellGeneration++;
  if(__pathCellGeneration===0){__pathCellStamp.fill(0);__pathCellGeneration=1;}
 }
}
function __pathCellAt(k){
 if(__pathCellStamp[k]!==__pathCellGeneration){
  const x=k%GRID_W,z=(k-x)/GRID_W;
  __pathCellWalkable[k]=walkBlockReason(x,z)===''?1:0;
  __pathCellCost[k]=travelCost(grid[k]);
  __pathCellStamp[k]=__pathCellGeneration;
 }
 return k;
}
`;
  const findStart = src.indexOf(anchor);
  const findEndMarker = '\n// Multi-target Dijkstra';
  const findEnd = src.indexOf(findEndMarker, findStart);
  if (findEnd < 0) throw new Error('findPath end anchor missing');
  const original = src.slice(findStart, findEnd);
  // 保留原函数逐字结构，仅把邻格循环里的 walkable/closed/travelCost 替换为缓存查询。
  const oldLoop = "   const x=n.x+(d===0?1:d===1?-1:0),z=n.z+(d===2?1:d===3?-1:0),k=z*GRID_W+x;\n   if(!walkable(x,z)||closed[k])continue;\n   const ng=n.g+travelCost(grid[k]);";
  const newLoop = "   const x=n.x+(d===0?1:d===1?-1:0),z=n.z+(d===2?1:d===3?-1:0);\n   if(x<0||z<0||x>=GRID_W||z>=GRID_H)continue;\n   const k=z*GRID_W+x;\n   if(closed[k])continue;\n   __pathCellAt(k);\n   if(!__pathCellWalkable[k])continue;\n   const ng=n.g+__pathCellCost[k];";
  if (!original.includes(oldLoop)) throw new Error('findPath neighbor loop anchor missing');
  let replaced = original.replace(oldLoop, newLoop);
  replaced = replaced.replace(anchor, anchor + '__pathCellPrepare();');
  return src.slice(0, findStart) + helper + replaced + src.slice(findEnd);
};

const probePatch = `
(()=>{
 const P={findPathCalls:0,findPathOk:0,findPathEmpty:0,findPathMs:0,pathCells:0,heapPushes:0,heapPops:0,walkBlockReasonCalls:0,reachableCalls:0};
 const _fp=findPath;
 findPath=function(sx,sz,tx,tz){
  const t=performance.now();
  const r=_fp(sx,sz,tx,tz);
  P.findPathCalls++;P.findPathMs+=performance.now()-t;
  if(r&&r.length){P.findPathOk++;P.pathCells+=r.length;}else P.findPathEmpty++;
  return r;
 };
 const _pq=pathOpenQueue;
 pathOpenQueue=function(...a){
  const q=_pq.apply(this,a),push=q.push,shift=q.shift;
  q.push=function(n){P.heapPushes++;return push.call(q,n);};
  q.shift=function(){P.heapPops++;return shift.call(q);};
  return q;
 };
 const _wbr=walkBlockReason;
 walkBlockReason=function(x,z){P.walkBlockReasonCalls++;return _wbr(x,z);};
 const _ra=reachableApproach;
 reachableApproach=function(...a){P.reachableCalls++;return _ra.apply(this,a);};
 globalThis.__experimentProbe=P;return P;
})();
`;

const f3Patch = makeF3SourcePatch(36);
const sourcePatch = (src, sandbox) => {
  let out = f3Patch(src, sandbox);
  if (variant === 'candidate') out = candidateTransform(out);
  return out;
};

const tBoot0 = performance.now();
const {sim, api} = bootGame(seed, {nativeRaw: raw, tutorial: false, sourcePatch, experimentPatch: probePatch});
const bootMs = Math.round(performance.now() - tBoot0);
const probe = sim.experimentProbe;
const start = api.observe();
const t0 = performance.now();
const adv = api.advance(seconds);
const advanceMs = Math.round(performance.now() - t0);
if (!adv.ok) throw new Error('advance failed: ' + JSON.stringify(adv));
const end = api.observe();
const snap = api.snapshot();
const savedJson = JSON.parse(snap.raw);
delete savedJson.savedAt;
const rawHash = crypto.createHash('sha256').update(JSON.stringify(savedJson)).digest('hex');
// 去掉可能包含保存时间等非模拟字段，输出可对照的状态摘要。
const stateDigest = crypto.createHash('sha256').update(JSON.stringify({
  time: end.time, pop: end.population.count, cap: end.population.cap,
  food: round(end.resources.food, 4), wood: round(end.resources.wood, 4), stone: round(end.resources.stone, 4),
  tools: end.tools.stock, buildings: end.buildings.map(b => [b.id, b.type, b.x, b.z, b.complete, b.progress, b.variant || null, b.upgradeProgress ?? null]),
  resources: end.resources,
})).digest('hex');
const result = {
  kind: 'frosthold-f3-path-window', variant, seconds, seed,
  fixture: {path: path.basename(fixturePath), sha256: crypto.createHash('sha256').update(raw).digest('hex')},
  map: `${sim.GRID_W}x${sim.GRID_H}`,
  runtime: {bootMs, advanceMs, totalMs: Math.round(performance.now() - tBoot0)},
  probe: {...probe, findPathMs: round(probe.findPathMs, 1), heapPopsPerCall: round(probe.heapPops / Math.max(1, probe.findPathCalls), 1), heapPushesPerCall: round(probe.heapPushes / Math.max(1, probe.findPathCalls), 1)},
  start: {time: round(start.time), pop: start.population.count, cap: start.population.cap, day: start.year, season: start.seasonIndex},
  end: {time: round(end.time), pop: end.population.count, cap: end.population.cap, health: round(end.population.health, 1), food: round(end.resources.food), wood: round(end.resources.wood), stone: round(end.resources.stone), tools: end.tools.stock, counts: end.buildings.reduce((c, b) => (c[b.type] = (c[b.type] || 0) + 1, c), {})},
  snapshotSHA: rawHash, snapshotHashBasis: 'snapshot raw with savedAt removed', stateDigest,
};
fs.mkdirSync(path.dirname(outPath), {recursive: true});
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
