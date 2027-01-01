// True same strict-world checkpoint, not a new opening simulation. In parallel
// with the short controlled overlapping-forest fixture. No stocks/jobs injected.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {bootGame} from './game-api.mjs';
import {snap} from './economy-accounting.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {observeUnifiedFoodJob,hSourceObserver} from './zero-frontier-accounting.mjs';
import {forestProtectionPatch,POLICY_ARMS} from './forestry-protection-patches.mjs';
const git=(...a)=>execFileSync('git',a,{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim(),hash=x=>createHash('sha256').update(x).digest('hex'),r=x=>Math.round(x*1e6)/1e6,clone=x=>JSON.parse(JSON.stringify(x));
export const armBoot=(seed,arm,opts={})=>bootGame(seed,{tutorial:false,...opts,sourcePatch:s=>forestProtectionPatch(arm,s)});
export function sharedFood(sim,reserved=new Set()){
 const policy=sim.foragePolicy(),a=policy.perTreeSeasonYield,c=policy.perCellSeasonYield,used=sim.resources.forestForage?.key===sim.year*4+sim.seasonIndex?sim.resources.forestForage.used||{}:{},spent=new Map(),ids=new Set(),cells=new Map();
 for(const [sid,n] of Object.entries(used)){const p=sim.treeRecords[Number(sid)];if(p)spent.set(p.cell,(spent.get(p.cell)||0)+Math.max(0,Number(n)||0));}
 for(const b of sim.buildings.filter(b=>b.type==='gather'&&!b.removed&&b.active!==false&&b.progress>=1&&(b.staffLimit??2)>0))for(const id of sim.forestTrees(b))if(!reserved.has(id))ids.add(id);
 for(const id of ids){const p=sim.treeRecords[id],row=cells.get(p.cell)||{n:0,r:0};row.n++;row.r+=Math.max(0,a-(Number(used[id])||0));cells.set(p.cell,row);}
 let capacity=0,remaining=0;for(const [cell,row] of cells){capacity+=Math.min(c,a*row.n);remaining+=Math.min(Math.max(0,c-(spent.get(cell)||0)),row.r);}
 return {capacity:r(capacity),remaining:r(remaining),ids:[...ids],cells:cells.size};
}
export function forestSample(sim){
 const hut=sim.buildings.find(b=>b.type==='lumber'&&!b.removed&&b.active!==false&&b.progress>=1),plan=sim.forestryPlan(hut,null,true),ids=sim.treeRecords.filter(p=>Math.hypot(p.x-hut.x,p.z-hut.z)<4.8&&!sim.grid[p.cell].build&&!sim.grid[p.cell].road&&!sim.grid[p.cell].roadSite&&!sim.grid[p.cell].clearing),live=ids.filter(p=>!sim.removedTrees.has(p.id)||sim.saplingIds.has(p.id)||sim.stumps.has(p.id));
 const food=sharedFood(sim),pending=sim.forestReservedIds(),actual=new Set(food.ids),counts=new Map();for(const p of live)counts.set(p.cell,(counts.get(p.cell)||0)+1);
 const woodOnly=live.filter(p=>!sim.removedTrees.has(p.id)&&!actual.has(p.id)).length,overlap=live.filter(p=>!sim.removedTrees.has(p.id)&&actual.has(p.id)).length,stumps=live.filter(p=>sim.stumps.has(p.id)).length;
 return {t:r(sim.gameTime),mature:sim.forestMatureIn(hut),live:live.length,stumps,saplings:live.filter(p=>sim.saplingIds.has(p.id)).length,debt:live.filter(p=>sim.stumps.has(p.id)||pending.has(p.id)).length,overlap,woodOnly,slotsMax:Math.max(0,...counts.values()),foodCapacity:food.capacity,seasonRemaining:food.remaining,reservedCapacity:sharedFood(sim,pending).capacity,token:r(plan.tokens),allowed:plan.allowedCuts.size,wood:snap(sim).wood,storedWood:sim.resources.wood,food:r(sim.resources.food),physicalFood:snap(sim).food,firewood:snap(sim).firewood,health:r(sim.resources.health),pop:sim.villagers.length,deliveries:clone(sim.deliveries)};
}
export function summarizeEvents(events,claims,initialIds){
 const plants=events.filter(e=>e.kind==='plant'),mature=events.filter(e=>e.kind==='mature'),cuts=events.filter(e=>e.kind==='cut'),rejected=events.filter(e=>e.kind==='cut-rejected');
 const actualCycle=cuts.filter(c=>mature.some(m=>m.id===c.id&&m.t<c.t&&plants.some(p=>p.id===m.id&&p.t<m.t)));
 const plantedBeforeCut=actualCycle.map(c=>({id:c.id,cell:c.cell,appended:!initialIds.has(c.id),cut:r(c.t),planted:r(plants.find(p=>p.id===c.id&&p.t<c.t).t),mature:r(mature.find(m=>m.id===c.id&&m.t<c.t).t)}));
 return {cut:cuts.length,plant:plants.length,mature:mature.length,newlyPlantedReCut:actualCycle.length,newAppendedSlotsReCut:plantedBeforeCut.filter(c=>c.appended).length,rejected:rejected.length,claims:claims.length,cycles:plantedBeforeCut,events:events.map(e=>({...e,t:r(e.t)})),claimSamples:claims.map(e=>({...e,t:r(e.t),after:r(e.after)}))};
}
export function runBranch({seed,arm,raw,saved,duration,short=180}){
 const ledger=makeLaborLedger({recipeObserver:observeUnifiedFoodJob,sourceObserver:hSourceObserver});
 const h=armBoot(seed,arm,{nativeRaw:raw,ledger}),{sim,api,snapshot}=h;
 const restore=snapshot.restore(saved);assert.ok(restore.ok,JSON.stringify(restore));const cmp=snapshot.compare(saved,snapshot.capture());assert.ok(cmp.equal,JSON.stringify(cmp.differences?.slice(0,10)));
 const initial=forestSample(sim),ids=new Set(sim.treeRecords.map(t=>t.id)),start=sim.gameTime,periods=[],samples=[initial];
 const deliveredWood0=sim.deliveries.wood||0,deliveredFood0=sim.deliveries.food||0;
 let shortOutcome=null,min={capacity:initial.foodCapacity,remaining:initial.seasonRemaining,mature:initial.mature,health:initial.health,food:initial.food,pop:initial.pop},peakDebt=initial.debt,peakStumps=initial.stumps;
 for(let i=0;i<duration;i++){
  assert.ok(api.advance(1).ok);const q=forestSample(sim);
  min.capacity=Math.min(min.capacity,q.foodCapacity);min.remaining=Math.min(min.remaining,q.seasonRemaining);min.mature=Math.min(min.mature,q.mature);min.health=Math.min(min.health,q.health);min.food=Math.min(min.food,q.food);min.pop=Math.min(min.pop,q.pop);peakDebt=Math.max(peakDebt,q.debt);peakStumps=Math.max(peakStumps,q.stumps);
  if((i+1)%30===0||i+1===duration)samples.push(q);
  if(i+1===short){shortOutcome={state:q,min:clone(min),peakDebt,peakStumps,...summarizeEvents(clone(sim.forestProbe.events),clone(sim.forestProbe.claims),ids)};delete shortOutcome.events;delete shortOutcome.claimSamples;}
 }
 const end=forestSample(sim),report=ledger.result(),events=summarizeEvents(clone(sim.forestProbe.events),clone(sim.forestProbe.claims),ids);
 for(const p of report.periods){const labor={};for(const k of ['lumber','gather','transport:lumber','transport:gather','no-task'])if(p.byRole[k])labor[k]=Object.fromEntries(Object.entries(p.byRole[k]).map(([a,b])=>[a,r(b)]));periods.push({year:p.year,season:p.season,seconds:r(p.seconds),foodRequested:clone(p.foodRequested),consumed:clone(p.consumed),foodShortfallSeconds:r(p.foodShortfallSeconds),heatDemand:r(p.heatDemand),heatBurn:r(p.heatBurn),heatShortfallSeconds:r(p.heatShortfallSeconds),recipeFailures:p.recipeFailures,recipeCalls:p.recipeCalls,delivered:clone(p.commodityDelivered),labor,populationClosure:p.populationClosure});}
 assert.ok(sim.save());const cold=armBoot(seed,arm,{nativeRaw:sim.savedRaw}),coldEqual=JSON.stringify(snap(cold.sim))===JSON.stringify(snap(sim));assert.ok(coldEqual);
 return {arm,seed,start:r(start),endTime:r(sim.gameTime),exactRestore:true,initial,end,min,peakDebt,peakStumps,woodDelivery:sim.deliveries.wood-deliveredWood0,foodDelivery:sim.deliveries.food-deliveredFood0,shortOutcome,...events,samples,periods,coldEqual,nativeSHA:hash(sim.savedRaw)};
}
if(process.argv[1]&&process.argv[1].endsWith('forestry-protection-checkpoint.mjs')){
 assert.equal(git('status','--porcelain','--','src','build.mjs','tools/src-modules.mjs'),'','production source must be clean');
 const dir=process.argv[2];assert.ok(dir,'provide previous real checkpoint dir');const seed=37,raw=fs.readFileSync(dir+'/seed37.native.json','utf8'),saved=JSON.parse(fs.readFileSync(dir+'/seed37.snapshot.json','utf8'));
 const selected=process.argv.find(a=>a.startsWith('--arm='))?.slice(6);const arms=selected?[selected]:POLICY_ARMS;
 const runs=[];
 for(const arm of arms){const duration=arm==='current'||arm==='slots6'?540:180;const result=runBranch({seed,arm,raw,saved,duration,short:180});runs.push(result);console.error(JSON.stringify({arm,duration,initial:result.initial,end:result.end,min:result.min,peakDebt:result.peakDebt,peakStumps:result.peakStumps,cut:result.cut,plant:result.plant,mature:result.mature,reCut:result.newlyPlantedReCut,appendedReCut:result.newAppendedSlotsReCut,short:result.shortOutcome?.state}));}
 console.log(JSON.stringify({kind:'forestry-protection-real-checkpoint-not-golden',base:git('rev-parse','HEAD'),sourceTree:git('rev-parse','HEAD:src'),builtHtmlSha256:hash(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))),snapshotSHA:hash(JSON.stringify(saved)),nativeSHA:hash(raw),runs},null,2));
}
