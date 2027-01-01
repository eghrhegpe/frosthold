// L2 compact legal comparison: no-tool vs hall manual craft (T45, sandbox-only patch) vs professional mine+blacksmith.
// Strict zero-stock opening, same seeds/strategy, 3 years by default, GameAPI-only actions, no resource writes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';
import {makeAgent} from './adaptive-village-policy.mjs';

const args=process.argv.slice(2);
const arg=(name,def)=>{const p=args.find(a=>a.startsWith('--'+name+'='));return p?p.slice(name.length+3):def;};
const seeds=arg('seeds','11,37,7').split(',').map(Number);
const years=Number(arg('years',3)), horizon=years*360;
const targetPop=Number(arg('targetPop',8));
const outPath=arg('out',path.resolve(import.meta.dirname,'fixtures/tool-production-ladder/results.json'));
const policy=Object.freeze({sustainable:true,targetPopulation:targetPop,houseMinFood:60,granaryUtil:.78,maxPlots:24,fieldCoverageTrigger:1200});
const round=(v,d=3)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const clone=o=>JSON.parse(JSON.stringify(o));

const handcraftPatch=(baseSec=45)=>`
(function(){
 globalThis.__HC={baseSec:${baseSec},startAt:360}; // policy: defer manual craft until after first-winter bootstrap
 BUILDING_BUFFERS.hall={key:'wood',batch:1,capacity:2,outputWait:2,label:'木材'};
 buildingDefs.hall.recipe={inputs:{wood:1},outputs:{tools:1}};
 p2.jobs.hall={stockKey:'tools',cycle:()=>toolSpeedInterval(globalThis.__HC.baseSec),work(v,b){
  if(buildingOutputFull(b))return false;
  if(resources.tools+groundLots.reduce((n,l)=>n+(l.kind==='tool'?l.amount:0),0)>=p2ToolCap())return false;
  if(!buildingInputReady(b,'wood',1))return false;
  if(!buildingConsumeInput(b,'wood',1))return false;
  dropGoods(v,b,'tool',1);return true;
 }};
 const origEntry=buildingInputEntry;
 buildingInputEntry=function(b,key){
  if(b&&b.type==='hall'&&key==='wood')return buildingInputEntries('hall').find(e=>e.key==='wood')||null;
  return origEntry(b,key);
 };
 const origJobLimit=jobLimit;
 jobLimit=function(b){
  if(b&&b.type==='hall'&&!b.removed&&b.progress>=1){
   if(gameTime<globalThis.__HC.startAt)return 0;
   if(b.active===false)return 0;
   const active=(b.workers||[]).filter(w=>w&&w.job===b).length;
   const have=resources.tools+(typeof pendingGoods==='function'?pendingGoods('tool'):0);
   const need=Math.max(0,p2ToolAutoTarget()-have);
   const localWood=Math.floor((buildingInputStock(b,'wood')||0)+1e-9);
   if(localWood<=0)return 0;
   if(need<=0)return active;
   const idleReady=villagers.filter(v=>readyWorker(v)&&v.state==='idle').length;
   return Math.max(active,Math.min(idleReady+active,localWood,need));
  }
  return origJobLimit(b);
 };
 const origWants=buildingWantsInputSupply;
 buildingWantsInputSupply=function(b){
  if(b&&b.type==='hall'&&!b.removed&&b.progress>=1&&b.active!==false){
   if(gameTime<globalThis.__HC.startAt)return false;
   if(buildingOutputFull(b))return false;
   const have=resources.tools+(typeof pendingGoods==='function'?pendingGoods('tool'):0);
   return have<p2ToolAutoTarget();
  }
  return origWants(b);
 };
})();`;

