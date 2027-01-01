// 工具工时磨损候选模型探针（独立实验，不修改生产规则或构建产物）。
// 目的：把“每累计 6 个等效工具作业秒产生 1 点磨损”的连续积分模型接入无头模拟，
// 验证部分覆盖率/覆盖率变化、特殊工种采石场、作业中断，以及工具生产反馈。
// 模型：
//   worktime  : dW/dt = cov / 6（所有工具岗位；采石场也按同一作业秒率）
//   benefit   : dW/dt = cov / 6（标准 η 岗位）或 cov / 4（采石场：实际节省率不是 2/3 cov 而是 cov）
//   两者仅在采石场等非标准 η 工种上不同；标准岗位下 S=(2/3)cov*T 且 W=cov*T/6，S/W=4。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';

const SEED=11, YEAR_SECONDS=360, DT=0.5, REPO=path.resolve(import.meta.dirname,'..');

export function algebraProbe(){
 const rows=[];
 for(const c of [0,0.25,0.5,0.75,1]){
  for(const base of [5,6,12]){
   const eta=0.6+0.4*c;
   const T=base/eta;
   const saved=base/0.6-T;
   const wear=c*T/6;
   const ratio=wear>0?saved/wear:null;
   rows.push({kind:'standard',base,cov:c,actualSec:+T.toFixed(6),savedSec:+saved.toFixed(6),wear:+wear.toFixed(6),ratio:ratio==null?null:+ratio.toFixed(6),actionsPerTool:wear>0?+(40/wear).toFixed(4):null,grossSavedPerTool:wear>0?+(saved*40/wear).toFixed(4):null});
  }
 }
 for(const c of [0,0.25,0.5,0.75,1]){
  const T=24/(1+c), saved=24-T;
  const workWear=c*T/6, benefitWear=saved/4;
  rows.push({kind:'stonePit',base:12,cov:c,actualSec:+T.toFixed(4),savedSec:+saved.toFixed(4),workWear:+workWear.toFixed(6),benefitWear:+benefitWear.toFixed(6),workRatio:workWear>0?+(saved/workWear).toFixed(6):null,benefitRatio:benefitWear>0?+(saved/benefitWear).toFixed(6):null,actionsPerToolWork:workWear>0?+(40/workWear).toFixed(4):null,actionsPerToolBenefit:benefitWear>0?+(40/benefitWear).toFixed(4):null});
 }
 return rows;
}

export function injectWearSource(source){
 let s=source, n=0;
 function replaceOnce(anchor,repl){const idx=s.indexOf(anchor);if(idx<0)throw new Error('missing anchor: '+anchor.slice(0,80));if(s.indexOf(anchor,idx+1)>=0)throw new Error('ambiguous anchor: '+anchor.slice(0,80));s=s.slice(0,idx)+repl+s.slice(idx+anchor.length);n++;}
 replaceOnce('advanceProductionClock(v,interval,increment);',"advanceProductionClock(v,interval,increment);p2.__wearTick?.(v,dt,'working');");
 replaceOnce("else{o.progress=Math.min(1,o.progress+dt/(o.kind==='rock'?surfaceRockWorkSeconds(v):entityMaterialsEnabled()?toolSpeedWorkInterval(v):3.2));b.clearProgress=o.progress;", "else{o.progress=Math.min(1,o.progress+dt/(o.kind==='rock'?surfaceRockWorkSeconds(v):entityMaterialsEnabled()?toolSpeedWorkInterval(v):3.2));b.clearProgress=o.progress;p2.__wearTick?.(v,dt,'clearingSite');");
 replaceOnce('q.workTime=(q.workTime||0)+dt;q.progress=Math.min(1,(q.progress||0)+dt/surfaceRockWorkSeconds(v));setBoulderProgress(q.t,q.progress);','q.workTime=(q.workTime||0)+dt;q.progress=Math.min(1,(q.progress||0)+dt/surfaceRockWorkSeconds(v));setBoulderProgress(q.t,q.progress);p2.__wearTick?.(v,dt,\'workingRock\');');
 replaceOnce('q.workTime+=dt;\n    q.progress=Math.min(1,q.progress+dt/(entityMaterialsEnabled()?toolSpeedWorkInterval(v):3.2));','q.workTime+=dt;\n    q.progress=Math.min(1,q.progress+dt/(entityMaterialsEnabled()?toolSpeedWorkInterval(v):3.2));p2.__wearTick?.(v,dt,\'workingRock\');');
 if(n!==4)throw new Error('instrumented anchors '+n);
 return s;
}

