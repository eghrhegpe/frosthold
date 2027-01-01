// Industry value probe (replacement for the withdrawn snapshot ROI study).
// No snapshot editing, no resource injection, no rules changed. Two modes:
//   node experiments/industry-value-probe.mjs --mode=model [--out=file.json]
//   node experiments/industry-value-probe.mjs --mode=live [--arms=base,placebo,processing,tools] [--seconds=720] [--seed=11] [--out=file.json]
// Live arms fork the same real new game (seed + initial state) and only differ by legal GameAPI actions.
// The probe verifies mechanism preconditions and material flows; it does NOT claim strategy ROI.
import fs from 'node:fs';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const r2=v=>Number.isFinite(v)?Math.round(v*100)/100:v;
const r1=v=>Number.isFinite(v)?Math.round(v*10)/10:v;
const sum=(o,k)=>Object.values(o).reduce((n,v)=>n+(Number(v)||0),0);

function parseArgs(argv){
  const out={};
  for(const a of argv){
    if(!a.startsWith('--'))continue;
    const i=a.indexOf('=');
    if(i<0)out[a.slice(2)]=true; else out[a.slice(2,i)]=a.slice(i+1);
  }
  return out;
}

const PLANS={
  base:[],
  // Same order of wood sink as tools/processing, but no production mechanism:
  // two granaries cost 40 wood and use construction labour while storage is not binding at 5 pop.
  placebo:[['granary',2]],
  processing:[['mill',1],['bakery',1]],
  tools:[['mine',1],['blacksmith',1]],
};

