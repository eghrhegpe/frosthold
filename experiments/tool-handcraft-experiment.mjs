// v2 + formal-D tool-production endpoint experiment (NOT a production patch / NOT a golden).
// Research question: compare no-handcraft baseline (mine+blacksmith only), hall public-labour
// handcraft (base 30/45/60 s, 1 real v2 wood, existing wood reservation+input transport,
// existing tool coverage/wear), and a no-tool control.
// Native openings use only public GameAPI on fresh v2 worlds. Controlled population/farm/endpoint
// fixtures inject setup only and declare it explicitly; they are not claimed as legal growth.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const args=process.argv.slice(2);
const flag=(name)=>args.includes('--'+name);
const arg=(name,def)=>{const p=args.find(a=>a.startsWith('--'+name+'='));return p?p.slice(name.length+3):def;};
const OUT=path.resolve(arg('out',fileURLToPath(new URL('./fixtures/tool-handcraft/results.json',import.meta.url))));
const seeds=arg('seeds','11,37').split(',').map(Number);
const quick=flag('quick');
const mode=arg('mode','all'); // all | native | wear | farm | endpoint

const round=(v,d=3)=>Number.isFinite(v)?Math.round(v*10**d)/10**d:null;
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const git=()=>{try{const {execFileSync}=require('node:child_process');return execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim()}catch{return null}};
import {execFileSync} from 'node:child_process';
const gitHead=execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim();
const gitStatus=execFileSync('git',['status','--porcelain'],{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim();
const htmlSha=sha(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url),'utf8'));

// Shared instrumentation for experiment only. It wraps production functions inside the sandbox
// after the real module has loaded; it never edits src/ or frosthold-threejs.html.
const probePatch=(handcraft=null)=>`
(function(){
 const probe=globalThis.__experimentProbe={wear:[],losses:[],hallDrops:[],hallWoodDeliveries:[]};
 const origAfter=p2.afterCycle;
 p2.afterCycle=function(v,b,amount=1,action=null){
  const before=resources.tools;
  const r=origAfter.apply(this,arguments);
  const loss=before-resources.tools;
  if(gameTime>0){
   probe.wear.push({t:gameTime,job:b?.type||null,action:action||null,points:Number(amount)||0});
   if(loss>0)probe.losses.push({t:gameTime,job:b?.type||null,loss});
  }
  return r;
 };
 const origDrop=dropGoods;
 dropGoods=function(v,b,...rest){
  const before=groundLots.length;
  const r=origDrop.apply(this,arguments);
  if(gameTime>0&&b&&b.type==='hall'&&rest[0]==='tool')probe.hallDrops.push({t:gameTime,amount:Number(rest[1])||0});
  return r;
 };
 const origFinish=finishLot;
 finishLot=function(v){
  const lot=v.lot;
  const meta=lot&&lot.dest&&lot.dest.type==='hall'&&lot.kind==='wood'?{t:gameTime,amount:Number(lot.amount)||0}:null;
  const r=origFinish.apply(this,arguments);
  if(meta)probe.hallWoodDeliveries.push(meta);
  return r;
 };
 ${handcraft?handcraftPatch(handcraft.baseSec):''}
})();`;

