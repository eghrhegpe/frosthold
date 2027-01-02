// 合法增长 32→50→100 人综合经营试点：从 F3 36×36 seed719 32 人合法中期存档出发，
// 仅通过公开 GameAPI（build / sites / execute / advance / observe）扩张住房、农田、仓储、
// 林业、劈柴、工具产业（矿场/铁匠铺）、合法工业堆场与道路；不注入资源、不 spawnVillager、
// 不 seedBuild、不改任何生产规则。工业堆场仅用只读探针记录真实入库/出库吞吐。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {bootGame} from './game-api.mjs';
import {makeF3SourcePatch} from './wilderness-variants.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const args=process.argv.slice(2);
const param=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=').slice(1).join('=');
const fixturePath=param('fixture')||path.resolve(import.meta.dirname,'fixtures/wilderness/f3-mid719-32.json');
const seconds=Number(param('seconds')||2400);
const target=Number(param('target')||100);
const decisionEvery=Number(param('decision')||5);
const smoke=args.includes('--smoke');
const outPath=param('out')||path.resolve(import.meta.dirname,'fixtures/legal-growth-50-100/result.json');
const raw=fs.readFileSync(fixturePath,'utf8');
const fixture=JSON.parse(raw);
const round=(v,d=2)=>Number.isFinite(v)?Number(v.toFixed(d)):v;

const probePatch=`
(()=>{
 const P={whAdd:{wood:0,stone:0,ore:0},whTake:{wood:0,stone:0,ore:0},whBindCount:0};
 const _a=industrialWarehouseAdd;
 industrialWarehouseAdd=function(b,kind,amount){const r=_a.apply(this,arguments);if(r>0&&kind in P.whAdd)P.whAdd[kind]+=r;return r;};
 const _t=industrialWarehouseTake;
 industrialWarehouseTake=function(store,kind,amount){const r=_t.apply(this,arguments);if(r>0&&store&&kind in P.whTake)P.whTake[kind]+=r;return r;};
 const _b=industrialBindDestination;
 industrialBindDestination=function(lot,store){const r=_b.apply(this,arguments);if(store&&store.type==='warehouse')P.whBindCount++;return r;};
 globalThis.__experimentProbe=P;return P;
})();
`;

