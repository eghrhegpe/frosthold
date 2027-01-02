// 36×36 F3 合法 32 人存档的 findPath 搜索工作区优化对照（20 秒固定窗口）。
// 变体：
//   baseline      原实现
//   workspace     Generation Stamp 复用 came/cost/closed 数组（每次搜索不再分配 16.8KB）
//   heap          稳定最小堆改用并行 TypedArray（格子编号/g/f/插入序），保留原 (f,order) tie-break 与东/西/南/北顺序
//   workspace+heap 两者联合
//   candidate     上一轮已验证的通行性/移动成本 epoch 缓存（保留作对照）
// --probe=on 会包裹 findPath/pathOpenQueue/walkBlockReason 计数（含 findPath 探针耗时）；
// --probe=off 不注入探针，只测无探针墙钟耗时与最终状态/快照 SHA。所有变体只在内存中改源码，不改 src/。
//
// 用法：
//   node experiments/perf/f3-search-opt.mjs --variant=baseline --probe=on --out=...
//   node experiments/perf/f3-search-opt.mjs --variant=workspace+heap --probe=off --out=...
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
const probeOn = param('probe') !== 'off';
const outPath = param('out') || path.resolve(import.meta.dirname, `../fixtures/perf-f3-search-opt/${variant}-${probeOn ? 'probe' : 'timing'}.json`);
const seed = Number(param('seed') || 719);
const raw = fs.readFileSync(fixturePath, 'utf8');
const round = (v, d = 2) => Number.isFinite(v) ? Number(v.toFixed(d)) : v;

const anchor = 'function findPath(sx,sz,tx,tz){';
const endMarker = '\n// Multi-target Dijkstra';

const candidateCacheTransform = src => {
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
  const findEnd = src.indexOf(endMarker, findStart);
  if (findEnd < 0) throw new Error('findPath end anchor missing');
  const original = src.slice(findStart, findEnd);
  const oldLoop = "   const x=n.x+(d===0?1:d===1?-1:0),z=n.z+(d===2?1:d===3?-1:0),k=z*GRID_W+x;\n   if(!walkable(x,z)||closed[k])continue;\n   const ng=n.g+travelCost(grid[k]);";
  const newLoop = "   const x=n.x+(d===0?1:d===1?-1:0),z=n.z+(d===2?1:d===3?-1:0);\n   if(x<0||z<0||x>=GRID_W||z>=GRID_H)continue;\n   const k=z*GRID_W+x;\n   if(closed[k])continue;\n   __pathCellAt(k);\n   if(!__pathCellWalkable[k])continue;\n   const ng=n.g+__pathCellCost[k];";
  if (!original.includes(oldLoop)) throw new Error('findPath neighbor loop anchor missing');
  let replaced = original.replace(oldLoop, newLoop).replace(anchor, anchor + '__pathCellPrepare();');
  return src.slice(0, findStart) + helper + replaced + src.slice(findEnd);
};

