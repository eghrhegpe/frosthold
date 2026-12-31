// Reproducible experiment; policy implementation copied from the six measured runs.
// NO sim.* access, no world mutation,
// no seedBuild/free builds: gameplay only via GameAPI legalActions/sites/execute/advance,
// observe/explain; native snapshots are evidence, replay is the official branch semantics.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import { bootGame } from './game-api.mjs';

const args=process.argv.slice(2);
const seeds=(args.find(a=>a.startsWith('--seeds='))?.slice(8)||'11').split(',').map(Number);
const modes=(args.find(a=>a.startsWith('--modes='))?.slice(8)||'quick,reserve,industry').split(',');
const out=path.resolve(args.find(a=>a.startsWith('--out='))?.slice(6)||'../population20-evidence');
const HORIZON=1800, PREFIX_MAX=1800, DECISION=15, SAMPLE=5, TARGET=30;
const oldEvidence=path.resolve(args.find(a=>a.startsWith('--previous='))?.slice(11)||fileURLToPath(new URL('./fixtures/population20',import.meta.url)));
const EXPERIMENT_BASE='25c96ce88844329a324a7e2347abddfbe1e25a99';
const EXPERIMENT_HTML='771484538a7c2090cdebe03aab77dd35bff258b16e65580799356f2a6e5cf2d7';
const runtimeHTML=crypto.createHash('sha256').update(fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url))).digest('hex');
const exactBuild=runtimeHTML===EXPERIMENT_HTML;
const smokeOnly=args.includes('--smoke'),prefixOnly=args.includes('--prefix-only');
if(!exactBuild&&!smokeOnly&&!args.includes('--allow-version-change'))throw Error(`Built HTML SHA differs from measured base ${EXPERIMENT_BASE}. Reproduce on that base (see docs), or explicitly pass --allow-version-change for a new experiment.`);
assert.ok(seeds.every(seed=>[11,37].includes(seed)),'Only the two measured synthetic prefixes are provided');

const CONFIG={
 quick:{label:'快速增长',minHealth:75,minCoverage:.75,storageUtil:.91,plotsPerTier:4,maxPlots:40,anticipateFuel:false},
 reserve:{label:'粮储仓容优先',minHealth:85,minCoverage:1,storageUtil:.72,plotsPerTier:6,maxPlots:49,anticipateFuel:true},
 industry:{label:'需求驱动生产工具',minHealth:80,minCoverage:.9,storageUtil:.80,plotsPerTier:5,maxPlots:44,anticipateFuel:true},
};
fs.mkdirSync(out,{recursive:true});
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const sha=v=>crypto.createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
const write=(name,obj)=>fs.writeFileSync(path.join(out,name),JSON.stringify(obj,null,2)+'\n');
const snapshot=(api,name)=>{
 const snap=api.snapshot();assert.ok(snap.saved&&snap.raw,'native save failed');
 fs.writeFileSync(path.join(out,name),snap.raw);
 const raw=JSON.parse(snap.raw),state=structuredClone(raw);
 // Wall-clock identity and save time only; keep RNG, all game fields/trees/building IDs.
 delete state.world.id;delete state.savedAt;
 return {raw,stableHash:sha(state),rawSHA:crypto.createHash('sha256').update(snap.raw).digest('hex')};
};
const of=(o,t)=>o.buildings.filter(b=>b.type===t);
const done=(o,t)=>of(o,t).filter(b=>b.complete&&b.active!==false).length;
const pending=(o,t)=>of(o,t).filter(b=>!b.complete).length;
const anyNonPlot=o=>o.buildings.some(b=>!b.complete&&b.type!=='plot');
const count=o=>o.population.count;
const cover=o=>o.needs.foodCoverageSeconds==null?Infinity:o.needs.foodCoverageSeconds;
const edible=o=>o.resources.food;
const canAffordReserve=(o,wood=0)=>o.resources.wood>=wood;
const grainAnnual=o=>o.needs.annualFoodDemand;
const sample=o=>({t:o.time,year:o.year,season:o.season,seasonIndex:o.seasonIndex,seasonTime:o.seasonTime,pop:count(o),cap:o.population.cap,
 health:o.population.health,happiness:o.population.happiness,growth:o.population.growthBlock.code,
 food:edible(o),grain:o.resources.grain,bread:o.resources.bread,flour:o.resources.flour,wood:o.resources.wood,stone:o.resources.stone,ore:o.resources.ore,
 firewood:o.firewood.housingStock,globalFirewood:o.resources.firewood,fuelTarget:o.firewood.winterTarget,fuelCoverage:o.firewood.coverage,fuelShort:o.firewood.shortfall,
 foodSafe:o.needs.foodOutlook.safe,minForecast:o.needs.foodOutlook.minStock,foodCover:o.needs.foodCoverageSeconds,annualDemand:grainAnnual(o),
 storage:o.storage.used,storageCap:o.storage.cap,storageUtil:o.storage.utilization,
 tools:o.tools.stock,toolPosts:o.tools.posts,toolMult:o.tools.mult,toolCoverage:o.tools.coverage,toolWear:o.tools.toolWear,wearRemainingToLoss:o.tools.wearRemainingToLoss,toolTarget:o.production.targets?.tools??null,
 labor:o.labor,stage:o.buildSequence.index,plots:of(o,'plot').length,beans:of(o,'plot').filter(b=>b.crop==='beans').length,
 houses:of(o,'house').length,completeHouses:done(o,'house'),gather:done(o,'gather'),hunter:done(o,'hunter'),granaries:done(o,'granary')+done(o,'barn'),
 industryDone:done(o,'mine')+done(o,'blacksmith'),oreMine:done(o,'mine'),blacksmith:done(o,'blacksmith'),pending:o.buildings.filter(b=>!b.complete).length});
