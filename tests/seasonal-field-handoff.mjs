// Legal repro, not the historical 122-action trace. Same already-built fields and public work backlog.
// No fixture inventory, season edits, paused industries, permanent farm posts or balance overrides.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const {sim,api,snapshot}=bootGame(11,{challenge:true,tutorial:false});
assert.equal(sim.strictFrontierEnabled(),true);
for(const k of ['food','wood','stone','tools'])assert.equal(sim.resources[k],0);
function act(action){const r=api.execute(action);assert.equal(r.ok,true,JSON.stringify([action,r.error]));}
const advance=seconds=>act({type:'advance',seconds});
const clear=cells=>act({type:'clearCells',tool:'fell',cells});
act({type:'build',building:'gather',x:2,z:3,rot:0});
clear([[10,5],[11,5],[12,5],[11,16],[15,11]].map(([x,z])=>({x,z})));
advance(93);
for(const [tx,tz] of [[0,2],[1,2]]){
 const spots=api.sites('plot',484),[x,z,rot]=spots.find(p=>p[0]===tx&&p[1]===tz)??spots[0];
 act({type:'build',building:'plot',x,z,rot});
}
advance(240);
const plots=()=>sim.buildings.filter(b=>b.type==='plot');
assert.equal(plots().filter(b=>b.progress>=1).length,2);
assert.equal(!!sim.resources.autoFarm,false);
const cells=api.clearingSites('fell',64);
clear(cells.map(({x,z})=>({x,z})));
const root=snapshot.capture(), queued=()=>sim.excavations.reduce((n,q)=>n+(q.trees?.length??0),0);
const wood=()=>sim.resources.wood+sim.groundLots.filter(l=>l.kind==='wood').reduce((s,l)=>s+l.amount,0);
const initialWood=wood(),initialQueued=queued();
assert.equal(initialQueued,cells.reduce((n,c)=>n+c.wood,0),'every ordered tree is a one-wood mature tree');
function sample(){
 const farmers=sim.villagers.filter(v=>['toWork','working'].includes(v.state)&&v.job?.type==='plot');
 assert.equal(farmers.some(v=>v.carry||v.farmPost),false,'no worker pulled out of a cargo trip, no lasting post');
 assert.equal(wood()-initialWood,initialQueued-queued(),'a felled tree is still exactly one wood; in-transit lots counted only once');
 return {t:Math.round(sim.gameTime),sown:plots().filter(b=>b.sownYears?.[0]===2).length,farmers:farmers.length,clearing:sim.villagers.filter(v=>['workingRock','toRock'].includes(v.state)).length,treesRemaining:queued()};
}
function play(){
 const result=[];
 for(let i=0;i<14;i++){advance(9);result.push(sample())}
 return result;
}
const auto=play();
assert.equal(Math.max(...auto.map(x=>x.farmers)),1,'one seasonal fallback, not a permanent farm crew');
const first=auto.find(x=>x.sown>0),both=auto.find(x=>x.sown===2);
assert.ok(both&&both.t<450,'both plots sown within their window');
assert.ok(auto.filter(x=>x.farmers).every(x=>x.clearing>0),'field work and public clearing coexist');
assert.ok(auto.filter(x=>x.t>both.t).every(x=>x.farmers===0),'no idle field post after sowing');
assert.ok(auto.at(-1).treesRemaining<both.treesRemaining,'clearing continues after sowing');
snapshot.restore(root);
act({type:'setRoleCap',role:'farm',limit:0});
const off=play();
assert.equal(off.at(-1).sown,0);
assert.equal(Math.max(...off.map(x=>x.farmers)),0);
assert.ok(off.at(-1).treesRemaining<auto.at(-1).treesRemaining,'manual cap really prioritizes clearing');
console.log(JSON.stringify({seed:11,queued:initialQueued,first,both,after:auto.at(-1),manualCapZero:off.at(-1)}));
