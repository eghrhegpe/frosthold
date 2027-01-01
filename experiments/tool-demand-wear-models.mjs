// 全行业、全人口工具作业/磨损需求对照实验（研究脚本，不修改生产规则）。
// 受控城镇夹具：同一张 seed11 地图，固定建造 1 座议事厅、1 座采石场、1 座渔夫小屋、
// 1 座护林小屋、1 座劈柴场、1 座室外采集营地、1 座矿场、1 座铁匠铺、1 座磨坊、
// 1 座面包房、1 座裁缝铺、1 座猎人小屋，以及 ceil(P/3) 民居和 max(9,round(1.2P)) 田块。
// 人口、健康、幸福度冻结；食物/木有最低安全垫，用于隔离“工具需求”而非测试生存。
// 研究臂：
//   full     —— 正常目标/停产规则，满工具覆盖自然磨损并由矿冶/手磨链按真实规则补工具
//   zero     —— 全程无工具（每步清空中央工具库存），记录零覆盖下的动作数与缺工具未产生磨损
//   capacity —— 满覆盖且关闭全部停产/满仓门禁、补足生产输入，测季节/土地/人口约束下的潜力上限
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';

const SEED=11, YEAR_SECONDS=360, YEARS=3, DT=0.5;
const POPS=[5,10,20,30,50], MODES=['full','zero','capacity'];
const REPO=path.resolve(import.meta.dirname,'..');

const patchFor=(mode)=>`
p2.__events=[];p2.__sows=[];
{
 const __orig=p2.afterCycle;
 p2.afterCycle=function(v,b,wear,action){
  const bw=resources.toolWear||0, bt=resources.tools||0;
  const ret=__orig.apply(this,arguments);
  const aw=resources.toolWear||0, at=resources.tools||0;
  let charged=(aw-bw)+(bt-at)*40;
  if(charged<0)charged+=40;
  p2.__events.push({t:gameTime,type:b?.type||'clear',action:action??'legacy',wear:Number(wear)||0,charged,users:p2.tools.actual(),cov:p2.tools.coverage(),stock:resources.tools});
  return ret;
 };
 const __sow=sowBed;
 sowBed=function(b,bed){
  const cov=p2.tools.coverage(),users=p2.tools.actual(),stock=resources.tools;
  const ret=__sow.apply(this,arguments);
  p2.__sows.push({t:gameTime,type:b?.type||'plot',action:'sow',wear:0,charged:0,users,cov,stock});
  return ret;
 };
 p2.familyGrowthTick=()=>{};
 ${mode==='capacity'?`p2.__origPJS=productionJobStopped;productionJobStopped=()=>false;p2.__origBOF=buildingOutputFull;buildingOutputFull=()=>false;p2.__origSR=stockReached;stockReached=()=>false;p2.__origTNC=tailorNeedsClothes;tailorNeedsClothes=()=>true;`:''}
}
`;

const baseSeconds=(type,action)=>{
 if(type==='stonePit')return 12;              // stoneSeconds(): 满覆盖12，裸手24
 if(type==='mill')return 5;                    // GRAIN_PROCESS.waterCycle
 if(type==='woodcutter'||type==='hall'||type==='plot')return 12; // 2×工作间隔或手磨12
 return 6;                                     // 标准生产/采集/狩猎/捕鱼/矿冶/裁缝/面包
};
const savedSeconds=(type,action,cov)=>{
 const c=Math.max(0,Math.min(1,Number(cov)||0));
 if(type==='stonePit')return 24-24/(1+c);      // stoneSeconds=24/(1+coverage)
 const b=baseSeconds(type,action), eta=0.6+0.4*c;
 return b/0.6-b/eta;
};
const sectorOf=(type)=>{
 if(type==='plot')return '农业';
 if(type==='lumber')return '林业';
 if(type==='gather'||type==='hunter')return '采集';
 if(type==='fisher')return '渔业';
 if(type==='stonePit')return '采石';
 if(type==='mill'||type==='bakery'||type==='tailor'||type==='woodcutter'||type==='hall')return '加工';
 if(type==='mine'||type==='blacksmith')return '矿冶';
 return '其他';
};