// Experimental hall toolcraft endpoint, at the exact shape requested:
// - same hall; no new building / resource / tool tier;
// - wood is a real local building input (BUILDING_BUFFERS), deducted from stockpile via
//   woodPolicy and hauled by a villager (existing offerBuildingInputSupply/finishLot path);
// - public labour: idle villagers join; hall has a wood-rack capacity 2 (batch 1);
// - cycle is base/η using existing toolSpeedInterval; completed craft wears 1 point;
// - auto target reuses p2ToolAutoTarget(); no grain handmill is active while this endpoint runs.
function handcraftPatch(craftSec){
 const base=Number(craftSec);
 if(![30,45,60].includes(base))throw Error('unexpected handcraft cycle '+craftSec);
 return `
(function(){
 globalThis.__HC={baseSec:${base}};
 BUILDING_BUFFERS.hall={key:'wood',batch:1,capacity:2,outputWait:2,label:'木材'};
 buildingDefs.hall.recipe={inputs:{wood:1},outputs:{tools:1}};
 p2.jobs.hall={stockKey:'tools',cycle:()=>toolSpeedInterval(globalThis.__HC.baseSec),work(v,b){
  if(buildingOutputFull(b))return false;
  if(resources.tools+groundLots.reduce((n,l)=>n+(l.kind==='tool'?l.amount:0),0)>=p2ToolCap())return false;
  if(!buildingInputReady(b,'wood',1))return false;
  if(!buildingConsumeInput(b,'wood',1))return false;
  dropGoods(v,b,'tool',1);return true;
 }};
 const origEntry=buildingInputEntry;
 buildingInputEntry=function(b,key){
  if(b&&b.type==='hall'&&key==='wood')return buildingInputEntries('hall').find(e=>e.key==='wood')||null;
  return origEntry(b,key);
 };
 const origJobLimit=jobLimit;
 jobLimit=function(b){
  if(b&&b.type==='hall'&&!b.removed&&b.progress>=1){
   if(b.active===false)return 0;
   const active=(b.workers||[]).filter(w=>w&&w.job===b).length;
   const have=resources.tools+(typeof pendingGoods==='function'?pendingGoods('tool'):0);
   const need=Math.max(0,p2ToolAutoTarget()-have);
   const localWood=Math.floor((buildingInputStock(b,'wood')||0)+1e-9);
   if(localWood<=0)return 0;
   if(need<=0)return active;
   const idleReady=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;
   const desired=Math.min(idleReady+active,localWood,need);
   return Math.max(active,desired);
  }
  return origJobLimit(b);
 };
 const origWants=buildingWantsInputSupply;
 buildingWantsInputSupply=function(b){
  if(b&&b.type==='hall'&&!b.removed&&b.progress>=1&&b.active!==false){
   if(buildingOutputFull(b))return false;
   const have=resources.tools+(typeof pendingGoods==='function'?pendingGoods('tool'):0);
   return have<p2ToolAutoTarget();
  }
  return origWants(b);
 };
})();`;
}

function makeLedgerReader(sim,ledger){
 const res=ledger.result();
 const byYear={};
 for(const p of res.periods){
  const y=p.year;
  const row=byYear[y]??={year:y,counts:{work:0,walk:0,haul:0,wait:0,idle:0,other:0},roles:{},recipeFailures:0,heatShortfallSeconds:0,foodShortfallSeconds:0,commodityProduction:{},commodityDelivered:{},consumed:{},toolWearLoss:0,seconds:0};
  row.seconds+=p.seconds;
  for(const k of Object.keys(p.counts))row.counts[k]+=p.counts[k];
  for(const [role,counts] of Object.entries(p.byRole)){const t=row.roles[role]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};for(const k of Object.keys(counts))t[k]=(t[k]||0)+counts[k];}
  row.recipeFailures+=p.recipeFailures;row.heatShortfallSeconds+=p.heatShortfallSeconds;row.foodShortfallSeconds+=p.foodShortfallSeconds;row.toolWearLoss+=p.toolWearLoss;
  for(const f of ['commodityProduction','commodityDelivered','consumed'])for(const [k,v] of Object.entries(p[f]))row[f][k]=(row[f][k]||0)+v;
 }
 const events=res.events||[];
 const sow=events.filter(e=>e.type==='sow').map(e=>({t:round(e.t,2),year:e.year,season:e.season,crop:e.crop}));
 const farmDrops=events.filter(e=>e.type==='drop'&&e.role==='farm').map(e=>({t:round(e.t,2),year:e.year,season:e.season,amount:round(e.amount,2),kind:e.kind,foodKind:e.foodKind}));
 const deliveries=events.filter(e=>e.type==='delivery');
 const byYearOut=Object.values(byYear).sort((a,b)=>a.year-b.year).map(r=>({...r,seconds:round(r.seconds,2),counts:Object.fromEntries(Object.entries(r.counts).map(([k,v])=>[k,round(v,2)])),roles:Object.fromEntries(Object.entries(r.roles).map(([role,c])=>[role,Object.fromEntries(Object.entries(c).map(([k,v])=>[k,round(v,2)]))]))}));
 return {years:byYearOut,sow,farmDrops,deliveryCount:deliveries.length};
}

