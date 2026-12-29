// 仅验证实验原型 experiments/fields.mjs 的设计原理；正式游戏行为由 tests/core.mjs 验证。
import assert from 'node:assert/strict'
import {Harvest} from './fields.mjs'
function run(depot,auto,staff=1){
 const f=new Harvest(12,8)
 f.edit([26,27,28,38,39,40,42,43,44,54,55,56],true)
 assert.ok(f.moveDepot(depot))
 assert.ok(!f.moveDepot(26))
 for(const r of f.regions)f.staff(r,staff)
 f.auto=auto
 let peak=0
 for(let i=0;i<180;i++){
  f.tick()
  assert.equal(f.grain,f.stored+6*(f.pending.length+f.trips.length))
  assert.ok(f.farming+f.trips.length<=4)
  peak=Math.max(peak,f.trips.length)
 }
 console.log({depot,auto,staff,peak,grain:f.grain,stored:f.stored})
 return {peak,stored:f.stored}
}
const solo=run(95,false),far=run(95,true),near=run(41,true)
assert.equal(solo.peak,1)
assert.ok(far.peak>1&&far.stored>solo.stored&&near.stored>far.stored)
assert.ok(run(95,true,2).stored>0)
const f=new Harvest(5,1,1)
f.edit([0,1,2],true)
f.staff(f.regions[0],1)
f.harvest(0)
for(let i=0;i<6;i++)f.tick()
assert.equal(f.trips.length,1)
f.edit([0],false)
f.moveDepot(3)
for(let i=0;i<10;i++)f.tick()
assert.equal(f.stored,6)
const burst=new Harvest(8,1)
for(let i=0;i<4;i++)burst.harvest(i)
burst.tick()
assert.equal(burst.trips.length,4)
burst.auto=false
for(let i=0;i<16;i++)burst.tick()
assert.equal(burst.stored,24)
assert.equal(burst.trips.length,0)
