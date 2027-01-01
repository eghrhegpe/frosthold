// 生产效率与工具耐久统一模型对照实验（研究脚本，不修改生产规则）。
// 三组：
//   old_action          —— 现行离散动作磨损（采石场 24/(1+c) 特殊曲线）
//   continuous_special  —— 连续工时磨损 dW/dt=c/6（采石场仍保留 24/(1+c)）
//   continuous_unified  —— 连续工时磨损 dW/dt=c/τ + 采石场统一 η=0.6+0.4c（满工具12s、裸手20s）
// 其中 τ（--tau，默认 6 秒/点）是唯一全局磨损平衡参数；财务/行业归因只记录与积分。
// 受控城镇夹具沿用全行业研究：P10/P30/P50，固定 1 座全行业生产建筑、ceil(P/3) 民居、
// max(9,round(1.2P)) 田块；人口/健康/幸福度冻结，食物与木有最低安全垫，隔离工具产业闭环。
// 实验臂只记录与积分，不修改正式 src；唯一非等价经济候选是 unified 的采石场裸手20s。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';

export const SEED=11, YEAR_SECONDS=360, DT=0.5, YEARS=10, REPO=path.resolve(import.meta.dirname,'..');
export const GROUPS=Object.freeze(['old_action','continuous_special','continuous_unified']);

export function injectWearSource(source){
 let s=source, n=0;
 function replaceOnce(anchor,repl){const idx=s.indexOf(anchor);if(idx<0)throw new Error('missing anchor: '+anchor.slice(0,80));if(s.indexOf(anchor,idx+1)>=0)throw new Error('ambiguous anchor: '+anchor.slice(0,80));s=s.slice(0,idx)+repl+s.slice(idx+anchor.length);n++;}
 replaceOnce('advanceProductionClock(v,interval,increment);',"advanceProductionClock(v,interval,increment);p2.__workTick?.(v,dt,'working');");
 replaceOnce("else{o.progress=Math.min(1,o.progress+dt/(o.kind==='rock'?surfaceRockWorkSeconds(v):entityMaterialsEnabled()?toolSpeedWorkInterval(v):3.2));b.clearProgress=o.progress;", "else{o.progress=Math.min(1,o.progress+dt/(o.kind==='rock'?surfaceRockWorkSeconds(v):entityMaterialsEnabled()?toolSpeedWorkInterval(v):3.2));b.clearProgress=o.progress;p2.__workTick?.(v,dt,'clearingSite');");
 replaceOnce('q.workTime=(q.workTime||0)+dt;q.progress=Math.min(1,(q.progress||0)+dt/surfaceRockWorkSeconds(v));setBoulderProgress(q.t,q.progress);','q.workTime=(q.workTime||0)+dt;q.progress=Math.min(1,(q.progress||0)+dt/surfaceRockWorkSeconds(v));setBoulderProgress(q.t,q.progress);p2.__workTick?.(v,dt,\'workingRock\');');
 replaceOnce('q.workTime+=dt;\n    q.progress=Math.min(1,q.progress+dt/(entityMaterialsEnabled()?toolSpeedWorkInterval(v):3.2));','q.workTime+=dt;\n    q.progress=Math.min(1,q.progress+dt/(entityMaterialsEnabled()?toolSpeedWorkInterval(v):3.2));p2.__workTick?.(v,dt,\'workingRock\');');
 if(n!==4)throw new Error('instrumented anchors '+n);
 return s;
}

export function sourcePatchFor(group){
 if(!GROUPS.includes(group))throw new Error('bad group '+group);
 return (source)=>{
  let s=injectWearSource(source);
  function replaceOnce(anchor,repl){const idx=s.indexOf(anchor);if(idx<0)throw new Error('missing source anchor: '+anchor.slice(0,80));if(s.indexOf(anchor,idx+1)>=0)throw new Error('ambiguous source anchor: '+anchor.slice(0,80));s=s.slice(0,idx)+repl+s.slice(idx+anchor.length);}
  if(group!=='old_action')replaceOnce('resources.toolWear=clamp(Math.floor(resources.toolWear),0,P2_TOOL_WEAR_LIMIT-1);','resources.toolWear=clamp(Number(resources.toolWear)||0,0,P2_TOOL_WEAR_LIMIT-1);');
  if(group==='continuous_unified')replaceOnce('return +(24/(1+coverage)).toFixed(1);','return +(12/(0.6+0.4*coverage)).toFixed(1);');
  return s;
 };
}

