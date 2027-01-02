// Early forest economy follow-up: does late lumber catch up? Formal strict
// zero-stock opening, t=1080 (three years), population fixed at 5. Research-
// only: every action goes through the public GameAPI; no source transforms,
// no starting grants, no direct stock/task writes. Arms differ only in when
// (or whether) the lumber hut enters the woodcutter→mine→blacksmith chain.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {observeUnifiedFoodJob,hSourceObserver} from './zero-frontier-accounting.mjs';
import {snap} from './economy-accounting.mjs';

const git=(...args)=>execFileSync('git',args,{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim();
const hash=x=>createHash('sha256').update(x).digest('hex'),clone=x=>JSON.parse(JSON.stringify(x)),r=x=>Math.round(x*1e5)/1e5;
const ARMS={
  fuel_first:{label:'劈柴场→护林小屋',first:['woodcutter','lumber','mine','blacksmith']},
  lumber_first:{label:'护林小屋→劈柴场',first:['lumber','woodcutter','mine','blacksmith']},
  defer_lumber:{label:'三年不建护林小屋（劈柴场→矿场→铁匠铺）',first:['woodcutter','mine','blacksmith']},
  late_lumber:{label:'劈柴场→矿场→铁匠铺→护林小屋',first:['woodcutter','mine','blacksmith','lumber']},
};
const args=process.argv.slice(2);
const arg=(name,fallback)=>{const a=args.find(x=>x.startsWith(`--${name}=`));return a?a.slice(name.length+3):fallback;};
const until=Number(arg('until',1080));
const seeds=arg('seeds','11,37,88').split(',').map(Number).filter(Number.isInteger);
const armNames=arg('arms','fuel_first,lumber_first,defer_lumber,late_lumber').split(',').filter(a=>ARMS[a]);
assert.ok(Number.isFinite(until)&&until>360,'until must exceed the first year');
assert.ok(seeds.length,'no seeds');
assert.ok(armNames.length,'no arms');

function trial(seed,armName){
 const arm=ARMS[armName];
 const ledger=makeLaborLedger({recipeObserver:observeUnifiedFoodJob,sourceObserver:hSourceObserver});
 const h=bootGame(seed,{tutorial:false,ledger}),{sim,api}=h;
 const initial=clone(api.observe()),plan=clone(sim.grid.frontierLayoutPlan);
 assert.equal(sim.materialVersion,2);assert.equal(sim.frontierVersion,1);
 assert.ok(Object.values(initial.resources).every(x=>x===0));
 assert.ok(Object.values(sim.resources.foodTypes).every(x=>x===0));
 assert.equal(sim.buildings.length,1);assert.equal(sim.buildings[0].type,'hall');assert.equal(sim.buildings[0].progress,0);
 assert.equal(sim.villagers.length,5);assert.equal(sim.groundLots.length,0);
 const initialTreePos=new Map(sim.treeRecords.map(t=>[t.id,{x:t.x,z:t.z}]));
 const initialTreeCount=sim.treeRecords.filter(t=>!sim.removedTrees.has(t.id)).length;
 const initialRockCount=sim.grid.reduce((n,t)=>n+(t.rockRemaining||0),0);
 const actions=[],first={},queueLog=[],samples=[],completed=new Set();
 function act(a){
  const result=api.execute(a);actions.push({time:r(sim.gameTime),action:a,result:clone(result)});return result;
 }
 const by=type=>sim.buildings.filter(b=>b.type===type&&!b.removed);
 const treeCounts=()=>{let mature=0;for(const t of sim.treeRecords)if(!sim.removedTrees.has(t.id)&&!sim.saplingIds.has(t.id)&&t.state==='mature')mature++;return {mature,saplings:sim.saplingIds.size,removedRecords:sim.removedTrees.size,records:sim.treeRecords.length,stumps:sim.stumps.size};};
 function siteFor(type){
  const reserve=plan.reservedSupport||{},pref=type==='gather'?plan.selectedCamp:reserve[type];
  const locked=Object.entries(reserve).filter(([k,v])=>k!==type&&Array.isArray(v)).flatMap(([k,v])=>sim.footprintCells(k,v[0],v[1],0));
  const clean=p=>sim.footprintCells(type,...p).every(t=>t?.type==='grass');
  const candidates=api.sites(type,500);
  const safe=candidates.filter(p=>!sim.footprintCells(type,...p).some(t=>locked.includes(t)));
  if(pref&&sim.canPlace(type,pref[0],pref[1],0)&&clean([...pref,0])&&!sim.footprintCells(type,pref[0],pref[1],0).some(t=>locked.includes(t)))return [...pref,0];
  const pool=candidates.filter(clean).length?candidates.filter(clean):safe.length?safe:candidates;
  return pool.sort((a,b)=>Math.hypot(a[0]-1.8,a[1]-1.8)-Math.hypot(b[0]-1.8,b[1]-1.8))[0];
 }
 function order(type){
  const p=siteFor(type);if(!p)return false;
  const result=act({type:'build',building:type,x:p[0],z:p[1],rot:p[2]});
  if(!result.ok)return false;
  if(type==='gather'||type==='plot')assert.ok(act({type:'setPriority',buildingId:result.result.buildingId,priority:3}).ok);
  return true;
 }
 function fell(tag){
  const g=by('gather')[0],l=by('lumber')[0],reserve=plan.reservedSupport?.lumber;
  const possible=api.clearingSites('fell',64).filter(x=>x.wood>0).map(x=>({...x,t:sim.grid.find(t=>t.x===x.x&&t.z===x.z)})).filter(x=>{
   const ids=sim.treeRecords.filter(t=>t.cell===x.t.z*22+x.t.x&&(!sim.removedTrees.has(t.id)||sim.saplingIds.has(t.id)));
   return ids.length===x.wood&&ids.every(t=>t.state==='mature'&&Math.hypot(t.x-g.x,t.z-g.z)>4.96);
  });
  possible.sort((a,b)=>{const score=q=>Math.hypot(q.t.wx-1.8,q.t.wz-1.8)/q.wood+((l||reserve)&&Math.hypot(q.t.wx-(l?.x??reserve[0]),q.t.wz-(l?.z??reserve[1]))<5.26?30:0);return score(a)-score(b)});
  const p=possible[0];if(!p)return false;
  const result=act({type:'clearCells',tool:'fell',cells:[{x:p.x,z:p.z}]});
  if(result.ok)queueLog.push({t:r(sim.gameTime),kind:'fell',tag,x:p.x,z:p.z,wood:p.wood,distCenter:r(Math.hypot(p.t.wx-1.8,p.t.wz-1.8)),distCamp:r(Math.hypot(p.t.wx-g.x,p.t.wz-g.z)),distLumber:l?r(Math.hypot(p.t.wx-l.x,p.t.wz-l.z)):null});
  return !!result.ok;
 }
 function quarry(tag){
  const g=by('gather')[0];
  const rocks=api.clearingSites('quarry',64).filter(x=>x.stone>0);
  rocks.sort((a,b)=>Math.hypot(a.x-12.8,a.z-12.8)/a.stone-Math.hypot(b.x-12.8,b.z-12.8)/b.stone);
  const p=rocks[0];if(!p)return false;
  const result=act({type:'clearCells',tool:'quarry',cells:[{x:p.x,z:p.z}]});
  if(result.ok){const t=sim.grid.find(t=>t.x===p.x&&t.z===p.z);queueLog.push({t:r(sim.gameTime),kind:'quarry',tag,x:p.x,z:p.z,stone:p.stone,distCenter:r(Math.hypot(t.wx-1.8,t.wz-1.8)),distCamp:r(Math.hypot(t.wx-g.x,t.wz-g.z))});}
  return !!result.ok;
 }
 const pending=k=>sim.groundLots.filter(l=>l.kind===k&&!l.dest&&!l.mill).reduce((n,l)=>n+l.amount,0);
 const mark=()=>{
  for(const k of ['wood','food','stone','firewood','rawGrain','ore','tools'])if(!first[k]&&sim.deliveries[k]>0)first[k]={time:r(sim.gameTime),amount:r(sim.deliveries[k]),health:r(sim.resources.health)};
  for(const b of sim.buildings.filter(b=>b.progress>=1&&!completed.has(b.id))){completed.add(b.id);first[b.type+'Complete']??={time:r(sim.gameTime),id:b.id,paidWood:b.materialsDelivered};}
 };
 assert.ok(order('gather'),'zero-material camp must have a real legal site');
 assert.equal(sim.resources.frontierCampUsed,true);assert.equal(by('gather')[0].frontierCamp,true);
 let nextDecision=0;
 const lastWait={v:''};
 function decide(){
  const t=sim.gameTime,camp=by('gather')[0],fields=by('plot');
  // Spring crops always beans (early cultivar), exactly as the strict opening.
  if(sim.seasonIndex===0){
   for(const p of fields.filter(p=>p.progress>=1&&p.crop!=='beans'))assert.ok(act({type:'setFieldCrop',buildingId:p.id,crop:'beans'}).ok);
  }
  if(!camp||camp.progress<1)return;
  if(!first.food)return;
  const unfinished=sim.buildings.some(b=>b.progress<1&&b.type!=='hall');
  const sown=fields.filter(p=>p.sown?.some(Boolean)).length;
  // One plot during the first spring; one more in year-2 spring, never on credit.
  const firstSpringPlot=t<90&&fields.length===0&&t<65;
  const secondSpringPlot=t>=360&&t<450&&sim.seasonIndex===0&&fields.length<2&&sim.seasonTime<62;
  const plotWant=firstSpringPlot||secondSpringPlot;
  const has=ty=>by(ty).length>0;
  let next=arm.first.find(ty=>!has(ty))||null;
  const coreDone=arm.first.every(has);
  // Capitals that require a functioning fuel chain wait for real firewood and a food buffer.
  const gated=next==='mine'||next==='blacksmith';
  if(gated&&(!first.firewood||sim.resources.food<8))next=null;
  // This follow-up fixes population at 5 to isolate the forest/tool question:
  // no house is attempted in the 1080 s window.
  const type=plotWant?'plot':next;
  if(!type){lastWait.v='no bottleneck action';return;}
  const def=sim.buildingDefs[type]||sim.p2.buildingDefs?.[type];
  const cost=def?.cost||{wood:type==='plot'?1:0,stone:0};
  const needWood=cost.wood||0,needStone=cost.stone||0;
  const wp=sim.p2.woodPolicy.available();
  const pw=pending('wood'),ps=pending('stone');
  if(unfinished||sim.excavations.length){lastWait.v=`waiting for construction/clearing (${type})`;return;}
  if(needWood>0&&wp+pw<needWood){lastWait.v=`need wood ${needWood} for ${type} -> fell`;fell(type);return;}
  if(needStone>0&&sim.resources.stone+ps<needStone){lastWait.v=`need stone ${needStone} for ${type} -> quarry`;quarry(type);return;}
  if(wp>=needWood&&sim.resources.stone>=needStone){lastWait.v=`build ${type}`;order(type);return;}
  lastWait.v=`waiting for material delivery for ${type}`;
 }
 // initial gather camp blueprint is already in place; the same loop drives everything.
 const takeSample=()=>{
  const g=by('gather')[0];
  samples.push({time:r(sim.gameTime),food:r(sim.resources.food),wood:sim.resources.wood,stone:sim.resources.stone,firewood:r(sim.resources.firewood),ore:sim.resources.ore??0,tools:sim.resources.tools,health:r(sim.resources.health),population:sim.villagers.length,plots:by('plot').length,built:sim.buildings.filter(b=>b.progress>=1&&b.type!=='hall').map(b=>b.type).join('+'),inProgress:sim.buildings.filter(b=>b.progress<1&&b.type!=='hall').map(b=>b.type),forage:g?clone(sim.forageRangeStats(g)):null,...treeCounts()});
 };
 let nextSample=30;
 while(sim.gameTime<until-1e-9){
  if(sim.gameTime+1e-9>=nextDecision){decide();nextDecision=sim.gameTime+1;}
  assert.ok(api.advance(Math.min(.25,until-sim.gameTime)).ok);mark();
  while(sim.gameTime+1e-9>=nextSample){takeSample();nextSample+=30;}
 }
 if(!samples.length||samples[samples.length-1].time<until-1e-6)takeSample();
 const report=ledger.result(),periods=report.periods;
 const source=report.events.filter(e=>e.type==='source-action'&&e.ok);
 const recipes=report.events.filter(e=>e.type==='recipe'&&e.expected&&e.ok);
 const sourceWood=source.reduce((n,e)=>n+(e.actual.wood||0),0);
 const sourceStone=source.reduce((n,e)=>n+(e.actual.stone||0),0);
 const recipeWood=recipes.reduce((n,e)=>n+(e.actual.wood||0),0);
 const buildActions=actions.filter(a=>a.result.ok&&a.action.type==='build');
 // Wood is deducted as it is delivered, so only completed buildings count as spent;
 // an unfinished site's delivered wood is still part of the physical snap. Stone is
 // deducted when the site is placed, so incomplete sites still count toward stone spend.
 const buildWoodSpent=sim.buildings.filter(b=>b.progress>=1).reduce((n,b)=>n+((b.type==='gather'&&b.frontierCamp)?0:(sim.buildingDefs[b.type]?.cost?.wood||0)),0);
 const buildStoneSpent=buildActions.reduce((n,a)=>n+(sim.buildingDefs[a.action.building]?.cost?.stone||0),0);
 const finish=snap(sim);
 const woodResidual=r(sourceWood+recipeWood-buildWoodSpent-finish.wood);
 const stoneResidual=r(sourceStone-buildStoneSpent-finish.stone);
 assert.equal(woodResidual,0,`wood residual at seed ${seed} ${armName}: ${woodResidual}`);
 assert.equal(stoneResidual,0,`stone residual at seed ${seed} ${armName}: ${stoneResidual}`);
 const treeSource=source.filter(e=>e.kind==='tree');
 const fellLog=queueLog.filter(q=>q.kind==='fell');
 const quarryLog=queueLog.filter(q=>q.kind==='quarry');
 const distances=fellLog.map(q=>q.distCenter);
 const byClass={},byRole={};
 for(const p of periods){
  for(const [k,v] of Object.entries(p.counts||{}))byClass[k]=r((byClass[k]||0)+v);
  for(const [role,row] of Object.entries(p.byRole||{})){
   const o=byRole[role]??={total:0,work:0,walk:0,haul:0,wait:0,idle:0,other:0};
   for(const [k,v] of Object.entries(row||{}))if(k in o){o[k]=r(o[k]+v);if(k==='work'||k==='walk'||k==='haul'||k==='wait')o.total=r(o.total+v);}
  }
 }
 const sumField=(f)=>r(periods.reduce((n,p)=>n+Number(p[f]||0),0));
 const firstTool=report.events.find(e=>e.type==='delivery'&&e.deliveryDelta?.tools>0);
 const toolsMade=report.events.filter(e=>e.type==='recipe'&&e.job==='blacksmith'&&e.ok).reduce((n,e)=>n+(e.actual.tools||0),0);
 const woodcutterRuns=recipes.filter(e=>e.job==='woodcutter');
 const lumberRuns=recipes.filter(e=>e.job==='lumber');
 const toolRuns=recipes.filter(e=>e.job==='blacksmith');
 const forge=report.events.filter(e=>e.type==='recipe'&&e.job==='blacksmith');
 const reportSummary={
  until,seed,arm:armName,armLabel:arm.label,base:git('rev-parse','HEAD'),
  initial:{treeCount:initialTreeCount,rockCount:initialRockCount,population:initial.population?.count},
  first,queueLog,
  end:{time:r(sim.gameTime),population:sim.villagers.length,health:r(sim.resources.health),food:r(sim.resources.food),wood:sim.resources.wood,firewood:r(sim.resources.firewood),stone:sim.resources.stone,ore:sim.resources.ore??0,tools:sim.resources.tools,buildings:sim.buildings.map(b=>({id:b.id,type:b.type,progress:r(b.progress),paidWood:b.materialsDelivered,staff:(b.crew?.length??b.staff?.length??null)})),incomplete:sim.buildings.filter(b=>b.progress<1&&b.type!=='hall').map(b=>({type:b.type,progress:r(b.progress),paidWood:b.materialsDelivered,paidStone:b.materialsDeliveredStone??null})),cap:api.observe().population?.cap??null},
  material:{sourceWood,sourceTreeEvents:treeSource.length,fellJobs:queueLog.filter(q=>q.kind==='fell').length,lumberWood:recipes.filter(e=>e.job==='lumber').reduce((n,e)=>n+(e.actual.wood||0),0),recipeWoodDelta:recipeWood,buildWoodSpent,physicalWood:finish.wood,woodResidual,sourceStone,quarryJobs:queueLog.filter(q=>q.kind==='quarry').length,buildStoneSpent,physicalStone:finish.stone,stoneResidual},
  woodcutter:{runs:woodcutterRuns.length,firewoodMade:r(woodcutterRuns.reduce((n,e)=>n+(e.actual.firewood||0),0))},
  lumber:{runs:lumberRuns.length,woodMade:r(lumberRuns.reduce((n,e)=>n+(e.actual.wood||0),0))},
  smith:{runs:forge.length,okRuns:toolRuns.length,toolsMade,firstTool:firstTool?{time:r(firstTool.t),amount:firstTool.deliveryDelta.tools}:null},
  shortfalls:{foodSeconds:sumField('foodShortfallSeconds'),heatSeconds:sumField('heatShortfallSeconds'),heatDemand:r(sumField('heatDemand')),heatBurn:r(sumField('heatBurn')),recipeFailures:periods.reduce((n,p)=>n+p.recipeFailures,0),unverifiedRecipes:periods.reduce((n,p)=>n+p.unverifiedRecipes,0),sourceMismatches:source.filter(e=>!e.matched).length},
  forest:{startMature:initialTreeCount,endTrees:treeCounts(),startForage:samples[0]?.forage??null,endForage:samples[samples.length-1]?.forage??null,fellDistance:{min:distances.length?Math.min(...distances):null,median:distances.length?r([...distances].sort((a,b)=>a-b)[Math.floor(distances.length/2)]):null,max:distances.length?Math.max(...distances):null,mean:distances.length?r(distances.reduce((a,b)=>a+b,0)/distances.length):null}},
  labor:{byClass,byRole},
  samples,
  deliveries:clone(sim.deliveries),
  nativeSaveSha256:hash(sim.savedRaw),
  coldBalanceEqual:false,
 };
 // Cold-save round trip at the horizon, same invariant as the strict opening.
 assert.ok(sim.save());
 const cold=bootGame(seed,{nativeRaw:sim.savedRaw,tutorial:false});
 assert.equal(cold.sim.frontierVersion,1);
 const coldBalance=snap(cold.sim);
 assert.deepEqual(coldBalance,finish);
 reportSummary.coldBalanceEqual=true;
 return reportSummary;
}

const runs=[];
for(const seed of seeds)for(const arm of armNames){
 const rr=trial(seed,arm);runs.push(rr);
 console.error(JSON.stringify({seed,arm,first:rr.first,end:rr.end,material:rr.material,shortfalls:rr.shortfalls,forest:rr.forest,laborClass:rr.labor.byClass}));
}
const out={kind:'formal-early-forest-economy-late-lumber-not-golden',base:git('rev-parse','HEAD'),builtHtmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))),until,arms:Object.fromEntries(armNames.map(a=>[a,ARMS[a]])),runs};
const outPath=arg('out','');
if(outPath)fs.writeFileSync(outPath,JSON.stringify(out,null,2));
else console.log(JSON.stringify(out,null,2));
