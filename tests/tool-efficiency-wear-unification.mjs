// 统一工时磨损实验的不变量与微场景契约（不修改生产源码）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bootGame} from '../experiments/game-api.mjs';
import {algebraProbe,bootProbe,sourcePatchFor,GROUPS,DT} from '../experiments/tool-efficiency-wear-unification.mjs';

let passed=0,failed=0;
function check(name,fn){try{fn();passed++;console.log('PASS',name)}catch(e){failed++;console.error('FAIL',name,e.stack)}}
const near=(a,b,eps=1e-6)=>Math.abs(a-b)<=eps;

function prepMini(group){
 const {sim,api}=bootProbe(group);
 sim.scenario.policies.immigration.mode='none';
 const hall=sim.buildings.find(b=>b.type==='hall');hall.progress=1;hall.stage='complete';
 sim.resources.wood=1000;sim.resources.stone=1000;
 Object.assign(sim.resources,{wood:12,stone:0,firewood:8,ore:0,leather:0,clothes:0,health:100,happiness:100});
 for(const k of Object.keys(sim.resources.foodTypes))sim.resources.foodTypes[k]=50;
 sim.resources.tools=0;
 if(typeof sim.p2.familyGrowthTick==='function')sim.p2.familyGrowthTick=()=>{};
 return {sim,api};
}
function pave(sim){for(const t of sim.grid)if(t.type==='grass'&&!t.build){t.road=true;t.roadPaidWood=0;}}
function advance(sim,seconds,step=DT){
 const n=Math.round(seconds/step);
 for(let i=0;i<n;i++){sim.resources.health=100;sim.resources.happiness=100;sim.resources.wood=Math.max(sim.resources.wood,12);sim.api.advance(step);}
}
function addGather(sim,staff=1){
 const camp=sim.grid.frontierLayoutPlan.selectedCamp;
 sim.seedBuild('gather',camp[0],camp[1]);
 const b=sim.buildings.at(-1);b.progress=1;b.stage='complete';b.priority=3;b.staffLimit=staff;
 return b;
}
function addPit(sim){
 let best=null;
 for(let x=-9;x<=9;x++)for(let z=-9;z<=9;z++){
  const cells=sim.footprintCells('stonePit',x,z,0);
  if(!cells.every(t=>t&&t.type!=='water'&&!t.build&&!t.road))continue;
  const rc=cells.filter(t=>t&&t.type==='rock').length;
  if(rc>0&&(!best||rc>best.rc))best={x,z,rc};
 }
 assert.ok(best,'rock pit site');
 sim.seedBuild('stonePit',best.x,best.z);
 const b=sim.buildings.at(-1);b.progress=1;b.stage='complete';b.priority=3;b.staffLimit=1;
 return b;
}
const totals=sim=>sim.p2.__totals;

check('TU1 algebra: standard eta and unified stone curve keep saved/wear=4; old stone special=6',()=>{
 const rows=algebraProbe();
 for(const r of rows){
  if(r.kind==='standard'||r.kind==='stonePit_unified'){
   if(r.cov>0)near(r.ratio,4,1e-6);
  }
  if(r.kind==='stonePit_special'&&r.cov>0)near(r.ratio,6,1e-6);
 }
 const std05=rows.find(r=>r.kind==='standard'&&r.base===6&&r.cov===.5);
 near(std05.actualSec,7.5,1e-6);near(std05.savedSec,2.5,1e-6);near(std05.wear,.625,1e-6);
 const oldBare=rows.find(r=>r.kind==='stonePit_special'&&r.cov===0),newBare=rows.find(r=>r.kind==='stonePit_unified'&&r.cov===0);
 near(oldBare.actualSec,24,1e-6);near(newBare.actualSec,20,1e-6);
 const newFull=rows.find(r=>r.kind==='stonePit_unified'&&r.cov===1);
 near(newFull.actualSec,12,1e-6);near(newFull.savedSec,8,1e-6);near(newFull.wear,2,1e-6);near(newFull.grossSavedPerTool,160,1e-6);
});

