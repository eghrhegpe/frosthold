// L2 矿业—工具链研究：从 seed 11 的合法中期存档出发，只读追踪 360 秒。
// 默认读取已提交的合法存档夹具；--refresh 会用零库存合法策略重跑到断点并更新夹具。
// 运行：node build.mjs && node experiments/mining-tool-cycle-audit.mjs [--seconds=360] [--refresh]
import fs from 'node:fs';
import path from 'node:path';
import { bootGame } from './game-api.mjs';
import { makeLaborLedger } from './labor-ledger.mjs';
import { runOne } from './tool-tau9-legal.mjs';

const args=process.argv.slice(2);
const arg=(name,def)=>{const p=args.find(a=>a.startsWith('--'+name+'='));return p?p.slice(name.length+3):def;};
const seconds=Number(arg('seconds',360));
const outPath=arg('out',path.resolve(import.meta.dirname,'fixtures/mining-tool-cycle/results-seed11.json'));
const savePath=arg('save',path.resolve(import.meta.dirname,'fixtures/mining-tool-cycle/seed11-midgame-save.json'));
const round=(v,d=3)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const clone=o=>JSON.parse(JSON.stringify(o));

if(args.includes('--refresh')||!fs.existsSync(savePath)){
  console.error('generating legal seed11 midgame save via tool-tau9-legal bootstrap...');
  const {summary}=runOne(11,{stopAt:1615,includeSave:true});
  const raw=summary.saveRaw;
  const parsed=JSON.parse(raw);
  fs.mkdirSync(path.dirname(savePath),{recursive:true});
  fs.writeFileSync(savePath,JSON.stringify({kind:'legal-seed11-midgame-save',seed:11,source:'tool-tau9-legal strict-zero-stock legal GameAPI run',time:summary.final.time,resources:summary.final.resources,deliveries:summary.final.deliveries,buildings:summary.buildings,saveRaw:raw},null,2)+'\n');
  console.error('wrote',savePath,'time',summary.final.time,'rawBytes',raw.length);
}

const fixture=JSON.parse(fs.readFileSync(savePath,'utf8'));
const ledger=makeLaborLedger();
const {sim,api}=bootGame(11,{nativeRaw:fixture.saveRaw,ledger});
if(sim.materialVersion!==2)throw new Error('midgame save must use V2 economy');

