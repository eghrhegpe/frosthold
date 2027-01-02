import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {BALANCE} from './balance-contracts.mjs';
import {fixtureSite,prepositionWorkshopWorker,watchWorkshopBatch} from './workshop-batch-fixture.mjs';
let passed=0,total=0;
function check(name,fn){total++;try{fn();passed++;console.log('PASS '+name)}catch(e){console.error('FAIL '+name+' '+e.message);process.exitCode=1}}
const probe=`globalThis.__experimentProbe={buildingInfo,siteStatTiles,siteFacts,stockReached,flourBufferTarget,flourCommitted,jobLimit,industryResourceSupply,buildingInputIncoming,buildingInputStock,productionTargets,productionObjectModel,lotLifecycleSummary,productionInputFacts,offerBuildingInputLot,dropGoods,reserveLot,collectLot};`;
function world(seed,options={}){
 const h=bootGame(seed,{tutorial:false,...options,experimentPatch:probe});
 return {...h,p:h.sim.experimentProbe,act(a){const r=h.api.execute(a);assert.ok(r.ok,JSON.stringify(r));return r},adv(t){assert.ok(h.api.advance(t).ok)}};
}
{
 const h=world(11,{searchSuffix:'&w=22&h=22'}),{sim,api,p,snapshot}=h;
 h.act({type:'build',building:'gather',x:2,z:3,rot:0});h.adv(4.2);h.adv(15.55);
 const fell=cells=>h.act({type:'clearCells',tool:'fell',cells:cells.map(([x,z])=>({x,z}))});
 fell([[5,8],[5,7]]);h.adv(25);h.adv(24);fell([[7,5],[10,5]]);h.adv(2);
 h.act({type:'build',building:'fisher',x:6,z:4,rot:0});h.adv(30);
 check('PF1 physical wood is not spendable wood',()=>{
  const o=api.observe(),s=p.industryResourceSupply('wood');
  assert.equal(o.wood.central,5);assert.equal(o.wood.constructionReserved,3);assert.equal(o.wood.available,2);
  assert.equal(s.stock,2);assert.equal(s.physicalStock,11);assert.equal(s.constructionReserved,3);
 });
 h.adv(40);const id=h.act({type:'build',building:'woodcutter',x:0,z:2,rot:0}).result.buildingId;h.adv(45);
 const wc=sim.buildings.find(b=>b.id===id);
 check('PF2 real assigned input lot is delivery, not missing resource',()=>{
  assert.equal(p.buildingInputStock(wc,'wood'),0);assert.equal(p.buildingInputIncoming(wc,'wood'),1);
  const e=api.explain({buildingId:id}),x=e.building.production;
  assert.equal(x.inputs[0].incoming,1);assert.equal(x.inputs[0].assigned,1);assert.equal(x.inputs[0].need,1);
  assert.equal(x.reason.code,'inputDelivery');assert.equal(e.blockers[0].code,'inputDelivery');
  assert.equal(p.buildingInfo(wc).state,x.reason.label);
 });
 fell([[11,5],[12,5],[13,5]]);h.act({type:'setPriority',buildingId:id,priority:3});h.adv(60);
 check('PF3 stock reached separates physical stock, effective heat supply and stop basis',()=>{
  const e=api.explain({buildingId:id}),x=e.building.production,o=api.observe();
  assert.equal(o.firewood.global,2);
  assert.equal(o.firewood.housingStock,8); // physical: central 2 + occupied home local 6
  assert.equal(x.stop.basis,'heatingSupply');
  assert.equal(x.stop.physical,8); // physical heating stock (display/explanation only)
  assert.equal(x.stop.stored,2); // central depot
  assert.ok(Math.abs(x.stop.stock-5.4)<1e-8,'stop metric is per-home capped effective supply');
  assert.ok(Math.abs(x.stop.target-5.4)<1e-8,'stop target is effective heat demand (+ processing reserve)');
  assert.equal(x.reason.code,'stockReached');
  assert.match(x.reason.text,/有效供热保障 5\.4 \/ 5\.4/);
  assert.match(x.reason.text,/物理木柴 8/);
  assert.ok(!e.blockers.some(r=>r.code==='missingInput'||r.code==='inputDelivery'));
  assert.equal(p.buildingInfo(wc).state,x.reason.label);
  const tiles=p.siteStatTiles(wc);
  assert.equal(tiles[0].label,'木柴库存');
  assert.equal(tiles[0].value,'8');
  assert.match(tiles[0].sub,/中央 2/);
  assert.match(tiles[0].sub,/有效供热保障 5\.4/);
  assert.equal(tiles[1].label,'停产线');
  assert.match(tiles[1].value,/自动 5\.4/);
  assert.equal(tiles[1].sub,'有效供热保障');
 });
}
{
 const h=world(11),{sim,api,p,snapshot}=h;
 const id=h.act({type:'build',building:'gather',x:2,z:3,rot:0}).result.buildingId;
 h.adv(25);h.act({type:'setRoleCap',role:'gather',limit:0});h.adv(10);
 const camp=sim.buildings.find(b=>b.id===id);
 check('PF4 global role cap closes real open slots but preserves settings',()=>{
  const o=api.observe(),e=api.explain({buildingId:id}),b=e.building;
  assert.equal(o.labor.idle,5);assert.equal(o.labor.planned,0);
  assert.ok(!o.labor.buildingsWithOpenJobs.includes(id));assert.equal(b.staffLimit,2);assert.equal(b.jobLimit,0);
  assert.equal(b.production.localLimit,2);assert.equal(b.production.reason.code,'roleCap');
  assert.equal(p.buildingInfo(camp).state,b.production.reason.label);
  assert.ok(!e.blockers.some(x=>x.code==='waitingWorkers'));
 });
 check('PF5 seasonal quota exhaustion closes open slots without altering quota',()=>{
  h.act({type:'setRoleCap',role:'gather',limit:'reset'});
  // Isolated real quota helper fixture; no food is granted and no work is claimed.
  sim.regularForageTake(camp,1e4);
  const b=api.explain({buildingId:id}).building;
  assert.equal(b.forage.seasonRemaining,0);assert.equal(b.jobLimit,0);assert.equal(b.production.reason.code,'seasonQuota');
  assert.ok(!api.observe().labor.buildingsWithOpenJobs.includes(id));
 });
 check('PF6 repeated actual UI/API queries are pure reads',()=>{
  const before=snapshot.capture();
  for(let i=0;i<3;i++)for(const b of sim.buildings){p.buildingInfo(b);p.siteStatTiles(b);p.siteFacts(b);api.explain({buildingId:b.id});api.observe()}
  assert.ok(snapshot.compare(before,snapshot.capture()).equal);
 });
}
{
 const h=world(37,{historicalFrontierFixture:true}),{sim,api,p}=h;
 // Explicit local fixture: real completed buildings, existing inventory,
 // one already accepted batch in mill and a full flour buffer.
 const spot=api.sites('mill',1)[0];assert.ok(spot);sim.seedBuild('mill',...spot);
 const mill=sim.buildings.find(b=>b.type==='mill');
 const breadSpot=api.sites('bakery',1)[0];assert.ok(breadSpot);sim.seedBuild('bakery',...breadSpot);
 const hall=sim.buildings.find(b=>b.type==='hall');mill.millGrain=6;
 sim.resources.flour=p.flourBufferTarget()+10;
 check('PF7 mill with accepted grain is not blocked by a full flour buffer; empty hall is',()=>{
  assert.ok(p.flourBufferTarget()>0);assert.ok(p.flourCommitted()>=p.flourBufferTarget());
  const m=api.explain({buildingId:mill.id}),hh=api.explain({buildingId:hall.id});
  assert.ok(p.jobLimit(mill)>0);assert.ok(!m.blockers.some(x=>x.code==='flourBufferFull'));
  assert.equal(hh.building.jobLimit,0);assert.ok(hh.blockers.some(x=>x.code==='flourBufferFull'||x.code==='noMillableGrain'));
  assert.match(p.buildingInfo(mill).state,/等待派工|工作中|前往岗位/);
  // One physical batch, three real transport states; presentation must not
  // count known incoming bread as edible stock, or lose an assigned pickup.
  const g=world(11),q=g.p,ss=g.sim;
  const [bx,bz,br]=g.api.sites('bakery',1)[0];ss.seedBuild('bakery',bx,bz,br);
  const b=ss.buildings.at(-1),v=ss.villagers[0];
  ss.resources.foodTypes.grain=3;ss.resources.foodTypes.bread=1;
  q.dropGoods(v,b,'food',3,0,false,true,'bread');const lot=ss.groundLots.at(-1);
  const read=(label,stage)=>{
   const before=g.snapshot.capture(),m=q.productionObjectModel(b),t=q.productionTargets().bakery,lifecycle=q.lotLifecycleSummary([lot]);
   assert.equal(lifecycle.pending.lots,1);assert.equal(lifecycle.pending.amount,3);
   for(const k of ['waitingPickup','toPickup','carrying']){assert.equal(lifecycle[k].lots,k===stage?1:0);assert.equal(lifecycle[k].amount,k===stage?3:0);}
   assert.equal(m.transit.value,'1');assert.ok(m.transit.sub.includes(label),m.transit.sub);
   assert.ok(m.transit.sub.includes('待运 3 份 / 1 批'),m.transit.sub);
   assert.equal(m.current.value,'4');assert.match(m.current.sub,/待入库面包 3/);
   const tile=q.siteStatTiles(b)[2];assert.equal(tile.value,'4');assert.match(tile.sub,/待入库面包 3/);
   assert.equal(t.stock,4);assert.equal(t.pending,3);assert.equal(t.target,48);
   assert.ok(g.snapshot.compare(before,g.snapshot.capture()).equal,'summary and inspector are pure reads');
  };
  read('待领取 1 批','waitingPickup');
  assert.ok(q.reserveLot(v,lot,[{x:lot.x,z:lot.z}]));
  read('前往拾取 1 批','toPickup');
  lot.since-=1;q.collectLot(v);assert.equal(v.carry,'food');
  read('搬运中 1 批','carrying');
  // Input facts are nested subsets (pending ⊇ claimed ⊇ carried), not
  // disjoint states. Use a real flour order and release/reclaim the same lot.
  ss.resources.flour=4;const carrier=ss.villagers[1];
  const input=q.offerBuildingInputLot(carrier,b,'flour');
  assert.ok(input,'real paid flour supply');
  const inputFacts=(assigned,carried)=>{
   const before=g.snapshot.capture(),f=q.productionInputFacts(b).find(x=>x.key==='flour');
   assert.equal(f.incoming,input.amount);assert.equal(f.incoming,pickupTotal());
   assert.equal(f.assigned,assigned);assert.equal(f.carried,carried);
   assert.ok(g.snapshot.compare(before,g.snapshot.capture()).equal);
  };
  const pickupTotal=()=>q.buildingInputIncoming(b,'flour');
  inputFacts(input.amount,0);
  ss.releaseVillager(carrier);assert.ok(ss.groundLots.includes(input));inputFacts(0,0);
  assert.ok(q.reserveLot(carrier,input,[{x:input.x,z:input.z}]));inputFacts(input.amount,0);
  input.since-=1;q.collectLot(carrier);inputFacts(input.amount,input.amount);
  // The production list title must come from the same completed variant as
  // the real GameAPI and inspector, not a hardcoded base-building label.
  const u=world(37,{historicalFrontierFixture:true}),us=u.sim,uq=u.p;
  const [ux,uz,ur]=u.api.sites('woodcutter',1)[0];us.seedBuild('woodcutter',ux,uz,ur);
  const wc=us.buildings.at(-1);
  const readTitle=(label,cycle)=>{
   const info=u.api.observe().buildings.find(x=>x.id===wc.id);
   assert.equal(info.label,label);assert.equal(info.cycleMultiplier,cycle);
   assert.equal(uq.productionObjectModel(wc).label,label);
  };
  us.resources.stone=3;readTitle('劈柴场',1);
  assert.ok(u.api.execute({type:'upgradeWoodcutter',buildingId:wc.id}).ok);
  readTitle('劈柴场',1);
  for(let i=0;i<3200&&wc.variant!=='dryingRack';i++)us.stepWorld(.05);
  assert.equal(wc.variant,'dryingRack');readTitle('架空柴棚',.8);
 });
}
{
 // PF8: hall is a public handmill. An empty permanent-site roster does not
 // mean that an explicitly bound handmill actor cannot finish a batch.
 const h=world(37),{sim}=h,hall=sim.buildings.find(b=>b.type==='hall');
 hall.progress=1; // completed-hall mechanism fixture, not a zero-start playthrough
 const [x,z]=fixtureSite(h,'bakery');sim.seedBuild('bakery',x,z);
 sim.resources.foodTypes={grain:40,vegetable:0,protein:0,fruit:0,bread:0};
 sim.resources.happiness=100;sim.resources.tools=1;sim.resources.toolWear=0;
 sim.resources.firewood=50;sim.resources.flour=0;
 check('PF8 public handmill fixture distinguishes roster advisory from real blocking gates',()=>{
  const waiting=watchWorkshopBatch(h,hall,sim.villagers[0],'flour');
  assert.equal(waiting.status().reason,'waitingWorkers');
  assert.throws(()=>waiting.runToDrop(1),/waitingWorkers/);
  const v=prepositionWorkshopWorker(h,hall),batch=watchWorkshopBatch(h,hall,v,'flour');
  const grain=sim.resources.foodTypes.grain;
  assert.equal(sim.productionJobOpen(hall,v),true);assert.ok(sim.jobLimit(hall)>0);
  assert.equal(batch.status().observationReason,'waitingWorkers');
  assert.equal(batch.status().reason,null);
  const ticks=batch.runToDrop(300);
  const [lot]=batch.lots();assert.equal(batch.lots().length,1);
  assert.equal(lot.produced,BALANCE.recipes.hall.outputs.flour);
  assert.equal(sim.resources.foodTypes.grain,grain-BALANCE.recipes.hall.inputs.grain);
  assert.equal(lot.received,0);
  assert.equal(sim.resources.flour,0);
  console.log('handmill native work ticks '+ticks);
 });
}
console.log(`PRODUCTION FACTS CONTRACTS ${passed}/${total} passed`);