check('TU2 source patches are group-specific and anchors are unique',()=>{
 const html=fs.readFileSync(new URL('../frosthold-threejs.html',import.meta.url),'utf8');
 const oldS=sourcePatchFor('old_action')(html),specialS=sourcePatchFor('continuous_special')(html),unifiedS=sourcePatchFor('continuous_unified')(html);
 assert.ok(oldS.includes('return +(24/(1+coverage)).toFixed(1);'));
 assert.ok(oldS.includes('clamp(Math.floor(resources.toolWear),0,P2_TOOL_WEAR_LIMIT-1)'));
 assert.ok(specialS.includes('return +(24/(1+coverage)).toFixed(1);'));
 assert.ok(specialS.includes('clamp(Number(resources.toolWear)||0,0,P2_TOOL_WEAR_LIMIT-1)'));
 assert.ok(unifiedS.includes('return +(12/(0.6+0.4*coverage)).toFixed(1);'));
 assert.ok(unifiedS.includes('clamp(Number(resources.toolWear)||0,0,P2_TOOL_WEAR_LIMIT-1)'));
 for(const s of [oldS,specialS,unifiedS])assert.equal((s.match(/p2\.__workTick\?\./g)||[]).length,4);
});

check('TU3 fractional wear survives native save/restore and continuation matches',()=>{
 const g=prepMini('continuous_unified');addGather(g.sim);pave(g.sim);g.sim.resources.tools=1;
 advance(g.sim,12,0.05);
 const wear0=g.sim.resources.toolWear,tools0=g.sim.resources.tools,time0=g.sim.gameTime,saved0=totals(g.sim).savedSec;
 assert.ok(wear0>0.05&&wear0<40,'fractional wear produced: '+wear0);
 const raw=g.api.snapshot().raw;
 const re=bootProbe('continuous_unified',{nativeRaw:raw});
 near(re.sim.resources.toolWear,wear0,1e-9);
 assert.ok(re.sim.resources.toolWear%1>0,'fraction preserved not floored');
 assert.equal(re.sim.resources.tools,tools0);
 near(re.sim.gameTime,time0,1e-9);
 // Advance both branches by the same world duration; save roundtrip must not diverge.
 const savedStart=totals(g.sim).savedSec,chargeStart=totals(g.sim).wearCharged;
 advance(g.sim,10,0.05);advance(re.sim,10,0.05);
 near(g.sim.resources.toolWear,re.sim.resources.toolWear,1e-6);
 assert.equal(g.sim.resources.tools,re.sim.resources.tools);
 near(totals(g.sim).savedSec-savedStart,totals(re.sim).savedSec,0.5);
 near(totals(g.sim).wearCharged-chargeStart,totals(re.sim).wearCharged,0.05);
 assert.equal(g.sim.gameTime,re.sim.gameTime);
});

check('TU4 crossing 40-threshold spends exactly one tool and preserves fractional remainder',()=>{
 const g=prepMini('continuous_unified');addGather(g.sim);pave(g.sim);
 g.sim.resources.tools=2;g.sim.resources.toolWear=39.9;
 let crossed=false;
 for(let i=0;i<120&&!crossed;i++){
  g.api.advance(0.05);
  if(g.sim.resources.tools===1){crossed=true;
   assert.ok(g.sim.resources.toolWear>=0&&g.sim.resources.toolWear<0.5,'remainder fractional '+g.sim.resources.toolWear);
   assert.ok(totals(g.sim).wearCharged>=0.1&&totals(g.sim).wearCharged<0.8,'charged at crossing '+totals(g.sim).wearCharged);
   assert.equal(totals(g.sim).toolsSpent,1);
  }
 }
 assert.ok(crossed,'tool threshold crossing observed');
 const ratio=totals(g.sim).savedSec/totals(g.sim).wearCharged;
 near(ratio,4,0.02);
 // next threshold must not consume the second tool immediately
 const wAfter=g.sim.resources.toolWear;
 g.api.advance(0.05);
 assert.equal(g.sim.resources.tools,1);
 assert.ok(g.sim.resources.toolWear>=wAfter-1e-9);
});

check('TU5 exhaustion stops wear/saved; replenishment resumes from fractional remainder',()=>{
 const g=prepMini('continuous_unified');addGather(g.sim);pave(g.sim);
 g.sim.resources.tools=1;g.sim.resources.toolWear=39.9;
 let exhausted=false;
 for(let i=0;i<160&&!exhausted;i++){g.api.advance(0.05);if(g.sim.resources.tools===0)exhausted=true;}
 assert.ok(exhausted,'only tool consumed');
 const wearAt=totals(g.sim).wearCharged,savedAt=totals(g.sim).savedSec,rem=g.sim.resources.toolWear;
 assert.equal(g.sim.p2.tools.actual()>=0,true);
 advance(g.sim,8,0.05);
 assert.equal(g.sim.resources.tools,0);
 assert.equal(totals(g.sim).wearCharged,wearAt,'no wear without stock');
 assert.equal(totals(g.sim).savedSec,savedAt,'no tool saving without stock');
 near(g.sim.resources.toolWear,rem,1e-9);
 // replenish at a step boundary
 g.sim.resources.tools=1;
 advance(g.sim,3,0.05);
 assert.ok(totals(g.sim).wearCharged>wearAt,'wear resumes after replenishment');
 assert.ok(totals(g.sim).savedSec>savedAt,'saved labor resumes after replenishment');
 assert.ok(g.sim.p2.tools.coverage()>0);
});