const short=o=>({t:o.time,pop:count(o),food:edible(o),wood:o.resources.wood,stone:o.resources.stone,firewood:o.firewood.housingStock,cap:o.population.cap,health:o.population.health});
const eventKey=e=>[e.t,e.type,e.cause,e.year,e.season,e.pop,e.amount].join('|');
function controller(api){
 const ledger=[],decisions=[],attempts=[];
 let chosen=false,ctx;
 function observe(){return api.observe();}
 function startDecision(o){
  chosen=false;
  const legal=api.legalActions({sites:false}).actions;
  ctx={o,legal,checks:[],issues:api.explain().issues.map(i=>({code:i.code,buildingId:i.buildingId,text:i.text})),why:[]};
  return ctx;
 }
 function logWait(tag,reason){ctx.why.push({tag,reason});}
 function descriptor(type){return ctx.legal.find(a=>a.type==='build'&&a.building===type);}
 function build(type,reason,filter=null){
  assert.equal(chosen,false,'limited to one actual attempted decision action');
  const d=descriptor(type);
  if(!d?.allowed){ctx.checks.push({type,blocked:d?.blockReason||d?.shortage||'not in catalog'});return false;}
  const spots=api.sites(type,filter?300:1);
  const point=filter?spots.find(filter):spots[0];
  if(!point){ctx.checks.push({type,blocked:'no matching legal site'});return false;}
  const [x,z,rot]=point;
  return act({type:'build',building:type,x,z,rot},reason,d);
 }
 function manage(action,reason){
  assert.equal(chosen,false);
  const d=ctx.legal.find(a=>a.type===action.type&&
    (action.buildingId===undefined||a.buildingId===action.buildingId)&&
    (action.key===undefined||a.key===action.key)&&
    (action.role===undefined||a.role===action.role)&&
    (action.type!=='setActive'||a.active===action.active));
  if(!d||d.allowed===false){ctx.checks.push({type:action.type,buildingId:action.buildingId,blocked:d?.reason||'not in current legal descriptors'});return false;}
  return act(action,reason,d);
 }
 function act(action,reason,legal){
  chosen=true;
  const before=short(ctx.o); const result=api.execute(action); const after=short(observe());
  const rec={at:ctx.o.time,action,reason,legal,result,before,after};
  attempts.push(rec);ctx.attempt=rec;
  // Failed actual attempts are retained as evidence, not silently retried/accepted.
  if(result.ok)ledger.push({type:'execute',at:ctx.o.time,action,result:result.result});
  return true;
 }
 function finishDecision(tag){
  const row={at:ctx.o.time,tag,observation:sample(ctx.o),issues:ctx.issues,examined:ctx.checks,wait:ctx.why,attempt:ctx.attempt||null};
  decisions.push(row);
 }
 function advance(sec){
  const t=observe().time,r=api.advance(sec);
  assert.ok(r.ok,JSON.stringify(r));assert.equal(r.result.advanced,sec);
  const now=observe().time;
  assert.ok(Math.abs(now-t-sec)<.06,'time advance mismatch');
  ledger.push({type:'advance',at:t,seconds:sec,result:r.result});
  return observe();
 }
 return {observe,startDecision,build,manage,logWait,descriptor,finishDecision,advance,ledger,decisions,attempts};
}

