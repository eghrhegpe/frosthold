// One seeded, reachable workshop; all work, receipts and stop orders are native.
// The headless DOM exercises the real inspector button handler, not a screenshot.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {fixtureSite,prepositionWorkshopWorker,watchWorkshopBatch} from './workshop-batch-fixture.mjs';

const seed=37;
const uiProbe=`globalThis.__experimentProbe={inspect(b){inspect(b);refreshSiteStaff();return !$('targetRow').hidden},press(id){$(id).onclick()},addStone(b,n){return industrialWarehouseAdd(b,'stone',n)},details(b){return siteFacts(b)},model:productionObjectModel};`;
const game=bootGame(seed,{tutorial:false,experimentPatch:uiProbe});
const {api,sim}=game;
const add=t=>{sim.seedBuild(t,...fixtureSite(game,t));return sim.buildings.at(-1)};
const b=add('stonePit'), store=add('warehouse'),ui=sim.experimentProbe;
const set=value=>api.execute({type:'setStopAt',buildingId:b.id,value});
const facts=()=>api.explain({buildingId:b.id}).building.production;
const d=()=>api.legalActions({types:['setStopAt']}).actions.find(a=>a.buildingId===b.id);
assert.equal(sim.resources.tools,0);assert.equal(sim.resources.stone,0);
assert.equal(d().key,'stone');assert.equal(d().current,null);
assert.equal(facts().stop.reached,false);assert.equal(facts().stop.target,null);
const initialReserve=facts().stop.stoneSupply.undergroundRemaining;
assert.ok(initialReserve>0);
assert.equal(facts().stop.stoneSupply.publicAvailable,0);
assert.equal(ui.inspect(b),true); assert.equal(set(-1).code,'badArguments');
b.progress=.5;assert.equal(ui.inspect(b),true);
ui.press('targetMinus');assert.equal(d().current,0); // preconfigure without working
b.progress=1;assert.equal(facts().reason.code,'stockReached');
assert.equal(api.execute({type:'setActive',buildingId:b.id,active:false}).ok,true);
assert.equal(facts().reason.code,'paused');
assert.equal(api.execute({type:'setActive',buildingId:b.id,active:true}).ok,true);
assert.equal(facts().reason.code,'stockReached');
assert.ok(sim.save());let cold=bootGame(seed,{nativeRaw:sim.savedRaw,tutorial:false});
assert.equal(cold.api.explain({buildingId:b.id}).building.production.stop.target,0);
ui.press('targetReset');assert.equal(d().current,null);
assert.equal(ui.addStone(store,4),4); // declared warehouse fixture; central stock stays zero
assert.equal(facts().stop.stock,4);ui.press('targetPlus');assert.equal(d().current,9);
assert.equal(set(5).ok,true);
const v=prepositionWorkshopWorker(game,b),batch=watchWorkshopBatch(game,b,v,'stone');
batch.runToDrop(500);
const lot=sim.groundLots.find(l=>l.id===batch.lots()[0].id);
assert.equal(lot.amount,1);assert.equal(sim.resources.stone,0);
assert.equal(facts().stop.stock,5);assert.equal(facts().reason.code,'stockReached');
assert.equal(facts().stop.stoneSupply.publicAvailable,4);
assert.equal(facts().stop.stoneSupply.pending,1);
const currentCard=ui.model(b).current;assert.equal(currentCard.label,'石料停产计量');assert.equal(currentCard.value,'5');
assert.match(currentCard.sub,/已入库可用 4.*待入库 1/);
assert.equal(facts().stop.stoneSupply.lifecycle?.pending.amount,1);
assert.equal(facts().stop.stoneSupply.lifecycle?.waitingPickup.lots,1);
assert.equal(facts().stop.stoneSupply.waitingPickup,1);
assert.equal(facts().stop.stoneSupply.toPickup,0);
assert.match(ui.details(b)[3],/待运 1 份 \/ 1 批（待领取 1 批 \/ 1 份）/);
assert.equal(facts().stop.stoneSupply.undergroundRemaining,initialReserve-1);
assert.equal(facts().stop.stoneSupply.unpaidConstruction,0);
assert.match(ui.details(b)[3],/公共可用石料 4/);
assert.equal(facts().stop.stored,0);assert.equal(facts().stop.basis,'committedStone');
assert.ok(sim.save());cold=bootGame(seed,{nativeRaw:sim.savedRaw,tutorial:false});
assert.equal(cold.api.explain({buildingId:b.id}).building.production.stop.stock,5);
assert.equal(cold.api.explain({buildingId:b.id}).building.production.stop.reached,true);
if(!lot.worker)assert.ok(sim.offerPickup(sim.villagers[1],[lot],new Set(),false,false));
const seen=new Set();
let loops=0;while(sim.groundLots.includes(lot)&&loops++<1200){
 batch.tick();assert.equal(facts().stop.stock,5,'pickup, reservation and receipt must count the same stone once');
 const s=facts().stop.stoneSupply;
 assert.equal(s.publicAvailable+s.pending,5);assert.equal(s.carried+s.awaitingPickup,s.pending);
 assert.equal(s.waitingPickup+s.toPickup+s.carried,s.pending);
 assert.equal(s.waitingPickup+s.toPickup,s.awaitingPickup);
 if(sim.groundLots.includes(lot)){
  const stage=!lot.worker?'waitingPickup':lot.worker.carry?'carried':'toPickup';
  assert.equal(s[stage],lot.amount);seen.add(stage);
 }
}
assert.ok(loops<1200,'stone was not delivered');
assert.ok(seen.has('toPickup')&&seen.has('carried'),'assigned and carried stages observed');
assert.equal(batch.lots().length,1);
// Legal stone-road construction spends one stone synchronously. It must not
// also create an outstanding stone reservation. No completion is needed.
const t=sim.grid.find(q=>q&&q.type==='grass'&&!q.build&&!q.road&&!q.roadSite&&sim.roadLand(q));
assert.ok(t,'no grass road tile');
const road=api.execute({type:'planRoad',cells:[{x:t.x,z:t.z}],stone:true});assert.ok(road.ok,JSON.stringify(road));
assert.equal(facts().stop.stoneSupply.publicAvailable,4);
assert.equal(facts().stop.stoneSupply.unpaidConstruction,0);
assert.equal(facts().stop.reached,false);assert.equal(sim.jobLimit(b),1);
const next=watchWorkshopBatch(game,b,prepositionWorkshopWorker(game,b),'stone');
next.runToDrop(500);assert.equal(next.lots()[0].produced,1);assert.equal(facts().stop.stock,5);
assert.equal(facts().stop.reached,true);assert.equal(set('auto').ok,true);
assert.equal(facts().stop.reached,false);
console.log('PASS quarry: legal action and inspector, blueprint/zero/unlimited, pause, cold load, warehouse+pending, transport, spend and replenishment');
