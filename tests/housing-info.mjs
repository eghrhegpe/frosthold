// Human-facing price and housing facts; explicit short native fixtures, no new policy.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
let passed=0,total=0;
function check(name,f){total++;try{f();passed++;console.log('PASS '+name)}catch(e){console.error('FAIL '+name+' '+e.message);process.exitCode=1;}}
const probe=`globalThis.__experimentProbe={
 buildCostText,siteStatTiles,buildingInfo,goalState,naturalGrowthStatus,admissionPlan,
 setAutumn(){seasonIndex=2;seasonTime=0;resources.health=85;resources.firewood=0;},
 finishHall(){const h=hallBuilding();h.progress=1;h.stage='complete';h.occupants=5;}
};`;
const mk=options=>bootGame(11,{tutorial:false,...options,experimentPatch:probe});
{
 const {api,sim,snapshot}=mk({}),p=sim.experimentProbe;
 check('HFI1 strict hall blueprint has five unhoused residents and zero beds; finish hall first',()=>{
  const o=api.observe(),hall=o.buildings.find(b=>b.type==='hall');
  assert.equal(o.population.count,5);assert.equal(o.population.cap,0);assert.equal(o.population.housing.unhoused,5);
  assert.equal(hall.housing.usableBeds,0);assert.equal(hall.housing.nominalBeds,5);
  assert.match(o.population.growthBlock.text,/议事厅施工中/);
  assert.equal(p.goalState().blockers.find(b=>b.id==='housing').cta,'查看建筑施工');
 });
 api.advance(40);
 check('HFI2 real hall completion makes five actual beds and rehouses starting residents',()=>{
  const o=api.observe(),b=o.buildings.find(b=>b.type==='hall');
  assert.equal(b.complete,true);assert.equal(b.housing.usableBeds,5);assert.equal(b.housing.occupants,5);
  assert.equal(o.population.housing.unhoused,0);assert.match(p.buildingInfo(sim.buildings[0]).detail,/入住 5 \/ 5/);
 });
}
for(const legacyMaterialFixture of [false,true]){
 const {api,sim}=mk(legacyMaterialFixture?{legacyMaterialFixture:true}:{}),p=sim.experimentProbe;
 // Isolated quote fixture: completed occupied hall, existing food, live
 // building definitions; no claims about a legit zero-resource opening.
 p.finishHall();p.setAutumn();sim.resources.foodTypes.grain=100;sim.resources.food=100;
 const [x,z,r]=api.sites('gather',1)[0];sim.seedBuild('gather',x,z,r);
 const cards=()=>p.goalState().blockers;
 check('HFI'+(legacyMaterialFixture?4:3)+' '+(legacyMaterialFixture?'legacy':'entity')+' CTA quotes use actual game price',()=>{
  const wants={firewood:'woodcutter',grain:'mill',housing:'house',tools:'blacksmith'};
  for(const [id,type] of Object.entries(wants)){
   const card=cards().find(c=>c.id===id);assert.ok(card,id);
   assert.ok(card.cta.includes(p.buildCostText(type)),card.cta+' vs '+p.buildCostText(type));
   const q=api.explain({building:type}).building.cost;
   assert.deepEqual(JSON.parse(JSON.stringify(q)),JSON.parse(JSON.stringify(sim.buildingDefs[type].cost)));
  }
  const site=api.sites('mill',1)[0];sim.seedBuild('mill',...site);
  assert.ok(cards().find(c=>c.id==='grain').cta.includes(p.buildCostText('bakery')));
 });
}
{
 const {api,sim,snapshot}=mk({}),p=sim.experimentProbe;
 p.finishHall();p.setAutumn();
 const site=api.sites('house',1)[0];sim.seedBuild('house',...site);const b=sim.buildings.at(-1);
 b.occupants=1;
 check('HFI5 selected house reports own inhabitants and own usable beds, not village ratio',()=>{
  const o=api.explain({buildingId:b.id}).building;
  assert.equal(o.housing.occupants,1);assert.equal(o.housing.usableBeds,3);
  assert.equal(p.siteStatTiles(b).find(t=>t.label==='已入住').value,'1/3');
  const before=snapshot.capture();p.siteStatTiles(b);p.buildingInfo(b);api.explain({buildingId:b.id});api.observe();
  assert.ok(snapshot.compare(before,snapshot.capture()).equal);
 });
}
{
 const {api,sim}=mk({}),p=sim.experimentProbe;
 p.finishHall();p.setAutumn();
 sim.seedBuild('house',...api.sites('house',1)[0]);
 for(let i=0;i<4;i++){
  sim.seedBuild('plot',...api.sites('plot',1)[0]);sim.buildings.at(-1).sown=[{id:'barley',heat:100}];
 }
 sim.resources.food=21.9;
 check('HFI6 growth timer eligibility does not claim final admission is allowed',()=>{
  assert.equal(p.naturalGrowthStatus(),'ready');
  assert.equal(p.admissionPlan(1).count,0);assert.equal(api.observe().population.growthBlock.code,'food');
  assert.equal(api.observe().population.growthBlock.timerEligible,true);
  sim.resources.food=22;assert.equal(p.admissionPlan(1).count,1);assert.equal(api.observe().population.growthBlock.code,'ready');
 });
}
console.log(`HOUSING-INFO ${passed}/${total}`);