export function runArm({arm='base',seed=11,seconds=720,dt=10}={}){
  if(!(arm in PLANS))throw Error('unknown arm '+arm);
  const plan=PLANS[arm];
  const ledger=makeLaborLedger();
  const {api,sim}=bootGame(seed,{ledger});
  const o0=api.observe();
  const d0={...sim.deliveries};
  const t0=o0.time, endT=t0+seconds;
  const st={actions:[],rejects:0,clearing:0};
  const act=(a,meta)=>{
    const before=api.observe().time;
    const r=api.execute(a);
    if(!r.ok){st.rejects++;throw Error(`${arm} action rejected @${before.toFixed(1)} ${JSON.stringify(a)}: ${r.code} ${r.error}`);}
    st.actions.push({t:r2(before),...meta});
    return r;
  };
  let lastMinute=-1;
  const samples=[];
  while(true){
    const o=api.observe();
    const t=o.time;
    if(t>=endT-1e-6)break;
    const wood=Number(o.resources.wood)||0, stone=Number(o.resources.stone)||0;
    const done=ty=>o.buildings.filter(b=>b.type===ty&&b.complete).length;
    const pending=ty=>o.buildings.filter(b=>b.type===ty&&!b.complete).length;
    let acted=false;
    for(const [ty,want] of plan){
      if(!want||done(ty)+pending(ty)>=want)continue;
      const def=sim.buildingDefs[ty]; if(!def)throw Error('unknown building '+ty);
      const needWood=def.cost?.wood||0, needStone=def.cost?.stone||0;
      const queued=o.clearing.filter(q=>q.kind==='quarry').length;
      // Stone is obtained only through legal clearCells(quarry); keep at most 2 jobs in flight.
      if(stone+queued*5<needStone&&queued<2){
        const cs=api.clearingSites('quarry',1);
        if(cs.length){act({type:'clearCells',tool:'quarry',cells:[{x:cs[0].x,z:cs[0].z}]},{type:'clearCells',tool:'quarry'});st.clearing++;acted=true;break;}
      }
      if(wood+1e-6>=needWood&&stone+1e-6>=needStone){
        const d=api.legalActions().actions.find(a=>a.type==='build'&&a.building===ty&&a.allowed&&a.sites?.length);
        if(d){const [x,z,rot]=d.sites[0];act({type:'build',building:ty,x,z,rot:rot??0},{type:'build',building:ty});acted=true;break;}
      }
    }
    if(acted)continue;
    const rem=Math.round(Math.min(dt,endT-t)*20)/20;
    if(rem<=0)break;
    const ar=api.advance(rem); if(!ar.ok)throw Error('advance '+ar.error);
    const m=Math.floor((api.observe().time-t0)/60);
    if(m!==lastMinute&&(m%2===0)){
      lastMinute=m;
      const q=api.observe();
      samples.push({t:r2(q.time),food:r2(q.resources.food),grain:r2(q.resources.grain),flour:r2(q.resources.flour),bread:r2(q.resources.bread),wood:r2(q.resources.wood),stone:r2(q.resources.stone),firewood:r2(q.firewood.housingStock),tools:r2(q.resources.tools),ore:r2(q.resources.ore),coverage:q.tools.actualCoverage,mult:q.tools.actualMult,pop:q.population.count});
    }
  }
  const o=api.observe();
  const delivered={}; for(const k of new Set([...Object.keys(d0),...Object.keys(sim.deliveries)])){const v=round2((sim.deliveries[k]||0)-(d0[k]||0));if(v)delivered[k]=v;}
  const lr=ledger.result();
  const acc={work:0,walk:0,haul:0,wait:0,idle:0,other:0,popSeconds:0,readySeconds:0};
  const roleAcc={};
  for(const p of lr.periods){
    for(const k of ['work','walk','haul','wait','idle','other']){acc[k]+=p.counts[k]||0;}
    acc.popSeconds+=p.populationSeconds; acc.readySeconds+=p.readySeconds;
    for(const [role,v] of Object.entries(p.byRole)){
      const cur=roleAcc[role]??(roleAcc[role]={work:0,walk:0,haul:0,wait:0,idle:0,other:0});
      for(const k of Object.keys(cur))cur[k]+=v[k]||0;
    }
  }
  const pct=(v)=>r1(100*v/acc.popSeconds);
  const noTask=roleAcc['no-task']||{work:0,walk:0,haul:0,wait:0,idle:0,other:0};
  const onPostIdle=Object.entries(roleAcc).filter(([k])=>k!=='no-task').reduce((n,[,v])=>n+(v.idle||0),0);
  const onPostWait=Object.entries(roleAcc).filter(([k])=>k!=='no-task').reduce((n,[,v])=>n+(v.wait||0),0);
  const labor={
    popSeconds:r2(acc.popSeconds), readySeconds:r2(acc.readySeconds),
    workPct:pct(acc.work), walkPct:pct(acc.walk), haulPct:pct(acc.haul),
    waitPct:pct(acc.wait), idlePct:pct(acc.idle), otherPct:pct(acc.other),
    noTaskIdlePct:pct(noTask.idle), onPostIdlePct:pct(onPostIdle), onPostWaitPct:pct(onPostWait),
    roles:Object.fromEntries(Object.entries(roleAcc).filter(([,v])=>v.work||v.walk||v.haul||v.idle||v.wait).map(([k,v])=>[k,{workPct:pct(v.work),walkPct:pct(v.walk),haulPct:pct(v.haul),idlePct:pct(v.idle),waitPct:pct(v.wait)}])),
  };
  const events={}; for(const p of lr.periods)for(const [k,v] of Object.entries(p.eventCounts))events[k]=(events[k]||0)+v;
  const initialLabor={planned:o0.labor.planned,assigned:o0.labor.assigned,ready:o0.labor.ready,total:o0.labor.total,openJobs:o0.labor.buildingsWithOpenJobs.length};
  const finalObs=o;
  return {
    meta:{arm,seed,seconds,dt,startTime:r2(t0),endTime:r2(o.time),note:'fresh real game; arms differ only by legal GameAPI actions'},
    plan,actions:st.actions,clearingQueued:st.clearing,rejects:st.rejects,
    initial:{labor:initialLabor,food:r2(o0.resources.food),grain:r2(o0.resources.grain),wood:r2(o0.resources.wood),stone:r2(o0.resources.stone),firewood:r2(o0.firewood.housingStock),tools:r2(o0.resources.tools),pop:o0.population.count,cap:o0.population.cap},
    final:{pop:o.population.count,cap:o.population.cap,health:o.population.health,happiness:o.population.happiness,food:r2(o.resources.food),grain:r2(o.resources.grain),flour:r2(o.resources.flour),bread:r2(o.resources.bread),wood:r2(o.resources.wood),stone:r2(o.resources.stone),firewood:r2(o.firewood.housingStock),ore:r2(o.resources.ore),tools:r2(o.resources.tools),toolCoverage:o.tools.actualCoverage,toolMult:o.tools.actualMult,toolPosts:o.tools.posts,storageUsed:r2(o.storage.used),storageCap:r2(o.storage.cap),roadsBuilt:o.roads.built,labor:o.labor},
    delivered,
    minFood:r2(Math.min(...lr.periods.map(p=>p.minFood))),minHealth:r1(Math.min(...lr.periods.map(p=>p.minHealth))),events,labor,samples,buildings:o.buildings.reduce((m,b)=>{m[b.type]=(m[b.type]||0)+1;return m;},{}),
    finalSnapshot:api.snapshot().raw,
  };
}
function round2(v){return Math.round(v*100)/100;}

