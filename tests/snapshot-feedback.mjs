// Genuine short prefix of the published zero-stock Arena play. A snapshot
// restore must preserve the feedback deduplication state between checkpoints,
// not merely reach the same end-of-year state after transient UI flags converge.
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';
const fresh=bootGame(11,{tutorial:false}),root=fresh.snapshot.capture();
const restored=bootGame(11,{tutorial:false});
assert.ok(restored.snapshot.restore(root).ok);
const actions=[
 {type:'build',building:'gather',x:2,z:3,rot:0},
 {type:'advance',seconds:4.2},{type:'advance',seconds:15.55},
 {type:'clearCells',tool:'fell',cells:[{x:5,z:8},{x:5,z:7}]},
 {type:'advance',seconds:25},{type:'advance',seconds:24},
];
for(const [i,action] of actions.entries()){
 assert.ok(fresh.api.execute(action).ok);
 assert.ok(restored.api.execute(action).ok);
 const cmp=fresh.snapshot.compare(fresh.snapshot.capture(),restored.snapshot.capture());
 assert.equal(cmp.equal,true,'action '+i+' ('+action.type+'): '+JSON.stringify(cmp.differences));
}
assert.equal(fresh.api.observe().time,68.75);
const captured=fresh.snapshot.capture();
assert.ok(Array.isArray(captured.runtime.timers.ybFbFired));
assert.ok(captured.runtime.timers.ybFbFired.includes('haul'),'real haul clear has fired in the untouched branch');
const legacy=JSON.parse(JSON.stringify(root));delete legacy.runtime.timers.ybFbFired;
assert.ok(restored.snapshot.restore(legacy).ok,'older snapshot missing the optional feedback set still loads');
console.log('PASS SFB1 true t0 restore preserves real haul feedback checkpoint at t68.75 and older missing field still loads');
console.log('SNAPSHOT-FEEDBACK 1/1');
