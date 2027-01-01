// Public coordinate and labor contracts, without changing any road prices.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const asJSON=x=>JSON.parse(JSON.stringify(x));
function endpoints(seed,options,pairs,expectedSize){
 const h=bootGame(seed,options),{sim,api,snapshot}=h;
 assert.equal(sim.grid.length,expectedSize);
 // These two fixtures isolate road commands; the historical opening starts
 // with seven wood, and the strict odd-sized geometry fixture receives a
 // specified test-only budget. Neither is a zero-resource strategy.
 if(!options.historicalFrontierFixture)sim.resources.wood=7;
 for(const [[x,z],[u,v]] of pairs){
  const from={x,z},to={x:u,z:v},cells=[from,to],stock=sim.resources.wood,before=snapshot.capture();
  const quote=api.roadPath(from,to);
  assert.ok(snapshot.compare(before,snapshot.capture()).equal);
  assert.ok(quote.ok,quote.why);assert.deepEqual(asJSON(quote.path),[[x,z],[u,v]]);
  assert.equal(quote.wood,2);assert.equal(quote.fresh.length,2);
  const built=api.execute({type:'planRoad',from,to});assert.ok(built.ok,built.error);
  assert.deepEqual(asJSON(built.result.path),asJSON(quote.path));assert.equal(sim.resources.wood,stock-2);
  for(const c of cells)assert.ok(api.execute({type:'cancelRoad',...c}).ok);
  assert.equal(sim.resources.wood,stock);
  const c=api.execute({type:'planRoad',cells});assert.ok(c.ok,c.error);
  assert.deepEqual(asJSON(c.result.path),asJSON(quote.path));assert.equal(c.result.wood,quote.wood);
  for(const pt of cells)assert.ok(api.execute({type:'cancelRoad',...pt}).ok);
  assert.equal(sim.resources.wood,stock);
 }
}
endpoints(11,{historicalFrontierFixture:true,tutorial:false},[[[4,0],[5,0]],[[16,21],[17,21]]],484);
console.log('PASS RFI1 even map exact edges, quote and cancel conservation');
endpoints(37,{search:'?new=1&seed=37&w=19&h=21&tutorial=0'},[[[5,0],[6,0]],[[13,20],[14,20]]],399);
console.log('PASS RFI2 odd map exact edges, quote and cancel conservation');
{
 const {api,sim}=bootGame(11,{historicalFrontierFixture:true,tutorial:false});
 const r=api.execute({type:'planRoad',cells:[{x:12,z:12},{x:12,z:11}]});assert.ok(r.ok);
 const l=sim.buildings.find(b=>b.type==='lumber');assert.ok(api.execute({type:'setActive',buildingId:l.id,active:false}).ok);
 api.advance(.05);
 const states=sim.villagers.map(v=>v.state);
 assert.ok(states.includes('workingRoad')&&states.includes('toRoad'),JSON.stringify(states));
 const o=api.observe().labor;
 assert.equal(o.working,states.filter(s=>['working','building','workingRock','clearingSite','workingRoad'].includes(s)).length);
 assert.equal(o.traveling,states.filter(s=>['toPickup','toWork','toBuild','toSupply','toSite','toRock','return','toRoad'].includes(s)).length);
 assert.equal(o.idle,states.filter(s=>s==='idle').length);
 assert.equal(o.working+o.traveling+o.idle+o.settling,sim.villagers.length);
}
console.log('PASS RFI3 actual road travel and work count in correct labor buckets');
console.log('ROAD-FACTS 3/3');