function snapshot(api){
 const o=api.observe();
 return {t:round(o.time,2),resources:Object.fromEntries(Object.entries(o.resources).map(([k,v])=>[k,round(v,2)])),pop:o.population.count,health:round(o.population.health,3),happiness:round(o.population.happiness,3),firewood:round(o.firewood?.housingStock??o.resources.firewood,2),fuelCoverage:round(o.firewood?.coverage,3),tools:o.tools?.stock,toolWear:round(o.tools?.toolWear,2),toolPosts:o.tools?.posts,toolCoverage:round(o.tools?.coverage,3),buildings:o.buildings.reduce((m,b)=>{m[b.type]=(m[b.type]||0)+1;return m},{}),sownPlots:o.crops?.reduce((n,c)=>n+(c.cells?.filter(cell=>cell.sown).length||0),0)??null};
}

function installProbeSummary(sim){
 const p=sim.experimentProbe;
 const wearByJob={},wearByAction={};
 for(const w of p.wear){wearByJob[w.job||'other']=(wearByJob[w.job||'other']||0)+w.points;wearByAction[w.action||'none']=(wearByAction[w.action||'none']||0)+w.points;}
 const total=Object.values(wearByJob).reduce((a,b)=>a+b,0);
 return {totalWearPoints:round(total,2),wearByJob:Object.fromEntries(Object.entries(wearByJob).map(([k,v])=>[k,round(v,2)])),wearByAction:Object.fromEntries(Object.entries(wearByAction).map(([k,v])=>[k,round(v,2)])),wearEvents:p.wear.length,toolLosses:p.losses.length,hallDrops:p.hallDrops.map(x=>({t:round(x.t,2),amount:x.amount})),hallWoodDeliveries:p.hallWoodDeliveries.map(x=>({t:round(x.t,2),amount:x.amount}))};
}