function buildTown(P,mode){
 const {sim,api}=bootGame(SEED,{tutorial:false,experimentPatch:patchFor(mode)});
 sim.scenario.policies.immigration.mode='none';
 const hall=sim.buildings.find(b=>b.type==='hall');hall.progress=1;hall.stage='complete';
 // 允许 api.sites 返回合法候选（seedBuild 不扣费，后面统一覆盖库存）
 sim.resources.wood=1000;sim.resources.stone=1000;
 const plan=sim.grid.frontierLayoutPlan.reservedSupport;
 const depotCorridor=(t)=>t.z===12&&t.x>=8&&t.x<=16;
 const clean=(type,x,z,allowRock=false)=>sim.footprintCells(type,x,z,0).every(t=>t&&t.type!=='water'&&(allowRock||t.type!=='rock')&&!t.build&&!t.road&&!t.roadSite&&!depotCorridor(t));
 function find(type,allowRock=false){let best=null;for(let x=-9;x<=9;x++)for(let z=-9;z<=9;z++){if(clean(type,x,z,allowRock)){const d=Math.hypot(x-1.8,z-1.8);if(!best||d<best.d)best={x,z,d};}}return best&&[best.x,best.z];}
 function place(type,pref=null,allowRock=false){let p=pref;if(!p)p=find(type,allowRock);if(!p)throw Error('no site '+type);if(!clean(type,p[0],p[1],allowRock))throw Error('unclean '+type+' '+p);sim.seedBuild(type,p[0],p[1]);return sim.buildings.at(-1);}
 function placeApi(type){const sites=api.sites(type,1000);for(const p of sites){if(clean(type,p[0],p[1],true)){sim.seedBuild(type,p[0],p[1]);return sim.buildings.at(-1);}}throw Error('no clean api site '+type);}
 function placeMany(type,count){let placed=0;const sites=api.sites(type,1000);for(const p of sites){if(clean(type,p[0],p[1],true)){sim.seedBuild(type,p[0],p[1]);placed++;if(placed>=count)return;}}while(placed<count){place(type,null,true);placed++;}}
 function placePit(){let best=null;for(let x=-9;x<=9;x++)for(let z=-9;z<=9;z++){if(!clean('stonePit',x,z,true))continue;const cells=sim.footprintCells('stonePit',x,z,0);const rc=cells.filter(t=>t&&t.type==='rock').length;if(rc>0&&(!best||rc>best.rc))best={x,z,rc};}if(!best)throw Error('no rock pit site');sim.seedBuild('stonePit',best.x,best.z);return sim.buildings.at(-1);}
 // 关键产业真实保留站点
 place('lumber',plan.lumber,true);place('woodcutter',plan.woodcutter,true);place('gather',sim.grid.frontierLayoutPlan.selectedCamp,true);place('mine',plan.mine,true);place('blacksmith',plan.blacksmith,true);placeApi('fisher');
 // 民居：东侧间隔格，留 1 格走廊
 const houseWanted=Math.ceil(P/3);let houses=0;
 for(const tz of [0,3,6,9,12]){for(const tx of [12,15,18]){if(houses>=houseWanted)break;if(clean('house',tx-10,tz-10,false)){sim.seedBuild('house',tx-10,tz-10);houses++;}}}
 for(let tx=1;tx<20&&houses<houseWanted;tx++)for(let tz=1;tz<20&&houses<houseWanted;tz++){if(clean('house',tx-10,tz-10,false)){sim.seedBuild('house',tx-10,tz-10);houses++;}}
 if(houses<houseWanted)throw Error(`houses ${houses}/${houseWanted}`);
 // 农田：西/南间隔行（偶数行种田，奇数行留走廊）
 let plots=Math.max(9,Math.round(1.2*P)),n=0;
 for(const tz of [6,8,10,12,14,16,18,20]){for(let tx=0;tx<=9&&n<plots;tx++){if(clean('plot',tx-10,tz-10,false)){sim.seedBuild('plot',tx-10,tz-10);n++;}}}
 for(let tx=0;tx<21&&n<plots;tx++)for(let tz=6;tz<21&&n<plots;tz++){if(clean('plot',tx-10,tz-10,false)){sim.seedBuild('plot',tx-10,tz-10);n++;}}
 if(n<plots)throw Error(`plots ${n}/${plots}`);
 placePit();placeMany('mill',1);placeMany('bakery',1);placeMany('tailor',1);placeMany('hunter',1);
 for(const t of sim.grid)if(t.type==='grass'&&!t.build){t.road=true;t.roadPaidWood=0;}
 return {sim,api,plots};
}

