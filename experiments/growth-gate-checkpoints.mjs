// Inspect a real Arena end state without rerunning the play or altering the rules.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {Arena,sha,arenaSourceMetadata} from './arena.mjs';
const inputs=process.argv.slice(2);if(!inputs.length)throw Error('pass one or more trusted Arena ledger files');
const results=[];
for(const path of inputs){
 const src=JSON.parse(fs.readFileSync(path));assert.equal(src.final.verification.ok,true,'expected a verified play');
 const prev=src.final.observation,checkpoint=src.trustedCheckpoint.final;
 assert.equal(sha(checkpoint),src.final.verification.finalSha256,'original checkpoint fingerprint differs');
 const a=new Arena();assert.ok(a.handle({op:'init',seed:src.seed}).ok);assert.ok(a.snapshot.restore(checkpoint).ok);
 const base=a.snapshot.capture(),read=a.handle({op:'explain',target:{topic:'growth'}}),o=a.view();
 assert.ok(read.ok&&a.snapshot.compare(base,a.snapshot.capture()).equal,'query mutated simulation');
 assert.equal(o.time,prev.time);assert.equal(o.population.cap,prev.population.cap);assert.equal(o.population.count,prev.population.count);assert.equal(o.population.health,prev.population.health);assert.deepEqual({...o.resources},{...prev.resources});
 results.push({playedOn:src.source.head,seed:src.seed,simTime:o.time,requests:src.requests.length,
  inputCheckpoint:src.final.verification.finalSha256,population:o.population.count,cap:o.population.cap,health:o.population.health,food:o.resources.food,
  readOnly:true,restoredObservedEconomyMatches:true,quote:read.growth});
}
console.log(JSON.stringify({auditedOn:arenaSourceMetadata(),results},null,2));