// ---------- Native legal openings ----------
function runNative(seed,variant,craftSec=null,horizon=720){
 const patch=probePatch(variant==='handcraft'?{baseSec:craftSec}:null);
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(seed,{tutorial:false,ledger,experimentPatch:patch});
 if(sim.materialVersion!==2)throw Error('native experiment requires v2 world');
 const init=structuredClone(api.observe().resources);
 const by=t=>sim.buildings.filter(b=>b.type===t&&!b.removed);
 const distance=p=>Math.hypot(p[0]-1.8,p[1]-1.8);
 const plan=type=>{const candidates=api.sites(type,sim.grid.length).filter(p=>sim.footprintCells(type,...p).every(t=>t?.type==='grass'));if(type==='gather')return candidates.map(p=>({p,q:sim.forageRangeStats({type,x:p[0],z:p[1],rot:p[2]},new Set(sim.footprintCells(type,...p))).capacity??0})).sort((a,b)=>distance(a.p)-distance(b.p)||b.q-a.q)[0]?.p;return candidates.sort((a,b)=>distance(a)-distance(b))[0];};
 const actions=[];
 function build(type){const p=plan(type);if(!p)return false;const [x,z,rot]=p;const r=api.execute({type:'build',building:type,x,z,rot});if(!r.ok)return false;actions.push({t:round(sim.gameTime,2),type:'build',building:type,x,z,rot});return true;}
 function clear(tool,site){const r=api.execute({type:'clearCells',tool,cells:[{x:site.x,z:site.z}]});if(!r.ok)return false;actions.push({t:round(sim.gameTime,2),type:'clear',tool,x:site.x,z:site.z});return true;}
 if(!build('gather'))throw Error('gather order failed');
 if(!build('woodcutter'))throw Error('woodcutter order failed');
 const cutter=by('woodcutter')[0];
 const stop=api.execute({type:'setStopAt',buildingId:cutter.id,value:16});
 if(!stop.ok)throw Error('setStopAt failed');
 let nextDecision=0;
 let lastDelivery={...sim.deliveries};
 const first={};
 const deliveries=[];
 const snapshots={};
 let firstTool=null;
 for(let step=0;sim.gameTime<horizon-1e-5;step++){
  const t=sim.gameTime;
  if(variant==='pro'&&t+1e-5>=nextDecision){
   nextDecision+=5;
   const req=sim.buildings.reduce((n,b)=>n+(b.progress<1?Math.max(0,(b.materialsRequired||0)-(b.materialsDelivered||0)-(b.materialsInTransit||0)):0),0);
   const payable=sim.resources.wood-req;
   if(!by('mine').length&&sim.resources.stone>=5&&payable>=5)build('mine');
   if(by('mine').length&&!by('blacksmith').length&&sim.resources.stone>=5&&payable>=8)build('blacksmith');
   if(firstTool===null&&sim.excavations.length<3){
    const stoneNeed=(by('mine').length?0:5)+(by('blacksmith').length?0:5), stoneInFlight=sim.groundLots.filter(l=>l.kind==='stone').reduce((n,l)=>n+l.amount,0), expected=sim.excavations.reduce((n,q)=>n+(q.stone||0),0);
    const gatherTrees=new Set(by('gather').flatMap(b=>sim.forestTrees(b))), woodInFlight=sim.groundLots.filter(l=>l.kind==='wood'&&!l.dest).reduce((n,l)=>n+l.amount,0);
    const woodNeed=req+(by('mine').length?0:5)+(by('blacksmith').length?0:7)+1, woodExpected=sim.excavations.filter(q=>q.trees).flatMap(q=>q.trees).filter(id=>!sim.removedTrees.has(id)&&sim.treeRecords[id]?.state==='mature').length;
    const woodShort=sim.resources.wood+woodExpected+woodInFlight<woodNeed;
    const stonesShort=sim.resources.stone+stoneInFlight+expected<stoneNeed;
    if(woodShort&&sim.excavations.filter(q=>q.trees).length<2){
     const site=api.clearingSites('fell',64).filter(s=>s.wood>0).filter(s=>{const k=s.z*22+s.x,ids=sim.treeRecords.filter(r=>r.cell===k&&!sim.removedTrees.has(r.id));return ids.length===s.wood&&ids.every(r=>!gatherTrees.has(r.id));}).sort((a,b)=>Math.hypot(a.x-12.8,a.z-12.8)/a.wood-Math.hypot(b.x-12.8,b.z-12.8)/b.wood)[0];
     if(site)clear('fell',site);
    }
    if(stonesShort&&sim.excavations.length<3){
     const site=api.clearingSites('quarry',64).sort((a,b)=>Math.hypot(a.x-12.8,a.z-12.8)/a.stone-Math.hypot(b.x-12.8,b.z-12.8)/b.stone)[0];
     if(site)clear('quarry',site);
    }
   }
  }
  const r=api.advance(.25); if(!r.ok)throw Error('advance failed '+JSON.stringify(r));
  for(const [key,val] of Object.entries(sim.deliveries)){
   if(val>(lastDelivery[key]||0)+1e-9){
    const e={t:round(sim.gameTime,2),key,amount:round(val-(lastDelivery[key]||0),3)};deliveries.push(e);
    if(first[key]==null)first[key]=e.t;
    if(key==='tools'&&firstTool==null)firstTool=e.t;
   }
  }
  lastDelivery={...sim.deliveries};
  for(const mark of [360,720]) if(!snapshots[mark]&&sim.gameTime>=mark-1e-6){snapshots[mark]=snapshot(api);}
 }
 const probe=installProbeSummary(sim);
 const ledgerData=makeLedgerReader(sim,ledger);
 const out={seed,variant,craftSec,horizon,initial:init,actions,first,firstTool,snapshots,probe,ledger:ledgerData,deliveriesCount:deliveries.length,deliveriesTail:deliveries.slice(-12)};
 return out;
}

