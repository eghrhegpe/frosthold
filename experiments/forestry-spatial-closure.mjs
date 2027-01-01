// Current-rule GameAPI branch experiment. Saved native root is a genuine past
// campaign, not a fresh current-rule opening. Only public management/build
// actions are issued. All instrumentation records real actor branches/events;
// it never changes resource values, trees, actors, dispatch decisions or rates.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {snap} from './economy-accounting.mjs';
const git=(...args)=>execFileSync('git',args,{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim();
const hash=x=>createHash('sha256').update(x).digest('hex');
const clone=x=>JSON.parse(JSON.stringify(x)),round=x=>Math.round(x*1e6)/1e6;
const FIXTURE=new URL('fixtures/warehouse-fixture-seed77-12y.json',import.meta.url),nativeRaw=fs.readFileSync(FIXTURE,'utf8');
assert.equal(hash(nativeRaw),'ded97f5494a7923ba353ade1e2d2f397754b6c7c1c7c900f194240a708e9a0ff');
assert.equal(git('status','--porcelain','--','src','build.mjs','tools/src-modules.mjs'),'','production source must be clean');
const args=Object.fromEntries(process.argv.slice(2).map(a=>{const i=a.indexOf('=');return [a.slice(2,i),a.slice(i+1)];}));
const seconds=Number(args.seconds??360);
assert.ok([15,90,360,720].includes(seconds),'bounded 15/90/360/720s trials only');
const experimentPatch=`
globalThis.__experimentProbe={forestRange,forestMatureIn,forestCutTokensPreview,forestryCandidates,treeStateOf,forageRangeStats,forestTrees,forageQuotaParts,forestLand,treeRecord,woodPolicy,siteApproach,treeLumberYield,
 featureRules:()=>({posts:workOptions.posts,fixedPosts:SCENARIO.policies.labor.fixedPosts,reserve:p2.forestry.reserve,burst:p2.forestry.burst,regrow:p2.forestry.regrow,oakSeasons:treeSpecies.oak.saplingSeasons,pineSeasons:treeSpecies.pine.saplingSeasons,jobMax:buildingDefs.lumber.jobs,cost:buildingDefs.lumber.cost}),
 installObserver(observer){
  const originalClock=advanceProductionClock,originalGrow=growForest,originalSpend=forestCutSpend,originalApproach=lumberApproach;
  advanceProductionClock=function(v,interval,dt){const result=originalClock.apply(this,arguments);if(v.job?.type==='lumber')observer.paid(v,dt,interval);return result;};
  growForest=function(){const before=[...saplings.keys()];const result=originalGrow.apply(this,arguments);observer.grown(before.filter(id=>!saplings.has(id)&&!removedForest.has(id)));return result;};
  forestCutSpend=function(b){const before=b.forestCutTokens,result=originalSpend.apply(this,arguments);observer.spend(b,before,b.forestCutTokens);return result;};
  lumberApproach=function(b,v){const result=originalApproach.apply(this,arguments);observer.approach(b,v,!!result);return result;};
 }
};
`;
const spec=[{arm:'A',name:'one hut / two posts',site:null},{arm:'B',name:'two huts / high overlap / one post each',site:[2,-9,0]},{arm:'C',name:'two huts / expanded coverage / one post each',site:[9,0,0]}];
const baseId=35;
function makeProbe(){
 let sim,dt=0,token=null,begin,win,popSeconds=0,seenCount=0;
 const drops=[],deliveries=[],treeEvents=[],tokenEvents=[],labor={},support={},buildLabor={},approaches={},foodUses={},woodUses={};
 const actorIds=new WeakMap();let nextActor=0;
 const aid=v=>{if(!actorIds.has(v))actorIds.set(v,++nextActor);return actorIds.get(v);};
 const add=(o,k,n)=>o[k]=(o[k]||0)+n;
 const row=(table,id)=>table[id]??={};
 const isLumber=b=>b?.type==='lumber';
 const t=()=>round(sim.gameTime);
 const tree=id=>sim.treeRecords[id];
 const res=()=>({t:t(),population:sim.villagers.length,food:sim.resources.food,health:sim.resources.health,happiness:sim.resources.happiness,wood:sim.resources.wood,firewood:sim.resources.firewood,tools:sim.resources.tools,toolWear:sim.resources.toolWear});
 const mins=()=>{const s=res();for(const k of ['population','food','health','firewood'])win.min[k]=Math.min(win.min[k],s[k]);win.max.population=Math.max(win.max.population,s.population);};
 return {
  attach(s){
   sim=s;begin=res();win={min:{...begin},max:{population:begin.population},foodShortfallSeconds:0,ticks:0};
   const rule=sim.p2.jobs.lumber,work=rule.work;
   rule.work=function(v,b){
    const id=v.treeId,plant=!!v.planting,prior=plant?new Set(sim.saplingIds.keys()):null;
    const out=work.apply(this,arguments);
    if(!plant&&out){assert.ok(sim.stumps.has(id));treeEvents.push({kind:'cut',t:t(),hut:b.id,actor:aid(v),id,species:tree(id).species});}
    if(plant){
     const ids=[...sim.saplingIds.keys()].filter(id=>!prior.has(id));
     for(const plantedId of ids){assert.ok(sim.removedTrees.has(plantedId));treeEvents.push({kind:'plant',t:t(),hut:b.id,actor:aid(v),id:plantedId,target:id,species:tree(plantedId).species,growLeft:sim.saplingIds.get(plantedId)});}
    }
    return out;
   };
   for(const type of ['woodcutter','blacksmith']){
    const r=sim.p2.jobs[type],orig=r.work;
    r.work=function(v,b){const before=b.inputs?.wood??0;const out=orig.apply(this,arguments);const used=before-(b.inputs?.wood??0);if(used>1e-8)add(woodUses,type,used);return out;};
   }
   const consume=sim.p2.food.consume;
   sim.p2.food.consume=function(amount,reason){const result=consume.apply(this,arguments);const r=row(foodUses,reason??'unspecified');add(r,'requested',amount);add(r,'consumed',result);if(reason==='daily'&&amount-result>1e-8)win.foodShortfallSeconds+=dt;return result;};
   sim.experimentProbe.installObserver(this);
  },
  worldBegin(d){dt=d;win.ticks++;},afterHeat(){},beginActors(d,g,y,season,st,n){assert.ok(Math.abs(dt-d)<1e-8);seenCount=0;popSeconds+=n*d;},
  actorStart(v,ready){assert.equal(token,null);seenCount++;return token={state:v.state,job:v.job,post:v.post,lot:v.lot,planting:v.planting,x:v.x,z:v.z,paid:0,ready};},
  paid(v,d,interval){assert.ok(token);token.paid+=d;add(row(labor,v.job.id),v.planting?'plantPaid':'cutPaid',d);},
  actorEnd(v,a,blocked,cancelled){
   assert.equal(a,token);token=null;
   const moving=Math.hypot(v.x-a.x,v.z-a.z),state=a.state,b=a.job;
   if(isLumber(b)&&b.progress>=1&&['working','toWork'].includes(state)){
    const r=row(labor,b.id);
    add(r,'assigned',dt);
    if(state==='working'){add(r,a.paid>0?'paidBranch':'wait',dt);}
    else{add(r,'travelBranch',dt);if(blocked)add(r,'blockedTravel',dt);if(moving>1e-9){add(r,'movingSeconds',dt);add(r,'movingDistance',moving);}}
   }
   if(isLumber(b)&&['toBuild','building','clearingSite','toSupply','toSite'].includes(state))add(row(buildLabor,b.id),state,dt);
   if(a.lot?.source==='lumber'&&['return','toPickup'].includes(state)){
    const b=sim.buildings.find(b=>b.type==='lumber'&&b.x===a.lot.fx&&b.z===a.lot.fz);
    const r=row(labor,b?.id??'unknown');add(r,'woodTransportBranch',dt);if(moving>1e-9){add(r,'woodTransportMoving',dt);add(r,'woodTransportDistance',moving);}if(blocked)add(r,'woodTransportBlocked',dt);
   }
   if(isLumber(a.post)&&!(b===a.post&&['working','toWork'].includes(state)))add(row(support,a.post.id),state,dt);
  },
  endActors(){assert.equal(token,null);assert.equal(seenCount,sim.villagers.length);},
  worldEnd(){mins();dt=0;},beforeHarvest(){},sow(){},frost(){},
  grown(ids){for(const id of ids)treeEvents.push({kind:'mature',t:t(),id,species:tree(id).species});},
  spend(b,before,after){if(before-after>1e-8)tokenEvents.push({t:t(),hut:b.id,before,after,spent:before-after});},
  approach(b,v,ok){const r=row(approaches,b.id);add(r,'attempts',1);if(!ok){add(r,'failures',1);if(b.forestCutTokens<1)add(r,'failuresTokenBelowOne',1);}},
  drop(v,b,sourceJob,created,args){
   for(const l of created)if(l.kind==='wood')drops.push({t:t(),id:l.id,hut:b?.id??null,source:l.source,amount:l.amount,actor:aid(v)});
  },
  finishLot(v,lot,remaining,before,after){
   if(lot?.kind!=='wood')return;
   const qty=(after.wood||0)-(before.wood||0);
   if(qty>1e-8)deliveries.push({t:t(),id:lot.id,source:lot.source,amount:qty,remaining});
  },
  finish(){return clone({begin,window:win,popSeconds,drops,deliveries,treeEvents,tokenEvents,labor,support,buildLabor,approaches,foodUses,woodUses});}
 };
}
function rootState(){const q=bootGame(77,{tutorial:false,nativeRaw,experimentPatch});const {sim,snapshot}=q;assert.equal(sim.materialVersion,2);assert.equal(sim.villagers.length,32);assert.equal(sim.buildings.length,59);assert.equal(sim.popCap(),32);return q;}
function candidateInfo(q,site){
 const {sim,api}=q,p=sim.experimentProbe,b=sim.buildings.find(b=>b.id===baseId);
 const base=p.forestryCandidates(b,{cut:true,plant:false}).cut.map(t=>t.id);
 const box=site?sim.footprintCells('lumber',...site):[],fp=new Set(box);
 const baseAfter=base.filter(id=>!fp.has(sim.grid[sim.treeRecords[id].cell]));
 const nextSite=site&&{type:'lumber',x:site[0],z:site[1],rot:site[2]};
 if(site){assert.ok(api.sites('lumber',sim.grid.length*4).some(s=>s[0]===site[0]&&s[1]===site[1]&&s[2]===site[2]));assert.ok(sim.canPlace('lumber',...site));}
 const next=site?p.forestryCandidates(nextSite,{footprint:fp,cut:true,plant:false}).cut.map(t=>t.id):[];
 const overlap=next.filter(id=>baseAfter.includes(id));
 const union=[...new Set([...baseAfter,...next])];
 const route=site?p.siteApproach(nextSite,{x:sim.depotCenter.x,z:sim.depotCenter.z}):null;
 const quote=site?clone(sim.clearingQuote('lumber',...site)):null;
 assert.ok(!site||route,'new construction must have native entry route');assert.ok(!site||box.every(t=>t.type==='grass'));
 assert.ok(!site||!sim.treeRecords.some(p=>fp.has(sim.grid[p.cell])&&q.sim.experimentProbe.treeStateOf(p)!=='removed'),'clean sites: no lost trees or seedlings');
 return {source:'native spatial projection at common saved root',site,baseIds:baseAfter,nextIds:next,overlapIds:overlap,unionIds:union,base:baseAfter.length,next:next.length,overlap:overlap.length,union:union.length,marginal:next.length-overlap.length,route:route?{weightedCost:route.pathCost,waypoints:route.path.length}:null,quote,
   optimisticOneTimeStockBound:Math.max(0,union.length-6),frozenMatureTokenRefillPerYear:(baseAfter.length+next.length)*360/540,rawForestOnly:true,annualWoodPrediction:null};
}
function sample(q,ids){
 const {sim}=q,p=sim.experimentProbe;
 const huts=ids.map(id=>sim.buildings.find(b=>b.id===id)).filter(Boolean).map(b=>{
  const mature=p.forestMatureIn(b),raw=p.forestryCandidates(b,{cut:true,plant:true}),plan=sim.forestryPlan(b,null,true);
  return {id:b.id,x:b.x,z:b.z,progress:b.progress,active:b.active,staffLimit:b.staffLimit??null,material:{required:b.materialsRequired??0,delivered:b.materialsDelivered??0,inTransit:b.materialsInTransit??0},
   mature,physicalMatureIds:raw.cut.map(t=>t.id),tokens:p.forestCutTokensPreview(b),eligible:b.progress>=1&&b.active!==false?plan.allowedCuts.size:null,stumps:raw.plant.filter(t=>t.id>=0).length,openSlots:raw.plant.filter(t=>t.id<0).length,
   crew:sim.villagers.filter(v=>v.job===b&&['working','toWork'].includes(v.state)).length,posts:sim.villagers.filter(v=>v.post===b).length};
 });
 const gather=sim.buildings.filter(b=>b.type==='gather'&&b.active!==false&&b.progress>=1).map(b=>({id:b.id,...clone(sim.forageRangeStats(b)),treeIds:Array.from(sim.forestTrees(b),x=>typeof x==='number'?x:x.id)}));
 return {time:round(sim.gameTime),year:sim.year,season:sim.seasonIndex,seasonTime:round(sim.seasonTime),pop:sim.villagers.length,cap:sim.popCap(),health:sim.resources.health,food:sim.resources.food,wood:sim.resources.wood,firewood:sim.resources.firewood,tools:sim.resources.tools,woodPhysical:snap(sim).wood,woodAvailable:p.woodPolicy.available(),allWoodLots:sim.groundLots.filter(l=>l.kind==='wood').map(l=>({id:l.id,source:l.source,amount:l.amount,claimed:!!l.worker})),huts,gather,worldTrees:{mature:sim.treeRecords.filter(t=>p.treeStateOf(t)==='mature').length,sapling:sim.saplingIds.size,stump:sim.stumps.size},activeRoleAssignments:ids.map(id=>[id,sim.villagers.filter(v=>v.job?.id===id&&['working','toWork'].includes(v.state)).length])};
}
function branch(arm,common,{instrument=true,limit=seconds}={}){
 const probe=instrument?makeProbe():null;
 const q=bootGame(77,{tutorial:false,nativeRaw,experimentPatch,...(probe?{ledger:probe}:{})}),{sim,api,snapshot}=q;
 assert.ok(snapshot.compare(common,snapshot.capture()).equal,'cold root must be exactly equal');
 const before=snapshot.capture(),projection=candidateInfo(q,arm.site);
 assert.ok(snapshot.compare(before,snapshot.capture()).equal,'projection must be read-only');
 const t0=sim.gameTime,initial=sample(q,[baseId]),startLots=new Set(sim.groundLots.map(l=>l.id)),actions=[],samples=[];
 const initialUnfinished=sim.buildings.filter(b=>b.progress<1).map(b=>b.id);
 function act(action){const result=clone(api.execute(action));actions.push({t:round(sim.gameTime),action,result});assert.ok(result.ok,JSON.stringify({action,result}));return result;}
 for(const b of sim.buildings.filter(b=>b.type==='lumber'&&b.id!==baseId))act({type:'setActive',buildingId:b.id,active:false});
 act({type:'setStaff',buildingId:baseId,limit:2});act({type:'setRoleCap',role:'lumber',limit:2});act({type:'setStopAt',buildingId:baseId,value:null});
 act({type:'setPriority',buildingId:baseId,priority:3});
 for(const key of ['cut','plant'])act({type:'setForestOption',buildingId:baseId,key,enabled:true});
 act({type:'setForestSpecies',buildingId:baseId,species:'oak'});
 let newId=null,buildComplete=null,firstDelivered=null;
 if(arm.site){const [x,z,rot]=arm.site;newId=act({type:'build',building:'lumber',x,z,rot}).result.buildingId;act({type:'setPriority',buildingId:newId,priority:3});}
 const ids=newId===null?[baseId]:[baseId,newId];
 samples.push(sample(q,ids));
 for(let sec=1;sec<=limit;sec++){
  assert.ok(api.advance(1).ok);
  const b=newId&&sim.buildings.find(b=>b.id===newId);
  if(b&&firstDelivered===null&&b.materialsDelivered>0)firstDelivered=round(sim.gameTime);
  if(b&&buildComplete===null&&b.progress>=1){
   buildComplete=round(sim.gameTime);
   act({type:'setStaff',buildingId:baseId,limit:1});act({type:'setStaff',buildingId:newId,limit:1});
   act({type:'setStopAt',buildingId:newId,value:null});
   for(const key of ['cut','plant'])act({type:'setForestOption',buildingId:newId,key,enabled:true});
   act({type:'setForestSpecies',buildingId:newId,species:'oak'});
  }
  if(sec%15===0||sec===limit)samples.push(sample(q,ids));
 }
 assert.ok(Math.abs(sim.gameTime-t0-limit)<1e-6);
 const finalSnapshot=snapshot.capture(),final=sample(q,ids);
 assert.ok(snapshot.compare(finalSnapshot,snapshot.capture()).equal,'final query must be read-only');
 const pending=[...sim.groundLots].filter(l=>l.kind==='wood').map(l=>({id:l.id,source:l.source,amount:l.amount,claimed:!!l.worker}));
 const ret={arm:arm.arm,name:arm.name,projection,initial,actions,samples,final,build:{newId,firstDelivered,completeObserved:buildComplete,completed:!!(newId&&sim.buildings.find(b=>b.id===newId)?.progress>=1)},finalSnapshotDigest:snapshot.digest(finalSnapshot)};
 if(probe){
  const p=probe.finish(),newWood=p.drops.filter(e=>e.source==='lumber'),newIds=new Set(newWood.map(e=>e.id)),newDelivered=p.deliveries.filter(e=>newIds.has(e.id)),pendingNew=pending.filter(l=>newIds.has(l.id));
  const cut=p.treeEvents.filter(e=>e.kind==='cut'),plant=p.treeEvents.filter(e=>e.kind==='plant'),mature=p.treeEvents.filter(e=>e.kind==='mature');
  const seen=new Set();let recut=0,matureAfterPlant=0;const plants=new Set(),maturedAfterPlant=new Set();
  for(const e of p.treeEvents){if(e.kind==='plant')plants.add(e.id);if(e.kind==='mature'&&plants.has(e.id)){maturedAfterPlant.add(e.id);matureAfterPlant++;}if(e.kind==='cut'){if(seen.has(e.id)){assert.ok(maturedAfterPlant.has(e.id),'repeat cut needs actual new mature event');recut++;}seen.add(e.id);}}
  const amount=rows=>rows.reduce((n,e)=>n+e.amount,0);
  assert.equal(newWood.length,cut.length);assert.equal(amount(newWood),cut.length);
  assert.equal(new Set(p.drops.map(l=>l.id)).size,p.drops.length,'new lot identity unique');
  assert.ok(Math.abs(amount(newWood)-amount(newDelivered)-amount(pendingNew))<1e-6,'new forestry wood must remain exactly one real lot or one real delivery');
  const completionIds=[...initialUnfinished,...(newId?[newId]:[])].filter(id=>sim.buildings.find(b=>b.id===id)?.progress>=1);
  const buildingWood=completionIds.reduce((n,id)=>n+sim.buildings.find(b=>b.id===id).materialsDelivered,0);
  const spentWood=Object.values(p.woodUses).reduce((a,b)=>a+b,0)+buildingWood;
  const woodResidual=round(final.woodPhysical-initial.woodPhysical-amount(p.drops)+spentWood);
  ret.measurement={...p,cut:cut.length,uniqueCutTrees:seen.size,plant:plant.length,mature:mature.length,matureAfterPlant,recut,producedWood:amount(newWood),deliveredNewWood:amount(newDelivered),pendingNewWood:amount(pendingNew),oldPipelineDelivered:p.deliveries.filter(e=>startLots.has(e.id)).reduce((n,e)=>n+e.amount,0),pendingNew,completedBuildingWood:buildingWood,woodResidual,completedConstructionIds:completionIds};
  assert.equal(woodResidual,0,'whole wood material balance');
 }
 return {ret,finalSnapshot};
}
const commonRoot=rootState(),common=commonRoot.snapshot.capture(),proof={rootDigest:commonRoot.snapshot.digest(common),source:git('rev-parse','HEAD'),sourceTree:git('rev-parse','HEAD:src'),htmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))),fixtureSha256:hash(nativeRaw),rules:clone(commonRoot.sim.experimentProbe.featureRules())};
const selected=args.arm?spec.filter(s=>s.arm===args.arm):spec;
assert.ok(selected.length);
if(seconds===15){
 const x=branch(selected[0],common,{instrument:true}),y=branch(selected[0],common,{instrument:false});
 const c=commonRoot.snapshot.compare(x.finalSnapshot,y.finalSnapshot);
 assert.ok(c.equal,JSON.stringify(c.differences?.slice(0,5)));console.error('15s observer vs plain exact whole snapshot',x.ret.finalSnapshotDigest);
}
const results=[];
for(const arm of selected){
 const start=performance.now(),{ret}=branch(arm,common);
 const m=ret.measurement;
 console.error(JSON.stringify({arm:arm.arm,ms:Math.round(performance.now()-start),build:ret.build,projection:ret.projection.union,pop:ret.final.pop,health:ret.final.health,food:ret.final.food,cut:m.cut,unique:m.uniqueCutTrees,plant:m.plant,mature:m.mature,matureAfterPlant:m.matureAfterPlant,recut:m.recut,delivered:m.deliveredNewWood,pending:m.pendingNewWood,woodResidual:m.woodResidual,labor:m.labor}));
 results.push(ret);
 // Persist completed arms even if a later arm aborts; the final artifact replaces
 // this intermediate file and is distinguished by absence of partial:true.
 if(args.out)fs.writeFileSync(args.out,JSON.stringify({schema:'frosthold-forest-spatial-closure-v1',proof,seconds,partial:true,results},null,2)+'\n');
}
const data={schema:'frosthold-forest-spatial-closure-v1',proof,seconds,results};
const serialized=JSON.stringify(data,null,2)+'\n';if(args.out)fs.writeFileSync(args.out,serialized);else console.log(serialized);
