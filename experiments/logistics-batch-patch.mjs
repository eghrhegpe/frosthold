// Experiment-only in-memory source patch for L3 (production-side merge + bounded wait)
// and L4 (water-mill whole-batch supply request). It never edits src/ or the built HTML.
// Usage: bootGame(..., {experimentPatch: logisticsBatchPatch({mode:'l0'|'l3'|'l4'|'l5', ...})})
export function logisticsBatchPatch(opts = {}) {
  const mode = String(opts.mode || 'l0');
  const cfg = {
    l3: mode === 'l3' || mode === 'l5' || mode === 'l1' || mode === 'l2',
    wait: mode === 'l3' || mode === 'l5',
    l4: mode === 'l4' || mode === 'l5',
    radius: Number(opts.radius ?? 1.5),
    waitSec: Number(opts.waitSec ?? 6),
    cap: Number(opts.cap ?? 2),
    kinds: opts.kinds || 'food'
  };
  return `
globalThis.__logiExp=${JSON.stringify(cfg)};
globalThis.__logiExpStats={modes:${JSON.stringify(mode)},outputDrops:0,foodOutputDrops:0,mergedDrops:0,mergedUnits:0,waitCreated:0,waitCapReleased:0,urgentBypass:0,pressureBypass:0,immediateSelfHaul:0,foodImmediateSelfHaul:0,claims:[],millCalls:0,millGate:0,millBlocked:0,millSupplies:[]};

function __logiIsOutputLot(l){return l&&!l.dest&&!l.mill}
function __logiIsFoodLot(l){return l&&(l.kind==='food'||l.kind==='rawGrain'||l.kind==='hunter')}
function __logiIsWaitKind(l){const m=globalThis.__logiExp;return !!m.l3 && (m.kinds||'').split(',').includes(l.kind)}
function __logiFoodUrgentNow(){
 try{if(typeof foodOutlook==='function'&&!foodOutlook().safe)return true}catch(e){}
 const reserve=Math.max(48,(Number(villagers.length)||0)*(Number(GRAIN_PROCESS.annualFoodPerPop)||8)*1.0);
 return Number(resources.food||0)<reserve;
}
function __logiOutputWaitOf(l){
 // Only ordinary output drops have fx/fz/source pointing at a production building.
 if(typeof buildingBufferSpec!=='function')return 0;
 const spec=buildingBufferSpec(l&&l.source);
 return (spec&&Number(spec.outputWait))||0;
}
function __logiUnclaimedSameSource(l){
 let n=0;
 for(const x of groundLots)if(x!==l&&!x.worker&&x.source===l.source&&x.fx===l.fx&&x.fz===l.fz&&x.kind===l.kind&&(x.foodKind||null)===(l.foodKind||null))n++;
 return n;
}
function __logiRecordClaim(v,l,via){
 const s=globalThis.__logiExpStats;
 if(!__logiIsOutputLot(l))return;
 const first=Number.isFinite(l._firstDropT)?l._firstDropT:Number(l.since)||0;
 s.claims.push({lotId:l.id,t:gameTime,via,claimerId:villagers.indexOf(v),producerId:l._producerId??null,
  kind:l.kind||null,foodKind:l.foodKind||null,amount:Number(l.amount)||0,dropCount:Number(l._dropCount)||1,
  firstDropT:first,waitSec:Math.max(0,gameTime-first),waitable:!!l._waited,merged:(Number(l._dropCount)||1)>1});
}
function __logiFindMerge(l){
 const m=globalThis.__logiExp,s=globalThis.__logiExpStats;
 const firstNow=Number.isFinite(l._firstDropT)?l._firstDropT:Number(l.since)||0;
 let best=null,bd=Infinity;
 for(const x of groundLots){
  if(x===l||x.worker||x.dest||x.mill)continue;
  if(!__logiIsWaitKind(x)||!__logiIsOutputLot(x))continue;
  if(x.kind!==l.kind||(x.foodKind||null)!==(l.foodKind||null)||x.source!==l.source)continue;
  if((x.fx??null)!==(l.fx??null)||(x.fz??null)!==(l.fz??null))continue;
  if((Number(x._dropCount)||1)>=m.cap)continue;
  const first=Number.isFinite(x._firstDropT)?x._firstDropT:Number(x.since)||0;
  if(firstNow-first>m.waitSec+1e-9)continue;
  const d=Math.hypot(l.x-x.x,l.z-x.z);
  if(d<=m.radius+1e-9&&d<bd){best=x;bd=d}
 }
 return best;
}

// L3/L0/L4 all use this wrapper so drop/claim counters are collected identically.
// For l0/l4 it reproduces the original dropGoods control flow.
function dropGoods(v,b,kind,amount,leather=0,clearing=false,keepWorker=false,foodKind=null){
 const m=globalThis.__logiExp,s=globalThis.__logiExpStats;
 const l={id:groundLotId(),fx:b?.x,fz:b?.z,source:clearing?'clearing':b?.type||'quarry',x:v.x,z:v.z,amount,kind,leather,since:gameTime};
 if(kind==='food')l.foodKind=foodKind||p2.food.kindFor(v);
 if(kind==='flour')l.foodKind='flour';
 if(kind==='rawGrain'){
  l.foodKind='grain';
  if(lesson&&isField(b))lessonAdd('raw',amount);
 }
 if(kind==='hunter')l.foodKind='protein';
 l._producerId=villagers.indexOf(v);
 l._firstDropT=gameTime;
 l._dropCount=1;l._waited=false;
 if(__logiIsOutputLot(l)){s.outputDrops++;if(__logiIsFoodLot(l))s.foodOutputDrops++}
 groundLots.push(l);
 if(clearing){clearDropFootprint(true);return}
 clearDropFootprint();
 if(m.l3&&__logiIsWaitKind(l)&&__logiIsOutputLot(l)){
  const old=__logiFindMerge(l);
  if(old){
   // Keep the newly created lot as the survivor so the labor ledger sees the new drop id;
   // absorb the older unclaimed lot into it and remove the older row.
   l.amount=(Number(l.amount)||0)+(Number(old.amount)||0);
   l.leather=(Number(l.leather)||0)+(Number(old.leather)||0);
   const oldFirst=Number.isFinite(old._firstDropT)?old._firstDropT:Number(old.since)||0;
   l._firstDropT=Math.min(oldFirst,l._firstDropT);
   l.since=Math.min(Number(old.since)||l.since,l.since);
   l._dropCount=(Number(old._dropCount)||1)+1;
   l._waitable=true;
   l._waitUntil=l._firstDropT+m.waitSec;
   const idx=groundLots.indexOf(old);if(idx>=0)groundLots.splice(idx,1);
   s.mergedDrops++;s.mergedUnits+=Number(old.amount)||0;
   if(l._dropCount>=m.cap){l._waitReady=true;s.waitCapReleased++}
  }else{
   l._waitable=true;l._waitUntil=gameTime+m.waitSec;
  }
 }
 syncDrops();
 if(keepWorker)return;
 releaseVillager(v);
 let shouldWait=false;
 if(m.l3&&m.wait&&l._waitable&&workOptions.haul){
  const specWait=__logiOutputWaitOf(l);
  const pressure=specWait>0&&__logiUnclaimedSameSource(l)+1>=specWait;
  if(__logiFoodUrgentNow()){s.urgentBypass++;l._waitReady=true}
  else if(pressure){s.pressureBypass++;l._waitReady=true}
  else if(!l._waitReady&&gameTime+1e-9<l._waitUntil){shouldWait=true;l._waited=true;s.waitCreated++}
 }
 if(shouldWait)return;
 if(hasRoom(l)&&(!workOptions.haul||!villagers.some(w=>w!==v&&readyWorker(w)&&w.state==='idle'))){
  if(reserveLot(v,l,[{x:l.x,z:l.z}])){
   __logiRecordClaim(v,l,'drop-self');
   s.immediateSelfHaul++;if(__logiIsFoodLot(l))s.foodImmediateSelfHaul++;
  }
 }
}

function offerPickup(v,lots,tried,urgent,foodOnly=false){
 if(!lots.length||gameTime<(v.pickupRetry||0))return false;
 const delay=urgent&&resources.autoFarm&&foodLotBacklog()>=PICKUP_BACKLOG_LOTS?PICKUP_BACKLOG_DELAY:PICKUP_URGENT_DELAY;
 const queue=[...lots].sort((a,b)=>Number(b.kind==='food')-Number(a.kind==='food'));
 for(const l of queue){
  if(foodOnly&&!l.foodKind)continue;
  if(l.worker||tried.has(l))continue;
  const fire=!!(globalThis.__logiExp.l3&&globalThis.__logiExp.wait&&l._waitable&&__logiFoodUrgentNow());
  if(urgent&&!fire&&gameTime-l.since<delay)continue;
  if(globalThis.__logiExp.l3&&globalThis.__logiExp.wait&&l._waitable&&!l._waitReady){
   const specWait=__logiOutputWaitOf(l);
   const pressure=specWait>0&&__logiUnclaimedSameSource(l)>=specWait;
   if(!(fire||pressure||gameTime+1e-9>=l._waitUntil))continue;
  }
  tried.add(l);
  if(!hasRoom(l))continue;
  const ap=pickupRoute(v,l);
  if(ap&&reserveLot(v,l,ap.path)){__logiRecordClaim(v,l,urgent?'urgent':'haul');return true}
 }
 if(!urgent&&!foodOnly)v.pickupRetry=gameTime+1;
 return false;
}

function offerMillSupply(v,mills){
 const m=globalThis.__logiExp,s=globalThis.__logiExpStats;
 s.millCalls++;
 if(flourBufferTarget()<=0||millableGrain()<=0||flourCommitted()>=flourBufferTarget()){s.millGate++;return false}
 for(const mill of workingMills(mills)){
  const incoming=groundLots.reduce((sum,l)=>sum+(l.mill===mill?l.amount:0),0);
  const room=GRAIN_PROCESS.waterInputBuffer-(mill.millGrain||0)-incoming;
  if(room<1e-8||!buildingApproach(mill,v))continue;
  const need=flourBufferTarget()-flourCommitted();
  if(need<1e-8)return false;
  for(const store of [null,...granaries()]){
   const available=Math.min(storedFood(store),millableGrain());
   const batchNeed=Math.max(0,GRAIN_PROCESS.waterBatch-(mill.millGrain||0)-incoming);
   const amount=m.l4?Math.min(GRAIN_PROCESS.waterBatch,room,batchNeed,available):Math.min(GRAIN_PROCESS.waterBatch,room,need,available);
   if(amount<1e-8){s.millBlocked++;continue}
   const source=stockpileApproach({...v,lot:{foodKind:'grain',store}});
   if(!source){s.millBlocked++;continue}
   const lot={id:groundLotId(),x:source.x,z:source.z,kind:'rawGrain',foodKind:'grain',amount,since:gameTime-.75,mill};
   if(!reserveLot(v,lot,source.path)){s.millBlocked++;continue}
   const took=p2.food.consumeKind('grain',amount,store);
   if(took<amount-1e-9){
    lot.amount=Math.max(0,took);
    if(!(lot.amount>1e-8)){groundLots.splice(groundLots.indexOf(lot),1);leaveLot(v);s.millBlocked++;return false}
   }
   groundLots.push(lot);
   syncDrops();
   s.millSupplies.push({t:gameTime,amount:Number(lot.amount)||0,need:Number(need)||0,batchNeed:Number(batchNeed)||0,available:Number(available)||0,room:Number(room)||0,local:Number(mill.millGrain)||0,incoming:Number(incoming)||0,store:store?'granary':'depot'});
   return true;
  }
 }
 return false;
}
`;
}
