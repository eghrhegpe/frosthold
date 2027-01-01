// 工时磨损候选模型探针的一致性检查（只读 fixtures JSON，不改生产规则）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
const data=JSON.parse(fs.readFileSync(new URL('../experiments/fixtures/tool-worktime-probe/results.json',import.meta.url),'utf8'));
const near=(a,b,t=1e-3)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
// 1) 标准 η 岗位：S/W = 4，40 耐久理论毛节省恒为 160s；c=0.5、6s 动作 = 7.5s、2.5s、0.625 点、64 次/件
const std=data.algebra.filter(r=>r.kind==='standard');
assert.equal(std.length,15);
for(const r of std){
 if(r.cov===0){assert.equal(r.wear,0);assert.equal(r.savedSec,0);continue;}
 near(r.ratio,4,1e-4);near(r.grossSavedPerTool,160,1e-3);
}
const half=std.find(r=>r.base===6&&r.cov===0.5);
assert.deepEqual({T:half.actualSec,saved:half.savedSec,wear:half.wear,actions:half.actionsPerTool},{T:7.5,saved:2.5,wear:0.625,actions:64});
// 2) 采石场特殊曲线 24/(1+c)：工时模型 S/W=6，收益模型 S/W=4；c=1 时分别是 2 / 3 点
const pit=data.algebra.filter(r=>r.kind==='stonePit');
for(const r of pit.filter(r=>r.cov>0)){near(r.workRatio,6,1e-4);near(r.benefitRatio,4,1e-4);}
// 3) 真实无头模拟：部分覆盖率（0.5/1 变化）下比例仍为 4，且确有覆盖率变化
const p=data.micro.partialCoverage;
assert.ok(p.sawPartial&&p.sawFull);
assert.ok(p.result.charged>0&&p.result.actions>0);
near(p.result.savedPerCharged,4,5e-3);
assert.ok(p.result.covStats.changes>0);
// 4) 作业中断：未完成动作在连续模型中已产生部分磨损
const intr=data.micro.interrupt;
assert.ok(intr.interrupted);assert.equal(intr.actionsAtInterrupt,0);
assert.ok(intr.wearBefore>0);assert.ok(intr.wearBefore<1);
// 5) 覆盖率跳变：工具 1→2、覆盖率 0.5→1 后，单位工作秒磨损/节省都翻倍，比例仍 4
const cj=data.micro.coverageJump;
assert.deepEqual(cj.before,{cov:0.5,tools:1});assert.deepEqual(cj.after,{cov:1,tools:2});
near(cj.phase1.savedPerCharged,4,1e-3);near(cj.phase2.savedPerCharged,4,1e-3);
near(cj.phase2.chargedPerWorkSec,cj.phase1.chargedPerWorkSec*2,1e-3);
near(cj.phase2.savedPerWorkSec,cj.phase1.savedPerWorkSec*2,1e-3);
// 6) 工具池反馈：跨过 40 点阈值扣掉唯一工具，覆盖率归零后不再累计磨损且保留 0 余数
const cf=data.micro.toolConsumptionFeedback;
assert.ok(cf.consumedAt!=null);
assert.equal(cf.atConsume.tools,0);assert.equal(cf.atConsume.cov,0);
near(cf.atConsume.charged,1,0.05);
near(cf.after.charged,cf.atConsume.charged,1e-6);
assert.equal(cf.after.tools,0);assert.equal(cf.after.cov,0);
// 7) 采石场真实模拟：满覆盖一次动作 worktime 2 点/收益 3 点，节省 12s → 比例 6 / 4
const w=data.micro.stonePit.worktime.perAction,b=data.micro.stonePit.benefit.perAction;
near(w.charged,2,0.05);near(w.saved,12,0.1);near(w.ratio,6,0.05);
near(b.charged,3,0.05);near(b.saved,12,0.1);near(b.ratio,4,0.05);
console.log('tool-worktime-wear-probe: PASS (algebra, partial coverage, interruption, stonePit, coverage jump, tool-pool feedback)');
