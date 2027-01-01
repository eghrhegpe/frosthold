// τ=9 连续工时磨损下的完整工具生产链成本（普通铁匠铺 vs 分料架铁匠铺）。
// 受控夹具：真实矿场 + 护林小屋 + 铁匠铺，满覆盖（库存工具足够），真实运输与原料。
// 不是合法生存实验（食物/木柴/初始工具/道路为夹具注入，明确记录）；只读测量用 labor-ledger。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {bootGame} from './game-api.mjs';
import {makeLaborLedger} from './labor-ledger.mjs';

const round=(v,d=3)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const clone=o=>JSON.parse(JSON.stringify(o));
const args=process.argv.slice(2);
const arg=(name,def)=>{const p=args.find(a=>a.startsWith('--'+name+'='));return p?p.slice(name.length+3):def;};
const seeds=arg('seeds','11,37,7').split(',').map(Number);
const targetToolsArg=Number(arg('targetTools',6));
const outPath=arg('out',path.resolve(import.meta.dirname,'fixtures/tool-chain-cost/results.json'));
const SEED_DEFAULT=11;

function configureVillagers(sim){
 sim.scenario.policies.immigration.mode='none';
 if(sim.scenario.policies.family)sim.scenario.policies.family.mode='none';
 for(const v of sim.villagers)Object.assign(v,{job:null,state:'idle',path:[],lot:null,wait:0,readyAt:0,retryAt:0,age:3600});
}
function paveFreeGrass(sim){
 for(const t of sim.grid)if(t.type==='grass'&&!t.build&&!t.road&&!t.roadSite){t.road=true;t.roadPaidWood=0;}
}
function nearest(api,sim,type,needRock=false){
 const sites=api.sites(type,sim.grid.length);
 const rows=sites.map(p=>({p,d:Math.hypot(p[0]-1.8,p[1]-1.8),rock:sim.footprintCells(type,...p).filter(t=>t?.type==='rock').length}));
 rows.sort((a,b)=>Number(needRock&&b.rock>0)-Number(needRock&&a.rock>0)||a.d-b.d);
 if(!rows.length)throw Error('no legal site '+type);
 return rows[0].p;
}
export function measure(seed,variant='normal',targetTools=6){
 const wall0=Date.now();
 const ledger=makeLaborLedger();
 const {sim,api}=bootGame(seed,{tutorial:false,ledger});
 configureVillagers(sim);
 const hall=sim.buildings.find(b=>b.type==='hall');hall.active=false;
 const sites={mine:nearest(api,sim,'mine',true),lumber:nearest(api,sim,'lumber',false),blacksmith:nearest(api,sim,'blacksmith',false)};
 const mineSite=sites.mine,lumberSite=sites.lumber,smithSite=sites.blacksmith;
 sim.seedBuild('mine',...mineSite);const mine=sim.buildings.at(-1);
 sim.seedBuild('lumber',...lumberSite);const lumber=sim.buildings.at(-1);
 sim.seedBuild('blacksmith',...smithSite);const smith=sim.buildings.at(-1);
 for(const b of [mine,lumber,smith]){b.active=false;b.workers=[];}
 mine.stopAt=100; smith.stopAt=100;
 lumber.stopAt=40; lumber.forestPlant=false; lumber.forestCut=true; lumber.forestCutTokens=-1;
 paveFreeGrass(sim);
 Object.assign(sim.resources,{food:300,wood:0,stone:0,ore:0,firewood:60,tools:6,toolWear:0,health:100,happiness:100});
 for(const k of Object.keys(sim.resources.foodTypes||{}))sim.resources.foodTypes[k]=0;
 if(sim.resources.foodTypes)sim.resources.foodTypes.grain=300;
 let upgrade=null;
 if(variant==='sortingRack'){
  sim.resources.stone=2;
  const act={type:'upgradeBlacksmith',buildingId:smith.id};
  smith.active=true;
  const r=api.execute(act);
  if(!r.ok)throw Error('legal sortingRack upgrade failed: '+JSON.stringify(r));
  const t0=sim.gameTime;
  let guard=0;
  while(!smith.variant&&guard++<4000){const a=api.advance(.05);if(!a.ok)throw Error('upgrade advance failed');}
  if(smith.variant!=='sortingRack')throw Error('upgrade did not complete');
  upgrade={legalAction:act,stoneCost:2,startedAt:round(t0,2),completedAt:round(sim.gameTime,2),elapsedSeconds:round(sim.gameTime-t0,2)};
  smith.active=false;
  // Close the upgrade period at a season boundary so production accounting starts clean.
  const toBoundary=90-(sim.gameTime%90||90);
  for(let i=0;i<Math.ceil((toBoundary+0.01)/.5);i++){if(!api.advance(.5).ok)throw Error('boundary advance failed');}
  const u=ledger.result();const upPeriods=u.periods.slice(0);
  upgrade.villagerCounts=Object.fromEntries(['work','walk','haul','wait','idle'].map(k=>[k,round(upPeriods.reduce((n,p)=>n+(p.counts[k]||0),0),1)]));
 }
 const baselinePeriods=ledger.result().periods.length;
 // Reset to a clean production start; all materials must be produced by the chain itself.
 Object.assign(sim.resources,{food:300,wood:0,stone:0,ore:0,firewood:60,tools:6,toolWear:0,health:100,happiness:100});
 if(sim.resources.foodTypes){for(const k of Object.keys(sim.resources.foodTypes))sim.resources.foodTypes[k]=0;sim.resources.foodTypes.grain=300;}
 for(const b of [mine,lumber,smith]){b.active=true;b.workers=[];b.priority=3;b.staffLimit=sim.buildingDefs[b.type]?.jobs??1;b.autoStaff??=true;}
 for(const v of sim.villagers)Object.assign(v,{job:null,state:'idle',path:[],lot:null,wait:0,readyAt:0,retryAt:0,age:3600});
 const startDel=clone(sim.deliveries),startTime=sim.gameTime;
 const probe={wear:0,wearByJob:{},spent:0,lossEvents:0};
 const origAfter=sim.p2.afterCycle;
 sim.p2.afterCycle=function(v,b,wear=0,action=null){
  const before=sim.resources.tools;
  if(Number(wear)>0&&action===null&&sim.gameTime>startTime-1e-9){probe.wear+=Number(wear);const k=b?.type||v?.job?.type||'other';probe.wearByJob[k]=(probe.wearByJob[k]||0)+Number(wear);}
  const res=origAfter.apply(this,arguments);
  const spent=Math.max(0,before-sim.resources.tools);
  if(spent>0&&sim.gameTime>startTime-1e-9){probe.spent+=spent;probe.lossEvents++;}
  return res;
 };
 const deliveryTimes=[];
 let guard=0;
 while((sim.deliveries.tools-startDel.tools)<targetTools-1e-9&&guard++<7200){
  const r=api.advance(.25);if(!r.ok)throw Error('production advance failed '+JSON.stringify(r));
  if(sim.deliveries.tools-startDel.tools>deliveryTimes.length){deliveryTimes.push(round(sim.gameTime-startTime,2));}
  if(sim.gameTime-startTime>1800)break;
 }
 sim.p2.afterCycle=origAfter;
 const result=ledger.result();
 const prodPeriods=result.periods.slice(baselinePeriods);
 const counts={};for(const k of ['work','walk','haul','wait','idle','other'])counts[k]=round(prodPeriods.reduce((n,p)=>n+(p.counts[k]||0),0),2);
 const byRole={};for(const p of prodPeriods)for(const [role,c] of Object.entries(p.byRole)){const e=byRole[role]??={work:0,walk:0,haul:0,wait:0,idle:0};for(const k of Object.keys(e))e[k]+=c[k]||0;}
 for(const e of Object.values(byRole))for(const k of Object.keys(e))e[k]=round(e[k],2);
 const deliveredGross=sim.deliveries.tools-startDel.tools;
 const nominalWearTools=probe.wear/40;
 const netToolsGained=deliveredGross-nominalWearTools;
 const active=counts.work+counts.walk+counts.haul+counts.wait;
 const productive=counts.work+counts.walk+counts.haul;
 const out={
  seed,variant,targetTools,deliveredTools:round(deliveredGross,3),deliveryTimes,elapsedSeconds:round(sim.gameTime-startTime,2),
  initial:{tools:6,toolWear:0,wood:0,ore:0,food:300,firewood:60,note:'controlled fixture; road tiles seeded; not a survival claim'},
  sites:{mine:mineSite,lumber:lumberSite,blacksmith:smithSite},upgrade,
  wear:{points:round(probe.wear,4),nominalTools:round(nominalWearTools,4),spentIntegerTools:probe.spent,spentEvents:probe.lossEvents,byJob:Object.fromEntries(Object.entries(probe.wearByJob).map(([k,v])=>[k,round(v,4)]))},
  netToolsGained:round(netToolsGained,4),selfConsumptionPerDeliveredTool:round(nominalWearTools/Math.max(1e-9,deliveredGross),4),
  countsPerDeliveredTool:{work:round(counts.work/deliveredGross,2),walk:round(counts.walk/deliveredGross,2),haul:round(counts.haul/deliveredGross,2),wait:round(counts.wait/deliveredGross,2),active:round(active/deliveredGross,2),productive:round(productive/deliveredGross,2),idle:round(counts.idle/deliveredGross,2)},
  laborPerNetTool:{active:round(active/Math.max(1e-9,netToolsGained),2),productive:round(productive/Math.max(1e-9,netToolsGained),2),work:round(counts.work/Math.max(1e-9,netToolsGained),2),walk:round(counts.walk/Math.max(1e-9,netToolsGained),2),haul:round(counts.haul/Math.max(1e-9,netToolsGained),2),wait:round(counts.wait/Math.max(1e-9,netToolsGained),2)},
  rawCounts:counts,rawByRole:byRole,
  final:{tools:round(sim.resources.tools,3),toolsStockDelta:round(sim.resources.tools-6,3),toolWear:round(sim.resources.toolWear,4),wood:round(sim.resources.wood,2),ore:round(sim.resources.ore,2),deliveries:{ore:round(sim.deliveries.ore-startDel.ore,2),tools:round(deliveredGross,2)},pop:sim.villagers.length},
  wallMs:Date.now()-wall0
 };
 return out;
}
const isMain=process.argv[1]&&path.resolve(process.argv[1])===path.resolve(import.meta.filename);
if(isMain){
 const runs=[];
 for(const seed of seeds)for(const variant of ['normal','sortingRack']){
  console.error('chain start',seed,variant);
  const r=measure(seed,variant,targetToolsArg);runs.push(r);
  console.error('chain done',seed,variant,'delivered',r.deliveredTools,'t',r.elapsedSeconds,'active/tool',r.countsPerDeliveredTool.active,'net/tool',r.laborPerNetTool.active,'wear',r.wear.points,'u',r.upgrade?.elapsedSeconds);
 }
 fs.mkdirSync(path.dirname(outPath),{recursive:true});
 fs.writeFileSync(outPath,JSON.stringify({kind:'tool-tau9-full-chain-cost-not-golden',generatedAt:new Date().toISOString(),runs},null,2)+'\n');
 console.log('wrote',outPath);
}
