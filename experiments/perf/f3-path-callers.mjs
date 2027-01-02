// F3 36×36 合法 32 人存档：20 秒窗口内 findPath 调用来源与重复率诊断（只读探针）。
// 统计：调用者（栈顶前 3 个非 findPath 函数名）、成功/空路径、按 (epoch,start,target)
// 的精确唯一查询数、重复率、同 tick 重复率、同起点多终点/同终点多起点比例。
// 用法：
//   node experiments/perf/f3-path-callers.mjs [--seconds=20] [--out=experiments/fixtures/perf-f3-path-callers/summary.json]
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
const seed = Number(param('seed') || 719);
const outPath = param('out') || path.resolve(import.meta.dirname, '../fixtures/perf-f3-path-callers/summary.json');
const raw = fs.readFileSync(fixturePath, 'utf8');
const round = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;

const probePatch = `
(()=>{
 const rd=(v,d=4)=>Math.round(v*10**d)/10**d;
 const P={calls:0,ok:0,empty:0,pathCells:0,ms:0,reserveCalls:0,reserveOk:0,reserveFail:0,reserveFailKinds:{},stockNull:0,stockCalls:0};
 const callers=new Map(),callerChains=new Map(),byFirstFrame=new Map();
 const exact=new Map(),cellPair=new Map(),sameTick=new Map(),startTargets=new Map(),targetStarts=new Map(),startCalls=new Map(),targetCalls=new Map();
 const samples=[];
 function frameNames(err){
  const out=[];
  const lines=String(err&&err.stack||'').split('\\n').slice(1);
  for(const line of lines){
   const m=line.match(/at\\s+(?:(?:async\\s+)?([^\\s(]+)\\s*\\()?/);
   let name=m&&m[1]?m[1]:'<anon>';
   out.push(name);
  }
  return out;
 }
 const _fp=findPath;
 findPath=function(sx,sz,tx,tz){
  const t=performance.now();
  let frames=[];
  try{frames=frameNames(new Error());}catch(e){}
  // 跳过探针自身 findPath 帧；保留真实调用者与上两级派工帧。
  const named=frames.filter((n,i)=>!(i<=1&&n==='findPath'));
  const top=named[0]||'<unknown>',chain=named.slice(0,3).join(' < ');
  P.calls++;
  const r=_fp(sx,sz,tx,tz);
  P.ms+=performance.now()-t;
  if(r&&r.length){P.ok++;P.pathCells+=r.length;}else P.empty++;
  const W=GRID_W,H=GRID_H;
  const x0=Math.max(0,Math.min(W-1,Math.floor(sx+HALF_W))),z0=Math.max(0,Math.min(H-1,Math.floor(sz+HALF_H)));
  const x1=Math.max(0,Math.min(W-1,Math.floor(tx+HALF_W))),z1=Math.max(0,Math.min(H-1,Math.floor(tz+HALF_H)));
  const a=z0*W+x0,b=z1*W+x1,ep=walkConnectivityEpoch,tick=Math.round(gameTime*100);
  callers.set(top,(callers.get(top)||0)+1);
  callerChains.set(chain,(callerChains.get(chain)||0)+1);
  exact.set(ep+'|'+a+'|'+b,(exact.get(ep+'|'+a+'|'+b)||0)+1);
  cellPair.set(a+'|'+b,(cellPair.get(a+'|'+b)||0)+1);
  sameTick.set(tick+'|'+ep+'|'+a+'|'+b,(sameTick.get(tick+'|'+ep+'|'+a+'|'+b)||0)+1);
  let st=startTargets.get(a);if(!st){st=new Set();startTargets.set(a,st);}st.add(b);
  let ts=targetStarts.get(b);if(!ts){ts=new Set();targetStarts.set(b,ts);}ts.add(a);
  startCalls.set(a,(startCalls.get(a)||0)+1);targetCalls.set(b,(targetCalls.get(b)||0)+1);
  if(samples.length<20)samples.push(chain);
  return r;
 };
 const _reserve=reserveLot;
 reserveLot=function(v,l,path){
  P.reserveCalls++;
  const ok=_reserve(v,l,path);
  if(ok)P.reserveOk++;else{
   P.reserveFail++;
   const k=(l.dest?'dest':l.mill?'mill':l.foodKind?'food':'other')+':'+(l.worker?'worker':'unclaimed');
   P.reserveFailKinds[k]=(P.reserveFailKinds[k]||0)+1;
  }
  return ok;
 };
 const _stock=stockpileApproach;
 stockpileApproach=function(v,anyStore){
  P.stockCalls++;
  const r=_stock(v,anyStore);
  if(!r)P.stockNull++;
  return r;
 };
 function topMap(map,n=15){return [...map.entries()].sort((a,b)=>b[1]-a[1]).slice(0,n).map(([k,v])=>({key:k,count:v}));}
 globalThis.__experimentProbe={
  result(){
   let exactRepeated=0;for(const v of exact.values())exactRepeated+=v-1;
   let sameTickRepeated=0;for(const v of sameTick.values())sameTickRepeated+=v-1;
   let pairRepeated=0;for(const v of cellPair.values())pairRepeated+=v-1;
   let startMultiCalls=0;for(const [a,set] of startTargets)if(set.size>1)startMultiCalls+=startCalls.get(a)||0;
   let targetMultiCalls=0;for(const [b,set] of targetStarts)if(set.size>1)targetMultiCalls+=targetCalls.get(b)||0;
   return {
    calls:P.calls,ok:P.ok,empty:P.empty,pathCells:P.pathCells,ms:Math.round(P.ms*10)/10,
    reserveCalls:P.reserveCalls,reserveOk:P.reserveOk,reserveFail:P.reserveFail,reserveFailKinds:P.reserveFailKinds,stockCalls:P.stockCalls,stockNull:P.stockNull,
    topCallers:topMap(callers,20),topCallerChains:topMap(callerChains,20),
    distinctExact:exact.size,exactRepeatedCalls:exactRepeated,exactRepeatedRate:rd(exactRepeated/Math.max(1,P.calls),4),
    distinctCellPairs:cellPair.size,cellPairRepeatedCalls:pairRepeated,cellPairRepeatedRate:rd(pairRepeated/Math.max(1,P.calls),4),
    distinctSameTick:sameTick.size,sameTickRepeatedCalls:sameTickRepeated,sameTickRepeatedRate:rd(sameTickRepeated/Math.max(1,P.calls),4),
    distinctStartCells:startTargets.size,distinctTargetCells:targetStarts.size,
    startMultiTargetShare:rd(startMultiCalls/Math.max(1,P.calls),4),targetMultiStartShare:rd(targetMultiCalls/Math.max(1,P.calls),4),
    sampleCallerChains:samples,
   };
  }
 };
})();
`;