function runOne(seed,mode){
 const wall0=performance.now();
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(seed,{tutorial:false,ledger,experimentPatch:mode==='manual'?handcraftPatch(45):''});
 const initial=clone(api.observe());
 if(!Object.values(initial.resources).every(v=>v===0))throw Error('strict opening must start at zero stock');
 if(Object.values(sim.resources.foodTypes||{}).some(v=>v!==0))throw Error('strict opening food types must start at zero');
 if(sim.buildings.length!==1||sim.buildings[0].type!=='hall'||sim.buildings[0].progress!==0)throw Error('strict opening must have only unfinished hall');
 if(sim.villagers.length!==5)throw Error('strict opening must start with five villagers');
 if(sim.grid.some(t=>t.road||t.roadSite||t.bridge))throw Error('strict opening must start without roads');
 const plan=clone(sim.grid.frontierLayoutPlan);
 const actions=[],first={},samples=[],notes=[],growthSeconds={};
 const by=type=>sim.buildings.filter(b=>b.type===type&&!b.removed);
 const forbidIndustry=mode!=='pro';
 const agentApi=forbidIndustry?{
  ...api,
  legalActions:(opts)=>{const r=api.legalActions(opts);if(!r||!Array.isArray(r.actions))return r;return {...r,actions:r.actions.map(a=>a.type==='build'&&(a.building==='mine'||a.building==='blacksmith')?{...a,allowed:false,reason:'实验策略：本模式不建专业矿冶'}:a)};},
  execute:(action)=>{if(action&&action.type==='build'&&(action.building==='mine'||action.building==='blacksmith'))return {ok:false,error:'实验策略：本模式不建专业矿冶',code:'policy_disabled'};return api.execute(action);}
 }:api;
 function act(action,phase='bootstrap',viaAgent=false){
  const runner=viaAgent?agentApi:api;
  const res=runner.execute(action);
  const entry={t:round(sim.gameTime),phase,action,ok:!!res.ok,error:res.error||res.code||''};
  if(action.type==='build'&&res.ok)entry.buildingId=res.result?.buildingId??null;
  actions.push(entry);
  if(!res.ok)notes.push({t:round(sim.gameTime),phase,blocked:action.type,error:entry.error,action});
  return res;
 }
 function siteFor(type){
  const reserve=plan.reservedSupport||{},pref=type==='gather'?plan.selectedCamp:reserve[type];
  const locked=Object.entries(reserve).filter(([k,v])=>k!==type&&Array.isArray(v)).flatMap(([k,v])=>sim.footprintCells(k,v[0],v[1],0));
  const clean=p=>sim.footprintCells(type,...p).every(t=>t?.type==='grass');
  if(pref&&api.sites(type,1).length&&sim.canPlace(type,pref[0],pref[1],0)&&clean([...pref,0]))return [...pref,0];
  return api.sites(type,500).filter(clean).filter(p=>!sim.footprintCells(type,...p).some(t=>locked.includes(t))).sort((a,b)=>Math.hypot(a[0]-1.8,a[1]-1.8)-Math.hypot(b[0]-1.8,b[1]-1.8))[0];
 }
 function order(type,phase='bootstrap',viaAgent=false){
  const p=siteFor(type);if(!p)return false;
  const r=act({type:'build',building:type,x:p[0],z:p[1],rot:p[2]},phase,viaAgent);
  if(!r.ok)return false;
  if(type==='gather'||type==='plot'){const id=r.result?.buildingId??sim.buildings.at(-1)?.id;if(id!=null)act({type:'setPriority',buildingId:id,priority:3},phase,viaAgent);}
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
  for(const k of ['wood','food','stone','firewood','rawGrain','ore','tools'])if(!first[k]&&sim.deliveries[k]>0)first[k]={time:round(sim.gameTime),amount:round(sim.deliveries[k])};
  for(const b of sim.buildings.filter(b=>b.progress>=1))for(const key of [b.type+'Complete',b.type==='blacksmith'?'toolIndustryComplete':null])if(key)first[key]??={time:round(sim.gameTime),id:b.id};
 };
 if(!order('gather'))throw Error('zero-material gather order must be legal');
 if(sim.resources.frontierCampUsed!==true)throw Error('frontier free camp flag not set');
 for(let step=0;sim.gameTime<360-1e-5;step++){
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
    if(!unfinished&&avail>=need){if(wantField)order('plot','bootstrap');else if(next)order(next,'bootstrap');}
    if(!need&&!unfinished&&!sim.excavations.length&&first.firewood&&!first.tools&&sim.resources.food>=8&&mode==='pro'){
     const type=!by('mine').length?'mine':!by('blacksmith').length?'blacksmith':null;
     if(type){const stoneNeed=5,woodNeed=type==='mine'?5:7;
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
 const agent=makeAgent(agentApi,policy,horizon);
 let nextDecision=sim.gameTime;
 while(sim.gameTime<horizon-1e-5){
  if(sim.gameTime+1e-6>=nextDecision){nextDecision=sim.gameTime+5;agent.step();}
  const dt=Math.min(1,horizon-sim.gameTime);
  const r=api.advance(dt);if(!r.ok)throw Error('legal advance failed '+JSON.stringify(r));
  const go=api.observe(),gb=go.population.growthBlock||{code:'unknown',text:''};
  const gkey=gb.code==='food'&&gb.text.startsWith('预计收成')?'forecast':(gb.code||'unknown');
  growthSeconds[gkey]=Math.round(((growthSeconds[gkey]||0)+dt)*1000)/1000;
  mark();
  if(Math.abs(sim.gameTime%90)<1e-6||horizon-sim.gameTime<1e-6){const o=api.observe();samples.push({time:round(o.time),season:o.seasonIndex,pop:o.population.count,health:round(o.population.health,1),food:round(o.resources.food,2),wood:round(o.resources.wood,2),stone:round(o.resources.stone,2),ore:round(o.resources.ore,2),tools:round(o.tools.stock,2),toolWear:round(sim.resources.toolWear,3),firewood:round(o.firewood.housingStock,2),idle:o.labor.idle,plots:o.buildings.filter(b=>b.type==='plot').length,buildings:o.buildings.filter(b=>b.type!=='plot').map(b=>b.type)});}
 }
 for(const e of [...actions])if(!e.ok&&e.phase==='bootstrap')throw Error('illegal bootstrap action: '+JSON.stringify(e));
 const raw=api.snapshot();if(!raw.saved)throw Error('native save failed');
 const result=ledger.result();
 const addCounts=(dst,src)=>{for(const [k,v] of Object.entries(src||{})){if(typeof v!=='object')continue;const row=dst[k]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};for(const c of ['work','walk','haul','wait','idle','other'])row[c]+=Number(v[c])||0;}};
 const roleRows={};for(const p of result.periods)addCounts(roleRows,p.byRole);
 const yearRoles={};
 for(const y of result.years){
  const roles={};for(const p of result.periods.filter(p=>p.year===y.year))addCounts(roles,p.byRole);
  yearRoles[y.year]={year:y.year,seconds:round(y.seconds),populationSeconds:round(y.populationSeconds),secondsByClass:Object.fromEntries(Object.entries(y.counts).map(([k,v])=>[k,round(v,1)])),foodShortfallSeconds:round(y.foodShortfallSeconds),heatShortfallSeconds:round(y.heatShortfallSeconds),minHealth:round(Math.min(...result.periods.filter(p=>p.year===y.year).map(p=>p.minHealth)),1),minFood:round(Math.min(...result.periods.filter(p=>p.year===y.year).map(p=>p.minFood)),1),roles:Object.fromEntries(Object.entries(roles).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([c,n])=>[c,round(n,1)]))]))};
 }
 const roleSummary={};for(const [k,v] of Object.entries(roleRows)){const active=v.work+v.haul+v.walk;roleSummary[k]={work:round(v.work,1),haul:round(v.haul,1),walk:round(v.walk,1),wait:round(v.wait,1),idle:round(v.idle,1),other:round(v.other,1),active:round(active,1)};}
 const industryRole=(role)=>{const r=roleRows[role]||{work:0,wait:0,idle:0,haul:0,walk:0};return {work:round(r.work,1),wait:round(r.wait,1),idle:round(r.idle,1),haul:round(r.haul,1),walk:round(r.walk,1)};};
 return {seed,mode,years,horizon,targetPop,wallSeconds:round((performance.now()-wall0)/1000,1),first,samples,growthSeconds,bootstrapEnd,buildings:sim.buildings.filter(b=>b.type!=='plot').map(b=>({type:b.type,variant:b.variant??null,progress:round(b.progress,2),complete:b.progress>=1})),final:{time:round(sim.gameTime),resources:clone(api.observe().resources),deliveries:clone(sim.deliveries),toolWear:round(sim.resources.toolWear,4),pop:sim.villagers.length,plots:sim.buildings.filter(b=>b.type==='plot').length},yearsOut:Object.values(yearRoles),roleSummary,industryRoles:{blacksmith:industryRole('blacksmith'),mine:industryRole('mine'),hall:industryRole('hall'),woodcutter:industryRole('woodcutter'),lumber:industryRole('lumber'),gather:industryRole('gather'),farm:industryRole('farm')},actionCounts:actions.reduce((m,a)=>{const k=a.phase+':'+a.action.type+(a.action.building?':'+a.action.building:'');m[k]=(m[k]||0)+1;return m;},{}),notes:notes.slice(0,30),agentNotes:agent.notes.slice(0,40),nativeSaveSha256:crypto.createHash('sha256').update(raw.raw).digest('hex')};
}
fs.mkdirSync(path.dirname(outPath),{recursive:true});
const runs=[];
for(const seed of seeds)for(const mode of ['none','manual','pro']){
 console.error('ladder start',seed,mode);
 const r=runOne(seed,mode);
 console.error('ladder done',seed,mode,'firstTool',r.first.tools?.time??null,'pop',r.final.pop,'tools',r.final.deliveries.tools,'foodShort',r.yearsOut.reduce((n,y)=>n+y.foodShortfallSeconds,0),'heatShort',r.yearsOut.reduce((n,y)=>n+y.heatShortfallSeconds,0),'wall',r.wallSeconds);
 runs.push(r);
}
fs.writeFileSync(outPath,JSON.stringify({kind:'tool-production-ladder-legal-3y-not-golden',generatedAt:new Date().toISOString(),policy,years,seeds,modes:['none','manual','pro'],runs},null,2)+'\n');
console.log('wrote',outPath);
