import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {Arena, compareIndependent, canonical, sha} from '../experiments/arena.mjs';
import {arenaObservationV2,legacyArenaObservation,projectArenaObservation} from '../experiments/arena-observation.mjs';
import {validateArenaLedger,replayArenaLedger} from '../experiments/arena-replay.mjs';
import {bootGame} from '../experiments/game-api.mjs';
import {compactStatus} from '../experiments/play-session.mjs';

let n=0;
function pass(s){console.log('PASS AR'+(++n)+' '+s);}
let id=0;
const a=new Arena(),req=(op,rest={})=>a.dispatch({id:++id,op,...rest});
const initial=req('init',{seed:11});assert.ok(initial.ok);
assert.equal(initial.observation.population.count,5);assert.equal(initial.observation.buildings.length,1);
assert.ok(Object.values(initial.observation.resources).every(v=>v===0));
assert.equal(a.metrics.boots,1);assert.ok(!JSON.stringify(initial).includes('runtime'));
const root=a.snapshot.capture();
assert.equal(req('init',{seed:37}).ok,false);
assert.equal(req('snapshot').ok,false);
assert.equal(req('restore').ok,false);
assert.equal(req('sites',{building:'missing'}).code,'badArguments');
assert.equal(req('clearingSites',{tool:'missing'}).code,'badArguments');
assert.equal(req('legal',{options:{types:7}}).code,'badArguments');
assert.equal(req('advance',{seconds:1e-8}).ok,false);
assert.equal(a.snapshot.compare(root,a.snapshot.capture()).equal,true);
pass('strict real fresh single boot, no private-state commands or restarts');

const legal=req('legal',{options:{types:['build'],sites:false}});
assert.ok(legal.legal.actions.some(x=>x.building==='gather'&&x.allowed));
const spot=req('sites',{building:'gather',limit:1}).sites[0];assert.equal(spot.length,3);
const q=req('clearingSites',{tool:'fell',limit:2});assert.ok(q.sites.length>0);
assert.ok(req('explain',{target:{building:'gather'}}).ok);
assert.ok(req('observe',{mode:'full'}).ok);
assert.equal(a.snapshot.compare(root,a.snapshot.capture()).equal,true);
pass('public narrowly scoped reads are exact read-only');

const build={type:'build',building:'gather',x:spot[0],z:spot[1],rot:spot[2]};
const invalid={type:'build',building:'not_a_building',x:0,z:0,rot:0};
const never={type:'setPriority',buildingId:1,priority:3};
const batch=req('batch',{actions:[build,invalid,never]});
assert.equal(batch.ok,false);assert.equal(batch.completed,1);assert.equal(batch.failedAt,1);assert.equal(batch.unattempted,1);assert.equal(batch.results.length,2);
assert.equal(a.actions.length,1);assert.equal(a.attempts.length,2);assert.equal(a.sim.buildings.length,2);
assert.equal(a.sim.buildings[0].priority,1);assert.equal(a.attempts[1].receipt.ok,false);
// A separate real zero-resource compound buildArea has one successful camp;
 // duplicate/second cells are genuine partial rejections, not extra free camps.
const area=new Arena();area.dispatch({id:1,op:'init',seed:11});
const ss=area.dispatch({id:2,op:'sites',building:'gather',limit:4}).sites;
const p1={x:ss[0][0],z:ss[0][1]},p2={x:ss[1][0],z:ss[1][1]};
const ar=area.dispatch({id:3,op:'execute',action:{type:'buildArea',building:'gather',rot:ss[0][2],cells:[p1,p1,p2]}});
assert.ok(ar.ok);assert.equal(area.sim.buildings.length,2);assert.equal(area.actions.length,1);
assert.ok(area.dispatch({id:4,op:'finish'}).ok);
const s=a.snapshot.capture();assert.equal(req('execute',{action:invalid}).ok,false);
assert.equal(a.snapshot.compare(s,a.snapshot.capture()).equal,true);
assert.equal(req('advance',{seconds:.06}).ok,false);
assert.equal(a.snapshot.compare(s,a.snapshot.capture()).equal,true);
pass('batch partial prefix retained, rejected/tail distinct and ordinary refusal leaves state unchanged');

