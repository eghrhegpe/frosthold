import fs from 'node:fs';
// prototype growth policy using GameAPI only, no ledger initially
import { bootGame } from './game-api.mjs';

export function runPolicy({seed=11,targetPop=20,strategy='base',horizonYears=10,evalSeconds=360,verbose=false,dt=10}){
  const {api,sim}=bootGame(seed,{});
  const flags={tools:false,processing:false,storage:false,roads:false,stoneHousing:false,...({tools:{tools:true},processing:{processing:true},storageRoads:{storage:true,roads:true},stoneHousing:{stoneHousing:true},full:{tools:true,processing:true,storage:true,roads:true,stoneHousing:true}}[strategy]||{})};
  const log=[];
  const round=(v,d=2)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
  const st={actions:0,rejects:0,builds:{},spent:{wood:0,stone:0},cooldown:{},upgrades:0,roads:0,clearing:0,firstReach:null,maxPop:0,pitWatch:{},stonePitsBuilt:0};
  const canAct=(tag,time)=>time>=(st.cooldown[tag]||-1e9);
  const fail=(tag,time)=>{st.cooldown[tag]=time+30;st.rejects++;};
  function doAct(a,tag,time){
    if(!canAct(tag,time))return null;
    const r=api.execute(a); st.actions++; if(verbose)console.log(r.ok?'  ok':'  x',round(time),tag,JSON.stringify(a).slice(0,90));
    if(!r.ok){fail(tag,time); if(verbose)console.log('  x',round(time),tag,r.code,r.error); return null;}
    return r;
  }
  // accounting for gross construction spend & building counts
  function noteBuild(type,extra={}){
    const def=sim.buildingDefs[type]; const c=def?.cost||{};
    st.spent.wood+=c.wood||0; st.spent.stone+=(c.stone||0)+(extra.stone||0);
    const key=extra.variant?type+':'+extra.variant:type;
    st.builds[key]=(st.builds[key]||0)+1;
  }
  let evalStart=null, maxTime=horizonYears*360, reachSnap=null;
  let ticks=0;
  while(true){
    const o=api.observe(); ticks++;
    const t=o.time;
    if(st.firstReach==null&&o.population.count>=targetPop){st.firstReach=t;reachSnap=api.snapshot().raw;}
    if(evalStart==null&&st.firstReach!=null){evalStart=t; log.push({t:round(t),event:'target-reached',pop:o.population.count});}
    if(evalStart!=null&&t>=evalStart+evalSeconds-1e-6)break;
    if(st.firstReach==null&&t>=maxTime-1e-6)break;
    st.maxPop=Math.max(st.maxPop,o.population.count);
    const c=(type)=>o.buildings.filter(b=>b.type===type);
    const done=(type)=>c(type).filter(b=>b.complete&&b.active!==false);
    const pending=(type)=>c(type).filter(b=>!b.complete);
    const pendingNonPlot=o.buildings.filter(b=>!b.complete&&b.type!=='plot').length;
    const wood=o.resources.wood,stone=o.resources.stone,food=o.resources.food,pop=o.population.count;
    const plots=done('plot').length, plotP=pending('plot').length;
    const houses=c('house'), woodHouses=houses.filter(b=>b.complete&&b.variant!=='stone'&&b.active!==false), stoneHouses=houses.filter(b=>b.complete&&b.variant==='stone'&&b.active!==false);
    const beds=o.population.cap;
    const my=evalStart==null;
    if(my&&pendingNonPlot<Math.max(2,Math.floor(pop/5))){
      // 1. warmth & wood baseline
      if(done('woodcutter').length+pending('woodcutter').length===0&&wood>=15){
        const s=api.sites('woodcutter',1)[0]; if(s&&doAct({type:'build',building:'woodcutter',x:s[0],z:s[1],rot:s[2]??0},'woodcutter',t)){noteBuild('woodcutter');continue;}
      }
      // 2. gather early
      if(done('gather').length+pending('gather').length===0&&wood>=10&&pop>=5){
        const s=api.sites('gather',1)[0]; if(s&&doAct({type:'build',building:'gather',x:s[0],z:s[1],rot:s[2]??0},'gather',t)){noteBuild('gather');continue;}
      }
      // 3. lumber expansion BEFORE houses so wood capacity grows
      const wantLumber=1+Math.floor(targetPop/50);
      if(done('lumber').length+pending('lumber').length<wantLumber&&wood>=15){
        const s=api.sites('lumber',1)[0]; if(s&&doAct({type:'build',building:'lumber',x:s[0],z:s[1],rot:s[2]??0},'lumber',t)){noteBuild('lumber');continue;}
      }
      // 4. plots ahead of population (free; queue modest construction work)
      const yieldPerPlot=flags.processing?9:6;
      const finalPlots=Math.ceil(targetPop*8.01/yieldPerPlot*1.2);
      const desiredPlots=Math.min(finalPlots,Math.ceil((pop+8)*8.01/yieldPerPlot*1.1));
      if(plots+plotP<desiredPlots&&plotP<Math.max(4,Math.floor(pop/2))){
        const want=Math.min(desiredPlots-(plots+plotP),Math.max(4,Math.ceil(pop/4)));
        const sites=api.sites('plot',want);
        if(sites.length){
          const r=doAct({type:'buildArea',building:'plot',cells:sites.map(([x,z])=>({x,z})),rot:0},'plot',t);
          if(r&&r.ok){for(let i=0;i<r.result.succeeded;i++)noteBuild('plot'); continue;}
        }
      }
      // 5. stone acquisition: prefer clearing rocks early, then stonePit
      const needStoneFor=()=>{
        let need=0;
        if(flags.tools){if(done('mine').length+pending('mine').length===0)need+=10;if(done('blacksmith').length+pending('blacksmith').length===0)need+=10;}
        if(flags.processing){if(done('mill').length+pending('mill').length===0)need+=8;if(done('bakery').length+pending('bakery').length===0)need+=12;}
        if(flags.stoneHousing){const maxWood=houses.filter(b=>b.complete&&b.variant!=='stone'&&b.active!==false&&b.upgradeProgress==null).length;need+=maxWood*20;}
        return need;
      };
      const stoneNeed=needStoneFor();
      const queuedQuarry=o.clearing.filter(q=>q.kind==='quarry').length;
      if(stoneNeed>0&&stone<stoneNeed&&queuedQuarry<2&&canAct('quarry',t)){
        const cs=api.clearingSites('quarry',Math.min(2,Math.ceil((stoneNeed-stone)/5)));
        if(cs.length){const r=doAct({type:'clearCells',tool:'quarry',cells:cs.map(s=>({x:s[0]??s.x,z:s[1]??s.z}))},'quarry',t); if(r&&r.ok){st.clearing++;continue;}}
        else st.cooldown['quarry']=t+60;
      }
      const pits=c('stonePit');
      if(flags.stoneHousing&&wood>=25&&stone<stoneNeed&&pits.length===0&&beds>=Math.min(targetPop,pop+1)){
        const s=api.sites('stonePit',1)[0];
        if(s&&doAct({type:'build',building:'stonePit',x:s[0],z:s[1],rot:s[2]??0},'stonePit',t)){noteBuild('stonePit');st.stonePitsBuilt++;continue;}
      }
      // 6. housing: keep beds ahead up to target, but let strategic investment in after +3 buffer
      const bedsBuffer=beds>=Math.min(targetPop,pop+3);
      const wantBeds=targetPop;
      const stratWants=[];
      if(flags.tools&&done('mine').length+pending('mine').length===0)stratWants.push(['mine',20,10]);
      if(flags.tools&&done('mine').length>=1&&done('blacksmith').length+pending('blacksmith').length===0)stratWants.push(['blacksmith',25,10]);
      if(flags.processing&&done('mill').length+pending('mill').length===0)stratWants.push(['mill',20,8]);
      if(flags.processing&&done('mill').length>=1&&done('bakery').length+pending('bakery').length===0)stratWants.push(['bakery',30,12]);
      // build strategic industry when we have a small housing buffer or houses are at target
      for(const [type,cw,cs] of stratWants){
        if((bedsBuffer||beds>=targetPop)&&wood>=cw&&stone>=cs){
          const s=api.sites(type,1)[0];
          if(s&&doAct({type:'build',building:type,x:s[0],z:s[1],rot:s[2]??0},type,t)){noteBuild(type);break;}
          else continue;
        }
      }
      if(stratWants.some(([type])=>done(type).length+pending(type).length===0)) {
        // just built or blocked; skip house this tick only if we actually acted
        // detect via last action accounted in log length change: fall through harmless
      }
      // storage granary when needed (before houses if near capacity)
      if(flags.storage&&wood>=20){
        const gran=done('granary').length+pending('granary').length;
        const wantGran=Math.max(0,Math.ceil((targetPop*8.01*1.05-270)/120));
        const urgent=o.storage.utilization>0.75||(o.population.growthBlock.code==='food'&&food>o.storage.cap*0.6);
        if(gran<wantGran&&(urgent||pop>=20)&&(bedsBuffer||urgent||beds>=targetPop)){
          const s=api.sites('granary',1)[0];
          if(s&&doAct({type:'build',building:'granary',x:s[0],z:s[1],rot:s[2]??0},'granary',t)){noteBuild('granary');continue;}
        }
      }
      // houses
      if(beds<wantBeds&&wood>=25&&pending('house').length===0&&done('woodcutter').length+pending('woodcutter').length>0&&(!bedsBuffer||stratWants.length===0&&!(flags.storage&&done('granary').length+pending('granary').length<Math.max(0,Math.ceil((targetPop*8.01*1.05-270)/120))&&pop>=20))){
        const s=api.sites('house',1)[0];
        if(s&&doAct({type:'build',building:'house',x:s[0],z:s[1],rot:s[2]??0},'house',t)){noteBuild('house');continue;}
      }
      // stone housing upgrades
      if(flags.stoneHousing&&stone>=20&&woodHouses.length>0&&bedsBuffer){
        const b=woodHouses.find(x=>x.upgradeProgress==null);
        if(b){const r=doAct({type:'upgradeHouse',buildingId:b.id},'upgrade',t); if(r&&r.ok){st.spent.stone+=20;st.upgrades++;st.builds['house:stone']=(st.builds['house:stone']||0)+1;continue;}}
      }
    }
    // advance
    let rem=dt;
    if(evalStart!=null)rem=Math.min(rem,evalStart+evalSeconds-t);
    if(st.firstReach==null)rem=Math.min(rem,maxTime-t);
    rem=Math.round(rem*20)/20;
    if(rem<=0)break;
    const ar=api.advance(rem);
    if(!ar.ok)throw new Error('advance: '+ar.error);
  }
  const o=api.observe();
  return {meta:{seed,targetPop,strategy,horizonYears,evalSeconds},reachSnap,final:{time:round(o.time),pop:o.population.count,cap:o.population.cap,food:round(o.resources.food),wood:round(o.resources.wood),stone:round(o.resources.stone),firewood:round(o.resources.firewood),tools:round(o.resources.tools),flour:round(o.resources.flour),bread:round(o.resources.bread||0)},firstReach:st.firstReach!=null?round(st.firstReach):null,maxPop:st.maxPop,state:st,log};
}