// ---------- Controlled annual tool-wear demand slice ----------
function runWearSlice(seed,P){
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(seed,{tutorial:false,ledger,experimentPatch:probePatch(null)});
 const housesNeeded=Math.max(0,Math.ceil((P-5)/3));
 for(let i=0;i<housesNeeded;i++){const sp=api.sites('house',300)[0];if(!sp)throw Error('no house site');sim.seedBuild('house',sp[0],sp[1],sp[2]);}
 while(sim.villagers.length<P)sim.spawnVillager();
 const plotTarget=Math.max(9,Math.round(1.2*P));
 let plots=sim.buildings.filter(b=>b.type==='plot').length;
 while(plots<plotTarget){const sp=api.sites('plot',500)[0];if(!sp)throw Error('no plot site '+plots+'/'+plotTarget);sim.seedBuild('plot',sp[0],sp[1],sp[2]);plots++;}
 const gatherTarget=Math.max(1,Math.ceil(P/10));
 let gathers=sim.buildings.filter(b=>b.type==='gather').length;
 while(gathers<gatherTarget){const sp=api.sites('gather',500)[0];if(!sp)throw Error('no gather site');sim.seedBuild('gather',sp[0],sp[1],sp[2]);gathers++;}
 if(!sim.buildings.some(b=>b.type==='woodcutter')){const sp=api.sites('woodcutter',500)[0];if(!sp)throw Error('no woodcutter site');sim.seedBuild('woodcutter',sp[0],sp[1],sp[2]);}
 if(P>=20&&!sim.buildings.some(b=>b.type==='granary')){const sp=api.sites('granary',500)[0];if(!sp)throw Error('no granary site');sim.seedBuild('granary',sp[0],sp[1],sp[2]);}
 // Controlled fixture: clear food ledger then set exactly 6*P edible food, 30 wood, 0 fuel,
 // tools=200 so the year measures wear demand at full coverage without tool replacement.
 const ft=sim.resources.foodTypes;for(const k of Object.keys(ft))ft[k]=0;sim.resources.food=6*P;
 sim.resources.wood=30;sim.resources.stone=0;sim.resources.ore=0;sim.resources.firewood=0;sim.resources.tools=200;sim.resources.toolWear=0;sim.resources.health=100;
 const probe=sim.experimentProbe;probe.wear.length=0;probe.losses.length=0;probe.hallDrops.length=0;probe.hallWoodDeliveries.length=0;
 const pops=[];
 for(let i=0;i<720;i++){const r=api.advance(0.5);if(!r.ok)throw Error('wear advance failed '+JSON.stringify(r));if(i%10===0)pops.push(sim.villagers.length);}
 const probeSummary=installProbeSummary(sim);
 const ledgerData=makeLedgerReader(sim,ledger);
 return {seed,targetP:P,startPop:P,endPop:sim.villagers.length,avgPop:round(avg(pops),2),layout:{plots,houses:housesNeeded,gathers,woodcutter:1,granary:P>=20?1:0},probe:probeSummary,ledger:ledgerData.years,snapshot:snapshot(api)};
}

// ---------- Controlled farm-only tool-timing slice ----------
function runFarmTiming(seed,toolsAtStart){
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(seed,{tutorial:false,ledger,experimentPatch:probePatch(null)});
 for(const b of sim.buildings)if(b.type==='lumber')b.active=false;
 sim.resources.tools=toolsAtStart;sim.resources.toolWear=0;
 const probe=sim.experimentProbe;
 for(let i=0;i<2880;i++){const r=api.advance(0.25);if(!r.ok)throw Error('farm advance failed '+JSON.stringify(r));}
 const probeSummary=installProbeSummary(sim);
 const ledgerData=makeLedgerReader(sim,ledger);
 return {seed,toolsAtStart,probe:probeSummary,ledger:ledgerData.years,sow:ledgerData.sow,farmDrops:ledgerData.farmDrops,snapshot:snapshot(api)};
}

// ---------- Controlled endpoint microbenchmark: 2 tools delivered ----------
function runEndpoint(seed,kind,craftSec=null){
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(seed,{tutorial:false,ledger,experimentPatch:probePatch(kind==='handcraft'?{baseSec:craftSec}:null)});
 // Isolate tool making: disable baseline plots/lumber so only the tool endpoint consumes workers.
 for(const b of sim.buildings)if(['plot','lumber'].includes(b.type))b.active=false;
 const ft=sim.resources.foodTypes;for(const k of Object.keys(ft))ft[k]=0;sim.resources.food=200;
 sim.resources.wood=20;sim.resources.stone=0;sim.resources.ore=0;sim.resources.firewood=30;sim.resources.tools=0;sim.resources.toolWear=0;sim.resources.health=100;
 if(kind==='pro'){
  const ms=api.sites('mine',sim.grid.length).map(p=>({p,d:Math.hypot(p[0]-1.8,p[1]-1.8)})).sort((a,b)=>a.d-b.d)[0]?.p;
  if(!ms)throw Error('no mine site');sim.seedBuild('mine',ms[0],ms[1],ms[2]);
  const bs=api.sites('blacksmith',sim.grid.length).map(p=>({p,d:Math.hypot(p[0]-1.8,p[1]-1.8)})).sort((a,b)=>a.d-b.d)[0]?.p;
  if(!bs)throw Error('no blacksmith site');sim.seedBuild('blacksmith',bs[0],bs[1],bs[2]);
 }
 const probe=sim.experimentProbe;probe.wear.length=0;probe.losses.length=0;probe.hallDrops.length=0;probe.hallWoodDeliveries.length=0;
 const deliveryTimes=[];
 let last=0;
 for(let i=0;i<1200;i++){
  const r=api.advance(.25);if(!r.ok)throw Error('endpoint advance failed');
  if(sim.deliveries.tools>last+1e-9){last=sim.deliveries.tools;deliveryTimes.push(round(sim.gameTime,2));}
  if(sim.deliveries.tools>=2-1e-9)break;
 }
 const probeSummary=installProbeSummary(sim);
 const ledgerData=makeLedgerReader(sim,ledger);
 const years=ledgerData.years;const firstYear=years[0]||null;
 return {seed,kind,craftSec,deliveryTimes,deliveredTools:round(sim.deliveries.tools,2),elapsed:round(sim.gameTime,2),probe:probeSummary,ledger:years,counts:firstYear?.counts||null,roles:firstYear?.roles||null,snapshot:snapshot(api)};
}