function prefixDecision(c,o){
 c.startDecision(o);
 if(!anyNonPlot(o)){
  if(!done(o,'gather')&&!pending(o,'gather')&&c.build('gather','共同前缀：先补全年食物'))return c.finishDecision('prefix');
  if(!done(o,'woodcutter')&&!pending(o,'woodcutter')&&c.build('woodcutter','共同前缀：随后确保取暖来源'))return c.finishDecision('prefix');
  if(o.population.cap<11&&count(o)>=o.population.cap-1&&o.needs.foodOutlook.safe&&edible(o)>=55&&o.firewood.coverage>=1
    &&c.build('house','共同前缀：人口接近上限、食物预测安全且柴覆盖充足'))return c.finishDecision('prefix');
  if(o.storage.utilization>=.78&&!pending(o,'granary')&&done(o,'granary')<1&&c.build('granary','共同前缀：仓储利用到78%，预留扩仓'))return c.finishDecision('prefix');
  if((edible(o)<45||!o.needs.foodOutlook.safe)&&done(o,'gather')<2&&c.build('gather','共同前缀：危险粮储下先补全年食源'))return c.finishDecision('prefix');
 }
 if(of(o,'plot').length<15&&pending(o,'plot')<2&&o.labor.idle>=2&&(count(o)>=8||cover(o)<1200)&&c.build('plot','共同前缀：利用闲置劳动力扩田，上限15'))return c.finishDecision('prefix');
 c.logWait('prefix_wait','准备粮/柴/住房/仓储或等待施工/人口增长');
 c.finishDecision('prefix');
}
function readFixture(seed){
 const f=JSON.parse(fs.readFileSync(path.join(oldEvidence,`seed-${seed}.json`),'utf8'));
 assert.equal(f.seed,seed);assert.equal(f.version,1);assert.ok(Array.isArray(f.ledger));return f;
}
function smoke(seed){
 const {api,worldSeed}=bootGame(seed),fixture=readFixture(seed);
 assert.equal(worldSeed,seed);assert.equal(api.version,2);assert.equal(count(api.observe()),5);
 let actions=0;for(const row of fixture.ledger.slice(0,8)){
  assert.equal(api.observe().time,row.at);const r=row.type==='advance'?api.advance(row.seconds):api.execute(row.action);
  assert.ok(r.ok,JSON.stringify(r));assert.equal(sha(r.result),sha(row.result),'smoke action receipt differs');if(row.type==='execute')actions++;
 }
 assert.ok(actions>0,'smoke must exercise at least one real build/management action');
 return {seed,apiVersion:api.version,runtimeHTML,exactBuild,rows:Math.min(8,fixture.ledger.length),actions,time:api.observe().time};
}
function historicalPrefix(seed){
 const fixture=readFixture(seed);
 const {api,worldSeed}=bootGame(seed);assert.equal(worldSeed,seed);assert.equal(api.version,2);
 const fresh=snapshot(api,`seed-${seed}-fresh.arcd.json`);assert.equal(count(api.observe()),5);
 const oldLedger=fixture.ledger;
 const currentLedger=[],differences=[],failed=[];
 for(const [i,row] of oldLedger.entries()){
   const obs=api.observe(); if(obs.time!==row.at){failed.push({i,type:'old_clock',old:row.at,current:obs.time});break;}
   const r=row.type==='advance'?api.advance(row.seconds):api.execute(row.action);
   if(!r.ok){failed.push({i,row,receipt:r});break;}
   currentLedger.push({...row,result:r.result});
   if(sha(r.result)!==sha(row.result))differences.push({i,type:row.type,previous:row.result,current:r.result});
 }
 const currentSnap=snapshot(api,`seed-${seed}-historical-replay.arcd.json`);
 const nnow=structuredClone(currentSnap.raw);delete nnow.world.id;delete nnow.savedAt;
 const changedTop=new Set([...new Set([...Object.keys(fixture.nativeFieldSHA256),...Object.keys(nnow)])].filter(k=>fixture.nativeFieldSHA256[k]!== (Object.hasOwn(nnow,k)?sha(nnow[k]):undefined)));
 const report={seed,previousBase:fixture.sourceBase,measuredBase:EXPERIMENT_BASE,runtimeHTML,exactBuild,oldLedgerRows:oldLedger.length,replayedRows:currentLedger.length,failed,differences,oldNativeHash:fixture.nativeProjectionSHA256,currentNativeHash:sha(nnow),nativeIdentical:fixture.nativeProjectionSHA256===sha(nnow),changedTop:[...changedTop],previousEnd:fixture.end,currentEnd:sample(api.observe()),oldTerrain:fixture.terrainSHA256,currentTerrain:sha(fresh.raw.trees)};
 write(`seed-${seed}-historical-replay.json`,report);
 // Actions are never patched or reinterpreted. If a newer implementation changes an outcome,
 // the accepted v2 world (not old JSON) is the common baseline. Extend legally if needed.
 let o=api.observe(),fallback=null;
 if(count(o)<20||o.population.cap!==20||failed.length){
  const c=controller(api),t0=o.time,choose=strategyFactory('quick',20,true);
  let limit=t0+PREFIX_MAX;
  while(o.time<limit&&count(o)<20){
    if(Math.round((o.time-t0)/DECISION)*DECISION===o.time-t0){if(count(o)<11)prefixDecision(c,o);else choose(c,o,o.time-t0);}
    o=c.advance(SAMPLE);
  }
  fallback={acceptedOldRows:currentLedger.length,extraLedger:c.ledger,extraActions:c.attempts,extraDecisions:c.decisions,time:o.time-t0};currentLedger.push(...c.ledger);
 }
 const final=api.observe(),snap=snapshot(api,`seed-${seed}-prefix.arcd.json`);
 const result={seed,reachedTarget:count(final)===20&&final.population.cap===20,time:final.time,final:sample(final),observationHash:sha(final),stableSnapshotHash:snap.stableHash,rawSHA:snap.rawSHA,seedHash:sha(fresh.raw.trees),ledger:currentLedger,fallback,replayReport:report};
 write(`seed-${seed}-prefix-ledger.json`,result);
 console.log('PREFIX20 '+JSON.stringify({seed,reachedTarget:result.reachedTarget,time:result.time,final:result.final,oldNativeIdentical:report.nativeIdentical,oldReplayRows:report.replayedRows,oldFailed:report.failed.length,changedTop:report.changedTop,differentResponses:differences.length,prefixHash:result.stableSnapshotHash,terrain:result.seedHash,fallbackTime:fallback?.time??0}));
 return result;
}
function recreate(prefix,mode){
 const {api,worldSeed}=bootGame(prefix.seed);assert.equal(worldSeed,prefix.seed);assert.equal(api.version,2);
 // Same state from documented CLI action-ledger replay, not edited raw saves.
 snapshot(api,`seed-${prefix.seed}-${mode}-fresh.arcd.json`);
 for(const row of prefix.ledger){
  const now=api.observe().time;assert.equal(now,row.at);
  const r=row.type==='advance'?api.advance(row.seconds):api.execute(row.action);
  assert.ok(r.ok,'prefix replay failed '+JSON.stringify(row));assert.deepEqual(stable(r.result),stable(row.result),'prefix replay result differs');
 }
 const raw=snapshot(api,`seed-${prefix.seed}-${mode}-branch-start.arcd.json`);
 const o=api.observe();
 assert.equal(sha(o),prefix.observationHash,'same-seed prefix full observe differs');
 assert.equal(raw.stableHash,prefix.stableSnapshotHash,'same-seed native snapshot differs besides world.id and savedAt');
 return {api,o,raw,replay:{seed:prefix.seed,actions:prefix.ledger.length,obsHash:sha(o),nativeProjectionHash:raw.stableHash}};
}