// ---- scale growth and stabilization (legal GameAPI only; no state injection) ----
export function grow({raw,seed=11,targetPop=50,maxYears=14,dt=10,verbose=false,extra={},plotFactor=1.35}){
  const {api,sim}=bootGame(seed,{nativeRaw:raw});
  const st={actions:0,rejects:0,builds:{},spent:{wood:0,stone:0},plots:0,firstReach:null};
  const cooldown={}; const cool=(tag,t,sec=20)=>{cooldown[tag]=t+sec}; const can=(tag,t)=>t>=(cooldown[tag]??-1e9);
  const t0=api.observe().time; const maxT=t0+maxYears*360;
  let reachSnap=null, lastT=t0;
  function act(a,tag){const r=api.execute(a);st.actions++;if(!r.ok){st.rejects++;cool(tag,a?.type||'',10);if(verbose)console.log('x',round(api.observe().time),tag,r.error);return null;}return r;}
  function note(type,n=1){const c=sim.buildingDefs[type]?.cost||{};st.spent.wood+=n*(c.wood||0);st.spent.stone+=n*(c.stone||0);st.builds[type]=(st.builds[type]||0)+n;}
  while(true){
    const o=api.observe(); const t=o.time;
    if(st.firstReach==null&&o.population.count>=targetPop){st.firstReach=t;reachSnap=api.snapshot().raw;break;}
    if(t>=maxT-1e-6)break;
    lastT=t;
    const pop=o.population.count, beds=o.population.cap, wood=o.resources.wood, stone=o.resources.stone;
    const cnt=type=>o.buildings.filter(b=>b.type===type);
    const done=type=>cnt(type).filter(b=>b.complete&&b.active!==false);
    const pending=type=>cnt(type).filter(b=>!b.complete);
    const pendingNonPlot=o.buildings.filter(b=>!b.complete&&b.type!=='plot').length;
    const plots=done('plot').length+o.fields.reduce((n,g)=>n+(g.cells?.length||0),0)*0; // observe buildings plot count includes completed? use cnt
    const plotCount=o.buildings.filter(b=>b.type==='plot').length;
    const plotP=cnt('plot').filter(b=>!b.complete).length;
    const desc=api.legalActions().actions; const bdesc=type=>desc.find(a=>a.type==='build'&&a.building===type);
    let acted=false;
    // 1. plots ahead (free, cheap build time): target plots for targetPop*1.15
    const wantPlotsTotal=Math.ceil(targetPop*8.01/6*plotFactor);
    const desiredPlots=Math.min(wantPlotsTotal,Math.ceil((pop+8)*8.01/6*1.35));
    if(plotCount<desiredPlots&&plotP<Math.max(4,Math.floor(pop/2))){
      const want=Math.min(desiredPlots-plotCount,Math.max(4,Math.ceil(pop/3)));
      const sites=api.sites('plot',want);
      if(sites.length){const r=act({type:'buildArea',building:'plot',cells:sites.map(([x,z])=>({x,z})),rot:0},'plot'); if(r&&r.ok){st.plots+=r.result.succeeded;acted=true;}}
    }
    // 2. lumber: target 2 for >=50, 3 for >=100
    if(!acted&&pendingNonPlot<Math.max(2,Math.floor(pop/5))){
      const wantLumber=1+Math.floor(targetPop/50);
      if(done('lumber').length+pending('lumber').length<wantLumber&&wood>=15){
        const d=bdesc('lumber'); if(d?.allowed&&d.sites?.length){const [x,z,rot]=d.sites[0]; if(act({type:'build',building:'lumber',x,z,rot:rot??0},'lumber')){note('lumber');acted=true;}}
      }
    }
    // 3. granary storage ahead: cap targetPop*8.01*1.05
    if(!acted&&pendingNonPlot<Math.max(2,Math.floor(pop/5))){
      const wantGran=Math.max(0,Math.ceil((targetPop*8.01*1.05-270)/120));
      const gran=done('granary').length+pending('granary').length;
      if(gran<wantGran&&wood>=20&&(o.storage.utilization>0.65||pop>=20||gran===0)){
        const d=bdesc('granary'); if(d?.allowed&&d.sites?.length){const [x,z,rot]=d.sites[0]; if(act({type:'build',building:'granary',x,z,rot:rot??0},'granary')){note('granary');acted=true;}}
      }
    }
    // 4. houses: keep beds ahead by 6 (up to target)
    if(!acted&&pending('house').length<2&&beds<Math.min(targetPop,pop+6)&&wood>=25){
      const d=bdesc('house'); if(d?.allowed&&d.sites?.length){const [x,z,rot]=d.sites[0]; if(act({type:'build',building:'house',x,z,rot:rot??0},'house')){note('house');acted=true;}}
    }
    // 5. gather second if pop growing and food low
    if(!acted&&pop>=35&&done('gather').length+pending('gather').length<2&&wood>=10){
      const d=bdesc('gather'); if(d?.allowed&&d.sites?.length){const [x,z,rot]=d.sites[0]; if(act({type:'build',building:'gather',x,z,rot:rot??0},'gather')){note('gather');acted=true;}}
    }
    if(acted)continue;
    let rem=Math.min(dt,maxT-t); rem=Math.round(rem*20)/20; if(rem<=0)break;
    const ar=api.advance(rem); if(!ar.ok)throw Error('advance '+ar.error);
  }
  const o=api.observe();
  return {meta:{seed,targetPop,maxYears},time:round(o.time,1),maxPop:o.population.count,cap:o.population.cap,firstReach:st.firstReach&&round(st.firstReach,1),reachSnap,state:st,final:{food:round(o.resources.food),wood:round(o.resources.wood),stone:round(o.resources.stone),tools:round(o.resources.tools),storageCap:o.storage.cap,plots:o.buildings.filter(b=>b.type==='plot').length,houses:o.buildings.filter(b=>b.type==='house').length,granaries:o.buildings.filter(b=>b.type==='granary').length,beds:o.population.cap,pop:o.population.count}};
}


