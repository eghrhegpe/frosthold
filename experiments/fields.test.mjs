// 仅验证实验原型 experiments/fields.mjs 的设计原理；正式游戏行为由 tests/core.mjs 验证。
import assert from 'node:assert/strict'
import {Fields} from './fields.mjs'
const f=new Fields(5,3)
f.edit([0,1,3,4,5,9,12],true)
assert.equal(f.regions.length,3)
for(const r of f.regions)f.staff(r,2)
assert.equal(f.assigned,4)
f.upgrade(f.regions[0])
f.tick()
const task=f.cells.get(0).task
f.edit([2],true)
assert.equal(f.assigned,4)
assert.equal(f.regions.length,2)
assert.equal(f.cost(f.regions[0]),8)
assert.equal(f.cells.get(0).task,task)
f.tick()
assert.equal(f.cells.get(0).ready,14)
f.edit([2],false)
assert.equal(f.assigned,4)
assert.equal(f.regions.length,3)
assert.equal(f.cells.get(0).ready,14)
for(const r of f.regions)f.staff(r,-4)
for(let i=0;i<20;i++)f.tick()
assert.equal(f.grain,0)
f.staff(f.regions[0],1)
f.tick();f.tick()
assert.equal(f.grain,6)
function run(upgrade,n){
 const g=new Fields(n,1)
 g.edit(Array.from({length:n},(_,i)=>i),true)
 const r=g.regions[0]
 if(upgrade)g.upgrade(r)
 g.staff(r,1)
 for(let i=0;i<120;i++)g.tick()
 assert.ok([...g.cells.values()].every(c=>c.idleSince>0))
 return g.grain
}
assert.ok(run(true,6)>run(false,6))
console.log('6 cells, 1 worker, 120 s',run(false,6),run(true,6))