export function algebraProbe(){
 const rows=[];
 for(const c of [0,0.25,0.5,0.75,1]){
  const eta=0.6+0.4*c;
  for(const base of [5,6,12]){
   const T=base/eta, saved=base/0.6-T, wear=c*T/6;
   rows.push({kind:'standard',base,cov:c,actualSec:+T.toFixed(6),savedSec:+saved.toFixed(6),wear:+wear.toFixed(6),ratio:wear>0?+(saved/wear).toFixed(6):null,grossSavedPerTool:wear>0?+(40*saved/wear).toFixed(3):null});
  }
 }
 for(const c of [0,0.25,0.5,0.75,1]){
  const oldT=24/(1+c),oldSaved=24-oldT,oldWear=c*oldT/6;
  const newT=12/(0.6+0.4*c),newSaved=20-newT,newWear=c*newT/6;
  rows.push({kind:'stonePit_special',base:12,cov:c,actualSec:+oldT.toFixed(6),savedSec:+oldSaved.toFixed(6),wear:+oldWear.toFixed(6),ratio:oldWear>0?+(oldSaved/oldWear).toFixed(6):null,grossSavedPerTool:oldWear>0?+(40*oldSaved/oldWear).toFixed(3):null});
  rows.push({kind:'stonePit_unified',base:12,cov:c,actualSec:+newT.toFixed(6),savedSec:+newSaved.toFixed(6),wear:+newWear.toFixed(6),ratio:newWear>0?+(newSaved/newWear).toFixed(6):null,grossSavedPerTool:newWear>0?+(40*newSaved/newWear).toFixed(3):null});
 }
 return rows;
}