export function continuousPatch(mode){
 if(!['worktime','benefit'].includes(mode))throw new Error('bad continuous mode '+mode);
 return `
{
 const __rawAfter=p2.afterCycle;
 p2.__probeMode=${JSON.stringify(mode)};
 p2.__actions=[];p2.__log={totalTicks:0,workSec:0,wearReq:0,charged:0,saved:0,byType:{},byYear:[]};
 p2.__covStats={last:null,changes:0,min:9,max:0};
 for(let y=0;y<3;y++)p2.__log.byYear.push({ticks:0,workSec:0,wearReq:0,charged:0,saved:0});
 p2.afterCycle=function(v,b,wear,action){
  p2.__actions.push({t:gameTime,type:b?.type||(v?.job?.type||'clear'),action:action??'legacy',discreteWear:Number(wear)||0,cov:p2.tools.coverage(),users:p2.tools.actual(),stock:resources.tools});
  return undefined; // continuous mode replaces discrete wear completely
 };
 p2.__wearTick=function(v,dt,phase){
  if(!toolUsingWorker(v))return;
  const b=v.job;if(!b)return;
  let type=b.type;
  if(!type)type=b.trees?'clearTree':b.t?'surfaceRock':'unknown';
  const cov=p2.tools.coverage();
  const cs=p2.__covStats;
  if(cs.last==null||Math.abs(cov-cs.last)>1e-9)cs.changes++;
  cs.last=cov;cs.min=Math.min(cs.min,cov);cs.max=Math.max(cs.max,cov);
  const stone=type==='stonePit';
  const wearRate=p2.__probeMode==='benefit'&&stone?cov/4:cov/6;
  const savedRate=stone?cov:(2/3)*cov;
  const wear=wearRate*dt,saved=savedRate*dt;
  const bw=resources.toolWear||0,bt=resources.tools||0;
  if(wear>0)__rawAfter.call(p2,v,null,wear,null);
  const aw=resources.toolWear||0,at=resources.tools||0;
  let charged=(aw-bw)+(bt-at)*40;if(charged<0)charged+=40;
  const yr=Math.min(2,Math.floor(Math.max(0,gameTime)/${YEAR_SECONDS}));
  const L=p2.__log;L.totalTicks++;L.workSec+=dt;L.wearReq+=wear;L.charged+=charged;L.saved+=saved;
  const Y=L.byYear[yr];Y.ticks++;Y.workSec+=dt;Y.wearReq+=wear;Y.charged+=charged;Y.saved+=saved;
  const A=L.byType[type]??={ticks:0,workSec:0,wearReq:0,charged:0,saved:0,covMin:9,covMax:0};
  A.ticks++;A.workSec+=dt;A.wearReq+=wear;A.charged+=charged;A.saved+=saved;A.covMin=Math.min(A.covMin,cov);A.covMax=Math.max(A.covMax,cov);
 };
 const __sow=sowBed;
 sowBed=function(b,bed){
  p2.__actions.push({t:gameTime,type:b?.type||'plot',action:'sow',discreteWear:0,cov:p2.tools.coverage(),users:p2.tools.actual(),stock:resources.tools});
  return __sow.apply(this,arguments);
 };
}
`;
}

function probeBoot(mode){
 const isC=mode==='worktime'||mode==='benefit';
 const o={tutorial:false};
 if(isC){o.sourcePatch=injectWearSource;o.experimentPatch=continuousPatch(mode);}
 return bootGame(SEED,o);
}

function prepMini(sim,mode){
 const cast=sim;
 cast.scenario.policies.immigration.mode='none';
 const hall=cast.buildings.find(b=>b.type==='hall');hall.progress=1;hall.stage='complete';
 cast.resources.wood=1000;cast.resources.stone=1000;
 const plan=cast.grid.frontierLayoutPlan;
 Object.assign(cast.resources,{wood:12,stone:0,firewood:8,ore:0,leather:0,clothes:0,health:100,happiness:100});
 for(const k of Object.keys(cast.resources.foodTypes))cast.resources.foodTypes[k]=50;
 cast.resources.tools=0;
 if(typeof cast.p2.familyGrowthTick==='function')cast.p2.familyGrowthTick=()=>{};
 return {hall,plan};
}