// 生成 workspace / heap / workspace+heap 的 findPath 替换实现。
// 关键：持久工作区与紧凑堆状态放进 IIFE 闭包（不是顶层 var/globalThis），
// 避免 vm 经典脚本把顶层 var 变成全局属性查找，同时贴近浏览器 ES module 的模块作用域性能。
const searchOptTransform = src => {
  const useWs = variant === 'workspace' || variant === 'workspace+heap';
  const useHeap = variant === 'heap' || variant === 'workspace+heap' || variant === 'precheck+heap';
  if (!useWs && !useHeap) return src;
  if (!src.includes(anchor)) throw new Error('findPath anchor missing');
  const findStart = src.indexOf(anchor);
  const findEnd = src.indexOf(endMarker, findStart);
  if (findEnd < 0) throw new Error('findPath end anchor missing');
  const incPush = probeOn ? '__optPushes++;' : '';
  const incPop = probeOn ? '__optPops++;' : '';
  const wsDecl = useWs ? `
 let __optWsSize=0,__optWsGen=0;
 let __optStamp=null,__optClosedStamp=null,__optCame=null,__optCost=null;
 function __optEnsureWs(size){
  if(__optWsSize!==size){__optWsSize=size;__optStamp=new Uint32Array(size);__optClosedStamp=new Uint32Array(size);__optCame=new Int32Array(size);__optCost=new Float64Array(size);__optWsGen=0;}
  __optWsGen++;
  if(__optWsGen===0){__optStamp.fill(0);__optClosedStamp.fill(0);__optWsGen=1;}
  return __optWsGen;
 }` : '';
  const heapDecl = useHeap ? `
 let __optPushes=0,__optPops=0;
 let __optHeapK=null,__optHeapG=null,__optHeapF=null,__optHeapO=null,__optHeapCap=0,__optHeapSize=0,__optHeapSeq=0,__optPopG=0;
 function __optHeapReset(){__optHeapSize=0;__optHeapSeq=0;}
 function __optHeapEnsure(n){
  if(__optHeapCap>=n)return;
  let cap=__optHeapCap||256;while(cap<n)cap*=2;
  __optHeapK=new Int32Array(cap);__optHeapG=new Float64Array(cap);__optHeapF=new Float64Array(cap);__optHeapO=new Uint32Array(cap);__optHeapCap=cap;
 }
 function __optHeapPush(k,g,f){
  __optHeapEnsure(__optHeapSize+1);
  const o=__optHeapSeq++;
  let i=__optHeapSize++;
  while(i>0){
   const p=(i-1)>>1,pf=__optHeapF[p],po=__optHeapO[p];
   if(pf<f||(pf===f&&po<o))break;
   __optHeapK[i]=__optHeapK[p];__optHeapG[i]=__optHeapG[p];__optHeapF[i]=__optHeapF[p];__optHeapO[i]=__optHeapO[p];i=p;
  }
  __optHeapK[i]=k;__optHeapG[i]=g;__optHeapF[i]=f;__optHeapO[i]=o;
  ${incPush}
 }
 function __optHeapPop(){
  if(__optHeapSize===0)return -1;
  const top=__optHeapK[0];__optPopG=__optHeapG[0];
  const last=--__optHeapSize;
  if(last>0){
   const k=__optHeapK[last],g=__optHeapG[last],f=__optHeapF[last],o=__optHeapO[last];
   let i=0;
   while(true){
    let l=i*2+1;if(l>=last)break;
    let r=l+1,c=l;
    if(r<last){const rf=__optHeapF[r],lf=__optHeapF[l];if(rf<lf||(rf===lf&&__optHeapO[r]<__optHeapO[l]))c=r;}
    const cf=__optHeapF[c],co=__optHeapO[c];
    if(f<cf||(f===cf&&o<co))break;
    __optHeapK[i]=__optHeapK[c];__optHeapG[i]=__optHeapG[c];__optHeapF[i]=__optHeapF[c];__optHeapO[i]=__optHeapO[c];i=c;
   }
   __optHeapK[i]=k;__optHeapG[i]=g;__optHeapF[i]=f;__optHeapO[i]=o;
  }
  ${incPop}
  return top;
 }` : '';
  const bodyTop = `function findPath(sx,sz,tx,tz){
 const toCell=(x,z)=>({x:clamp(Math.floor(x+HALF_W),0,GRID_W-1),z:clamp(Math.floor(z+HALF_H),0,GRID_H-1)});
 const rawS=toCell(sx,sz),rawG=toCell(tx,tz),s0=nearestWalkableCell(rawS.x,rawS.z),goal=nearestWalkableCell(rawG.x,rawG.z);
 if(!s0||!goal)return [];
 const hStep=hasStoneRoad?STONE_ROAD_TRAVEL_COST:.82;
 const size=GRID_W*GRID_H,start=s0.z*GRID_W+s0.x,target=goal.z*GRID_W+goal.x;`;
  let body;
  if (useWs && useHeap) {
    body = `${bodyTop}
 const gen=__optEnsureWs(size);__optHeapReset();
 __optStamp[start]=gen;__optCame[start]=-1;__optCost[start]=0;
 __optHeapPush(start,0,hStep*(Math.abs(goal.x-s0.x)+Math.abs(goal.z-s0.z)));
 while(__optHeapSize){
  const nk=__optHeapPop();if(nk<0)break;
  if(__optClosedStamp[nk]===gen)continue;
  if(nk===target){
   const path=[];
   for(let k=nk;k>=0;k=__optCame[k])path.push({x:k%GRID_W-HALF_W+.5,z:Math.floor(k/GRID_W)-HALF_H+.5});
   return path.reverse();
  }
  __optClosedStamp[nk]=gen;
  const nx=nk%GRID_W,nz=(nk-nx)/GRID_W,ngBase=__optPopG;
  for(let d=0;d<4;d++){
   const x=nx+(d===0?1:d===1?-1:0),z=nz+(d===2?1:d===3?-1:0),k=z*GRID_W+x;
   if(!walkable(x,z)||__optClosedStamp[k]===gen)continue;
   const ng=ngBase+travelCost(grid[k]);
   if(__optStamp[k]!==gen||ng<__optCost[k]){
    __optStamp[k]=gen;__optCost[k]=ng;__optCame[k]=nk;
    __optHeapPush(k,ng,ng+hStep*(Math.abs(goal.x-x)+Math.abs(goal.z-z)));
   }
  }
 }
 return [];
}`;
  } else if (useWs) {
    body = `${bodyTop}
 const gen=__optEnsureWs(size);
 const open=pathOpenQueue();
 __optStamp[start]=gen;__optCame[start]=-1;__optCost[start]=0;
 open.push({...s0,g:0,f:hStep*(Math.abs(goal.x-s0.x)+Math.abs(goal.z-s0.z))});
 while(open.length){
  const n=open.shift(),nk=n.z*GRID_W+n.x;
  if(__optClosedStamp[nk]===gen)continue;
  if(nk===target){
   const path=[];
   for(let k=nk;k>=0;k=__optCame[k])path.push({x:k%GRID_W-HALF_W+.5,z:Math.floor(k/GRID_W)-HALF_H+.5});
   return path.reverse();
  }
  __optClosedStamp[nk]=gen;
  for(let d=0;d<4;d++){
   const x=n.x+(d===0?1:d===1?-1:0),z=n.z+(d===2?1:d===3?-1:0),k=z*GRID_W+x;
   if(!walkable(x,z)||__optClosedStamp[k]===gen)continue;
   const ng=n.g+travelCost(grid[k]);
   if(__optStamp[k]!==gen||ng<__optCost[k]){
    __optStamp[k]=gen;__optCost[k]=ng;__optCame[k]=nk;
    open.push({x,z,g:ng,f:ng+hStep*(Math.abs(goal.x-x)+Math.abs(goal.z-z))});
   }
  }
 }
 return [];
}`;
  } else { // heap only: keep per-call typed arrays as baseline
    body = `${bodyTop}
 const came=new Int32Array(size).fill(-1),cost=new Float64Array(size).fill(Infinity),closed=new Uint8Array(size);
 __optHeapReset();
 cost[start]=0;
 __optHeapPush(start,0,hStep*(Math.abs(goal.x-s0.x)+Math.abs(goal.z-s0.z)));
 while(__optHeapSize){
  const nk=__optHeapPop();if(nk<0)break;
  if(closed[nk])continue;
  if(nk===target){
   const path=[];
   for(let k=nk;k>=0;k=came[k])path.push({x:k%GRID_W-HALF_W+.5,z:Math.floor(k/GRID_W)-HALF_H+.5});
   return path.reverse();
  }
  closed[nk]=1;
  const nx=nk%GRID_W,nz=(nk-nx)/GRID_W,ngBase=__optPopG;
  for(let d=0;d<4;d++){
   const x=nx+(d===0?1:d===1?-1:0),z=nz+(d===2?1:d===3?-1:0),k=z*GRID_W+x;
   if(!walkable(x,z)||closed[k])continue;
   const ng=ngBase+travelCost(grid[k]);
   if(ng<cost[k]){
    cost[k]=ng;came[k]=nk;
    __optHeapPush(k,ng,ng+hStep*(Math.abs(goal.x-x)+Math.abs(goal.z-z)));
   }
  }
 }
 return [];
}`;
  }
  const tail = useHeap ? `
 const fn=findPath;fn.__optStats={get pushes(){return __optPushes},get pops(){return __optPops}};return fn;` : `\n return findPath;`;
  const replacement = `var findPath=(function(){${wsDecl}${heapDecl}\n${body}${tail}\n})();`;
  return src.slice(0, findStart) + replacement + src.slice(findEnd);
};

