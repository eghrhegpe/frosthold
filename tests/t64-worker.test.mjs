// Transport/merge/lifecycle controls; full actual T6.4 still runs in core.mjs.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { launchWorker, sealReceipt, validateReceipt, selectParallel, runRows, seeds, startT64, parseWorkerRequest, assertInputIdentity } from './t64-worker.mjs';

const self = fileURLToPath(import.meta.url);
const token = '1'.repeat(32);
const identity = { htmlPath: '/fixture', htmlSha256: 'abc', goldenSha256: 'def',
  primaryGoldenSha256: 'ghi', coreSha256: 'jkl', campaignSha256: 'mno' };
const rowForSeed=seed=>({seed,variant:'base',pop:20,tools:11,toolTime:1200,best:0,dry:0,cold:0,lost:0,food:200,low:60,grain:90,wood:190,missed:[],won:true,challenge:true,...(seed===11?{pop:17,tools:0,toolTime:null,best:4.25,dry:56.35,cold:.05,missed:['smith'],won:false,challenge:false}:{})});
const records = seeds.map(seed => ({ seed, ticks: 36000, boots: 1, row: rowForSeed(seed), wallMs:100 }));
const metrics = { actualBoots: 3 };
const good = () => sealReceipt(token, identity, records, metrics);
const send = msg => new Promise((resolve,reject) => process.send(msg,err=>err?reject(err):resolve()));
const fault = process.argv.find(v=>v.startsWith('--fault='))?.split('=')[1];
const internal=process.argv.find(v=>v.startsWith('--internal-t64-worker='));
if(internal){
  const {token:requestToken,requested}=parseWorkerRequest(internal.slice('--internal-t64-worker='.length));
  let boots=0;
  const actual=runRows(()=>{boots++;return {stepWorld(){}};},(boot,seed)=>{const sim=boot();for(let n=0;n<36000;n++)sim.stepWorld(.05);return rowForSeed(seed);},()=>{},requested);
  await send(sealReceipt(requestToken,identity,actual,{actualBoots:boots}));process.exit(0);
}else if (fault) {
  if (fault === 'supervisor') {
    const job = launchWorker(self,['--fault=hang'],{timeoutMs:30000});
    await send({pid:job.pid});
    await job.done;
    process.exit(0);
  }
  if (fault === 'hang') { setInterval(()=>{},1000); }
  else if (fault === 'missing') process.exit(0);
  else if (fault === 'throw') throw new Error('fixture worker failure');
  else if (fault === 'nonzero') { await send(good()); process.exit(7); }
  else if (fault === 'duplicate') { await send(good()); await send(good()); process.exit(0); }
  else if (fault === 'signal') { process.kill(process.pid,'SIGTERM'); }
  else if (fault === 'malformed') { await send({payload:{}}); process.exit(0); }
  else if (fault === 'good') { await send(good()); process.exit(0); }
} else {
  let passed=0;
  const pass = name => { passed++; console.log('PASS '+name); };
  const rejects = (receipt, expectedToken=token, expectedIdentity=identity) => {
    assert.throws(()=>validateReceipt(receipt,expectedToken,expectedIdentity));
  };
  assert.deepEqual(validateReceipt(good(),token,identity),records);
  pass('sealed receipt accepts exact three full seeds');
  rejects({...good(),sha256:'tampered'}); pass('checksum mismatch rejects');
  rejects(good(),'wrong'); pass('wrong launch token rejects');
  rejects(good(),token,{...identity,htmlSha256:'stale'}); pass('stale HTML SHA rejects');
  rejects(good(),token,{...identity,goldenSha256:'stale'}); pass('stale challenge golden SHA rejects');
  rejects(good(),token,{...identity,primaryGoldenSha256:'stale'}); pass('stale primary golden SHA rejects');
  rejects(sealReceipt(token,identity,records.slice(1),metrics)); pass('missing seed rejects');
  rejects(sealReceipt(token,identity,[records[0],records[0],records[2]],metrics)); pass('duplicate seed rejects');
  rejects(sealReceipt(token,identity,[...records,{seed:99}],metrics)); pass('extra seed rejects');
  rejects(sealReceipt(token,identity,[{...records[0],ticks:35999},...records.slice(1)],metrics)); pass('shortened tick count rejects');
  rejects(sealReceipt(token,identity,[{...records[0],row:{...records[0].row,seed:3}},...records.slice(1)],metrics)); pass('row identity mismatch rejects');
  for(const [key,value] of [['dry',NaN],['cold',Infinity],['best',-.25],['toolTime',-1],['toolTime','none'],['food',null],['pop',.5]])
    rejects(sealReceipt(token,identity,[{...records[0],row:{...records[0].row,[key]:value}},...records.slice(1)],metrics));
  const partial={...records[0].row};delete partial.toolTime;
  rejects(sealReceipt(token,identity,[{...records[0],row:partial},...records.slice(1)],metrics));
  rejects(sealReceipt(token,identity,[{...records[0],wallMs:NaN},...records.slice(1)],metrics));
  pass('complete fractional/null failure accepted but invalid field/shape and timing rejected through IPC validation');
  rejects(sealReceipt(token,identity,records,{actualBoots:2})); pass('wrong boot count rejects');
  const exists=self, absent=self+'.missing-baseline';
  assert.equal(selectParallel(['--parallel-core'],exists,exists).enabled,true);
  assert.equal(selectParallel(['--parallel-core','--update-golden'],exists,exists).enabled,false);
  assert.equal(selectParallel(['--parallel-core','--update-challenge-golden'],exists,exists).enabled,false);
  assert.equal(selectParallel(['--parallel-core','--intents'],exists,exists).enabled,false);
  assert.equal(selectParallel(['--parallel-core','--serial-core'],exists,exists).enabled,false);
  assert.equal(selectParallel(['--parallel-core'],exists,absent).enabled,false);
  assert.equal(selectParallel([],exists,exists).enabled,true);
  assert.equal(selectParallel(['--serial-core'],exists,exists).enabled,false);
  assert.equal(selectParallel(['--parallel-core','--no-t64-cache'],exists,exists).enabled,true);
  pass('plain core runs T6.4 in parallel; serial and all golden update/specialized/missing modes stay serial');
  const fakeBoot=()=>({stepWorld(dt){ assert.equal(dt,.05); }});
  const fakeRun=(boot,seed)=>{const sim=boot();for(let n=0;n<36000;n++)sim.stepWorld(.05);return rowForSeed(seed);};
  const serial=runRows(fakeBoot,fakeRun);assert.equal(serial.reduce((n,r)=>n+r.ticks,0),108000);
  assert.deepEqual(serial.map(r=>r.row),records.map(r=>r.row));
  for(const corrupt of [r=>({...r,dry:-1}),r=>({...r,best:Infinity}),r=>({...r,toolTime:NaN}),r=>{delete r.food;return r;}])
    assert.throws(()=>runRows(fakeBoot,(boot,seed)=>corrupt(fakeRun(boot,seed))),/incomplete seed/);
  pass('serial full-tick fixture preserves failed evidence and rejects same malformed rows');
  assert.throws(()=>runRows(fakeBoot,(boot,seed)=>{boot().stepWorld(.05);return {seed};}));
  pass('actual tick wrapper rejects shortened synthetic campaign');
  // Same worker launch, request parser, counted execution and terminal receipt
  // as core. Only a cheap tick fixture replaces the economic simulation.
  const partialJob=startT64(self,identity,[3]),partialResult=await partialJob.done;
  assert.ok(partialResult.ok);const selected=validateReceipt(partialResult.receipt,partialJob.token,identity,partialJob.requested);
  assert.deepEqual(selected.map(r=>r.seed),[3]);assert.equal(selected[0].ticks,36000);assert.equal(partialResult.receipt.payload.metrics.actualBoots,1);
  assert.throws(()=>validateReceipt(partialResult.receipt,partialJob.token,identity));
  assert.throws(()=>validateReceipt(partialResult.receipt,partialJob.token,identity,[19]));
  for(const subset of [[],[3,11],[3,3],[99]])assert.throws(()=>startT64(self,identity,subset),/invalid requested/);
  assert.throws(()=>validateReceipt(sealReceipt(token,identity,[records[1]],{actualBoots:3}),token,identity,[3]));
  assert.throws(()=>validateReceipt(sealReceipt(token,identity,[{...records[1],ticks:35999}],{actualBoots:1}),token,identity,[3]));
  assert.throws(()=>assertInputIdentity(identity,{...identity,coreSha256:'changed'}));assert.doesNotThrow(()=>assertInputIdentity(identity,{...identity}));
  assert.throws(()=>parseWorkerRequest(token+':19,3'));
  pass('actual subset worker executes one boot/36000 ticks, complete full gate rejects partial and source drift');
  for(const variant of ['good','missing','throw','nonzero','duplicate','signal','malformed','hang']){
    const job=launchWorker(self,['--fault='+variant],{timeoutMs:variant==='hang'?500:10000});
    const terminal=await job.done;
    if(variant==='good') {
      assert.equal(terminal.ok,true);
      assert.deepEqual(validateReceipt(terminal.receipt,token,identity),records);
    } else if(variant==='malformed') {
      assert.equal(terminal.ok,true); rejects(terminal.receipt);
    } else assert.equal(terminal.ok,false);
    assert.throws(()=>process.kill(job.pid,0),{code:'ESRCH'});
    pass('real child '+variant+' terminal receipt and no leftover process');
  }
  // Parent termination kills and joins the live worker, not just its own exit.
  const supervisor=fork(self,['--fault=supervisor'],{stdio:['ignore','inherit','inherit','ipc']});
  const closed=once(supervisor,'close');
  const [{pid:workerPid}]=await once(supervisor,'message');
  supervisor.kill('SIGTERM');
  const [code]=await closed;
  assert.equal(code,143);
  assert.throws(()=>process.kill(workerPid,0),{code:'ESRCH'});
  pass('supervisor SIGTERM leaves no worker orphan');
  console.log('T64 WORKER CONTROLS: '+passed+'/'+passed+' passed');
}
