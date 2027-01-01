// 工具产业经济知识接口只读回归：数学恒等式来自运行时工具参数，live 与 observe().tools 同源，查询不改世界。
// 运行：node build.mjs && node tests/industry-economics.mjs
import assert from 'node:assert/strict';
import { bootGame } from '../experiments/game-api.mjs';
let passed=0;
function test(name,fn){try{fn();console.log('PASS',name);passed++;}catch(e){console.log('FAIL',name,'-',e.message);process.exitCode=1;}}
test('IE1 公式由运行时常量派生，四类生产方式成本和净收益自洽',()=>{
 const {api}=bootGame(11,{search:'?new=1&seed=11'});
 const e=api.industry.economics();
 assert.equal(e.kind,'tool-economics-knowledge');
 assert.equal(e.model.wearSecondsPerPoint,9);
 assert.equal(e.model.durability,40);
 assert.equal(e.model.noToolMult,0.6);
 assert.equal(e.model.grossSavedSecPerTool,240);
 assert.equal(e.model.wearSavedSecPerPoint,6);
 assert.equal(e.methods.map(m=>m.id).join(','),'pro_normal,pro_sortingRack,manual_T45,manual_T60');
 for(const m of e.methods){
  assert.ok(Math.abs(m.theoreticalGrossSavedSec-240)<1e-6);
  assert.ok(Math.abs(m.netSavedSec-(240-m.activePerNetToolSec))<0.02,m.id);
  assert.ok(Math.abs(m.laborReturnRatio-240/m.activePerNetToolSec)<0.02,m.id);
 }
 const normal=e.methods[0],rack=e.methods[1];
 assert.ok(Math.abs((normal.activePerNetToolSec-rack.activePerNetToolSec)-e.sortingRack.target6Tools.activeDeltaPerToolSec)<0.02);
 assert.equal(e.sortingRack.verdict,'weak_standalone_upgrade');
 assert.equal(e.ladder5y.pro.firstToolSec.length,3);
});
test('IE2 live 与 observe().tools 一致，且查询不改变状态修订号/存档',()=>{
 const {sim,api}=bootGame(11,{search:'?new=1&seed=11'});
 const beforeRev=api.observe().revision;
 assert.equal(sim.save(),true);const beforeRaw=sim.savedRaw;
 const o=api.observe().tools;
 const e=api.industry.economics('tools');
 assert.ok(e.live);
 for(const k of ['stock','posts','cap','coverage','actualCoverage','actualMult','toolWear'])assert.equal(e.live[k],o[k],k);
 assert.equal(api.observe().revision,beforeRev);
 assert.equal(sim.savedRaw,beforeRaw);
 const other=api.industry.economics('food');
 assert.equal(other.ok,false);
});
test('IE3 live 随工具覆盖率变化反映效率与剩余磨损',()=>{
 const g=bootGame(11,{search:'?new=1&seed=11'});
 g.sim.resources.tools=2;
 const before=g.api.industry.economics().live;
 g.sim.resources.tools=1;
 const after=g.api.industry.economics().live;
 assert.equal(after.stock,1);
 assert.ok(after.posts>=0);
 if(after.posts>0){
  assert.ok(after.coverage<=before.coverage);
  assert.equal(after.mult,Number((0.6+0.4*after.actualCoverage).toFixed(3)));
 }else assert.equal(after.actualUsers,0);
});
console.log('\n'+passed+' passed');