// A 专项根因修复候选：在 offerPickupScan 里先确认食物批次存在可交付站位，再算 pickupRoute。
// 对应 reserveLot 的食物分支（无 dest/mill 时 stockpileApproach 必须非空），不改认领与派工规则。
const precheckTransform = src => {
  if (src.includes('foodPickupApproachAvailable(l)')) return src;
  const re = /^([ \t]*)const ap=pickupRoute\(v,l\);\n([ \t]*)if\(ap&&reserveLot\(v,l,ap\.path\)\)return true;$/gm;
  let count = 0;
  const out = src.replace(re, (m, ind) => {
    count++;
    return ind + "if(l.foodKind&&!l.dest&&!l.mill&&!stockpileApproach({x:l.x,z:l.z,lot:l}))continue;\n" +
      ind + "const ap=pickupRoute(v,l);\n" +
      ind + "if(ap&&reserveLot(v,l,ap.path))return true;";
  });
  if (count === 0 && src.includes("Match reserveLot's food destination gate before paying for A*.")) return src;
  if (count < 2) throw new Error('offerPickupScan pickupRoute anchors missing: ' + count);
  return out;
};

// 候选：同一 dispatch tick 内共享食物交付可行性结果；markDispatchDirty 会清空该缓存。
const pickupMemoTransform = src => {
  const re = /^([ \t]*)if\(l\.foodKind&&!l\.dest&&!l\.mill&&!stockpileApproach\(\{x:l\.x,z:l\.z,lot:l\}\)\)continue;$/gm;
  let count = 0;
  const out = src.replace(re, (m, ind) => {
    count++;
    return ind + "if(l.foodKind&&!l.dest&&!l.mill&&!memoDispatchRead('foodPickupApproach:'+l.id,()=>stockpileApproach({x:l.x,z:l.z,lot:l})))continue;";
  });
  if (count === 0 && src.includes('foodPickupApproachAvailable(l)')) return src;
  if (count !== 2) throw new Error('expected 2 food precheck anchors for memo, got ' + count);
  return out;
};

