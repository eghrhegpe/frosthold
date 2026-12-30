// R10-B headless economic-scale harness.
// It only imports the read-only balance simulator and mutates the in-memory VM state.
// No src/ file, default value, save file, or production branch is changed.
import {boot} from '../balance/sim.mjs';

const DT=.05;
const YEAR_SECONDS=360;
const STEPS_PER_YEAR=Math.round(YEAR_SECONDS/DT);
const DEPOT={x:1.8,z:1.8};
const FIELD_CENTER={x:-3,z:2};

const sum=a=>a.reduce((x,y)=>x+y,0);
const mean=a=>a.length?sum(a)/a.length:0;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

function anchorCells(s,type){
  const out=[];
  for(const t of s.grid){
    const x=t.wx+.5,z=t.wz+.5;
    if(s.canPlace(type,x,z,0)) out.push({x,z,t});
  }
  return out;
}
function usableFootprint(s,type,x,z){
  return s.footprintCells(type,x,z,0).every(t=>t&&(t.type==='grass'||t.type==='forest'));
}
function placeAt(s,type,x,z){
  if(!s.canPlace(type,x,z,0)) throw new Error(`cannot place ${type} at ${x},${z}`);
  s.seedBuild(type,x,z);
}
function placeCount(s,type,count,{sort='depot',center=DEPOT,requireUsable=true}={}){
  let placed=0;
  const candidates=anchorCells(s,type).filter(({x,z})=>!requireUsable||usableFootprint(s,type,x,z));
  candidates.sort((a,b)=>{
    const da=Math.hypot(a.x-center.x,a.z-center.z), db=Math.hypot(b.x-center.x,b.z-center.z);
    return da-db||a.x-b.x||a.z-b.z;
  });
  for(const {x,z} of candidates){
    if(placed>=count) break;
    if(!s.canPlace(type,x,z,0)||(requireUsable&&!usableFootprint(s,type,x,z))) continue;
    placeAt(s,type,x,z);
    placed++;
  }
  return placed;
}
function placeFields(s,target){
  const existing=s.buildings.filter(b=>b.type==='plot');
  let placed=existing.length, guard=0;
  const isAdjacent=(x,z)=>s.buildings.some(b=>b.type==='plot'&&Math.abs(b.x-x)+Math.abs(b.z-z)===1);
  while(placed<target && guard++<20000){
    const candidates=anchorCells(s,'plot').filter(({x,z,t})=>t.type==='grass'||t.type==='forest');
    let next=candidates.filter(({x,z})=>isAdjacent(x,z))
      .sort((a,b)=>Math.hypot(a.x-FIELD_CENTER.x,a.z-FIELD_CENTER.z)-Math.hypot(b.x-FIELD_CENTER.x,b.z-FIELD_CENTER.z))[0];
    if(!next){
      // Fallback: a detached cluster. Recorded by fieldGroups; does not change crop yield.
      next=candidates.sort((a,b)=>Math.hypot(a.x-FIELD_CENTER.x,a.z-FIELD_CENTER.z)-Math.hypot(b.x-FIELD_CENTER.x,b.z-FIELD_CENTER.z))[0];
    }
    if(!next) break;
    placeAt(s,'plot',next.x,next.z);
    placed++;
  }
  return placed;
}
function fieldGroups(s){
  const heads=s.buildings.filter(b=>b.type==='plot'&&(!b.region||b.region[0]===b));
  return heads.map(b=>({plots:b.region?.length||1,jobs:Math.ceil((b.region?.length||1)/5),staffLimit:b.staffLimit}));
}
function inventory(s){
  const millGrain=sum(s.buildings.map(b=>b.millGrain||0));
  const rawLoose=sum(s.groundLots.filter(l=>l.kind==='rawGrain').map(l=>l.amount));
  const foodLoose=sum(s.groundLots.filter(l=>l.kind==='food'||l.kind==='hunter').map(l=>l.amount));
  const rawStore=s.totalGrain();
  return {
    food:s.resources.food, rawStore, millGrain, rawLoose, foodLoose,
    backlog:rawStore+millGrain+rawLoose+foodLoose,
    wood:s.resources.wood||0, firewood:s.resources.firewood||0, tools:s.resources.tools||0,
    ore:s.resources.ore||0, stone:s.resources.stone||0, health:s.resources.health, happiness:s.resources.happiness,
    pop:s.villagers.length
  };
}
function queues(s){
  let rawWaiting=0,rawTransit=0,foodWaiting=0,foodTransit=0,millIncoming=0;
  let waitingLots=0, activeHaulers=0;
  for(const l of s.groundLots){
    const amount=l.amount||0;
    if(l.kind==='rawGrain'){
      if(l.mill) millIncoming+=amount;
      else if(l.worker) rawTransit+=amount; else rawWaiting+=amount;
    }else if(l.kind==='food'||l.kind==='hunter'){
      if(l.worker) foodTransit+=amount; else foodWaiting+=amount;
    }
    if(!l.worker) waitingLots++;
  }
  for(const v of s.villagers) if(v.lot) activeHaulers++;
  return {rawWaiting,rawTransit,foodWaiting,foodTransit,millIncoming,waitingLots,activeHaulers};
}
function workerState(s,v){
  if(!s.readyWorker(v)) return 'arriving';
  if(v.state==='working'){
    const job=v.job?.type;
    if(job==='woodcutter'&&s.resources.wood<2&&v.wait>=s.p2.workInterval(v)) return 'woodWait';
    return 'work_'+job;
  }
  if(v.state==='return'||v.state==='toPickup'){
    const l=v.lot;
    return v.state+'_'+(l?.mill?'supply':l?.kind||'other');
  }
  return v.state;
}
function labourGroup(state){
  if(state.startsWith('work_')||state==='workingRock') return 'produce';
  if(state.startsWith('toPickup_')||state.startsWith('return_')||['toSupply','toSite'].includes(state)) return 'haul';
  if(['toWork','toRock','toBuild'].includes(state)) return 'walk';
  if(['building','clearingSite'].includes(state)) return 'build';
  if(['idle','woodWait','arriving'].includes(state)) return state;
  return 'other';
}
function cargoKey(v){
  if(v.carry) return v.carry;
  const l=v.lot;
  if(!l) return 'none';
  if(l.mill) return 'rawGrain_toMill';
  return l.kind||'other';
}
function annualObject(year){
  return {
    year, need:0,eaten:0,missing:0,meals:0,arrivals:0,exits:0,
    sown:0,harvested:0,frost:0,harvest:0,
    foodDrop:0,millFoodDrop:0,hallFoodDrop:0,gatherFoodDrop:0,
    millSupply:0, rawDelivered:0,foodDelivered:0,
    woodDelivered:0,firewoodDelivered:0,stoneDelivered:0,toolsDelivered:0,oreDelivered:0,
    empty:0,peakEmpty:0,noFuel:0,peopleSeconds:0,moveDistance:0,
    winterStartFood:null,winterStartFirewood:null,winterEndFood:null,
    minFood:Infinity,maxFood:-Infinity,minPop:Infinity,maxPop:-Infinity,minHealth:Infinity,
    samples:0,
    qRawWaiting:0,qRawTransit:0,qFoodWaiting:0,qFoodTransit:0,qMillIncoming:0,qWaitingLots:0,qActiveHaulers:0,
    maxRawWaiting:0,maxFoodWaiting:0,maxWaitingLots:0,maxActiveHaulers:0,
    labour:{},details:{},distanceByCargo:{}
  };
}
function setup(s,c){
  const n=c.n;
  const plots=Math.max(9,Math.round(c.plotsRatio*n));
  const startFood=Math.min(c.startFoodPerPop*n,1e9);
  const houseCount=Math.ceil((n-5)/3)+1;
  const fieldCenter=FIELD_CENTER;

  // 1) Farmland first: compact adjacency growth, with detached fallback recorded.
  const placedPlots=placeFields(s,plots);
  s.rebuildPlots();
  const groups=fieldGroups(s);
  if(c.farmStaff&&c.farmStaff!==1){
    for(const b of s.buildings){
      if(b.type==='plot'&&(!b.region||b.region[0]===b)){
        const base=Math.ceil((b.region?.length||1)/5);
        b.staffLimit=Math.max(base,Math.round(base*c.farmStaff));
      }
    }
  }

  // 2) Food logistics first. Large 2x2/3x3 footprints are reserved before housing
  // fragments the remaining land; this is a planned-layout scenario, not a claim
  // that real players can always place everything without clearing/construction.
  const preHarvestSec=210;
  const preHarvestFood=.018*preHarvestSec*n;
  const nominalHarvest=placedPlots*6;
  const atHarvest=Math.max(0,startFood-preHarvestFood)+nominalHarvest;
  const fullGranaries=Math.max(0,Math.ceil((atHarvest-270)/120));
  let storeCount=fullGranaries;
  if(c.storeMode==='low') storeCount=Math.max(0,fullGranaries-3);
  if(c.storeMode==='high') storeCount=fullGranaries+3;
  if(c.storeMode==='zero') storeCount=0;
  if(c.storageKind==='barn') storeCount=Math.ceil(fullGranaries*120/30);
  const storageCenter=c.layout==='central'?DEPOT:fieldCenter;
  const stores=placeCount(s,c.storageKind==='barn'?'barn':'granary',storeCount,{center:storageCenter});

  const baseMills=Math.max(1,Math.ceil(n/40));
  const millTarget=Math.max(1,Math.round(baseMills*c.millFactor));
  const millCenter=c.layout==='central'?DEPOT:fieldCenter;
  const mills=placeCount(s,'mill',millTarget,{center:millCenter});

  // 3) Housing ring around the field/hub. Forest is passable in the headless map;
  // real construction still clears trees and costs time/materials.
  const houses=placeCount(s,'house',houseCount,{center:fieldCenter});

  // 4) Fuel and basic extraction.
  let woodcutters=0,lumberCamps=0;
  if(c.fuel==='adequate'){
    woodcutters=placeCount(s,'woodcutter',Math.max(1,Math.ceil(n/40)),{center:DEPOT});
    lumberCamps=placeCount(s,'lumber',Math.max(1,Math.ceil(n/80)),{center:DEPOT});
  }

  // 5) Industrial stress path: stone/iron/tool chain.
  let stonePits=0,mines=0,blacksmiths=0;
  if(c.industry){
    stonePits=placeCount(s,'stonePit',2,{center:DEPOT});
    mines=placeCount(s,'mine',1,{center:DEPOT});
    blacksmiths=placeCount(s,'blacksmith',1,{center:DEPOT});
    s.resources.ore=100;
    s.resources.wood=Math.max(s.resources.wood,2000);
  }

  // 7) Optional full-road upper bound. Roads cannot be put on field/building cells.
  let roadCells=0;
  if(c.roads){
    for(const t of s.grid){
      if(!t.build&&t.type!=='water'&&t.type!=='rock'){ t.road=true; roadCells++; }
    }
  }

  // 8) Resources and population.
  if(c.fuel==='adequate'){
    s.resources.wood=Math.max(s.resources.wood,2000);
    s.resources.firewood=Math.max(s.resources.firewood,Math.ceil(6*n));
  }
  s.resources.tools=Math.max(30,s.p2.tools.posts());
  if(c.tools==='low') s.resources.tools=20;
  s.resources.toolWear=0;
  s.resources.autoFarm=true;
  s.raid=Infinity;
  s.pop=Infinity;
  while(s.villagers.length<n) s.spawnVillager();
  if(c.seed!=null) s.seed=c.seed;

  // 9) Initial edible reserve. The storage cap is real: unplaced food is not silently added.
  const foodBefore=s.resources.food;
  const foodAdded=s.p2.food.add('grain',startFood);
  return {
    plots:placedPlots,fieldGroups:groups,houses,woodcutters,lumberCamps,stonePits,mines,blacksmiths,
    stores,storageKind:c.storageKind,storeTarget:storeCount,fullGranaries,mills,millTarget,roadCells,
    foodRequested:startFood,foodAdded,foodBefore,foodCap:s.foodCap(),
    toolPosts:s.p2.tools.posts(),toolMult:s.p2.tools.mult(),
    popCap:s.popCap()
  };
}

