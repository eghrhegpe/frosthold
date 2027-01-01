// Real new-world campaign: paid player orders and actual native 0.05-second
// simulation steps. No material, task, population, storage or time injection.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const git=(...a)=>execFileSync('git',a,{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim();
const sha=s=>createHash('sha256').update(s).digest('hex');
const clone=x=>JSON.parse(JSON.stringify(x));
if(git('status','--porcelain','--','src','experiments/material-entity-campaign.mjs','experiments/game-api.mjs','experiments/economy-accounting.mjs','experiments/labor-ledger.mjs'))throw Error('Campaign requires committed production and host source for its evidence.');
async function campaign(seed){
 const ledger=makeLaborLedger(),h=bootGame(seed,{tutorial:false,ledger,historicalFrontierFixture:true}),{sim,api}=h;
 const initial=clone(api.observe().resources);
 assert.equal(sim.materialVersion,2);assert.deepEqual([initial.wood,initial.stone,initial.tools,initial.food,initial.firewood],[7,0,0,86,12]);
 const initialRoads=sim.grid.filter(t=>t.road).length;
 const initialSetup=sim.buildings.map(b=>({type:b.type,id:b.id,progress:b.progress,paidWood:b.materialsDelivered}));
 const actions=[],events=[],blocked=[];
 const by=t=>sim.buildings.filter(b=>b.type===t&&!b.removed);
 const distance=p=>Math.hypot(p[0]-1.8,p[1]-1.8);
 const plan=type=>{
  const candidates=api.sites(type,sim.grid.length).filter(p=>sim.footprintCells(type,...p).every(t=>t?.type==='grass'));
  if(type==='gather')return candidates.map(p=>({p,q:sim.forageRangeStats({type,x:p[0],z:p[1],rot:p[2]},new Set(sim.footprintCells(type,...p))).capacity??0})).sort((a,b)=>distance(a.p)-distance(b.p)||b.q-a.q)[0]?.p;
  return candidates.sort((a,b)=>distance(a)-distance(b))[0];
 };
 function build(type){
  const p=plan(type);if(!p)return false;const [x,z,rot]=p,a={type:'build',building:type,x,z,rot},r=api.execute(a);if(!r.ok)return false;actions.push({t:sim.gameTime,a,r});return true;
 }
 function clear(tool,site){const a={type:'clearCells',tool,cells:[{x:site.x,z:site.z}]},r=api.execute(a);if(!r.ok)return false;actions.push({t:sim.gameTime,a,r});return true;}
 assert.ok(build('gather'));assert.ok(build('woodcutter'));
 const cutter=by('woodcutter')[0],stop={type:'setStopAt',buildingId:cutter.id,value:16};const stopReceipt=api.execute(stop);assert.ok(stopReceipt.ok);actions.push({t:0,a:stop,r:stopReceipt});
 let firstTool=null,firstWood=null,firstStone=null,firstFuel=null,yearOne=null;
 let lastDelivery={...sim.deliveries},lastBuildingStates=new Map();
 let nextDecision=0;
 const physicalStock=()=>({wood:sim.resources.wood,stone:sim.resources.stone,ore:sim.resources.ore,tools:sim.resources.tools,food:sim.resources.food,firewood:sim.resources.firewood});
 for(let step=0;sim.gameTime<480-1e-5;step++){
  const t=sim.gameTime;
  if(t+1e-5>=nextDecision){
   nextDecision+=5;
   // Prioritize one useful action per phase; real available wood excludes all unpaid construction reservations.
   const req=sim.buildings.reduce((n,b)=>n+(b.progress<1?Math.max(0,(b.materialsRequired||0)-(b.materialsDelivered||0)-(b.materialsInTransit||0)):0),0);
   const payable=sim.resources.wood-req;
   if(!by('mine').length&&sim.resources.stone>=5&&payable>=5)build('mine');
   if(by('mine').length&&!by('blacksmith').length&&sim.resources.stone>=5&&payable>=8)build('blacksmith');
   if(!firstTool&&sim.excavations.length<3){
    const stoneNeed=(by('mine').length?0:5)+(by('blacksmith').length?0:5), stoneInFlight=sim.groundLots.filter(l=>l.kind==='stone').reduce((n,l)=>n+l.amount,0), expected=sim.excavations.reduce((n,q)=>n+(q.stone||0),0);
    const gatherTrees=new Set(by('gather').flatMap(b=>sim.forestTrees(b))),woodInFlight=sim.groundLots.filter(l=>l.kind==='wood'&&!l.dest).reduce((n,l)=>n+l.amount,0);
    const woodNeed=req+(by('mine').length?0:5)+(by('blacksmith').length?0:7)+1, woodExpected=sim.excavations.filter(q=>q.trees).flatMap(q=>q.trees).filter(id=>!sim.removedTrees.has(id)&&sim.treeRecords[id]?.state==='mature').length;
    const woodShort=sim.resources.wood+woodExpected+woodInFlight<woodNeed;
    const stonesShort=sim.resources.stone+stoneInFlight+expected<stoneNeed;
    if(woodShort&&sim.excavations.filter(q=>q.trees).length<2){
     const site=api.clearingSites('fell',64).filter(s=>s.wood>0).filter(s=>{
      const k=s.z*22+s.x,ids=sim.treeRecords.filter(r=>r.cell===k&&!sim.removedTrees.has(r.id));
      return ids.length===s.wood&&ids.every(r=>!gatherTrees.has(r.id));
     }).sort((a,b)=>Math.hypot(a.x-12.8,a.z-12.8)/a.wood-Math.hypot(b.x-12.8,b.z-12.8)/b.wood)[0];if(site)clear('fell',site);
    }
    if(stonesShort&&sim.excavations.length<3){
     const site=api.clearingSites('quarry',64).sort((a,b)=>Math.hypot(a.x-12.8,a.z-12.8)/a.stone-Math.hypot(b.x-12.8,b.z-12.8)/b.stone)[0];if(site)clear('quarry',site);
    }
   }
  }
  assert.ok(api.advance(.25).ok);
  for(const [key,val] of Object.entries(sim.deliveries))if(val>(lastDelivery[key]||0)+1e-9){
   const e={t:sim.gameTime,key,amount:val-(lastDelivery[key]||0)};events.push(e);
   if(key==='tools'&&firstTool===null)firstTool=e.t;
   if(key==='wood'&&firstWood===null)firstWood=e.t;
   if(key==='stone'&&firstStone===null)firstStone=e.t;
   if(key==='firewood'&&firstFuel===null)firstFuel=e.t;
  }
  lastDelivery={...sim.deliveries};
  for(const b of sim.buildings){const key=[b.progress>=1,b.materialsDelivered,b.materialsInTransit].join(',');if(lastBuildingStates.get(b.id)!==key&&['mine','blacksmith','woodcutter','gather'].includes(b.type))blocked.push({t:sim.gameTime,type:b.type,id:b.id,progress:b.progress,materials:b.materialsDelivered,transit:b.materialsInTransit,stock:physicalStock()});lastBuildingStates.set(b.id,key);}
  if(!yearOne&&sim.gameTime>=360-1e-6){
   yearOne={t:sim.gameTime,stock:physicalStock(),pop:sim.villagers.length,health:sim.resources.health,deliveries:{...sim.deliveries},tools:sim.resources.tools,buildings:sim.buildings.map(b=>({type:b.type,id:b.id,progress:b.progress,materials:b.materialsDelivered}))};
  }
  if(yearOne&&firstTool!==null)break;
 }
 const result=ledger.result(),periods=result.periods.map(p=>({year:p.year,season:p.season,seconds:p.seconds,minPopulation:p.minPopulation,minHealth:p.minHealth,minFood:p.minFood,foodShortfallSeconds:p.foodShortfallSeconds,heatShortfallSeconds:p.heatShortfallSeconds,foodRequested:p.foodRequested,consumed:p.consumed,heatDemand:p.heatDemand,heatBurn:p.heatBurn,recipeFailures:p.recipeFailures,populationClosure:p.populationClosure,delivered:p.commodityDelivered}));
 assert.ok(sim.save());return {seed,initial,initialSetup,initialRoads,yearOne,firstTool,firstWood,firstStone,firstFuel,actions,periods,constructionChanges:blocked,deliveries:{...sim.deliveries},end:{t:sim.gameTime,stock:physicalStock(),population:sim.villagers.length,health:sim.resources.health},nativeSaveSha256:sha(sim.savedRaw),recipeReceipts:result.events.filter(e=>e.type==='recipe'&&e.expected&&['woodcutter','mine','blacksmith'].includes(e.job)&&e.ok).map(e=>({t:e.t,job:e.job,actual:e.actual,expected:e.expected,matched:e.matched}))};
}
const runs=[];
for(const seed of process.argv.slice(2).map(Number).filter(Number.isInteger).length?process.argv.slice(2).map(Number):[11,37]){
 const r=await campaign(seed);runs.push(r);console.error(JSON.stringify({seed,yearOne:r.yearOne,firstTool:r.firstTool,firstFuel:r.firstFuel,end:r.end}));
}
console.log(JSON.stringify({kind:'new-material-version-normal-start-not-golden',base:git('rev-parse','HEAD'),sourceTree:git('rev-parse','HEAD:src'),builtHtmlSha256:sha(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))),notes:['normal starter 86 food, 7 wood, 12 fuel, existing hall/9 plots/lumber/starter roads; not zero-resource','legal GameAPI only, no resource changes','first winter always observed; if no delivered tool yet, continuation bounded at t480'],runs},null,2));
