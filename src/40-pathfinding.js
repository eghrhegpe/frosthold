// Grid A* for point-to-point trips.
// 猎猎批次原子交付：肉与皮革必须整批同进同出，不能只凭 1 格仓容拆走肉再提前记皮革。
function lotDeliveryNeed(l){return l&&l.kind==='hunter'?(l.amount||0):Math.min(l?.amount??0,2)}
function walkable(x,z){return !walkBlockReason(x,z)}
function nearestWalkableCell(cx,cz,maxRadius=7){
 const sx=clamp(cx,0,GRID_W-1),sz=clamp(cz,0,GRID_H-1);
 if(walkable(sx,sz))return {x:sx,z:sz};
 for(let r=1;r<=maxRadius;r++){
  let best=null,bestD=Infinity;
  for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){
   if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
   const x=sx+dx,z=sz+dz;if(!walkable(x,z))continue;
   const d=dx*dx+dz*dz;if(d<bestD){best={x,z};bestD=d}
  }
  if(best)return best;
 }
 return null;
}
function travelCost(t){
 return buildingDefs[t.build?.type]?.walkCost??(t.road?(t.roadStone?STONE_ROAD_TRAVEL_COST:.82):1);
}
function inField(x,z){
 return isField(grid[Math.floor(z+HALF_H)*GRID_W+Math.floor(x+HALF_W)]?.build);
}
// Equal scores retain the insertion order of the previous stable sort.
// scoreKey is "f" for A* and "g" for multi-target Dijkstra.
function pathOpenQueue(scoreKey='f'){
 const heap=[];let order=0;
 const less=(a,b)=>a[scoreKey]<b[scoreKey]||(a[scoreKey]===b[scoreKey]&&a.order<b.order);
 return {
  get length(){return heap.length},
  peek(){return heap[0]},
  push(n){
   n.order=order++;
   let i=heap.length;heap.push(n);
   while(i>0){const p=(i-1)>>1;if(!less(n,heap[p]))break;heap[i]=heap[p];i=p}
   heap[i]=n;
  },
  shift(){
   const root=heap[0],last=heap.pop();
   if(heap.length){
    let i=0;
    while(i*2+1<heap.length){
     let j=i*2+1;
     if(j+1<heap.length&&less(heap[j+1],heap[j]))j++;
     if(!less(heap[j],last))break;
     heap[i]=heap[j];i=j;
    }
    heap[i]=last;
   }
   return root;
  }
 };
}
// Single source of truth for terrain/building passability and the human-readable reason.
function walkBlockReason(x,z){
 if(x<0||z<0||x>=GRID_W||z>=GRID_H)return 'outside_map';
 const t=grid[z*GRID_W+x];
 if(!t)return 'outside_map';
 if(t.type==='rock')return 'rock';
 if(t.type==='water'&&!t.bridge)return 'water';
 if(t.build&&!buildingLane(t))return 'occupied';
 return '';
}

