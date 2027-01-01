// Route B: industry investment return experiment (GameAPI-only; no state injection).
// Usage: node experiments/industry-investment-roi.mjs --mode=run --raw=<native save> --strategy=base|tools|processing|storageRoads|full|stoneHousing|all --seconds=720
//        node experiments/industry-investment-roi.mjs --mode=analysis
// See docs/industry-investment-roi.md for the measured snapshot pipeline.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {runPolicy, grow, stabilize} from './industry-roi-policy.mjs';

const round=(v,d=2)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
export function runStrategy({raw,seed=11,strategy='base',seconds=720,dt=10,verbose=false}){
  const ledger=makeLaborLedger();
  const {api,sim}=bootGame(seed,{nativeRaw:raw,ledger});
  const flags={tools:false,processing:false,storage:false,roads:false,stoneHousing:false,
    ...({base:{},tools:{tools:true},processing:{processing:true},storageRoads:{storage:true,roads:true},stoneHousing:{stoneHousing:true},full:{tools:true,processing:true,storage:true,roads:true},all:{tools:true,processing:true,storage:true,roads:true,stoneHousing:true}}[strategy]||{})};
  const st={actions:0,rejects:0,builds:{},spent:{wood:0,stone:0},upgrades:0,roads:0,roadTiles:0,roadPlans:0,clearingQueued:0,rejectLog:[]};
  const cooldown={}; const canAct=(tag,t)=>t>=(cooldown[tag]??-1e9); const cool=(tag,t,sec=20)=>{cooldown[tag]=t+sec};
  const o0=api.observe();
  const d0={...sim.deliveries};
  const initPop=o0.population.count, t0=o0.time;
  const endT=t0+seconds;
  function act(a,tag){
    const r=api.execute(a); st.actions++;
    if(!r.ok){st.rejects++;st.rejectLog.push({t:round(t,1),tag,code:r.code,error:r.error});cool(tag,t,15);if(verbose)console.log('x',round(t,1),tag,r.error);return null;}
    return r;
  }
  function noteBuild(type){const c=sim.buildingDefs[type]?.cost||{};st.spent.wood+=c.wood||0;st.spent.stone+=c.stone||0;st.builds[type]=(st.builds[type]||0)+1;}
  function clearRock(t){const cs=api.clearingSites('quarry',1);if(!cs.length){cool('quarry',t,60);return false;}
    const r=act({type:'clearCells',tool:'quarry',cells:[{x:cs[0].x,z:cs[0].z}]},'quarry'); if(r){st.clearingQueued++;return true;} return false;}
  while(true){
    const o=api.observe(); const t=o.time;
    if(t>=endT-1e-6)break;
    const wood=o.resources.wood, stone=o.resources.stone, food=o.resources.food;
    const cnt=type=>o.buildings.filter(b=>b.type===type);
    const done=type=>cnt(type).filter(b=>b.complete&&b.active!==false);
    const pending=type=>cnt(type).filter(b=>!b.complete);
    const pendingNonPlot=o.buildings.filter(b=>!b.complete&&b.type!=='plot').length;
    const la=api.legalActions(); const desc=la.actions;
    const bdesc=type=>desc.find(a=>a.type==='build'&&a.building===type);
    const clearAllowed=desc.find(a=>a.type==='clearCells'&&a.tool==='quarry')?.allowed;
    const tryBuild=(type,tag=type)=>{const d=bdesc(type); if(!d?.allowed||!d.sites?.length)return null; const [x,z,rot]=d.sites[0]; const r=act({type:'build',building:type,x,z,rot:rot??0},tag); if(r){noteBuild(type);return r;} return null;};
    const needStone=()=>{let n=0;if(flags.tools){if(done('mine').length+pending('mine').length===0)n+=10;if(done('blacksmith').length+pending('blacksmith').length===0)n+=10;}if(flags.processing){if(done('mill').length+pending('mill').length===0)n+=8;if(done('bakery').length+pending('bakery').length===0)n+=12;}return n;};
    // keep at most 4 non-plot builds in flight
    if(pendingNonPlot<4){
      // stone acquisition for strategy buildings (one at a time sequential-ish)
      let doing=false;
      if(clearAllowed&&canAct('quarry',t)){
        let q=o.clearing.filter(q=>q.kind==='quarry').length;
        let wantQ=false;
        if(flags.tools||flags.processing){const ns=needStone(); if(stone+q*5<ns&&q<2)wantQ=true;}
        if(flags.stoneHousing){
          // need stone for upgrades; build pit first then quarry as needed
          const stoneUpNeed=(done('house').length-done('house').filter(h=>h.variant==='stone').length)*20;
          const pitJobs=pending('stonePit').length+done('stonePit').length;
          if(stone<20||o.clearing.filter(q=>q.kind==='quarry').length===0){
            if(pitJobs===0&&wood>=25){ if(tryBuild('stonePit')){doing=true;} }
            if(!doing&&stone+q*5<20&&q<2)wantQ=true;
          }
        }
        if(!doing&&wantQ&&clearRock(t))doing=true;
      }
      if(!doing&&flags.tools){
        if(done('mine').length+pending('mine').length===0&&stone>=10&&wood>=20){if(tryBuild('mine'))doing=true;}
        if(!doing&&done('mine').length>=1&&done('blacksmith').length+pending('blacksmith').length===0&&stone>=10&&wood>=25){if(tryBuild('blacksmith'))doing=true;}
      }
      if(!doing&&flags.processing){
        if(done('mill').length+pending('mill').length===0&&stone>=8&&wood>=20){if(tryBuild('mill'))doing=true;}
        if(!doing&&done('mill').length>=1&&done('bakery').length+pending('bakery').length===0&&stone>=12&&wood>=30){if(tryBuild('bakery'))doing=true;}
      }
      if(!doing&&flags.stoneHousing){
        const woodHouses=done('house').filter(h=>h.variant!=='stone'&&h.upgradeProgress==null);
        if(woodHouses.length&&stone>=20){const r=act({type:'upgradeHouse',buildingId:woodHouses[0].id},'upgrade'); if(r){st.upgrades++;st.spent.stone+=20;st.builds['house:stone']=(st.builds['house:stone']||0)+1;doing=true;}}
      }
      if(!doing&&flags.roads&&wood>=8&&st.roadPlans<4){
        // plan road between two road-network-adjacent free tiles near house cluster & fields, unique pairs
        const pairs=[[[2,0],[6,0]],[[2,0],[2,2]],[[2,0],[10,1]],[[2,0],[6,3]],[[2,0],[10,4]],[[2,0],[9,6]],[[2,0],[6,6]]];
        for(const [a,b] of pairs){
          const key=a+'-'+b; if(st._rp?.includes(key))continue; const q=api.roadPath({x:a[0],z:a[1]},{x:b[0],z:b[1]});
          if(q.ok&&q.fresh.length&&q.wood<=wood){const r=act({type:'planRoad',from:{x:a[0],z:a[1]},to:{x:b[0],z:b[1]}},'road'); if(r){st._rp=(st._rp||[]).concat(key);st.roadPlans=(st.roadPlans||0)+1;st.roadTiles+=q.fresh.length;st.spent.wood+=q.wood;doing=true;break;} }
          else (st._rp=st._rp||[]).push(key);
        }
      }
      if(!doing&&flags.storage){
        const wantGran=Math.max(2,Math.ceil((o.population.count*8.01*1.05-270)/120)); if(done('granary').length+pending('granary').length<wantGran&&wood>=20){if(tryBuild('granary'))doing=true;}
      }
      if(doing)continue;
    }
    let rem=Math.min(dt,endT-t); rem=Math.round(rem*20)/20; if(rem<=0)break;
    const ar=api.advance(rem); if(!ar.ok)throw Error('advance '+ar.error);
  }
  const o=api.observe();
  const d1={...sim.deliveries};
  const deltaD={}; for(const k of new Set([...Object.keys(d0),...Object.keys(d1)]))deltaD[k]=round((d1[k]||0)-(d0[k]||0),2);
  const lr=ledger.result();
  const sum={work:0,walk:0,haul:0,wait:0,idle:0,other:0,popSeconds:0,readySeconds:0,byRole:{},heatBurn:0,fuelShort:0,toolWearLoss:0};
  let minFood=Infinity,minHealth=Infinity,minPop=Infinity,eventCounts={},consumedFood=0;
  for(const p of lr.periods){
    for(const [k,v] of Object.entries(p.consumed||{}))consumedFood+=Number(v)||0;
    for(const k of ['work','walk','haul','wait','idle','other'])sum[k]+=p.counts[k]||0;
    sum.popSeconds+=p.populationSeconds;sum.readySeconds+=p.readySeconds;sum.heatBurn+=p.heatBurn||0;sum.fuelShort+=p.heatShortfallSeconds||0;sum.toolWearLoss+=p.toolWearLoss||0;
    for(const [r,v] of Object.entries(p.byRole)){const cur=sum.byRole[r]??(sum.byRole[r]={work:0,walk:0,haul:0,wait:0,idle:0,other:0});for(const k of Object.keys(cur))cur[k]+=v[k]||0;}
    minFood=Math.min(minFood,p.minFood);minHealth=Math.min(minHealth,p.minHealth);minPop=Math.min(minPop,p.minPopulation);
    for(const [e,n] of Object.entries(p.eventCounts))eventCounts[e]=(eventCounts[e]||0)+n;
  }
  const land={}; for(const tile of sim.grid){land[tile.type]=(land[tile.type]||0)+1;}
  let footprint=0; const fpTypes={};
  for(const b of sim.buildings){if(b.removed)continue; const cells=sim.footprintCells(b.type,b.x,b.z,b.rot||0); const n=cells.length; footprint+=n; fpTypes[b.type]=(fpTypes[b.type]||0)+n;}
  const roadBuilt=o.roads.built;
  const usable=sim.grid.length-land.water;
  const occupied=footprint+roadBuilt;
  return {meta:{strategy,seconds,dt,seed},initial:{t:round(t0,1),pop:initPop,food:round(o0.resources.food),wood:round(o0.resources.wood),stone:round(o0.resources.stone),tools:round(o0.resources.tools),firewood:round(o0.firewood.housingStock)},
    final:{t:round(o.time,1),pop:o.population.count,cap:o.population.cap,health:round(o.population.health,1),happiness:round(o.population.happiness,1),food:round(o.resources.food),grain:round(o.resources.grain),flour:round(o.resources.flour),bread:round(o.resources.bread??0),wood:round(o.resources.wood),stone:round(o.resources.stone),ore:round(o.resources.ore),tools:round(o.resources.tools),firewood:round(o.firewood.housingStock),storageCap:o.storage.cap,storageUsed:round(o.storage.used),toolCoverage:round(o.tools.coverage,3),toolMult:round(o.tools.mult,3),roadsBuilt:roadBuilt},
    state:{...st,rejectLog:st.rejectLog.slice(0,20)},delivered:deltaD,minFood:round(minFood,2),minHealth:round(minHealth,1),minPop,eventCounts,
    labor:{popSeconds:round(sum.popSeconds,1),workPct:round(100*sum.work/sum.popSeconds,1),walkPct:round(100*sum.walk/sum.popSeconds,1),haulPct:round(100*sum.haul/sum.popSeconds,1),idlePct:round(100*sum.idle/sum.popSeconds,1),waitPct:round(100*sum.wait/sum.popSeconds,1),consumedFood:round(consumedFood,2),byRoleTop:Object.entries(sum.byRole).map(([k,v])=>({role:k,workPct:round(100*v.work/sum.popSeconds,2),walkPct:round(100*v.walk/sum.popSeconds,2),haulPct:round(100*v.haul/sum.popSeconds,2),waitPct:round(100*v.wait/sum.popSeconds,2),idlePct:round(100*v.idle/sum.popSeconds,2)})).sort((a,b)=>(b.workPct+b.walkPct+b.haulPct)-(a.workPct+a.walkPct+a.haulPct)).slice(0,12),heatBurn:round(sum.heatBurn,2),fuelShortSeconds:round(sum.fuelShort,1),toolWearLoss:sum.toolWearLoss},
    land:{usable,buildingFootprint:footprint,roadsBuilt:roadBuilt,occupied,totalUtilizationPct:round(100*occupied/usable,1),footprintByType:fpTypes,unusedPct:round(100*(usable-occupied)/usable,1)},
    buildings:o.buildings.reduce((m,b)=>{m[b.type]=(m[b.type]||0)+1;return m;},{}),
    finalObs:o
  };
}

