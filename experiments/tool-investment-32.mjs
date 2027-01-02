// 32 人合法中期存档的工具产业投资回报实验（首年完整农业周期）。
// 起点：experiments/fixtures/warehouse-fixture-seed77-12y.json（seed77，合法 storage/food 策略 12 年）
// 对照：no_tool = 合法停用现有矿场/铁匠铺；single = 保持单套矿冶链运行。
// 只读观测 + 合法 GameAPI 操作，不注入资源、不改规则。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const fixturePath=param('snapshot')||path.resolve(import.meta.dirname,'fixtures/warehouse-fixture-seed77-12y.json');
const seconds=Number(param('seconds')||360);
const warmSeconds=Number(param('warm')||0);
const arms=(param('arms')||'no_tool,single').split(',').filter(Boolean);
const outPath=param('out')||path.resolve(import.meta.dirname,'fixtures/tool-investment-32/results.json');
const raw=fs.readFileSync(fixturePath,'utf8');
const fixture=JSON.parse(raw);
assert.equal(fixture.world.seed,77);assert.equal(fixture.world.materialVersion,2);
const round=(v,d=3)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const clone=o=>JSON.parse(JSON.stringify(o));
function sectorOf(role){
 if(String(role).startsWith('transport:')||String(role).startsWith('input:'))return '物流搬运';
 if(String(role).startsWith('construction'))return '建设';
 if(role==='no-task')return '空闲';
 if(role==='farm'||role==='plot')return '农业';
 if(['gather','hunter','fisher','forage'].includes(role))return '采集';
 if(role==='lumber'||role==='woodcutter')return '林业';
 if(role==='mine'||role==='blacksmith')return '矿冶工具';
 if(['mill','bakery','tailor'].includes(role))return '加工';
 if(role==='hall')return '建设与服务';
 return '其他';
}
const OUT_KEYS=['food','grain','flour','bread','wood','firewood','stone','ore','tools','leather','clothes'];
const physical=sim=>Object.fromEntries(['food','wood','stone','ore','tools','grain','flour','bread','firewood','leather','clothes'].map(k=>[k,round(sim.resources[k]??0)]));

// Legal low-tool fork: advance the fixture after legally deactivating the mine/blacksmith.
// No resources are edited; the resulting native save is the only branch root.
let branchRaw=raw,warm=null;
if(warmSeconds>0){
 const {sim,api}=bootGame(77,{nativeRaw:raw,tutorial:false});
 const warmActions=[];
 const before={time:round(sim.gameTime),tools:round(sim.resources.tools||0,2),wear:round(sim.resources.toolWear||0,2),food:round(sim.resources.food||0,2),wood:round(sim.resources.wood||0,2),pop:sim.villagers.length};
 for(const b of sim.buildings.filter(b=>['mine','blacksmith'].includes(b.type)&&!b.removed)){
  if(b.active!==false){const r=api.execute({type:'setActive',buildingId:b.id,active:false});assert.ok(r.ok,JSON.stringify(r));warmActions.push({t:round(sim.gameTime,2),action:{type:'setActive',buildingId:b.id,active:false},ok:true});}
 }
 for(let t=0;t<warmSeconds;t++){const r=api.advance(1);assert.ok(r.ok,JSON.stringify(r));}
 const snap=api.snapshot();assert.ok(snap.saved&&snap.raw,'warm snapshot failed');branchRaw=snap.raw;
 warm={seconds:warmSeconds,warmActions,before,after:{time:round(sim.gameTime),tools:round(sim.resources.tools||0,2),wear:round(sim.resources.toolWear||0,2),food:round(sim.resources.food||0,2),wood:round(sim.resources.wood||0,2),pop:sim.villagers.length},rawSha256:crypto.createHash('sha256').update(branchRaw).digest('hex')};
 console.error('warm low-tool state',JSON.stringify(warm));
}