export function experimentPatchFor(group,tau=6){
 if(!GROUPS.includes(group))throw new Error('bad group '+group);
 if(!(Number.isFinite(tau)&&tau>0))throw new Error('bad tau '+tau);
 return `
{
 const __group=${JSON.stringify(group)};
 const __tau=${JSON.stringify(Number(tau))};
 const __rawAfter=p2.afterCycle;
 const __blankTotals=()=>({ticks:0,tooledTicks:0,workSecAll:0,workSecTooled:0,wearReq:0,wearCharged:0,toolsSpent:0,savedSec:0,covSum:0,covTicks:0,covMin:9,covMax:0,covChanges:0,lastCov:null,actions:0,actionsByType:{},workByType:{},workBySector:{},wearByType:{},wearBySector:{},toolsSpentByType:{},toolsSpentBySector:{},usersMax:0});
 p2.__totals=__blankTotals();
 const __sector=(type)=>{
  if(type==='plot')return '农业';
  if(type==='lumber')return '林业';
  if(type==='gather'||type==='hunter')return '采集';
  if(type==='fisher')return '渔业';
  if(type==='stonePit'||type==='surfaceRock')return '采石';
  if(type==='mill'||type==='bakery'||type==='tailor'||type==='woodcutter'||type==='hall')return '加工';
  if(type==='mine'||type==='blacksmith')return '矿冶';
  return '施工/其他';
 };
 const __jobKey=(v,phase)=>{
  const b=v.job;let type=b?.type;
  if(!type){
   if(phase==='workingRock'||v.state==='workingRock')type=b?.trees?'clearTree':'surfaceRock';
   else type=phase||'other';
  }
  return type;
 };
 p2.__recordAction=(type,action)=>{
  const T=p2.__totals;T.actions++;T.actionsByType[type]=(T.actionsByType[type]||0)+1;
 };
 p2.afterCycle=function(v,b,wear,action){
  const type=b?.type||(v?.job?.type)||(v?.state==='workingRock'?'surfaceRock':'other');
  const act=action??'legacy';
  p2.__recordAction(type,act);
  if(__group==='old_action'){
   const bw=resources.toolWear||0,bt=resources.tools||0;
   const ret=__rawAfter.apply(this,arguments);
   const aw=resources.toolWear||0,at=resources.tools||0;
   let charged=(aw-bw)+(bt-at)*40;if(charged<0)charged+=40;
   const spent=Math.max(0,bt-at);
   const T=p2.__totals;T.wearReq+=Number(wear)||0;T.wearCharged+=charged;T.toolsSpent+=spent;
   const sec=__sector(type);
   T.wearByType[type]=(T.wearByType[type]||0)+charged;T.wearBySector[sec]=(T.wearBySector[sec]||0)+charged;
   T.toolsSpentByType[type]=(T.toolsSpentByType[type]||0)+spent;T.toolsSpentBySector[sec]=(T.toolsSpentBySector[sec]||0)+spent;
   return ret;
  }
  return undefined;
 };
 const __sow=sowBed;
 sowBed=function(b,bed){p2.__recordAction(b?.type||'plot','sow');return __sow.apply(this,arguments);};
 p2.__workTick=function(v,dt,phase){
  const T=p2.__totals;T.ticks++;
  const type=__jobKey(v,phase);
  T.workSecAll+=dt;T.workByType[type]=(T.workByType[type]||0)+dt;
  const sec=__sector(type);T.workBySector[sec]=(T.workBySector[sec]||0)+dt;
  if(typeof toolUsingWorker!=='function'||!toolUsingWorker(v))return;
  const cov=p2.tools.coverage();
  T.tooledTicks++;T.workSecTooled+=dt;T.covSum+=cov;T.covTicks++;
  T.covMin=Math.min(T.covMin,cov);T.covMax=Math.max(T.covMax,cov);
  if(T.lastCov==null||Math.abs(cov-T.lastCov)>1e-9)T.covChanges++;T.lastCov=cov;
  T.usersMax=Math.max(T.usersMax,p2.tools.actual());
  const stone=type==='stonePit';
  const savedRate=(stone&&__group!=='continuous_unified')?cov:(2/3)*cov;
  const saved=savedRate*dt;T.savedSec+=saved;
  if(__group!=='old_action'){
   const wear=(cov/__tau)*dt;T.wearReq+=wear;
   if(wear>0){
    const bw=resources.toolWear||0,bt=resources.tools||0;
    __rawAfter.call(p2,v,null,wear,null);
    const aw=resources.toolWear||0,at=resources.tools||0;
    let charged=(aw-bw)+(bt-at)*40;if(charged<0)charged+=40;
    const spent=Math.max(0,bt-at);
    T.wearCharged+=charged;T.toolsSpent+=spent;
    const sec=__sector(type);
    T.wearByType[type]=(T.wearByType[type]||0)+charged;T.wearBySector[sec]=(T.wearBySector[sec]||0)+charged;
    T.toolsSpentByType[type]=(T.toolsSpentByType[type]||0)+spent;T.toolsSpentBySector[sec]=(T.toolsSpentBySector[sec]||0)+spent;
   }
  }
 };
}
`;
}

export function bootProbe(group='continuous_unified',{seed=SEED,sourcePatch=null,experimentPatch=null,nativeRaw=null,tau=6}={}){
 return bootGame(seed,{tutorial:false,sourcePatch:sourcePatch??sourcePatchFor(group),experimentPatch:experimentPatch??experimentPatchFor(group,tau),nativeRaw});
}