const inventory=k=>round((sim.resources[k]||0)+sim.buildingInputTotal(k)+sim.groundLots.reduce((n,l)=>n+((l.kind===k)?Number(l.amount)||0:0),0),4);
const makeSnap=()=>({
  time:round(sim.gameTime),season:sim.seasonIndex,pop:sim.villagers.length,
  resources:clone(api.observe().resources),deliveries:clone(sim.deliveries),
  inventory:{ore:inventory('ore'),tools:inventory('tools'),wood:inventory('wood')},
  toolWear:round(sim.resources.toolWear||0,4),
  buildings:sim.buildings.filter(b=>['mine','blacksmith'].includes(b.type)&&!b.removed).map(b=>({
    id:b.id,type:b.type,progress:round(b.progress,3),complete:b.progress>=1,active:b.active!==false,
    staffLimit:b.staffLimit||0,openPosts:sim.jobLimit(b),workers:(b.workers||[]).length,
    localInputs:clone(b.inputs||{}),stopAt:b.stopAt??null,stopped:sim.productionJobStopped(b),
    workerStates:(b.workers||[]).map(v=>v.state),
  })),
});
const start=makeSnap();
const reasonSeconds={mine:{},blacksmith:{}};
const samples=[];
let elapsedSeconds=0;
let prevWear=Number(sim.resources.toolWear)||0, wearWraps=0, wearMax=prevWear;
function reasonFor(b){
  if(!b||b.removed)return 'absent';
  if(b.progress<1)return 'building';
  if(b.active===false)return 'inactive';
  // 先区分“目标已达成/库存闸门”和“缺原料”，再区分岗位未开或岗位无人。
  const targets=sim.productionTargets('all');
  if(b.type==='mine'){
    const t=targets.ore;
    if(t.stock+1e-7>=t.target)return 'target_or_stock_reached';
  }else if(b.type==='blacksmith'){
    const t=targets.tools;
    if(t.stock+1e-7>=t.target)return 'target_or_stock_reached';
    const oreReady=(Number(b.inputs?.ore)||0)>=2||(Number(sim.resources.ore)||0)>=2;
    const woodReady=(Number(b.inputs?.wood)||0)>=1||(Number(sim.resources.wood)||0)>=1;
    if(!oreReady)return 'missing_ore';
    if(!woodReady)return 'missing_wood';
  }
  const open=sim.jobLimit(b);
  const workers=(b.workers||[]).length;
  if(open<=0)return 'no_open_posts';
  if(workers===0)return 'unstaffed';
  if((b.workers||[]).some(v=>v.state==='working'))return 'working';
  return 'traveling_or_handling';
}
function classify(){
  for(const type of ['mine','blacksmith']){
    const bs=sim.buildings.filter(b=>b.type===type&&!b.removed);
    if(!bs.length){reasonSeconds[type].absent=(reasonSeconds[type].absent||0)+.5;continue;}
    for(const b of bs){
      const r=reasonFor(b);
      reasonSeconds[type][r]=round((reasonSeconds[type][r]||0)+.5,2);
    }
  }
}
for(let i=0;i<Math.round(seconds*2);i++){
  const r=api.advance(.5);
  if(!r.ok)throw new Error('legal advance failed at '+sim.gameTime);
  classify(); elapsedSeconds+=.5;
  const curWear=Number(sim.resources.toolWear)||0;
  if(curWear+1e-6<prevWear)wearWraps++;
  wearMax=Math.max(wearMax,curWear); prevWear=curWear;
  if(i%10===9||i===Math.round(seconds*2)-1){
    const o=api.observe();
    samples.push({time:round(sim.gameTime),season:o.seasonIndex,pop:o.population.count,
      ore:round(o.resources.ore,2),tools:round(o.tools?.stock??o.resources.tools??0,2),toolWear:round(sim.resources.toolWear||0,2),
      deliveriesOre:round(sim.deliveries.ore||0,2),deliveriesTools:round(sim.deliveries.tools||0,2),
      mine:makeSnap().buildings.filter(b=>b.type==='mine').map(b=>({w:b.workers,open:b.openPosts,state:reasonFor(sim.buildings.find(x=>x.id===b.id))})),
      blacksmith:makeSnap().buildings.filter(b=>b.type==='blacksmith').map(b=>({w:b.workers,open:b.openPosts,state:reasonFor(sim.buildings.find(x=>x.id===b.id))})),
    });
  }
}
const end=makeSnap();
const ledgerOut=ledger.result();
function roleTotals(){
  const roles={};
  for(const p of ledgerOut.periods){
    for(const [role,row] of Object.entries(p.byRole||{})){
      const dst=roles[role]??={work:0,walk:0,haul:0,wait:0,idle:0,other:0};
      for(const k of Object.keys(dst))dst[k]+=Number(row[k])||0;
    }
  }
  return Object.fromEntries(Object.entries(roles).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([c,n])=>[c,round(n,1)]))]));
}
const roles=roleTotals();
const outputDelta=(k)=>round((end.deliveries[k]||0)-(start.deliveries[k]||0),3);
const toolProduced=outputDelta('tools');
const toolStart=start.inventory.tools, toolEnd=end.inventory.tools;
const oreProduced=outputDelta('ore');
const result={
  kind:'mining-tool-cycle-audit-seed11-legal-midgame',
  note:'只读观测：从已提交合法中期存档启动，不注入资源、不写经营动作；仅用 GameAPI.advance 推进时间。',
  seed:11,seconds,midgame:{time:fixture.time,resources:fixture.resources,deliveries:fixture.deliveries,buildings:fixture.buildings},
  start,end,
  output:{oreDelivered:oreProduced,toolsDelivered:toolProduced,toolsStart:toolStart,toolsEnd:toolEnd,
    toolsConsumedOrElsewhere:round(toolStart+toolProduced-toolEnd,3),toolWearCounterStart:start.toolWear,toolWearCounterEnd:end.toolWear,toolWearCounterMax:round(wearMax,3),wearCounterWrapEventsObserved:wearWraps},
  stopReasons:{mine:reasonSeconds.mine,blacksmith:reasonSeconds.blacksmith},
  labor:{mine:roles.mine||null,blacksmith:roles.blacksmith||null},
  samples,policyWindowSeconds:seconds,
};
fs.mkdirSync(path.dirname(outPath),{recursive:true});
fs.writeFileSync(outPath,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({kind:result.kind,midgameTime:result.midgame.time,start:result.start,end:result.end,output:result.output,stopReasons:result.stopReasons,labor:result.labor},null,2));
console.log('wrote',outPath);
