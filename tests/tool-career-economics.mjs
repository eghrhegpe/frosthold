// Research/model receipt used to choose the tool-career migration scope before code changes.
// It is an analytical model (not a simulation golden): it prices one tool through its real
// recipe chain, then compares full-tool labor savings net of replacement labor for every job.
// This file is a HISTORICAL ECONOMIC BALANCE CONTRACT (post-migration pricing receipt),
// not a mechanism invariant; keep it for comparing candidate wear models, not as a gate
// that forbids revisiting durability.
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
import {BALANCE, TOOL_RULE} from './balance-contracts.mjs';
let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS',name)}catch(e){failed++;console.error('FAIL',name,e.stack)}}
const {sim}=bootGame(37,{tutorial:false});
const base=sim.p2.workInterval(sim.villagers[0]);
assert.equal(base,BALANCE.workInterval);
const eta0=TOOL_RULE.noToolMult;
const waterCycle=sim.p2.jobs.mill.cycle(sim.villagers[0])*eta0;
const handCycle=sim.p2.jobs.hall.cycle(sim.villagers[0])*eta0;
const wearLimit=BALANCE.toolWearLimit;
const woodPerCut=4.5; // documented oak4/pine5 average; model rounding only
const smith=BALANCE.recipes.blacksmith;
const woodcut=BALANCE.recipes.woodcutter;
const woodPerTool=smith.inputs.wood, orePerTool=smith.inputs.ore;
// Historical one-wear-point-per-action balance model retained for comparison only;
// the live engine now uses continuous work-time wear tau=9s/point.
const chainWear=1+orePerTool+(woodPerTool/woodPerCut);
const netWearBudget=wearLimit-chainWear;
const chainLaborFull=base*(1+orePerTool+woodPerTool/woodPerCut);
const replacementPerWear=chainLaborFull/netWearBudget;
const bootstrapToolLabor=chainLaborFull/eta0;
console.log('TOOL-CAREER-MODEL',JSON.stringify({base,eta0,wearLimit,chainWear:+chainWear.toFixed(4),netWearBudget:+netWearBudget.toFixed(4),chainLaborFull:+chainLaborFull.toFixed(3),replacementPerWear:+replacementPerWear.toFixed(4),bootstrapToolLabor:+bootstrapToolLabor.toFixed(3),waterCycle,handCycle}));

const grain=BALANCE.farm.barley;assert.equal(sim.cropDefinitions.barley.yield,grain);
const rows=[
 {id:'gather',kind:'采集',base,wear:1,batch:`${BALANCE.recipes.gather.outputs.food} 食物`,recipe:BALANCE.recipes.gather},
 {id:'mine',kind:'采矿',base,wear:1,batch:`${BALANCE.recipes.mine.outputs.ore} 矿石`,recipe:BALANCE.recipes.mine},
 {id:'woodcutter',kind:'劈柴',base,wear:1,batch:`${woodcut.inputs.wood}木→${woodcut.outputs.firewood}柴`,recipe:woodcut},
 {id:'lumber',kind:'采伐',base,wear:1,batch:`${woodPerCut}木（另补种6秒不计工具）`,recipe:BALANCE.recipes.lumber},
 {id:'field',kind:'农田畦季',base:BALANCE.farm.base*2,wear:1,batch:`${grain} 原粮（播种+收割）`,recipe:null},
 {id:'hunter',kind:'狩猎',base,wear:1,batch:`${BALANCE.recipes.hunter.outputs.food}肉+${BALANCE.recipes.hunter.outputs.leather}皮`,recipe:BALANCE.recipes.hunter},
 {id:'mill',kind:'水磨',base:waterCycle,wear:1,batch:`6原粮→6面粉`,recipe:BALANCE.recipes.mill},
 {id:'hall',kind:'手磨',base:handCycle,wear:1,batch:`2原粮→2面粉`,recipe:BALANCE.recipes.hall},
 {id:'blacksmith',kind:'铁匠',base,wear:1,batch:`${smith.inputs.ore}矿+${smith.inputs.wood}木→${smith.outputs.tools}工具`,recipe:smith},
 {id:'tailor',kind:'裁缝',base,wear:1,batch:`${BALANCE.recipes.tailor.inputs.leather}皮→${BALANCE.recipes.tailor.outputs.clothes}衣`,recipe:BALANCE.recipes.tailor},
 {id:'bakery',kind:'面包房',base,wear:1,batch:`${BALANCE.recipes.bakery.inputs.flour}粉+${BALANCE.recipes.bakery.inputs.firewood}柴→${BALANCE.recipes.bakery.outputs.bread}面包`,recipe:BALANCE.recipes.bakery},
];
function metrics(r){
 const zero=r.base/eta0, full=r.base;
 const gross=zero-full, replace=r.wear*replacementPerWear, net=gross-replace;
 const unit=1/(eta0)- (replace/r.base);
 const etaMin=unit>0?1/unit:Infinity;
 const coverage=etaMin<=eta0?0:etaMin>=1?1:(etaMin-eta0)/TOOL_RULE.fullSpan;
 return {zero:+zero.toFixed(3),full,gross:+gross.toFixed(3),replace:+replace.toFixed(3),net:+net.toFixed(3),productivity:+(zero/(full+replace)).toFixed(3),coverage:+coverage.toFixed(4)};
}
const evaluated=rows.map(r=>({...r,...metrics(r)}));
// Underground stone keeps its existing stronger 24/(1+c) curve and 4 wear per completed batch.
const stoneZero=24, stoneFull=12, stoneWear=4;
const stoneReplace=stoneWear*replacementPerWear;
const stoneNet=stoneZero-stoneFull-stoneReplace;
const stoneCoverage=stoneReplace/(stoneZero-stoneReplace);
console.log('TOOL-CAREER-TABLE');
console.log('|职业|动作基础秒|单批产出|零工具秒|满工具秒|毛省秒|磨损/批|替换工时/批|净省秒/批|净生产率|回本覆盖率|');
console.log('|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|');
for(const r of evaluated)console.log(`|${r.kind}|${r.base}|${r.batch}|${r.zero}|${r.full}|${r.gross}|${r.wear}|${r.replace}|${r.net}|${r.productivity}×|${(r.coverage*100).toFixed(1)}%|`);
console.log(`|采石场|12/24(特殊)|1 石|${stoneZero}|${stoneFull}|${stoneZero-stoneFull}|${stoneWear}|${stoneReplace.toFixed(3)}|${stoneNet.toFixed(3)}|${(stoneZero/(stoneFull+stoneReplace)).toFixed(3)}×|${(stoneCoverage*100).toFixed(1)}%|`);
// Ordinary construction: one-off continuous progress; no discrete production action/post today.
const buildBase=0.035>0?1/0.035:0;
const buildGross=buildBase/eta0-buildBase;
const buildNetIfOneWear=buildGross-replacementPerWear;
console.log('TOOL-CAREER-CONSTRUCTION',JSON.stringify({base:buildBase,gross:+buildGross.toFixed(2),oneWearNet:+buildNetIfOneWear.toFixed(2),standard6sNet:+evaluated.find(r=>r.id==='gather').net.toFixed(2),decision:'excluded: continuous multi-worker site, no discrete job post/action wear taxonomy; one wear point would over-reward a 28.6s action vs 6s production'}));