function strategyFactory(mode,goal=TARGET,prefixExtension=false){
 const policy=CONFIG[mode],mem={beanSeedId:null};assert.ok(policy,mode);
 return function(c,o,elapsed){
 const startCount=prefixExtension?11:20;
 c.startDecision(o);
 const p=count(o),cap=o.population.cap,houseNeed=p<goal&&cap<goal;
 const hd=c.descriptor('house'),beds=hd?.effects?.beds??3,perCap=p>0?grainAnnual(o)/p:8.01;
 const target=houseNeed?cap+beds:cap,targetDemand=target*perCap;
 const tier=Math.max(0,Math.ceil((target-startCount)/beds));
 const reserve=mode==='reserve',industry=mode==='industry',quick=mode==='quick';
 const safe=o.needs.foodOutlook.safe,food=edible(o),forecast=o.needs.foodOutlook.minStock,fuel=o.firewood.coverage;
 const hungry=food<Math.max(35,.25*grainAnnual(o))||!safe,needFuel=o.firewood.shortfall>2;
 const noWork=!anyNonPlot(o),woodcut=of(o,'woodcutter').find(b=>b.active&&b.complete);
 const futureHeat=.036*90; // verified ordinary-house definition heatBase and 90-second season; not net prediction
 if(needFuel&&woodcut&&woodcut.priority<3&&c.manage({type:'setPriority',buildingId:woodcut.id,priority:3},'住宅储备柴缺口，优先真实劈柴'))return c.finishDecision(mode);
 if(!done(o,'woodcutter')&&noWork&&c.build('woodcutter','补足真实供暖来源'))return c.finishDecision(mode);
 if(policy.anticipateFuel&&woodcut&&houseNeed&&p>=cap-1&&safe){
   const targetFuel=Math.ceil(o.firewood.winterTarget+futureHeat);
   if(o.firewood.housingStock<targetFuel-1&&woodcut.stopAt!==targetFuel&&c.manage({type:'setStopAt',buildingId:woodcut.id,value:targetFuel},'新住宅完成前预储本季新增冬柴'))return c.finishDecision(mode);
 }else if(policy.anticipateFuel&&woodcut&&cap>=goal&&woodcut.stopAt!=null&&c.manage({type:'setStopAt',buildingId:woodcut.id,value:'auto'},'新增住房已承诺，恢复自动柴目标'))return c.finishDecision(mode);
 if(noWork&&needFuel&&o.seasonIndex===3&&o.firewood.housingStock<2&&done(o,'woodcutter')<2&&canAffordReserve(o,15)&&c.build('woodcutter','冬柴实质危险，补第二劈柴能力'))return c.finishDecision(mode);
 if(noWork&&o.resources.wood<12&&done(o,'lumber')<2&&c.build('lumber','建造木材缺口，补真实林业'))return c.finishDecision(mode);
 if(noWork&&hungry&&done(o,'gather')<(reserve?3:industry?3:2)&&o.storage.utilization<.87&&c.build('gather','近期口粮/产能不安全，补全年采集'))return c.finishDecision(mode);
 const needWarehouse=o.storage.utilization>=policy.storageUtil;
 const toolRisk=o.tools.coverage<1||(o.tools.stock<=o.tools.posts+2&&o.tools.wearRemainingToLoss<=24);
 const committed=of(o,'mine').length>0&&of(o,'blacksmith').length===0;
 if(noWork&&(reserve||industry)&&(needWarehouse||(industry&&toolRisk&&o.buildSequence.index<2))&&pending(o,'granary')+pending(o,'barn')===0&&c.build('granary',needWarehouse?'提前扩仓，避免实际仓满':'真实工具缺口且需解锁工业'))return c.finishDecision(mode);
 // One outstanding mine is a commitment, independent of target population. No artificial production target.
 if(industry&&noWork&&safe&&food>=Math.max(75,.45*targetDemand)&&fuel>=.90&&o.labor.idle>=1&&o.storage.utilization<.95){
   if(committed&&done(o,'mine')&&!pending(o,'blacksmith')&&o.resources.wood>=25&&c.build('blacksmith','补齐已经承诺的矿冶链，人口达标也不中断'))return c.finishDecision(mode);
   if(toolRisk&&!done(o,'mine')&&!pending(o,'mine')&&!done(o,'blacksmith')&&o.resources.wood>=45&&o.resources.stone>=20&&c.build('mine','实测工具覆盖/磨损风险，保留完整矿冶资金'))return c.finishDecision(mode);
   if(!done(o,'hunter')&&done(o,'gather')>=1&&food<.9*targetDemand&&o.resources.wood>=40&&c.build('hunter','实际口粮预算不足时增加全年蛋白'))return c.finishDecision(mode);
 }
 if(reserve&&mem.beanSeedId!==null){const b=o.buildings.find(b=>b.id===mem.beanSeedId);if(b?.complete&&b.crop!=='beans'&&c.manage({type:'setFieldCrop',buildingId:b.id,crop:'beans'},'独立夏收田与现有大麦分区'))return c.finishDecision(mode);}
 const plots=of(o,'plot').length,basePlots=prefixExtension?15:24;
 let desired=Math.min(policy.maxPlots,basePlots+policy.plotsPerTier*Math.max(0,tier-(quick?1:0)));
 if(hungry||food<.85*grainAnnual(o))desired=Math.min(policy.maxPlots,Math.max(desired,plots+2));
 const fieldsAllowed=plots<desired&&pending(o,'plot')<2&&o.labor.idle>=2&&o.storage.utilization<.88;
 const doFields=()=>{
   if(!fieldsAllowed)return false;
   if(reserve){const fields=of(o,'plot'),bean=fields.filter(b=>b.crop==='beans'),barley=fields.filter(b=>b.crop!=='beans'),adj=(b,x,z)=>Math.abs(b.x-x)+Math.abs(b.z-z)===1;
    if(mem.beanSeedId===null&&bean.length===0&&o.seasonIndex!==3){const ok=c.build('plot','合法独立豆田，不误改整组大麦',([x,z])=>!fields.some(b=>adj(b,x,z)));if(ok){const last=c.attempts.at(-1);if(last.result.ok)mem.beanSeedId=last.result.result.buildingId;return true;}}
    if(bean.length>0&&bean.length<8&&c.build('plot','扩豆田，夏收补季节间缺口',([x,z])=>bean.some(b=>adj(b,x,z))&&!barley.some(b=>adj(b,x,z))))return true;
    return c.build('plot','扩连片大麦且不连接独立豆田',([x,z])=>barley.some(b=>adj(b,x,z))&&!bean.some(b=>adj(b,x,z)));
   }
   return c.build('plot','利用真实闲置劳动增粮');
 };
 if(reserve&&doFields())return c.finishDecision(mode);
 const minFood=reserve?30+Math.max(40,targetDemand*.75):prefixExtension?55:industry?Math.max(75,30+targetDemand*.40):Math.max(55,30+targetDemand*.25);
 const safeSeason=!reserve||o.seasonIndex<=1||(o.seasonIndex===2&&o.seasonTime<30);
 const minForecast=reserve?50:0;
 const futureFuel=!reserve||o.firewood.housingStock+.1>=o.firewood.winterTarget+futureHeat;
 const woodReserve=reserve&&o.storage.utilization>=.65?45:25;
 if(houseNeed&&p>=cap-1&&!pending(o,'house')&&noWork&&safe&&food>=minFood&&forecast>=minForecast&&
  o.population.health>=policy.minHealth&&fuel>=policy.minCoverage&&safeSeason&&futureFuel&&canAffordReserve(o,woodReserve)){
  if(c.build('house',`人口${p}/${cap}，新上限${target}，现粮${food}≥${minFood.toFixed(1)}，预测底${forecast}，柴覆盖${fuel}`))return c.finishDecision(mode);
 }
 if(houseNeed&&p>=cap-1)c.logWait('house_gate',`粮${food}/${minFood.toFixed(1)} 安全${safe} 预测底${forecast}/${minForecast} 柴${fuel} 季节${o.season} 健康${o.population.health} 木${o.resources.wood}/${woodReserve} 待施工${anyNonPlot(o)}`);
 if(noWork&&needWarehouse&&pending(o,'granary')+pending(o,'barn')===0&&c.build('granary','实际仓利用达到策略阈值，扩仓'))return c.finishDecision(mode);
 if(doFields())return c.finishDecision(mode);
 // Common last-resort industrial rescue only for substantial measured productivity loss, also finishes its commitment.
 if(!industry&&noWork&&safe&&food>=75&&fuel>=.85&&o.labor.idle>=1){
  if(committed&&done(o,'mine')&&c.build('blacksmith','补齐已承诺工具链'))return c.finishDecision(mode);
  if(o.tools.coverage<.65&&!done(o,'mine')&&o.resources.wood>=45&&o.resources.stone>=20&&c.build('mine','严重工具不足，启动合法补救'))return c.finishDecision(mode);
 }
 if(industry&&committed)c.logWait('industrial_commitment','矿冶链尚未闭合；等待合法资金/粮柴/施工/人员条件，不因人口目标结束');
 c.logWait('wait','等待预算、施工、增长与实际产能，不改规则或库存');c.finishDecision(mode);
 };
}
function playRoute(prefix,mode){
 const t0=performance.now();
 const {api,o:start,raw,replay}=recreate(prefix,mode);
 const c=controller(api),policy=CONFIG[mode],decide=strategyFactory(mode);
 const samples=[],periods=[],seen=new Map(),wins=[],startT=start.time,endT=startT+HORIZON;
 const beforeEvents=new Set((raw.raw.resources.eventLog||[]).map(e=>e.id));
 let o=start,first30=null,stable30Since=null,currentWinter=null,prevSeason=o.seasonIndex;
 let minFood=Infinity,minHealth=Infinity,maxPop=0,maxStorage=0,minAfter30=Infinity,popLossObserved=0,lastPop=count(o),winterEmptySamples=0,winterLowCover=0,foodEmptySamples=0;
 const milestone={20:0,23:null,26:null,29:null,30:null,32:null};
 const construction=new Map(),initialIDs=new Set(start.buildings.map(b=>b.id));
 const snapshotPeriod=(label)=>{
  const snap=snapshot(api,`seed-${prefix.seed}-${mode}-${label}.arcd.json`);
  const x=api.observe();
  periods.push({label,summary:sample(x),nativeHash:snap.stableHash,foodTypes:snap.raw.resources.foodTypes,deliveries:snap.raw.deliveries});
  for(const e of snap.raw.resources.eventLog||[]){const k=e.id;if(!beforeEvents.has(k))seen.set(k,e);}
 };
 function observeSample(x){
  const s=sample(x);samples.push(s); const p=s.pop;
  for(const b of x.buildings){if(initialIDs.has(b.id))continue;let r=construction.get(b.id);if(!r){r={id:b.id,type:b.type,x:b.x,z:b.z,firstObserved:x.time,completed:null,statusCounts:{},last:null};construction.set(b.id,r);}if(b.complete&&r.completed===null)r.completed=x.time;const status=typeof b.status==='string'?b.status:JSON.stringify(b.status);if(!b.complete)r.statusCounts[status]=(r.statusCounts[status]||0)+1;r.last={t:x.time,complete:b.complete,progress:b.progress,materials:b.materials??null,status:b.status};}

  minFood=Math.min(minFood,s.food);minHealth=Math.min(minHealth,s.health);maxPop=Math.max(maxPop,p);maxStorage=Math.max(maxStorage,s.storageUtil);
  if(p<lastPop)popLossObserved+=lastPop-p;lastPop=p;
  for(const k of [23,26,29,30,32])if(p>=k&&milestone[k]===null)milestone[k]=x.time-startT;
  if(p>=TARGET&&first30===null)first30=x.time-startT;
  if(first30!==null)minAfter30=Math.min(minAfter30,p);
  if(p>=TARGET&&stable30Since===null)stable30Since=x.time-startT;
  if(p<TARGET)stable30Since=null;
  if(s.food<=0)foodEmptySamples++;
  if(s.seasonIndex===3&&s.firewood<=0)winterEmptySamples++;
  if(s.seasonIndex===3&&s.fuelCoverage<1)winterLowCover++;
  if(prevSeason!==3&&s.seasonIndex===3)currentWinter={enter:x.time,all30:p>=TARGET,minPop:p,minFood:s.food,minHealth:s.health,minFuel:s.firewood};
  if(currentWinter&&s.seasonIndex===3){currentWinter.all30&&=p>=TARGET;currentWinter.minPop=Math.min(currentWinter.minPop,p);currentWinter.minFood=Math.min(currentWinter.minFood,s.food);currentWinter.minHealth=Math.min(currentWinter.minHealth,s.health);currentWinter.minFuel=Math.min(currentWinter.minFuel,s.firewood);}
  if(currentWinter&&prevSeason===3&&s.seasonIndex!==3){wins.push({...currentWinter,exit:x.time,span:x.time-currentWinter.enter});currentWinter=null;}
  prevSeason=s.seasonIndex;
  // Rounded observe events omitted here; unique native save event IDs are the receipt.
 }
 observeSample(o);
 periods.push({label:'start',summary:sample(o),nativeHash:raw.stableHash,foodTypes:raw.raw.resources.foodTypes,deliveries:raw.raw.deliveries});
 while(o.time<endT-1e-6){
  const elapsed=o.time-startT;
  if(Math.abs(elapsed/DECISION-Math.round(elapsed/DECISION))<.001)decide(c,o,elapsed);
  o=c.advance(Math.min(SAMPLE,endT-o.time));observeSample(o);
  if(Math.round(o.time-startT)%360===0&&o.time>endT-HORIZON) snapshotPeriod('year-'+Math.round((o.time-startT)/360));
 }
 const final=api.observe(),finalSnap=snapshot(api,`seed-${prefix.seed}-${mode}-final.arcd.json`);
 for(const e of finalSnap.raw.resources.eventLog||[]){const k=e.id;if(!beforeEvents.has(k))seen.set(k,e);}
 const eventCounts={};for(const e of seen.values())eventCounts[e.type]=(eventCounts[e.type]||0)+1;
 // Snapshot event log plus 5s sampling is observed evidence, not a proof of continuous no-risk.
 const completed30Winters=wins.filter(w=>w.all30&&w.span>=85).length;
 const nativeCoverage=seen.size===Math.max(...[...beforeEvents,...seen.keys(),0])-Math.max(...[...beforeEvents,0]);
 const adverse=['food_empty','firewood_empty_winter','villager_left'].reduce((n,k)=>n+(eventCounts[k]||0),0);
 const ok=count(final)>=TARGET&&completed30Winters>0&&adverse===0&&popLossObserved===0&&final.population.health>=80&&stable30Since!==null&&nativeCoverage;
 const actionCosts={};for(const a of c.attempts)if(a.result.ok&&a.action.type==='build')for(const [k,v] of Object.entries(a.legal.cost||{}))actionCosts[k]=(actionCosts[k]||0)+v;
 const elapsed=performance.now()-t0;
 const result={seed:prefix.seed,mode,policy,prefixTime:startT,replay,horizon:HORIZON,wallSeconds:+(elapsed/1000).toFixed(3),status:ok?'stable30':'not_stable30',
  final:sample(final),milestone,first30,stable30Since,minAfter30:Number.isFinite(minAfter30)?minAfter30:null,completed30Winters,winters:wins,
  minFood,minHealth,maxPop,maxStorage,popLossObserved,winterEmptySamples,winterLowCover,foodEmptySamples,eventCounts,events:[...seen.values()],nativeCoverage,
  statusReason:{reached30:first30!==null,final30:count(final)>=TARGET,completed30Winters,adverseObserved:adverse,popLossObserved,finalHealth:final.population.health},
  construction:[...construction.values()],actionCosts,successful:c.attempts.filter(x=>x.result.ok).length,rejected:c.attempts.filter(x=>!x.result.ok).length,decisions:c.decisions.length,
  advanceCount:c.ledger.filter(x=>x.type==='advance').length,advanceTicks:c.ledger.filter(x=>x.type==='advance').reduce((n,a)=>n+Math.round(a.seconds/.05),0),
  snapshotFood:finalSnap.raw.resources.foodTypes,deliveries:finalSnap.raw.deliveries,
  periods,samples,actions:c.attempts,decisionLog:c.decisions,ledger:c.ledger};
 write(`seed-${prefix.seed}-${mode}-result.json`,result);
 const compact={...result};delete compact.periods;delete compact.samples;delete compact.actions;delete compact.decisionLog;delete compact.ledger;delete compact.events;delete compact.construction;
 console.log('RESULT '+JSON.stringify(compact));
 return compact;
}