// R3：reachableApproach 的四邻接连通分量缓存。
// 标签 0 同时表示界外/岩石/水/非巷道建筑格等不可走格；可走分量从 1 开始。
// 拓扑写入点必须调用 invalidateWalkConnectivity()；stepWorld 推进 gameTime 时也会
// 保守重建，因此漏掉的跨 tick 外部写入不会跨模拟时间复用旧标签。
// 30-bootstrap-input 会在本文件初始化前调用 placeBuilding/seedBuild，因此这里用
// var 提升；早期失效只记录“尚无标签”，40 初始化时会把计数重置为 0。
var walkConnectivityCache=null;
var walkConnectivityEpoch=0;
var reachabilityStats={
 calls:0,
 siteCalls:0,
 legacyCalls:0,
 candidateInputs:0,
 candidateGoals:0,
 prunedGoals:0,
 earlyNullAfterPrune:0,
 componentBuilds:0,
 invalidations:0,
 lastComponentCount:0,
 lastWalkableCells:0,
 lastLargestComponentCells:0,
 lastLargestComponentRatio:0
};
var workStationIndex=null;
// Epoch for dispatch queries that depend on spatial station/crowd occupancy
// (food pickup destination feasibility). A cached false is unsafe after a
// topology change, a work-station arrival nudge, or removal of an occupied
// work/return/toSupply spot; a cached true is still checked by reserveLot.
// Batch begin/end only recycle the spatial index, not the dispatch facts.
var workStationStateEpoch=0;
function bumpWorkStationStateEpoch(){workStationStateEpoch++;}
function resetWorkStationIndex(reason='topology'){workStationIndex=null;}
// Occupancy points visible to stockpileApproach's other-villager crowd scan.
function workCrowdPoint(v){
 const p=workStationPoint(v);
 if(p)return p;
 if(v&&['return','toSupply'].includes(v.state)&&v.path?.length)return v.path.at(-1);
 return null;
}
function noteWorkCrowdPointChange(prev,next){
 if(!prev)return false;
 const moved=!next||Math.abs(next.x-prev.x)>1e-4||Math.abs(next.z-prev.z)>1e-4;
 if(moved)bumpWorkStationStateEpoch();
 return moved;
}
function invalidateWalkConnectivity(reason='topology'){
 if(!Number.isFinite(walkConnectivityEpoch))walkConnectivityEpoch=0;
 walkConnectivityEpoch++;
 walkConnectivityCache=null;
 bumpWorkStationStateEpoch();
 resetWorkStationIndex(reason);
 if(reachabilityStats)reachabilityStats.invalidations++;
}
function buildWalkConnectivity(){
 const width=GRID_W,height=GRID_H,total=width*height;
 const labels=new Int32Array(total);
 const queue=new Int32Array(total);
 let componentCount=0,walkableCells=0,largestCells=0;
 for(let seed=0;seed<total;seed++){
  if(labels[seed]!==0||!walkable(seed%width,Math.floor(seed/width)))continue;
  const component=++componentCount;
  let head=0,tail=0,size=0;
  queue[tail++]=seed;
  labels[seed]=component;
  while(head<tail){
   const k=queue[head++];
   const x=k%width,z=(k-x)/width;
   size++;
   if(x>0){const nk=k-1;if(labels[nk]===0&&walkable(x-1,z)){labels[nk]=component;queue[tail++]=nk}}
   if(x+1<width){const nk=k+1;if(labels[nk]===0&&walkable(x+1,z)){labels[nk]=component;queue[tail++]=nk}}
   if(z>0){const nk=k-width;if(labels[nk]===0&&walkable(x,z-1)){labels[nk]=component;queue[tail++]=nk}}
   if(z+1<height){const nk=k+width;if(labels[nk]===0&&walkable(x,z+1)){labels[nk]=component;queue[tail++]=nk}}
  }
  walkableCells+=size;
  if(size>largestCells)largestCells=size;
 }
 const cache={
  labels,width,height,gameTime:Number.isFinite(gameTime)?gameTime:0,epoch:walkConnectivityEpoch,
  componentCount,walkableCells,largestCells,
  largestComponentRatio:walkableCells?largestCells/walkableCells:0
 };
 walkConnectivityCache=cache;
 reachabilityStats.componentBuilds++;
 reachabilityStats.lastComponentCount=componentCount;
 reachabilityStats.lastWalkableCells=walkableCells;
 reachabilityStats.lastLargestComponentCells=largestCells;
 reachabilityStats.lastLargestComponentRatio=cache.largestComponentRatio;
 return cache;
}
function ensureWalkConnectivity(){
 if(walkConnectivityCache&&walkConnectivityCache.width===GRID_W&&walkConnectivityCache.height===GRID_H&&
    walkConnectivityCache.epoch===walkConnectivityEpoch&&
    walkConnectivityCache.gameTime===(Number.isFinite(gameTime)?gameTime:0))return walkConnectivityCache;
 return buildWalkConnectivity();
}
if(p2&&typeof p2==='object'){
 p2.reachability=p2.reachability||{};
 p2.reachability.setPruneDisabled=(disabled)=>{
  p2.reachability.pruneDisabled=!!disabled;
  return p2.reachability.pruneDisabled;
 };
 p2.reachability.isDisabled=()=>!!p2.reachability.pruneDisabled;
 p2.reachability.invalidate=()=>invalidateWalkConnectivity('test-or-external');
 p2.reachability.stats=()=>({...reachabilityStats});
 p2.reachability.resetStats=()=>{
  for(const key of Object.keys(reachabilityStats))reachabilityStats[key]=0;
 };
}
function findPath(sx,sz,tx,tz){
 const toCell=(x,z)=>({x:clamp(Math.floor(x+HALF_W),0,GRID_W-1),z:clamp(Math.floor(z+HALF_H),0,GRID_H-1)});
 const rawS=toCell(sx,sz),rawG=toCell(tx,tz),s0=nearestWalkableCell(rawS.x,rawS.z),goal=nearestWalkableCell(rawG.x,rawG.z);
 if(!s0||!goal)return [];
 const hStep=hasStoneRoad?STONE_ROAD_TRAVEL_COST:.82;
 const size=GRID_W*GRID_H,start=s0.z*GRID_W+s0.x,target=goal.z*GRID_W+goal.x;
 const open=pathOpenQueue(),came=new Int32Array(size).fill(-1),cost=new Float64Array(size).fill(Infinity),closed=new Uint8Array(size);
 cost[start]=0;open.push({...s0,g:0,f:hStep*(Math.abs(goal.x-s0.x)+Math.abs(goal.z-s0.z))});
 while(open.length){
  const n=open.shift(),nk=n.z*GRID_W+n.x;
  if(closed[nk])continue;
  if(nk===target){
   const path=[];
   for(let k=nk;k>=0;k=came[k])path.push({x:k%GRID_W-HALF_W+.5,z:Math.floor(k/GRID_W)-HALF_H+.5});
   return path.reverse();
  }
  closed[nk]=1;
  // Match the original east, west, south, north insertion order.
  for(let d=0;d<4;d++){
   const x=n.x+(d===0?1:d===1?-1:0),z=n.z+(d===2?1:d===3?-1:0),k=z*GRID_W+x;
   if(!walkable(x,z)||closed[k])continue;
   const ng=n.g+travelCost(grid[k]);
   if(ng<cost[k]){cost[k]=ng;came[k]=nk;open.push({x,z,g:ng,f:ng+hStep*(Math.abs(goal.x-x)+Math.abs(goal.z-z))})}
  }
 }
 return [];
}
// Multi-target Dijkstra: search once for the nearest reachable work tile.
// The previous implementation ran a full A* separately for every perimeter tile;
// several idle villagers doing that every simulation tick could stall the whole page.
// extraCostOf 只能返回非负的附加选择成本：总分 = pathCost + extraCost。因此 g <= 总分，
// open 中最小 g 已大于当前最佳总分时可安全提前终止。需要负奖励/倍率评分时不要传入这里。
function reachableApproach(v,candidates,site=null,accept=null,extraCostOf=null){
 reachabilityStats.calls++;
 if(site!==null)reachabilityStats.siteCalls++;
 if(site!==null||(p2&&p2.reachability&&p2.reachability.isDisabled&&p2.reachability.isDisabled())){
  reachabilityStats.legacyCalls++;
  return reachableApproachLegacy(v,candidates,site,accept,extraCostOf);
 }
 return reachableApproachPruned(v,candidates,site,accept,extraCostOf);
}
function reachableApproachLegacy(v,candidates,site=null,accept=null,extraCostOf=null){
 // Only the clearing crew can cross its own unfinished footprint.
 function passable(x,z){
  if(walkable(x,z))return true;
  if(!site||x<0||z<0||x>=GRID_W||z>=GRID_H)return false;
  const t=grid[z*GRID_W+x];
  return t.build===site&&t.type!=='rock'&&t.type!=='water';
 }
 const goals=new Map();
 for(const p of candidates){reachabilityStats.candidateInputs++;const gx=Math.floor(p.x+HALF_W),gz=Math.floor(p.z+HALF_H);if(!passable(gx,gz))continue;const t=grid[gz*GRID_W+gx];if(t){goals.set(gz*GRID_W+gx,{...p,x:t.wx,z:t.wz});reachabilityStats.candidateGoals++}}
 if(!goals.size)return null;
 const rawX=clamp(Math.floor(v.x+HALF_W),0,GRID_W-1),rawZ=clamp(Math.floor(v.z+HALF_H),0,GRID_H-1);
 const start=site&&passable(rawX,rawZ)?{x:rawX,z:rawZ}:nearestWalkableCell(rawX,rawZ);if(!start)return null;
 const key=(x,z)=>z*GRID_W+x,startKey=key(start.x,start.z),dist=new Map([[startKey,0]]),came=new Map(),open=pathOpenQueue('g'),closed=new Set();
 open.push({x:start.x,z:start.z,g:0});
 const goalPath=n=>{const path=[{x:n.x-HALF_W+.5,z:n.z-HALF_H+.5}];let cur=n;while(came.has(key(cur.x,cur.z))){cur=came.get(key(cur.x,cur.z));path.push({x:cur.x-HALF_W+.5,z:cur.z-HALF_H+.5})}return path.reverse()};
 let best=null;
 while(open.length){
  if(best&&open.peek().g>best.score+1e-12)break;
  const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;closed.add(nk);
  if(goals.has(nk)){
   const t=goals.get(nk),ap={...t,path:goalPath(n),pathCost:dist.get(nk)};
   if(!accept||accept(ap)){
    if(!extraCostOf)return ap;
    const extra=Number(extraCostOf(ap));
    if(!Number.isFinite(extra)||extra<0)throw new RangeError('reachableApproach extraCostOf must return a finite non-negative number');
    const score=(Number(ap.pathCost)||0)+extra;
    if(!best||score<best.score-1e-12)best={ap,score};
   }
  }
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const x=n.x+dx,z=n.z+dz,k=key(x,z);if(!passable(x,z)||closed.has(k))continue;const ng=n.g+(travelCost(grid[k]));if(ng<(dist.get(k)??Infinity)){dist.set(k,ng);came.set(k,{x:n.x,z:n.z});open.push({x,z,g:ng})}}
 }
 return best?best.ap:null;
}
// R3：site===null 时，Dijkstra 前剔除与起点不在同一四邻接分量的候选。
// 剩余 goals 的插入顺序、Dijkstra 堆序、accept/extraCostOf 调用和返回对象均保持不变。
// site!==null 的穿工地特例由外层直接转 legacy，不进入这里。
function reachableApproachPruned(v,candidates,site=null,accept=null,extraCostOf=null){
 function passable(x,z){
  if(walkable(x,z))return true;
  if(!site||x<0||z<0||x>=GRID_W||z>=GRID_H)return false;
  const t=grid[z*GRID_W+x];
  return t.build===site&&t.type!=='rock'&&t.type!=='water';
 }
 const goals=new Map();
 for(const p of candidates){
  reachabilityStats.candidateInputs++;
  const gx=Math.floor(p.x+HALF_W),gz=Math.floor(p.z+HALF_H);
  if(!passable(gx,gz))continue;
  const t=grid[gz*GRID_W+gx];
  if(t){
   goals.set(gz*GRID_W+gx,{...p,x:t.wx,z:t.wz});
   reachabilityStats.candidateGoals++;
  }
 }
 if(!goals.size)return null;
 const rawX=clamp(Math.floor(v.x+HALF_W),0,GRID_W-1),rawZ=clamp(Math.floor(v.z+HALF_H),0,GRID_H-1);
 const start=site&&passable(rawX,rawZ)?{x:rawX,z:rawZ}:nearestWalkableCell(rawX,rawZ);
 if(!start)return null;
 const key=(x,z)=>z*GRID_W+x,startKey=key(start.x,start.z);
 const connectivity=ensureWalkConnectivity();
 const startComponent=connectivity.labels[startKey];
 let pruned=0;
 for(const goalKey of goals.keys()){
  if(connectivity.labels[goalKey]!==startComponent){
   goals.delete(goalKey);
   pruned++;
  }
 }
 reachabilityStats.prunedGoals+=pruned;
 if(!goals.size){
  reachabilityStats.earlyNullAfterPrune++;
  return null;
 }
 const dist=new Map([[startKey,0]]),came=new Map(),open=pathOpenQueue('g'),closed=new Set();
 open.push({x:start.x,z:start.z,g:0});
 const goalPath=n=>{const path=[{x:n.x-HALF_W+.5,z:n.z-HALF_H+.5}];let cur=n;while(came.has(key(cur.x,cur.z))){cur=came.get(key(cur.x,cur.z));path.push({x:cur.x-HALF_W+.5,z:cur.z-HALF_H+.5})}return path.reverse()};
 let best=null;
 while(open.length){
  if(best&&open.peek().g>best.score+1e-12)break;
  const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;closed.add(nk);
  if(goals.has(nk)){
   const t=goals.get(nk),ap={...t,path:goalPath(n),pathCost:dist.get(nk)};
   if(!accept||accept(ap)){
    if(!extraCostOf)return ap;
    const extra=Number(extraCostOf(ap));
    if(!Number.isFinite(extra)||extra<0)throw new RangeError('reachableApproach extraCostOf must return a finite non-negative number');
    const score=(Number(ap.pathCost)||0)+extra;
    if(!best||score<best.score-1e-12)best={ap,score};
   }
  }
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const x=n.x+dx,z=n.z+dz,k=key(x,z);if(!passable(x,z)||closed.has(k))continue;const ng=n.g+(travelCost(grid[k]));if(ng<(dist.get(k)??Infinity)){dist.set(k,ng);came.set(k,{x:n.x,z:n.z});open.push({x,z,g:ng})}}
 }
 return best?best.ap:null;
}
// Reservations live only as long as the trip or work state.
const WORK_STATION_CURRENT_STATES=['working','building','clearingSite','workingRock','workingRoad'];
const WORK_STATION_PATH_STATES=['toWork','toBuild','toRock','toSite'];
function workStationPoint(w){
 if(!w)return null;
 if(WORK_STATION_CURRENT_STATES.includes(w.state))return w;
 if(WORK_STATION_PATH_STATES.includes(w.state)&&w.path?.length)return w.path.at(-1);
 return null;
}
function workSpots(v){
 const spots=[];
 for(const w of villagers){
  if(w===v)continue;
  const p=workStationPoint(w);
  if(p)spots.push(p);
 }
 return spots;
}
function freeStation(spots,x,z){
 return spots.every(p=>(p.x-x)**2+(p.z-z)**2>=.55**2);
}
// R4：派工高频路径上的工位占用空间索引。它与 workSpots/freeStation 使用同一个
// 状态谓词、同一个路径终点和同一个 0.55 距离阈值；owner 是村民自身时忽略，
// 因此 recall 村民仍在旧工位上也不会被自己的占用挡住。索引只在单次同步
// assignProduction 批次内复用；批次外（含测试/诊断直接改状态）始终走原始
// workSpots 扫描，避免漏掉未经 send/release 钩子的状态写入。批次内若发生
// sendVillager/releaseVillager/拓扑失效，索引会立即重建。
let workStationBatchDepth=0;
function beginWorkStationBatch(){
 workStationBatchDepth++;
 resetWorkStationIndex('batch-begin');
}
function endWorkStationBatch(){
 workStationBatchDepth=Math.max(0,workStationBatchDepth-1);
 if(workStationBatchDepth===0)resetWorkStationIndex('batch-end');
}
function ensureWorkStationIndex(){
 if(workStationIndex)return workStationIndex;
 const buckets=new Map(),outside=[];
 for(const w of villagers){
  const p=workStationPoint(w);
  if(!p)continue;
  const gx=Math.floor(p.x+HALF_W),gz=Math.floor(p.z+HALF_H);
  const entry={x:p.x,z:p.z,w};
  if(gx>=0&&gz>=0&&gx<GRID_W&&gz<GRID_H){
   const key=gz*GRID_W+gx;
   let arr=buckets.get(key);
   if(!arr){arr=[];buckets.set(key,arr);}
   arr.push(entry);
  }else outside.push(entry);
 }
 workStationIndex={buckets,outside};
 return workStationIndex;
}
function dispatchStationFree(x,z,v){
 if(p2.jobPrune?.isDisabled?.()||workStationBatchDepth===0)return freeStation(workSpots(v),x,z);
 return stationFreeFor(x,z,v);
}
function stationFreeFor(x,z,v){
 jobPruneStats.stationChecks++;
 const index=ensureWorkStationIndex();
 const gx=Math.floor(x+HALF_W),gz=Math.floor(z+HALF_H),radius2=.55**2;
 for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
  const cx=gx+dx,cz=gz+dz;
  if(cx<0||cz<0||cx>=GRID_W||cz>=GRID_H)continue;
  const arr=index.buckets.get(cz*GRID_W+cx);
  if(!arr)continue;
  for(const p of arr){
   if(p.w===v)continue;
   if((p.x-x)**2+(p.z-z)**2<radius2){jobPruneStats.stationBlocked++;return false;}
  }
 }
 for(const p of index.outside){
  if(p.w===v)continue;
  if((p.x-x)**2+(p.z-z)**2<radius2){jobPruneStats.stationBlocked++;return false;}
 }
 return true;
}
// Offset intermediate waypoints only. Keep the real work and delivery endpoints.
function walkingLane(path){
 for(let i=1;i<path.length-1;i++){
  const p=path[i],next=path[i+1];
  if(inField(p.x,p.z)||inField(next.x,next.z)||inField(path[i-1].x,path[i-1].z))continue;
  const dx=next.x-p.x,dz=next.z-p.z;
  if(Math.abs(dx)+Math.abs(dz)!==1)continue;
  p.x+=dz*.21;p.z-=dx*.21;
 }
 return path;
}
function siteApproach(b,v,exit=false){
 const candidates=[];
 for(const t of footprintCells(b.type,b.x,b.z,b.rot)){
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const x=t.x+dx,z=t.z+dz;
   if(grid[z*GRID_W+x]?.build!==b&&walkable(x,z)&&dispatchStationFree(t.wx+dx,t.wz+dz,v))candidates.push({x:t.wx+dx,z:t.wz+dz});
  }
 }
 if(!candidates.length)return null;
 return reachableApproach(v,candidates,exit?b:null);
}
function buildingLegacyApproach(b,v){
 if(b.type==='plot'){
  const x=b.x-.5,z=b.z-.5;
  if(!dispatchStationFree(x,z,v))return null;
  return reachableApproach(v,[{x,z}]);
 }
 if(b.type!=='farm')return siteApproach(b,v);
 // Remain in the accessible tile, .20 outside the plot. Reserve the actual stop.
 const stations=new Map();
 for(const t of footprintCells(b.type,b.x,b.z,b.rot)){
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   if(grid[(t.z+dz)*GRID_W+t.x+dx]?.build===b||!walkable(t.x+dx,t.z+dz))continue;
   const stop={x:t.wx+.7*dx,z:t.wz+.7*dz};
   if(dispatchStationFree(stop.x,stop.z,v))
    stations.set((t.z+dz)*GRID_W+t.x+dx,{x:t.wx+dx,z:t.wz+dz,stop});
  }
 }
 if(!stations.size)return null;
 const ap=reachableApproach(v,stations.values());
 if(!ap)return null;
 const stop=stations.get(Math.floor(ap.z+HALF_H)*GRID_W+Math.floor(ap.x+HALF_W)).stop;
 ap.path.push(stop);
 return {...ap,...stop};
}
function buildingApproach(b,v,purpose){
 const accessDef=buildingDefs[b.type];
 if(accessDef&&Array.isArray(accessDef.accessPoints)&&accessDef.accessPoints.length)
  return buildingAccessChoose(b,v,purpose);
 return buildingLegacyApproach(b,v);
}
// R4：worker 派工的共享入口事实。几何由 buildingAccessCells 缓存；地形/分量按
// 当前连通分量 generation 缓存；实时工位占用仍按当前村民 owner 精确查询。
const workerAccessFactsCache=new WeakMap();
function workerStartComponent(v){
 const rawX=clamp(Math.floor(v.x+HALF_W),0,GRID_W-1),rawZ=clamp(Math.floor(v.z+HALF_H),0,GRID_H-1);
 const start=nearestWalkableCell(rawX,rawZ);
 if(!start)return null;
 const conn=ensureWalkConnectivity();
 return {start,component:conn.labels[start.z*GRID_W+start.x]||0,conn};
}
function buildingWorkerEntryFacts(b,conn){
 let entry=workerAccessFactsCache.get(b);
 if(entry&&entry.conn===conn)return entry.items;
 const cells=buildingAccessCells(b,'worker');
 const labels=conn.labels;
 const items=cells.map(c=>{
  const k=c.gz*GRID_W+c.gx;
  const passable=walkable(c.gx,c.gz);
  return {cell:c,passable,component:passable?(labels[k]||0):0};
 });
 entry={conn,items};
 workerAccessFactsCache.set(b,entry);
 return items;
}
function buildingWorkerApproachPruned(b,v,startInfo=null){
 const S=jobPruneStats;
 S.calls++;
 const conn=ensureWalkConnectivity();
 const start=startInfo||workerStartComponent(v);
 if(!start){S.noStartCell++;return null;}
 const items=buildingWorkerEntryFacts(b,conn);
 if(!items.length){S.noAccessCells++;return null;}
 const candidates=[];
 for(const item of items){
  const c=item.cell;
  S.inputCells++;
  if(!item.passable){S.terrainRejected++;continue;}
  if(item.component!==start.component){S.componentRejected++;continue;}
  if(!stationFreeFor(c.x,c.z,v)){S.stationRejected++;continue;}
  S.eligibleCells++;
  candidates.push({...c,preferencePenalty:Number(c.preferencePenalty)||0,penalty:Number(c.preferencePenalty)||0});
 }
 if(!candidates.length){S.earlyNull++;return null;}
 S.reachableCalls++;
 const ap=reachableApproach(v,candidates,null,null,
  a=>Number(a.preferencePenalty)||0);
 if(!ap){S.reachableNull++;return null;}
 S.reachableSuccess++;
 ap.accessPreferencePenalty=Number(ap.preferencePenalty)||0;
 ap.accessPenalty=ap.accessPreferencePenalty;
 ap.accessScore=(Number(ap.pathCost)||0)+ap.accessPreferencePenalty;
 return ap;
}
function stockpileApproach(v,anyStore=false){
 // 施工搬运者在 toSupply 途中被重路由时，直接回到最初选定的来源（工业堆场），
 // 避免因路径被占而把“去仓库取木”改成“去中央取木”。
 if(!v.lot&&v.state==='toSupply'&&v.woodSourceStore)return industrialWarehouseStopApproach(v,v.woodSourceStore);
 const lot=v.lot;
 if(lot&&!lot.dest&&!lot.mill&&industrialWarehouseSlots(lot.kind)){
  const hasStore=Object.prototype.hasOwnProperty.call(lot,'store');
  const fixed=!hasStore?undefined:(lot.store&&industrialWarehouses().includes(lot.store)?lot.store:null);
  const allowCentral=fixed===undefined||fixed===null||anyStore;
  const spots=workSpots(v);
  for(const w of villagers){
   if(w!==v&&['return','toSupply'].includes(w.state)&&w.path?.length)spots.push(w.path.at(-1));
  }
  const geom=depotGeometry();
  const centralCandidates=[];
  if(allowCentral)for(const k of geom.ring){
   const t=grid[k];
   if(freeStation(spots,t.wx,t.wz))centralCandidates.push({x:t.wx,z:t.wz,store:null});
  }
  const whList=fixed?[fixed]:(fixed===undefined||anyStore?industrialWarehouseActive():[]);
  const whCandidates=[];
  for(const b of whList){
   if(b.removed||b.progress<1)continue;
   const isFixed=fixed===b;
   if(!isFixed&&!industrialWarehouseAccepts(b,lot.kind))continue;
   const room=industrialWarehouseRoom(b,lot.kind,lot,isFixed?{respectAccept:false,ignoreActive:true}:{});
   const need=Math.min(lot.amount||0,INDUSTRIAL_WAREHOUSE_MIN_DEPOSIT);
   if(room+1e-9<need)continue;
   for(const c of buildingAccessBoundaryCells(b)){
    if(freeStation(spots,c.x,c.z))whCandidates.push({x:c.x,z:c.z,store:b});
   }
  }
  const candidates=centralCandidates.slice();
  // 有可用仓库候选时，把中央堆场的共享兜底站位纳入同一轮最短路比较：
  // 专属环位被占/不可达只是“当前没有空闲环位”，不等于中央失去存储能力，
  // 不能让远仓仅因可达就抢走本可入库中央的批次。无仓库候选时保持原路径不变。
  if(allowCentral&&whCandidates.length){
   for(const k of geom.depot){const t=grid[k];candidates.push({x:t.wx,z:t.wz,store:null});}
  }
  for(const c of whCandidates)candidates.push(c);
  const free=reachableApproach(v,candidates);
  if(free)return free;
  if(fixed&&industrialWarehouses().includes(fixed)&&(industrialWarehouseAccepts(fixed,lot.kind)||(lot.reserved||0)>0)){
   // 该仓首选边界位全被占：允许退回该仓共享边界位，不把已绑定批次送到别处。
   return reachableApproach(v,buildingAccessBoundaryCells(fixed).map(c=>({x:c.x,z:c.z,store:fixed})));
  }
  if(allowCentral){
   // 与旧生产非食物回退一致：环位全占时允许共享堆场交付点，避免搬运者卡死重试。
   return reachableApproach(v,geom.depot.map(k=>({x:grid[k].wx,z:grid[k].wz,store:null})));
  }
  return null;
 }
 const eligible=!lot?.foodKind?()=>true:
  !anyStore&&lot.store!==undefined?store=>lot.store===store:storageLotEligibility(lot);
 const depotEligible=eligible(null);
 const spots=workSpots(v);
 for(const w of villagers){
  if(w!==v&&['return','toSupply'].includes(w.state)&&w.path?.length)spots.push(w.path.at(-1));
 }
 const candidates=[];
 const geom=depotGeometry();
 if(depotEligible)for(const k of geom.ring){
  const t=grid[k];
  if(freeStation(spots,t.wx,t.wz))candidates.push({x:t.wx,z:t.wz});
 }
 // Search all food stops in one weighted traversal, including shared fallback stops.
 const extra=[];
 if(v.lot?.foodKind)for(const b of buildings){
  if((b.type!=='granary'&&b.type!=='barn')||b.progress!==1||!eligible(b))continue;
  for(const side of [-1,1])for(const offset of [-.5,.5]){
   extra.push({x:b.x+side*1.5,z:b.z+offset,store:b},{x:b.x+offset,z:b.z+side*1.5,store:b});
  }
 }
 for(const p of extra)if(freeStation(spots,p.x,p.z))candidates.push(p);
 const free=reachableApproach(v,candidates);
 if(free){
  // 环位可能被建筑/水体覆盖但 freeStation 仍返回 true；若此时只选了粮仓，
  // 让中央共享兜底站位也参与同一轮路径成本比较，避免远仓仅因可达抢走更近的中央交付。
  if(free.store&&depotEligible){
   const shared=reachableApproach(v,geom.depot.map(k=>({x:grid[k].wx,z:grid[k].wz})));
   if(shared&&shared.pathCost<=free.pathCost)return shared;
  }
  return free;
 }
 // In a packed village allow a shared stop instead of starving construction.
 if(!depotEligible)return reachableApproach(v,extra);
 return reachableApproach(v,geom.depot.map(k=>({x:grid[k].wx,z:grid[k].wz})).concat(extra));
}
// 放置守卫：堆场交付落点与 stockpileApproach 同一口径（距堆场中心 1.65 格内的可走格）。
// 施工期间占地格一律不可走（耕地/农田也要等完工才可走），所以只要施工态下从议事厅走不到任何交付格，
// 这栋建筑就会让全村断供：搬运工拿不到交付路线，只能每 20 秒丢货重领（seed 101 试玩里耕地工地
// 堵住通往堆场的唯一入口，口粮 8.9→0）。
// 性能：现状连通块按世界状态缓存；“村庄可达区”取与议事厅相邻的最大连通块（围死时堆场口袋虽与议事厅
// 角格相邻，只是独立小块）。候选占地不碰交付格及其四邻时直接放行，只有碰到的才在扣除占地后重标一次连通块。
var DEPOT_GUARD=null; // 延迟到首次调用再建：30-bootstrap 开局就会 placeBuilding，早于本文件顶层 const 求值
// 堆场几何（交付格、首选环带、保留区）只由地图尺寸与格心坐标决定，算一次即可：
// 既统一了 0.85/1.65 两处半径口径，也把 stockpileApproach 每趟 484 格 Math.hypot 的循环降成 8 格。
function depotGeometry(){
 if(DEPOT_GUARD&&DEPOT_GUARD.W===GRID_W&&DEPOT_GUARD.H===GRID_H&&DEPOT_GUARD.depot)return DEPOT_GUARD;
 const W=GRID_W,H=GRID_H,N=W*H;
 const g={W,H,near:new Uint8Array(N),depot:[],ring:[],candidates:[],water:[]};
 for(let k=0;k<N;k++){
  const t=grid[k];if(!t)continue;
  if(t.type==='water'||t.bridge)g.water.push(k);
  const d=Math.hypot(t.wx-depotCenter.x,t.wz-depotCenter.z);
  if(d>1.65)continue;
  g.depot.push(k);
  if(d>=.85)g.ring.push(k);
  for(const [dx,dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]){
   const x=t.x+dx,z=t.z+dz;if(x>=0&&z>=0&&x<W&&z<H)g.near[z*W+x]=1;
  }
 }
 if(!DEPOT_GUARD)DEPOT_GUARD={sig:null,comp:null,mask:null,scratch:null,q:null,stampArr:null,stamp:0,village:-1};
 Object.assign(DEPOT_GUARD,g);
 return DEPOT_GUARD;
}
// 连通块标记：walkMask 是当前状态的 walkable 位图，blockStamp 用时间戳数组标候选占地（≤9 格），
// 内层循环只碰类型化数组，不再反复调用 walkable()/Set.has()。
function depotLabelComponents(comp,q,mask,W,H,blockStamp,stamp){
 const N=W*H;comp.fill(-1);const sizes=[];
 for(let k0=0;k0<N;k0++){
  if(comp[k0]>=0||!mask[k0]||(blockStamp&&blockStamp[k0]===stamp))continue;
  const id=sizes.length;let head=0,tail=0;q[tail++]=k0;comp[k0]=id;
  while(head<tail){
   const k=q[head++],x=k%W;
   if(x>0){const nk=k-1;if(comp[nk]<0&&mask[nk]&&!(blockStamp&&blockStamp[nk]===stamp)){comp[nk]=id;q[tail++]=nk}}
   if(x<W-1){const nk=k+1;if(comp[nk]<0&&mask[nk]&&!(blockStamp&&blockStamp[nk]===stamp)){comp[nk]=id;q[tail++]=nk}}
   if(k>=W){const nk=k-W;if(comp[nk]<0&&mask[nk]&&!(blockStamp&&blockStamp[nk]===stamp)){comp[nk]=id;q[tail++]=nk}}
   if(k<N-W){const nk=k+W;if(comp[nk]<0&&mask[nk]&&!(blockStamp&&blockStamp[nk]===stamp)){comp[nk]=id;q[tail++]=nk}}
  }
  sizes.push(tail);
 }
 return sizes;
}
function depotVillageComp(comp,sizes,W,H){
 const hall=buildings.find(b=>b&&!b.removed&&b.type==='hall');
 if(!hall)return -1;
 let village=-1;
 for(const c of footprintCells(hall.type,hall.x,hall.z,hall.rot||0)){
  if(!c)continue;
  for(const [dx,dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]){
   const x=c.x+dx,z=c.z+dz;if(x<0||z<0||x>=W||z>=H)continue;
   const id=comp[z*W+x];if(id<0)continue;
   if(village<0||sizes[id]>sizes[village])village=id;
  }
 }
 return village;
}
// 签名单独放小函数，避免把热路径糊进大函数导致优化器放弃内联。
var DEPOT_SIG_A=0,DEPOT_SIG_B=0;
function depotComputeSignature(){
 let ha=(buildings.length*31+131)|0,hb=0;
 for(let i=0;i<buildings.length;i++){
  const q=buildings[i];if(!q)continue;
  const px=Math.round(q.x*4)|0,pz=Math.round(q.z*4)|0,fl=(q.rot||0)*13+(q.removed?3:q.progress>=1?1:0);
  ha=(Math.imul(ha,31)+q.id*7)|0;hb=(Math.imul(hb,131)+q.id)|0;
  ha=(Math.imul(ha,31)+(px*64+pz))|0;hb=(Math.imul(hb,131)+(px*31+pz))|0;
  ha=(Math.imul(ha,31)+fl)|0;hb=(Math.imul(hb,131)+fl*3)|0;
 }
 for(const k of clearedRock){ha=(Math.imul(ha,31)+k*17+3)|0;hb=(Math.imul(hb,131)+k*7)|0;}
 const water=DEPOT_GUARD&&DEPOT_GUARD.water;let bridges=0;
 for(let i=0;i<water.length;i++){const k=water[i];if(grid[k].bridge){bridges++;ha=(Math.imul(ha,31)+k*13+5)|0;hb=(Math.imul(hb,131)+k*11)|0;}}
 ha=(Math.imul(ha,31)+bridges)|0;hb=(Math.imul(hb,131)+bridges*17)|0;
 DEPOT_SIG_A=ha;DEPOT_SIG_B=hb;
}
function depotGuardSignature(){const G=depotGeometry();depotComputeSignature();return DEPOT_SIG_A+'|'+DEPOT_SIG_B;}
function depotGuardState(){
 const G=depotGeometry();
 depotComputeSignature();
 const ha=DEPOT_SIG_A,hb=DEPOT_SIG_B;
 if(G.sigA===ha&&G.sigB===hb&&G.comp)return G;
 const W=GRID_W,H=GRID_H,N=W*H;
 if(!G.comp||G.comp.length!==N){
  G.comp=new Int32Array(N);G.mask=new Uint8Array(N);G.scratch=new Int32Array(N);G.q=new Int32Array(N);G.stampArr=new Int32Array(N);G.stamp=0;
  G.anchorMark=new Uint8Array(N);G.anchors=[];
  G.vRows=new Uint32Array(H);G.aRows=new Uint32Array(H);G.dRows=new Uint32Array(H);
  G.blkRows=new Uint32Array(H);G.avail=new Uint32Array(H);G.front=new Uint32Array(H);G.nextRows=new Uint32Array(H);G.seen=new Uint32Array(H);G.tRows=new Uint32Array(H);
 }
 for(let k=0;k<N;k++){const x=k%W;G.mask[k]=walkable(x,(k-x)/W)?1:0;}
 const sizes=depotLabelComponents(G.comp,G.q,G.mask,W,H,null,0);
 G.village=depotVillageComp(G.comp,sizes,W,H);
 // 议事厅四周（含自身占地）的可走格 = 旧判据里“村庄连通块”的候选。正常世界它们全在村庄块内；
 // 若出现落在别的块里的锚点（旧档口袋贴角），走全图重标兜底，保证与旧语义一致。
 G.anchors=[];G.anchorMark.fill(0);G.complexHall=false;
 const hall=buildings.find(b=>b&&!b.removed&&b.type==='hall');
 if(hall)for(const c of footprintCells(hall.type,hall.x,hall.z,hall.rot||0)){
  if(!c)continue;
  for(const [dx,dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]){
   const x=c.x+dx,z=c.z+dz;if(x<0||z<0||x>=W||z>=H)continue;
   const k=z*W+x;if(!G.mask[k]||G.anchorMark[k])continue;
   G.anchorMark[k]=1;G.anchors.push(k);
   if(G.village>=0&&G.comp[k]!==G.village)G.complexHall=true;
  }
 }
 // 行位图（每行 1 个 32 位字，位 x = 格 x）：村庄块、邻厅锚点、可交付格。
 G.vRows.fill(0);G.aRows.fill(0);G.dRows.fill(0);
 if(G.village>=0){
  for(let z=0;z<H;z++)for(let x=0;x<W;x++){const k=z*W+x;if(G.mask[k]&&G.comp[k]===G.village)G.vRows[z]|=1<<x;}
  for(const k of G.anchors)if(G.comp[k]===G.village)G.aRows[(k/W)|0]|=1<<(k%W);
  for(const k of G.depot)if(G.mask[k]&&G.comp[k]===G.village)G.dRows[(k/W)|0]|=1<<(k%W);
 }
 G.sigA=ha;G.sigB=hb;
 return G;
}
// 现状是否已经没有任何可走交付格连到村庄（旧存档读入后的真实状态；不依赖村民占位）。
function depotSealedNow(){
 const G=depotGuardState(),village=G.village;
 if(village<0)return false;
 for(const k of G.depot)if(G.comp[k]===village)return false;
 return true;
}
// 全图重标后的精确判定（旧判据）：扣掉候选占地后重算连通块，看交付格是否落在与议事厅相邻的最大块里。
function depotSealedLabeled(G,stamp,W,H){
 const sizes=depotLabelComponents(G.scratch,G.q,G.mask,W,H,G.stampArr,stamp);
 const after=depotVillageComp(G.scratch,sizes,W,H);
 if(after<0)return false; // 放置后议事厅四周也不可走：无法判定，不拦截
 for(const k of G.depot)if(G.scratch[k]===after)return false;
 return true;
}
// 扣除开工占地后，从堆场交付格在原村庄块内做位图洪泛（每行 32 位：左右移位 + 相邻行按位或）。
// 不碰交付格四邻也可能在远端掐断唯一走廊（割点不贴堆场），所以只按“占地是否落在原村庄块里”放行；
// 碰到时洪泛到全部未封的邻厅锚点即可判定“仍是唯一邻厅块”，直接放行；
// 只淹到一部分/淹完仍不全（有别的邻厅块要比较大小）才退回全图重标，保持与旧判据等价。
// For a large width, prove the cheap sufficient condition locally without
// using a single 32-bit row mask. Every surviving hall anchor must reach some
// depot cell in the original village component. Then whichever adjacent
// component is largest after the proposal still contains a depot cell.
// If the proof cannot cover every anchor, keep the old exact full-label oracle.
function depotSealedLocal(G,stamp,W,H){
 const {q,comp,stampArr,anchorMark,village}=G,N=W*H;
 if(village<0)return false;
 const seen=G.localSeen?.length===N?G.localSeen:(G.localSeen=new Uint8Array(N));
 let remaining=0,head=0,tail=0;
 for(const k of G.anchors)if(stampArr[k]!==stamp)remaining++;
 if(!remaining)return false;
 const visit=k=>{
  if(!seen[k]&&comp[k]===village&&stampArr[k]!==stamp){
   seen[k]=1;q[tail++]=k;
   if(anchorMark[k])remaining--;
  }
 };
 for(const k of G.depot)visit(k);
 while(remaining&&head<tail){
  const k=q[head++],x=k%W;
  if(x>0)visit(k-1);if(x<W-1)visit(k+1);
  if(k>=W)visit(k-W);if(k<N-W)visit(k+W);
 }
 // Clear only visited cells before either returning or reusing G.q in the
 // full oracle. No result survives a candidate or topology mutation.
 for(let i=0;i<tail;i++)seen[q[i]]=0;
 return remaining?depotSealedLabeled(G,stamp,W,H):false;
}
function depotSealedAfter(G,stamp,W,H){
 if(G.complexHall)return depotSealedLabeled(G,stamp,W,H);
 if(W>31)return depotSealedLocal(G,stamp,W,H);
 const vRows=G.vRows,aRows=G.aRows,dRows=G.dRows,blk=G.blkRows,avail=G.avail,front=G.front,next=G.nextRows,seen=G.seen,tRows=G.tRows;
 const fullMask=(1<<W)-1;
 let remaining=0,anyF=false;
 for(let z=0;z<H;z++){
  const a=vRows[z]&~blk[z];avail[z]=a;
  let t=aRows[z]&a;tRows[z]=t;
  while(t){t&=t-1;remaining++}
  const f=dRows[z]&a;front[z]=f;seen[z]=f;if(f)anyF=true;
 }
 if(!remaining)return false; // 议事厅周围能站人的格全被封：与旧判据一致放行
 if(!anyF)return depotSealedLabeled(G,stamp,W,H);
 // 起点本身若是邻厅锚点（交付格贴着议事厅），直接计入已覆盖。
 for(let z=0;z<H;z++){let h=seen[z]&tRows[z];while(h){h&=h-1;remaining--}}
 if(!remaining)return false;
 for(let iter=0;iter<H+W+2;iter++){
  let grew=false;
  for(let z=0;z<H;z++){
   const f=front[z];let n=((f<<1)|(f>>>1))&fullMask;
   if(z>0)n|=front[z-1];if(z<H-1)n|=front[z+1];
   n&=avail[z]&~seen[z];
   next[z]=n;
   if(n){
    grew=true;seen[z]|=n;
    let h=n&tRows[z];while(h){h&=h-1;remaining--}
   }
  }
  if(!remaining)return false;
  if(!grew)break;
  for(let z=0;z<H;z++)front[z]=next[z];
 }
 return depotSealedLabeled(G,stamp,W,H);
}
// 单格关键交付格：阻断这一格会让中央堆场失去全部可交付连通（割点/目标可达性）。
// 复用 depotGuardState 的连通块与位图洪泛，一次按守卫签名缓存；多格建筑仍走完整 depotSealReason。
function depotCriticalDeliveryCells(){
 const G=depotGuardState();
 const sig=G.sigA+'|'+G.sigB;
 if(G.critSig===sig&&Array.isArray(G.critCells))return G.critCells;
 const cells=[];
 if(G.village>=0&&!depotSealedNow()){
  const W=G.W,H=G.H,N=W*H;
  for(let k=0;k<N;k++){
   if(!G.mask[k]||G.comp[k]!==G.village)continue;
   const stamp=++G.stamp,x=k%W,z=(k-x)/W;
   G.stampArr[k]=stamp;
   G.blkRows.fill(0);G.blkRows[z]|=1<<x;
   const sealed=depotSealedAfter(G,stamp,W,H);
   G.stampArr[k]=0;
   if(sealed)cells.push(k);
  }
 }
 G.critSig=sig;G.critCells=cells;
 return cells;
}
// cells 由 placeBlockReason 传入（同一格列表不再重复算一遍）；独立调用时省略则自行展开。
function depotSealReason(type,x,z,rot,cells=null){
 cells=cells||footprintCells(type,x,z,rot);
 if(!cells.length||cells.some(t=>!t))return '';
 const G=depotGuardState(),W=GRID_W,H=GRID_H,village=G.village;
 if(village<0)return ''; // 没有议事厅或议事厅四周不可走：不做推断
 let beforeOk=false;
 for(const k of G.depot)if(G.comp[k]===village){beforeOk=true;break}
 if(!beforeOk)return ''; // 旧存档现状已经围死：不再加码拦截
 const stamp=++G.stamp,blk=G.stampArr;let touchesVillage=false;
 G.blkRows.fill(0);
 for(const c of cells){
  const k=c.z*W+c.x;blk[k]=stamp;G.blkRows[c.z]|=1<<c.x;
  if(G.mask[k]&&G.comp[k]===village)touchesVillage=true;
 }
 if(!touchesVillage)return ''; // 占地全在原村庄块之外：块内结构与邻厅块都不变
 return depotSealedAfter(G,stamp,W,H)?DEPOT_SEAL_TEXT:'';
}
const APPROACH_SEAL_TEXT='会把已有建筑的入口围死：至少保留一条从议事厅走到该建筑入口的通道';
const APPROACH_PURPOSE_LABELS={worker:'作业',input:'输入/补料',output:'输出',cargo:'装卸',storage:'仓储',entry:''};
function approachWatchGroups(b){
 if(!b||!b.type||typeof buildingDefs==='undefined'||!buildingDefs[b.type])return [];
 const label=buildingDefs[b.type].label||b.type;
 if(typeof buildingAccessHasDef==='function'&&buildingAccessHasDef(b)){
  const groups=[];
  for(const purpose of ['worker','input','output','cargo','storage']){
   const cells=buildingAccessCells(b,purpose);
   if(!cells.length)continue;
   const keys=[];
   for(const c of cells)keys.push(c.gz*GRID_W+c.gx);
   groups.push({label,purpose,purposeLabel:APPROACH_PURPOSE_LABELS[purpose]||purpose,keys});
  }
  return groups;
 }
 if(b.type==='plot'||b.type==='farm')return [];
 if(typeof buildingAccessBoundaryCells!=='function')return [];
 const keys=[];
 for(const c of buildingAccessBoundaryCells(b))keys.push(c.gz*GRID_W+c.gx);
 return keys.length?[{label,purpose:'entry',purposeLabel:'',keys}]:[];
}
// 历史存档/既有建筑的入口诊断：按 purpose（或旧建筑全部边界格）逐组判断是否还能
// 从议事厅主区域走到。返回 blocked 分组供诊断与提示使用；不修改建筑、不参与放置拦截。
function buildingAccessBlockedGroups(b){
 if(!b||b.removed||!b.type)return [];
 let G=null;
 try{G=typeof depotGuardState==='function'?depotGuardState():null}catch(e){G=null}
 if(!G||G.village<0)return [];
 const blocked=[];
 for(const g of approachWatchGroups(b)){
  if(!g.keys.length)continue;
  const live=g.keys.filter(k=>G.mask[k]&&G.comp[k]===G.village);
  if(!live.length)blocked.push({purpose:g.purpose||'entry',purposeLabel:g.purposeLabel||'',label:g.label,total:g.keys.length,reachable:0});
 }
 return blocked;
}
function buildingServiceAccessBlocked(b){
 const groups=buildingAccessBlockedGroups(b);
 return {blocked:groups.length>0,groups};
}
function buildingServiceAccessDiagnostic(b){
 if(!b||b.removed||!buildingDefs[b.type]||b.type==='plot'||b.type==='farm')return null;
 const groups=buildingAccessBlockedGroups(b);
 if(!groups.length)return null;
 const label=buildingDefs[b.type]?.label||b.type;
 const kinds=[...new Set(groups.map(g=>g.purposeLabel).filter(Boolean))].join('/');
 const stage=b.progress<1?'工地':'建筑';
 return {blocked:true,groups,kind:'building-access-blocked',
  message:`入口被封死：${stage}${label} #${b.id} 的${kinds?kinds+'入口':'入口'}都走不到（议事厅主区域不可达）；请拆除或调整周围建筑恢复通道（不自动迁移建筑）`};
}
// 新放置不得让既有已完工建筑失去原本连到议事厅主区域的全部入口格。
// 在候选占地上临时打戳后重标一次连通块；旧档里已经失去入口的建筑不参与（只拦“放置造成的新丧失”）。
function approachSealReason(type,x,z,rot,cells=null){
 cells=cells||footprintCells(type,x,z,rot);
 if(!cells.length||cells.some(t=>!t))return '';
 const G=depotGuardState(),village=G.village;
 if(village<0)return '';
 const watched=[];
 for(const b of buildings){
  if(!b||b.removed)continue;
  for(const g of approachWatchGroups(b)){
   const live=g.keys.filter(k=>G.mask[k]&&G.comp[k]===village);
   if(live.length)watched.push({label:g.label,keys:live});
  }
 }
 if(!watched.length)return '';
 const W=GRID_W,H=GRID_H,stamp=++G.stamp,blk=G.stampArr;
 let touches=false;
 for(const c of cells){const k=c.z*W+c.x;blk[k]=stamp;if(G.mask[k]&&G.comp[k]===village)touches=true}
 if(!touches)return '';
 const afterSizes=depotLabelComponents(G.scratch,G.q,G.mask,W,H,G.stampArr,stamp);
 const comp=G.scratch;
 const after=depotVillageComp(comp,afterSizes,W,H);
 if(after<0)return '';
 for(const w of watched){
  if(!w.keys.some(k=>comp[k]===after))return APPROACH_SEAL_TEXT+'（'+w.label+'）';
 }
 return '';
}
// Informational only: count distinct exterior walkable cells and connections to
// the hall-adjacent village component. A proposed footprint is fully blocked
// during construction; ignore temporary worker reservations, not terrain.
function siteExteriorAccess(b,proposed=false){
 const cells=footprintCells(b.type,b.x,b.z,b.rot??0);
 if(!cells.length||cells.some(t=>!t))return null;
 const W=GRID_W,H=GRID_H,N=W*H,foot=new Set(cells.map(t=>t.z*W+t.x));
 const mask=new Uint8Array(N),comp=new Int32Array(N),q=new Int32Array(N),edge=new Set();
 for(let k=0;k<N;k++)mask[k]=(!proposed||!foot.has(k))&&walkable(k%W,Math.floor(k/W))?1:0;
 const sizes=depotLabelComponents(comp,q,mask,W,H,null,0),village=depotVillageComp(comp,sizes,W,H);
 for(const t of cells)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
  const x=t.x+dx,z=t.z+dz,k=z*W+x;
  if(x>=0&&x<W&&z>=0&&z<H&&!foot.has(k)&&mask[k])edge.add(k);
 }
 return {exteriorWalkable:edge.size,villageReachable:village<0?null:[...edge].filter(k=>comp[k]===village).length};
}
function siteExteriorAccessText(a){
 if(!a)return '';
 const base=`外围可走 ${a.exteriorWalkable} 格 · 议事厅相邻主区域连通 ${a.villageReachable??'未知'} 格（不计临时占位）`;
 if(a.villageReachable===0)return base+' · ⚠ 入口被封死：请拆除或调整周围建筑恢复通道';
 return base;
}
function sendVillager(v,x,z,state,job=null,route=null){
 const prevCrowdPoint=workCrowdPoint(v);
 invalidateDispatchRoleCounts();
 resetWorkStationIndex('sendVillager');
 // A fresh assignment cannot inherit the old clock; same-cycle station moves carry a waypoint marker.
 delete v.workCycleBasis;
 v.wandering=false;
 v.routeRetryAt=0;
 if(state==='return'&&!route){
  route=foodDeliveryApproach(v)?.path;
  // A sealed depot must not consume cargo or count as a successful delivery.
  if(!route){
   v.job=job;v.state=state;v.path=[];v.routeRetryAt=gameTime+1;
   noteWorkCrowdPointChange(prevCrowdPoint,workCrowdPoint(v));
   return true;
  }
 }
 const path=route||findPath(v.x,v.z,x,z);if(!path.length){v.job=null;v.state='idle';v.path=[];v.retryAt=gameTime+2;if(job?.workers)job.workers=job.workers.filter(w=>w!==v);if(job?.deliveryWorkers)job.deliveryWorkers=job.deliveryWorkers.filter(w=>w!==v);noteWorkCrowdPointChange(prevCrowdPoint,workCrowdPoint(v));return false}
 v.job=job;v.state=state;v.path=walkingLane(path);v.pathIndex=0;v.tx=path[0].x;v.tz=path[0].z;noteWorkCrowdPointChange(prevCrowdPoint,workCrowdPoint(v));noteYieldWalker(v);return true;
}