const ledger=makeLaborLedger();
const {sim,api}=bootGame(719,{nativeRaw:raw,tutorial:false,sourcePatch:makeF3SourcePatch(36),experimentPatch:probePatch,ledger});
const probe=sim.experimentProbe;
const startObs=api.observe();
const init={time:round(startObs.time),pop:startObs.population.count,cap:startObs.population.cap,health:startObs.population.health,food:round(startObs.resources.food),wood:round(startObs.resources.wood),stone:round(startObs.resources.stone),tools:startObs.tools.stock,season:startObs.season};
const buildings=()=>startObs.buildings.map(b=>b.id);
const initialIds=new Set(buildings());
const log=[];const actions=[];const failures=[];const samples=[];const milestones={};const actionCosts={};
let warehouseId=null,warehouseDoneAt=null,warehouseWoodClosed=false,roadPlanned=false,stonePitWanted=true;
let lastDecision=-Infinity;
function act(a,why){
 const r=api.execute(a);
 const rec={t:round(sim.gameTime),why,action:a,ok:!!r.ok,error:r.ok?null:r.error,result:r.ok?r.result:null};
 actions.push(rec);
 if(!r.ok)failures.push(rec);
 else if(a.type==='build'){const c=sim.buildingDefs[a.building]?.cost||{};for(const [k,v] of Object.entries(c))actionCosts[k]=(actionCosts[k]||0)+(Number(v)||0);}
 return r;
}
function pickSite(type,near){
 const list=api.sites(type,300);
 if(!list.length)return null;
 const out=list.map(([x,z,rot])=>({x,z,rot,d:near?Math.hypot(x-near.x,z-near.z):Math.hypot(x,z)})).sort((a,b)=>a.d-b.d||a.x-b.x||a.z-b.z);
 const c=out[0];return {x:c.x,z:c.z,rot:c.rot??0,d:round(c.d)};
}
function counts(o){
 const c={};for(const b of o.buildings){const k=b.type+(b.complete?'':'_pending');c[k]=(c[k]||0)+1;}
 return c;
}
function hasPending(o,type){return o.buildings.some(b=>!b.complete&&b.type===type);}
function nonPlotPending(o){return o.buildings.filter(b=>!b.complete&&b.type!=='plot');}
function summary(o,tag){
 const c=counts(o);const w=o.buildings.find(b=>b.id===warehouseId);
 return {tag,t:round(o.time),year:o.year,season:o.seasonIndex,seasonTime:round(o.seasonTime,1),pop:o.population.count,cap:o.population.cap,health:round(o.population.health,1),happiness:round(o.population.happiness,1),growthBlock:o.population.growthBlock?.code,
  food:round(o.resources.food),wood:round(o.resources.wood),stone:round(o.resources.stone),ore:round(o.resources.ore),tools:round(o.tools.stock),toolCoverage:round(o.tools.coverage,3),toolPosts:o.tools.posts,toolWearRemaining:round(o.tools.wearRemainingToLoss,1),
  storageUsed:round(o.storage.used),storageCap:round(o.storage.cap),storageUtil:round(o.storage.utilization,3),
  firewoodHousing:round(o.firewood.housingStock),firewoodTarget:round(o.firewood.winterTarget),firewoodCoverage:round(o.firewood.coverage,3),firewoodShortfall:round(o.firewood.shortfall),
  annualFoodDemand:round(o.needs.annualFoodDemand,1),foodOutlookSafe:!!o.needs.foodOutlook?.safe,foodOutlookMin:round(o.needs.foodOutlook?.minStock,1),
  labor:o.labor,counts:c,
  warehouse:w&&w.complete?{id:w.id,x:w.x,z:w.z,stored:w.warehouse?.stored,reserved:w.warehouse?.reserved,room:w.warehouse?.room,items:w.warehouse?.items,accept:w.warehouse?.accept}:null,
  whFlow:probe?{add:{...probe.whAdd},take:{...probe.whTake},binds:probe.whBindCount}:null,
  roads:o.roads,definitions:undefined,
 };
}
function tryBuild(o,type,why,near,filter){
 if(o.resources.wood<(sim.buildingDefs[type]?.cost?.wood||0)||o.resources.stone<(sim.buildingDefs[type]?.cost?.stone||0))return false;
 const s=pickSite(type,near);if(!s){log.push({t:round(o.time),type,skip:'no legal site'});return false;}
 const r=act({type:'build',building:type,x:s.x,z:s.z,rot:s.rot},why);
 if(r.ok){
  if(type==='warehouse')warehouseId=null; // set after observe sees building
  log.push({t:round(o.time),built:type,id:r.result?.buildingId,x:s.x,z:s.z,why});
 }
 return r.ok;
}
function applyWarehouse(o){
 if(!warehouseId){
  const w=o.buildings.filter(b=>b.type==='warehouse'&&!initialIds.has(b.id)).sort((a,b)=>a.id-b.id)[0];
  if(w)warehouseId=w.id;
 }
 const w=o.buildings.find(b=>b.id===warehouseId);
 if(!w||!w.complete)return;
 if(warehouseDoneAt===null){warehouseDoneAt=round(o.time);}
 if(!warehouseWoodClosed){
  const r=act({type:'setWarehouseAccept',buildingId:warehouseId,kind:'wood',enabled:false},'仓库转为矿石/石材专用：关闭木材接收，避免生长发育期锁死木材');
  if(r.ok){warehouseWoodClosed=true;log.push({t:round(o.time),warehouseClosedWood:warehouseId});}
 }
 // 单次尝试一小段合法道路：仓库完工后，从仓库/矿场附近找连续可行 roadLand 格。
 if(!roadPlanned&&warehouseWoodClosed){
  roadPlanned=true;
  const wh=w;const cells=[];
  const W=sim.GRID_W,H=sim.GRID_H;
  for(const [dx,dz] of [[3,0],[4,0],[5,0],[5,-1],[5,-2]]){const gx=Math.round(wh.x+dx+W/2),gz=Math.round(wh.z+dz+H/2);if(gx<0||gz<0||gx>=W||gz>=H)continue;const t=sim.grid[gz*W+gx];if(t&&sim.roadLand(t)&&!t.build&&!t.road)cells.push({x:t.x,z:t.z});}
  if(cells.length>=2){const r=act({type:'planRoad',cells},'仓库/工业区旁合法短道路：验证道路进入同一经营过程');log.push({t:round(o.time),roadPlan:cells.length,ok:r.ok,error:r.ok?null:r.error,want:cells});}
  else log.push({t:round(o.time),roadPlan:0,skip:'no consecutive roadLand near warehouse'});
 }
}
function decide(o){
 applyWarehouse(o);
 const c=counts(o),pop=o.population.count,cap=o.population.cap;
 const done=t=>c[t]||0,pend=o.buildings.filter(b=>!b.complete);
 const pendingPlots=pend.filter(b=>b.type==='plot').length;
 const safe=!!o.needs.foodOutlook?.safe, food=Number(o.resources.food)||0, annual=Number(o.needs.annualFoodDemand)||1;
 const fuel=Number(o.firewood.coverage)||0, health=Number(o.population.health)||0, wood=Number(o.resources.wood)||0, stone=Number(o.resources.stone)||0;
 const idle=Number(o.labor?.idle)||0;
 const season=Number(o.seasonIndex)||0;
 // 住房：床位满、口粮/健康/柴覆盖达标、无其他工地时扩一间（+3床，7木）。
 // 放在非农田施工之前；春季木柴天然低谷时，只要劈柴场数量覆盖当前床位就允许扩房。
 const nonPlot=nonPlotPending(o);
 const houseSeason=season<=1||(season===2&&Number(o.seasonTime||0)<35);
 const houseFoodFloor=Math.max(70,annual*0.5);
 const fuelOk=fuel>=0.85||(season<=1&&health>=70&&food>=houseFoodFloor&&done('woodcutter')>=Math.ceil(cap/15));
 const houseGate=cap<target&&pop>=cap-1&&!hasPending(o,'house')&&nonPlot.length===0&&pendingPlots===0&&houseSeason&&food>=houseFoodFloor&&health>=55&&fuelOk&&wood>=22;
 if(houseGate){if(tryBuild(o,'house',`人口${pop}/${cap}，口粮${round(food)}、健康${round(health,1)}、柴覆盖${round(fuel,2)}，合法扩房`,null))return 'house';}
 // 1) 工业堆场尽早合法落地（先于大规模扩房），完工后关木材接收、保留石/矿。
 if(done('warehouse')===0&&!nonPlotPending(o).length&&pop>=Math.min(48,target-2)&&wood>=20&&stone>=5){
  const near=o.buildings.find(b=>b.type==='blacksmith'&&b.complete)||{x:0,z:0};
  if(tryBuild(o,'warehouse','工业区综合试点：合法工业堆场（8木5石）',{x:(near.x+5)/2,z:(near.z+5)/2}))return 'warehouse';
 }
 // 2) 采石场：仓库消耗 5 石后补真实石材，供黑铁铺/升级。
 if(stonePitWanted&&done('stonePit')===0&&!nonPlotPending(o).length&&cap>32&&wood>=15&&stone<8){
  if(tryBuild(o,'stonePit','补充石材来源，支撑工具产业扩产',null))return 'stonePit';
 }
 // 非农田设施串行施工：一次只推进一个非 plot 工地，避免多工地同时抽走耕种/劈柴劳动力。
 const anyNonPlotPending=nonPlotPending(o).length>0;
 // 3) 工具产业扩产：人口/岗位增长后扩第二矿场与铁匠铺（真实材料+建设）。
 if(!anyNonPlotPending&&cap>=55&&done('blacksmith')<2&&wood>=35&&stone>=5){
  const near=o.buildings.find(b=>b.type==='blacksmith'&&b.complete)||{x:0,z:0};
  if(tryBuild(o,'blacksmith','人口扩张后工具需求增加：第二铁匠铺',near))return 'blacksmith2';
 }
 if(!anyNonPlotPending&&cap>=55&&done('mine')<2&&wood>=25&&stone>=5){
  const near=o.buildings.find(b=>b.type==='mine'&&b.complete)||{x:0,z:0};
  if(tryBuild(o,'mine','第二铁匠铺需要本地矿石：第二矿场',near))return 'mine2';
 }
 // 4) 粮食：只在春/夏（生长季）按住房容量扩田；冬季不扩田，避免抢占劈柴与保暖劳动力。
 //    粮情在冬季天然为 false（无当月产出），不能据此加急扩田。
 const plantingSeason=season<=1||(season===2&&Number(o.seasonTime||0)<35);
 const desiredPlots=Math.min(145,Math.ceil(cap*1.35)+((!safe&&food<annual*0.7&&plantingSeason)?5:0));
 if(plantingSeason&&fuel>=0.05&&(fuel>=0.85||idle>=6)&&!hasPending(o,'house')&&(done('plot')+pendingPlots)<desiredPlots&&pendingPlots===0&&idle>=4&&wood>=10&&o.storage.utilization<0.88){
  const near={x:0,z:0};
  if(tryBuild(o,'plot','生长季按新增床位同步扩田，保持口粮自给',near))return 'plot';
 }
 // 5) 粮仓：仓储利用到 70% 前扩仓，避免丰粮爆仓。
 if(!anyNonPlotPending&&wood>=20&&(o.storage.utilization>=0.70||o.storage.used+45>o.storage.cap)){
  if(tryBuild(o,'granary','仓储利用接近上限，扩粮仓',null))return 'granary';
 }
 // 6) 劈柴场：随人口/冬柴目标增加劈柴能力，避免冬天停工/幸福下降。
 const wantWoodcutter=Math.max(3,Math.ceil(cap/15));
 if(!anyNonPlotPending&&done('woodcutter')<wantWoodcutter&&wood>=20&&(fuel<1.30||cap>=30)){
  if(tryBuild(o,'woodcutter','人口增加后冬柴目标上升，扩劈柴能力',null))return 'woodcutter';
 }
 // 7) 林业：随住房容量扩护林小屋，保证木材长期供给。
 const wantLumber=cap>=76?4:cap>=41?3:2;
 if(!anyNonPlotPending&&done('lumber')<wantLumber&&wood>=25){
  if(tryBuild(o,'lumber','住房/农田扩张后林业能力同步提升',null))return 'lumber';
 }
 // 8) 采集：补全年食物来源，减少季节波动。
 const wantGather=cap>=76?4:cap>=45?3:2;
 if(!anyNonPlotPending&&done('gather')<wantGather&&wood>=25&&o.storage.utilization<0.86&&(food<annual*0.8||pop>=cap-2)){
  if(tryBuild(o,'gather','口粮安全边际不足时补全年采集',null))return 'gather';
 }
 return null;
}

