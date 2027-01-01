// Reissue the EXACT published historical request objects in two CURRENT native
// Arena worlds. No model call, no prior state injection, no policy substitution.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gzipSync} from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
import {canonical,compareIndependent,sha} from './arena.mjs';
import {validateArenaLedger} from './arena-replay.mjs';

const args=process.argv.slice(2);
const option=n=>args.find(a=>a.startsWith(n+'='))?.slice(n.length+1);
const historical=JSON.parse(fs.readFileSync(new URL('./fixtures/arena-v1.json',import.meta.url),'utf8'));
assert.equal(historical.format,'frosthold-arena-v1-public-play');
const requests=historical.requests.map(r=>r.request),input=Buffer.from(requests.map(r=>JSON.stringify(r)).join('\n')+'\n');
const dir=option('--ledger-dir')??fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-arena-observe-'));
const archiveDir=option('--archive-dir');if(archiveDir)fs.mkdirSync(archiveDir,{recursive:true});
fs.mkdirSync(dir,{recursive:true});
const eq=(a,b)=>assert.equal(canonical(a),canonical(b));
const byteLength=x=>Buffer.byteLength(JSON.stringify(x));
function arm(mode){
  const p=path.join(dir,mode+'.json');
  const start=performance.now(),r=spawnSync(process.execPath,['experiments/arena.mjs','--view='+mode,'--ledger='+p],{input,maxBuffer:16*1024*1024});
  const wallMs=performance.now()-start;assert.equal(r.status,0,r.stderr.toString());
  const body=fs.readFileSync(p),doc=JSON.parse(body);
  assert.ok(validateArenaLedger(doc).ok);
  assert.ok(doc.final.verification.ok);
  const out=Buffer.concat(doc.requests.map(e=>Buffer.from(e.responseWire.text,e.responseWire.encoding)));
  assert.ok(out.equals(r.stdout),'stored wire matches actual subprocess stdout byte-for-byte');
  assert.equal(doc.requests.length,requests.length);
  const archive=archiveDir?(()=>{
    const fixture='arena-observation-v2-'+mode+'.json.gz',z=gzipSync(body);
    fs.writeFileSync(path.join(archiveDir,fixture),z);
    return {fixture,bytes:z.length,sha256:sha(z),encoding:'gzip, lossless exact original terminal JSON bytes'};
  })():null;
  return {doc,measurement:{mode,wallMs,source:doc.source,metrics:doc.metrics,
    wireSha256:sha(out),fullLedger:{bytes:body.length,sha256:sha(body),...(archive?{archive}:{})},
    verification:doc.final.verification,
    observationRows:doc.requests.filter(e=>e.response.observation).map(e=>({seq:e.seq,op:e.request.op,mode:e.response.observationSchema,time:e.response.observation.time,observationBytes:byteLength(e.response.observation),responseBytes:e.responseWire.bytes,responseSha256:e.responseWire.sha256}))}};
}
const A=arm('legacy'),B=arm('compact'),a=A.doc,b=B.doc;
eq(a.source,b.source);eq(a.attempts,b.attempts);eq(a.acceptedActions,b.acceptedActions);
const nonObservation=x=>{const r={...x};delete r.observation;delete r.observationSchema;delete r.verification;delete r.metrics;return r;};
let publicFieldComparisons=0,observationCount=0,queryCount=0;
for(let i=0;i<requests.length;i++){
  const x=a.requests[i],y=b.requests[i];
  eq(x.request,y.request);eq(nonObservation(x.response),nonObservation(y.response));
  assert.equal(x.simulationSha256,y.simulationSha256,'simulation differs at seq '+x.seq);
  assert.equal(x.attemptCount,y.attemptCount);
  const old=x.response.observation,short=y.response.observation;
  if(!old){queryCount++;continue;}
  observationCount++;
  if(y.response.observationSchema==='GameAPI.observe'){eq(old,short);continue;}
  for(const k of ['time','year','season','seasonTime','materialVersion','frontierVersion','frontierCampAvailable','resources','wood','needs']){eq(old[k],short[k]);publicFieldComparisons++;}
  for(const k of ['count','cap','ready','health','happiness']){eq(old.population[k],short.population[k]);publicFieldComparisons++;}
  eq(old.population.growthBlock.code,short.population.growthBlock);
  for(const k of Object.keys(old.firewood)){eq(old.firewood[k],short.firewood[k]);publicFieldComparisons++;}
  eq(old.buildings.map(z=>z.id),short.buildings.map(z=>z.id));
  for(let n=0;n<old.buildings.length;n++){
    const l=old.buildings[n],v=short.buildings[n];
    for(const k of ['id','type','x','z','rot','progress','complete','active','priority','staffLimit','jobLimit','crew','stopAt','crop','sown','forestCut','forestPlant','plantSpecies']){eq(l[k],v[k]);publicFieldComparisons++;}
    if(l.forage)eq(l.forage,v.forage);
    if(l.fishery)for(const k of ['seasonCapacity','seasonRemaining','batchYield','ready','sharedWaterCells'])eq(l.fishery[k],v.fishery[k]);
  }
}
const host=bootGame(historical.seed,{tutorial:false});
const initial=compareIndependent(host.snapshot,a.trustedCheckpoint.initial,b.trustedCheckpoint.initial);
const final=compareIndependent(host.snapshot,a.trustedCheckpoint.final,b.trustedCheckpoint.final);
assert.ok(initial.equal&&final.equal);
eq(a.final.deliveries,b.final.deliveries);
const nonTime=b.attempts.filter(x=>x.action.type!=='advance');
const historicalReceiptMatch=canonical(nonTime)===canonical(historical.nonTimeReceipts);
const current=b.final.observation;
const historicalPublicTerminalMatch=canonical(current.resources)===canonical(historical.final.resources)&&
  ['count','cap','health','happiness'].every(k=>current.population[k]===historical.final.population[k])&&canonical(b.final.deliveries)===canonical(historical.deliveries);