check('E1 tool chain replacement labor and net wear budget are positive',()=>{
 assert.ok(Math.abs(chainWear-3.2222)<1e-3);
 assert.ok(netWearBudget>36&&netWearBudget<37);
 assert.ok(replacementPerWear>0&&replacementPerWear<1);
 assert.ok(bootstrapToolLabor>chainLaborFull);
});
check('E2 every non-service production/processing job has positive full-tool net labor saving',()=>{
 for(const r of evaluated)assert.ok(r.net>0,`${r.id} net ${r.net}`);
 assert.ok(stoneNet>0);
});
check('E3 zero-tool is never deadlocked: finite duration base/0.6 and break-even coverage below 100%',()=>{
 for(const r of evaluated){assert.ok(Number.isFinite(r.zero)&&r.zero>r.full);assert.ok(r.coverage>0&&r.coverage<1,`${r.id} coverage ${r.coverage}`);}
 assert.ok(stoneCoverage>0&&stoneCoverage<1);
});
check('E4 recipes and service-exclusion taxonomy remain unchanged',()=>{
 assert.deepEqual(BALANCE.recipes.hunter,{outputs:{food:2.5,leather:1}});
 assert.deepEqual(BALANCE.recipes.bakery,{inputs:{flour:2,firewood:1},outputs:{bread:3}});
 assert.equal(BALANCE.recipes.mill.inputs.grain,BALANCE.recipes.mill.outputs.flour);
 assert.equal(BALANCE.recipes.hall.inputs.grain,BALANCE.recipes.hall.outputs.flour);
 assert.deepEqual(BALANCE.recipes.tailor,{inputs:{leather:2},outputs:{clothes:1}});
 assert.deepEqual(TOOL_RULE.serviceTypes,['school','market','tradingPost']);
 assert.equal(sim.p2.isJobType('house'),false,'ordinary construction is not a production job');
 assert.equal(sim.p2.isJobType('blacksmith'),true);
 assert.equal(sim.p2.isJobType('mill'),true);
 assert.equal(sim.p2.isJobType('hall'),true);
});
check('E5 coverage break-even orders slower explicit cycles ahead of faster 6s actions',()=>{
 const mill=evaluated.find(r=>r.id==='mill'),gather=evaluated.find(r=>r.id==='gather'),hall=evaluated.find(r=>r.id==='hall');
 assert.ok(mill.coverage>gather.coverage&&gather.coverage>hall.coverage,JSON.stringify({mill:mill.coverage,gather:gather.coverage,hall:hall.coverage}));
 const field=evaluated.find(r=>r.id==='field');
 assert.ok(field.coverage<hall.coverage);
});
check('E6 historical construction one-wear counterfactual stays excluded by the live engine',()=>{
 assert.ok(buildBase>28&&buildBase<29);
 assert.ok(buildGross>3*evaluated.find(r=>r.id==='gather').gross,'building action far longer than production action');
 assert.ok(buildNetIfOneWear>10);
});
console.log('TOOL-CAREER-ECONOMICS '+(passed)+'/'+(passed+failed));
process.exitCode=failed?1:0;