function computeModel(out){
 const {sim}=bootGame(11,{tutorial:false});
 const eta0=sim.p2.tools.mult(); // zero-tool multiplier 0.6
 const base=sim.p2.workInterval(sim.villagers[0]);
 const wearLimit=40;
 const woodCutFull=base, woodPlantFull=base, woodLong=woodCutFull+woodPlantFull;
 const woodCutBare=base/eta0, woodLongBare=woodCutBare+base;
 const buildSec=1/0.035;
 const mineDef=sim.buildingDefs.mine.cost, smithDef=sim.buildingDefs.blacksmith.cost;
 const capitalWood=(mineDef.wood||0)+(smithDef.wood||0), capitalStone=(mineDef.stone||0)+(smithDef.stone||0);
 const construction=2*buildSec;
 const capSurfaceLabor=capitalWood*woodCutFull+capitalStone*woodCutFull+construction; // first cut, surface stone (6s each)
 const capSustainableLabor=capitalWood*woodLong+capitalStone*(2*base)+construction; // cut+plant wood, underground stone 12s each
 const pro={chainLaborFull:2*base+base+woodLong,chainWear:2+1+1,bare:2*woodCutBare+woodCutBare+woodLongBare};
 pro.netWear=wearLimit-pro.chainWear;pro.laborPerNetWear=pro.chainLaborFull/pro.netWear;pro.laborPerTool40=pro.laborPerNetWear*40;
 const hand={};
 for(const T of [30,45,60]){
  const chainLaborFull=T+woodLong,chainWear=1+1,netWear=wearLimit-chainWear;
  hand['T'+T]={base:T,chainLaborFull,chainWear,netWear,laborPerNetWear:chainLaborFull/netWear,laborPerTool40:(chainLaborFull/netWear)*40,bare:T/eta0+woodLongBare,savingVsProPerTool40:(chainLaborFull/netWear)*40-pro.laborPerTool40};
 }
 // Observed annual wear demand by population (controlled full-coverage slice; average across seeds)
 const demandByP={};
 for(const r of (out.sections.wear||[])){
  const e=demandByP[r.targetP]??={targetP:r.targetP,seeds:[],meanToolsPerYear:0};e.seeds.push({seed:r.seed,avgPop:r.avgPop,wearPoints:r.probe.totalWearPoints,toolsPerYear:round(r.probe.totalWearPoints/40,3)});
 }
 for(const e of Object.values(demandByP)){e.meanToolsPerYear=round(avg(e.seeds.map(x=>x.toolsPerYear)),3);}
 const demands=[0.5,1,1.5,2,3,5];
 const payback=[];
 for(const T of [30,45,60]){
  for(const d of demands){
   const save=hand['T'+T].savingVsProPerTool40;
   payback.push({handcraftBase:T,toolsPerYear:d,savingSecPerYear:round(save*d,2),paybackYearsSurface:round(capSurfaceLabor/(save*d),2),paybackYearsSustainable:round(capSustainableLabor/(save*d),2),breakEvenToolsPerYear5ySurface:round(capSurfaceLabor/(5*save),2),breakEvenToolsPerYear5ySustainable:round(capSustainableLabor/(5*save),2)});
  }
 }
 const paybackObserved=[];
 for(const [P,e] of Object.entries(demandByP)){
  for(const T of [30,45,60]){
   const save=hand['T'+T].savingVsProPerTool40;
   paybackObserved.push({P:Number(P),meanToolsPerYear:e.meanToolsPerYear,handcraftBase:T,savingSecPerYear:round(save*e.meanToolsPerYear,2),paybackYearsSurface:round(capSurfaceLabor/(save*e.meanToolsPerYear),2),paybackYearsSustainable:round(capSustainableLabor/(save*e.meanToolsPerYear),2)});
  }
 }
 const endpointSummary={};
 for(const r of (out.sections.endpoint||[])){
  const key=r.kind==='handcraft'?'handcraft-'+r.craftSec:r.kind;
  const e=endpointSummary[key]??={key,seeds:[],activeSecPerTool:null,workSecPerTool:null,haulSecPerTool:null,firstTool:null};
  const c=r.counts||{};const active=(c.work||0)+(c.haul||0)+(c.walk||0)+(c.wait||0);
  e.seeds.push({seed:r.seed,deliveryTimes:r.deliveryTimes,deliveredTools:r.deliveredTools,firstTool:r.deliveryTimes[0],activeSecPerTool:round(active/(r.deliveredTools||1),2),workSecPerTool:round((c.work||0)/(r.deliveredTools||1),2),haulSecPerTool:round((c.haul||0)/(r.deliveredTools||1),2),walkSecPerTool:round((c.walk||0)/(r.deliveredTools||1),2),wearPoints:r.probe.totalWearPoints,wearByJob:r.probe.wearByJob,hallWoodDeliveries:r.probe.hallWoodDeliveries.length,hallDrops:r.probe.hallDrops.length});
 }
 for(const e of Object.values(endpointSummary)){
  for(const f of ['activeSecPerTool','workSecPerTool','haulSecPerTool','firstTool'])e[f]=round(avg(e.seeds.map(x=>x[f])),2);
  e.fullToolWorkSecPerTool=e.key.startsWith('handcraft-')?Number(e.key.split('-')[1]):3*base;
  e.nonWorkSecPerTool=round(e.activeSecPerTool-e.workSecPerTool,2);
  e.fullCoverageActiveSecPerTool=round(e.fullToolWorkSecPerTool+e.nonWorkSecPerTool,2);
 }
 // Sensitivity: replace measured bare work with full-tool work, keep measured non-work (hauling/walk/wait).
 const transportAdjusted={};let proFull=null;
 for(const [key,e] of Object.entries(endpointSummary))if(key==='pro')proFull=e.fullCoverageActiveSecPerTool;
 for(const [key,e] of Object.entries(endpointSummary)){
  const saving=key.startsWith('handcraft-')?round(e.fullCoverageActiveSecPerTool-proFull,2):null;
  transportAdjusted[key]={fullCoverageActiveSecPerTool:e.fullCoverageActiveSecPerTool,proSavingSecPerTool:saving,note:key==='pro'?'pro reference':'positive means pro saves labour per tool after measured transport; negative means handcraft is cheaper'};
 }
 const paybackTransportObserved=[];
 for(const [P,e] of Object.entries(demandByP)){
  for(const T of [30,45,60]){
   const save=transportAdjusted['handcraft-'+T]?.proSavingSecPerTool;
   paybackTransportObserved.push({P:Number(P),meanToolsPerYear:e.meanToolsPerYear,handcraftBase:T,proSavingSecPerTool:save,savingSecPerYear:save>0?round(save*e.meanToolsPerYear,2):null,paybackYearsSurface:save>0?round(capSurfaceLabor/(save*e.meanToolsPerYear),2):null,paybackYearsSustainable:save>0?round(capSustainableLabor/(save*e.meanToolsPerYear),2):null});
  }
 }
 return {semantics:'Analytical steady-state model on live v2/formal-D runtime constants; excludes capital hauling and endpoint transport unless endpointSummary / transportAdjusted is used. Not a regression golden.',runtime:{eta0,base,wearLimit,sustainBuildSec:round(buildSec,3),woodCutFull,woodPlantFull,woodLong,woodCutBare,woodLongBare,recipes:{handcraft:{wood:1,tools:1},blacksmith:sim.buildingDefs.blacksmith.recipe},buildingCosts:{mine:mineDef,blacksmith:smithDef},capital:{wood:capitalWood,stone:capitalStone,tiles:(sim.buildingDefs.mine.w||2)*(sim.buildingDefs.mine.d||2)+(sim.buildingDefs.blacksmith.w||2)*(sim.buildingDefs.blacksmith.d||2)}},stationOnly:{hand,pro},capitalLabor:{surface:round(capSurfaceLabor,2),sustainable:round(capSustainableLabor,2),formula:'surface = 12*6 wood cut + 10*6 surface stone + 2*28.57 construction; sustainable = 12*(6 cut+6 plant) + 10*12 underground stone + 2*28.57 construction; excludes hauling'},demandByP,paybackByDemand:payback,paybackAtObservedDemand:paybackObserved,endpointSummary,transportAdjusted,paybackTransportObserved};
}

