import assert from 'node:assert/strict';
import {boot,setup,rng} from './sim.mjs';

const total=a=>a.reduce((x,y)=>x+y,0);
const near=(x,y,msg)=>assert(Math.abs(x-y)<1e-6,msg+' '+x+' vs '+y);
const add=(d,k,x=1)=>d[k]=(d[k]||0)+x;
function shuffle(a,random){
  const before=a.slice();
  do{
    for(let i=a.length-1;i>0;i--){
      const j=Math.floor(random()*(i+1));
      [a[i],a[j]]=[a[j],a[i]];
    }
  }while(a.length>1&&a.every((v,i)=>v===before[i]));
  return a.map(v=>before.indexOf(v));
}
function inventory(s){
  const r=s.resources;
  const rawStore=s.totalGrain();
  const millStock=total(s.buildings.map(b=>b.millGrain||0));
  const loose=kind=>total(s.groundLots.filter(l=>l.kind===kind).map(l=>l.amount));
  const rawLoose=loose('rawGrain'),foodLoose=loose('food')+loose('hunter');
  return {food:r.food,rawStore,millStock,rawLoose,foodLoose,backlog:rawStore+millStock+rawLoose+foodLoose,
    wood:r.wood,firewood:r.firewood,tools:r.tools,pop:s.villagers.length,health:r.health,happiness:r.happiness};
}
function workerState(s,v){
  if(!s.readyWorker(v))return 'arriving';
  if(v.state==='working'){
    const job=v.job.type;
    if(job==='woodcutter'&&s.resources.wood<2&&v.wait>=s.p2.workInterval(v))return 'woodWait';
    return 'work_'+job;
  }
  if(v.state==='return'||v.state==='toPickup'){
    const l=v.lot;
    return v.state+'_'+(l?.mill?'supply':l?.kind||'other');
  }
  return v.state;
}
export function labourGroup(state){
  if(state.startsWith('work_')||state==='workingRock')return 'produce';
  if(state.startsWith('toPickup_')||state.startsWith('return_')||['toSupply','toSite'].includes(state))return 'haul';
  if(['toWork','toRock','toBuild'].includes(state))return 'walk';
  if(['building','clearingSite'].includes(state))return 'build';
  if(['idle','woodWait','arriving'].includes(state))return state;
  throw Error('unknown labour state '+state);
}
export function simulate(c){
  const s=setup(boot(c),c),r=s.resources,initial=inventory(s);
  const dt=c.dt??.05,steps=Math.round(360/dt),years=c.years??5;
  near(steps*dt,360,'step size');
  const random=rng(c.orderSeed||1);
  const start={...initial,seed:s.seed,plots:s.buildings.filter(b=>b.type==='plot').length,
    mills:s.buildings.filter(b=>b.type==='mill').length,capacity:s.foodCap()};
  const swaps=[],annual=[],trace=[],events=[],completed=new Set(s.buildings.filter(b=>b.progress>=1));
  if(c.shuffle&&c.shuffle!=='groundLots')swaps.push({time:0,order:shuffle(s[c.shuffle],random)});
  const wolfSize=12*(c.factor==='wolf'?c.k:1),settlerSize=10*(c.factor==='settler'?c.k:1);
  let a,now=0,seenDelivery=false,starving=false,lastStarve=0,peakEmpty=0,firstEmpty=null,firstDelivery=null;
  s.observe({
    sow(){a.sown++},
    frost(n){a.frost+=n},
    drop(v,b,kind,amount){
      if(kind==='rawGrain'){a.harvested++;a.harvest+=amount;if(a.firstHarvest===null)a.firstHarvest=now}
      if(kind==='food'){
        if(b.type==='gather')a.gather+=amount;
        else{assert(['hall','mill'].includes(b.type));a.ground+=amount;a.batches++}
      }
    },
    consume(amt,n){
      if(amt<1){
        a.need+=amt;a.eaten+=n;a.missing+=Math.max(0,amt-n);a.meals++;
      }else if(Math.abs(amt-wolfSize)<1e-6){
        a.raids++;a.stolen+=n;events.push([now,'breach',n]);
      }else{
        near(amt,settlerSize,'admission expense');a.arrivals++;a.admitCost+=n;
      }
    }
  });
  for(let y=1;y<=years;y++){
    const from=inventory(s),oldDeliveries={...s.deliveries};
    a={year:y,need:0,eaten:0,missing:0,meals:0,raids:0,stolen:0,arrivals:0,admitCost:0,exits:0,
      sown:0,harvested:0,frost:0,harvest:0,gather:0,ground:0,batches:0,empty:0,noFuel:0,
      firstHarvest:null,minFood:r.food,minPop:from.pop,maxPop:from.pop,minHealth:r.health,maxPending:0,
      full:0,peopleSeconds:0,labour:{},spring:{},details:{}};
    let reordered=false;
    for(let i=1;i<=steps;i++){
      const n=s.villagers.length;
      let pending=0;
      for(const l of s.groundLots)if(!l.worker)pending++;
      a.maxPending=Math.max(a.maxPending,pending);
      if(c.shuffle==='groundLots'&&!reordered&&pending>=2){
        const all=s.groundLots,slots=[],lots=[];
        all.forEach((l,j)=>{if(!l.worker){slots.push(j);lots.push(l)}});
        const order=shuffle(lots,random);
        slots.forEach((j,k)=>all[j]=lots[k]);
        swaps.push({time:now,order});reordered=true;
      }
      now=((y-1)*steps+i)*dt;
      for(const v of s.villagers){
        const k=workerState(s,v),group=labourGroup(k);
        add(a.labour,group,dt);add(a.details,k,dt);
        if(i<=steps/4)add(a.spring,group,dt);
      }
      a.peopleSeconds+=n*dt;
      s.stepWorld(dt);
      const after=s.villagers.length;
      if(n!==after){events.push([now,'pop',after]);if(n>after)a.exits+=n-after}
      if(completed.size<s.buildings.length)for(const b of s.buildings)if(b.progress>=1&&!completed.has(b)){
        completed.add(b);events.push([now,b.type,b.x,b.z]);
      }
      a.minPop=Math.min(a.minPop,after);a.maxPop=Math.max(a.maxPop,after);
      a.minHealth=Math.min(a.minHealth,r.health);a.minFood=Math.min(a.minFood,r.food);
      if(!seenDelivery&&s.deliveries.food>0){firstDelivery=now;seenDelivery=true}
      if(r.food<=1e-8){
        a.empty+=dt;
        if(!starving){starving=true;lastStarve=now-dt;firstEmpty??=now}
        peakEmpty=Math.max(peakEmpty,now-lastStarve);
      }else starving=false;
      if(s.season===3&&r.firewood<=1e-8)a.noFuel+=dt;
      if(r.food+(r.rawGrain||0)>=start.capacity-1e-7)a.full+=dt;
      if(i===3*steps/4){a.winterFood=r.food;a.winterPop=after}
      if(i%Math.round(10/dt)===0){
        const m=inventory(s);
        trace.push([now,m.pop,m.food,m.backlog,m.health,m.wood,m.firewood,s.deliveries.food,a.missing]);
      }
    }
    for(const k of ['food','rawGrain','wood','firewood'])a[k+'In']=(s.deliveries[k]||0)-(oldDeliveries[k]||0);
    const end=inventory(s),used=a.eaten+a.stolen+a.admitCost;
    near(from.food+a.foodIn,end.food+used,'edible balance');
    near(from.food+from.backlog+a.harvest+a.gather,end.food+end.backlog+used,'all food balance');
    near(s.foodTypesSum(r.foodTypes),r.food,'food types');
    near(from.pop+a.arrivals-a.exits,end.pop,'residents');
    near(a.sown,a.harvested+a.frost,'crop count');
    near(total(Object.values(a.labour)),a.peopleSeconds,'labour');
    near(a.meals,steps,'consumption ticks');
    annual.push({...a,...end});
  }
  return {c,start,annual,firstEmpty,firstDelivery,peakEmpty,events,swaps,trace};
}
export function summary(run){
  const {c,annual,start}=run,last=annual.at(-1);
  const sum=k=>total(annual.map(a=>a[k])),min=k=>Math.min(...annual.map(a=>a[k]));
  const values={};
  for(const k of ['need','eaten','missing','empty','admitCost','stolen','raids','arrivals','exits','harvest','gather',
    'ground','batches','foodIn','rawGrainIn','woodIn','firewoodIn','sown','harvested','frost','peopleSeconds','noFuel','full'])values[k]=sum(k);
  for(const k of ['pop','food','backlog','rawStore','millStock','rawLoose','foodLoose','wood','tools','firewood','health'])values[k]=last[k];
  for(const k of ['firstEmpty','peakEmpty','firstDelivery'])values[k]=run[k];
  for(const k of ['minPop','minFood','minHealth'])values[k]=min(k);
  values.maxPending=Math.max(...annual.map(a=>a.maxPending));
  values.shuffles=run.swaps.length;
  values.missingPct=100*sum('missing')/sum('need');
  values.avgPop=sum('peopleSeconds')/(360*annual.length);
  values.supplyBalance=sum('foodIn')-sum('need')-sum('admitCost')-sum('stolen');
  for(const k of ['produce','haul','walk','build','idle','arriving','woodWait'])values[k+'Pct']=100*total(annual.map(a=>a.labour[k]||0))/sum('peopleSeconds');
  return {scene:c.scene,n:start.pop,plots:start.plots,mills:start.mills,startFood:start.food,seed:start.seed,option:c.option||'',
    factor:c.factor||'',k:c.k??1,shuffle:c.shuffle||'',orderSeed:c.orderSeed??'',dt:c.dt??.05,years:annual.length,...values};
}