const campId=batch.results[0].result.buildingId;
const event=req('advance',{seconds:20,until:{kind:'buildingComplete',buildingId:campId},chunkTicks:1});
assert.ok(event.ok);assert.equal(event.result.stop,'event');assert.ok(event.result.advanced>0&&event.result.advanced<=20);
const t=event.result.advanced;
const food=req('advance',{seconds:45,until:{kind:'delivery',resource:'food'},chunkTicks:1});
assert.equal(food.result.stop,'event');assert.ok(food.result.event.after>food.result.event.before);assert.ok(a.metrics.firstFoodDeliveryAt>0);
const t2=food.result.advanced;
const noevent=req('advance',{seconds:1,until:{kind:'season'}});
assert.equal(noevent.result.stop,'limit');assert.equal(noevent.result.ticks,20);
const fixed=req('advance',{seconds:0.10000001});assert.ok(fixed.ok);assert.equal(fixed.result.advanced,.1);
assert.equal(a.metrics.actualTicks,Math.round((t+t2+1+.1)/.05));
pass('actual completion and first delivered food events, tick boundary, no-hit exact limit, canonical elapsed time');

const snapshot=a.snapshot.capture();
const independent=bootGame(11,{tutorial:false});
assert.ok(independent.api.execute(build).ok);
assert.ok(independent.api.advance(t+t2+1+.1).ok);
const cmp=compareIndependent(independent.snapshot,snapshot,independent.snapshot.capture());
assert.equal(cmp.equal,true,JSON.stringify(cmp));
const finished=req('finish');assert.ok(finished.ok,JSON.stringify(finished.verification));assert.equal(finished.verification.finalSha256,finished.verification.replayedSha256);
assert.equal(finished.verification.cliComparison.equal,true);assert.equal(finished.verification.receiptMismatch,null);
assert.equal(a.metrics.boots,1);assert.equal(req('observe').code,'finished');
pass('event chunks vs one fixed advance equal complete snapshot; exact root/receipt replay and CLI accepted actions');

const folder=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-arena-test-'));
try{
 const file=path.join(folder,'state.json');
 const cliArgs=['experiments/play-cli.mjs','--file='+file], cli= (...args)=>{
   const r=spawnSync(process.execPath,[...cliArgs,...args],{encoding:'utf8'});
   assert.equal(r.status,0,r.stderr||r.stdout);coldResponseBytes+=Buffer.byteLength(r.stdout);return JSON.parse(r.stdout);
 };
 const before=performance.now();
 let coldBoots=0, replayTicks=0,coldResponseBytes=0;
 function run(...args){if(fs.existsSync(file)){const s=JSON.parse(fs.readFileSync(file,'utf8'));replayTicks+=s.actions.filter(x=>x.type==='advance').reduce((k,x)=>k+Math.round(x.seconds/.05),0);}coldBoots++;return cli(...args);}
 assert.ok(run('init','--seed=11','--tutorial=off').ok);
 assert.ok(run('build','gather',String(spot[0]),String(spot[1]),String(spot[2])).ok);
 assert.ok(run('advance',String(t)).ok);assert.ok(run('advance',String(t2)).ok);
 assert.ok(run('advance','1').ok);assert.ok(run('advance','0.1').ok);
 const last=run('status').status, coldMs=performance.now()-before;
 assert.deepEqual(last,JSON.parse(JSON.stringify(compactStatus(a.api))));
 const requests=[{op:'init',seed:11},{op:'execute',action:build},...([t,t2,1,.1].map(seconds=>({op:'advance',seconds}))),{op:'observe'},{op:'finish'}].map((r,i)=>({...r,id:i+1}));
 const input=requests.map(JSON.stringify).join('\n')+'\n';
 const rs=performance.now(),resident=spawnSync(process.execPath,['experiments/arena.mjs'],{encoding:'utf8',input});
 const residentWallMs=performance.now()-rs;assert.equal(resident.status,0,resident.stderr);
 const responses=resident.stdout.trim().split('\n').map(JSON.parse);assert.equal(responses.length,8);assert.ok(responses.every(r=>r.ok));
 const end=responses.at(-1),m=end.metrics;assert.ok(end.verification.ok);
 assert.equal(m.actualTicks,a.metrics.actualTicks);assert.equal(responses.at(-2).observation.time,last.time);
 console.log('ARENA-BENCH '+JSON.stringify({residentWallMs,residentPlayEngineMs:m.engineMs,coldMs,coldBoots,replayTicks,residentBoots:m.boots,residentTicks:m.actualTicks,requestBytes:m.requestBytes,responseBytes:m.responseBytes,rawObservationBytes:m.rawObservationBytes,compactObservationBytes:m.compactObservationBytes,coldResponseBytes,scope:'same fixed seven commands in actual subprocesses; resident wall additionally includes one trusted two-boot verification'}));
}finally{fs.rmSync(folder,{recursive:true,force:true});}
pass('real cold CLI subprocess commands produce exactly the same public terminal status');

