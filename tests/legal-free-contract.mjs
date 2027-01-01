import assert from 'node:assert/strict';
import {makeAgent} from '../experiments/adaptive-village-policy.mjs';
import {bootGame} from '../experiments/game-api.mjs';
import {assessLegalStrategy,DEFAULT_POLICY as policy} from '../experiments/legal-free-contract.mjs';
let n=0;function check(name,fn){fn();console.log('PASS LF'+(++n)+' '+name)}
// Short structural fixture; never claimed as a real simulated run.
const synthetic=()=>{
 const ecology={physical:{food:86,wood:28,tools:0},trees:{mature:180,stumps:1,saplings:3},wildlife:{mode:'herds',herds:[{population:12}],ledger:{initialPopulation:12,births:0,deaths:0,harvests:0}}};
 const initial={...structuredClone(ecology),time:0,pop:5,stone:0,tools:0,ore:0,wood:28,food:86,fuel:12};
 const end={...structuredClone(ecology),time:1080,pop:8,delivery:{tools:3}};
 return {schema:1,sourceSha256:'a'.repeat(64),actualWallSeconds:1,seed:37,world:{seed:37,width:22,height:22},years:3,target:8,horizon:1080,executedSeconds:1080,actualTicks:21600,initial,end,
  fullYears:[1,2,3].map(year=>({year,complete:true,seconds:360,periods:[0,1,2,3],closure:0,foodShortfallSeconds:0,heatShortfallSeconds:0,
    minPopulation:year===1?5:8,minFood:30,minHealth:85,heatDemand:20,heatBurn:20,foodRequested:{daily:64},consumed:{daily:64}})),
  advances:Array.from({length:216},(_,i)=>({time:(i+1)*5,seconds:5,result:{advanced:5,time:(i+1)*5}})),
  actions:[{ok:true,receipt:{ok:true}}],events:[{id:1,t:45,type:'season'}],recipeFailures:0,eventContinuity:true,deliveryMonotonic:true,firstTool:100};
};
check('complete actual-evidence shape and chosen stable target are separable from historical balances',()=>{
 const r=synthetic();assert.ok(assessLegalStrategy(r).ok);r.end.wood=17;assert.ok(assessLegalStrategy(r).ok);
 r.fullYears[2].minPopulation=7;const a=assessLegalStrategy(r);assert.ok(a.structure&&a.survival&&a.industry&&!a.targetYear&&!a.ok);
});
check('actual hunger, missing heat, population loss or missing tools cannot be marked safe',()=>{
 for(const mutate of [r=>r.fullYears[0].foodShortfallSeconds=.05,r=>r.fullYears[1].heatShortfallSeconds=1,r=>r.fullYears[0].consumed.daily--,
  r=>r.fullYears[0].heatBurn--,r=>r.fullYears[0].minPopulation=4,r=>r.fullYears[0].minHealth=79,r=>r.firstTool=null]){
  const r=synthetic();mutate(r);assert.ok(!assessLegalStrategy(r).ok);
 }
});
check('missing sample years/seed/actual ticks, rejected action, event gap, conservation error all reject',()=>{
 for(const mutate of [r=>r.fullYears.pop(),r=>r.world.seed=11,r=>r.actualTicks--,r=>r.advances.pop(),r=>r.actions[0].receipt.ok=false,
  r=>r.events[0].id=3,r=>r.eventContinuity=false,r=>r.recipeFailures++,r=>r.end.physical.wood=-1,r=>r.end.wildlife.herds[0].population++]){
  const r=synthetic();mutate(r);assert.ok(!assessLegalStrategy(r).structure&&!assessLegalStrategy(r).ok);
 }
});
function world(buildings=[]){
 return {time:0,seasonIndex:0,population:{count:5,cap:5},resources:{food:86,wood:28,stone:0},tools:{posts:2,stock:0},
  needs:{annualFoodDemand:40.05,foodOutlook:{safe:true,minStock:40},foodCoverageSeconds:1500},
  firewood:{shortfall:0,housingStock:12,winterTarget:5.4,coverage:2},storage:{utilization:.3},labor:{idle:3},buildings};
}
function fake(o,allowed=['gather','woodcutter']){
 const actions=[],queries=[];
 const api={observe:()=>structuredClone(o),explain:q=>({ok:true,building:{forage:{seasonCapacity:q?.x===7?9:3}}}),
  legalActions:()=>({actions:['gather','woodcutter','mine','blacksmith','plot','house','granary','lumber'].map(building=>({type:'build',building,allowed:allowed.includes(building),cost:{wood:building==='mine'?20:10,stone:building==='mine'?10:0}}))}),
  sites:(type,n)=>{queries.push([type,n]);return n===1?[[1,2,0]]:[[1,2,0],[7,8,0]]},
  clearingSites:(tool,n)=>{queries.push([tool,n]);return [{x:15,z:16,stone:5},{x:16,z:16,stone:5}]},
  execute:a=>{actions.push(a);return {ok:true,result:{queued:1}}}};
 return {api,actions,queries};
}
check('original adaptive 5→11 policy still uses first legal site without sustainable mode',()=>{
 const o=world(),f=fake(o),a=makeAgent(f.api,{houseMinFood:55,maxPlots:15,granaryUtil:.85,fieldCoverageTrigger:1200},1080);
 assert.ok(a.step());assert.deepEqual(f.actions,[{type:'build',building:'gather',x:1,z:2,rot:0}]);assert.deepEqual(f.queries[0],['gather',1]);
});
check('new policy ranks actual public forage quote and never builds a disallowed structure',()=>{
 const f=fake(world()),a=makeAgent(f.api,policy,1080);assert.ok(a.step());assert.equal(f.actions[0].x,7);
 const no=fake(world(),[]);assert.ok(!makeAgent(no.api,policy,1080).step());assert.deepEqual(no.actions,[]);
});
check('missing industrial stone uses public queried clearing, no repeat order in same observed time',()=>{
 const b=[{type:'gather',complete:true,active:true,x:0,z:0},{type:'woodcutter',complete:true,active:true,x:2,z:2}];
 const o=world(b);o.seasonIndex=1;const f=fake(o,[]),a=makeAgent(f.api,policy,1800);
 assert.ok(a.step());assert.equal(f.actions[0].type,'clearCells');assert.equal(f.actions[0].tool,'quarry');
 assert.deepEqual(f.actions[0].cells,[{x:15,z:16},{x:16,z:16}]);assert.ok(!a.step());assert.equal(f.actions.length,1);
 // A real gather site reserves 10 wood before resources.wood or game time moves.
 // Do not try the now-unaffordable 15-wood cutter from the prior action list.
 const live=bootGame(37);live.sim.resources.wood=20;
 let checks=0;
 const counted={...live.api,legalActions:(...args)=>{checks++;return live.api.legalActions(...args);}};
 const normal={houseMinFood:55,maxPlots:15,granaryUtil:.85,fieldCoverageTrigger:1200};
 const native=makeAgent(counted,normal,120);
 assert.ok(native.step());assert.equal(live.api.observe().time,0);assert.equal(checks,1);
 assert.ok(!native.step());assert.equal(checks,2);
 assert.ok(!native.step());assert.equal(checks,2,'same tick with no new action needs no rescan');
 assert.deepEqual(native.log.map(r=>[r.action.building,r.ok]),[['gather',true]]);

 const failed=bootGame(37);failed.sim.resources.wood=20;
 let failedChecks=0;
 const reject={...failed.api,legalActions:(...args)=>{failedChecks++;return failed.api.legalActions(...args);},
  execute:action=>failed.api.execute({...action,building:'not-a-building'})};
 const refused=makeAgent(reject,normal,120);
 assert.ok(!refused.step());assert.ok(!refused.step());
 assert.equal(failedChecks,1,'rejected actions do not invalidate the unchanged world');
 assert.ok(refused.log.length>=2&&refused.log.every(r=>!r.ok&&r.error));

});
console.log('LEGAL FREE CONTRACTS '+n+'/6');
