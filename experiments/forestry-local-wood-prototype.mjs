// Experiment-only in-memory local timber collection at one EXISTING lumber hut.
// No global availability/spend override, no magic stock, no new building,
// no persistence or demolition guarantee. Uses native actor assignments,
// pickup/path/delivery; exported wood is a real input lot, not global inventory.
export function localWoodRuntimePatch({hutId=35,capacity=6,initialLotSeq=null}={}){
 if(!Number.isInteger(hutId)||!Number.isInteger(capacity)||capacity<=0)throw Error('bad experiment settings');
 return `
 const __lw0=groundLotSeq,__lwId=${hutId},__lwCap=${capacity},__lwStat={localReceived:0,shippedToInput:0,inputReceived:0,centralFallback:0};
 if(${initialLotSeq===null?'false':JSON.stringify(initialLotSeq)+'!==__lw0'})throw Error('native root lot sequence mismatch');
 const __lwBase={reserve:reserveLot,deliver:foodDeliveryApproach,finish:finishLot,leave:leaveLot,can:buildingCanTakeGlobalInput,input:offerBuildingInputLot};
 function __lwHut(){return buildings.find(b=>b.id===__lwId&&b.type==='lumber'&&!b.removed&&b.progress>=1)}
 // Storage retains physical quantity even when a hut is disabled. Geometry is
 // only the first filter; real per-lot approach and loaded delivery still rule.
 function __lwEligibleHut(){const b=__lwHut();if(!b||b.active===false)return null;const f=buildingAccessFacts(b,'storage');return (f.hasAccessDef?f.cells:f.boundary).some(c=>c.walkable)?b:null}
 function __lwStock(b=__lwHut()){return Number(b?.localWood)||0}
 function __lwReserved(except){return groundLots.reduce((n,l)=>n+(l!==except&&l.localWoodId===__lwId?(l.localWoodQty||0):0),0)}
 function __lwClear(l){if(l){delete l.localWoodId;delete l.localWoodQty;delete l.localWoodEnd}}
 function __lwNew(l){const b=__lwHut();return b&&l.id>__lw0&&l.kind==='wood'&&l.source==='lumber'&&!l.dest&&!l.localWoodExport&&l.fx===b.x&&l.fz===b.z}
 leaveLot=function(v){__lwClear(v.lot);return __lwBase.leave(v)};
 reserveLot=function(v,l,path){
  if(!__lwBase.reserve(v,l,path))return false;
  const b=__lwEligibleHut();
  if(b&&__lwNew(l)&&__lwStock(b)+__lwReserved(l)+l.amount<=__lwCap+1e-9&&buildingApproach(b,{x:l.x,z:l.z},'storage')){
   l.localWoodId=__lwId;l.localWoodQty=l.amount;
  }
  return true;
 };
 foodDeliveryApproach=function(v){
  const l=v.lot,b=__lwEligibleHut();
  if(l?.localWoodId===__lwId){
   const ap=b&&__lwStock(b)+__lwReserved(l)+l.amount<=__lwCap+1e-9&&buildingApproach(b,v,'storage');
   if(ap){l.localWoodEnd={x:ap.x,z:ap.z};return ap}
   __lwClear(l);
  }
  return __lwBase.deliver(v);
 };
 finishLot=function(v){
  const l=v.lot,b=__lwEligibleHut();
  if(l?.localWoodId===__lwId){
   const e=l.localWoodEnd;
   if(b&&e&&Math.hypot(e.x-v.x,e.z-v.z)<.21&&__lwStock(b)+__lwReserved(l)+l.amount<=__lwCap+1e-9){
    b.localWood=__lwStock(b)+l.amount;__lwStat.localReceived+=l.amount;
    groundLots.splice(groundLots.indexOf(l),1);leaveLot(v);return;
   }
   // A bad/stale destination does not credit either store. Preserve the actual
   // remaining batch where the carrier stopped and let normal pickup retry.
   l.x=v.x;l.z=v.z;leaveLot(v);return;
  }
  const fallback=__lwNew(l),dst=l?.localWoodExport?l.dest:null,amount=l?.amount||0;
  const inputBefore=Number(dst?.inputs?.wood)||0,centralBefore=resources.wood;
  const result=__lwBase.finish(v);
  if(fallback)__lwStat.centralFallback+=Math.max(0,resources.wood-centralBefore);
  if(dst)__lwStat.inputReceived+=Math.max(0,(Number(dst.inputs?.wood)||0)-inputBefore);
  return result;
 };
 function __lwPick(v,b,amount){
  const h=__lwEligibleHut();if(!h||h===b||__lwStock(h)+1e-9<amount)return null;
  const ap=buildingApproach(h,v,'storage');if(!ap)return null;
  const target=buildingApproach(b,{x:ap.x,z:ap.z},'input');
  if(!target)return null;
  return {h,ap,target};
 }
 buildingCanTakeGlobalInput=function(b,key,amount){
  if(key==='wood'&&b&&['woodcutter','blacksmith'].includes(b.type)&&__lwPick({x:b.x,z:b.z},b,amount))return true;
  return __lwBase.can(b,key,amount);
 };
 offerBuildingInputLot=function(v,b,key){
  if(key!=='wood'||!['woodcutter','blacksmith'].includes(b.type)||!buildingWantsInputSupply(b))return __lwBase.input(v,b,key);
  const entry=buildingInputEntry(b,key);if(!entry||!buildingHasInputBuffer(b))return __lwBase.input(v,b,key);
  let amount=Math.min(entry.refill||entry.batch,buildingInputRoom(b,key),woodcutterOrderNeed(b));
  if(!(amount>1e-8))return null;
  let p=__lwPick(v,b,amount);
  if(!p&&amount>entry.batch){amount=entry.batch;p=__lwPick(v,b,amount)}
  if(!p)return __lwBase.input(v,b,key);
  const {h,ap}=p;
  const l={id:groundLotId(),x:ap.x,z:ap.z,amount,kind:key,since:gameTime-.75,dest:b,destKey:key,source:'localWood',localWoodExport:true};
  if(!reserveLot(v,l,ap.path))return null;
  h.localWood=__lwStock(h)-amount;__lwStat.shippedToInput+=amount;
  l.reserved=amount;groundLots.push(l);syncDrops();return l;
 };
 function localWoodFacts(){return {id:__lwId,capacity:__lwCap,stock:__lwStock(),geometricallyEligible:!!__lwEligibleHut(),reserved:__lwReserved(),inTransitExports:groundLots.reduce((n,l)=>n+(l.localWoodExport?l.amount:0),0),...__lwStat}}
 `;
}
