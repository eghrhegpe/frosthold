import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {makeProductionLaborProbe} from '../experiments/production-utilization.mjs';
import {fixtureSite,prepositionWorkshopWorker} from './workshop-batch-fixture.mjs';
import {BALANCE} from './balance-contracts.mjs';

// Mechanism fixture only; prepositions one worker and provides one batch.
// Neither complete production nor delivery is fabricated.
for(const type of ['mill','woodcutter','tailor','blacksmith','bakery']){
 const root=bootGame(37,{tutorial:false,historicalFrontierFixture:true});
 const add=type=>{let [x,z]=fixtureSite(root,type,{grass:false});root.sim.seedBuild(type,x,z);return root.sim.buildings.at(-1);};
 const b=add(type);if(type==='mill')add('bakery');
 Object.assign(root.sim.resources,{food:100,wood:0,tools:1,toolWear:0,happiness:100,firewood:type==='bakery'?50:0,clothes:0,flour:0});
 root.sim.resources.foodTypes={grain:0,vegetable:100,protein:0,fruit:0,bread:0};
 for(const q of root.sim.buildings){q.active=q===b||q.type==='bakery';q.staffLimit=q===b?1:0;q.workers=[];}
 b.stopAt=100;
 if(type==='mill')b.millGrain=BALANCE.recipes[type].inputs.grain;else Object.assign(b.inputs,BALANCE.recipes[type].inputs);
 assert.ok(root.sim.save());
 const probe=makeProductionLaborProbe(b.id);
 const game=bootGame(37,{nativeRaw:root.sim.savedRaw,tutorial:false,ledger:probe.ledger});
 const bb=game.sim.buildings.find(q=>q.id===b.id);
 prepositionWorkshopWorker(game,bb);
 for(let n=0;n<1200;n++){
  for(const lot of game.sim.groundLots)if(lot.source===type&&!lot.worker)game.sim.offerPickup(game.sim.villagers[1],[lot],new Set(),false,false);
  game.sim.stepWorld(.05);
  if(Object.keys(probe.result().output.received).length)break;
 }
 const out=probe.result();
 assert.ok(out.output.observedLots>0,type+' output');
 assert.ok(out.byPurpose.assignedProduction.work>0,type+' work');
 assert.ok(out.byPurpose.observedOutputHaul.haul>0,type+' haul');
 const expected={mill:6,woodcutter:8,tailor:1,blacksmith:1,bakery:3}[type];
 assert.equal(Object.values(out.output.received).reduce((n,x)=>n+x,0),expected,type+' receipt');
 assert.equal(Object.values(out.output.produced).reduce((n,x)=>n+x,0),expected,type+' output');
 assert.equal(out.allOutputHaulPersonSeconds,null);
 for(const k of Object.keys(out.personSeconds))
  assert.ok(Math.abs(out.personSeconds[k]-Object.values(out.byPurpose).reduce((n,row)=>n+row[k],0))<1e-7,type+' labor denominator '+k);
 console.log(type,JSON.stringify(out));
}