function paveMini(sim){for(const t of sim.grid)if(t.type==='grass'&&!t.build){t.road=true;t.roadPaidWood=0;}}

function tickMini(sim,seconds,onStep){
 const steps=Math.round(seconds/DT);
 for(let i=0;i<steps;i++){
  if(sim.resources.wood<10)sim.resources.wood=10;
  sim.resources.health=100;sim.resources.happiness=100;
  const ft=Object.values(sim.resources.foodTypes).reduce((a,b)=>a+b,0);
  if(ft<100)sim.resources.foodTypes.grain=(sim.resources.foodTypes.grain||0)+(100-ft);
  onStep?.(i);
  sim.api.advance(DT);
 }
}

function summarizeContinuous(sim){
 const L=sim.p2.__log, cs=sim.p2.__covStats;
 const byType={};
 for(const [k,v] of Object.entries(L.byType)){
  byType[k]={...v,workSec:+v.workSec.toFixed(2),wearReq:+v.wearReq.toFixed(4),charged:+v.charged.toFixed(4),saved:+v.saved.toFixed(2),savedPerCharged:v.charged>1e-9?+(v.saved/v.charged).toFixed(3):null};
 }
 return {
  mode:sim.p2.__probeMode,totalTicks:L.totalTicks,workSec:+L.workSec.toFixed(2),wearReq:+L.wearReq.toFixed(4),charged:+L.charged.toFixed(4),saved:+L.saved.toFixed(2),
  savedPerCharged:L.charged>1e-9?+(L.saved/L.charged).toFixed(3):null,toolsNominal:+(L.charged/40).toFixed(3),
  covStats:{changes:cs.changes,min:cs.min===9?null:cs.min,max:cs.max},byType,actions:sim.p2.__actions.length,actionTypes:sim.p2.__actions.reduce((m,e)=>{const k=e.type+':'+e.action;m[k]=(m[k]||0)+1;return m;},{}),
  toolStock:sim.resources.tools,toolWear:sim.resources.toolWear,toolWearTail:sim.resources.toolWear==null?null:+Number(sim.resources.toolWear%1).toFixed(4),endPop:sim.villagers.length
 };
}

export function runPartialCoverage(){
 const {sim}=probeBoot('worktime');prepMini(sim);
 const camp=sim.grid.frontierLayoutPlan.selectedCamp;
 sim.seedBuild('gather',camp[0],camp[1]);const b=sim.buildings.at(-1);b.progress=1;b.stage='complete';b.priority=3;b.staffLimit=2;paveMini(sim);
 sim.resources.tools=1;
 const covHist={};let sawPartial=false,sawFull=false;
 tickMini(sim,120,()=>{const c=Number(sim.p2.tools.coverage().toFixed(2));covHist[c]=(covHist[c]||0)+1;if(c>0&&c<1)sawPartial=true;if(c===1)sawFull=true;});
 return {kind:'partialCoverage',sawPartial,sawFull,covHist,result:summarizeContinuous(sim)};
}

export function runInterrupt(){
 const {sim}=probeBoot('worktime');prepMini(sim);
 const camp=sim.grid.frontierLayoutPlan.selectedCamp;
 sim.seedBuild('gather',camp[0],camp[1]);const b=sim.buildings.at(-1);b.progress=1;b.stage='complete';b.priority=3;b.staffLimit=1;paveMini(sim);
 sim.resources.tools=1;
 let interrupted=false,covAtInterrupt=null,wearBefore=0,workSecBefore=0;
 for(let i=0;i<120&&!interrupted;i++){
  tickMini(sim,DT);
  const v=sim.villagers.find(v=>v.job===b&&v.state==='working'&&v.wait>=0.6);
  if(v){const L=sim.p2.__log;wearBefore=L.charged;workSecBefore=L.workSec;covAtInterrupt=sim.p2.tools.coverage();sim.releaseVillager(v);interrupted=true;}
 }
 const actionsAtInterrupt=sim.p2.__actions.length;
 tickMini(sim,10);
 return {kind:'interrupt',interrupted,covAtInterrupt,actionsAtInterrupt,wearBefore:+wearBefore.toFixed(4),workSecBefore:+workSecBefore.toFixed(2),result:summarizeContinuous(sim)};
}

