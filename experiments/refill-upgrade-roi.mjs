// Same-root refill comparisons. Native pickup, return, finish and production;
// manually serialized tasks are mechanism tests, not autonomous operations.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {fixtureSite,prepositionWorkshopWorker,watchWorkshopBatch} from '../tests/workshop-batch-fixture.mjs';
const seed=37,dt=.05,result=[],sourceSha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
for(const type of ['blacksmith','bakery']){
 const root=bootGame(seed,{historicalFrontierFixture:true}),{sim,api}=root;
 const [x,z]=fixtureSite(root,type);sim.seedBuild(type,x,z);const b=sim.buildings.at(-1),id=b.id;
 sim.resources.stone=100;assert.ok(api.execute({type:type==='blacksmith'?'upgradeBlacksmith':'upgradeBakery',buildingId:id}).ok);
 for(let n=0;n<2400&&!b.variant;n++)sim.stepWorld(dt);assert.ok(b.variant);assert.ok(sim.save());
 const raw=sim.savedRaw,variant=b.variant,arms=[];
 for(const upgrade of [false,true]){
  const g=bootGame(seed,{nativeRaw:raw}),{sim}=g,b=sim.buildings.find(q=>q.id===id);
  if(!upgrade)b.variant=undefined; // explicit variant-only fixture, no separate investment claim
  for(const q of sim.buildings){q.active=q===b;q.workers=[];}
  for(const v of sim.villagers){sim.releaseVillager(v);Object.assign(v,{retryAt:1e9,readyAt:0,path:[],wandering:false,post:null,farmPost:null});}
  sim.groundLots.length=0;
  Object.assign(sim.resources,{happiness:100,tools:1,toolWear:0,food:0,firewood:50,ore:4,wood:20,flour:4});
  sim.resources.foodTypes={grain:0,vegetable:0,protein:0,fruit:0,bread:0};
  b.stopAt=100;b.inputs=type==='blacksmith'?{ore:0,wood:0}:{flour:0,firewood:0};
  const v=sim.villagers[1],depot=sim.stockpileApproach(v);assert.ok(depot);
  Object.assign(v,{x:depot.x,z:depot.z,tx:depot.x,tz:depot.z});
  const supply={},needs=type==='blacksmith'?{ore:4,wood:2}:{flour:4,firewood:2};
  const tick=()=>{sim.stepVillagers(dt);sim.setTimeForWorkTest(sim.gameTime+dt);};
  for(const [key,need] of Object.entries(needs)){
   supply[key]={loads:[],seconds:0,states:{}};let attempts=0;
   while(b.inputs[key]<need-1e-7&&attempts++<8){
    const l=sim.offerBuildingInputLot(v,b,key);assert.ok(l,key+' no pickup');supply[key].loads.push(l.amount);
    let n=0;while(sim.groundLots.includes(l)&&n++<1200){const state=v.state;supply[key].states[state]=(supply[key].states[state]||0)+dt;tick();}
    assert.ok(!sim.groundLots.includes(l),key+' timeout '+v.state);supply[key].seconds+=n*dt;
   }
   assert.equal(b.inputs[key],need);
  }
  const outputs=[];
  for(let i=0;i<2;i++){
   const worker=prepositionWorkshopWorker(g,b),batch=watchWorkshopBatch(g,b,worker,type==='blacksmith'?'tool':'food');
   const work=batch.runToDrop(300),[lot]=batch.lots(),actual=sim.groundLots.find(q=>q.id===lot.id);
   assert.ok(actual);if(type==='bakery')assert.equal(actual.foodKind,'bread');
   if(!actual.worker)assert.ok(sim.offerPickup(sim.villagers[1],[actual],new Set(),false,false));
   const haul=batch.runToReceipt(lot.id,lot.produced,1200);
   outputs.push({work:work*dt,haul:haul*dt,produced:lot.produced,received:lot.received});
  }
  arms.push({upgrade,supply,outputs,remaining:b.inputs,supplyPersonSeconds:Object.values(supply).reduce((n,s)=>n+s.seconds,0),
   workPersonSeconds:outputs.reduce((n,o)=>n+o.work,0),outputHaulElapsedSeconds:outputs.reduce((n,o)=>n+o.haul,0),
   produced:outputs.reduce((n,o)=>n+o.produced,0),received:outputs.reduce((n,o)=>n+o.received,0)});
 }
 assert.equal(arms[0].received,arms[1].received);
 result.push({type,variant,ab:{sameRoot:true,base:arms[0],upgrade:arms[1]},bottleneck:'full-size supply availability, transport distance and actual demand'});
}
console.log(JSON.stringify({sourceSha,seed,scope:'same native root, variant-only mechanism; all loads and deliveries actually executed in serial',rows:result},null,2));