// V1 材料经济已移除：旧材料世界报价臂删除，只保留 V2 历史前沿夹具。
for(const [legacy,expected] of [[false,[1,2]]]){
 const {api,sim}=bootGame(11,legacy?{legacyMaterialFixture:true}:{historicalFrontierFixture:true});
 const row=api.legalActions({types:['planRoad']}).actions[0];
 assert.deepEqual([row.woodPerTile,row.bridgeWood],expected);
 const tile=sim.grid.find(t=>!t.road&&!t.roadSite&&!t.build&&t.type==='grass'&&api.roadPath({x:t.x,z:t.z},{x:t.x,z:t.z}).ok);
 assert.ok(tile);const cell={x:tile.x,z:tile.z},wood=sim.resources.wood;
 const quote=api.roadPath(cell,cell);assert.equal(quote.wood,expected[0]);
 const paid=api.execute({type:'planRoad',cells:[cell]});assert.ok(paid.ok);assert.equal(paid.result.wood,expected[0]);
 assert.equal(sim.resources.wood,wood-expected[0]);
 const refund=api.execute({type:'cancelRoad',...cell});assert.ok(refund.ok);assert.equal(refund.result.refund,expected[0]);assert.equal(sim.resources.wood,wood);
}

// Explicit historical-frontier v2 opening fixture, not Arena A. The starting
// seven historical wood are really paid through two roads, then a new fisher
// reserves three of the five remaining central wood without delivering it yet.
{
 const {api,sim,snapshot}=bootGame(11,{historicalFrontierFixture:true});
 for(let i=0;i<2;i++){
  const tile=sim.grid.find(t=>!t.road&&!t.roadSite&&!t.build&&t.type==='grass'&&api.roadPath({x:t.x,z:t.z},{x:t.x,z:t.z}).ok);
  assert.ok(tile);assert.ok(api.execute({type:'planRoad',cells:[{x:tile.x,z:tile.z}]}).ok);
 }
 assert.equal(sim.resources.wood,5);
 const s=api.sites('fisher',1)[0];assert.ok(s);
 const b=api.execute({type:'build',building:'fisher',x:s[0],z:s[1],rot:s[2]});assert.ok(b.ok);
 assert.deepEqual(JSON.parse(JSON.stringify(api.observe().wood)),{central:5,constructionReserved:3,playerReserved:0,available:2});
 assert.deepEqual(JSON.parse(JSON.stringify(compactStatus(api).wood)),{central:5,constructionReserved:3,playerReserved:0,available:2});
 const q=api.legalActions({types:['build'],sites:false}).actions.find(r=>r.building==='woodcutter');
 assert.equal(q.funded,false);assert.match(q.shortage,/差 2/);
 const site=api.sites('woodcutter',1)[0],before=snapshot.capture(),r=api.execute({type:'build',building:'woodcutter',x:site[0],z:site[1],rot:site[2]});
 assert.equal(r.ok,false);assert.match(r.error,/差 2/);assert.equal(snapshot.compare(before,snapshot.capture()).equal,true);
 assert.ok(api.execute({type:'demolish',buildingId:b.result.buildingId}).ok);
 assert.equal(api.observe().wood.available,5);
}
for(const [legacy,phrase] of [[false,'1 木换 8 柴']]){
 // Explicit isolated diagnostic fixture, not a replay or a production outcome.
 const {sim,api}=bootGame(11,legacy?{legacyMaterialFixture:true}:{historicalFrontierFixture:true});
 sim.setSeasonForWorkTest(2);sim.resources.firewood=0;
 assert.equal(sim.buildingDefs.woodcutter.recipe.inputs.wood,legacy?2:1);
 assert.match(api.observe().diagnostics.advice.note,new RegExp(phrase));
}
pass('modern V2 road quote/payment, real wood commitment and recipe-consistent diagnostic');