const f3Patch = makeF3SourcePatch(36);
const tBoot0 = performance.now();
const {sim, api} = bootGame(seed, {nativeRaw: raw, tutorial: false, sourcePatch: f3Patch, experimentPatch: probePatch});
const bootMs = Math.round(performance.now() - tBoot0);
const start = api.observe();
const t0 = performance.now();
const adv = api.advance(seconds);
const advanceMs = Math.round(performance.now() - t0);
if (!adv.ok) throw new Error('advance failed: ' + JSON.stringify(adv));
const end = api.observe();
const snap = api.snapshot();
const savedJson = JSON.parse(snap.raw); delete savedJson.savedAt;
const snapshotHash = crypto.createHash('sha256').update(JSON.stringify(savedJson)).digest('hex');
const probe = sim.experimentProbe.result();
const result = {
  kind: 'frosthold-f3-path-callers', seconds, seed,
  fixture: {path: path.basename(fixturePath), sha256: crypto.createHash('sha256').update(raw).digest('hex')},
  map: `${sim.GRID_W}x${sim.GRID_H}`,
  runtime: {bootMs, advanceMs, totalMs: Math.round(performance.now() - tBoot0)},
  start: {time: round(start.time), pop: start.population.count, cap: start.population.cap},
  end: {time: round(end.time), pop: end.population.count, cap: end.population.cap, health: round(end.population.health, 1), food: round(end.resources.food), wood: round(end.resources.wood), stone: round(end.resources.stone)},
  snapshotHash, probe,
  notes: [
    'exact key = (walkConnectivityEpoch,startCell,targetCell); sameTick key = (round(gameTime*100),epoch,start,target).',
    'topCallers 为栈顶非 findPath 函数名；topCallerChains 为前三个调用帧。',
    '路径采用情况：本脚本只统计 findPath 直接调用来源；经 reachableApproach 多目标 Dijkstra 的候选评估不在 findPath 计数内。'
  ],
};
fs.mkdirSync(path.dirname(outPath), {recursive: true});
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