function runArm(arm){
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(77,{nativeRaw:branchRaw,tutorial:false,ledger});
 const actions=[];
 function act(a){const r=api.execute(a);actions.push({t:round(sim.gameTime,2),action:a,ok:r.ok,error:r.error||null});assert.ok(r.ok,JSON.stringify(r));}
 // Start actions are legal management only; no resources or construction state are touched.
 let industry=sim.buildings.filter(b=>['mine','blacksmith'].includes(b.type)&&!b.removed);
 if(arm==='no_tool'){
  for(const b of industry)if(b.active!==false)act({type:'setActive',buildingId:b.id,active:false});
 }else{
  for(const b of industry)if(b.active===false)act({type:'setActive',buildingId:b.id,active:true});
 }
 const expandTried={mine:false,blacksmith:false};
 let nextExpandAt=5;
 function maybeExpand(){
  if(arm!=='expand'||sim.gameTime+1e-6<nextExpandAt)return;
  nextExpandAt=sim.gameTime+5;
  const o=api.observe();
  const activeTool=o.tools.actualUsers>0?o.tools.actualCoverage:1;
  const stockLow=(Number(o.tools.stock)||0)<Math.max(4,Number(o.tools.actualUsers)||0);
  if(!(activeTool<0.98||stockLow))return;
  for(const type of ['mine','blacksmith']){
   if(expandTried[type])continue;
   const have=sim.buildings.filter(b=>b.type===type&&!b.removed).length;
   if(have>=2){expandTried[type]=true;continue;}
   const legal=api.legalActions({sites:false}).actions.find(a=>a.type==='build'&&a.building===type);
   if(!legal?.allowed)return;
   const sites=api.sites(type,1);
   if(!sites.length)return;
   const [x,z,rot]=sites[0];
   const result=api.execute({type:'build',building:type,x,z,rot});
   actions.push({t:round(sim.gameTime,2),action:{type:'build',building:type,x,z,rot},ok:result.ok,error:result.error||null,source:'expand'});
   if(result.ok)expandTried[type]=true;
   return;
  }
 }
 const start={time:round(sim.gameTime),pop:sim.villagers.length,resources:physical(sim),deliveries:clone(sim.deliveries),tools:clone(api.observe().tools),buildings:industry.map(b=>({id:b.id,type:b.type,active:b.active!==false,x:b.x,z:b.z}))};
 const startEvents=new Set((sim.resources.eventLog||[]).map(e=>e.id));
 const samples=[];
 const adverse={};
 let prevWear=Number(sim.resources.toolWear)||0,wearWraps=0,prevStock=Number(sim.resources.tools)||0,stockDrops=0;
 let minFood=Infinity,minHealth=Infinity,minFirewood=Infinity,minPop=Infinity,maxPop=0,minCoverage=Infinity,minToolStock=Infinity,maxToolStock=0;
 let coverSum=0,coverSamples=0,belowFullSamples=0,actualMultSum=0,actualCoverageSum=0,actualUsersSamples=0;
 function sample(){
  const o=api.observe();
  const cover=Number(o.tools.coverage)||0;
  coverSum+=cover;coverSamples++;if(cover<0.999)belowFullSamples++;
  const actualMult=Number(o.tools.mult)||0;actualMultSum+=actualMult;actualCoverageSum+=Number(o.tools.actualCoverage)||0;if((Number(o.tools.actualUsers)||0)>0)actualUsersSamples++;
  const stock=Number(sim.resources.tools)||0,wear=Number(sim.resources.toolWear)||0;
  if(wear+1e-6<prevWear)wearWraps++;
  if(stock+1e-6<prevStock)stockDrops++;
  prevWear=wear;prevStock=stock;
  minFood=Math.min(minFood,Number(o.resources.food)||0);
  minHealth=Math.min(minHealth,Number(o.population.health)??Infinity);
  minFirewood=Math.min(minFirewood,Number(o.firewood?.housingStock)||0);
  minPop=Math.min(minPop,o.population.count);maxPop=Math.max(maxPop,o.population.count);
  minCoverage=Math.min(minCoverage,cover);minToolStock=Math.min(minToolStock,stock);maxToolStock=Math.max(maxToolStock,stock);
  samples.push({t:round(sim.gameTime,1),season:o.seasonIndex,pop:o.population.count,
   food:round(o.resources.food,2),grain:round(o.resources.grain,2),flour:round(o.resources.flour,2),bread:round(o.resources.bread,2),
   wood:round(o.resources.wood,2),ore:round(o.resources.ore,2),tools:round(stock,2),toolWear:round(wear,2),wearWraps,
   toolsCoverage:round(cover,3),toolsMult:round(o.tools.mult,3),actualUsers:o.tools.actualUsers,actualCoverage:round(o.tools.actualCoverage,3),actualMult:round(o.tools.actualMult,3),toolPosts:o.tools.posts,
   targetDemand:o.production?.targets?.tools?.demand??null,health:round(o.population.health,1),
   firewood:round(o.firewood?.housingStock??0,2),deliveries:Object.fromEntries(OUT_KEYS.map(k=>[k,round(sim.deliveries[k]||0,2)])),
   laborNow:{working:o.labor.working,traveling:o.labor.traveling,idle:o.labor.idle}});
 }
 sample();
 for(let t=0;t<seconds;t++){
  const r=api.advance(1);assert.ok(r.ok,'advance failed '+r.error);
  maybeExpand();
  sample();
  for(const e of sim.resources.eventLog||[])if(!startEvents.has(e.id)&&['food_empty','food_short','firewood_empty_winter','villager_left','health_critical'].includes(e.type)){
   adverse[e.type]=(adverse[e.type]||0)+1;startEvents.add(e.id);
  }
 }
 const end={time:round(sim.gameTime),pop:sim.villagers.length,resources:physical(sim),deliveries:clone(sim.deliveries),tools:clone(api.observe().tools),buildings:sim.buildings.filter(b=>['mine','blacksmith'].includes(b.type)&&!b.removed).map(b=>({id:b.id,type:b.type,active:b.active!==false,progress:round(b.progress,2),workers:(b.workers||[]).length}))};
 const led=ledger.result();
 const roles={};
 for(const p of led.periods)for(const [role,row] of Object.entries(p.byRole||{})){
  const dst=roles[role]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};
  for(const k of Object.keys(dst))dst[k]+=Number(row[k])||0;
 }
 const sector={};
 for(const [role,row] of Object.entries(roles)){
  const k=sectorOf(role);
  const dst=sector[k]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};
  for(const c of Object.keys(dst))dst[c]+=row[c];
 }
 const roundTotals=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([c,n])=>[c,round(n,1)]))]));
 const delta=(k)=>round((Number(end.deliveries[k])||0)-(Number(start.deliveries[k])||0),3);
 return {
  arm,start,
  end:{...end,pop:end.pop},
  outputs:Object.fromEntries(OUT_KEYS.map(k=>[k,delta(k)])),
  toolEconomy:{stockStart:round(Number(start.tools.stock)||0,2),stockEnd:round(end.tools.stock,2),stockMin:round(minToolStock,2),stockMax:round(maxToolStock,2),
   coverageStart:round(start.tools.coverage,3),coverageEnd:round(end.tools.coverage,3),coverageMin:round(minCoverage,3),
   coverageBelowFullShare:round(belowFullSamples/Math.max(1,coverSamples),3),
   toolsDelivered:delta('tools'),oreDelivered:delta('ore'),wearCounterStart:round(Number(start.tools.toolWear)||0,2),wearCounterEnd:round(end.tools.toolWear,2),
   coverageAvg:round(coverSum/Math.max(1,coverSamples),3),actualMultAvg:round(actualMultSum/Math.max(1,coverSamples),3),actualCoverageAvg:round(actualCoverageSum/Math.max(1,coverSamples),3),actualUsersTimeShare:round(actualUsersSamples/Math.max(1,coverSamples),3),
   wearCounterWrapEventsObserved:wearWraps,stockDropSamplesObserved:stockDrops,
   wearLossImplied:round((Number(start.tools.stock)||0)+delta('tools')-Number(end.tools.stock),3)},
  safety:{minFood:round(minFood,2),minFirewood:round(minFirewood,2),minHealth:round(minHealth,1),minPop,maxPop,adverse},
  labor:{roles:roundTotals(roles),sectors:roundTotals(sector),closure:round(led.periods.reduce((n,p)=>n+(Number(p.populationSeconds)||0),0),1)},
  actions,
  samples,
 };
}