const proc=spawnSync(process.execPath,['experiments/arena.mjs'],{encoding:'utf8',input:'not-json\n'+JSON.stringify({id:'init',op:'init',seed:11})+'\n'+JSON.stringify({id:'bad',op:'nope'})+'\n'+JSON.stringify({id:'good',op:'observe'})+'\n'});
assert.equal(proc.status,0,proc.stderr);
const rows=proc.stdout.trim().split('\n').map(JSON.parse);
assert.equal(rows.length,4);assert.equal(rows[0].code,'badJSON');assert.equal(rows[1].id,'init');assert.equal(rows[2].ok,false);assert.equal(rows[3].ok,true);
assert.equal(rows[1].observation.time,rows[3].observation.time);
// Historical A receipt is data, not a current balance golden or annual rerun.
const evidence=JSON.parse(fs.readFileSync(new URL('../experiments/fixtures/arena-v1.json',import.meta.url),'utf8'));
assert.equal(evidence.mode,'A');assert.equal(evidence.initial.time,0);assert.equal(evidence.initial.buildings.length,1);assert.ok(Object.values(evidence.initial.resources).every(v=>v===0));
assert.equal(evidence.requests.reduce((n,r)=>n+(r.request.op==='advance'?(r.result?.ticks??0):0),0),evidence.metrics.actualTicks);
assert.equal(evidence.requests.filter(r=>r.request.op==='execute'&&r.ok===false).length,evidence.nonTimeReceipts.filter(r=>!r.receipt.ok).length);
assert.equal(evidence.verification.finalSha256,evidence.verification.replayedSha256);assert.ok(evidence.verification.comparison.equal&&evidence.verification.initial.equal&&evidence.verification.cliComparison.equal);
assert.match(evidence.recordedAgainst.implementedSource.runnerSha256,/^[0-9a-f]{64}$/);
pass('actual stdin/stdout JSONL, invalid lines and unknown ops do not corrupt following requests');
// Actual public projections; test on the strict start, real advanced settlement,
// and the explicitly prebuilt historical fixture (fields/lumber management).
function projectionContract(h){
 const root=h.snapshot.capture(),pair=h.api.observeAndExplain(),raw=pair.observation;
 const v=arenaObservationV2(pair),old=legacyArenaObservation(h.api,pair);
 const same=(x,y)=>assert.equal(canonical(x),canonical(y));
 assert.equal(v.schemaVersion,2);same(v,arenaObservationV2(pair));
 for(const key of ['revision','time','year','season','seasonIndex','seasonTime','resources','wood','needs','materialVersion','frontierVersion','frontierCampAvailable'])same(v[key],raw[key]);
 same(v.population.growthBlock,raw.population.growthBlock.code);
 for(const k of ['count','cap','ready','health','happiness'])same(v.population[k],raw.population[k]);
 for(const k of Object.keys(raw.firewood))same(v.firewood[k],raw.firewood[k]);
 if(raw.frontierCampAvailable)same(v.frontierCampSite,raw.frontierLayout.selectedCamp);
 same(v.buildings.map(b=>b.id),raw.buildings.map(b=>b.id));
 for(const [i,b] of raw.buildings.entries()){
  const x=v.buildings[i];
  for(const k of ['id','type','x','z','rot','progress','complete','active','priority','staffLimit','maxJobs','jobLimit','crew','variant','upgradeProgress','beds','storageCapacity','fieldId','crop','sown','fallow','manual','frontierCamp','forestCut','forestPlant','plantSpecies','stopAt'])same(x[k],b[k]);
  if(!b.complete){same(x.status,b.status);same(x.phase,b.work?.phase);const m=b.materials??b.work?.materials;for(const key of ['required','delivered','inTransit','remaining'])same(x.materials?.[key],m?.[key]);}
  if(b.forage)same(x.forage,b.forage);
  if(b.fishery)for(const k of ['seasonCapacity','seasonRemaining','batchYield','ready','sharedWaterCells'])same(x.fishery[k],b.fishery[k]);
 }
 const expectedIssues={};
 for(const issue of pair.explanation.issues){const list=expectedIssues[issue.severity]??(expectedIssues[issue.severity]=[]);list.push(issue.buildingId===undefined?issue.code:{code:issue.code,buildingId:issue.buildingId});}
 same(v.issues,expectedIssues);
 same(v.recentEvents,raw.events.slice(-4).map(({t,type,cause,amount})=>({t,type,cause,amount})));
 if(raw.production.observed)for(const [k,n] of Object.entries(raw.production.observed.deliveredPerYear))same(v.arrivals.received[k],Number((n*raw.production.observed.windowSeconds/360).toFixed(2)));
 // Full and detail remain actual public API values, not a lossy re-expansion.
 same(projectArenaObservation(h.api,pair,'full'),raw);
 same(projectArenaObservation(h.api,pair,'detail'),{...raw,explanation:pair.explanation});
 same(projectArenaObservation(h.api,pair,'legacy'),old);
 assert.ok(Buffer.byteLength(JSON.stringify(v))<Buffer.byteLength(JSON.stringify(old)));
 assert.equal(h.snapshot.compare(root,h.snapshot.capture()).equal,true);
}
projectionContract(bootGame(11,{tutorial:false}));projectionContract(a);projectionContract(bootGame(11,{historicalFrontierFixture:true}));
const modes=new Arena();modes.dispatch({id:1,op:'init',seed:11});
const mroot=modes.snapshot.capture();
assert.equal(modes.dispatch({id:2,op:'observe',mode:'not-a-schema'}).code,'badArguments');
assert.equal(modes.dispatch({id:3,op:'observe',mode:'compact'}).observationSchema,'frosthold-arena-observation-v2');
assert.equal(modes.dispatch({id:4,op:'observe',mode:'legacy'}).observationSchema,'frosthold-arena-compact-v1');
assert.ok(modes.dispatch({id:5,op:'observe',mode:'full'}).observation.frontierLayout);
assert.ok(modes.dispatch({id:6,op:'observe',mode:'detail'}).observation.explanation.issues);
assert.equal(modes.snapshot.compare(mroot,modes.snapshot.capture()).equal,true);
pass('deterministic compact v2 retains actionable public fields with complete legacy/full/detail queries; all reads exact');

