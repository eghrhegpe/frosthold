// Read-only, opt-in diagnosis of an accepted play-cli action log using the real simulation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {replay} from './play-session.mjs';

const blank=()=>({work:0,walk:0,haul:0,wait:0,idle:0,other:0});
const round=x=>+x.toFixed(8);
const reasons={
 stockReached:'demandStopped',targetReached:'demandStopped',noFlourDemand:'demandStopped',flourBufferFull:'demandStopped',
 inputDelivery:'waitingSupply',waitingInput:'waitingSupply',outputFull:'waitingPickup',outputStorageFull:'waitingPickup',
 missingInput:'missingInput',inputReserved:'missingInput',fuelReserved:'missingInput',noMillableGrain:'missingInput',
 waitingWorkers:'idle',handmillIdle:'idle',paused:'disabled',roleCap:'disabled',noStaffLimit:'otherBlocker',
};
export function classifyProductionSample(p){
 if(!p)return 'unknown';
 // Assignment gates describe new work. They do not cancel an accepted batch.
 if(p.working>0)return 'working';
 if(p.traveling>0)return 'walking';
 return p.reason?(reasons[p.reason.code]??'otherBlocker'):'idle';
}
// A lot ID can be attributed to a producing building only if its real drop
// event was observed. Never infer producer from output resource or job type.
export function makeProductionLaborProbe(buildingId){
 const target=b=>b&&(b.region?.[0]??b).id===buildingId;
 const byPurpose={assignedProduction:blank(),inputSupply:blank(),observedOutputHaul:blank()};
 const outputIds=new Set(),produced={},received={};
 const ledger=makeLaborLedger({onActorTime({token,kind,dt}){
  const hauling=['toPickup','return','toSupply'].includes(token.state);
  const destination=token.inputBuilding;
  // One actor tick at most one purpose; bound input recipient wins.
  const purpose=hauling&&destination?(target(destination)?'inputSupply':null):
   hauling&&outputIds.has(token.lot?.id)?'observedOutputHaul':
   (token.state==='working'||token.state==='toWork')&&target(token.job)?'assignedProduction':null;
  if(purpose)byPurpose[purpose][kind]+=dt;
 }});
 const bump=(o,k,n)=>{o[k]=(o[k]||0)+n};
 const nativeDrop=ledger.drop.bind(ledger),nativeFinish=ledger.finishLot.bind(ledger);
 ledger.drop=(v,b,job,lots,args)=>{
  nativeDrop(v,b,job,lots,args);
  if(target(b)&&!args[3])for(const l of lots){outputIds.add(l.id);bump(produced,l.foodKind??l.kind,l.amount);}
 };
 ledger.finishLot=(v,before,remaining,pre,after)=>{
  nativeFinish(v,before,remaining,pre,after);
  if(before&&outputIds.has(before.id))for(const k of Object.keys(after)){
   const n=(after[k]||0)-(pre[k]||0);if(n>0)bump(received,k,n);
  }
 };
 function result(){
  const groups=Object.fromEntries(Object.entries(byPurpose).map(([p,row])=>[p,Object.fromEntries(Object.entries(row).map(([k,n])=>[k,round(n)]))]));
  const personSeconds=Object.fromEntries(Object.keys(blank()).map(k=>[k,round(Object.values(groups).reduce((n,row)=>n+row[k],0))]));
  const assigned=round(Object.values(groups.assignedProduction).reduce((n,x)=>n+x,0));
  return {scope:'observed assigned production, bound input logistics and output lots produced within this window only; older or unrelated output unknown',byPurpose:groups,personSeconds,totalPersonSeconds:round(Object.values(personSeconds).reduce((n,x)=>n+x,0)),assignedProductionPersonSeconds:assigned,assignedProductionUtilization:assigned?round(groups.assignedProduction.work/assigned):null,theoreticalCapacityUtilization:null,allOutputHaulPersonSeconds:null,output:{provenance:'drop-event producer + lot ID; excludes pre-window lots',observedLots:outputIds.size,produced,received}};
 }
 return {ledger,result};
}
export function measureProduction(state,buildingId,windowSeconds=60){
 assert.ok(Number.isSafeInteger(buildingId)&&buildingId>0,'expected a positive building ID');
 assert.ok(Number.isSafeInteger(windowSeconds)&&windowSeconds>=1&&windowSeconds<=300,'window must be 1–300 simulated seconds');
 assert.ok(state?.format==='tianyuan-play-cli-v2'&&Array.isArray(state.actions),'requires a play-cli-v2 action log');
 const seed=state.worldSeed??state.seed??11,options=state.tutorial===false?{tutorial:false}:{};
 const isStep=a=>a.type==='advance'||a.type==='step';
 const total=state.actions.reduce((s,a)=>s+(isStep(a)?Number(a.seconds):0),0);
 const windowBegin=Math.max(0,total-windowSeconds),head=[],tail=[];
 let cursor=0;
 for(const a of state.actions){
  if(!isStep(a)){(cursor<windowBegin?head:tail).push(a);continue;}
  const sec=Number(a.seconds);
  assert.ok(Number.isFinite(sec)&&sec>0&&Math.abs(sec*20-Math.round(sec*20))<1e-6,'invalid advance in action log');
  const pre=Math.max(0,Math.min(sec,round(windowBegin-cursor)));
  if(pre>1e-8)head.push({...a,seconds:pre});
  if(sec-pre>1e-8)tail.push({...a,seconds:round(sec-pre)});
  cursor+=sec;
 }
 const meta={worldSeed:seed,buildingId};
 if(!tail.some(isStep))return {...meta,known:false,reason:'noObservedHistory'};
 const base=bootGame(seed,options);
 replay(base.api,{actions:head});
 const root=base.snapshot.capture();
 let sim,building,findFact,groupHeadId,last=-Infinity,sampleN=0,knownN=0;
 const samples={},reasonSamples={};
 const laborProbe=makeProductionLaborProbe(buildingId),{ledger}=laborProbe;
 const end=ledger.worldEnd.bind(ledger);
 ledger.worldEnd=function(time,...rest){
  end(time,...rest);
  if(time-last<1-1e-7)return;
  last=time;
  if(!building||building.removed)building=sim.buildings.find(b=>!b.removed&&b.id===buildingId);
  const head=building?.region?.[0];
  if(head&&head.id!==buildingId)groupHeadId=head.id;
  const p=building&&(!head||head===building)?findFact(building):null,k=classifyProductionSample(p);
  sampleN++;if(p)knownN++;
  samples[k]=(samples[k]||0)+1;
  const reason=p?.reason?.code;
  if(reason)reasonSamples[reason]=(reasonSamples[reason]||0)+1;
 };
 const probe=bootGame(seed,{...options,ledger,sourcePatch(source,sandbox){
  sandbox.__bindProductionFacts=fn=>{findFact=fn};
  return source;
 },experimentPatch:'__bindProductionFacts(productionFacts);'});
 sim=probe.sim;
 assert.ok(probe.snapshot.restore(root).ok,'could not restore the replay root');
 replay(probe.api,{actions:tail});
 const observedSeconds=round(sim.gameTime-root.state.gameTime);
 const endState=probe.snapshot.capture();
 replay(base.api,{actions:tail});
 assert.ok(probe.snapshot.compare(endState,base.snapshot.capture()).equal,'observer changed simulation state');
 assert.ok(Object.values(samples).reduce((n,s)=>n+s,0)===sampleN,'state sample denominator did not close');
 if(!knownN)return {...meta,known:false,reason:groupHeadId?'useFarmRegionHead':'noObservedProductionSite',...(groupHeadId?{groupHeadId}:{}),windowSeconds:observedSeconds,samples:sampleN};
 return {...meta,known:true,from:round(sim.gameTime-observedSeconds),to:round(sim.gameTime),windowSeconds:observedSeconds,
  status:{sampleIntervalSeconds:1,samples:sampleN,knownSamples:knownN,byState:samples,reasonSamples},
  labor:laborProbe.result()};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [file,id,window]=process.argv.slice(2);
 if(!file||!id)throw Error('usage: node experiments/production-utilization.mjs <play-cli-state.json> <building-id> [1–300 seconds]');
 const state=JSON.parse(fs.readFileSync(file,'utf8'));
 console.log(JSON.stringify(measureProduction(state,Number(id),window===undefined?60:Number(window)),null,2));
}
