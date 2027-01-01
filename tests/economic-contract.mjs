// L1 经济契约：设计参数集中在这里，机制测试只验证运行时与契约一致。
// 运行：node build.mjs && node tests/economic-contract.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bootGame } from '../experiments/game-api.mjs';

const contract=JSON.parse(fs.readFileSync(new URL('./economic-contract.json',import.meta.url),'utf8'));
const {sim}=bootGame(11,{historicalFrontierFixture:true,sourcePatch:s=>s+'\nglobalThis.__experimentProbe={granaryUpgrade,blacksmithUpgrade};\n'});
let passed=0;
function test(name,fn){try{fn();console.log('PASS',name);passed++;}catch(e){console.log('FAIL',name,'-',e.message);process.exitCode=1;}}

test('materialVersion 2 is the only runtime economy',()=>assert.equal(sim.materialVersion,2));
for(const [type,cost] of Object.entries(contract.buildingCosts)){
  test(`building cost contract: ${type}`,()=>{
    const def=sim.buildingDefs[type];
    assert.ok(def,`missing building def ${type}`);
    const runtime=Object.fromEntries(Object.entries(def.cost||{}).filter(([,v])=>v>0));
    const expected=Object.fromEntries(Object.entries(cost).filter(([,v])=>v>0));
    assert.deepEqual(runtime,expected);
  });
}
for(const [type,cost] of Object.entries(contract.upgrades)){
  test(`upgrade cost contract: ${type}`,()=>{
    const up=sim.experimentProbe?.[`${type}Upgrade`];
    assert.ok(up,`missing upgrade definition for ${type}`);
    assert.deepEqual(Object.fromEntries(Object.entries(up).filter(([k,v])=>['wood','stone'].includes(k)&&v>0)),cost);
  });
}
console.log(`${passed} passed; economy contract v${contract.materialVersion}`);
