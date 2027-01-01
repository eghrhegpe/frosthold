// L0 pure-math + L1 fixture re-analysis; no world simulation. Reads runtime constants and existing fixtures.
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const json=p=>JSON.parse(read(p));
const toolsSrc=read('src/12-p2-tools.js');
const num=(re,name)=>{const m=toolsSrc.match(re);if(!m)throw Error('missing constant '+name);return Number(m[1]);};
const D=num(/P2_TOOL_WEAR_LIMIT\s*=\s*([0-9.]+)/,'P2_TOOL_WEAR_LIMIT');
const tau=num(/P2_TOOL_WEAR_SECONDS_PER_POINT\s*=\s*([0-9.]+)/,'P2_TOOL_WEAR_SECONDS_PER_POINT');
const eta0=num(/P2_NO_TOOL_MULT\s*=\s*([0-9.]+)/,'P2_NO_TOOL_MULT');
const span=1-eta0;
const round=(v,d=2)=>Number.isFinite(v)?Number(v.toFixed(d)):v;
const toolWorkSecFull=D*tau; // c*T/τ = D
const savedFull=toolWorkSecFull*(1/eta0-1); // T*(1/eta0-1) = (2/3)T
const pay=json('experiments/fixtures/tool-tau9-payback/results.json');
const chain=pay.chainVariants;
const hand=pay.handManual;
const tauRows=pay.tauRows.filter(r=>r.tau===tau&&r.P&&r.annualToolsConsumed!=null);
const methodRows=[
 {key:'pro_normal',label:'普通铁匠铺',activePerNetTool:chain.normal.activePerNetTool},
 {key:'pro_sortingRack',label:'分料架铁匠铺',activePerNetTool:chain.sortingRack.activePerNetTool},
 {key:'manual_T45',label:'议事厅手工 T45',activePerNetTool:hand.T45.estimatedActiveNetSecPerTool},
 {key:'manual_T60',label:'议事厅手工 T60',activePerNetTool:hand.T60.estimatedActiveNetSecPerTool},
].map(r=>({...r,theoreticalGrossSavedSec:round(savedFull),netSavedSec:round(savedFull-r.activePerNetTool),laborReturnRatio:round(savedFull/r.activePerNetTool,2),costPerSavedSec:round(r.activePerNetTool/savedFull,3)}));
const upgradeDelta=round(chain.normal.activePerNetTool-chain.sortingRack.activePerNetTool);
const upgradeLabor=chain.sortingRack.upgradeElapsedMeanSec;
const upgradeByPopulation=tauRows.filter(r=>[10,30,50].includes(r.P)).map(r=>{const annualSaving=upgradeDelta*r.annualToolsConsumed;return {P:r.P,annualTools:r.annualToolsConsumed,annualLaborSavedSec:round(annualSaving),upgradeLaborSec:upgradeLabor,paybackYearsLaborOnly:annualSaving>0?round(upgradeLabor/annualSaving,2):null,stoneUpfront:2,note:'payback excludes 2 stone opportunity cost and first-tool delay'};});
const scale=json('experiments/fixtures/tool-chain-scale/results.json').runs;
const mean=(a,f)=>{const vals=a.map(f).filter(v=>v!=null&&Number.isFinite(v));return vals.length?round(vals.reduce((n,x)=>n+x,0)/vals.length,2):null;};
const scaleSummary={};
for(const variant of ['normal','sortingRack']){const rs=scale.filter(r=>r.variant===variant);scaleSummary[variant]={targetTools:rs[0]?.targetTools,seeds:rs.map(r=>r.seed),activePerNetTool:mean(rs,r=>r.laborPerNetTool.active),workPerNetTool:mean(rs,r=>r.laborPerNetTool.work),haulPerNetTool:mean(rs,r=>r.laborPerNetTool.haul),walkPerNetTool:mean(rs,r=>r.laborPerNetTool.walk),wearPointsPerDelivered:mean(rs,r=>r.wear.points/r.deliveredTools),elapsedSeconds:mean(rs,r=>r.elapsedSeconds)};}
function summarizeLadder(file){const ladder=json(file);const out={};for(const mode of ['none','manual','pro']){
 const rs=ladder.runs.filter(r=>r.mode===mode);
 const agg={};for(const r of rs)for(const [role,v] of Object.entries(r.roleSummary)){const a=agg[role]??={work:0,haul:0,walk:0,wait:0,idle:0,other:0};for(const k of Object.keys(a))a[k]+=v[k]||0;}
 out[mode]={seeds:rs.map(r=>r.seed),firstToolPerSeed:rs.map(r=>r.first.tools?.time??null),deliveredToolsPerSeed:rs.map(r=>r.final.deliveries.tools),finalPopPerSeed:rs.map(r=>r.final.pop),foodShortfallMeanSec:mean(rs,r=>r.yearsOut.reduce((n,y)=>n+y.foodShortfallSeconds,0)),heatShortfallMeanSec:mean(rs,r=>r.yearsOut.reduce((n,y)=>n+y.heatShortfallSeconds,0)),roles:Object.fromEntries(Object.entries(agg).map(([role,v])=>[role,Object.fromEntries(Object.entries(v).map(([k,x])=>[k,round(x/rs.length,1)]))]))};
}return out;}
const ladderSummary=summarizeLadder('experiments/fixtures/tool-production-ladder/results.json');
const ladder5y=summarizeLadder('experiments/fixtures/tool-production-ladder/results-5y.json');
const out={kind:'tool-economics-l0-l1-reanalysis-not-golden',generatedAt:new Date().toISOString(),constants:{D,tau,eta0,span,toolWorkSecFull,savedFull,wearPerPointSavedSec:round(savedFull/D)},methodRows,sortingRack:{deltaActivePerNetTool:upgradeDelta,upgradeLaborSec:upgradeLabor,firstToolDelaySec:round(chain.sortingRack.firstToolMeanSec-chain.normal.firstToolMeanSec),upgradeByPopulation,scale18:scaleSummary,judgment:'sortingRack saves ~2.2s/tool in 6-tool controlled chain, ~0.2s/tool at 18-tool batch; labor-only payback >2y at P50 and excludes 2 stone + first-tool delay; not an attractive standalone labor investment.'},ladderSummary,ladder5y};
fs.mkdirSync(path.join(root,'experiments/fixtures/tool-economics-l0'),{recursive:true});
fs.writeFileSync(path.join(root,'experiments/fixtures/tool-economics-l0/results.json'),JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify(out,null,2));
