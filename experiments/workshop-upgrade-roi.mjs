// Short native construction + batch ROI probes. Run: node build.mjs && node experiments/workshop-upgrade-roi.mjs
// Declared prebuilt-site/inventory mechanism fixtures; not a legitimate zero-stock settlement.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {BALANCE} from '../tests/balance-contracts.mjs';
import {fixtureSite,prepositionWorkshopWorker,watchWorkshopBatch} from '../tests/workshop-batch-fixture.mjs';

const sourceSha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),seed=37,dt=.05;
const specs=[
 ['mill','upgradeMill','twinMillstones','flour'],
 ['woodcutter','upgradeWoodcutter','dryingRack','firewood'],
 ['tailor','upgradeTailor','displayBay','clothes'],
 ['blacksmith','upgradeBlacksmith','sortingRack'],
 ['bakery','upgradeBakery','coveredPrep'],
 ['gather','upgradeGather','sortingShelf'],
 ['fisher','upgradeFisher','netShelter'],
 ['lumber','upgradeLumber','seedlingYard'],
 ['hunter','upgradeHunter','hideFrame']
];
const round=n=>Math.round(n*1e4)/1e4;
const restore=(raw,ledger)=>bootGame(seed,{nativeRaw:raw,tutorial:false,...(ledger?{ledger}:{})});
function add(g,type){
 const [x,z]=fixtureSite(g,type,{grass:false});g.sim.seedBuild(type,x,z);
 return g.sim.buildings.at(-1);
}
function rootFor(type){
 const g=bootGame(seed,{tutorial:false,historicalFrontierFixture:true}),{sim}=g,b=add(g,type);
 if(type==='mill')add(g,'bakery');
 for(const q of sim.buildings){q.active=q===b||q.type==='bakery';q.workers=[];q.staffLimit=0;}
 Object.assign(sim.resources,{wood:100,stone:100,food:150,firewood:50,tools:1,toolWear:0,happiness:100});
 // Existing public handmill cannot turn other food into flour.
 sim.resources.foodTypes.grain=0;
 assert.ok(sim.save());
 return {raw:sim.savedRaw,id:b.id,positions:sim.villagers.map(({x,z})=>({x,z,tx:x,tz:z})),type};
}
function finishSite(g,b,done,ledger){
 const {sim}=g,start=sim.gameTime;let work=0,walk=0,haul=0,n=0;
 for(;n<2400&&!done();n++){
  for(const v of sim.villagers)if(v.job===b){
   if(v.state==='building')work+=dt;
   if(v.state==='toBuild'||v.state==='toRock')walk+=dt;
   if(v.state==='toSupply'||v.state==='toSite')haul+=dt;
  }
  sim.stepWorld(dt);
 }
 assert.ok(done(),'construction timed out '+b.type);
 const all=ledger?.result(),role=all?.periods.map(p=>p.byRole['construction:'+b.type]||{});
 const ledgerWork=role?.reduce((s,p)=>s+(p.work||0),0)??null;
 return {elapsedSeconds:round(sim.gameTime-start),constructionPersonSeconds:round(work),
  builderApproachSeconds:round(walk),siteSupplyPersonSeconds:round(haul),
  ledgerRoleWorkSeconds:ledgerWork===null?null:round(ledgerWork)};
}
function payUpgrade(root,action,variant){
 const ledger=makeLaborLedger(),g=restore(root.raw,ledger),b=g.sim.buildings.find(q=>q.id===root.id);
 const quote=g.api.legalActions({types:[action],sites:false}).actions.find(q=>q.buildingId===b.id);
 assert.ok(quote?.allowed,JSON.stringify(quote));const before=g.sim.resources.stone;
 const placed=g.api.execute({type:action,buildingId:b.id});
 assert.ok(placed.ok,JSON.stringify(placed));assert.equal(before-g.sim.resources.stone,quote.cost.stone);
 const time=finishSite(g,b,()=>b.variant===variant,ledger);
 assert.ok(g.sim.save());
 return {raw:g.sim.savedRaw,quote:{...quote.cost},effect:quote.effect,time};
}
function anotherBuilding(root){
 const ledger=makeLaborLedger(),g=restore(root.raw,ledger),{sim,api}=g;
 const candidates=api.sites(root.type,sim.grid.length);
 const site=candidates.find(([x,z,r])=>r===0&&sim.footprintCells(root.type,x,z,0).every(t=>t.type==='grass'))??candidates[0];
 const d=sim.buildingDefs[root.type];
 const alternative={cost:{wood:d.cost.wood||0,stone:d.cost.stone||0},extraTiles:d.w*d.d,extraStaffCapacity:d.jobs,site:site??null,note:'new base building, not the upgraded variant'};
 if(!site)return {...alternative,time:null,blocked:'no legal second site'};
 const [x,z,rot]=site,placed=api.execute({type:'build',building:root.type,x,z,rot});
 if(!placed.ok)return {...alternative,time:null,blocked:placed.code};
 const b=sim.buildings.find(q=>q.id===placed.result.buildingId);
 assert.ok(b);
 // Seed stock is explicit. A legal construction order and native material/worker
 // logistics still have to finish. No speculative second building throughput.
 const time=finishSite(g,b,()=>b.progress>=1,ledger);
 return {...alternative,time,clearedWood:b.clearedWood??0,clearedStone:b.clearedStone??0};
}
function batch(root,raw,kind,upgrade,tools,saturated){
 const g=restore(raw),{sim}=g,b=sim.buildings.find(q=>q.id===root.id),recipe=BALANCE.recipes[b.type];
 for(const q of sim.buildings){q.active=q===b||(!saturated&&b.type==='mill'&&q.type==='bakery');q.staffLimit=q===b?1:0;}
 sim.villagers.forEach((v,i)=>Object.assign(v,root.positions[i]));
 Object.assign(sim.resources,{tools,toolWear:0,happiness:100,firewood:0,flour:0,clothes:0});
 sim.resources.food=0;
 b.stopAt=saturated?undefined:100;
 if(b.type==='mill')b.millGrain=recipe.inputs.grain;else Object.assign(b.inputs,recipe.inputs);
 if(saturated&&b.type==='woodcutter')sim.resources.firewood=100;
 if(saturated&&b.type==='tailor')sim.resources.clothes=sim.villagers.length;
 const v=prepositionWorkshopWorker(g,b),w=watchWorkshopBatch(g,b,v,kind);
 const initial=w.status();
 const stockBefore=kind==='flour'?sim.totalFlour():sim.resources[kind];
 if(saturated){
  assert.ok(initial.reason,JSON.stringify(initial));
  const materialBefore=b.type==='mill'?b.millGrain:Object.fromEntries(Object.keys(recipe.inputs).map(k=>[k,b.inputs[k]]));
  for(let i=0;i<500;i++)w.tick();
  assert.equal(w.lots().length,0);
  assert.deepEqual(b.type==='mill'?b.millGrain:Object.fromEntries(Object.keys(recipe.inputs).map(k=>[k,b.inputs[k]])),materialBefore);
  return {upgrade,tools,saturated,reason:initial.reason,windowSeconds:25,produced:0,received:0,wear:round(sim.resources.toolWear)};
 }
 assert.equal(initial.reason,null,JSON.stringify(initial));
 const ticks=w.runToDrop(500),[lot]=w.lots(),expected=recipe.outputs[kind];
 assert.equal(w.lots().length,1);assert.equal(lot.produced,expected);
 assert.equal(lot.received,0);
 if(b.type==='mill')assert.equal(b.millGrain,0);else for(const k of Object.keys(recipe.inputs))assert.equal(b.inputs[k],0);
 const wear=sim.resources.toolWear,actual=sim.groundLots.find(q=>q.id===lot.id);
 assert.ok(actual);
 if(!actual.worker)assert.ok(sim.offerPickup(sim.villagers[1],[actual],new Set(),false,false));
 const haul=w.runToReceipt(lot.id,expected,1200);
 assert.equal(lot.received,expected);
 assert.equal((kind==='flour'?sim.totalFlour():sim.resources[kind])-stockBefore,expected);
 return {upgrade,tools,saturated,workSeconds:round(ticks*dt),haulElapsedSeconds:round(haul*dt),produced:lot.produced,received:lot.received,wear:round(wear),lotId:lot.id};
}
function materialScenario(wood,stone){
 // Surface stone is finite, one entity per action (00-scene.js); continuous
 // replacement quarry 12 s/unit at full tools (12b-stone.js). Neither includes
 // haul or tool reproduction. Sustainable wood cut + replant 6+6 s/wood.
 return {surfaceStoneFullTool:6*stone+12*wood,quarryStoneFullTool:12*stone+12*wood};
}
const result=[];
for(const [type,action,variant,kind] of specs){
 const root=rootFor(type),paid=payUpgrade(root,action,variant),newBuild=anotherBuilding(root);
 const cost={wood:0,stone:paid.quote.stone,constructionPersonSeconds:paid.time.constructionPersonSeconds,constructionWaitSeconds:paid.time.elapsedSeconds,
  materialLaborBound:materialScenario(0,paid.quote.stone),tiles:0,jobs:0,...paid.time};
 const row={type,variant,sourceSha,scope:'common root seeded complete building, explicit stocks; native paid upgrade and legal second order; not long-run经营',cost,effect:{description:paid.effect},ab:{sameRoot:true,base:null,upgrade:null,newBuild},
  bottleneck:null,unknown:['annual feasible operation demand','material upstream transport/maintenance','occupancy opportunity cost'],command:'node build.mjs && node experiments/workshop-upgrade-roi.mjs'};
 if(kind){
  const pairs=[];
  for(const [tools,saturated] of [[1,false],[0,false],[1,true]]){
   const base=batch(root,root.raw,kind,false,tools,saturated),up=batch(root,paid.raw,kind,true,tools,saturated);
   if(!saturated){assert.equal(base.produced,up.produced);assert.ok(Math.abs(up.workSeconds-.8*base.workSeconds)<=dt+.001);}
   pairs.push({base,upgrade:up});
  }
  const {base,upgrade}=pairs[0],save=round(base.workSeconds-upgrade.workSeconds);
  const overhead=cost.constructionPersonSeconds+cost.builderApproachSeconds;
  row.ab.base=base;row.ab.upgrade=upgrade;row.pairs=pairs;row.effect.workSavedPerBatch=save;
  row.effect.pureWorkPaybackBatches={surface:Math.ceil((overhead+cost.materialLaborBound.surfaceStoneFullTool)/save),quarry:Math.ceil((overhead+cost.materialLaborBound.quarryStoneFullTool)/save)};
  row.bottleneck={mill:'downstream bakery demand, usable raw grain, transport',woodcutter:'heating/fuel target already reached, local wood and hauling',tailor:'clothes coverage capped at population; no ongoing demand at full coverage'}[type];
  row.recommendation='Speed premium only repays through enough actual productive batches; inventory-saturated arm has zero delivery benefit. New building adds staff/land; do not assume spare labor.';
 }
 result.push(row);
 console.error(type,JSON.stringify({cost:row.cost,newBuild:row.ab.newBuild?.time,active:row.ab.base,upgrade:row.ab.upgrade,payback:row.effect.pureWorkPaybackBatches}));
}
console.log(JSON.stringify({sourceSha,seed,dt,rows:result},null,2));
