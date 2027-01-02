// Production engine contracts (no research transform). Local controlled work
// fixtures provide one completed hut/target; not a claimed zero-stock campaign.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
let n=0;
const check=(label,fn)=>{fn();n++;console.log('PASS FS'+n+' '+label)};
const clone=x=>JSON.parse(JSON.stringify(x));
const expose=`globalThis.__forestProbe={forestTask,forestLand,forestRange,growForest,treeStateOf,serializeTreeRecords,forageQuotaParts,forageDebit,repackTreeRenderSlots,managedForestSlotCap,treeLumberYield,treeSpeciesTraitParts,get treeCapacity(){return treeCapacity},get renderCount(){return treeInst.count},get originalTreeRecords(){return originalTreeRecords.map(p=>({...p}))},renderProbe(ids){const reg=drawRegrowth,hide=hideTreeRenderSlot,calls=[];try{drawRegrowth=function(id,...rest){calls.push(['grow',id]);return reg(id,...rest)};hideTreeRenderSlot=function(p){calls.push(['hide',p.id]);return hide(p)};repackTreeRenderSlots(ids);return calls;}finally{drawRegrowth=reg;hideTreeRenderSlot=hide}}};`;
const boot=(seed,opts={})=>bootGame(seed,{tutorial:false,...opts,experimentPatch:expose});
const active=(s,cell)=>s.treeRecords.filter(p=>p.cell===cell&&s.forestProbe.treeStateOf(p)!=='removed');
const step=(s)=>{s.stepVillagers(.05);s.setTimeForWorkTest(s.gameTime+.05);};
const pose=(s,b,v,id,plant,x,z)=>{b.workers=[v];Object.assign(v,{job:b,state:'working',treeId:id,planting:plant,wait:0,x,z,tx:x,tz:z,readyAt:0,retryAt:0,path:[]});delete v.workCycleBasis;};
function idle(s){for(const b of s.buildings){b.active=false;b.workers=[];}for(const v of s.villagers){s.releaseVillager(v);Object.assign(v,{job:null,state:'idle',wait:1e9,retryAt:1e9,readyAt:0,path:[],wandering:false})}}
function setup(seed){
 // Local planting fixture stays on the original 22×22 legacy map; the
 // production default map is now 36×36 F3.
 const h=boot(seed,{search:'?new=1&seed='+seed+'&size=22&tutorial=0'}),{sim:s,api}=h,f=s.forestProbe;
 const [x,z]=s.grid.frontierLayoutPlan.reservedSupport.lumber;assert.ok(s.canPlace('lumber',x,z,0));s.seedBuild('lumber',x,z);const b=s.buildings.at(-1);
 idle(s);b.forestCut=false;b.forestPlant=true;b.plantSpecies='oak';b.active=true;b.stopAt=null;s.resources.happiness=100;
 const c=s.grid.map((t,cell)=>({t,cell,ids:active(s,cell)})).filter(q=>f.forestLand(q.t)&&Math.hypot(q.t.wx-b.x,q.t.wz-b.z)<4.5&&q.ids.length>=2&&s.canPlace('plot',Math.round(q.t.wx),Math.round(q.t.wz),0)).sort((a,b)=>b.ids.length-a.ids.length)[0];assert.ok(c);
 return {...h,s,b,t:c.t,cell:c.cell,v:s.villagers[0],w:s.villagers[1]};
}
function fill(h,firstSnapshot=false){
 const {s,b,t,cell,v,w,snapshot}=h,f=s.forestProbe,startIds=new Set(s.treeRecords.map(p=>p.id)),startCount=active(s,cell).length,beginWood=s.resources.wood,times=[];
 for(let i=startCount;i<6;i++){
  assert.equal(f.forestTask(b,~cell,{cut:false,plant:true}),'plant');
  pose(s,b,v,~cell,true,t.wx,t.wz);
  const second=s.lumberApproach(b,w);if(second)assert.notEqual(w.treeId,~cell);w.job=null;w.retryAt=1e9;
  if(firstSnapshot&&i===startCount){
   for(let k=0;k<40;k++)step(s);const checkpoint=snapshot.capture();const exact=snapshot.compare(checkpoint,snapshot.capture());assert.ok(exact.equal);
   for(let k=0;k<8;k++)step(s);assert.ok(snapshot.restore(checkpoint).ok);const same=snapshot.compare(checkpoint,snapshot.capture());assert.ok(same.equal,JSON.stringify(same.differences?.slice(0,4)));for(let k=0;k<140&&s.villagers[0].job;k++)step(s);
   // Runtime object identity can be replaced by snapshot restore; do not
   // continue with stale JS object references after this controlled check.
   assert.equal(active(s,cell).length,i+1);
   return {partial:true,cell,initial:startCount};
  }
  let k=0;while(v.job===b&&k<160){step(s);k++;}
  assert.equal(active(s,cell).length,i+1);assert.ok(k*.05>=6&&k*.05<=6.1);times.push(k*.05);
 }
 assert.equal(active(s,cell).length,6);assert.equal(f.forestTask(b,~cell,{cut:false,plant:true}),'');assert.equal(s.plantedTreeSlot(cell,'oak'),null);assert.equal(s.resources.wood,beginWood);
 assert.equal(s.groundLots.filter(l=>l.kind==='wood').length,0);assert.ok(f.renderCount===s.treeRecords.length&&f.renderCount<=f.treeCapacity);
 return {startIds,startCount,times,added:active(s,cell).filter(p=>!startIds.has(p.id))};
}
check('V2 natural forest keeps 1–3, capacity six and identity yields are one',()=>{
 for(const seed of [11,37,719]){const {sim:s}=boot(seed),f=s.forestProbe,counts=new Map();for(const p of s.treeRecords)counts.set(p.cell,(counts.get(p.cell)||0)+1);assert.ok([...counts.values()].every(k=>k>=1&&k<=3));assert.equal(f.managedForestSlotCap(),6);assert.equal(f.treeLumberYield({species:'oak'}),1);assert.equal(f.treeLumberYield({species:'pine'}),1);assert.match(f.treeSpeciesTraitParts('pine').main,/^1 木材/);}
 const {sim:s}=boot(37),f=s.forestProbe;assert.equal(s.materialVersion,2);assert.equal(f.managedForestSlotCap(),6);assert.equal(f.treeLumberYield({species:'oak'}),1);assert.equal(f.treeLumberYield({species:'pine'}),1);assert.match(f.treeSpeciesTraitParts('pine').main,/^1 木材/);
 const cell=s.grid.findIndex(t=>t.type==='grass'&&!t.build&&!t.road);const id=s.plantedTreeSlot(cell,'oak'),num=s.treeRecords.length;assert.ok(id>=0);const id2=s.plantedTreeSlot(cell,'pine');assert.ok(id2!==null&&id2!==id);assert.equal(s.treeRecords.length,num+1);
});
check('actual new planting cycles, full cap, claims, native cold tree identity and sapling draw branch',()=>{
 for(const seed of [11,37]){
  const q=setup(seed),{s,b,cell}=q,f=s.forestProbe,res=fill(q);assert.ok(res.added.length>=3);
  const all=active(s,cell),ids=all.map(p=>p.id),before=all.map(p=>[p.id,p.cell,p.x,p.z,p.species,f.treeStateOf(p),s.saplingIds.get(p.id)??0]);assert.ok(s.save());
  const c=boot(seed,{nativeRaw:s.savedRaw}),cf=c.sim.forestProbe;assert.equal(JSON.stringify(active(c.sim,cell).map(p=>[p.id,p.cell,p.x,p.z,p.species,cf.treeStateOf(p),c.sim.saplingIds.get(p.id)??0])),JSON.stringify(before));
  const young=res.added.map(p=>p.id),calls=cf.renderProbe(c.sim.treeRecords.map(p=>p.id).reverse());for(const id of young){assert.ok(calls.some(x=>x[0]==='grow'&&x[1]===id));assert.ok(!calls.some(x=>x[0]==='hide'&&x[1]===id));}
  assert.equal(cf.renderCount,c.sim.treeRecords.length);assert.equal(c.sim.plantedTreeSlot(cell,'oak'),null);
  for(let i=0;i<5;i++)cf.growForest();assert.ok(young.every(id=>cf.treeStateOf(c.sim.treeRecords[id])==='sapling'));cf.growForest();assert.ok(young.every(id=>cf.treeStateOf(c.sim.treeRecords[id])==='mature'));
  const ledger=c.sim.forageSeasonState(),parts=()=>cf.forageQuotaParts(ids,ledger.used,9).map(p=>({...p,hut:'single-cell-contract',season:ledger.key}));
  assert.equal(cf.forageDebit(parts(),9),1);assert.equal(cf.forageDebit(parts(),9),0);
 }
});
check('full snapshot restores an in-progress negative-cell planting job exactly',()=>{const q=setup(37),r=fill(q,true);assert.ok(r.partial)});
check('actual mature planted ID yields one wood; paid building clearance kills seedlings/stumps permanently',()=>{
 const q=setup(37),{s,api,b,cell,t,v}=q,f=s.forestProbe,res=fill(q),young=res.added.map(p=>p.id);for(let i=0;i<6;i++)f.growForest();
 b.forestCut=true;b.forestPlant=false;b.forestCutTokens=2;b.forestCutClock=s.gameTime;
 const id=young.find(id=>s.forestryPlan(b,null,true).allowedCuts.has(id));assert.ok(Number.isInteger(id));const rec=s.treeRecords[id];pose(s,b,v,id,false,rec.x,rec.z);
 let k=0;while(!s.groundLots.some(l=>l.kind==='wood'&&l.source==='lumber')&&k<240){step(s);k++;}
 const lot=s.groundLots.find(l=>l.kind==='wood'&&l.source==='lumber');assert.ok(lot);assert.equal(lot.amount,1);assert.equal(f.treeStateOf(rec),'stump');
 b.forestCut=false;b.forestPlant=false;b.active=false;
 for(const actor of s.villagers){if(!actor.carry)s.releaseVillager(actor);actor.retryAt=0;actor.readyAt=0;actor.wait=0;}
 for(let i=0;i<90&&s.resources.wood<1;i++)assert.ok(api.advance(1).ok);assert.equal(s.resources.wood,1);assert.equal(s.deliveries.wood,1);
 // One of the remaining existing records is explicitly set to a sapling in
 // this local fixture. A paid real building clears it and the cut stump,
 // and only the residual mature entities require clearing labor/produce wood.
 const sap=active(s,cell).find(p=>p.id!==id&&f.treeStateOf(p)==='mature');assert.ok(s.removeTreeInstance(sap.id));s.saplingIds.set(sap.id,4);sap.state='sapling';
 const order=api.execute({type:'build',building:'plot',x:Math.round(t.wx),z:Math.round(t.wz),rot:0});assert.ok(order.ok,JSON.stringify(order));assert.equal(s.saplingIds.has(sap.id),false);assert.equal(s.stumps.has(id),false);assert.equal(s.plantedTreeSlot(cell,'pine'),null);
 for(let i=0;i<120&&s.buildings.at(-1).progress<1;i++)assert.ok(api.advance(1).ok);
 assert.equal(s.buildings.at(-1).progress,1);for(let i=0;i<6;i++)f.growForest();
 assert.ok(s.treeRecords.filter(p=>p.cell===cell).every(p=>f.treeStateOf(p)==='removed'));assert.equal(s.plantedTreeSlot(cell,'pine'),null);
});
check('raw without tree records rebuilds planted identities after full same-process restore; cursor cannot skip ID',()=>{
 const {sim:s}=boot(37),f=s.forestProbe,orig=f.originalTreeRecords,cell=s.grid.findIndex(t=>t.type==='grass'&&!t.build&&!t.road),id=s.plantedTreeSlot(cell,'oak');
 assert.ok(s.save());const raw=JSON.parse(s.savedRaw),mut=clone(raw);mut.trees[0].x+=.2;s.setSavedRawForWorkTest(JSON.stringify(mut));assert.ok(s.load());assert.equal(s.treeRecords[0].x,mut.trees[0].x);
 const old={...raw,plantedTrees:[cell,cell],removedForest:[id],stumps:[],saplings:[[id,3]]};delete old.trees;delete old.treeIdSeq;
 s.setSavedRawForWorkTest(JSON.stringify(old));assert.ok(s.load());assert.equal(s.treeRecords.length,orig.length+1);assert.equal(s.treeRecords[0].x,orig[0].x);assert.equal(s.saplingIds.get(id),3);assert.equal(s.materialVersion,2);
});
check('modern historical 7 valid records survive native load; renderer cap/duplicate reject; safe cursor and reused ID',()=>{
 const {sim:s}=boot(11),f=s.forestProbe;assert.ok(s.save());const raw=JSON.parse(s.savedRaw),c=s.grid.findIndex(t=>t.type==='grass'&&!t.build&&!t.road&&!t.clearing&&f.forestLand(t)),t=s.grid[c],n=raw.trees.length;
 for(let i=0;i<7;i++)raw.trees.push({id:n+i,species:'oak',cell:c,x:t.wx+((i%3)-1)*.2,z:t.wz+(Math.floor(i/3)-1)*.2,s:.96,ageSeasons:0,health:1,state:'mature',growLeft:0,planted:true});
 raw.treeIdSeq=Number.MAX_SAFE_INTEGER;const h=boot(11,{nativeRaw:JSON.stringify(raw)}),v=h.sim,vf=v.forestProbe;assert.equal(active(v,c).length,7);assert.equal(v.plantedTreeSlot(c,'pine'),null);assert.ok(v.save());const normalized=JSON.parse(v.savedRaw);assert.equal(normalized.treeIdSeq,normalized.trees.length);
 for(const id of [n,n+1])assert.ok(v.removeTreeInstance(id));const count=v.treeRecords.length,reused=v.plantedTreeSlot(c,'pine');assert.equal(reused,n);assert.equal(v.treeRecords.length,count);assert.equal(v.saplingIds.get(reused),4);assert.equal(active(v,c).length,6);assert.equal(v.plantedTreeSlot(c,'pine'),null);
 const another=v.grid.findIndex(t=>t.type==='grass'&&!t.build&&!t.road&&vf.forestLand(t)&&v.grid.indexOf(t)!==c);const added=v.plantedTreeSlot(another,'oak');assert.equal(added,count);assert.equal(v.treeRecords.length,count+1);
 assert.ok(v.save());const good=JSON.parse(v.savedRaw),before=h.snapshot.capture();
 for(const bad of [(()=>{const d=clone(good);d.trees[1].id=d.trees[0].id;return d})(),(()=>{const d=clone(good);while(d.trees.length<=vf.treeCapacity)d.trees.push({...d.trees[0],id:d.trees.length});return d})()]){
  const txt=JSON.stringify(bad);v.setSavedRawForWorkTest(txt);assert.equal(v.load(),false);assert.equal(v.savedRaw,txt);const cmp=h.snapshot.compare(before,h.snapshot.capture());
  // Native rollback intentionally invalidates the spatial query cache;
  // every physical, identity, resource, claim and saved runtime value must
  // remain identical apart from that one cache generation.
  assert.ok(cmp.equal||cmp.differences.every(d=>d.path==='runtime.timers.spotsVersion'),JSON.stringify(cmp.differences));
  v.setSavedRawForWorkTest(JSON.stringify(good));assert.ok(v.load());
 }
});

