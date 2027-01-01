import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
let passed=0,total=0;
function check(name,fn){total++;try{fn();passed++;console.log('PASS '+name)}catch(e){console.error('FAIL '+name+' '+e.message);process.exitCode=1}}
const probe=`globalThis.__experimentProbe={buildingInfo,siteStatTiles,siteFacts,stockReached,flourBufferTarget,flourCommitted,jobLimit,industryResourceSupply,buildingInputIncoming,buildingInputStock,productionTargets};`;
function world(seed,options={}){
 const h=bootGame(seed,{tutorial:false,...options,experimentPatch:probe});
 return {...h,p:h.sim.experimentProbe,act(a){const r=h.api.execute(a);assert.ok(r.ok,JSON.stringify(r));return r},adv(t){assert.ok(h.api.advance(t).ok)}};
}
{
 const h=world(11),{sim,api,p,snapshot}=h;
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
 check('PF3 stock reached supersedes empty buffer and uses actual coverage pool',()=>{
  const e=api.explain({buildingId:id}),x=e.building.production;
  assert.equal(api.observe().firewood.global,2);assert.equal(x.stop.stock,8);assert.ok(Math.abs(x.stop.target-5.4)<1e-8);
  assert.equal(x.reason.code,'stockReached');assert.ok(!e.blockers.some(r=>r.code==='missingInput'||r.code==='inputDelivery'));
  assert.equal(p.buildingInfo(wc).state,x.reason.label);
  const tile=p.siteStatTiles(wc)[0];assert.equal(tile.value,'8');assert.match(tile.sub,/中央 2/);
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
 });
}
console.log(`PRODUCTION FACTS CONTRACTS ${passed}/${total} passed`);
