// Grid A* for point-to-point trips.
// 猎猎批次原子交付：肉与皮革必须整批同进同出，不能只凭 1 格仓容拆走肉再提前记皮革。
function lotDeliveryNeed(l){return l&&l.kind==='hunter'?(l.amount||0):Math.min(l?.amount??0,2)}
function walkable(x,z){if(x<0||z<0||x>=GRID_W||z>=GRID_H)return false;const t=grid[z*GRID_W+x];return !!t&&(t.type!=='water'||t.bridge)&&t.type!=='rock'&&(!t.build||buildingLane(t))}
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
 return buildingDefs[t.build?.type]?.walkCost??(t.road?.82:1);
}
function inField(x,z){
 return isField(grid[Math.floor(z+HALF_H)*GRID_W+Math.floor(x+HALF_W)]?.build);
}
function findPath(sx,sz,tx,tz){
 const toCell=(x,z)=>({x:clamp(Math.floor(x+HALF_W),0,GRID_W-1),z:clamp(Math.floor(z+HALF_H),0,GRID_H-1)});
 const rawS=toCell(sx,sz),rawG=toCell(tx,tz),s0=nearestWalkableCell(rawS.x,rawS.z),goal=nearestWalkableCell(rawG.x,rawG.z);
 if(!s0||!goal)return [];
 const key=(x,z)=>z*GRID_W+x,open=[{...s0,g:0,f:Math.abs(goal.x-s0.x)+Math.abs(goal.z-s0.z)}],came=new Map(),cost=new Map([[key(s0.x,s0.z),0]]),closed=new Set();
 while(open.length){open.sort((a,b)=>a.f-b.f);const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;
  if(n.x===goal.x&&n.z===goal.z){const path=[{x:n.x-HALF_W+.5,z:n.z-HALF_H+.5}];let cur=n;while(came.has(key(cur.x,cur.z))){cur=came.get(key(cur.x,cur.z));path.push({x:cur.x-HALF_W+.5,z:cur.z-HALF_H+.5})}return path.reverse()}
  closed.add(nk);
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const x=n.x+dx,z=n.z+dz,k=key(x,z);if(!walkable(x,z)||closed.has(k))continue;const step=travelCost(grid[k]),ng=n.g+step;if(ng<(cost.get(k)??Infinity)){cost.set(k,ng);came.set(k,{x:n.x,z:n.z});open.push({x,z,g:ng,f:ng+.82*(Math.abs(goal.x-x)+Math.abs(goal.z-z))})}}
 }
 return [];
}
// Multi-target Dijkstra: search once for the nearest reachable work tile.
// The previous implementation ran a full A* separately for every perimeter tile;
// several idle villagers doing that every simulation tick could stall the whole page.
function reachableApproach(v,candidates,site=null,accept=null){
 // Only the clearing crew can cross its own unfinished footprint.
 function passable(x,z){
  if(walkable(x,z))return true;
  if(!site||x<0||z<0||x>=GRID_W||z>=GRID_H)return false;
  const t=grid[z*GRID_W+x];
  return t.build===site&&t.type!=='rock'&&t.type!=='water';
 }
 const goals=new Map();
 for(const p of candidates){const gx=Math.floor(p.x+HALF_W),gz=Math.floor(p.z+HALF_H);if(!passable(gx,gz))continue;const t=grid[gz*GRID_W+gx];if(t)goals.set(gz*GRID_W+gx,{...p,x:t.wx,z:t.wz})}
 if(!goals.size)return null;
 const rawX=clamp(Math.floor(v.x+HALF_W),0,GRID_W-1),rawZ=clamp(Math.floor(v.z+HALF_H),0,GRID_H-1);
 const start=site&&passable(rawX,rawZ)?{x:rawX,z:rawZ}:nearestWalkableCell(rawX,rawZ);if(!start)return null;
 const key=(x,z)=>z*GRID_W+x,startKey=key(start.x,start.z),dist=new Map([[startKey,0]]),came=new Map(),open=[{x:start.x,z:start.z,g:0}],closed=new Set();
 while(open.length){open.sort((a,b)=>a.g-b.g);const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;closed.add(nk);
  if(goals.has(nk)){const path=[{x:n.x-HALF_W+.5,z:n.z-HALF_H+.5}];let cur=n;while(came.has(key(cur.x,cur.z))){cur=came.get(key(cur.x,cur.z));path.push({x:cur.x-HALF_W+.5,z:cur.z-HALF_H+.5})}path.reverse();const t=goals.get(nk);const ap={...t,path,pathCost:dist.get(nk)};if(!accept||accept(ap))return ap}
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const x=n.x+dx,z=n.z+dz,k=key(x,z);if(!passable(x,z)||closed.has(k))continue;const ng=n.g+(travelCost(grid[k]));if(ng<(dist.get(k)??Infinity)){dist.set(k,ng);came.set(k,{x:n.x,z:n.z});open.push({x,z,g:ng})}}
 }
 return null;
}
// Reservations live only as long as the trip or work state.
function workSpots(v){
 const spots=[];
 for(const w of villagers){
  if(w===v)continue;
  if(['working','building','clearingSite','workingRock','workingRoad'].includes(w.state))spots.push(w);
  else if(['toWork','toBuild','toRock','toSite'].includes(w.state)&&w.path?.length)spots.push(w.path.at(-1));
 }
 return spots;
}
function freeStation(spots,x,z){
 return spots.every(p=>(p.x-x)**2+(p.z-z)**2>=.55**2);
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
 const candidates=[],spots=workSpots(v);
 for(const t of footprintCells(b.type,b.x,b.z,b.rot)){
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const x=t.x+dx,z=t.z+dz;
   if(grid[z*GRID_W+x]?.build!==b&&walkable(x,z)&&freeStation(spots,t.wx+dx,t.wz+dz))candidates.push({x:t.wx+dx,z:t.wz+dz});
  }
 }
 return reachableApproach(v,candidates,exit?b:null);
}
function buildingApproach(b,v){
 if(b.type==='plot'){
  const x=b.x-.5,z=b.z-.5;
  if(!freeStation(workSpots(v),x,z))return null;
  return reachableApproach(v,[{x,z}]);
 }
 if(b.type!=='farm')return siteApproach(b,v);
 // Remain in the accessible tile, .20 outside the plot. Reserve the actual stop.
 const spots=workSpots(v),stations=new Map();
 for(const t of footprintCells(b.type,b.x,b.z,b.rot)){
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   if(grid[(t.z+dz)*GRID_W+t.x+dx]?.build===b||!walkable(t.x+dx,t.z+dz))continue;
   const stop={x:t.wx+.7*dx,z:t.wz+.7*dz};
   if(freeStation(spots,stop.x,stop.z))
    stations.set((t.z+dz)*GRID_W+t.x+dx,{x:t.wx+dx,z:t.wz+dz,stop});
  }
 }
 const ap=reachableApproach(v,stations.values());
 if(!ap)return null;
 const stop=stations.get(Math.floor(ap.z+HALF_H)*GRID_W+Math.floor(ap.x+HALF_W)).stop;
 ap.path.push(stop);
 return {...ap,...stop};
}
function stockpileApproach(v,anyStore=false){
 const lot=v.lot;
 const eligible=store=>!lot?.foodKind||(!anyStore&&lot.store!==undefined ? lot.store===store : storageRoom(store,lot)>=lotDeliveryNeed(lot)-1e-6);
 const depotEligible=eligible(null);
 const spots=workSpots(v);
 for(const w of villagers){
  if(w!==v&&['return','toSupply'].includes(w.state)&&w.path?.length)spots.push(w.path.at(-1));
 }
 const candidates=[];
 for(const t of grid){
  const d=Math.hypot(t.wx-depotCenter.x,t.wz-depotCenter.z);
  if(depotEligible&&d<=1.65&&d>=.85&&freeStation(spots,t.wx,t.wz))candidates.push({x:t.wx,z:t.wz});
 }
 // Search all food stops in one weighted traversal, including shared fallback stops.
 const extra=[];
 if(v.lot?.foodKind)for(const b of buildings){
  if(b.type!=='granary'||b.progress!==1||!eligible(b))continue;
  for(const side of [-1,1])for(const offset of [-.5,.5]){
   extra.push({x:b.x+side*1.5,z:b.z+offset,store:b},{x:b.x+offset,z:b.z+side*1.5,store:b});
  }
 }
 for(const p of extra)if(freeStation(spots,p.x,p.z))candidates.push(p);
 const free=reachableApproach(v,candidates);
 if(free)return free;
 // In a packed village allow a shared stop instead of starving construction.
 return reachableApproach(v,grid.filter(t=>depotEligible&&Math.hypot(t.wx-depotCenter.x,t.wz-depotCenter.z)<=1.65)
  .map(t=>({x:t.wx,z:t.wz})).concat(extra));
}
function sendVillager(v,x,z,state,job=null,route=null){
 // A fresh assignment cannot inherit the old clock; same-cycle station moves carry a waypoint marker.
 delete v.workCycleBasis;
 v.wandering=false;
 v.routeRetryAt=0;
 if(state==='return'&&!route){
  route=foodDeliveryApproach(v)?.path;
  // A sealed depot must not consume cargo or count as a successful delivery.
  if(!route){
   v.job=job;v.state=state;v.path=[];v.routeRetryAt=gameTime+1;
   return true;
  }
 }
 const path=route||findPath(v.x,v.z,x,z);if(!path.length){v.job=null;v.state='idle';v.path=[];v.retryAt=gameTime+2;if(job?.workers)job.workers=job.workers.filter(w=>w!==v);if(job?.deliveryWorkers)job.deliveryWorkers=job.deliveryWorkers.filter(w=>w!==v);return false}
 v.job=job;v.state=state;v.path=walkingLane(path);v.pathIndex=0;v.tx=path[0].x;v.tz=path[0].z;return true;
}