const report={format:'frosthold-arena-observation-v2-fixed-request-experiment',source:b.source,
  historical:{fixture:'arena-v1.json',source:historical.recordedAgainst.implementedSource,
    exactModelExposureRecorded:false,requestObjectsReencoded:true,requestCount:requests.length,nonTimeReceiptMatch:historicalReceiptMatch,publicTerminalMatch:historicalPublicTerminalMatch,
    note:'Current same-source A/B replay of previously published request objects; neither a historical wire transcript nor new LLM policy. Historical final checkpoint bytes were not published, so no exact cross-source checkpoint claim.'},
  current:{seed:b.seed,observationCount,nonObservationResponseCount:queryCount,publicFieldComparisons,allRequestSimulationHashesEqual:true,allAttemptReceiptsEqual:true,allOtherPublicResponsesEqual:true,initial,final,
    delivered:b.final.deliveries,terminal:{time:current.time,population:current.population,resources:current.resources,wood:current.wood,firewood:current.firewood}},
  arms:[A.measurement,B.measurement],
  reductions:{pairedRawBytes:b.metrics.rawObservationBytes,pairedLegacyBytes:b.metrics.legacyObservationBytes,pairedCompactV2Bytes:b.metrics.compactObservationBytes,
    actualLegacyObservationBytes:a.metrics.actualObservationBytes,actualV2ObservationBytes:b.metrics.actualObservationBytes,
    actualLegacyResponseBytes:a.metrics.responseBytes,actualV2ResponseBytes:b.metrics.responseBytes,
    projectedVsLegacyRatio:b.metrics.compactObservationBytes/b.metrics.legacyObservationBytes,
    actualObservationRatio:b.metrics.actualObservationBytes/a.metrics.actualObservationBytes,actualResponseRatio:b.metrics.responseBytes/a.metrics.responseBytes},
  transportEvidence:'Each full v2 ledger (or optional lossless --archive-dir gzip) retains exact input/stdout lines with bytes/SHA, trusted initial/final checkpoint and native action receipts. This report references those ledgers, not the actual model prompt.'};
if(option('--out'))fs.writeFileSync(option('--out'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report.reductions,null,2));console.log(JSON.stringify(report.current,null,2));console.error('FULL JSONL LEDGERS',dir);