function buildTown(P,group,tau=6){
 const {sim,api}=bootGame(SEED,{tutorial:false,sourcePatch:sourcePatchFor(group),experimentPatch:experimentPatchFor(group,tau)});
 sim.scenario.policies.immigration.mode='none';
 const hall=sim.buildings.find(b=>b.type==='hall');hall.progress=1;hall.stage='complete';
 sim.resources.wood=1000;sim.resources.stone=1000;
 const plan=sim.grid.frontierLayoutPlan.reservedSupport;
 const depotCorridor=(t)=>t.z===12&&t.x>=8&&t.x<=16;
 const clean=(type,x,z,allowRock=false)=>sim.footprintCells(type,x,z,0).every(t=>t&&t.type!=='water'&&(allowRock||t.type!=='rock')&&!t.build&&!t.road&&!t.roadSite&&!depotCorridor(t));
 function find(type,allowRock=false){let best=null;for(let x=-9;x<=9;x++)for(let z=-9;z<=9;z++){if(clean(type,x,z,allowRock)){const d=Math.hypot(x-1.8,z-1.8);if(!best||d<best.d)best={x,z,d};}}return best&&[best.x,best.z];}
 function place(type,pref=null,allowRock=false){let p=pref;if(!p)p=find(type,allowRock);if(!p)throw Error('no site '+type);if(!clean(type,p[0],p[1],allowRock))throw Error('unclean '+type+' '+p);sim.seedBuild(type,p[0],p[1]);return sim.buildings.at(-1);}
 function placeApi(type){const sites=api.sites(type,1000);for(const p of sites){if(clean(type,p[0],p[1],true)){sim.seedBuild(type,p[0],p[1]);return sim.buildings.at(-1);}}throw Error('no clean api site '+type);}
 function placeMany(type,count){let placed=0;const sites=api.sites(type,1000);for(const p of sites){if(clean(type,p[0],p[1],true)){sim.seedBuild(type,p[0],p[1]);placed++;if(placed>=count)return;}}while(placed<count){place(type,null,true);placed++;}}
 function placePit(){let best=null;for(let x=-9;x<=9;x++)for(let z=-9;z<=9;z++){if(!clean('stonePit',x,z,true))continue;const cells=sim.footprintCells('stonePit',x,z,0);const rc=cells.filter(t=>t&&t.type==='rock').length;if(rc>0&&(!best||rc>best.rc))best={x,z,rc};}if(!best)throw Error('no rock pit site');sim.seedBuild('stonePit',best.x,best.z);return sim.buildings.at(-1);}
 place('lumber',plan.lumber,true);place('woodcutter',plan.woodcutter,true);place('gather',sim.grid.frontierLayoutPlan.selectedCamp,true);place('mine',plan.mine,true);place('blacksmith',plan.blacksmith,true);placeApi('fisher');
 const houseWanted=Math.ceil(P/3);let houses=0;
 for(const tz of [0,3,6,9,12]){for(const tx of [12,15,18]){if(houses>=houseWanted)break;if(clean('house',tx-10,tz-10,false)){sim.seedBuild('house',tx-10,tz-10);houses++;}}}
 for(let tx=1;tx<20&&houses<houseWanted;tx++)for(let tz=1;tz<20&&houses<houseWanted;tz++){if(clean('house',tx-10,tz-10,false)){sim.seedBuild('house',tx-10,tz-10);houses++;}}
 if(houses<houseWanted)throw Error(`houses ${houses}/${houseWanted}`);
 let plots=Math.max(9,Math.round(1.2*P)),n=0;
 for(const tz of [6,8,10,12,14,16,18,20]){for(let tx=0;tx<=9&&n<plots;tx++){if(clean('plot',tx-10,tz-10,false)){sim.seedBuild('plot',tx-10,tz-10);n++;}}}
 for(let tx=0;tx<21&&n<plots;tx++)for(let tz=6;tz<21&&n<plots;tz++){if(clean('plot',tx-10,tz-10,false)){sim.seedBuild('plot',tx-10,tz-10);n++;}}
 if(n<plots)throw Error(`plots ${n}/${plots}`);
 placePit();placeMany('mill',1);placeMany('bakery',1);placeMany('tailor',1);placeMany('hunter',1);
 for(const t of sim.grid)if(t.type==='grass'&&!t.build){t.road=true;t.roadPaidWood=0;}
 return {sim,api,plots,houses};
}

