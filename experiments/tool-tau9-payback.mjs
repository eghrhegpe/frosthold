// τ=9 正式规则后的全局参数表、完整链成本与专业矿冶投资回收期汇总。
// 只读已有实测 fixtures；不修改规则、不注入游戏状态。公式与口径全部显式输出。
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const round=(v,d=2)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const D=40, TAU=9, ETA0=.6, FULL_DELTA=.4;
const SWEEP=[10,30,50], TAUS=[6,7.5,9,12];
const tauRows=[];
for(const P of SWEEP)for(const tau of TAUS){
 const j=read(`experiments/fixtures/tool-tau-sweep/P${P}-tau${tau}.json`);
 const h=j.windows.H10, work=h.steadyWorkBySector, wear=h.steadyWearBySector;
 const totalWork=Object.values(work).reduce((a,b)=>a+b,0);
 const grossSavedPerTool=(2/3)*D*tau;
 tauRows.push({P,tau,annualToolsConsumed:h.steadyAnnualToolsConsumed,annualToolsNominal:h.steadyAnnualToolsNominal,annualToolsDelivered:h.steadyAnnualToolsDelivered,
  coverageActiveAvg:h.steadyCoverageActiveAvg,coverageStepAvg:h.steadyCoverageStepAvg,annualSavedSec:round(h.steadySavedSecPerYear,1),grossSavedPerTool,
  miningWorkSec:round(work['矿冶']??0,1),miningSharePct:round(100*(work['矿冶']??0)/Math.max(1e-9,totalWork),2),
  toolIndustryWearPoints:round(h.steadyToolIndustryWearPoints??0,3),toolIndustryToolsSpent:round(h.steadyToolIndustryToolsSpent??0,3),
  miningWearSharePct:round(100*(wear['矿冶']??0)/Math.max(1e-9,Object.values(wear).reduce((a,b)=>a+b,0)),2),
  wearBySector:Object.fromEntries(Object.entries(wear).map(([k,v])=>[k,round(v,2)])),workBySector:Object.fromEntries(Object.entries(work).map(([k,v])=>[k,round(v,1)]))});
}
const chain=read('experiments/fixtures/tool-chain-cost/results.json').runs;
const chainVariants={};
for(const variant of ['normal','sortingRack']){
 const rs=chain.filter(x=>x.variant===variant);
 const mean=k=>rs.reduce((s,x)=>s+k(x),0)/rs.length;
 chainVariants[variant]={seeds:rs.map(x=>x.seed),grossActivePerTool:round(mean(x=>x.countsPerDeliveredTool.active)),
  activePerNetTool:round(mean(x=>x.laborPerNetTool.active)),productivePerNetTool:round(mean(x=>x.laborPerNetTool.productive)),
  workPerNetTool:round(mean(x=>x.laborPerNetTool.work)),haulPerNetTool:round(mean(x=>x.laborPerNetTool.haul)),walkPerNetTool:round(mean(x=>x.laborPerNetTool.walk)),
  selfToolsPerDelivered:round(mean(x=>x.selfConsumptionPerDeliveredTool),4),wearPointsPerDelivered:round(mean(x=>x.wear.points/x.deliveredTools),3),
  firstToolMeanSec:round(mean(x=>x.deliveryTimes[0])),sixToolsMeanSec:round(mean(x=>x.elapsedSeconds)),
  upgradeElapsedMeanSec:variant==='sortingRack'?round(mean(x=>x.upgrade.elapsedSeconds)):null};
}
// 连续 τ=9 的手工端点（T45 / T60）：站内完整木料链 + 工具自耗，再到净工具；
// 运输/非作业沿用旧受控端点测量的 ~4.5s/件（明确标注），不伪称新测。
const oldNonWork={45:4.54,60:4.72};
const handManual={};
for(const T of [45,60]){
 const fullLabor=T+6; // 大厅制作 T + 1 木的满工具采伐 6s
 const chainWear=(T+6)/TAU;
 const selfPerDelivered=chainWear/D;
 const netYield=1-selfPerDelivered;
 const stationPerNet=fullLabor/netYield;
 handManual['T'+T]={baseSec:T,woodFullSec:6,chainWearPoints:round(chainWear,3),selfToolsPerDelivered:round(selfPerDelivered,4),
  stationNetSecPerTool:round(stationPerNet),oldNonWorkSecPerTool:oldNonWork[T],estimatedActiveNetSecPerTool:round(stationPerNet+oldNonWork[T])};
}
const proTheory={fullLaborSec:18,chainWearPoints:2,selfToolsPerDelivered:.05,stationNetSecPerTool:round(18/(1-.05))}; // 2矿+1锻+1木，各满覆盖6s
const capital={surfaceLaborSec:189.14,sustainableLaborSec:321.14,note:'沿用旧资金模型：木12/石10生产+2座施工；地表/可持续口径，不含运输'};
const payback=[];
for(const P of SWEEP){
 const row=tauRows.find(r=>r.P===P&&r.tau===TAU),demand=row.annualToolsConsumed;
 for(const T of [45,60]){
  const manual=handManual['T'+T].estimatedActiveNetSecPerTool;
  for(const variant of ['normal','sortingRack']){
   const pro=chainVariants[variant].activePerNetTool;
   const savingPerTool=round(manual-pro);
   const annualSaving=round(savingPerTool*demand);
   payback.push({P,annualToolsConsumed:demand,handcraft:'T'+T,variant,manualActiveNetSecPerTool:manual,proActiveNetSecPerTool:pro,
    proSavingSecPerTool:savingPerTool,annualSavingSec:annualSaving,
    paybackYearsSurface:annualSaving>0?round(capital.surfaceLaborSec/annualSaving):null,
    paybackYearsSustainable:annualSaving>0?round(capital.sustainableLaborSec/annualSaving):null,
    breakEvenToolsPerYear5ySurface:annualSaving>0?null:round(capital.surfaceLaborSec/(5*Math.max(1e-9,Math.abs(savingPerTool))),2),
    y5SurfaceSavingSec:round(5*annualSaving)});
  }
 }
}
const out={kind:'tool-tau9-sweep-chain-payback-summary-not-golden',generatedAt:new Date().toISOString(),
 assumptions:{tau:TAU,durability:D,eta:'0.6+0.4c',wear:'dW/dt=c/9',grossSavedFormula:'(2/3)*D*tau',handcraftNote:'站内木料链重算；非作业运输沿用旧端点4.54/4.72s/件',proNote:'活跃劳动含搬运/走路，来自 τ=9 普通/分料架完整链受控夹具',capital},
 tauRows,chainVariants,handManual,proTheory,payback};
fs.mkdirSync(path.join(root,'experiments/fixtures/tool-tau9-payback'),{recursive:true});
fs.writeFileSync(path.join(root,'experiments/fixtures/tool-tau9-payback/results.json'),JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify(out,null,2));