function parseArgs(argv){const o={};for(const a of argv){if(a.startsWith('--')){const i=a.indexOf('=');if(i>0)o[a.slice(2,i)]=a.slice(i+1);else o[a.slice(2)]=true;}}return o;}

// Direct runtime-definition analysis (no simulation, read-only runtime constants).
export function analytical(){
 const {sim}=bootGame(11,{});
 const defs=sim.buildingDefs, crop=sim.cropDefinitions.barley;
 const cost=t=>({...defs[t].cost||{}}), size=t=>sim.footprintCells(t,5,10,0).length;
 const usable=sim.grid.filter(t=>t.type!=='water').length;
 const fmt=(x,d=2)=>Number(x.toFixed(d));
 const annual=8.01, yieldPerPlot=crop.yield, toolLow=0.65, wearLimit=40;
 const hallBeds=5, houseBeds=3, stoneHouseBeds=5; // beds confirmed by observe(): hall=5, wood house=3, upgraded stone house=5
 const bakeryBreadPerWorkerYear=3*(360/6); // 3 bread per 6s cycle =180/year
 const millFlourPerWorkerYear=6*(360/5); // 6 grain ->6 flour per5s =432/year
 const toolSavingPerTool=wearLimit*(6/toolLow-6); // 40 uses from zero-tool interval9.23s to full-tool6s
 const toolDirectLabor=2*6+6; // 2 ore at6s +1 smith cycle6s per tool (full tool coverage, ignores hauling/wear)
 const perPerson=[];
 for(const pop of [20,50,100,200]){
   const grainNeed=pop*annual;
   const plotsBase=Math.ceil(grainNeed/yieldPerPlot);
   const plotsProc=Math.ceil(grainNeed/1.5/yieldPerPlot);
   const bakeries=Math.ceil(grainNeed/bakeryBreadPerWorkerYear);
   const mills=Math.ceil((grainNeed/1.5)/millFlourPerWorkerYear);
   const granaries=Math.max(0,Math.ceil((pop*annual*1.05-270)/120));
   const woodHouses=Math.max(0,Math.ceil((pop-hallBeds)/houseBeds));
   const stoneHouses=Math.max(0,Math.ceil((pop-hallBeds)/stoneHouseBeds));
   const pitStone=60, pitLand=size('stonePit');
   const pits=Math.ceil(stoneHouses*20/pitStone);
   const fixed=size('hall')+size('lumber')+size('woodcutter')+size('gather');
   const roads=24;
   const landWood=fixed+plotsBase+woodHouses*size('house')+granaries*size('granary')+roads;
   const landProc=fixed+plotsProc+woodHouses*size('house')+granaries*size('granary')+bakeries*size('bakery')+mills*size('mill')+roads;
   const landStone=fixed+plotsBase+stoneHouses*size('house')+pits*pitLand+granaries*size('granary')+roads;
   const landStoneProc=fixed+plotsProc+stoneHouses*size('house')+pits*pitLand+granaries*size('granary')+bakeries*size('bakery')+mills*size('mill')+roads;
   const landStoneNoPit=fixed+plotsBase+stoneHouses*size('house')+granaries*size('granary')+roads;
   perPerson.push({pop,plotsBase,plotsProc,woodHouses,stoneHouses,pits,granaries,bakeries,mills,landWood,landProc,landStone,landStoneNoPit,landStoneProc,feasibleWood:landWood<=usable,feasibleProc:landProc<=usable,feasibleStone:landStone<=usable,feasibleStoneProc:landStoneProc<=usable});
 }
 const processingExtraPer180=20+size('bakery')+(120/millFlourPerWorkerYear)*size('mill')-30; // 180 food:30 base plots vs20 plots+1 bakery+mill share
 return {source:{yieldPerPlot,annualFoodPerPop:annual,toolLow,toolWearLimit:wearLimit,bakeryBreadPerWorkerYear,millFlourPerWorkerYear,buildingSizes:Object.fromEntries(['plot','house','stoneHouse','hall','lumber','woodcutter','gather','granary','barn','mill','bakery','mine','blacksmith','stonePit'].map(t=>[t,defs[t]?size(t):null])),costs:Object.fromEntries(['house','stoneHouse','stonePit','granary','mill','bakery','mine','blacksmith'].map(t=>[t,defs[t]?cost(t):null]))},
  usableLand:usable,
  metrics:{toolSavingPerToolSec:fmt(toolSavingPerTool),toolDirectLaborSec:toolDirectLabor,toolNetMaxSavingSecPerTool:fmt(toolSavingPerTool-toolDirectLabor),processingExtraLandPer180Food:fmt(processingExtraPer180),processingLandPerPersonBase:fmt(annual/yieldPerPlot),processingLandPerPersonProc:fmt(annual/(yieldPerPlot*1.5)+size('bakery')*annual/bakeryBreadPerWorkerYear+size('mill')*annual/(1.5*millFlourPerWorkerYear)),stonePitLaborPerStoneFullTool:12,stonePitLaborPerPit:720,roadSpeedFactor:1.35},
  perPerson};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=parseArgs(process.argv.slice(2));
 if(args.mode==='analysis'){
  const a=analytical(); console.log(JSON.stringify(a,null,2));
  if(args.out)fs.writeFileSync(args.out,JSON.stringify(a,null,2)+'\n');
 }else if(args.mode==='run'){
  const raw=fs.readFileSync(args.raw,'utf8');
  const strategies=(args.strategy||'base').split(',');
  const out=[];
  for(const strategy of strategies){
   const r=runStrategy({raw,seed:Number(args.seed||11),strategy,seconds:Number(args.seconds||360),verbose:!!args.verbose});
   delete r.finalObs; out.push(r);
   console.log(JSON.stringify({scale:args.scale||null,strategy,result:{final:r.final,state:r.state,delivered:r.delivered,minFood:r.minFood,minHealth:r.minHealth,minPop:r.minPop,eventCounts:r.eventCounts,labor:r.labor,land:r.land,buildings:r.buildings}}));
  }
  if(args.out)fs.writeFileSync(args.out,JSON.stringify(out,null,2)+'\n');
 }else if(args.mode==='prepare'){
  const scale=Number(args.scale||20), dir=args.dir||'/tmp/industry-roi';
  fs.mkdirSync(dir,{recursive:true});
  if(scale===20){
   const r=runPolicy({seed:11,targetPop:20,strategy:'base',horizonYears:8,evalSeconds:20});
   fs.writeFileSync(path.join(dir,'snapshot-20.json'),r.reachSnap);
   console.log(JSON.stringify({scale:20,firstReach:r.firstReach,final:r.final}));
  }else if(scale===50){
   const raw20=fs.readFileSync(path.join(dir,'snapshot-20.json'),'utf8');
   const g=grow({raw:raw20,seed:11,targetPop:50,maxYears:10,plotFactor:1.12});
   if(!g.reachSnap)throw Error('failed to reach 50');
   fs.writeFileSync(path.join(dir,'snapshot-50-unstable.json'),g.reachSnap);
   const s=stabilize({raw:g.reachSnap,seed:11,targetPop:50,seconds:720,plotFactor:1.35});
   fs.writeFileSync(path.join(dir,'snapshot-50.json'),s.snap);
   console.log(JSON.stringify({scale:50,firstReach:g.firstReach,stabilized:{minFood:s.minFood,minHealth:s.minHealth,final:s.final}}));
  }else if(scale===100){
   const raw50=fs.readFileSync(path.join(dir,'snapshot-50.json'),'utf8');
   const g=grow({raw:raw50,seed:11,targetPop:100,maxYears:8,plotFactor:1.35});
   if(!g.reachSnap)throw Error('failed to reach 100');
   fs.writeFileSync(path.join(dir,'snapshot-100.json'),g.reachSnap);
   console.log(JSON.stringify({scale:100,firstReach:g.firstReach,final:g.final}));
  }
 }else{
  console.log('Usage: --mode=analysis | --mode=prepare --scale=20|50|100 --dir=/tmp/industry-roi | --mode=run --raw=<snapshot.json> --strategy=base,tools,... --seconds=720 --scale=20 --out=result.json');
 }
}