const cloneMap=m=>Object.fromEntries(Object.entries(m).map(([k,v])=>[k,v]));
const mapDelta=(a,b)=>{const out={};for(const k of new Set([...Object.keys(a||{}),...Object.keys(b||{})])){const d=+((b[k]||0)-(a[k]||0)).toFixed(6);if(Math.abs(d)>1e-9)out[k]=d;}return out;};
const num=(x,d=3)=>+Number(x||0).toFixed(d);
function snapTotals(T){return {ticks:T.ticks,tooledTicks:T.tooledTicks,workSecAll:T.workSecAll,workSecTooled:T.workSecTooled,wearReq:T.wearReq,wearCharged:T.wearCharged,toolsSpent:T.toolsSpent,savedSec:T.savedSec,covSum:T.covSum,covTicks:T.covTicks,covMin:T.covMin,covMax:T.covMax,covChanges:T.covChanges,actions:T.actions,actionsByType:cloneMap(T.actionsByType),workByType:cloneMap(T.workByType),workBySector:cloneMap(T.workBySector),wearByType:cloneMap(T.wearByType),wearBySector:cloneMap(T.wearBySector),toolsSpentByType:cloneMap(T.toolsSpentByType),toolsSpentBySector:cloneMap(T.toolsSpentBySector),usersMax:T.usersMax};}