export function runCase(c){
  const bootOpts=c.grind?{factor:'r10Grind'}:{};
  const s=boot(bootOpts);
  if(c.grind&&s.p2?.r10Grind){
    s.p2.r10Grind.setWorkers(c.handWorkers??3);
    if(c.handForce!=null)s.p2.r10Grind.force(c.handForce);
  }
  const setupInfo=setup(s,c);
  const start=inventory(s);
  const years=c.years??5;
  const annual=[];
  const events=[];
  let a=annualObject(1);
  let now=0, peakEmpty=0, emptyStreak=0, firstEmpty=null;
  const originalPush=s.groundLots.push.bind(s.groundLots);
  s.groundLots.push=function(lot){
    if(lot?.mill) a.millSupply+=(lot.amount||0);
    return originalPush(lot);
  };
  s.observe({
    sow(){a.sown++},
    frost(n){a.frost+=n},
    drop(v,b,kind,amount){
      if(kind==='rawGrain'){a.harvested++;a.harvest+=amount}
      if(kind==='food'||kind==='hunter'){
        a.foodDrop+=amount;
        if(b?.type==='mill') a.millFoodDrop+=amount;
        if(b?.type==='hall') a.hallFoodDrop+=amount;
        if(b?.type==='gather') a.gatherFoodDrop+=amount;
      }
    },
    consume(amt,n){
      if(amt<1){
        a.need+=amt;a.eaten+=n;a.missing+=Math.max(0,amt-n);a.meals++;
      }
    }
  });

  for(let y=1;y<=years;y++){
    a=annualObject(y);
    const oldDeliveries={...s.deliveries};
    const from=inventory(s);
    for(let i=1;i<=STEPS_PER_YEAR;i++){
      const nBefore=s.villagers.length;
      const before=s.villagers.map(v=>({x:v.x,z:v.z,state:workerState(s,v),cargo:cargoKey(v)}));
      for(const v of s.villagers){
        const st=workerState(s,v), g=labourGroup(st);
        a.labour[g]=(a.labour[g]||0)+DT;
        a.details[st]=(a.details[st]||0)+DT;
      }
      a.peopleSeconds+=nBefore*DT;
      s.stepWorld(DT);
      const nAfter=s.villagers.length;
      if(nAfter<nBefore){a.exits+=nBefore-nAfter;events.push({time:now,type:'exit',pop:nAfter})}
      if(nAfter>nBefore) a.arrivals+=nAfter-nBefore;
      for(let k=0;k<nAfter;k++){
        const v=s.villagers[k], b=before[k];
        if(b&&labourGroup(b.state)==='haul'){
          const d=Math.hypot(v.x-b.x,v.z-b.z);
          a.moveDistance+=d;
          const key=b.cargo||'other';
          a.distanceByCargo[key]=(a.distanceByCargo[key]||0)+d;
        }
      }
      now+=DT;
      const food=s.resources.food;
      a.minFood=Math.min(a.minFood,food);a.maxFood=Math.max(a.maxFood,food);
      a.minPop=Math.min(a.minPop,nAfter);a.maxPop=Math.max(a.maxPop,nAfter);
      a.minHealth=Math.min(a.minHealth,s.resources.health);
      if(food<=1e-8){
        a.empty+=DT;emptyStreak+=DT;peakEmpty=Math.max(peakEmpty,emptyStreak);
        if(firstEmpty===null) firstEmpty=now;
      }else emptyStreak=0;
      if(s.season===3&&s.resources.firewood<=1e-8) a.noFuel+=DT;
      if(s.season===3&&a.winterStartFood===null){
        a.winterStartFood=food;a.winterStartFirewood=s.resources.firewood;
      }
      if(i%Math.round(10/DT)===0){
        const q=queues(s);
        a.samples++;
        for(const k of ['rawWaiting','rawTransit','foodWaiting','foodTransit','millIncoming','waitingLots','activeHaulers']){
          a['q'+k[0].toUpperCase()+k.slice(1)]+=q[k];
        }
        a.maxRawWaiting=Math.max(a.maxRawWaiting,q.rawWaiting);
        a.maxFoodWaiting=Math.max(a.maxFoodWaiting,q.foodWaiting);
        a.maxWaitingLots=Math.max(a.maxWaitingLots,q.waitingLots);
        a.maxActiveHaulers=Math.max(a.maxActiveHaulers,q.activeHaulers);
      }
    }
    a.winterEndFood=s.resources.food;
    for(const k of ['food','rawGrain','wood','firewood','stone','tools','ore']){
      a[k+'Delivered']=(s.deliveries[k]||0)-(oldDeliveries[k]||0);
    }
    const end=inventory(s);
    a.end=end;
    a.startFood=from.food;
    a.avgPop=a.peopleSeconds/YEAR_SECONDS;
    a.missingPct=100*a.missing/Math.max(1,a.need);
    a.rawWaitingAvg=a.qRawWaiting/Math.max(1,a.samples);
    a.rawTransitAvg=a.qRawTransit/Math.max(1,a.samples);
    a.foodWaitingAvg=a.qFoodWaiting/Math.max(1,a.samples);
    a.foodTransitAvg=a.qFoodTransit/Math.max(1,a.samples);
    a.millIncomingAvg=a.qMillIncoming/Math.max(1,a.samples);
    a.waitingLotsAvg=a.qWaitingLots/Math.max(1,a.samples);
    a.activeHaulersAvg=a.qActiveHaulers/Math.max(1,a.samples);
    annual.push(a);
  }
  const last=annual.at(-1);
  const total=k=>sum(annual.map(a=>a[k]||0));
  const labour={},details={},distanceByCargo={};
  for(const a of annual){
    for(const [k,v] of Object.entries(a.labour)) labour[k]=(labour[k]||0)+v;
    for(const [k,v] of Object.entries(a.details)) details[k]=(details[k]||0)+v;
    for(const [k,v] of Object.entries(a.distanceByCargo)) distanceByCargo[k]=(distanceByCargo[k]||0)+v;
  }
  const peopleSeconds=total('peopleSeconds');
  const summary={
    ...c,
    seed:c.seed,
    finalRngState:s.seed,
    years,
    start,
    setup:setupInfo,
    grindState:s.p2?.r10Grind?.state??null,
    end:last.end,
    avgPop:peopleSeconds/(YEAR_SECONDS*years),
    endPop:last.end.pop,minPop:Math.min(...annual.map(a=>a.minPop)),
    exits:total('exits'),arrivals:total('arrivals'),
    need:total('need'),eaten:total('eaten'),missing:total('missing'),missingPct:100*total('missing')/Math.max(1,total('need')),
    empty:total('empty'),peakEmpty,firstEmpty,noFuel:total('noFuel'),
    harvest:total('harvest'),harvested:total('harvested'),frost:total('frost'),sown:total('sown'),
    foodDrop:total('foodDrop'),millFoodDrop:total('millFoodDrop'),hallFoodDrop:total('hallFoodDrop'),gatherFoodDrop:total('gatherFoodDrop'),
    millSupply:total('millSupply'),rawDelivered:total('rawDelivered'),foodDelivered:total('foodDelivered'),
    woodDelivered:total('woodDelivered'),firewoodDelivered:total('firewoodDelivered'),stoneDelivered:total('stoneDelivered'),toolsDelivered:total('toolsDelivered'),oreDelivered:total('oreDelivered'),
    rawWaitingAvg:mean(annual.map(a=>a.rawWaitingAvg)),rawTransitAvg:mean(annual.map(a=>a.rawTransitAvg)),
    foodWaitingAvg:mean(annual.map(a=>a.foodWaitingAvg)),foodTransitAvg:mean(annual.map(a=>a.foodTransitAvg)),
    millIncomingAvg:mean(annual.map(a=>a.millIncomingAvg)),waitingLotsAvg:mean(annual.map(a=>a.waitingLotsAvg)),activeHaulersAvg:mean(annual.map(a=>a.activeHaulersAvg)),
    maxRawWaiting:Math.max(...annual.map(a=>a.maxRawWaiting)),maxFoodWaiting:Math.max(...annual.map(a=>a.maxFoodWaiting)),
    maxWaitingLots:Math.max(...annual.map(a=>a.maxWaitingLots)),maxActiveHaulers:Math.max(...annual.map(a=>a.maxActiveHaulers)),
    moveDistance:total('moveDistance'),distanceByCargo,
    labourPct:Object.fromEntries(Object.entries(labour).map(([k,v])=>[k,100*v/peopleSeconds])),
    detailPct:Object.fromEntries(Object.entries(details).map(([k,v])=>[k,100*v/peopleSeconds])),
    winterStartFood:annual.map(a=>a.winterStartFood),winterEndFood:annual.map(a=>a.winterEndFood),
    winterStartFirewood:annual.map(a=>a.winterStartFirewood),
    minFood:Math.min(...annual.map(a=>a.minFood)),minHealth:Math.min(...annual.map(a=>a.minHealth)),
    foodBalanceGap:start.food+total('foodDelivered')-total('eaten')-last.end.food,
    rawBalanceGap:total('harvest')-last.end.rawStore-last.end.millGrain-last.end.rawLoose-total('millFoodDrop')
  };
  return {c,start,setup:setupInfo,summary,annual,events};
}
