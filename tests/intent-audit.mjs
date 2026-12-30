// Observe voluntary cancellations only. A successful finish, a failed route and
// a change of station need no speculative inference from the next destination.
function target(v){
 if(v.lot)return v.lot;
 if(!v.job)return null;
 const j=v.job;
 // Changing beds, plots or trees within a post is normal crew work.
 if(j.type==='farm'||j.type==='plot')return j.region||j;
 return [j,['toSupply','toSite'].includes(v.state)?'supply':'work'];
}
function same(a,b){
 return a===b||(Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>x===b[i]));
}
export function intentAudit(windowSeconds=2){
 const tracks=new WeakMap(),events=[];
 function observe(v,time,reason,identity=v){
  const task=target(v);
  let t=tracks.get(identity);
  if(!t){
   t={id:++count,x:v.x,z:v.z};
   tracks.set(identity,t);
  }
  // Measure the furthest retreat along the last approach direction, capped
  // at the segment length. A cancelled walk need not imply any backtracking.
  const r=t.retreat;
  if(r&&time-r.time<=windowSeconds+1e-8){
   const reverse=((r.x-v.x)*r.dx+(r.z-v.z)*r.dz)/r.length;
   r.event.retreat=Math.max(r.event.retreat,+Math.min(reverse,r.length).toFixed(2));
  }else t.retreat=null;
  if(!same(task,t.task)){
   t.segment=null;
   t.distance=0;
   t.task=task;
   if(task){
    const p=t.pending;
    if(p&&time-p.time<=windowSeconds+1e-8){
     if(same(task,p.task))p.event.reclaim=true;
     else if(p.event.reason==='staff'&&p.previous&&same(task,p.previous.task)&&time-p.previous.time<=windowSeconds+1e-8)
      p.previous.event.aba=true;
     t.current=p;
    }else t.current=null;
    t.pending=null;
   }else t.current=null;
  }else if(v.state==='toWork'&&v.path.at(-1)?.resumeWork==null){
   const dx=v.x-t.x,dz=v.z-t.z,length=Math.hypot(dx,dz);
   t.distance+=length;
   if(length>0){
    const last=t.segment;
    if(last&&(last.dx*dx+last.dz*dz)>.98*last.length*length){
     last.dx+=dx;last.dz+=dz;last.length=Math.hypot(last.dx,last.dz);
    }else t.segment={dx,dz,length};
   }
  }
  t.x=v.x;t.z=v.z;
  if(!reason)return;
  const work=v.state==='working'?v.wait:v.state==='toWork'?v.path.at(-1)?.resumeWork??0:0;
  const event={worker:t.id,time:+time.toFixed(2),reason,state:v.state,job:v.job?.type,
   x:v.job?.x,z:v.job?.z,bed:v.bed,work:+work.toFixed(2),approach:+t.distance.toFixed(2),
   loaded:!!v.carry||v.state==='toSite'||v.state==='return'};
  events.push(event);
  event.retreat=0;
  t.retreat=v.state==='toWork'&&t.segment?{...t.segment,x:v.x,z:v.z,time,event}:null;
  // Only link consecutive interrupted tasks. Completing B breaks the A-B-A chain.
  t.pending={task,time,event,previous:t.current&&{task:t.current.task,time:t.current.time,event:t.current.event}};
  t.current=null;t.task=null;t.distance=0;
 }
 let count=0;
 function summary(){
  const staff=events.filter(e=>e.reason==='staff');
  const sum=k=>+staff.reduce((n,e)=>n+e[k],0).toFixed(2);
  return {interruptions:events.length,staff:staff.length,reclaims:staff.filter(e=>e.reclaim).length,
   aba:staff.filter(e=>e.aba).length,resetTimer:sum('work'),interruptedApproach:sum('approach'),retreat:sum('retreat'),
   loaded:events.filter(e=>e.loaded&&e.reason!=='removed').length};
 }
 return {observe,events,summary};
}

// Inject only into audited VM runs. Snapshot before release clears the target;
// publish only after the interruption was accepted.
export const auditHook=`
{
 const interrupt=interruptTask,step=stepVillagers;
 interruptTask=function(v,reason){
  const before={...v};
  const accepted=interrupt(v,reason);
  if(accepted)observeIntent(before,gameTime,reason,v);
  return accepted;
 };
 stepVillagers=function(dt){
  step(dt);
  for(const v of villagers)observeIntent(v,gameTime);
 };
}`;