if(smokeOnly){console.log(JSON.stringify({scope:'8 historical rows per seed only; no population result claimed',smoke:seeds.map(smoke)}));process.exit(0);}
const runContract={runtimeHTML,fixtureSHA256:Object.fromEntries([11,37].map(seed=>[seed,crypto.createHash('sha256').update(fs.readFileSync(path.join(oldEvidence,`seed-${seed}.json`))).digest('hex')])),policySHA256:sha(CONFIG),runnerSHA256:crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex'),horizon:HORIZON};
const prevDesign=path.join(out,'study-design.json');
if(fs.existsSync(prevDesign))assert.deepEqual(JSON.parse(fs.readFileSync(prevDesign,'utf8')).runContract,runContract,'Output directory belongs to a different experiment/build');
write('study-design.json',{version:2,base:EXPERIMENT_BASE,runtimeHTML,exactBuild,runContract,oldBase:'e5ea601f8c4dcd0df30c83ead203239cc8eb08bb',horizon:HORIZON,prefixLimit:PREFIX_MAX,decisionEvery:DECISION,observationEvery:SAMPLE,target:TARGET,
 rules:'Public Game API v2 only; old legal ledger replay checked against current actual engine, compare native hashes; current legal continuation if old end is not 20/20. All branch starting states replay current exact accepted ledger and require both full observe and native save projection equality (excluding only world.id and savedAt). No imports of old world data, mutation, cheats or private sim access. Stable>=30 requires complete winter at target, no food/firewood empty or departure events in contiguous native IDs and no sampled population loss, final health>=80. Housing +3 may overshoot to32. Predeclared policy packages; no single-factor claim. Industrial commitments evaluated independently of population. All policies legal, no production source changes. Costs are declared commitments, not actual full resource usage; sample telemetry is not continuous or pure hauling.',policies:CONFIG});
const results=[];
for(const seed of seeds){
 const prefixPath=path.join(out,`seed-${seed}-prefix-ledger.json`);
 const prefix=fs.existsSync(prefixPath)?JSON.parse(fs.readFileSync(prefixPath,'utf8')):historicalPrefix(seed);
 if(!prefix.reachedTarget){console.log('PREFIX_FAILURE '+JSON.stringify({seed,t:prefix.time,pop:prefix.final.pop,cap:prefix.final.cap}));continue;}
 if(prefixOnly)continue;
 for(const mode of modes){
  const f=path.join(out,`seed-${seed}-${mode}-result.json`);
  if(fs.existsSync(f)){const {periods,samples,actions,decisionLog,ledger,events,construction,...compact}=JSON.parse(fs.readFileSync(f,'utf8'));results.push(compact);continue;}
  results.push(playRoute(prefix,mode));write('study-summary-incremental.json',results);
 }
}
write('study-summary.json',results);
console.log('COMPLETE '+JSON.stringify(results.map(r=>({seed:r.seed,mode:r.mode,status:r.status,final:r.final,first30:r.first30,winters:r.completed30Winters,rejected:r.rejected,wall:r.wallSeconds}))));