export function runCase(P,group,years=YEARS,tau=6){
 if(!GROUPS.includes(group))throw Error('bad group '+group);
 const t0=Date.now();
 const {sim,api}=buildTown(P,group,tau);
 Object.assign(sim.resources,{wood:12,stone:0,firewood:typeof sim.p2.fuelCover?.target==='function'?sim.p2.fuelCover.target():6,ore:0,leather:0,clothes:0,health:100,happiness:100});
 for(const k of Object.keys(sim.resources.foodTypes))sim.resources.foodTypes[k]=P;
 sim.resources.foodTypes.grain=P*2;
 sim.raidTimer=1e9;
 while(sim.villagers.length<P)sim.spawnVillager();
 for(const b of sim.buildings){if(!['hall','plot','house'].includes(b.type)){b.priority=3;b.staffLimit=sim.buildingDefs[b.type]?.jobs??0;}}
 sim.resources.autoFarm=true;
 const posts=sim.p2.tools.posts();
 const toolStart=typeof sim.p2ToolAutoTarget==='function'?sim.p2ToolAutoTarget(posts):Math.max(30,posts+1);
 sim.resources.tools=toolStart;
 const initial={posts,toolStart,toolWear:sim.resources.toolWear||0,tools:sim.resources.tools};
 const yearly=[];let prev=snapTotals(sim.p2.__totals);let prevDel={tools:0,ore:0,stone:0};
 for(let y=0;y<years;y++){
  let covSampleSum=0,covSampleN=0,covSampleMin=9,covSampleMax=0;
  for(let step=0;step<YEAR_SECONDS/DT;step++){
   sim.resources.health=100;sim.resources.happiness=100;
   if(sim.resources.wood<10)sim.resources.wood=10;
   const ft=Object.values(sim.resources.foodTypes).reduce((a,b)=>a+b,0);
   if(ft<P*2)sim.resources.foodTypes.grain=(sim.resources.foodTypes.grain||0)+(P*2-ft);
   api.advance(DT);
   const users=sim.p2.tools.actual();
   if(users>0){const c=sim.p2.tools.coverage();covSampleSum+=c;covSampleN++;covSampleMin=Math.min(covSampleMin,c);covSampleMax=Math.max(covSampleMax,c);}
  }
  const cur=snapTotals(sim.p2.__totals);
  const del={tools:sim.deliveries.tools||0,ore:sim.deliveries.ore||0,stone:sim.deliveries.stone||0};
  const actionsByType=mapDelta(prev.actionsByType,cur.actionsByType);
  const workByType=mapDelta(prev.workByType,cur.workByType);
  const workBySector=mapDelta(prev.workBySector,cur.workBySector);
  const wearByType=mapDelta(prev.wearByType,cur.wearByType);
  const wearBySector=mapDelta(prev.wearBySector,cur.wearBySector);
  const toolsSpentByType=mapDelta(prev.toolsSpentByType,cur.toolsSpentByType);
  const toolsSpentBySector=mapDelta(prev.toolsSpentBySector,cur.toolsSpentBySector);
  const ticks=cur.ticks-prev.ticks, tooledTicks=cur.tooledTicks-prev.tooledTicks;
  const wearReq=cur.wearReq-prev.wearReq, wearCharged=cur.wearCharged-prev.wearCharged, savedSec=cur.savedSec-prev.savedSec;
  const toolsSpent=cur.toolsSpent-prev.toolsSpent;
  const blacksmithActions=actionsByType.blacksmith||0, mineActions=actionsByType.mine||0, stonePitActions=actionsByType.stonePit||0;
  yearly.push({
   year:y+1,
   actions:cur.actions-prev.actions,
   actionsByType:Object.fromEntries(Object.entries(actionsByType).map(([k,v])=>[k,num(v,2)])),
   toolWorkSec:num(cur.workSecTooled-prev.workSecTooled,2),
   workSecAll:num(cur.workSecAll-prev.workSecAll,2),
   wearReq:num(wearReq,3),wearCharged:num(wearCharged,3),missingWear:num(wearReq-wearCharged,3),
   toolsConsumed:num(toolsSpent,3),toolsNominal:num(wearReq/40,3),
   toolsDelivered:num((del.tools-prevDel.tools),3),
   oreDelivered:num((del.ore-prevDel.ore),3),
   stoneDelivered:num((del.stone-prevDel.stone),3),
   blacksmithActions,mineActions,stonePitActions,
   savedSec:num(savedSec,2),
   savedPerWearCharged:wearCharged>1e-9?num(savedSec/wearCharged,3):null,
   coverageActiveAvg:tooledTicks?num((cur.covSum-prev.covSum)/(cur.covTicks-prev.covTicks),3):null,
   coverageActiveMin:(cur.covTicks-prev.covTicks)?num(cur.covMin,3):null,
   coverageActiveMax:(cur.covTicks-prev.covTicks)?num(cur.covMax,3):null,
   coverageStepAvg:covSampleN?num(covSampleSum/covSampleN,3):null,
   coverageStepMin:covSampleN?num(covSampleMin,3):null,
   coverageStepMax:covSampleN?num(covSampleMax,3):null,
   coverageChanges:cur.covChanges-prev.covChanges,
   activeToolUsersMax:Math.max(0,cur.usersMax),
   posts:sim.p2.tools.posts(),
   toolsStock:num(sim.resources.tools,3),toolWearEnd:num(sim.resources.toolWear,3),
   oreStock:num(sim.resources.ore,3),stoneStock:num(sim.resources.stone,3),
   woodStock:num(sim.resources.wood,3),foodStock:num(Object.values(sim.resources.foodTypes).reduce((a,b)=>a+b,0),2),
   workByType:Object.fromEntries(Object.entries(workByType).map(([k,v])=>[k,num(v,1)])),
   workBySector:Object.fromEntries(Object.entries(workBySector).map(([k,v])=>[k,num(v,1)])),
   wearByType:Object.fromEntries(Object.entries(wearByType).map(([k,v])=>[k,num(v,3)])),
   wearBySector:Object.fromEntries(Object.entries(wearBySector).map(([k,v])=>[k,num(v,3)])),
   toolsSpentByType:Object.fromEntries(Object.entries(toolsSpentByType).map(([k,v])=>[k,num(v,3)])),
   toolsSpentBySector:Object.fromEntries(Object.entries(toolsSpentBySector).map(([k,v])=>[k,num(v,3)])),
   elapsedMs:Date.now()-t0
  });
  prev=cur;prevDel=del;
 }
 const cumulative=snapTotals(sim.p2.__totals);
 const sum=(a,key)=>a.reduce((n,r)=>n+(r[key]||0),0);
 const windows={};
 for(const H of [3,5,10])if(H<=years){
  const ys=yearly.slice(H-3,H); // 稳态窗口：第 H-2..H 年（去掉第1年启动）
  const all=yearly.slice(0,H);
  const activeWeighted=sum(ys,'toolWorkSec')>0?ys.reduce((n,r)=>n+(r.coverageActiveAvg||0)*r.toolWorkSec,0)/sum(ys,'toolWorkSec'):null;
  const stepWeighted=(()=>{let s=0,n=0;for(const r of ys){if(r.coverageStepAvg!=null){s+=r.coverageStepAvg;n++;}}return n?s/n:null;})();
  windows['H'+H]={
   horizonYears:H,
   steadyWindow:[H-2,H],
   cumulativeToolsConsumed:num(sum(all,'toolsConsumed'),3),
   cumulativeToolsDelivered:num(sum(all,'toolsDelivered'),3),
   cumulativeWearCharged:num(sum(all,'wearCharged'),3),
   cumulativeSavedSec:num(sum(all,'savedSec'),2),
   cumulativeStoneDelivered:num(sum(all,'stoneDelivered'),3),
   cumulativeBlacksmithActions:sum(all,'blacksmithActions'),
   cumulativeMineActions:sum(all,'mineActions'),
   cumulativeStonePitActions:sum(all,'stonePitActions'),
   steadyAnnualToolsConsumed:num(sum(ys,'toolsConsumed')/3,3),
   steadyAnnualToolsNominal:num(sum(ys,'toolsNominal')/3,3),
   steadyAnnualToolsDelivered:num(sum(ys,'toolsDelivered')/3,3),
   steadyAnnualStoneDelivered:num(sum(ys,'stoneDelivered')/3,3),
   steadyAnnualBlacksmithActions:num(sum(ys,'blacksmithActions')/3,2),
   steadyAnnualMineActions:num(sum(ys,'mineActions')/3,2),
   steadyAnnualStonePitActions:num(sum(ys,'stonePitActions')/3,2),
   steadySavedSecPerYear:num(sum(ys,'savedSec')/3,2),
   steadyCoverageActiveAvg:activeWeighted==null?null:num(activeWeighted,3),
   steadyCoverageStepAvg:stepWeighted==null?null:num(stepWeighted,3),
   steadySavedPerWearCharged:sum(ys,'wearCharged')>1e-9?num(sum(ys,'savedSec')/sum(ys,'wearCharged'),3):null,
   grossSavedPerTool:(()=>{const w=sum(ys,'wearCharged');return w>1e-9?num(40*sum(ys,'savedSec')/w,2):null;})(),
   netSavedPerToolTransport:(()=>{const w=sum(ys,'wearCharged');return w>1e-9?num(40*sum(ys,'savedSec')/w-45.11,2):null;})(),
   netSavedPerToolStation:(()=>{const w=sum(ys,'wearCharged');return w>1e-9?num(40*sum(ys,'savedSec')/w-33.33,2):null;})(),
   steadyWorkBySector:(()=>{const out={};for(const r of ys)for(const [k,v] of Object.entries(r.workBySector))out[k]=(out[k]||0)+v/3;return Object.fromEntries(Object.entries(out).map(([k,v])=>[k,num(v,1)]).sort((a,b)=>b[1]-a[1]));})(),
   steadyActionsByType:(()=>{const out={};for(const r of ys)for(const [k,v] of Object.entries(r.actionsByType))out[k]=(out[k]||0)+v/3;return Object.fromEntries(Object.entries(out).map(([k,v])=>[k,num(v,2)]).sort((a,b)=>b[1]-a[1]));})(),
   steadyWearByType:(()=>{const out={};for(const r of ys)for(const [k,v] of Object.entries(r.wearByType||{}))out[k]=(out[k]||0)+v/3;return Object.fromEntries(Object.entries(out).map(([k,v])=>[k,num(v,3)]).sort((a,b)=>b[1]-a[1]));})(),
   steadyWearBySector:(()=>{const out={};for(const r of ys)for(const [k,v] of Object.entries(r.wearBySector||{}))out[k]=(out[k]||0)+v/3;return Object.fromEntries(Object.entries(out).map(([k,v])=>[k,num(v,3)]).sort((a,b)=>b[1]-a[1]));})(),
   steadyToolsSpentBySector:(()=>{const out={};for(const r of ys)for(const [k,v] of Object.entries(r.toolsSpentBySector||{}))out[k]=(out[k]||0)+v/3;return Object.fromEntries(Object.entries(out).map(([k,v])=>[k,num(v,3)]).sort((a,b)=>b[1]-a[1]));})(),
   steadyToolIndustryWearPoints:(()=>{let w=0;for(const r of ys)w+=((r.wearBySector?.['矿冶']||0))/3;return num(w,3);})(),steadyToolIndustryToolsSpent:(()=>{let w=0;for(const r of ys)w+=((r.toolsSpentBySector?.['矿冶']||0))/3;return num(w,3);})()
  };
 }
 const result={P,group,tau,seed:SEED,years,dt:DT,yearSeconds:YEAR_SECONDS,plots:sim.buildings.filter(b=>b.type==='plot').length,houses:sim.buildings.filter(b=>b.type==='house').length,initial,end:{tools:num(sim.resources.tools,3),toolWear:num(sim.resources.toolWear,3),deliveries:{tools:num(sim.deliveries.tools,3),ore:num(sim.deliveries.ore,3),stone:num(sim.deliveries.stone,3)},endPop:sim.villagers.length,ageSeconds:num(sim.gameTime,1)},windows,yearly,elapsedMs:Date.now()-t0};
 return result;
}

