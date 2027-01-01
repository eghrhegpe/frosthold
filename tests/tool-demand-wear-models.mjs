// 全行业工具需求/磨损模型研究夹具一致性检查（只读 JSON 证据，不改生产）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
const path=new URL('../experiments/fixtures/tool-demand/results.json',import.meta.url);
const data=JSON.parse(fs.readFileSync(path,'utf8'));
const pops=[5,10,20,30,50],modes=['full','zero','capacity'];
assert.equal(data.runs.length,15,'15 runs');
for(const P of pops)for(const mode of modes){
 const r=data.runs.find(x=>x.P===P&&x.mode===mode);
 assert.ok(r,`run ${P}/${mode}`);
 assert.equal(r.endPop,P,`pop frozen ${P}/${mode}`);
 if(mode==='full'){
  assert.ok(r.minCov>=0.999,`full coverage ${P}`);
  assert.ok(r.steady.chargedWear>0,'full consumes tools');
  assert.ok(Math.abs(r.steady.chargedWear-r.steady.nominalWear)<0.05,'full charged==nominal');
  assert.ok(r.steady.savedSec>0,'full saves labor');
  assert.ok(r.wearModels.perYearPoints.current>0&&r.wearModels.perYearPoints.workTime>0&&r.wearModels.perYearPoints.benefit>0);
  const m=r.wearModels.byAction;
  if(m.stonePit){assert.equal(m.stonePit.current,4);assert.equal(m.stonePit.workTime,2);assert.equal(m.stonePit.benefit,3);}
  if(m['plot:sow']){assert.equal(m['plot:sow'].current,0);assert.equal(m['plot:sow'].workTime,2);assert.equal(m['plot:sow'].benefit,2);}
 }else if(mode==='zero'){
  assert.ok(r.avgCovDebug===undefined);
  assert.ok(r.steady.avgCov<=0.002,`zero avg cov ${P}`);
  assert.ok(r.steady.missingWear>=r.steady.nominalWear*0.98,`zero missing wear ${P}`);
  assert.ok(r.steady.chargedWear/40<0.1,`zero transient charged ${P}`);
 }else{
  assert.ok(r.minCov>=0.999);
  const f=data.runs.find(x=>x.P===P&&x.mode==='full');
  assert.ok(r.steady.actions>=f.steady.actions,`capacity >= full actions ${P}`);
  assert.ok(r.steady.nominalWear>=f.steady.nominalWear*0.98,`capacity >= full wear ${P}`);
 }
}
console.log('tool-demand-wear-models: PASS (15 runs, coverage/missing-wear/wear-model invariants)');
