// τ=9s/point 正式连续工时磨损规则下的合法经营验证（研究脚本；不注入资源、不改规则）。
// 前 360 秒采用严格零库存开局的合法 GameAPI 策略（gather→口粮/柴→田/护林），
// 之后交给共享的观察驱动合法策略（adaptive-village-policy）经营到第 10 年。
// 只读测量使用既有 labor-ledger（逐 dt 角色/计数/事件），所有经营动作走 api.execute。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {makeAgent} from './adaptive-village-policy.mjs';

const round=(v,d=3)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const clone=o=>JSON.parse(JSON.stringify(o));
const args=process.argv.slice(2);
const arg=(name,def)=>{const p=args.find(a=>a.startsWith('--'+name+'='));return p?p.slice(name.length+3):def;};
const seeds=arg('seeds','11,37,7').split(',').map(Number);
const years=Number(arg('years',10));
const targetPop=Number(arg('targetPop',12));
const outPath=arg('out',path.resolve(import.meta.dirname,'fixtures/tool-tau9-legal/results.json'));
const policy=Object.freeze({sustainable:true,targetPopulation:targetPop,houseMinFood:60,granaryUtil:.78,maxPlots:24,fieldCoverageTrigger:1200});

export function runOne(seed,opts={}){
 const wall0=performance.now();
 const horizon=opts.stopAt??years*360;
 const bootstrapHorizon=Math.min(360,horizon);
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(seed,{tutorial:false,ledger});
 const initial=clone(api.observe());
 if(!Object.values(initial.resources).every(v=>v===0))throw Error('strict opening must start at zero stock');
 if(Object.values(sim.resources.foodTypes||{}).some(v=>v!==0))throw Error('strict opening food types must start at zero');
 if(sim.buildings.length!==1||sim.buildings[0].type!=='hall'||sim.buildings[0].progress!==0)throw Error('strict opening must have only unfinished hall');
 if(sim.villagers.length!==5)throw Error('strict opening must start with five villagers');
 if(sim.grid.some(t=>t.road||t.roadSite||t.bridge))throw Error('strict opening must start without roads');
 const plan=clone(sim.grid.frontierLayoutPlan);
 const initialTrees=sim.treeRecords.filter(t=>!sim.removedTrees.has(t.id)).length;
 const initialRock=sim.grid.reduce((n,t)=>n+(t.rockRemaining||0),0);
 const actions=[],first={},samples=[],notes=[];
 const by=type=>sim.buildings.filter(b=>b.type===type&&!b.removed);
 function act(action,phase='bootstrap'){
  const before=api.observe();
  const res=api.execute(action);
  const entry={t:round(sim.gameTime),phase,action,ok:!!res.ok,error:res.error||res.code||''};
  if(action.type==='build'&&res.ok)entry.buildingId=res.result?.buildingId??null;
  actions.push(entry);
  if(!res.ok)notes.push({t:round(sim.gameTime),phase,blocked:action.type,error:entry.error,action});
  return res;
 }
 // ---------- bootstrap (strict zero-stock, legal only): first year ----------
 function cleanSite(type,p){return p&&sim.footprintCells(type,p[0],p[1],p[2]??0).every(t=>t?.type==='grass');}
 function siteFor(type){
  const reserve=plan.reservedSupport||{},pref=type==='gather'?plan.selectedCamp:reserve[type];
  const locked=Object.entries(reserve).filter(([k,v])=>k!==type&&Array.isArray(v)).flatMap(([k,v])=>sim.footprintCells(k,v[0],v[1],0));
  const clean=p=>sim.footprintCells(type,...p).every(t=>t?.type==='grass');
  if(pref&&api.sites(type,1).length&&sim.canPlace(type,pref[0],pref[1],0)&&clean([...pref,0]))return [...pref,0];
  return api.sites(type,500).filter(clean).filter(p=>!sim.footprintCells(type,...p).some(t=>locked.includes(t))).sort((a,b)=>Math.hypot(a[0]-1.8,a[1]-1.8)-Math.hypot(b[0]-1.8,b[1]-1.8))[0];
 }
 function order(type,phase='bootstrap'){
  const p=siteFor(type);if(!p)return false;
  const r=act({type:'build',building:type,x:p[0],z:p[1],rot:p[2]},phase);
  if(!r.ok)return false;
  if(type==='gather'||type==='plot'){const id=r.result?.buildingId??sim.buildings.at(-1)?.id;if(id!=null)act({type:'setPriority',buildingId:id,priority:3},phase);}
  return true;
 }
 function fell(phase){
  const g=by('gather')[0],l=by('lumber')[0],reserve=plan.reservedSupport?.lumber;
  const possible=api.clearingSites('fell',64).filter(x=>x.wood>0).map(x=>({...x,t:sim.grid.find(t=>t.x===x.x&&t.z===x.z)})).filter(x=>{
   const ids=sim.treeRecords.filter(t=>t.cell===x.t.z*22+x.t.x&&(!sim.removedTrees.has(t.id)||sim.saplingIds.has(t.id)));
   return ids.length===x.wood&&ids.every(t=>t.state==='mature'&&(!g||Math.hypot(t.x-g.x,t.z-g.z)>4.96));
  });
  possible.sort((a,b)=>{const score=q=>Math.hypot(q.t.wx-1.8,q.t.wz-1.8)/q.wood+((l||reserve)&&Math.hypot(q.t.wx-(l?.x??reserve[0]),q.t.wz-(l?.z??reserve[1]))<5.26?30:0);return score(a)-score(b)});
  const p=possible[0];return !!p&&act({type:'clearCells',tool:'fell',cells:[{x:p.x,z:p.z}]},phase).ok;
 }
 function quarry(phase){
  const p=api.clearingSites('quarry',64).sort((a,b)=>Math.hypot(a.x-12.8,a.z-12.8)/a.stone-Math.hypot(b.x-12.8,b.z-12.8)/b.stone)[0];
  return !!p&&act({type:'clearCells',tool:'quarry',cells:[{x:p.x,z:p.z}]},phase).ok;
 }
 const pending=k=>sim.groundLots.filter(l=>l.kind===k&&!l.dest&&!l.mill).reduce((n,l)=>n+l.amount,0);
 const mark=()=>{
  for(const k of ['wood','food','stone','firewood','rawGrain','ore','tools'])if(!first[k]&&sim.deliveries[k]>0)first[k]={time:round(sim.gameTime),amount:round(sim.deliveries[k]),health:round(sim.resources.health)};
  for(const b of sim.buildings.filter(b=>b.progress>=1))for(const key of [b.type+'Complete',b.type==='blacksmith'?'toolIndustryComplete':null])if(key){first[key]??={time:round(sim.gameTime),id:b.id};}
 };
 if(!order('gather'))throw Error('zero-material gather order must be legal');
 if(sim.resources.frontierCampUsed!==true)throw Error('frontier free camp flag not set');
 // 1) First year bootstrap: mirrors strict-frontier-first-winter's observation rules.
 for(let step=0;sim.gameTime<bootstrapHorizon-1e-5;step++){
  if(step%4===0){
   const t=sim.gameTime,camp=by('gather')[0],fields=by('plot');
   for(const p of fields.filter(p=>p.progress>=1&&p.crop!=='beans'&&t<90))act({type:'setFieldCrop',buildingId:p.id,crop:'beans'},'bootstrap');
   if(camp?.progress>=1&&first.food){
    const unfinished=sim.buildings.some(b=>b.progress<1&&b.type!=='hall');
    const sown=fields.filter(p=>p.sown?.some(Boolean)).length;
    const wantField=t<90&&((fields.length===0&&t<65)||(fields.length===1&&sown===1&&t<58));
    const next=!by('woodcutter').length?'woodcutter':!by('lumber').length?'lumber':null;
    const need=wantField?1:next?4:0;
    const avail=sim.p2.woodPolicy.available();
    if(!unfinished&&!sim.excavations.length&&need&&avail+pending('wood')<need)fell('bootstrap');
    if(!unfinished&&avail>=need){
     if(wantField)order('plot','bootstrap');else if(next)order(next,'bootstrap');
    }
    if(!need&&!unfinished&&!sim.excavations.length&&first.firewood&&!first.tools&&sim.resources.food>=8){
     const type=!by('mine').length?'mine':!by('blacksmith').length?'blacksmith':null;
     if(type){
      const stoneNeed=5,woodNeed=type==='mine'?5:7;
      if(sim.resources.stone+pending('stone')<stoneNeed)quarry('bootstrap');
      else if(sim.p2.woodPolicy.available()+pending('wood')<woodNeed)fell('bootstrap');
      else if(sim.resources.stone>=stoneNeed&&sim.p2.woodPolicy.available()>=woodNeed)order(type,'bootstrap');
     }
    }
   }
  }
  if(!api.advance(.25).ok)throw Error('bootstrap advance failed at '+sim.gameTime);
  mark();
 }
 const bootstrapEnd={time:round(sim.gameTime),resources:clone(api.observe().resources),tools:sim.resources.tools,firewood:sim.resources.firewood,buildings:sim.buildings.map(b=>({type:b.type,progress:round(b.progress,2)}))};
 // 2) From year 2 through year 10: shared observation-driven legal policy, no resource writes.
 const agent=makeAgent(api,policy,horizon);
 let nextDecision=sim.gameTime;
 while(sim.gameTime<horizon-1e-5){
  if(sim.gameTime+1e-6>=nextDecision){
   nextDecision=sim.gameTime+5;
   agent.step();
  }
  const dt=Math.min(1,horizon-sim.gameTime);
  const r=api.advance(dt);if(!r.ok)throw Error('legal advance failed '+JSON.stringify(r));
  mark();
  if(Math.abs(sim.gameTime%90)<1e-6||horizon-sim.gameTime<1e-6){
   const o=api.observe();
   samples.push({time:round(o.time),season:o.seasonIndex,pop:o.population.count,cap:o.population.cap,health:round(o.population.health,1),food:round(o.resources.food,2),wood:round(o.resources.wood,2),stone:round(o.resources.stone,2),ore:round(o.resources.ore,2),tools:round(o.tools.stock,2),toolWear:round(sim.resources.toolWear,3),firewood:round(o.firewood.housingStock,2),fireTarget:round(o.firewood.winterTarget,2),idle:o.labor.idle,plots:o.buildings.filter(b=>b.type==='plot').length,buildings:o.buildings.filter(b=>b.type!=='plot').map(b=>b.type)});
  }
 }
 for(const e of [...actions])if(!e.ok)throw Error('illegal/blocked action logged: '+JSON.stringify(e));
 const raw=api.snapshot();if(!raw.saved)throw Error('final native save failed');
 const save=JSON.parse(raw.raw);
 const result=ledger.result();
 const yearsOut=result.years.map(y=>{
  const ps=result.periods.filter(p=>p.year===y.year);
  return {year:y.year,complete:y.complete,seconds:round(y.seconds),populationSeconds:round(y.populationSeconds),minPopulation:Math.min(...ps.map(p=>p.minPopulation)),minFood:round(Math.min(...ps.map(p=>p.minFood)),2),minHealth:round(Math.min(...ps.map(p=>p.minHealth)),1),minPhysicalFuel:round(Math.min(...ps.map(p=>p.minPhysicalFuel)),2),foodShortfallSeconds:round(y.foodShortfallSeconds),heatShortfallSeconds:round(y.heatShortfallSeconds),heatDemand:round(y.heatDemand),heatBurn:round(y.heatBurn),recipeFailures:y.recipeFailures,closure:y.closure,counts:Object.fromEntries(Object.entries(y.counts).map(([k,v])=>[k,round(v,1)]))};
 });
 const deliveries=clone(sim.deliveries);
 const buildingSummary=sim.buildings.filter(b=>b.type!=='plot').map(b=>({id:b.id,type:b.type,variant:b.variant??null,progress:round(b.progress,3),complete:b.progress>=1}));
 const summary={
  seed,years,horizon,policy,initial:{resources:initial.resources,hallProgress:0,pop:5,trees:initialTrees,rock:initialRock},
  bootstrapEnd,first,buildings:buildingSummary,
  final:{time:round(sim.gameTime),resources:clone(api.observe().resources),toolWear:round(sim.resources.toolWear,4),deliveries,pop:sim.villagers.length,plots:sim.buildings.filter(b=>b.type==='plot').length,trees:sim.treeRecords.length-sim.removedTrees.size,rockRemaining:sim.grid.reduce((n,t)=>n+(t.rockRemaining||0),0)},
  years:yearsOut,samples,
  survival:yearsOut.every(y=>y.complete&&y.foodShortfallSeconds===0&&y.heatShortfallSeconds===0&&y.minPopulation>=5&&y.minHealth>=80),
  toolIndustryStarted:!!buildingSummary.find(b=>b.type==='mine'&&b.complete)&&!!buildingSummary.find(b=>b.type==='blacksmith'&&b.complete),
  firstTool:first.tools?.time??null,firstFirewood:first.firewood?.time??null,
  actionCounts:actions.reduce((m,a)=>{const k=a.phase+':'+a.action.type+(a.action.building?':'+a.action.building:'');m[k]=(m[k]||0)+1;return m;},{}),
  notes:notes.slice(0,40),agentNotes:agent.notes.slice(0,80),
  nativeSaveSha256:crypto.createHash('sha256').update(raw.raw).digest('hex'),wallSeconds:round((performance.now()-wall0)/1000,1)
 };
 if(opts.includeSave)summary.saveRaw=raw.raw;
 return {summary,actions,periods:result.periods,events:result.events};
}
const isMain=process.argv[1]&&path.resolve(process.argv[1])===path.resolve(import.meta.filename);
if(isMain){
 const runs=[];
 for(const seed of seeds){
  console.error('legal start seed',seed);
  const {summary}=runOne(seed);
  console.error('legal done seed',seed,'survival',summary.survival,'firstTool',summary.firstTool,'pop',summary.final.pop,'tools',summary.final.deliveries.tools,'heatShort',summary.years.reduce((n,y)=>n+y.heatShortfallSeconds,0),'foodShort',summary.years.reduce((n,y)=>n+y.foodShortfallSeconds,0),'wall',summary.wallSeconds);
  runs.push(summary);
 }
 fs.mkdirSync(path.dirname(outPath),{recursive:true});
 fs.writeFileSync(outPath,JSON.stringify({kind:'tool-tau9-legal-zero-stock-10y-not-golden',generatedAt:new Date().toISOString(),base:{head:process.env.GIT_HEAD||null},policy,years,runs},null,2)+'\n');
 console.log('wrote',outPath);
}