function meta(){
 let head='unknown',tree='unknown',dirty='unknown';
 try{head=execFileSync('git',['rev-parse','HEAD'],{cwd:REPO,encoding:'utf8'}).trim();tree=execFileSync('git',['rev-parse','HEAD^{tree}'],{cwd:REPO,encoding:'utf8'}).trim();dirty=execFileSync('git',['status','--porcelain','--','src','experiments/game-api.mjs'],{cwd:REPO,encoding:'utf8'}).trim()||'clean';}catch{}
 let buildHash='missing';try{buildHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO,'frosthold-threejs.html'))).digest('hex');}catch{}
 return {generatedAt:new Date().toISOString(),seed:SEED,yearSeconds:YEAR_SECONDS,dt:DT,head,tree,sourceStatus:dirty,htmlSha256:buildHash,node:process.version};
}

function parseArgs(argv){const o={};for(const a of argv){if(a.startsWith('--')&&!a.includes('=')){o[a.slice(2)]=true;continue;}const m=/^--([^=]+)=(.*)$/.exec(a);if(m)o[m[1]]=m[2];}return o;}
const isMain=process.argv[1]&&path.resolve(process.argv[1])===path.resolve(import.meta.filename);
if(isMain){
 const args=parseArgs(process.argv.slice(2));
 if(args['merge-all']){
  const out=args.out||path.join(REPO,'experiments/fixtures/tool-efficiency-unification/results.json');
  const runs=[];
  for(const p of [10,30,50])for(const group of GROUPS){
   const file=path.join(REPO,`experiments/fixtures/tool-efficiency-unification/P${p}-${group}.json`);
   const r=JSON.parse(fs.readFileSync(file,'utf8'));
   runs.push(r);
  }
  fs.mkdirSync(path.dirname(out),{recursive:true});
  fs.writeFileSync(out,JSON.stringify({meta:meta(),runs},null,2));
  console.log('merged',runs.length,'runs ->',out);
  process.exit(0);
 }
 const p=Number(args.p||10), group=args.group||'old_action', years=Number(args.years||YEARS), tau=Number(args.tau||6);
 if(!GROUPS.includes(group))throw Error('bad --group '+group);
 if(!(Number.isFinite(tau)&&tau>0))throw Error('bad --tau '+tau);
 const out=args.out||path.join(REPO,`experiments/fixtures/tool-efficiency-unification/P${p}-${group}${tau===6?'':`-tau${tau}`}.json`);
 const t0=Date.now();
 const result=runCase(p,group,years,tau);
 fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify({meta:meta(),...result},null,2));
 console.log('wrote',out,'elapsed',((Date.now()-t0)/1000).toFixed(1)+'s','steady3',JSON.stringify(result.windows.H3&&{tools:result.windows.H3.steadyAnnualToolsConsumed,cov:result.windows.H3.steadyCoverageActiveAvg,stone:result.windows.H3.steadyAnnualStoneDelivered,bs:result.windows.H3.steadyAnnualBlacksmithActions}));
}
