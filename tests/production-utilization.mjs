import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
import {measureProduction,classifyProductionSample} from '../experiments/production-utilization.mjs';

const {api,sim}=bootGame(11,{tutorial:false});
const log={format:'tianyuan-play-cli-v2',seed:11,tutorial:false,actions:[]};
function act(action){const r=api.execute(action);assert.ok(r.ok,JSON.stringify(r));log.actions.push(action)}
function step(seconds){assert.ok(api.advance(seconds).ok);log.actions.push({type:'step',seconds})}
function build(type,site){const [x,z,rot]=site;act({type:'build',building:type,x,z,rot});return sim.buildings.at(-1).id}
const gid=build('gather',api.sites('gather',1)[0]);
const settled={...log,actions:[...log.actions,{type:'step',seconds:90}]};
const m=measureProduction(settled,gid,40);
assert.equal(m.status.byState.working,40);assert.ok(m.labor.personSeconds.work>0&&m.labor.personSeconds.walk>0);
const stop=measureProduction({...settled,actions:[...settled.actions,{type:'setStopAt',buildingId:gid,value:0},{type:'step',seconds:10}]},gid,10);
assert.equal(stop.status.byState.demandStopped,10);assert.equal(stop.labor.personSeconds.work,0);
assert.equal(measureProduction({...log,actions:[]},gid).reason,'noObservedHistory');
assert.equal(measureProduction({...log,actions:[{type:'step',seconds:4}]},gid).reason,'noObservedProductionSite');
assert.equal(classifyProductionSample({working:1,reason:{code:'stockReached'}}),'working');
assert.equal(classifyProductionSample({reason:{code:'future-new-blocker'}}),'otherBlocker');
function fell(n){const sites=api.clearingSites('fell',64).filter(x=>x.wood===1).slice(0,n);assert.equal(sites.length,n);act({type:'clearCells',tool:'fell',cells:sites.map(({x,z})=>({x,z}))})}
step(30);fell(4);step(90);
const cid=build('woodcutter',api.sites('woodcutter',64).find(([x,z,r])=>sim.footprintCells('woodcutter',x,z,r).every(t=>t.type==='grass')));
step(65);
const c=measureProduction(log,cid,20);
assert.equal(c.status.byState.missingInput,20);assert.equal(c.labor.totalPersonSeconds,0);
fell(1);step(80);
const resume=measureProduction(log,cid,80);
assert.ok(resume.labor.personSeconds.work>0&&resume.labor.personSeconds.haul>0);
console.log(JSON.stringify({gather:m,stopped:stop,missing:c,replenished:resume}));