export function model(){
  const {api,sim}=bootGame(11,{});
  const o=api.observe(), fc=sim.p2.farmCalendar, defs=sim.buildingDefs;
  const yearSec=fc.seasonLength*4;
  const annual=o.needs.annualFoodDemand/o.population.count;
  const baseWork=fc.baseSec;
  const crop=sim.cropDefinitions.barley;
  const mill=defs.mill.recipe, bakery=defs.bakery.recipe, smith=defs.blacksmith.recipe, wc=defs.woodcutter.recipe;
  const millCycle=Number(sim.p2.jobs.mill.cycle);
  const bakeryCycle=baseWork; // bakery has no custom cycle: stepVillagers uses p2.workInterval
  const toolLow=Number(sim.P2_NO_TOOL_MULT??0.65), wearLimit=Number(sim.P2_TOOL_WEAR_LIMIT??40);
  const footprint=t=>{const d=defs[t];return d?d.w*d.d:0;};
  const plotsBase=Math.ceil(o.population.count*annual/crop.yield);
  // One mill batch: mill.inputs.grain grain -> mill.outputs.flour flour; that flour feeds
  // (flour / bakery.inputs.flour) bakery batches -> bread and firewood; firewood needs woodcutter batches.
  const flourPerMillBatch=mill.outputs.flour;
  const bakeryBatchesPerMillBatch=flourPerMillBatch/bakery.inputs.flour;
  const convert=mill.inputs.grain;
  const breadFromConvert=bakeryBatchesPerMillBatch*bakery.outputs.bread;
  const grainToBreadRatio=breadFromConvert/convert;
  const firewoodNeed=bakeryBatchesPerMillBatch*bakery.inputs.firewood;
  const woodcutterBatches=firewoodNeed/wc.outputs.firewood;
  const woodForFirewood=woodcutterBatches*wc.inputs.wood;
  const laborPerConvert=millCycle+bakeryBatchesPerMillBatch*bakeryCycle+woodcutterBatches*baseWork;
  const millRate=mill.outputs.flour/millCycle;
  const bakeryGrainUseRate=(mill.inputs.grain/mill.outputs.flour)*(bakery.inputs.flour/bakeryCycle);
  const bakeryFeedPerYear=bakery.outputs.bread/bakeryCycle*yearSec;
  const millFeedPerYear=millRate*yearSec;
  const perPersonProcPlots=annual/(crop.yield*grainToBreadRatio);
  const landBasePerPerson=annual/crop.yield;
  const landProcPerPerson=perPersonProcPlots+footprint('bakery')*annual/bakeryFeedPerYear+footprint('mill')*(perPersonProcPlots*crop.yield)/millFeedPerYear;
  const scales=[5,20,50,100,200].map(pop=>{
    const need=pop*annual;
    const bPlots=Math.ceil(need/crop.yield);
    const pPlots=Math.ceil(need/(crop.yield*grainToBreadRatio));
    const bakeries=Math.ceil(need/bakeryFeedPerYear), mills=Math.ceil((pPlots*crop.yield)/millFeedPerYear);
    const share=pop/5; // scales are analytical multiples; footprints use current defs
    const harvestPostsNoTool=fc.farmLaborNeed(bPlots,fc.harvestWindow,toolLow,baseWork);
    const harvestPostsTool=fc.farmLaborNeed(bPlots,fc.harvestWindow,1,baseWork);
    return {pop,annualFood:r2(need),basePlots:bPlots,procPlots:pPlots,bakeries,mills,
      landBase:bPlots,landProc:pPlots+bakeries*footprint('bakery')+mills*footprint('mill'),
      landDeltaProc:pPlots+bakeries*footprint('bakery')+mills*footprint('mill')-bPlots,
      harvestPostsNoTool,harvestPostsTool,harvestPostSaving:harvestPostsNoTool-harvestPostsTool};
  });
  return {
    source:'runtime definitions from bootGame(11) — analytical, NOT simulation',
    constants:{yearSec,annualFoodPerPop:r2(annual),plotYield:crop.yield,baseWorkSec:baseWork,toolLow,toolWearLimit:wearLimit,harvestWindow:fc.harvestWindow,
      bakeryTargetFormula:'min(foodCap, max(48, ceil(pop*6)))',initialFoodCap:o.storage.cap,initialFood:r2(o.resources.food)},
    tools:{
      posts:o.tools.posts,initialStock:o.tools.stock,initialCoverage:o.tools.coverage,
      toolUsingJobs:['plot/farm','lumber','woodcutter','gather','mine','stonePit','hunter'],
      nonToolJobs:['blacksmith','mill','bakery','hall','tailor','school','market','tradingPost'],
      perPlotYearSavedSec:r2(2*(baseWork/toolLow-baseWork)),
      wearPerPlotYear:1,replacementLaborSecPerTool:r2((smith.inputs.ore/(defs.mine.recipe.outputs.ore))*baseWork+baseWork),
      replacementWoodPerTool:smith.inputs.wood,
      trigger:'tools change work speed only, not yield; value appears only when tool-using work or a seasonal window is binding (or when saved labour is put to other output)'
    },
    processing:{
      millCycleSec:millCycle,bakeryCycleSec:bakeryCycle,
      conversion:{grain:mill.inputs.grain,flour:mill.outputs.flour,bread:breadFromConvert,firewood:firewoodNeed,wood:woodForFirewood,laborSec:r2(laborPerConvert),edibleDelta:breadFromConvert-convert},
      grainToBreadRatio:r2(grainToBreadRatio),millToBakeryCapacityRatio:r2(millRate/bakeryGrainUseRate),
      perPersonLand:{base:r2(landBasePerPerson),processing:r2(landProcPerPerson),delta:r2(landProcPerPerson-landBasePerPerson)},
      extraLandPer180Food:r2((180/(crop.yield*grainToBreadRatio)+footprint('bakery')*180/bakeryFeedPerYear+footprint('mill')*(180/grainToBreadRatio)/millFeedPerYear)-180/crop.yield),
      gate:'bakery only works when ready grain (grain+bread) is below bakeryTarget and firewood stays above winter reserve; at full stock it idles',
      trigger:'payoff requires a food deficit/stock below target, available grain above safety reserve, fuel surplus, and labour that cannot produce more direct grain/meat; it does not reduce land per fed person'
    },
    housing:{
      woodHouse:{footprint:footprint('house'),beds:defs.house.beds,bedsPerTile:r2(defs.house.beds/footprint('house'))},
      stoneHouse:{footprint:footprint('stoneHouse'),beds:defs.stoneHouse.beds,bedsPerTile:r2(defs.stoneHouse.beds/footprint('stoneHouse')),cost:defs.stoneHouse.cost},
      trigger:'density gain needs stone supply and new residents; beds alone without matching food/jobs/storage cause a shortage, not a benefit'
    },
    roads:{travelCostRoad:0.82,travelCostNormal:1,costPerFreshTile:2,trigger:'value only on actual repeated routes that cross the new tiles; an unused road costs wood and land with no effect'},
    storage:{initialCap:o.storage.cap,initialUsed:r2(o.storage.used),granaryCost:defs.granary.cost,trigger:'only when stock/harvest approaches capacity; unused capacity has no production effect'},
    scales,
  };
}