const probePatch = `
(()=>{
 const P={findPathCalls:0,findPathOk:0,findPathEmpty:0,findPathMs:0,pathCells:0,heapPushes:0,heapPops:0,openQueuePushes:0,openQueuePops:0,walkBlockReasonCalls:0,reachableCalls:0};
 const _fp=findPath;
 findPath=function(sx,sz,tx,tz){
  const t=performance.now();
  const opt=_fp.__optStats;
  const bp=opt?opt.pushes:0,bpop=opt?opt.pops:0;
  const r=_fp(sx,sz,tx,tz);
  if(opt){P.heapPushes+=opt.pushes-bp;P.heapPops+=opt.pops-bpop;}
  P.findPathCalls++;P.findPathMs+=performance.now()-t;
  if(r&&r.length){P.findPathOk++;P.pathCells+=r.length;}else P.findPathEmpty++;
  return r;
 };
 const _pq=pathOpenQueue;
 pathOpenQueue=function(...a){
  const q=_pq.apply(this,a),push=q.push,shift=q.shift;
  q.push=function(n){P.heapPushes++;P.openQueuePushes++;return push.call(q,n);};
  q.shift=function(){P.heapPops++;P.openQueuePops++;return shift.call(q);};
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
  if (variant === 'candidate') out = candidateCacheTransform(out);
  else {
    out = searchOptTransform(out);
    if (variant === 'precheck' || variant === 'precheck+heap') out = precheckTransform(out);
    if (variant === 'precheck+memo') out = pickupMemoTransform(out);
  }
  return out;
};

const tBoot0 = performance.now();
const {sim, api} = bootGame(seed, {nativeRaw: raw, tutorial: false, sourcePatch, experimentPatch: probeOn ? probePatch : undefined});
const bootMs = Math.round(performance.now() - tBoot0);
const probe = probeOn ? sim.experimentProbe : null;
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
const stateDigest = crypto.createHash('sha256').update(JSON.stringify({
  time: end.time, pop: end.population.count, cap: end.population.cap,
  food: round(end.resources.food, 4), wood: round(end.resources.wood, 4), stone: round(end.resources.stone, 4),
  tools: end.tools.stock, buildings: end.buildings.map(b => [b.id, b.type, b.x, b.z, b.complete, b.progress, b.variant || null, b.upgradeProgress ?? null]),
  resources: end.resources,
})).digest('hex');
const result = {
  kind: 'frosthold-f3-search-opt', variant, probe: probeOn ? 'on' : 'off', seconds, seed,
  fixture: {path: path.basename(fixturePath), sha256: crypto.createHash('sha256').update(raw).digest('hex')},
  map: `${sim.GRID_W}x${sim.GRID_H}`,
  runtime: {bootMs, advanceMs, totalMs: Math.round(performance.now() - tBoot0)},
  probeStats: probe ? {
    findPathCalls: probe.findPathCalls, findPathOk: probe.findPathOk, findPathEmpty: probe.findPathEmpty,
    findPathMs: round(probe.findPathMs, 1), pathCells: probe.pathCells,
    heapPushes: probe.heapPushes, heapPops: probe.heapPops,
    openQueuePushes: probe.openQueuePushes, openQueuePops: probe.openQueuePops,
    walkBlockReasonCalls: probe.walkBlockReasonCalls, reachableCalls: probe.reachableCalls,
    heapPushesPerCall: round(probe.heapPushes / Math.max(1, probe.findPathCalls), 1),
    heapPopsPerCall: round(probe.heapPops / Math.max(1, probe.findPathCalls), 1),
  } : null,
  start: {time: round(start.time), pop: start.population.count, cap: start.population.cap, day: start.year, season: start.seasonIndex},
  end: {time: round(end.time), pop: end.population.count, cap: end.population.cap, health: round(end.population.health, 1), food: round(end.resources.food), wood: round(end.resources.wood), stone: round(end.resources.stone), tools: end.tools.stock, counts: end.buildings.reduce((c, b) => (c[b.type] = (c[b.type] || 0) + 1, c), {})},
  snapshotSHA: rawHash, snapshotHashBasis: 'snapshot raw with savedAt removed', stateDigest,
};
fs.mkdirSync(path.dirname(outPath), {recursive: true});
fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