const out={kind:'tool-handcraft-endpoint-experiment-not-golden',generatedAt:new Date().toISOString(),base:{gitHead,gitStatus,builtHtmlSha256:htmlSha,note:'native experiment host adds an experimentProbe getter only; game code is untouched except sandbox-only experimentPatch'},sections:{}};
if(mode==='all'||mode==='native'){
 out.sections.native=[];
 for(const seed of seeds){
  for(const [variant,craftSec] of [['pro',null],['handcraft',30],['handcraft',45],['handcraft',60],['none',null]]){
   if(quick&&variant==='handcraft'&&craftSec!==30)continue;
   const r=runNative(seed,variant,craftSec,720);out.sections.native.push(r);
   console.error('native',seed,variant,craftSec,'firstTool',r.firstTool,'y1',r.snapshots[360]?.resources.tools,'y2',r.snapshots[720]?.resources.tools);
  }
 }
}
if(mode==='all'||mode==='wear'){
 out.sections.wear=[];
 for(const seed of seeds){
  for(const P of (quick?[5,30]:[5,10,20,30])){
   const r=runWearSlice(seed,P);out.sections.wear.push(r);
   console.error('wear',seed,P,'avgPop',r.avgPop,'wear',r.probe.totalWearPoints,'byJob',JSON.stringify(r.probe.wearByJob));
  }
 }
}
if(mode==='all'||mode==='farm'){
 out.sections.farm=[];
 for(const seed of seeds){
  for(const tools of [0,4]){
   const r=runFarmTiming(seed,tools);out.sections.farm.push(r);
   console.error('farm',seed,tools,'sow',r.sow.length,'harvest',r.farmDrops.length,'food',r.snapshot.resources.food);
  }
 }
}
if(mode==='all'||mode==='endpoint'){
 out.sections.endpoint=[];
 for(const seed of seeds){
  for(const [kind,craftSec] of [['handcraft',30],['handcraft',45],['handcraft',60],['pro',null]]){
   if(quick&&kind==='handcraft'&&craftSec!==30)continue;
   const r=runEndpoint(seed,kind,craftSec);out.sections.endpoint.push(r);
   console.error('endpoint',seed,kind,craftSec,'delivery',r.deliveryTimes,'work',r.counts?.work,'haul',r.counts?.haul);
  }
 }
}
out.model=computeModel(out);
fs.mkdirSync(path.dirname(OUT),{recursive:true});
fs.writeFileSync(OUT,JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify({out,summary:{native:out.sections.native?.map(r=>({seed:r.seed,variant:r.variant,craftSec:r.craftSec,firstTool:r.firstTool,firstFuel:r.first.firewood,y1:r.snapshots[360],y2:r.snapshots[720]?.resources,probe:r.probe})),wear:out.sections.wear?.map(r=>({seed:r.seed,P:r.targetP,avgPop:r.avgPop,wear:r.probe.totalWearPoints,toolsEq:round(r.probe.totalWearPoints/40,2),byJob:r.probe.wearByJob})),farm:out.sections.farm?.map(r=>({seed:r.seed,tools:r.toolsAtStart,sows:r.sow.length,harvests:r.farmDrops.length,grain:r.farmDrops.reduce((a,x)=>a+x.amount,0),lastSow:r.sow.at(-1)?.t,lastHarvest:r.farmDrops.at(-1)?.t,snapshot:r.snapshot.resources,counts:r.ledger?.[0]?.counts})),endpoint:out.sections.endpoint?.map(r=>({seed:r.seed,kind:r.kind,craftSec:r.craftSec,deliveryTimes:r.deliveryTimes,counts:r.counts,roles:r.roles,probe:r.probe}))}},null,2));
