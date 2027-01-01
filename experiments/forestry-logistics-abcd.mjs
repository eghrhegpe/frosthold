// Real, fixed-root, current-engine experiment. A/B use unmodified rules;
// C/D enable ONLY an in-memory local collection prototype at one existing hut (default #35, --hut=14 for reachable study).
// Public GameAPI orders the same six wooden-road cells in B and D. No instant
// construction, no worker teleport, resources/tree growth/tool rates unchanged.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {snap} from './economy-accounting.mjs';
const git=(...a)=>execFileSync('git',a,{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim();
const hash=x=>createHash('sha256').update(x).digest('hex'),cp=x=>JSON.parse(JSON.stringify(x)),r=x=>Math.round(x*1e6)/1e6;
let raw=fs.readFileSync(new URL('fixtures/warehouse-fixture-seed77-12y.json',import.meta.url),'utf8');
const originalRawSha=hash(raw);
assert.equal(hash(raw),'ded97f5494a7923ba353ade1e2d2f397754b6c7c1c7c900f194240a708e9a0ff');
assert.equal(git('status','--porcelain','--','src','build.mjs','tools/src-modules.mjs'),'');
const args=Object.fromEntries(process.argv.slice(2).map(a=>{const i=a.indexOf('=');return [a.slice(2,i),a.slice(i+1)];}));
const horizon=+(args.seconds??90);assert.ok([15,30,60,90,120,180,360].includes(horizon));
const spec=[{arm:'A',road:false,local:false},{arm:'B',road:true,local:false},{arm:'C',road:false,local:true},{arm:'D',road:true,local:true}];
const arms=args.arms?spec.filter(s=>args.arms.split(',').includes(s.arm)):spec;assert.ok(arms.length);
let HUT=+(args.hut??35);const newSite=args.newSite==='true',ROAD=newSite?[]:[[9,4],[8,4],[7,4],[7,5],[7,6],[7,7]];
const localModule=arms.some(a=>a.local)?await import('./forestry-local-wood-prototype.mjs'):null;
assert.ok(newSite||[13,14,35].includes(HUT),'this saved root has only these mature foresters');
if(newSite||HUT!==35)assert.ok(arms.every(a=>!a.road),'the earlier road plan belongs to hut35');
const patch=`
globalThis.__experimentProbe={forestRange,forestMatureIn,forestCutTokensPreview,forestryCandidates,treeStateOf,roadQuote,buildingAccessFacts,buildingApproach,forestLand,
 getLocal:()=>typeof localWoodFacts==='function'?localWoodFacts():null,
 installObserver(o){
  const baseClock=advanceProductionClock,baseGrow=growForest,baseFinish=finishLot,baseReserve=reserveLot,baseCollect=collectLot,baseLeave=leaveLot,baseInput=offerBuildingInputLot;
  advanceProductionClock=function(v,interval,dt){const result=baseClock.apply(this,arguments);if(v.job?.type==='lumber')o.paid(v,dt);return result};
  growForest=function(){const before=[...saplings.keys()];const result=baseGrow.apply(this,arguments);o.grown(before.filter(id=>!saplings.has(id)&&!removedForest.has(id)));return result};
  reserveLot=function(v,l,path){const ok=baseReserve.apply(this,arguments);if(ok&&l.kind==='wood')o.claim(v,l);return ok};
  collectLot=function(v){const l=v.lot,before=v.carry;const result=baseCollect.apply(this,arguments);if(l?.kind==='wood'&&before!==v.carry&&v.carry==='wood')o.pick(v,l);return result};
  finishLot=function(v){const l=v.lot;if(l?.kind!=='wood'){const info=o.beforeProduct(v,l);const result=baseFinish.apply(this,arguments);o.afterProduct(v,l,info);return result;}
    const b=o.beforeFinish(v,l);const result=baseFinish.apply(this,arguments);o.afterFinish(v,l,b);return result};
  offerBuildingInputLot=function(v,b,key){const prior=typeof localWoodFacts==='function'?localWoodFacts().stock:0,result=baseInput.apply(this,arguments);if(result?.localWoodExport)o.exportClaim(v,b,result,prior);return result};
  leaveLot=function(v){const l=v.lot;if(l?.kind==='wood')o.release(v,l);return baseLeave.apply(this,arguments)};
 }
};
`;
function makeProbe(){
 let sim,dt=0,current=null,seen=0,popSec=0,minFood=Infinity,minHealth=Infinity,minPop=Infinity,maxPop=0,ticks=0;
 const cuts=[],plants=[],grown=[],drops=[],finished=[],claims=[],picks=[],leaves=[],woodUses={},foodUses={},labor={},transport={},roadLabor={},allTicks={},woodUsesBySink={},productDrops=[],productFinished=[],fifo=[],exportLineage=[];
 const initial=new Set(),made=new Set();const actorIds=new WeakMap();let seq=0;
 const aid=v=>{if(!actorIds.has(v))actorIds.set(v,++seq);return actorIds.get(v)};
 const add=(o,k,n)=>o[k]=(o[k]||0)+n;
 const row=(o,k)=>o[k]??={};
 const time=()=>r(sim.gameTime),facts=()=>sim.experimentProbe.getLocal();
 const cls=l=>initial.has(l.id)?'old':made.has(l.id)?'new':l.localWoodExport?'localExport':'other';
 return {
  attach(s){
   sim=s;for(const l of sim.groundLots)if(l.kind==='wood')initial.add(l.id);
   const job=sim.p2.jobs.lumber,old=job.work;
   job.work=function(v,b){const id=v.treeId,plant=!!v.planting,before=plant?new Set(sim.saplingIds.keys()):null;
    const result=old.apply(this,arguments);
    if(!plant&&result){assert.ok(sim.stumps.has(id));cuts.push({t:time(),hut:b.id,id,actor:aid(v)});}
    if(plant)for(const planted of sim.saplingIds.keys())if(!before.has(planted))plants.push({t:time(),hut:b.id,id:planted,target:id,actor:aid(v)});
    return result;};
   for(const type of ['woodcutter','blacksmith']){const j=sim.p2.jobs[type],old=j.work;j.work=function(v,b){const n=b.inputs?.wood??0,res=old.apply(this,arguments);const used=n-(b.inputs?.wood??0);if(used>1e-8){add(woodUses,type,used);add(woodUsesBySink,b.id,used);}return res;};}
   const consume=sim.p2.food.consume;sim.p2.food.consume=function(n,reason){const took=consume.apply(this,arguments);const q=row(foodUses,reason??'unspecified');add(q,'requested',n);add(q,'actual',took);return took;};
   sim.experimentProbe.installObserver(this);
  },
  worldBegin(d){dt=d;ticks++;},afterHeat(){},beginActors(d,g,y,s,st,n){assert.ok(Math.abs(d-dt)<1e-8);seen=0;popSec+=n*d;},
  actorStart(v,ready){assert.equal(current,null);seen++;const l=v.lot;return current={state:v.state,job:v.job,plant:!!v.planting,paid:0,x:v.x,z:v.z,ready,lot:l?.kind==='wood'?{id:l.id,source:l.source,group:cls(l),amount:l.amount,localWoodId:l.localWoodId??null,localWoodExport:!!l.localWoodExport,destId:l.dest?.id??null}:null,loaded:!!(v.carry==='wood'&&v.carryAmount>0)};},
  paid(v,d){assert.ok(current);current.paid+=d;add(row(labor,v.job.id),v.planting?'plantPaid':'cutPaid',d);},
  actorEnd(v,a,blocked,cancelled){
   assert.equal(a,current);current=null;add(allTicks,a.state,dt);const d=Math.hypot(v.x-a.x,v.z-a.z);
   if(a.job?.type==='lumber'&&['working','toWork'].includes(a.state)){const q=row(labor,a.job.id);add(q,'assigned',dt);if(a.state==='working')add(q,a.paid>0?'work':'wait',dt);else{add(q,'travel',dt);add(q,'travelDistance',d);if(blocked)add(q,'blockedTravel',dt);}}
   if(a.state==='toRoad'||a.state==='workingRoad'||(a.state==='workingRock'&&ROAD.some(([x,z])=>a.job?.t?.x===x&&a.job?.t?.z===z))){add(roadLabor,a.state,dt);if(blocked)add(roadLabor,'blocked',dt);}
   if(a.lot&&['return','toPickup'].includes(a.state)){
    const q=row(transport,a.lot.id);q.group=a.lot.group;q.source=a.lot.source;q.amount=a.lot.amount;
    if(a.lot.localWoodExport)q.localWoodExport=true;
    const mode=a.loaded?'loaded':'empty';add(q,mode+'Seconds',dt);add(q,mode+'Distance',d);add(q,mode+(blocked?'Blocked':d>1e-10?'Moving':'Stationary'),dt);
   }
  },
  endActors(){assert.equal(current,null);assert.equal(seen,sim.villagers.length);},
  worldEnd(){minFood=Math.min(minFood,sim.resources.food);minHealth=Math.min(minHealth,sim.resources.health);minPop=Math.min(minPop,sim.villagers.length);maxPop=Math.max(maxPop,sim.villagers.length);dt=0;},
  beforeHarvest(){},sow(){},frost(){},
  grown(ids){for(const id of ids)grown.push({t:time(),id});},
  claim(v,l){claims.push({t:time(),actor:aid(v),id:l.id,group:cls(l),source:l.source,from:[v.x,v.z],to:[l.x,l.z],localWoodId:l.localWoodId??null,destId:l.dest?.id??null,localWoodExport:!!l.localWoodExport});},
  pick(v,l){picks.push({t:time(),actor:aid(v),id:l.id,group:cls(l),pos:[v.x,v.z],target:[v.tx,v.tz]});},
  release(v,l){leaves.push({t:time(),actor:aid(v),id:l.id,group:cls(l),pos:[v.x,v.z],carry:v.carry??null,stillLot:sim.groundLots.includes(l)});},
  beforeFinish(v,l){return {t:time(),id:l.id,actor:aid(v),group:cls(l),source:l.source,amount:l.amount,localId:l.localWoodId??null,export:!!l.localWoodExport, destId:l.dest?.id??null,dest:l.dest,central:sim.resources.wood,local:facts()?.stock??0,input:l.dest?.inputs?.wood??0,pos:[v.x,v.z],target:[v.tx,v.tz]};},
  afterFinish(v,l,b){const local=(facts()?.stock??0)-b.local,central=sim.resources.wood-b.central,input=(b.dest?.inputs?.wood??0)-b.input,remaining=sim.groundLots.includes(l)?l.amount:0;
   const qty=local+central+input;assert.ok(qty>=-1e-8&&qty<=b.amount+1e-8);
   assert.ok(Math.abs(b.amount-remaining-qty)<1e-6,'real arrival may only remove physically received quantity');
   const {dest,...safe}=b;finished.push({...safe,local,central,input,remaining,qty});if(local>1e-8)fifo.push({originId:b.id,amount:local,t:time()});
  },
  exportClaim(v,b,l,before){
   const qty=before-(facts()?.stock??0);assert.ok(Math.abs(qty-l.amount)<1e-7,'real export withdrawal');
   let left=qty;const origins=[];for(const e of fifo){const take=Math.min(left,e.amount);if(take>1e-8){origins.push({originId:e.originId,qty:take,receiptAt:e.t});e.amount-=take;left-=take;}if(left<1e-8)break;}
   assert.ok(left<1e-7,'experimental FIFO attribution must close');exportLineage.push({t:time(),id:l.id,destId:b.id,qty,origins});
  },
  beforeProduct(v,l){return ['firewood','tool'].includes(l?.kind)?{t:time(),id:l.id,kind:l.kind,source:l.source,amount:l.amount,before:cp(sim.deliveries)}:null;},
  afterProduct(v,l,b){if(!b)return;const key=b.kind==='tool'?'tools':b.kind,qty=(sim.deliveries[key]||0)-(b.before[key]||0);if(qty>1e-8){const {before,...event}=b;productFinished.push({...event,qty});}},
  drop(v,b,job,created){for(const l of created){if(['firewood','tool'].includes(l.kind))productDrops.push({t:time(),id:l.id,kind:l.kind,source:l.source,qty:l.amount,sinkId:b?.id??null});if(l.kind==='wood'){assert.ok(!initial.has(l.id)&&!made.has(l.id),'unique new wood batch');if(l.source==='lumber')made.add(l.id);drops.push({t:time(),actor:aid(v),id:l.id,hut:b?.id??null,source:l.source,origin:[l.x,l.z],qty:l.amount});}}},
  finishLot(){},
  result(){const closure=Object.values(allTicks).reduce((a,b)=>a+b,0)-popSec;assert.ok(Math.abs(closure)<1e-5);
   for(const q of Object.values(transport))for(const k of ['empty','loaded'])assert.ok(Math.abs((q[k+'Seconds']||0)-['Moving','Blocked','Stationary'].reduce((n,s)=>n+(q[k+s]||0),0))<1e-7);
   assert.ok(Math.abs(fifo.reduce((n,x)=>n+x.amount,0)-(facts()?.stock??0))<1e-7,'FIFO local ending quantity');
   return cp({woodUsesBySink,productDrops,productFinished,exportLineage,fifo,cuts,plants,grown,drops,finished,claims,picks,leaves,woodUses,foodUses,labor,roadLabor,transport,allTicks,popSec,closure,ticks,minFood,minHealth,minPop,maxPop});}
 };
}
let preparation=null,builtRoot=null;
if(newSite){
 // Identical legal setup BEFORE A/C split: actual new building and normal full
 // world ticks, no resource grants, no seedBuild, no instant completion.
 const q=bootGame(77,{nativeRaw:raw,tutorial:false,experimentPatch:patch}),{sim,api,snapshot}=q;
 const actions=[],t0=sim.gameTime,site={x:-2,z:-7,rot:0};
 const act=a=>{const result=cp(api.execute(a));assert.ok(result.ok,JSON.stringify({a,result}));actions.push({t:r(sim.gameTime),action:a,result});return result;};
 const fp=sim.footprintCells('lumber',site.x,site.z,site.rot);
 assert.ok(sim.canPlace('lumber',site.x,site.z,site.rot)&&fp.every(t=>t.type==='grass'));
 assert.ok(!sim.treeRecords.some(p=>fp.includes(sim.grid[p.cell])&&sim.experimentProbe.treeStateOf(p)!=='removed'));
 for(const b of sim.buildings.filter(b=>b.type==='lumber'))act({type:'setActive',buildingId:b.id,active:false});
 act({type:'setRoleCap',role:'lumber',limit:2});
 HUT=act({type:'build',building:'lumber',...site}).result.buildingId;
 act({type:'setPriority',buildingId:HUT,priority:3});
 const b=sim.buildings.find(b=>b.id===HUT);
 let elapsed=0;while(b.progress<1&&elapsed<90){assert.ok(api.advance(1).ok);elapsed++;}
 preparation={originalRawSha,site,hutId:HUT,actions,completed:b.progress>=1,elapsed,progress:b.progress,material:{required:b.materialsRequired,delivered:b.materialsDelivered,inTransit:b.materialsInTransit},initialTime:r(t0),endTime:r(sim.gameTime),pop:sim.villagers.length,woodPhysical:snap(sim).wood,central:sim.resources.wood};
 console.error('LEGAL PREPARATION',JSON.stringify(preparation));
 if(!preparation.completed){if(args.out)fs.writeFileSync(args.out,JSON.stringify({schema:'frosthold-forestry-logistics-abcd-v1',preparation,partial:true,results:[]},null,2)+'\n');process.exit(0);}
 assert.equal(b.materialsDelivered,4);
 assert.ok(sim.save());raw=sim.savedRaw;builtRoot=snapshot.capture();
 preparation.nativeSha=hash(raw);preparation.snapshotSha=hash(JSON.stringify(builtRoot));preparation.snapshotDigest=snapshot.digest(builtRoot);
 if(args.out){fs.writeFileSync(args.out+'.prepared-native.json',raw);fs.writeFileSync(args.out+'.prepared-snapshot.json',JSON.stringify(builtRoot));}
}
const cfg={hutId:HUT,capacity:6,initialLotSeq:JSON.parse(raw).groundLotSeq};
const root=bootGame(77,{nativeRaw:raw,tutorial:false,experimentPatch:patch});
if(builtRoot){const restored=root.snapshot.restore(builtRoot);assert.ok(restored.ok,JSON.stringify(restored));assert.ok(root.snapshot.compare(builtRoot,root.snapshot.capture()).equal,'exact prepared live root restore');}
const common=root.snapshot.capture();
assert.equal(root.sim.villagers.length,32);assert.equal(root.sim.popCap(),32);assert.equal(root.sim.buildings.length,newSite?60:59);
const originalLots=new Set(root.sim.groundLots.filter(l=>l.kind==='wood').map(l=>l.id));
const rootTrees=()=>root.sim.treeRecords.filter(t=>ROAD.some(([x,z])=>t.cell===z*22+x)).map(t=>({id:t.id,state:root.sim.experimentProbe.treeStateOf(t)}));
assert.equal(rootTrees().length,0,'road plan originally free of all tree records');
const roof=root.sim.buildings.find(b=>b.id===HUT),plannedCells=ROAD.map(([x,z])=>root.sim.grid[z*22+x]);
const roadQuote=ROAD.length?root.sim.experimentProbe.roadQuote(plannedCells,{stone:false}):null;
if(roadQuote){assert.equal(roadQuote.wood,6);assert.equal(roadQuote.why,'');}
const nativeAccess=root.sim.experimentProbe.buildingAccessFacts(roof,'storage');
const physicalEndpoints=(nativeAccess.hasAccessDef?nativeAccess.cells:nativeAccess.boundary).filter(c=>c.walkable);
const residentsReachable=root.sim.villagers.filter(v=>root.sim.experimentProbe.buildingApproach(roof,v,'storage')).length;
if(HUT!==35)assert.ok(physicalEndpoints.length&&residentsReachable,'chosen hut must have a native reachable storage endpoint');
assert.ok(root.snapshot.compare(common,root.snapshot.capture()).equal,'read-only access query');
const proof={hutId:HUT,preparation,physicalEndpoints:cp(physicalEndpoints),residentsReachable,source:git('rev-parse','HEAD'),sourceTree:git('rev-parse','HEAD:src'),htmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))),fixtureSha256:originalRawSha,nativeRootSha256:hash(raw),rootDigest:root.snapshot.digest(common),dt:.05,horizon,initialTreeRecordsOnRoad:rootTrees(),hutStorageAccess:cp(nativeAccess),roadForestLand:plannedCells.map(t=>root.sim.experimentProbe.forestLand(t)),initialMatureInHut:root.sim.forestMatureIn(roof),road:roadQuote?{cells:ROAD,quote:{wood:roadQuote.wood,stone:roadQuote.stone,bridges:roadQuote.bridges}}:null};
function branch(arm,observe=true){
 const probe=observe?makeProbe():null;
 const runtime=arm.local?localModule.localWoodRuntimePatch(cfg):'';
 const {sim,api,snapshot}=bootGame(77,{nativeRaw:raw,tutorial:false,experimentPatch:runtime+patch,...(probe?{ledger:probe}:{})});
 if(builtRoot){const restored=snapshot.restore(common);assert.ok(restored.ok,JSON.stringify(restored));}
 assert.ok(snapshot.compare(common,snapshot.capture()).equal,'common native initial state');
 const local=()=>sim.experimentProbe.getLocal();
 assert.equal(local()?.stock??0,0,'new experiment local store must start empty');
 function state(){
  const f=local();if(f){assert.ok(f.stock>=0&&f.reserved>=0&&f.stock+f.reserved<=f.capacity+1e-8,'physical store and reservations must fit cap');}
  const hut=sim.buildings.find(b=>b.id===HUT),p=sim.experimentProbe,plan=sim.forestryPlan(hut,null,true);
  return {t:r(sim.gameTime),pop:sim.villagers.length,health:sim.resources.health,food:sim.resources.food,central:sim.resources.wood,physical:snap(sim).wood+(local()?.stock??0),local:cp(local()),firewood:sim.resources.firewood,tools:sim.resources.tools,deliveries:cp(sim.deliveries),
    mature:p.forestMatureIn(hut),tokens:p.forestCutTokensPreview(hut),eligible:plan.allowedCuts.size,roads:ROAD.map(([x,z])=>[x,z,!!sim.grid[z*22+x].road,!!sim.grid[z*22+x].roadSite]),
    woodLots:sim.groundLots.filter(l=>l.kind==='wood').map(l=>({id:l.id,source:l.source,qty:l.amount,claimed:!!l.worker,localWoodId:l.localWoodId??null,localWoodExport:!!l.localWoodExport,destId:l.dest?.id??null})),
    inputWood:sim.buildings.filter(b=>['woodcutter','blacksmith'].includes(b.type)).map(b=>({id:b.id,type:b.type,wood:b.inputs?.wood??0}))};
 }
 const initial=state(),t0=sim.gameTime,unfinished=sim.buildings.filter(b=>b.progress<1).map(b=>b.id);
 const actions=[];const act=a=>{const result=cp(api.execute(a));assert.ok(result.ok,JSON.stringify({a,result}));actions.push({t:r(sim.gameTime),action:a,result});return result;};
 for(const b of sim.buildings.filter(b=>b.type==='lumber'&&b.id!==HUT))act({type:'setActive',buildingId:b.id,active:false});
 for(const a of [{type:'setStaff',buildingId:HUT,limit:2},{type:'setRoleCap',role:'lumber',limit:2},{type:'setStopAt',buildingId:HUT,value:null},{type:'setPriority',buildingId:HUT,priority:3},{type:'setForestOption',buildingId:HUT,key:'cut',enabled:true},{type:'setForestOption',buildingId:HUT,key:'plant',enabled:true},{type:'setForestSpecies',buildingId:HUT,species:'oak'}])act(a);
 const roadReceipt=arm.road?act({type:'planRoad',stone:false,cells:ROAD.map(([x,z])=>({x,z}))}):null;
 const roadCompleteTimes={};const samples=[state()];
 for(let i=1;i<=horizon;i++){
  assert.ok(api.advance(1).ok);
  if(arm.road)for(const [x,z] of ROAD)if(sim.grid[z*22+x].road)roadCompleteTimes[x+','+z]??=i;
  if(i%15===0||i===horizon)samples.push(state());
 }
 assert.ok(Math.abs(sim.gameTime-t0-horizon)<1e-6);
 const final=state(),finalSnapshot=snapshot.capture();const ret={...arm,initial,actions,roadReceipt,roadCompleteTimes,samples,final,finalDigest:snapshot.digest(finalSnapshot)};
 if(probe){
  const m=probe.result();const sum=(xs,fn)=>xs.reduce((n,x)=>n+fn(x),0),newIds=new Set(m.drops.filter(l=>l.source==='lumber').map(l=>l.id));
  const newMade=sum(m.drops.filter(l=>newIds.has(l.id)),x=>x.qty);assert.equal(newMade,m.cuts.length);assert.equal(newIds.size,m.cuts.length);
  const pendingNew=sum(final.woodLots.filter(l=>newIds.has(l.id)),l=>l.qty);
  const outputArrivals=m.finished.filter(l=>newIds.has(l.id));const centralDirect=sum(outputArrivals,l=>l.central),localReceived=sum(outputArrivals,l=>l.local);
  const exports=m.finished.filter(l=>l.export);const exportedCentral=sum(exports,l=>l.central),exportedInput=sum(exports,l=>l.input);
  const pendingExport=sum(final.woodLots.filter(l=>l.localWoodExport),l=>l.qty),localStock=final.local?.stock??0;
  assert.ok(Math.abs(newMade-centralDirect-localReceived-pendingNew)<1e-6,'each new tree lot received locally/centrally or pending');
  assert.ok(Math.abs(localReceived-localStock-exportedCentral-exportedInput-pendingExport)<1e-6,'local-origin materials physically reconciled');
  const completedBuildingWood=sum(sim.buildings.filter(b=>unfinished.includes(b.id)&&b.progress>=1),b=>b.materialsDelivered??0);
  const woodResidual=r(final.physical-initial.physical-sum(m.drops,l=>l.qty)+completedBuildingWood+(roadReceipt?.result.wood??0)+sum(Object.values(m.woodUses),x=>x));
  assert.equal(woodResidual,0,'all material wood balance incl paid road and original sites');
  const transportSummary={};
  for(const [id,q] of Object.entries(m.transport)){const group=q.group,by=transportSummary[group]??={lots:0};by.lots++;for(const [k,v]of Object.entries(q))if(typeof v==='number'&&k!=='amount')by[k]=(by[k]||0)+v;}
  const oldDelivered=sum(m.finished.filter(l=>originalLots.has(l.id)),l=>l.central);
  ret.rootDropToHutAccess=m.drops.filter(l=>newIds.has(l.id)).map(l=>({id:l.id,origin:l.origin,reachable:!!root.sim.experimentProbe.buildingApproach(roof,{x:l.origin[0],z:l.origin[1]},'storage')}));
  // Resolve an immediate native reservation which occurred inside dropGoods
  // before its observation callback registered the new ID.
  for(const e of [...m.claims,...m.picks,...m.leaves])if(newIds.has(e.id))e.group='new';
  // Actual aggregate consumption is exact; cache units are fungible.
  // Bound how much input consumption could originate from local arrivals.
  const inputConsumptionBounds=final.inputWood.map(end=>{
   const first=initial.inputWood.find(x=>x.id===end.id),arrivals=m.finished.filter(e=>e.destId===end.id);
   const localInput=sum(arrivals.filter(x=>x.export),x=>x.input),otherInput=sum(arrivals.filter(x=>!x.export),x=>x.input);
   const used=m.woodUsesBySink[end.id]||0;
   assert.ok(Math.abs((first?.wood||0)+localInput+otherInput-used-end.wood)<1e-6,'downstream physical input cache closure');
   return {id:end.id,type:end.type,initial:first?.wood||0,localArrived:localInput,otherArrived:otherInput,used,final:end.wood,localConsumedLower:Math.max(0,used-(first?.wood||0)-otherInput),localConsumedUpper:Math.min(used,localInput)};
  });
  const productNewDelivered=m.productFinished.filter(e=>m.productDrops.some(l=>l.id===e.id));
  ret.measurement={...m,inputConsumptionBounds,productNewDelivered,transportSummary,newMade,centralDirect,localReceived,exportedCentral,exportedInput,pendingNew,pendingExport,localStock,oldDelivered,completedBuildingWood,woodResidual};
 }
 return {ret,finalSnapshot};
}
const results=[],output=partial=>{if(args.out)fs.writeFileSync(args.out,JSON.stringify({schema:'frosthold-forestry-logistics-abcd-v1',proof,partial,results},null,2)+'\n');};
if(args.checkObserver==='true'){
 assert.ok(!arms[0].local,'compare native A/B observation only');const a=branch(arms[0]),b=branch(arms[0],false);
 const c=root.snapshot.compare(a.finalSnapshot,b.finalSnapshot);assert.ok(c.equal,JSON.stringify(c.differences?.slice(0,4)));console.error('observer exact',arms[0].arm,a.ret.finalDigest);
}
for(const arm of arms){const start=performance.now(),{ret}=branch(arm);results.push(ret);output(true);const m=ret.measurement;console.error(JSON.stringify({arm:arm.arm,ms:Math.round(performance.now()-start),roads:ret.roadCompleteTimes,cut:m.newMade,central:m.centralDirect,local:m.localReceived,exportInput:m.exportedInput,exportCentral:m.exportedCentral,localStock:m.localStock,pending:m.pendingNew,pendingExport:m.pendingExport,oldDelivered:m.oldDelivered,roadLabor:m.roadLabor,labor:m.labor,transport:m.transportSummary,residual:m.woodResidual,pop:ret.final.pop,health:ret.final.health}));}
output(false);if(!args.out)console.log(JSON.stringify({schema:'frosthold-forestry-logistics-abcd-v1',proof,partial:false,results},null,2));