check('TU6 interruption keeps fractional work-time wear with zero completed action',()=>{
 const g=prepMini('continuous_unified');addGather(g.sim);pave(g.sim);g.sim.resources.tools=1;
 const b=g.sim.buildings.find(x=>x.type==='gather');
 let interrupted=false;
 for(let i=0;i<200&&!interrupted;i++){
  g.api.advance(0.05);
  const v=g.sim.villagers.find(v=>v.job===b&&v.state==='working'&&v.wait>=0.6);
  if(v){
   const actionsBefore=totals(g.sim).actions;
   assert.equal(actionsBefore,0,'no completed action before interruption');
   const wearBefore=totals(g.sim).wearCharged,savedBefore=totals(g.sim).savedSec;
   assert.ok(wearBefore>0&&wearBefore<1,'fractional wear before interrupt '+wearBefore);
   assert.ok(savedBefore>0);
   g.sim.releaseVillager(v);interrupted=true;
   const wearFrozen=totals(g.sim).wearCharged,workFrozen=totals(g.sim).workSecTooled;
   advance(g.sim,6,0.05);
   assert.equal(totals(g.sim).actions,0,'still no action after interruption');
   near(totals(g.sim).wearCharged,wearFrozen,1e-9);
   near(totals(g.sim).workSecTooled,workFrozen,1e-9);
  }
 }
 assert.ok(interrupted,'interruption observed');
});

check('TU7 same world duration with 0.05 vs 0.5 outer advance matches exactly',()=>{
 function run(step){
  const g=prepMini('continuous_unified');addGather(g.sim);pave(g.sim);g.sim.resources.tools=1;
  advance(g.sim,30,step);
  const T=totals(g.sim);
  return {t:g.sim.gameTime,tools:g.sim.resources.tools,wear:+g.sim.resources.toolWear.toFixed(6),charged:+T.wearCharged.toFixed(6),saved:+T.savedSec.toFixed(4),work:+T.workSecTooled.toFixed(4),actions:T.actions};
 }
 const a=run(0.05),b=run(0.5);
 assert.deepEqual(a,b);
});

check('TU8 unified stone pit uses bare 20s/full 12s and S/W=4; old special bare 24s',()=>{
 function firstAction(group,tools){
  const g=prepMini(group);addPit(g.sim);pave(g.sim);g.sim.resources.tools=tools;
  let workAt=null,wearAt=null,savedAt=null;
  for(let i=0;i<1200;i++){
   g.api.advance(0.05);
   if(totals(g.sim).actions>=1){
    const T=totals(g.sim);workAt=T.workSecTooled;wearAt=T.wearCharged;savedAt=T.savedSec;break;
   }
  }
  return {workAt,wearAt,savedAt,tools:g.sim.resources.tools,wear:g.sim.resources.toolWear};
 }
 const unFull=firstAction('continuous_unified',1);
 assert.ok(unFull.workAt!=null,'unified full action');
 near(unFull.workAt,12,0.06);
 near(unFull.wearAt,2,0.03);
 near(unFull.savedAt,8,0.1);
 near(unFull.savedAt/unFull.wearAt,4,0.03);
 const oldBare=firstAction('old_action',0);
 near(oldBare.workAt,24,0.07);
 const unBare=firstAction('continuous_unified',0);
 near(unBare.workAt,20,0.07);
 assert.equal(unBare.wearAt,0);assert.equal(unBare.savedAt,0);
 const spFull=firstAction('continuous_special',1);
 near(spFull.workAt,12,0.06);
 near(spFull.savedAt/spFull.wearAt,6,0.05);
});

console.log('TOOL-EFFICIENCY-UNIFICATION '+passed+'/'+(passed+failed));
process.exitCode=failed?1:0;