const t0=performance.now();const cutStart=startObs.time;
let lastSample=-Infinity;
let lastO=startObs;
function capture(o){
 const s=summary(o,'sample');samples.push(s);
}
capture(startObs);
while(Math.abs(sim.gameTime-startObs.time)<seconds-1e-6){
 const o=api.observe();
 if(o.time-lastDecision>=decisionEvery-1e-9){lastDecision=o.time;decide(o);}
 const r=api.advance(Math.min(5,seconds-(sim.gameTime-startObs.time)));assert.ok(r.ok,JSON.stringify(r));
 const now=api.observe();
 if(now.population.count>=50&&!milestones['50']){milestones['50']={...summary(now,'milestone-50')};console.error('MILESTONE 50 t',round(now.time),'wall',Math.round((performance.now()-t0)/1000));}
 if(now.population.count>=100&&!milestones['100']){milestones['100']={...summary(now,'milestone-100')};console.error('MILESTONE 100 t',round(now.time),'wall',Math.round((performance.now()-t0)/1000));}
 if(now.time-lastSample>=30-1e-9){lastSample=now.time;capture(now);if(Math.round(now.time-cutStart)%60===0)console.error('PROGRESS t',round(now.time),'Y',now.year,'S',now.seasonIndex,Math.round(now.seasonTime),'pop',now.population.count+'/'+now.population.cap,'food',round(now.resources.food),'wood',round(now.resources.wood),'stone',round(now.resources.stone),'fuel',round(now.firewood.coverage,2),'idle',now.labor.idle,'acts',actions.length,'wall',Math.round((performance.now()-t0)/1000));}
 lastO=now;
 if(target<=50&&now.population.count>=50&&now.time-startObs.time>120)break;
 if(target>=100&&now.population.count>=100&&now.time-startObs.time>seconds-60)break;
}
const end=api.observe();capture(end);
const endSummary=summary(end,'final');
let snap=null;try{const s=api.snapshot();snap={rawSHA:crypto.createHash('sha256').update(s.raw).digest('hex'),bytes:s.raw.length};}catch(e){snap={error:e.message};}
const led=ledger.result();
const roles={};for(const p of led.periods)for(const [role,row] of Object.entries(p.byRole||{})){const d=roles[role]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};for(const k of Object.keys(d))d[k]+=Number(row[k])||0;}
const sectorOf=role=>{const x=String(role);if(x.startsWith('transport:')||x.startsWith('input:'))return '物流搬运';if(x.startsWith('construction'))return '建设';if(x==='no-task')return '空闲';if(x==='farm'||x==='plot')return '农业';if(['gather','hunter','fisher','forage'].includes(x))return '采集';if(x==='lumber'||x==='woodcutter')return '林业';if(x==='mine'||x==='blacksmith')return '矿冶工具';if(['mill','bakery','tailor'].includes(x))return '加工';if(x==='hall')return '建设与服务';return '其他';};
const sectors={};for(const [role,row] of Object.entries(roles)){const k=sectorOf(role);const d=sectors[k]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};for(const c of Object.keys(d))d[c]+=row[c];}
const rv=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([c,n])=>[c,round(n,1)]))]));
const laborLedger={roles:rv(roles),sectors:rv(sectors),closure:round(led.periods.reduce((n,p)=>n+(Number(p.populationSeconds)||0),0),1)};
const wall=Math.round(performance.now()-t0);
const result={
 kind:'frosthold-legal-growth-50-100-pilot',legal:true,fixture:{path:path.basename(fixturePath),sha256:crypto.createHash('sha256').update(raw).digest('hex')},
 runtime:{build:'node experiments/legal-growth-50-100.mjs',ledger:true},
 rule:'Public GameAPI only: api.legalActions/sites/execute/advance/observe; no resource injection, no spawnVillager, no seedBuild, no world/rule mutation. Warehouse throughput counters are read-only probes around production functions.',
 target,seconds,decisionEvery,wallSeconds:wall,start:{...init,counts:counts(startObs),roads:startObs.roads},
 milestones,actionCosts:Object.fromEntries(Object.entries(actionCosts).map(([k,v])=>[k,round(v)])),successfulActions:actions.filter(a=>a.ok).length,failedActions:failures.length,
 buildingCounts:endSummary.counts,actionLog:actions.map(a=>({t:a.t,why:a.why,type:a.action.type,building:a.action.building||null,kind:a.action.kind||null,x:a.action.x??null,z:a.action.z??null,cells:a.action.cells?.length??null,ok:a.ok,error:a.error})),
 failures:failures.map(a=>({t:a.t,action:a.action,error:a.error})),roadLog:log.filter(x=>x.roadPlan!==undefined),
 sampleCount:samples.length,samples:samples.filter((s,i)=>i%2===0||['milestone-50','milestone-100','final'].includes(s.tag)),
 laborLedger,final:endSummary,snapshot:snap,outcome:{reached50:!!milestones['50'],reached100:!!milestones['100'],finalPop:end.population.count,finalCap:end.population.cap,warehouseId,warehouseDoneAt,warehouseWoodClosed,roadPlanned},
};
fs.mkdirSync(path.dirname(outPath),{recursive:true});
fs.writeFileSync(outPath,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({...result,actionLog:undefined,failures:undefined,samples:undefined,snapshot:undefined},null,2));
console.log('wrote',outPath,'wall',wall);
