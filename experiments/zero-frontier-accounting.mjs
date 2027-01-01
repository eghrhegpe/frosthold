// Independent H research-only commodity/source contracts. Native production
// recipes and existing oracle remain unchanged. Fixed expected amounts are
// design facts, not values copied from the just-mutated production rules.
import {ZERO,snap,diffSnap,sameSnap,observeJob} from './economy-accounting.mjs';
function observeHGather(sim,rule,fn,v,b,rest=[]){
 const key=sim.year*4+sim.seasonIndex,read=()=>sim.resources.forestForage?.key===key?{...sim.resources.forestForage.used}:{};
 const old=read(),before=snap(sim),rec=new Map(sim.treeRecords.map(t=>[t.id,t.cell]));
 const allowed=new Set(sim.forestTrees(b)),m=sim.p2.nonToolYieldMult(v,b),cells=u=>{const c=new Map();for(const [id,n] of Object.entries(u)){const k=rec.get(+id);if(k!==undefined)c.set(k,(c.get(k)||0)+n)}return c};
 const c0=cells(old),avail=new Map();for(const id of allowed){const c=rec.get(id);avail.set(c,(avail.get(c)||0)+Math.max(0,.5-(old[id]||0)))}
 const quota=[...avail].reduce((s,[c,n])=>s+Math.min(n,Math.max(0,1-(c0.get(c)||0))),0),want=Math.min(m,quota);
 const ok=fn.apply(rule,[v,b,...rest]),now=read(),actual=diffSnap(before,snap(sim)),expected={...ZERO(),food:want};
 let used=0,sourceOK=true;const c1=cells(now);for(const id of new Set([...Object.keys(old),...Object.keys(now)])){const a=old[id]??0,z=now[id]??0,d=z-a;sourceOK&&=rec.has(+id)&&Number.isFinite(a)&&Number.isFinite(z)&&a>=0&&z>=0&&z<=.5+1e-7&&d>=-1e-7&&(d<=1e-7||allowed.has(+id));used+=d}
 sourceOK&&=[...c1.values()].every(n=>n<=1+1e-7)&&Math.abs(used-want)<2e-6&&!!ok===(want>1e-7);
 return {ok,actual,expected,sourceOK,matched:sourceOK&&sameSnap(actual,expected,2e-6),multiplier:m,sourceUsed:used};
}
export function observeHJob(sim,type,rule,fn,v,b,rest=[]){
 if(type==='gather')return observeHGather(sim,rule,fn,v,b,rest);
 if(type!=='woodcutter'&&type!=='lumber')return observeJob(sim,type,rule,fn,v,b,rest);
 const before=snap(sim),m=type==='woodcutter'?sim.p2.nonToolYieldMult(v,b):1;
 const id=v.treeId,live=type==='lumber'&&!v.planting&&Number.isInteger(id)&&!sim.removedTrees.has(id)&&sim.treeRecords.some(t=>t.id===id&&t.state==='mature');
 const ok=fn.apply(rule,[v,b,...rest]),actual=diffSnap(before,snap(sim));
 const expected=ok?{...ZERO(),...(type==='woodcutter'?{wood:-1,firewood:+(8*m).toFixed(2)}:{wood:1})}:ZERO();
 const sourceOK=type!=='lumber'||(!ok?(!live||!sim.removedTrees.has(id)):live&&sim.removedTrees.has(id)&&sim.stumps.has(id));
 return {ok,actual,expected,sourceOK,matched:sameSnap(actual,expected,2e-6)&&sourceOK,multiplier:m};
}
// Observe already executed native actor branches, never invoke work ourselves.
// Research starts with no tools; all deliberate raw-resource clearing finishes
// before the first delivered tool. A later rock action needs an additional
// frozen-step wear oracle rather than treating its observed wear as expected.
export const hSourceObserver={
 begin(sim,v,token){const j=token.job;let treeId=null,t=null;
  if(token.state==='workingRock'){if(j?.trees)treeId=j.trees[0];else t=j?.t;}
  else if(token.state==='clearingSite'){const o=j?.obstacles?.[j.obstacleIndex];if(o?.kind==='tree')treeId=o.id;else if(o?.kind==='rock')t=o.t;}
  else return null;
  if(Number.isInteger(treeId)){const rec=sim.treeRecords.find(x=>x.id===treeId);if(!rec)return null;return {kind:'tree',id:treeId,mature:!sim.removedTrees.has(treeId)&&rec.state==='mature',sapling:sim.saplingIds.has(treeId),before:snap(sim)};}
  if(t){const key=t.z*(Math.max(...sim.grid.map(x=>x.x))+1)+t.x;return {kind:'rock',id:key,t,live:sim.grid[key]===t&&t.type==='rock'&&!sim.clearedRock.has(key),qty:t.frontierStoneCount,visible:t.boulderIndices?.length,storedTools:sim.resources.tools,before:snap(sim)};}
  return null;
 },
 end(sim,q){let amount=0,sourceOK=true,completed=false;
  if(q.kind==='tree'){completed=q.mature&&sim.removedTrees.has(q.id);amount=completed?1:0;if(q.sapling&&!sim.saplingIds.has(q.id))completed=true;}
  else{completed=q.live&&q.t.type!=='rock'&&sim.clearedRock.has(q.id);sourceOK=Number.isInteger(q.qty)&&q.qty>=1&&q.qty<=3&&q.visible===q.qty;amount=completed?q.qty:0;}
  const actual=diffSnap(q.before,snap(sim)),expected={...ZERO(),[q.kind==='tree'?'wood':'stone']:amount};
  if(!completed&&sameSnap(actual,ZERO(),2e-6)&&sourceOK)return null;
  if(q.kind==='rock'&&q.storedTools!==0)throw Error('H rock source oracle requires separate frozen-step wear contract after tools enter circulation');
  return {kind:q.kind,sourceId:q.id,ok:completed,actual,expected,sourceOK,matched:sourceOK&&sameSnap(actual,expected,2e-6)};
 }
};