const auditFolder=fs.mkdtempSync(path.join(os.tmpdir(),'arena-wire-contract-'));
try{
 const file=path.join(auditFolder,'terminal.json'),initial=' { "id": 1, "op": "init", "seed": 11 } \r\n';
 const incoming=Buffer.concat([Buffer.from('not-json\r\n'),Buffer.from([255,10]),Buffer.from(initial),
  ...[{id:2,op:'observe',mode:'full'},{id:3,op:'observe',mode:'detail'},{id:4,op:'observe',mode:'missing'},
    {id:5,op:'legal',options:{types:['build'],sites:false}},
    {id:6,op:'sites',building:'gather',limit:1},
    {id:7,op:'batch',actions:[build,invalid,never]},
    {id:8,op:'advance',seconds:15,until:{kind:'buildingComplete',buildingId:2},chunkTicks:1},
    {id:9,op:'finish'}].map((r,i)=>Buffer.from(JSON.stringify(r)+(i===7?'':'\n')))]);
 const run=spawnSync(process.execPath,['experiments/arena.mjs','--ledger='+file],{input:incoming});
 assert.equal(run.status,0,run.stderr.toString());
 const ledger=JSON.parse(fs.readFileSync(file,'utf8'));
 assert.ok(validateArenaLedger(ledger).ok);
 assert.equal(ledger.requests[0].transportError,'badJSON');assert.equal(ledger.requests[1].transportError,'badUTF8');
 assert.equal(ledger.requests[1].requestWire.encoding,'base64');
 assert.equal(ledger.requests[2].requestWire.text,initial);
 assert.ok(!ledger.requests.at(-1).requestWire.text.endsWith('\n'));
 assert.ok(Buffer.concat(ledger.requests.map(e=>Buffer.from(e.requestWire.text,e.requestWire.encoding))).equals(incoming));
 assert.ok(Buffer.concat(ledger.requests.map(e=>Buffer.from(e.responseWire.text,e.responseWire.encoding))).equals(run.stdout));
 assert.equal(run.stdout.toString().includes('"trustedCheckpoint"'),false);
 const rr=replayArenaLedger(ledger);assert.ok(rr.ok,JSON.stringify(rr));assert.ok(rr.wireMatches>=ledger.requests.length-1);
 const copy=()=>JSON.parse(JSON.stringify(ledger));
 const bad=copy();bad.requests[3].responseWire.text+=' ';assert.throws(()=>validateArenaLedger(bad),/wire byte count\/SHA/);
 const seq=copy();seq.requests[3].seq=9;assert.throws(()=>validateArenaLedger(seq),/sequence/);
 const src=copy();src.source.builtHtmlSha256='0'.repeat(64);assert.equal(replayArenaLedger(src).phase,'validate');
 const spoof=copy(),row=spoof.requests.find(e=>e.request?.op==='observe'&&e.request.mode==='full');
 row.response.observation.resources.wood=7;row.responseWire.text=JSON.stringify(row.response)+'\n';row.responseWire.sha256=sha(row.responseWire.text);
 row.responseWire.bytes=Buffer.byteLength(row.responseWire.text);assert.ok(validateArenaLedger(spoof).ok);
 const divergence=replayArenaLedger(spoof);assert.equal(divergence.phase,'response');assert.equal(divergence.seq,row.seq);assert.match(divergence.difference.path,/resources.wood/);
 const cp=copy();cp.requests[3].stateSha256='0'.repeat(64);assert.equal(replayArenaLedger(cp).phase,'checkpoint');
 assert.equal(ledger.modelExposure.complete,false);
}finally{fs.rmSync(auditFolder,{recursive:true,force:true});}
// Recorded CURRENT two-arm evidence is immutable data. Verify both archived
// genuine full wire ledgers without running the first year again or requiring
// future source trees to match the historical executed source.
const report=JSON.parse(fs.readFileSync(new URL('../experiments/fixtures/arena-observation-v2.json',import.meta.url),'utf8'));
assert.equal(report.historical.exactModelExposureRecorded,false);
assert.ok(report.current.allRequestSimulationHashesEqual&&report.current.allAttemptReceiptsEqual&&report.current.final.equal&&report.compactExactPublicReplay.ok);
const archives=report.arms.map(arm=>{
 const archive=arm.fullLedger.archive;assert.ok(archive.fixture.match(/^arena-observation-v2-(legacy|compact)\.json\.gz$/));
 const compressed=fs.readFileSync(new URL('../experiments/fixtures/'+archive.fixture,import.meta.url));
 assert.equal(compressed.length,archive.bytes);assert.equal(sha(compressed),archive.sha256);
 const raw=gunzipSync(compressed);
 assert.equal(raw.length,arm.fullLedger.bytes);assert.equal(sha(raw),arm.fullLedger.sha256);
 const doc=JSON.parse(raw);assert.ok(validateArenaLedger(doc,{source:false}).ok);assert.equal(doc.requests.length,report.historical.requestCount);
 assert.ok(doc.final.verification.ok);assert.equal(doc.metrics.actualObservationBytes,arm.metrics.actualObservationBytes);
 return doc;
});
assert.equal(canonical(archives[0].requests.map(e=>e.simulationSha256)),canonical(archives[1].requests.map(e=>e.simulationSha256)));
assert.equal(canonical(archives[0].attempts),canonical(archives[1].attempts));
pass('actual JSONL wire byte integrity, malformed lines, EOF, exact public replay and source/sequence/response/state tamper negatives');
console.log('ARENA-CONTRACTS 10/10');