export function runStonePit(mode){
 const {sim}=probeBoot(mode);prepMini(sim);
 // choose the same deterministic rock footprint as the full-town probe: maximize rock cells
 let best=null;
 for(let x=-9;x<=9;x++)for(let z=-9;z<=9;z++){
  const cells=sim.footprintCells('stonePit',x,z,0);
  if(!cells.every(t=>t&&t.type!=='water'&&!t.build&&!t.road))continue;
  const rc=cells.filter(t=>t&&t.type==='rock').length;
  if(rc>0&&(!best||rc>best.rc))best={x,z,rc};
 }
 if(!best)throw new Error('no rock pit site');
 sim.seedBuild('stonePit',best.x,best.z);const b=sim.buildings.at(-1);b.progress=1;b.stage='complete';b.priority=3;b.staffLimit=1;paveMini(sim);
 sim.resources.tools=1;
 let stepsToFirst=null;
 for(let i=0;i<120;i++){
  tickMini(sim,DT);
  if(sim.p2.__actions.length>=1&&stepsToFirst==null)stepsToFirst=(i+1)*DT;
  if(sim.p2.__actions.length>=1&&i>(stepsToFirst/DT)+10)break;
 }
 const res=summarizeContinuous(sim);
 return {kind:'stonePit',mode,stepsToFirst,result:res,perAction:{charged:sim.p2.__actions.length?+(res.charged/sim.p2.__actions.length).toFixed(3):null,saved:sim.p2.__actions.length?+(res.saved/sim.p2.__actions.length).toFixed(3):null,ratio:sim.p2.__actions.length?+(res.saved/res.charged).toFixed(3):null}};
}


export function runCoverageJump(){
 const {sim}=probeBoot('worktime');prepMini(sim);
 const camp=sim.grid.frontierLayoutPlan.selectedCamp;
 sim.seedBuild('gather',camp[0],camp[1]);const b=sim.buildings.at(-1);b.progress=1;b.stage='complete';b.priority=3;b.staffLimit=2;paveMini(sim);
 sim.resources.tools=1;
 const snap=()=>{const L=sim.p2.__log;return {ticks:L.totalTicks,workSec:L.workSec,charged:L.charged,saved:L.saved,cov:sim.p2.tools.coverage(),tools:sim.resources.tools};};
 tickMini(sim,30);const before=snap();
 sim.resources.tools=2; // 模拟铁匠铺工具送达：库存 1→2，两名工人覆盖率 0.5→1
 tickMini(sim,30);const after=snap();
 const phase=(a,b)=>{const dw=b.workSec-a.workSec,dc=b.charged-a.charged,ds=b.saved-a.saved;return {ticks:b.ticks-a.ticks,workSec:+dw.toFixed(2),charged:+(dc).toFixed(4),saved:+ds.toFixed(2),chargedPerWorkSec:dw>0?+(dc/dw).toFixed(4):null,savedPerWorkSec:dw>0?+(ds/dw).toFixed(4):null,savedPerCharged:dc>1e-9?+(ds/dc).toFixed(3):null};};
 return {kind:'coverageJump',before:{cov:+before.cov.toFixed(3),tools:before.tools},after:{cov:+after.cov.toFixed(3),tools:after.tools},phase1:phase({workSec:0,charged:0,saved:0,ticks:0},before),phase2:phase(before,after),result:summarizeContinuous(sim)};
}