export function stabilize({raw,seed=11,targetPop=50,seconds=720,plotFactor=1.35,dt=10,verbose=false}){
 const {api,sim}=bootGame(seed,{nativeRaw:raw});
 const t0=api.observe().time; const endT=t0+seconds; let minFood=Infinity,minHealth=Infinity,minPop=99,maxPop=0; const log=[]; let actions=0;
 const st={plots:0,builds:{}};
 while(true){
  const o=api.observe(); const t=o.time; if(t>=endT-1e-6)break;
  minFood=Math.min(minFood,o.resources.food); minHealth=Math.min(minHealth,o.population.health); minPop=Math.min(minPop,o.population.count); maxPop=Math.max(maxPop,o.population.count);
  const pop=o.population.count, wood=o.resources.wood;
  const cnt=type=>o.buildings.filter(b=>b.type===type); const plotCount=cnt('plot').length; const plotP=cnt('plot').filter(b=>!b.complete).length;
  const wantPlots=Math.ceil(targetPop*8.01/6*plotFactor);
  if(plotCount<wantPlots&&plotP<Math.max(4,Math.floor(pop/2))){
    const want=Math.min(wantPlots-plotCount,Math.max(6,Math.ceil(pop/2)));
    const sites=api.sites('plot',want);
    if(sites.length){const r=api.execute({type:'buildArea',building:'plot',cells:sites.map(([x,z])=>({x,z})),rot:0}); actions++; if(r.ok)st.plots+=r.result.succeeded;}
  }
  // granary up to 2 for 50
  const gran=cnt('granary').length;
  if(gran<2&&wood>=20&&o.storage.utilization>0.65){const d=api.legalActions().actions.find(a=>a.type==='build'&&a.building==='granary'); if(d?.allowed&&d.sites?.length){const [x,z,rot]=d.sites[0]; const r=api.execute({type:'build',building:'granary',x,z,rot:rot??0}); actions++; if(r.ok)st.builds.granary=(st.builds.granary||0)+1;}}
  let rem=Math.min(dt,endT-t); rem=Math.round(rem*20)/20; if(rem<=0)break; const ar=api.advance(rem); if(!ar.ok)throw Error('advance');
 }
 const o=api.observe(); const snap=api.snapshot().raw;
 return {t0:round(t0,1),t:round(o.time,1),minFood:round(minFood,2),minHealth:round(minHealth,1),minPop,maxPop,final:{pop:o.population.count,cap:o.population.cap,health:round(o.population.health,1),happiness:round(o.population.happiness,1),food:round(o.resources.food),grain:round(o.resources.grain),wood:round(o.resources.wood),storageCap:o.storage.cap,plots:o.buildings.filter(b=>b.type==='plot').length,houses:o.buildings.filter(b=>b.type==='house').length,granaries:o.buildings.filter(b=>b.type==='granary').length},actions,st,snap};
}