if(process.argv[1]&&process.argv[1].endsWith('industry-value-probe.mjs')){
  const args=parseArgs(process.argv.slice(2));
  const mode=args.mode||'model';
  if(mode==='model'){
    const out=model();
    const json=JSON.stringify(out,null,2)+'\n';
    if(args.out)fs.writeFileSync(args.out,json); else console.log(json);
    console.log('MODEL_OK',JSON.stringify({scales:out.scales.map(s=>({pop:s.pop,basePlots:s.basePlots,procPlots:s.procPlots,landDeltaProc:s.landDeltaProc,postsNoTool:s.harvestPostsNoTool,postsTool:s.harvestPostsTool}))}));
  }else if(mode==='live'){
    const arms=(args.arms||'base,placebo,processing,tools').split(',').filter(Boolean);
    const seeds=(args.seed||'11,37').split(',').map(Number).filter(Number.isFinite);
    const seconds=Number(args.seconds||720);
    const results=[];
    for(const seed of seeds)for(const arm of arms){
      const r=runArm({arm,seed,seconds});
      delete r.finalSnapshot;
      results.push(r);
      console.log('ARM',JSON.stringify({seed,arm,seconds,food:r.final.food,grain:r.final.grain,flour:r.final.flour,bread:r.final.bread,wood:r.final.wood,stone:r.final.stone,firewood:r.final.firewood,tools:r.final.tools,coverage:r.final.toolCoverage,rawGrain:r.delivered.rawGrain||0,noTaskIdlePct:r.labor.noTaskIdlePct,onPostIdlePct:r.labor.onPostIdlePct,events:r.events}));
    }
    if(args.out)fs.writeFileSync(args.out,JSON.stringify(results,null,2)+'\n');
  }else{
    console.log('Usage: --mode=model [--out=f] | --mode=live [--arms=base,placebo,processing,tools] [--seed=11,37] [--seconds=720] [--out=f]');
  }
}