export function runToolConsumptionFeedback(){
 const {sim}=probeBoot('worktime');prepMini(sim);
 const camp=sim.grid.frontierLayoutPlan.selectedCamp;
 sim.seedBuild('gather',camp[0],camp[1]);const b=sim.buildings.at(-1);b.progress=1;b.stage='complete';b.priority=3;b.staffLimit=2;paveMini(sim);
 sim.resources.tools=1;sim.resources.toolWear=39; // 再累计 1 点即扣掉唯一工具
 let consumedAt=null;
 for(let i=0;i<160&&consumedAt==null;i++){
  tickMini(sim,DT);
  if(sim.resources.tools===0)consumedAt=+sim.gameTime.toFixed(1);
 }
 const atConsume={t:consumedAt,tools:sim.resources.tools,toolWear:sim.resources.toolWear,charged:sim.p2.__log.charged,cov:sim.p2.tools.coverage()};
 tickMini(sim,20);
 return {kind:'toolConsumptionFeedback',consumedAt,atConsume:{...atConsume,charged:+atConsume.charged.toFixed(4),toolWear:+Number(atConsume.toolWear).toFixed(4),cov:+atConsume.cov.toFixed(3)},after:{charged:+sim.p2.__log.charged.toFixed(4),tools:sim.resources.tools,toolWear:+Number(sim.resources.toolWear).toFixed(4),cov:+sim.p2.tools.coverage().toFixed(3),workSec:+sim.p2.__log.workSec.toFixed(2)},result:summarizeContinuous(sim)};
}

function meta(){
 let head='unknown',tree='unknown',dirty='unknown';
 try{head=execFileSync('git',['rev-parse','HEAD'],{cwd:REPO,encoding:'utf8'}).trim();tree=execFileSync('git',['rev-parse','HEAD^{tree}'],{cwd:REPO,encoding:'utf8'}).trim();dirty=execFileSync('git',['status','--porcelain','--','src','experiments/game-api.mjs'],{cwd:REPO,encoding:'utf8'}).trim()||'clean';}catch{}
 let buildHash='missing';try{buildHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO,'frosthold-threejs.html'))).digest('hex');}catch{}
 return {generatedAt:new Date().toISOString(),seed:SEED,advanceStep:DT,worldDt:0.05,head,tree,sourceStatus:dirty,htmlSha256:buildHash,node:process.version};
}

export function runAll(){
 const out={meta:meta(),algebra:algebraProbe(),micro:{partialCoverage:runPartialCoverage(),interrupt:runInterrupt(),stonePit:{worktime:runStonePit('worktime'),benefit:runStonePit('benefit')},coverageJump:runCoverageJump(),toolConsumptionFeedback:runToolConsumptionFeedback()}};
 return out;
}

const isMain=process.argv[1]&&path.resolve(process.argv[1])===path.resolve(import.meta.filename);
if(isMain){
 const args=Object.fromEntries(process.argv.slice(2).map(a=>{const m=/^--([^=]+)=(.*)$/.exec(a);return m?[m[1],m[2]]:[a.slice(2),true];}));
 const outPath=args.out||path.join(REPO,'experiments/fixtures/tool-worktime-probe/results.json');
 const t0=Date.now();const data=runAll();
 fs.mkdirSync(path.dirname(outPath),{recursive:true});fs.writeFileSync(outPath,JSON.stringify(data,null,2));
 console.log('wrote',outPath,'in',Date.now()-t0,'ms');
 console.log('partial',JSON.stringify({covHist:data.micro.partialCoverage.covHist,savedPerCharged:data.micro.partialCoverage.result.savedPerCharged,charged:data.micro.partialCoverage.result.charged,actions:data.micro.partialCoverage.result.actions}));
 console.log('interrupt',JSON.stringify({interrupted:data.micro.interrupt.interrupted,actions:data.micro.interrupt.actionsAtInterrupt,wearBefore:data.micro.interrupt.wearBefore,charged:data.micro.interrupt.result.charged}));
 console.log('coverageJump',JSON.stringify({before:data.micro.coverageJump.before,after:data.micro.coverageJump.after,phase1:data.micro.coverageJump.phase1,phase2:data.micro.coverageJump.phase2}));
 console.log('consume',JSON.stringify({consumedAt:data.micro.toolConsumptionFeedback.consumedAt,at:data.micro.toolConsumptionFeedback.atConsume,after:data.micro.toolConsumptionFeedback.after}));
 console.log('pit worktime',JSON.stringify(data.micro.stonePit.worktime.perAction),'pit benefit',JSON.stringify(data.micro.stonePit.benefit.perAction));
}