const results=arms.map(a=>{console.error('run arm',a,'seconds',seconds);const r=runArm(a);console.error('done',a,'tools',r.toolEconomy.stockStart+'->'+r.toolEconomy.stockEnd,'delivered',r.toolEconomy.toolsDelivered,'coverageAvg',r.toolEconomy.coverageAvg);return r;});
const base=results.find(r=>r.arm==='no_tool');
const summary={kind:'tool-investment-32-legal-midgame',fixture:{path:path.basename(fixturePath),sha256:crypto.createHash('sha256').update(raw).digest('hex'),seed:77,time:fixture.gameTime,pop:results[0]?.start.pop??null},warm,seconds,arms:results.map(r=>({arm:r.arm,toolEconomy:r.toolEconomy,outputs:r.outputs,safety:r.safety,sectors:r.labor.sectors,startBuildings:r.start.buildings,endBuildings:r.end.buildings,actions:r.actions||[]}))};
if(base)summary.deltaVsNoTool=results.filter(r=>r.arm!=='no_tool').map(r=>({arm:r.arm,outputs:Object.fromEntries(OUT_KEYS.map(k=>[k,round((Number(r.outputs[k])||0)-(Number(base.outputs[k])||0),3)])),workSecondsBySector:Object.fromEntries(Object.keys({...r.labor.sectors,...base.labor.sectors}).map(k=>[k,round(((r.labor.sectors[k]?.work||0)+(r.labor.sectors[k]?.haul||0))-((base.labor.sectors[k]?.work||0)+(base.labor.sectors[k]?.haul||0)),1)])),toolsDeliveredDelta:round(r.toolEconomy.toolsDelivered-base.toolEconomy.toolsDelivered,3)}));
fs.mkdirSync(path.dirname(outPath),{recursive:true});
const outText=JSON.stringify({summary,results},null,2)+'\n';
fs.writeFileSync(outPath,outPath.endsWith('.gz')?zlib.gzipSync(outText,{level:9}):outText);
console.log(JSON.stringify(summary,null,2));
console.log('wrote',outPath);