check('nursery upgrades future planting in place and preserves saved maturity countdowns',()=>{
 for(const [seed,species,normal] of [[11,'oak',6],[37,'pine',4]]){
  const {s,api,b,cell,t,v}=setup(seed);
  b.plantSpecies=species;
  const plant=()=>{
   const cursor=s.treeRecords.length;
   pose(s,b,v,~cell,true,t.wx,t.wz);
   for(let i=0;i<160&&v.job===b;i++)step(s);
   assert.equal(s.treeRecords.length,cursor+1);
   return cursor;
  };
  const old=plant();
  assert.equal(s.saplingIds.get(old),normal);
  b.forestPlant=false;
  s.resources.stone=3;
  for(const worker of s.villagers){worker.retryAt=0;worker.wait=0;}
  const action={type:'upgradeLumber',buildingId:b.id};
  const view=()=>api.observe().buildings.find(site=>site.id===b.id);
  assert.equal(api.execute(action).result.stone,3);
  assert.equal(view().saplingSeasonReduction,0);
  for(let i=0;i<2400&&b.upgradeProgress!=null;i++)s.stepWorld(.05);
  assert.equal(view().variant,'seedlingYard');
  assert.equal(view().saplingSeasonReduction,1);
  assert.ok(s.footprintCells(b.type,b.x,b.z,b.rot).every(tile=>tile.build===b));
  const oldRemaining=s.saplingIds.get(old);
  assert.ok(oldRemaining>0);
  idle(s);b.active=true;b.forestPlant=true;
  const young=plant();
  assert.equal(s.saplingIds.get(old),oldRemaining);
  assert.equal(s.saplingIds.get(young),normal-1);
  assert.ok(s.save());
  const restored=boot(seed,{nativeRaw:s.savedRaw}).sim;
  assert.equal(restored.saplingIds.get(young),normal-1);
  for(let i=0;i<normal-2;i++)restored.forestProbe.growForest();
  assert.equal(restored.saplingIds.get(young),1);
  restored.forestProbe.growForest();
  assert.equal(restored.forestProbe.treeStateOf(restored.treeRecords[young]),'mature');
 }
});
console.log('FORESTRY-SLOT-CONTRACTS '+n+'/'+n);