export function runTown(P,mode){
 if(!POPS.includes(P)||!MODES.includes(mode))throw Error('bad P/mode');
 const {sim,api,plots}=buildTown(P,mode);
 Object.assign(sim.resources,{wood:12,stone:0,firewood:typeof sim.p2.fuelCover?.target==='function'?sim.p2.fuelCover.target():6,ore:0,leather:0,clothes:0,health:100,happiness:100});
 for(const k of Object.keys(sim.resources.foodTypes))sim.resources.foodTypes[k]=P;
 sim.resources.foodTypes.grain=P*2;
 sim.raidTimer=1e9;
 while(sim.villagers.length<P)sim.spawnVillager();
 for(const b of sim.buildings){if(!['hall','plot','house'].includes(b.type)){b.priority=3;b.staffLimit=sim.buildingDefs[b.type]?.jobs??0;}}
 sim.resources.autoFarm=true;
 const posts=sim.p2.tools.posts();
 const toolStart=typeof sim.p2ToolAutoTarget==='function'?sim.p2ToolAutoTarget(posts):Math.max(30,posts+1);
 sim.resources.tools=mode==='zero'?0:toolStart;
 sim.p2.__minCov=9;sim.p2.__minTools=999;
 const steps=Math.round(YEARS*YEAR_SECONDS/DT);
 for(let step=0;step<steps;step++){
  if(mode==='capacity'){
   sim.resources.tools=Math.max(100,toolStart);
   for(const b of sim.buildings){if(b.inputs){if(b.type==='woodcutter')b.inputs.wood=Math.max(b.inputs.wood||0,4);if(b.type==='blacksmith'){b.inputs.ore=Math.max(b.inputs.ore||0,4);b.inputs.wood=Math.max(b.inputs.wood||0,2);}if(b.type==='mill')b.inputs.grain=Math.max(b.inputs.grain||0,12);if(b.type==='bakery'){b.inputs.flour=Math.max(b.inputs.flour||0,8);b.inputs.firewood=Math.max(b.inputs.firewood||0,4);}if(b.type==='tailor')b.inputs.leather=Math.max(b.inputs.leather||0,4);}}
   for(const k of ['wood','firewood','ore','leather'])sim.resources[k]=Math.max(sim.resources[k],100);
  }
  if(mode==='zero')sim.resources.tools=0;
  sim.resources.health=100;sim.resources.happiness=100;
  if(sim.resources.wood<10)sim.resources.wood=10;
  const ft=Object.values(sim.resources.foodTypes).reduce((a,b)=>a+b,0);
  if(ft<P*2)sim.resources.foodTypes.grain=(sim.resources.foodTypes.grain||0)+(P*2-ft);
  api.advance(DT);
  sim.p2.__minCov=Math.min(sim.p2.__minCov,sim.p2.tools.coverage());
  sim.p2.__minTools=Math.min(sim.p2.__minTools,sim.resources.tools);
 }
 const events=sim.p2.__events.map(e=>({...e})).concat(sim.p2.__sows.map(e=>({...e})));
 const perYear=[];
 for(let y=0;y<YEARS;y++){
  const ev=events.filter(e=>Math.min(YEARS-1,Math.floor(e.t/YEAR_SECONDS))===y);
  let actions=0,nominal=0,charged=0,saved=0,covSum=0,covN=0,maxUsers=0;
  const byType={},bySector={};
  for(const e of ev){
   const w=e.wear||0, ch=e.charged||0, sv=savedSeconds(e.type,e.action,e.cov);
   actions++;nominal+=w;charged+=ch;saved+=sv;covSum+=e.cov||0;covN++;maxUsers=Math.max(maxUsers,e.users||0);
   const t=e.type==='plot'?`plot:${e.action}`:e.type;
   const a=byType[t]??={actions:0,nominalWear:0,chargedWear:0,savedSec:0};
   a.actions++;a.nominalWear+=w;a.chargedWear+=ch;a.savedSec+=sv;
   const s=sectorOf(e.type);const b=bySector[s]??={actions:0,nominalWear:0,chargedWear:0,savedSec:0};
   b.actions++;b.nominalWear+=w;b.chargedWear+=ch;b.savedSec+=sv;
  }
  perYear.push({year:y,actions,nominalWear:+nominal.toFixed(2),chargedWear:+charged.toFixed(2),missingWear:+(nominal-charged).toFixed(2),toolsNominal:+(nominal/40).toFixed(2),toolsCharged:+(charged/40).toFixed(2),savedSec:+saved.toFixed(1),avgCov:+(covN?covSum/covN:0).toFixed(3),maxUsers,byType,bySector});
 }
 const steady=[perYear[1],perYear[2]];
 const mean=(sel)=>(steady[0][sel]+steady[1][sel])/2;
 const avgBy=(key)=>{}; // placeholder
 const meanByType={};for(const t of new Set([...Object.keys(perYear[1].byType),...Object.keys(perYear[2].byType)])){const a=perYear[1].byType[t],b=perYear[2].byType[t];meanByType[t]={actions:+(((a?.actions||0)+(b?.actions||0))/2).toFixed(2),nominalWear:+(((a?.nominalWear||0)+(b?.nominalWear||0))/2).toFixed(2),chargedWear:+(((a?.chargedWear||0)+(b?.chargedWear||0))/2).toFixed(2),savedSec:+(((a?.savedSec||0)+(b?.savedSec||0))/2).toFixed(1)};}
 const meanBySector={};for(const s of new Set([...Object.keys(perYear[1].bySector),...Object.keys(perYear[2].bySector)])){const a=perYear[1].bySector[s],b=perYear[2].bySector[s];meanBySector[s]={actions:+(((a?.actions||0)+(b?.actions||0))/2).toFixed(2),nominalWear:+(((a?.nominalWear||0)+(b?.nominalWear||0))/2).toFixed(2),chargedWear:+(((a?.chargedWear||0)+(b?.chargedWear||0))/2).toFixed(2),savedSec:+(((a?.savedSec||0)+(b?.savedSec||0))/2).toFixed(1)};}
 const result={P,mode,seed:SEED,plots,houses:Math.ceil(P/3),posts,toolStart,minCov:sim.p2.__minCov,minTools:sim.p2.__minTools,endPop:sim.villagers.length,perYear,steady:{actions:+mean('actions').toFixed(2),nominalWear:+mean('nominalWear').toFixed(2),chargedWear:+mean('chargedWear').toFixed(2),missingWear:+mean('missingWear').toFixed(2),toolsNominal:+mean('toolsNominal').toFixed(2),toolsCharged:+mean('toolsCharged').toFixed(2),savedSec:+mean('savedSec').toFixed(1),avgCov:+mean('avgCov').toFixed(3),maxUsers:Math.max(perYear[1].maxUsers,perYear[2].maxUsers)},byType:meanByType,bySector:meanBySector};
 // 三种磨损模型：用 full 臂的稳态动作构成（含播种）折算年磨损点。
 if(mode==='full'){
  const mix=events.filter(e=>Math.floor(e.t/YEAR_SECONDS)>=1);
  const counts={};for(const e of mix){const k=e.type==='plot'?`plot:${e.action}`:e.type;counts[k]=(counts[k]||0)+1;}
  let ptsA=0,ptsB=0,ptsC=0;const byModel={};
  for(const [k,n] of Object.entries(counts)){
   const [type,act]=k.split(':');const b=baseSeconds(type,act||'');const sv=savedSeconds(type,act||'',1);
   const a=type==='plot'&&act==='sow'?0:1; // 当前模型播种不磨损；其他每动作1点（采石4点单独）
   const pa=type==='stonePit'?4*a:a;const pb=b/6;const pc=sv/4;
   const cnt=n/2; // 2个稳态年的平均
   ptsA+=cnt*pa;ptsB+=cnt*pb;ptsC+=cnt*pc;
   byModel[k]={actionsPerYear:+cnt.toFixed(2),baseSec:b,savedSecFull:+sv.toFixed(2),current:pa,workTime:+pb.toFixed(3),benefit:+pc.toFixed(3)};
  }
  result.wearModels={perYearPoints:{current:+ptsA.toFixed(1),workTime:+ptsB.toFixed(1),benefit:+ptsC.toFixed(1)},perYearTools:{current:+(ptsA/40).toFixed(2),workTime:+(ptsB/40).toFixed(2),benefit:+(ptsC/40).toFixed(2)},byAction:byModel};
  result.lifecycle={savedSecPerWearPoint:+(result.steady.savedSec/Math.max(1e-9,result.steady.nominalWear)).toFixed(2),grossSavedSecPerTool:+(40*result.steady.savedSec/Math.max(1e-9,result.steady.nominalWear)).toFixed(1)};
 }
 return result;
}

