// Grid A*: pathfinding is computed only when a villager receives a new destination.
function walkable(x,z){if(x<0||z<0||x>=SIZE||z>=SIZE)return false;const t=grid[z*SIZE+x];return !!t&&t.type!=='water'&&t.type!=='rock'&&!t.build}
function nearestWalkableCell(cx,cz,maxRadius=7){
 const sx=clamp(cx,0,SIZE-1),sz=clamp(cz,0,SIZE-1);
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
function findPath(sx,sz,tx,tz){
 const toCell=(x,z)=>({x:clamp(Math.floor(x+HALF),0,SIZE-1),z:clamp(Math.floor(z+HALF),0,SIZE-1)});
 const rawS=toCell(sx,sz),rawG=toCell(tx,tz),s0=nearestWalkableCell(rawS.x,rawS.z),goal=nearestWalkableCell(rawG.x,rawG.z);
 if(!s0||!goal)return [];
 const key=(x,z)=>z*SIZE+x,open=[{...s0,g:0,f:Math.abs(goal.x-s0.x)+Math.abs(goal.z-s0.z)}],came=new Map(),cost=new Map([[key(s0.x,s0.z),0]]),closed=new Set();
 while(open.length){open.sort((a,b)=>a.f-b.f);const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;
  if(n.x===goal.x&&n.z===goal.z){const path=[{x:n.x-HALF+.5,z:n.z-HALF+.5}];let cur=n;while(came.has(key(cur.x,cur.z))){cur=came.get(key(cur.x,cur.z));path.push({x:cur.x-HALF+.5,z:cur.z-HALF+.5})}return path.reverse()}
  closed.add(nk);
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const x=n.x+dx,z=n.z+dz,k=key(x,z);if(!walkable(x,z)||closed.has(k))continue;const step=grid[k]?.road?.82:1,ng=n.g+step;if(ng<(cost.get(k)??Infinity)){cost.set(k,ng);came.set(k,{x:n.x,z:n.z});open.push({x,z,g:ng,f:ng+Math.abs(goal.x-x)+Math.abs(goal.z-z)})}}
 }
 return [];
}
// Multi-target Dijkstra: search once for the nearest reachable work tile.
// The previous implementation ran a full A* separately for every perimeter tile;
// several idle villagers doing that every simulation tick could stall the whole page.
function reachableApproach(v,candidates){
 const goals=new Map();
 for(const p of candidates){const gx=Math.floor(p.x+HALF),gz=Math.floor(p.z+HALF);if(!walkable(gx,gz))continue;const t=grid[gz*SIZE+gx];if(t)goals.set(gz*SIZE+gx,t)}
 if(!goals.size)return null;
 const rawX=clamp(Math.floor(v.x+HALF),0,SIZE-1),rawZ=clamp(Math.floor(v.z+HALF),0,SIZE-1);
 const start=nearestWalkableCell(rawX,rawZ);if(!start)return null;
 const key=(x,z)=>z*SIZE+x,startKey=key(start.x,start.z),dist=new Map([[startKey,0]]),came=new Map(),open=[{x:start.x,z:start.z,g:0}],closed=new Set();
 while(open.length){open.sort((a,b)=>a.g-b.g);const n=open.shift(),nk=key(n.x,n.z);if(closed.has(nk))continue;closed.add(nk);
  if(goals.has(nk)){const path=[{x:n.x-HALF+.5,z:n.z-HALF+.5}];let cur=n;while(came.has(key(cur.x,cur.z))){cur=came.get(key(cur.x,cur.z));path.push({x:cur.x-HALF+.5,z:cur.z-HALF+.5})}path.reverse();const t=goals.get(nk);return {x:t.wx,z:t.wz,path,pathCost:dist.get(nk)}}
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){const x=n.x+dx,z=n.z+dz,k=key(x,z);if(!walkable(x,z)||closed.has(k))continue;const ng=n.g+(grid[k]?.road?.82:1);if(ng<(dist.get(k)??Infinity)){dist.set(k,ng);came.set(k,{x:n.x,z:n.z});open.push({x,z,g:ng})}}
 }
 return null;
}
function siteApproach(b,v){
 const def=buildingDefs[b.type],w=(b.rot%2?def.d:def.w)/2,d=(b.rot%2?def.w:def.d)/2;
 // Try rings outward from the footprint and stop at the first ring that has a reachable cell.
 // (Collecting every ring 0..5 into one goal set let a villager "work" at their own far-away tile, e.g. the stockpile.)
 for(let r=0;r<=5;r++){const spanX=Math.ceil(w)+r+1,spanZ=Math.ceil(d)+r+1,candidates=[];
  for(let dx=-spanX;dx<=spanX;dx++)for(let dz=-spanZ;dz<=spanZ;dz++)if(Math.abs(dx)===spanX||Math.abs(dz)===spanZ){const gx=Math.floor(b.x+HALF)+dx,gz=Math.floor(b.z+HALF)+dz;if(gx<0||gz<0||gx>=SIZE||gz>=SIZE)continue;const t=grid[gz*SIZE+gx];if(t)candidates.push({x:t.wx,z:t.wz})}
  const ap=reachableApproach(v,candidates);if(ap)return ap;
 }
 return null;
}
function buildingApproach(b,v){return siteApproach(b,v)}
function stockpileApproach(v){
 const candidates=[];for(let z=0;z<SIZE;z++)for(let x=0;x<SIZE;x++){const t=grid[z*SIZE+x];if(t&&Math.hypot(t.wx-1.8,t.wz-1.8)<=2.8)candidates.push({x:t.wx,z:t.wz})}
 return reachableApproach(v,candidates);
}
function sendVillager(v,x,z,state,job=null){
 const path=findPath(v.x,v.z,x,z);if(!path.length){v.job=null;v.state='idle';v.path=[];v.retryAt=gameTime+2;if(job?.workers)job.workers=job.workers.filter(w=>w!==v);if(job?.deliveryWorkers)job.deliveryWorkers=job.deliveryWorkers.filter(w=>w!==v);return false}
 v.job=job;v.state=state;v.path=path;v.pathIndex=0;v.tx=path[0].x;v.tz=path[0].z;return true;
}
