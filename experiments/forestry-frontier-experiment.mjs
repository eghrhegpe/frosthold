// Paired strict frontier forestry study. Only the experimental tree slot or token
// formula varies; all material/food/map/worker rules and legal policy stay fixed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {observeUnifiedFoodJob,hSourceObserver} from './zero-frontier-accounting.mjs';
import {snap} from './economy-accounting.mjs';
import {forestryResearchPatch,ARM_NAMES} from './forestry-frontier-patches.mjs';
const git=(...args)=>execFileSync('git',args,{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim();
assert.equal(git('status','--porcelain','--','src','build.mjs','tools/src-modules.mjs'),'','production source must be clean');
const hash=x=>createHash('sha256').update(x).digest('hex'),clone=x=>JSON.parse(JSON.stringify(x)),r=x=>Math.round(x*1e5)/1e5;
const policy=process.env.FRONTIER_POLICY||"fuel-first";
assert.ok(["lumber-first","fuel-first"].includes(policy));
const LIMIT=720;
const args=process.argv.slice(2),chosen=args.find(a=>a.startsWith("--arm="))?.slice(6),seeds=args.filter(a=>/^\d+$/.test(a)).map(Number);
export function trial(seed,arm){
 const ledger=makeLaborLedger({recipeObserver:observeUnifiedFoodJob,sourceObserver:hSourceObserver});
 const h=bootGame(seed,{tutorial:false,ledger,sourcePatch:source=>forestryResearchPatch(arm,source)}),{sim,api}=h,initial=clone(api.observe()),plan=clone(sim.grid.frontierLayoutPlan);
 assert.equal(sim.materialVersion,2);assert.equal(sim.frontierVersion,1);assert.ok(Object.values(initial.resources).every(x=>x===0));assert.ok(Object.values(sim.resources.foodTypes).every(x=>x===0));
 assert.equal(sim.buildings.length,1);assert.equal(sim.buildings[0].type,'hall');assert.equal(sim.buildings[0].progress,0);assert.equal(sim.buildings[0].occupants,0);assert.equal(sim.villagers.length,5);assert.equal(sim.groundLots.length,0);assert.equal(sim.grid.filter(t=>t.road||t.roadSite||t.bridge).length,0);
 const initialTreeCount=sim.treeRecords.filter(t=>!sim.removedTrees.has(t.id)).length,initialRockCount=sim.grid.reduce((n,t)=>n+(t.rockRemaining||0),0);
 const actions=[],first={},samples=[],completed=new Set(),forestSamples=[];
 const initialTreesHash=hash(JSON.stringify(sim.treeRecords.map(t=>[t.id,t.cell,t.x,t.z,t.species])));
 let firstWinter=null;
 let pineSet=false;
 function act(a){const result=api.execute(a);actions.push({time:r(sim.gameTime),action:a,result:clone(result)});return result;}
 const by=type=>sim.buildings.filter(b=>b.type===type&&!b.removed);
 function siteFor(type){
  const reserve=plan.reservedSupport||{},pref=type==='gather'?plan.selectedCamp:reserve[type];
  const locked=Object.entries(reserve).filter(([k,v])=>k!==type&&Array.isArray(v)).flatMap(([k,v])=>sim.footprintCells(k,v[0],v[1],0));
  const clean=p=>sim.footprintCells(type,...p).every(t=>t?.type==='grass');
  if(pref&&sim.canPlace(type,pref[0],pref[1],0)&&clean([...pref,0]))return [...pref,0];
  return api.sites(type,500).filter(clean).filter(p=>!sim.footprintCells(type,...p).some(t=>locked.includes(t))).sort((a,b)=>Math.hypot(a[0]-1.8,a[1]-1.8)-Math.hypot(b[0]-1.8,b[1]-1.8))[0];
 }
 function order(type){const p=siteFor(type);if(!p)return false;const result=act({type:'build',building:type,x:p[0],z:p[1],rot:p[2]});if(!result.ok)return false;
  if(type==='gather'||type==='plot')assert.ok(act({type:'setPriority',buildingId:result.result.buildingId,priority:3}).ok);
  return true;
 }
 function fell(){
  const g=by('gather')[0],l=by('lumber')[0],reserve=plan.reservedSupport?.lumber;
  const possible=api.clearingSites('fell',64).filter(x=>x.wood>0).map(x=>({...x,t:sim.grid.find(t=>t.x===x.x&&t.z===x.z)})).filter(x=>{
   const ids=sim.treeRecords.filter(t=>t.cell===x.t.z*22+x.t.x&&(!sim.removedTrees.has(t.id)||sim.saplingIds.has(t.id)));
   return ids.length===x.wood&&ids.every(t=>t.state==='mature'&&Math.hypot(t.x-g.x,t.z-g.z)>4.96);
  });
  possible.sort((a,b)=>{const score=q=>Math.hypot(q.t.wx-1.8,q.t.wz-1.8)/q.wood+((l||reserve)&&Math.hypot(q.t.wx-(l?.x??reserve[0]),q.t.wz-(l?.z??reserve[1]))<5.26?30:0);return score(a)-score(b)});
  const p=possible[0];return !!p&&act({type:'clearCells',tool:'fell',cells:[{x:p.x,z:p.z}]}).ok;
 }
 function quarry(){const p=api.clearingSites('quarry',64).sort((a,b)=>Math.hypot(a.x-12.8,a.z-12.8)/a.stone-Math.hypot(b.x-12.8,b.z-12.8)/b.stone)[0];return !!p&&act({type:'clearCells',tool:'quarry',cells:[{x:p.x,z:p.z}]}).ok;}
 const pending=k=>sim.groundLots.filter(l=>l.kind===k&&!l.dest&&!l.mill).reduce((n,l)=>n+l.amount,0);
 const mark=()=>{
  for(const k of ['wood','food','stone','firewood','rawGrain','ore','tools'])if(!first[k]&&sim.deliveries[k]>0)first[k]={time:r(sim.gameTime),amount:r(sim.deliveries[k]),health:r(sim.resources.health)};
  for(const b of sim.buildings.filter(b=>b.progress>=1&&!completed.has(b.id))){completed.add(b.id);first[b.type+'Complete']??={time:r(sim.gameTime),id:b.id,paidWood:b.materialsDelivered};}
 };
 assert.ok(order('gather'),'zero-material camp must have a real legal site');
 assert.equal(sim.resources.frontierCampUsed,true);assert.equal(by('gather')[0].frontierCamp,true);

 for(let step=0;sim.gameTime<LIMIT-1e-5&&!first.tools;step++){
  {
   const t=sim.gameTime,camp=by('gather')[0],fields=by('plot');
   const yard=by('lumber')[0];
   if(yard?.progress>=1&&!pineSet){assert.ok(act({type:'setForestSpecies',buildingId:yard.id,species:'pine'}).ok);pineSet=true;}
   if(Math.abs(t/30-Math.round(t/30))<1e-7&&yard?.progress>=1){
    const plan=sim.forestryPlan(yard,null,true),ids=sim.treeRecords.filter(p=>Math.hypot(p.x-yard.x,p.z-yard.z)<4.8&&!sim.grid[p.cell].build&&!sim.grid[p.cell].road);
    const live=ids.filter(p=>!sim.removedTrees.has(p.id)||sim.stumps.has(p.id)||sim.saplingIds.has(p.id));
    const cells=new Map();for(const p of live)cells.set(p.cell,(cells.get(p.cell)||0)+1);
    forestSamples.push({t:r(t),mature:sim.forestMatureIn(yard),established:live.length,stumps:live.filter(p=>sim.stumps.has(p.id)).length,saplings:live.filter(p=>sim.saplingIds.has(p.id)).length,maxDensity:Math.max(0,...cells.values()),tokens:r(plan.tokens),allowed:plan.allowedCuts.size,workers:sim.villagers.filter(v=>v.job===yard).length,physicalWood:snap(sim).wood,unboundWood:sim.p2.woodPolicy.available(),inFlightWood:pending('wood'),food:r(sim.resources.food),firewood:r(sim.resources.firewood)});
   }
   for(const p of fields.filter(p=>p.progress>=1&&p.crop!=='beans'&&t<90))assert.ok(act({type:'setFieldCrop',buildingId:p.id,crop:'beans'}).ok);
   if(camp.progress>=1&&first.food){
    const unfinished=sim.buildings.some(b=>b.progress<1&&b.type!=='hall');
    const sown=fields.filter(p=>p.sown?.some(Boolean)).length;
    const wantField=t<90&&(fields.length===0&&t<65||fields.length===1&&sown===1&&t<58);
    const next=policy==='fuel-first'?(!by('woodcutter').length?'woodcutter':!by('lumber').length?'lumber':null):(!by('lumber').length?'lumber':!by('woodcutter').length?'woodcutter':null);
    const need=wantField?1:next?4:0;
    if(!unfinished&&!sim.excavations.length&&need&&sim.p2.woodPolicy.available()+pending('wood')<need)fell();
    if(!unfinished&&sim.p2.woodPolicy.available()>=need){
     if(wantField)order('plot');
     else if(next)order(next);
    }
    // Only after real fuel delivery, spend surplus time on the next capital
    // stage. Never compete with the food rush or build on credit.
    if(!need&&!unfinished&&!sim.excavations.length&&first.firewood&&!first.tools&&sim.resources.food>=8&&t%360<340){
     const type=!by('mine').length?'mine':!by('blacksmith').length?'blacksmith':null;
     const stoneNeed=type?5:0,woodNeed=type==='mine'?5:type==='blacksmith'?8:1;
     if(sim.resources.stone+pending('stone')<stoneNeed)quarry();
     else if(sim.p2.woodPolicy.available()+pending('wood')<woodNeed)fell();
     else if(type&&sim.resources.stone>=stoneNeed&&sim.p2.woodPolicy.available()>=woodNeed)order(type);
    }
   }
   if(Math.abs(t/30-Math.round(t/30))<1e-7||360-t<1) samples.push({time:r(t),food:r(sim.resources.food),wood:sim.resources.wood,stone:sim.resources.stone,firewood:r(sim.resources.firewood),health:r(sim.resources.health),population:sim.villagers.length,forage:clone(sim.forageRangeStats(camp)),buildings:sim.buildings.map(b=>[b.type,r(b.progress)])});
  }
  assert.ok(api.advance(Math.min(1,LIMIT-sim.gameTime)).ok);mark();
  if(!firstWinter&&sim.gameTime>=360-1e-6){assert.ok(sim.save());const state=h.snapshot.capture(),raw=sim.savedRaw;firstWinter={time:r(sim.gameTime),stocks:clone(api.observe().resources),physical:snap(sim),nativeSHA:hash(raw),snapshotSHA:hash(JSON.stringify(state)),trees:sim.treeRecords.length};if(arm==='current'&&process.env.FOREST_CHECKPOINT_DIR){fs.mkdirSync(process.env.FOREST_CHECKPOINT_DIR,{recursive:true});fs.writeFileSync(process.env.FOREST_CHECKPOINT_DIR+'/seed'+seed+'.snapshot.json',JSON.stringify(state));fs.writeFileSync(process.env.FOREST_CHECKPOINT_DIR+'/seed'+seed+'.native.json',raw);}}

 }
 const report=ledger.result(),periods=report.periods.map(p=>({season:p.season,seconds:r(p.seconds),minPopulation:p.minPopulation,minHealth:r(p.minHealth),minFood:r(p.minFood),foodShortfallSeconds:r(p.foodShortfallSeconds),heatShortfallSeconds:r(p.heatShortfallSeconds),foodRequested:clone(p.foodRequested),consumed:clone(p.consumed),heatDemand:r(p.heatDemand),heatBurn:r(p.heatBurn),recipeCalls:p.recipeCalls,recipeFailures:p.recipeFailures,populationClosure:p.populationClosure,byRole:p.byRole,delivered:p.commodityDelivered}));
 const source=report.events.filter(e=>e.type==='source-action'&&e.ok),recipes=report.events.filter(e=>e.type==='recipe'&&e.expected&&e.ok),sow=report.events.filter(e=>e.type==='sow'),harvest=report.events.filter(e=>e.type==='drop'&&e.crop);
 const finish=snap(sim),producedWood=source.reduce((n,e)=>n+(e.actual.wood||0),0)+recipes.filter(e=>e.job==='lumber').reduce((n,e)=>n+(e.actual.wood||0),0);
 const spentWood=-recipes.filter(e=>e.job==='woodcutter'||e.job==='blacksmith').reduce((n,e)=>n+(e.actual.wood||0),0)+sim.buildings.filter(b=>b.progress>=1).reduce((n,b)=>n+(b.materialsDelivered||0),0);
 const producedStone=source.reduce((n,e)=>n+(e.actual.stone||0),0),spentStone=actions.filter(a=>a.result.ok&&a.action.type==='build').reduce((n,a)=>n+(sim.buildingDefs[a.action.building].cost.stone||0),0);
 // snap includes delivery into unfinished work; subtract only completed capital.
 const materialBalance={wood:{produced:producedWood,spent:spentWood,physical:finish.wood,residual:r(producedWood-spentWood-finish.wood)},stone:{produced:producedStone,spent:spentStone,physical:finish.stone,residual:r(producedStone-spentStone-finish.stone)}};
 const shortages=periods.reduce((n,p)=>n+p.foodShortfallSeconds,0);
 const dailyShorts=report.events.filter(e=>e.type==='consume'&&e.reason==='daily'&&e.requested-e.actual>1e-8);
 const firstDelivery=report.events.find(e=>e.type==='delivery'&&e.kind==='food'&&e.deliveryDelta?.food>0);
 const firstObserved=firstDelivery?.t??first.food?.time??Infinity;
 const early=r(dailyShorts.filter(e=>e.t<=firstObserved+1e-8).length*.05);
 const later=r(Math.max(0,shortages-early));
 assert.ok(sim.save());const cold=bootGame(seed,{nativeRaw:sim.savedRaw,tutorial:false,sourcePatch:source=>forestryResearchPatch(arm,source)});assert.equal(cold.sim.frontierVersion,1);assert.equal(cold.sim.resources.frontierCampUsed,true);
 assert.equal(cold.sim.buildings.find(b=>b.type==='gather').frontierCamp,true);
 const coldBalance=snap(cold.sim);assert.deepEqual(coldBalance,finish);assert.equal(materialBalance.wood.residual,0);assert.equal(materialBalance.stone.residual,0);
 const events=clone(sim.forestProbe.events),claims=clone(sim.forestProbe.claims),forestry={forestSamples,events,claims,cut:events.filter(e=>e.kind==='cut').length,planted:events.filter(e=>e.kind==='plant').length,matured:events.filter(e=>e.kind==='mature').length,recut:events.filter((e,i)=>e.kind==='cut'&&events.slice(0,i).some(x=>x.kind==='mature'&&x.id===e.id)).length};
 return {seed,arm,policy,firstWinter,initialTreesHash,forestry,plan,initial:{resources:initial.resources,foodTypes:clone(initial.needs?{grain:0,vegetable:0,protein:0,fruit:0,bread:0}:{}),treeCount:initialTreeCount,stoneCount:initialRockCount,population:5,hallProgress:0,roads:0,groundLots:0},first,actions,samples,periods,sow:sow.map(e=>({t:r(e.t),crop:e.crop,buildingId:e.buildingId})),harvest:harvest.map(e=>({t:r(e.t),amount:e.amount,crop:e.crop})),sourceSuccess:source.length,sourceMismatches:source.filter(e=>!e.matched).length,recipeFailures:periods.reduce((n,p)=>n+p.recipeFailures,0),materialBalance,foodShortfallSeconds:shortages,firstFoodShortfallApprox:early,laterFoodShortfallApprox:later,end:{time:r(sim.gameTime),population:sim.villagers.length,health:r(sim.resources.health),food:r(sim.resources.food),wood:sim.resources.wood,firewood:r(sim.resources.firewood),stone:sim.resources.stone,tools:sim.resources.tools,hallOccupants:by('hall')[0].occupants,buildings:sim.buildings.map(b=>({id:b.id,type:b.type,progress:r(b.progress),paidWood:b.materialsDelivered,camp:!!b.frontierCamp}))},deliveries:clone(sim.deliveries),nativeSaveSha256:hash(sim.savedRaw),coldBalanceEqual:true};
}
const runs=[];
for(const arm of chosen?[chosen]:ARM_NAMES)for(const seed of seeds.length?seeds:[11,37]){
 const result=trial(seed,arm);runs.push(result);
 console.error(JSON.stringify({seed,arm,first:result.first,firstWinter:result.firstWinter,end:result.end,forest:{cut:result.forestry.cut,planted:result.forestry.planted,matured:result.forestry.matured,recut:result.forestry.recut},shortage:result.foodShortfallSeconds,materialBalance:result.materialBalance,recipeFailures:result.recipeFailures}));
}
console.log(JSON.stringify({kind:'forestry-frontier-real-compared-not-golden',sourcePatchSha256:hash(fs.readFileSync(new URL('forestry-frontier-patches.mjs',import.meta.url))),base:git('rev-parse','HEAD'),sourceTree:git('rev-parse','HEAD:src'),builtHtmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))),runs},null,2));