function meta(){
 let head='unknown',tree='unknown',dirty='unknown';
 try{head=execFileSync('git',['rev-parse','HEAD'],{cwd:REPO,encoding:'utf8'}).trim();tree=execFileSync('git',['rev-parse','HEAD^{tree}'],{cwd:REPO,encoding:'utf8'}).trim();dirty=execFileSync('git',['status','--porcelain','--','src','experiments/game-api.mjs'],{cwd:REPO,encoding:'utf8'}).trim()||'clean';}catch{}
 let buildHash='missing';try{buildHash=crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO,'frosthold-threejs.html'))).digest('hex');}catch{}
 return {generatedAt:new Date().toISOString(),seed:SEED,yearSeconds:YEAR_SECONDS,years:YEARS,dt:DT,head,tree,sourceStatus:dirty,htmlSha256:buildHash,node:process.version};
}

function parseArgs(argv){const o={};for(const a of argv){if(a.startsWith('--')&&!a.includes('=')){o[a.slice(2)]=true;continue;}const m=/^--([^=]+)=(.*)$/.exec(a);if(m)o[m[1]]=m[2];}return o;}
const isMain=process.argv[1]&&path.resolve(process.argv[1])===path.resolve(import.meta.filename);
if(isMain){
 const args=parseArgs(process.argv.slice(2));
 const out=args.out||path.join(REPO,'experiments/fixtures/tool-demand/results.json');
 const onlyP=args.p?Number(args.p):null,onlyMode=args.mode||null;
 let results={meta:meta(),runs:[]};
 if(fs.existsSync(out)&&args.merge){try{results=JSON.parse(fs.readFileSync(out,'utf8'));results.meta=meta();}catch{}}
 const jobs=[];for(const P of POPS)for(const mode of MODES)if((!onlyP||P===onlyP)&&(!onlyMode||mode===onlyMode))jobs.push([P,mode]);
 for(const [P,mode] of jobs){
  const t0=Date.now();const r=runTown(P,mode);r.elapsedMs=Date.now()-t0;
  results.runs=results.runs.filter(x=>!(x.P===P&&x.mode===mode));results.runs.push(r);
  console.log(`done P=${P} ${mode} tools(current)=${r.steady.toolsNominal} actions=${r.steady.actions} cov=${r.steady.avgCov} ${r.elapsedMs}ms`);
 }
 results.runs.sort((a,b)=>a.P-b.P||MODES.indexOf(a.mode)-MODES.indexOf(b.mode));
 fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(results,null,2));
 console.log('wrote',out,'runs',results.runs.length);
}
