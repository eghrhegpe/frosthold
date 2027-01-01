// Research witness, not a balance gate. All mutations are public GameAPI
// actions on the unchanged built game. The hook exposes existing read-only
// helpers and actor/lot facts only; it does not change source rules or state.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const root=new URL('../',import.meta.url);
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const baseline='1d1063617162837acdc7c9cf94169d056404b4d6';
const recordedTree='bee1697996f8982817d6423ee3320ed29b1b8bf9';
const evidencePath=new URL('./fixtures/game-information-audit.json',import.meta.url);
function validateEvidence(o){
 assert.equal(o.format,'frosthold-game-information-audit-v1');
 assert.equal(o.source.srcTree,recordedTree);
 assert.match(o.source.htmlSHA256,/^[a-f0-9]{64}$/);
 assert.equal(o.cases.length,4);
 const [a,b,c,d]=o.cases;
 assert.equal(a.kind,'resources-and-production');
 assert.deepEqual(a.t100_75.wood,{central:5,constructionReserved:3,playerReserved:0,available:2});
 assert.equal(a.t100_75.industryWood.stock,5);
 assert.equal(a.t100_75.rejection.code,'shortage');assert.equal(a.t100_75.rejectUnchanged,true);
 assert.equal(a.t185_75.input.local,0);assert.equal(a.t185_75.input.incoming,1);
 assert.equal(a.t185_75.lots.length,1);assert.equal(a.t185_75.lots[0].worker,'toPickup');
 assert.equal(a.t245_75.stockReached,true);assert.equal(a.t245_75.input.incoming,0);
 assert.equal(a.t245_75.uiState,'等待木材送达');
 assert.ok(a.t245_75.explainBlockers.some(x=>x.code==='missingInput'));
 assert.equal(b.kind,'role-cap');
 assert.equal(b.cap,0);assert.equal(b.labor.idle,5);
 assert.equal(b.labor.planned,2);assert.equal(b.blockers[0].code,'waitingWorkers');
 assert.equal(c.kind,'roads');
 assert.equal(c.path.ok,false);assert.equal(c.fromTo.ok,false);
 assert.equal(c.explicitCells.ok,true);assert.equal(c.explicitCells.result.wood,2);
 assert.deepEqual(c.expected,{working:1,traveling:4,idle:0});
 assert.equal(c.reported.working,0);assert.equal(c.reported.traveling,3);assert.equal(c.reported.idle,2);
 assert.equal(d.kind,'crop-forecast');assert.equal(d.forecast.beds,9);
 assert.equal(d.forecast.ready,0);assert.equal(d.forecast.eta,71.95);
 assert.equal(d.outlook.nextArrival,18);assert.equal(d.outlook.expectedEdible,72);
 assert.equal(d.afterPredictedArrival.actualDelivery,0);
 assert.equal(d.afterPredictedArrival.readyBeds,0);
}
if(process.argv.includes('--check-evidence')){
 validateEvidence(JSON.parse(readFileSync(evidencePath,'utf8')));
 console.log('game information audit evidence schema and recorded witnesses OK (4 cases, no simulation)');
 process.exit(0);
}
execFileSync(process.execPath,['build.mjs','--check'],{cwd:root,stdio:'pipe'});
assert.equal(git('rev-parse','HEAD:src'),recordedTree,'Historical witness: rebuild on the pinned source tree rather than treating an old bug as a new regression.');
assert.equal(git('diff','HEAD','--','src'),'','Source modifications invalidate recorded witness');
const {bootGame}=await import('./game-api.mjs');
const readHook=`globalThis.__experimentProbe={
  buildingInfo,siteStatTiles,buildingInputStock,buildingInputIncoming,buildingInputEntries,
  woodPolicy,industryResourceSupply,roadLand,roadQuote,fieldHarvestForecast,foodArrivalSchedule,
  stockReached,woodcutterAutoStopTarget,heatingFuelSupply,goalState,buildCostText,
  laborBuckets,storageGlobalUsed,storageGlobalLeft
};`;
const clone=x=>JSON.parse(JSON.stringify(x));
const round=x=>Number(x.toFixed(2));
function start(seed,historicalFrontierFixture=false){
 const session=bootGame(seed,{tutorial:false,historicalFrontierFixture,experimentPatch:readHook});
 const {sim,api,snapshot}=session;
 assert.equal(sim.materialVersion,2);
 assert.equal(sim.frontierVersion,historicalFrontierFixture?0:1);
 return {...session,read:sim.experimentProbe,
  act(action){const r=api.execute(action);assert.ok(r.ok,JSON.stringify({action,r}));return clone(r);},
  advance(seconds){const r=api.advance(seconds);assert.ok(r.ok);},
  asRead(fn){const before=snapshot.capture(),result=clone(fn()),after=snapshot.capture();
   assert.ok(snapshot.compare(before,after).equal,'information query changed game state');
   return result;}};
}
const cases=[];
{
 const h=start(11),{sim,api,snapshot,read}=h;
 assert.equal(sim.resources.wood,0);assert.equal(sim.resources.food,0);
 const camp=h.act({type:'build',building:'gather',x:2,z:3,rot:0}).result.buildingId;
 const campForage=()=>h.asRead(()=>sim.forageRangeStats(sim.buildings.find(b=>b.id===camp)));
 const fell=cells=>h.act({type:'clearCells',tool:'fell',cells:cells.map(([x,z])=>({x,z}))});
 // Fixed legal action prefix previously observed in actual seed11 play.
 // No Arena runtime, model, resource injection, or policy replay is needed.
 h.advance(4.2);h.advance(15.55);
 fell([[5,8],[5,7]]);h.advance(25);h.advance(24);
 fell([[7,5],[10,5]]);h.advance(2);
 const beforeFish=campForage();
 h.act({type:'build',building:'fisher',x:6,z:4,rot:0});
 h.advance(30);
 const t100_75=h.asRead(()=>({time:api.observe().time,wood:api.observe().wood,
  industryWood:read.industryResourceSupply('wood'),depositedWood:sim.deliveries.wood,
  buildQuote:api.explain({building:'woodcutter'}).building,forage:campForage()}));
 const beforeReject=snapshot.capture();
 t100_75.rejection=clone(api.execute({type:'build',building:'woodcutter',x:0,z:2,rot:0}));
 t100_75.rejectUnchanged=snapshot.compare(beforeReject,snapshot.capture()).equal;
 h.advance(40);
 const cutter=h.act({type:'build',building:'woodcutter',x:0,z:2,rot:0}).result.buildingId;
 h.advance(45);
 const sample=()=>h.asRead(()=>{
  const b=sim.buildings.find(b=>b.id===cutter),o=api.observe(),data=api.explain({buildingId:cutter});
  const entry=read.buildingInputEntries(b.type)[0],input={need:entry.need,local:read.buildingInputStock(b,entry.key),incoming:read.buildingInputIncoming(b,entry.key)};
  const lots=sim.groundLots.filter(l=>l.dest===b).map(l=>({id:l.id,kind:l.kind,amount:l.amount,worker:l.worker?.state??null}));
  return {time:o.time,wood:o.wood,firewood:o.firewood,jobLimit:data.building.jobLimit,staffLimit:data.building.staffLimit,crew:data.building.crew,
   input,lots,uiState:read.buildingInfo(b).state,uiTiles:read.siteStatTiles(b),explainBlockers:data.blockers,explainDetail:data.detail,
   productionSupply:read.heatingFuelSupply(),stopTarget:read.woodcutterAutoStopTarget(),stockReached:read.stockReached(b),depositedFirewood:sim.deliveries.firewood};
 });
 const t185_75=sample();
 fell([[11,5],[12,5],[13,5]]);h.act({type:'setPriority',buildingId:cutter,priority:3});h.advance(60);
 const t245_75=sample();
 cases.push({kind:'resources-and-production',seed:11,frontierVersion:1,beforeFish,t100_75,t185_75,t245_75});
}
{
 const h=start(11),{sim,api}=h;
 const id=h.act({type:'build',building:'gather',x:2,z:3,rot:0}).result.buildingId;
 h.advance(25);const cap=h.act({type:'setRoleCap',role:'gather',limit:0}).result.cap;h.advance(10);
 cases.push(h.asRead(()=>({kind:'role-cap',seed:11,frontierVersion:1,time:api.observe().time,cap,
  states:sim.villagers.map(v=>v.state),labor:api.observe().labor,building:api.explain({buildingId:id}).building,blockers:api.explain({buildingId:id}).blockers})));
}
{
 // Older D completed-opening fixture: existing seven wood, existing fields and
 // roads. The test isolates routing/worker status, not strict-zero survival.
 const h=start(11,true),{sim,api,snapshot,read}=h;
 const cells=[{x:12,z:12},{x:12,z:11}],tiles=cells.map(c=>sim.grid.find(t=>t.x===c.x&&t.z===c.z));
 const quote=h.asRead(()=>({wood:read.roadQuote(tiles).wood,why:read.roadQuote(tiles).why??'',land:tiles.map(read.roadLand)}));
 assert.equal(quote.wood,2);assert.ok(quote.land.every(Boolean));
 const path=h.asRead(()=>api.roadPath(...cells));const before=snapshot.capture();
 const fromTo=api.execute({type:'planRoad',from:cells[0],to:cells[1]});
 const rejectUnchanged=snapshot.compare(before,snapshot.capture()).equal;
 const explicitCells=h.act({type:'planRoad',cells});
 const l=sim.buildings.find(b=>b.type==='lumber');h.act({type:'setActive',buildingId:l.id,active:false});
 h.advance(.05);
 cases.push(h.asRead(()=>({kind:'roads',seed:11,frontierVersion:0,cells,quote,path,fromTo,rejectUnchanged,explicitCells,time:api.observe().time,
  states:sim.villagers.map(v=>v.state),road:api.observe().roads,reported:api.observe().labor,
  expected:{working:sim.villagers.filter(v=>v.state==='workingRoad').length,traveling:sim.villagers.filter(v=>['toWork','toRoad'].includes(v.state)).length,idle:sim.villagers.filter(v=>v.state==='idle').length}})));
}
{
 // Older D fixed opening allows a small reproducible real first sowing without
 // repeating the strict-zero economic campaign or modifying any live field.
 const h=start(37,true),{sim,api,read}=h;
 const field=sim.buildings.find(b=>b.type==='plot'),l=sim.buildings.find(b=>b.type==='lumber');
 h.act({type:'setFieldCrop',buildingId:field.id,crop:'beans'});
 h.act({type:'setActive',buildingId:l.id,active:false});h.advance(90.05);
 const forecast=h.asRead(()=>{const f=read.fieldHarvestForecast();return {...f,eta:round(f.eta)};});
 const pre=h.asRead(()=>({time:api.observe().time,season:api.observe().season,seasonTime:api.observe().seasonTime,forecast,
  arrivals:read.foodArrivalSchedule().arrivals,outlook:api.observe().needs.foodOutlook,
  crops:sim.buildings.filter(b=>b.type==='plot').map(b=>({id:b.id,sown:b.sown})),
  goalCards:read.goalState().blockers,realMillCost:read.buildCostText('mill')}));
 const delivery=sim.deliveries.food+(sim.deliveries.rawGrain||0);
 h.advance(18);
 const afterPredictedArrival=h.asRead(()=>({time:api.observe().time,actualDelivery:sim.deliveries.food+(sim.deliveries.rawGrain||0)-delivery,readyBeds:sim.cropBeds.filter(b=>b.stage===4).length}));
 cases.push({kind:'crop-forecast',seed:37,frontierVersion:0,...pre,afterPredictedArrival});
}
const report={format:'frosthold-game-information-audit-v1',
 source:{baseline,executionCommit:git('rev-parse','HEAD'),srcTree:git('rev-parse','HEAD:src'),htmlSHA256:createHash('sha256').update(readFileSync(new URL('../frosthold-threejs.html',import.meta.url))).digest('hex'),node:process.version},
 scope:'Unmodified real GameAPI and read-only game information helpers; two strict worlds and two explicit historical D opening fixtures. No Arena or LLM replay. No rendered browser screenshot.',
 cases};
validateEvidence(report);
console.log(JSON.stringify(report,null,2));
