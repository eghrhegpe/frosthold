// Actual dt probe for the headless GameAPI experiment host only.
// No mutation to src/, renderer or simulation rules; exact anchors fail closed on source drift.
import assert from 'node:assert/strict';
import {ZERO, snap, observeJob, addEvent, KEYS} from './economy-accounting.mjs';
function once(s,a,b,label) {
 const i=s.indexOf(a);
 assert.ok(i>=0&&s.indexOf(a,i+a.length)<0,'labor probe anchor changed: '+label);
 return s.slice(0,i)+b+s.slice(i+a.length);
}
export function instrumentLaborSource(s) {
 const start=s.indexOf('function stepVillagers(dt){'), marker=' commitVillagerInstances();\n}', end=s.indexOf(marker,start);
 assert.ok(start>=0&&end>start,'villager loop missing');
 let actor=s.slice(start,end+marker.length);
 actor=once(actor,'function stepVillagers(dt){','function stepVillagers(dt){\n __laborProbe.beginActors(dt,gameTime,year,seasonIndex,seasonTime,villagers.length,villagers.filter(readyWorker).length);','actor begin');
 const select="  if(v.state==='toPickup'||v.state==='toSupply'||v.state==='toSite'||v.state==='toBuild'||v.state==='toWork'||v.state==='toRock'||v.state==='toRoad'||v.state==='return'){";
 actor=once(actor,select,"  const __measurement=__laborProbe.actorStart(v,readyWorker(v));let __blocked=false;let __workCancelled=false;\n  try{\n"+select,'actual selected branch');
 actor=once(actor,'   if(!routeOpen(v))rerouteTrip(v);','   if(!routeOpen(v)){__blocked=true;rerouteTrip(v);}','existing route failure branch');
 actor=once(actor,"     if(!v.job){v.state='idle';continue}","     if(!v.job){v.state='idle';continue}",'existing no-job guard');
 actor=once(actor,'if(productionStockStopped(v.job)||((v.job.type===\'mill\'||v.job.type===\'hall\')&&!jobLimit(v.job))){releaseVillager(v);continue}',"if(productionStockStopped(v.job)||((v.job.type==='mill'||v.job.type==='hall')&&!jobLimit(v.job))){__workCancelled=true;releaseVillager(v);continue}",'production stock stop');
 actor=once(actor,'  const tile=grid[Math.floor(v.z+HALF_H)*GRID_W+Math.floor(v.x+HALF_W)];','  }finally{__laborProbe.actorEnd(v,__measurement,__blocked,__workCancelled);}\n  const tile=grid[Math.floor(v.z+HALF_H)*GRID_W+Math.floor(v.x+HALF_W)];','one outcome even on continue');
 actor=once(actor,marker,' __laborProbe.endActors();\n'+marker,'actor end');
 s=s.slice(0,start)+actor+s.slice(end+marker.length);
 s=once(s,' growFields(dt);\n seasonTime+=dt;', ' __laborProbe.worldBegin(dt,gameTime,year,seasonIndex,seasonTime,resources,buildings);\n growFields(dt);\n seasonTime+=dt;','real leaf tick after season split');
 s=once(s,' if(lesson)lessonTick(dt,winter);',' __laborProbe.afterHeat(resources,buildings);\n if(lesson)lessonTick(dt,winter);','observed local/global heat consumption');
 s=once(s,' if(lesson)lessonCheckStop();',' if(lesson)lessonCheckStop();\n __laborProbe.worldEnd(gameTime,year,seasonIndex);','leaf tick end');
 return s;
}
const WORK=new Set(['working','building','workingRock','clearingSite','workingRoad']);
const WALK=new Set(['toWork','toBuild','toRock','toRoad']);
const HAUL=new Set(['toPickup','return','toSupply','toSite']);
const CLASSES=['work','walk','haul','wait','idle','other'];
const blank=()=>Object.fromEntries(CLASSES.map(k=>[k,0]));
const increment=(o,k,n)=>{o[k]=(o[k]||0)+n};
const roleOf=(v,state,job,lot)=>{
 if(HAUL.has(state))return lot?.dest?'input:'+lot.dest.type:lot?.mill?'input:mill':lot?.source?'transport:'+lot.source:job?.type?'construction-supply:'+job.type:'transport:unattributed';
 if(state==='workingRoad'||state==='toRoad')return 'road';
 if(state==='workingRock'||state==='toRock')return job?.trees?'clear:tree':'clear:rock';
 if(state==='clearingSite'||state==='toBuild'||state==='building')return 'construction:'+(job?.type||'unknown');
 if(job?.type==='plot'||job?.type==='farm')return 'farm';
 return job?.type||'no-task';
};
const currentFuel=(resources,buildings)=>(Number(resources.firewood)||0)+buildings.reduce((n,b)=>n+(Number(b.inputs?.firewood)||0),0);
const physicalId=v=>v?.id??null;
function classify(token,blocked,cancelled,failed) {
 if(!token.ready)return 'other';
 if(blocked||cancelled||failed)return 'wait';
 if(HAUL.has(token.state)) {
  if(token.state==='toPickup'&&token.pickupYoung&&!token.moved)return 'wait';
  return 'haul';
 }
 if(WALK.has(token.state))return 'walk';
 if(WORK.has(token.state))return 'work';
 if(token.state==='idle')return 'idle';
 return 'other';
}
export function makeLaborLedger({recipeObserver=observeJob,sourceObserver=null,onActorTime=null}={}) {
 const periods=[],events=[],identities=new WeakMap(),actors=new Map();
 let actorSeq=0,sequence=0,sim,active=null,tick=null,fuelBefore=0,heatDemand=0,period=null;
 const initialLots=new Set(), producedLots=new Set();
 const fail=(condition,message)=>assert.ok(condition,message);
 const id=v=>{if(!v)return null;if(!identities.has(v)){const n=++actorSeq;identities.set(v,n);actors.set(n,{actor:n,physicalId:physicalId(v),time:blank()});}return identities.get(v)};
 const event=(type,data)=>{fail(period,'event outside actual world tick: '+type);const e={seq:++sequence,type,t:sim.gameTime,year:period.year,season:period.season,...data};events.push(e);increment(period.eventCounts,type,1);return e};
 const inventory=()=>({physical:snap(sim),storedFood:sim.resources.food,foodTypes:{...(sim.resources.foodTypes||{})},firewood:sim.resources.firewood,tools:sim.resources.tools,deliveries:{...sim.deliveries},population:sim.villagers.length,health:sim.resources.health,rawInFlight:sim.groundLots.filter(l=>l.kind==='rawGrain').reduce((n,l)=>n+l.amount,0),standingCrop:sim.cropBeds.filter(b=>b.stage>0).length,trees:{mature:sim.treeRecords.length-sim.removedTrees.size,stumps:sim.stumps.size,saplings:sim.saplingIds.size}});
 const newPeriod=(year,season,start,seasonTime)=>({year,season,start,startSeasonTime:seasonTime,end:start,endSeasonTime:seasonTime,ticks:0,seconds:0,populationSeconds:0,readySeconds:0,counts:blank(),readyCounts:blank(),byRole:{},byActor:{},unknown:0,travelMotionSeconds:0,haulMotionSeconds:0,travelDistance:0,haulDistance:0,routeBlockedSeconds:0,idleWanderingSeconds:0,idleRetrySeconds:0,foodShortfallSeconds:0,heatShortfallSeconds:0,foodRequested:{},heatDemand:0,recipeDelta:ZERO(),recipeExpected:ZERO(),recipeCalls:0,recipeFailures:0,unverifiedRecipes:0,commodityProduction:{},commodityDelivered:{},consumed:{},heatBurn:0,toolWearLoss:0,eventCounts:{},beginInventory:inventory(),endInventory:null,minFood:sim.resources.food,minHealth:sim.resources.health,minPopulation:sim.villagers.length,minPhysicalFuel:currentFuel(sim.resources,sim.buildings)});
 const closePeriod=()=>{if(!period)return;period.endInventory=inventory();period.populationClosure=Object.values(period.counts).reduce((a,b)=>a+b,0)-period.populationSeconds;period.readyClosure=Object.values(period.readyCounts).reduce((a,b)=>a+b,0)-period.readySeconds;fail(Math.abs(period.populationClosure)<1e-5,'population closure');fail(Math.abs(period.readyClosure)<1e-5,'ready closure');fail(period.unknown===0,'unknown task state');periods.push(period);period=null};
 return {
  attach(s){
   sim=s;
   for(const lot of sim.groundLots){fail(!initialLots.has(lot.id),'duplicate initial lot');initialLots.add(lot.id);}
   const p2=sim.p2;
   for(const [type,rule] of Object.entries(p2.jobs))if(rule&&typeof rule.work==='function'){
    const original=rule.work;
    rule.work=function(v,b,...rest){
     const r=recipeObserver(sim,type,this,original,v,b,rest);
     if(period){
      if(!r.ok&&active&&active.v===v)active.failed=true;
      if(r.expected){period.recipeCalls++;addEvent(period.recipeExpected,r.expected);if(!r.matched)period.recipeFailures++;}
      else period.unverifiedRecipes++;
      addEvent(period.recipeDelta,r.actual);
      event('recipe',{actor:id(v),buildingId:b?.id??null,job:type,ok:!!r.ok,actual:r.actual,expected:r.expected,sourceOK:r.sourceOK,matched:r.matched});
     }
     return r.ok;
    };
   }
   const consume=p2.food.consume;
   p2.food.consume=function(...args){
    const took=consume.apply(this,args);
    if(period){const reason=String(args[1]??'unspecified');increment(period.consumed,reason,Number(took)||0);increment(period.foodRequested,reason,Number(args[0])||0);if(reason==='daily'&&(Number(args[0])||0)-(Number(took)||0)>1e-8)period.foodShortfallSeconds+=tick?.dt||0;if(took||args[0])period.lastConsume={requested:Number(args[0])||0,actual:Number(took)||0,reason};if(reason!=='daily'||(Number(args[0])||0)-(Number(took)||0)>1e-8)event('consume',{reason,requested:Number(args[0])||0,actual:Number(took)||0});}
    return took;
   };
   const wear=p2.afterCycle;
   p2.afterCycle=function(v,b,amount=1,action=null){
    const before=sim.resources.tools,result=wear.apply(this,arguments),loss=before-sim.resources.tools;
    if(period&&loss){period.toolWearLoss+=loss;event('wear',{actor:id(v),job:b?.type??null,action,amount,loss});}
    return result;
   };
  },
  worldBegin(dt,start,year,season,seasonTime,resources,buildings){
   fail(!tick,'nested actual leaf tick');
   fail(Number.isFinite(dt)&&dt>0,'invalid actual dt');
   if(!period||period.year!==year||period.season!==season){closePeriod();period=newPeriod(year,season,start,seasonTime);}
   tick={dt,start,year,season};period.ticks++;period.seconds+=dt;fuelBefore=currentFuel(resources,buildings);heatDemand=season===3?sim.p2.housingHeat.rate()*dt*(resources.clothes>0&&sim.p2.clothesFuelMult?sim.p2.clothesFuelMult():1):0;period.heatDemand+=heatDemand;
  },
  afterHeat(resources,buildings){fail(tick,'heat without tick');const delta=fuelBefore-currentFuel(resources,buildings);if(tick.season===3){fail(delta>=-1e-8,'heating produced fuel');period.heatBurn+=Math.max(0,delta);if(heatDemand-delta>1e-8)period.heatShortfallSeconds+=tick.dt;}else fail(Math.abs(delta)<1e-8,'nonwinter heat changed inventory');},
  beginActors(dt,end,year,season,seasonTime,n,ready){
   fail(tick&&Math.abs(dt-tick.dt)<1e-8&&year===tick.year&&season===tick.season,'mismatched dt branch');
   tick.n=n;tick.ready=ready;tick.count=0;tick.readyCount=0;tick.seen=new Set();period.populationSeconds+=n*dt;period.readySeconds+=ready*dt;
  },
  actorStart(v,ready){
   fail(tick&&tick.seen&&!tick.seen.has(v)&&!active,'duplicate actor step');
   tick.seen.add(v);const job=v.job,lot=v.lot;
   const token={v,ready,state:v.state,job,lot,x:v.x,z:v.z,role:roleOf(v,v.state,job,lot),retry:v.state==='idle'&&(v.retryAt||0)>sim.gameTime&&!!v.lastBlockReason,wander:v.state==='idle'&&!!v.wandering,pickupYoung:!!lot&&sim.gameTime-lot.since<.75,failed:false};
   // A successful harvest may retask the worker before dropGoods is called. Keep
   // the opening bed and its crop, never the mutable worker's post-drop assignment.
   if(token.state==='working'&&token.role==='farm'){
    token.fieldBed=v.bed;token.fieldCrop=job.sown?.[v.bed];
   }
   token.sourceAudit=sourceObserver?.begin(sim,v,token)??null;
   // Receipts clear/mutate the lot before actorEnd: retain the original input recipient.
   if(onActorTime)token.inputBuilding=lot?.dest??lot?.mill;
   active=token;return token;
  },
  actorEnd(v,token,blocked,cancelled){
   fail(active===token&&token.v===v,'actor branch receipt mismatch');
   const dt=tick.dt, distance=Math.hypot(v.x-token.x,v.z-token.z);token.moved=distance>1e-10;
   const k=classify(token,blocked,cancelled,token.failed);
   onActorTime?.({token,kind:k,dt});
   if(token.ready&&k==='other')period.unknown++;
   increment(period.counts,k,dt);if(token.ready){increment(period.readyCounts,k,dt);tick.readyCount++;}
   const actor=id(v);const row=period.byActor[actor]??=(blank());increment(row,k,dt);increment(actors.get(actor).time,k,dt);
   const roles=period.byRole[token.role]??=(blank());increment(roles,k,dt);
   if(k==='walk'&&token.moved){period.travelMotionSeconds+=dt;period.travelDistance+=distance;}
   if(k==='haul'&&token.moved){period.haulMotionSeconds+=dt;period.haulDistance+=distance;}
   if(blocked)period.routeBlockedSeconds+=dt;if(k==='idle'&&token.wander)period.idleWanderingSeconds+=dt;if(k==='idle'&&token.retry)period.idleRetrySeconds+=dt;
   if(token.sourceAudit){const r=sourceObserver.end(sim,token.sourceAudit);if(r){period.recipeCalls++;addEvent(period.recipeExpected,r.expected);addEvent(period.recipeDelta,r.actual);if(!r.matched)period.recipeFailures++;event('source-action',r)}}
   tick.count++;active=null;
  },
  endActors(){fail(!active&&tick.count===tick.n&&tick.readyCount===tick.ready,'actor/time denominator does not close');},
  worldEnd(end,year,season){
   fail(tick&&tick.count===tick.n,'unfinished labor tick');
   period.end=end;period.endSeasonTime=year===tick.year&&season===tick.season?sim.seasonTime:90;
   period.minFood=Math.min(period.minFood,sim.resources.food);period.minHealth=Math.min(period.minHealth,sim.resources.health);period.minPopulation=Math.min(period.minPopulation,sim.villagers.length);period.minPhysicalFuel=Math.min(period.minPhysicalFuel,currentFuel(sim.resources,sim.buildings));
   if(year!==tick.year||season!==tick.season)closePeriod();tick=null;
  },
  drop(v,b,sourceJob,created,args){
   fail(created.length===1,'dropGoods must create one unique lot');
   const l=created[0];let crop=null;
   // Link a real field output to its consumed crop. Clearing a construction
   // footprint can also drop goods from a field building, but is not a harvest.
   if(!args[3]&&(b?.type==='plot'||b?.type==='farm')){
    const t=active;fail(t?.v===v&&t.job===b&&t.fieldCrop&&b.sown?.[t.fieldBed]==null,
     'field output without a consumed crop on the active actor/bed');
    const c=t.fieldCrop;crop={buildingId:b.id,bed:t.fieldBed,batchId:c.batchId??null,crop:c.id??'barley',heat:c.heat??null};
    t.fieldCrop=null; // A second lot for this cut is not another harvest.
   }
   fail(!initialLots.has(l.id)&&!producedLots.has(l.id),'duplicate produced lot ID');producedLots.add(l.id);
   const role=crop?'farm':args[3]?'clearing':b?.type??sourceJob?.type??'quarry';
   // Actual new lots only. These quantities are gross and must not be added to recipe net deltas.
   increment(period.commodityProduction,role+':'+l.kind+':'+(l.foodKind||''),l.amount);
   event('drop',{actor:id(v),buildingId:b?.id??null,role,lotId:l.id,kind:l.kind,foodKind:l.foodKind??null,amount:l.amount,leather:l.leather||0,crop:crop??null});
  },
  finishLot(v,before,remaining,received,after){
   if(!before)return;
   const delta={};for(const k of new Set([...Object.keys(received),...Object.keys(after)])){const q=(after[k]||0)-(received[k]||0);if(q){delta[k]=q;increment(period.commodityDelivered,(before.source||'unknown')+':'+k,q);}}
   event('delivery',{actor:id(v),...before,origin:producedLots.has(before.id)?'produced-in-study':initialLots.has(before.id)?'initial-pipeline':'other-transfer',remaining,deliveryDelta:delta});
  },
  sow(b,bed){const c=b.sown?.[bed];event('sow',{actor:id(active?.v),buildingId:b.id,bed,batchId:c?.batchId??null,crop:c?.id??'barley'});},
  frost(lost,before){event('frost',{lost,before});},
  result(){
   fail(!active&&!tick,'unfinished measurement');closePeriod();
   const years={};for(const p of periods){const row=years[p.year]??={year:p.year,periods:[],seconds:0,populationSeconds:0,readySeconds:0,counts:blank(),recipeCalls:0,recipeFailures:0,unverifiedRecipes:0,heatBurn:0,heatDemand:0,heatShortfallSeconds:0,foodShortfallSeconds:0,toolWearLoss:0,consumed:{},foodRequested:{},commodityProduction:{},commodityDelivered:{},complete:false};row.periods.push(p.season);row.seconds+=p.seconds;row.populationSeconds+=p.populationSeconds;row.readySeconds+=p.readySeconds;for(const k of CLASSES)row.counts[k]+=p.counts[k];row.recipeCalls+=p.recipeCalls;row.recipeFailures+=p.recipeFailures;row.unverifiedRecipes+=p.unverifiedRecipes;row.heatBurn+=p.heatBurn;row.heatDemand+=p.heatDemand;row.heatShortfallSeconds+=p.heatShortfallSeconds;row.foodShortfallSeconds+=p.foodShortfallSeconds;row.toolWearLoss+=p.toolWearLoss;for(const field of ['consumed','foodRequested','commodityProduction','commodityDelivered'])for(const [k,v] of Object.entries(p[field]))increment(row[field],k,v);}
   for(const y of Object.values(years)){y.complete=Math.abs(y.seconds-360)<1e-5&&y.periods.join(',')==='0,1,2,3';y.closure=Object.values(y.counts).reduce((a,b)=>a+b,0)-y.populationSeconds;fail(Math.abs(y.closure)<1e-5,'year closure');}
   return {semantics:'Mutually exclusive selected task branch occupancy per actual dt, not animation/continuous-time microdurations. Route failures/pickup waiting, stopped or failed work are wait. Jobless retry and idle wander are idle (retry and wandering are diagnostics); nonready is other. Moving seconds/distance are separate diagnostics, not added to person-time. Gross lots, recipe net changes and actual delivery are separate views, not to be summed.',periods,years:Object.values(years),actors:[...actors.values()],events};
  }
 };
}
