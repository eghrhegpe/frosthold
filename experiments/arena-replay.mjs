// Trusted offline verifier. There is deliberately NO player JSONL op for this.
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {Arena, arenaSourceMetadata, canonical, sha} from './arena.mjs';

const equal=(a,b)=>canonical(a)===canonical(b);
function assertEqual(a,b,where){if(!equal(a,b))throw Error(where+' mismatch');}
function require(ok,where){if(!ok)throw Error(where);}
function readWire(w){
  require(w&&(w.encoding==='utf8'||w.encoding==='base64')&&typeof w.text==='string','bad wire encoding');
  const b=Buffer.from(w.text,w.encoding);
  require(w.encoding==='utf8'||b.toString('base64')===w.text,'noncanonical base64');
  require(b.length===w.bytes&&sha(b)===w.sha256,'wire byte count/SHA mismatch');
  return b;
}
export function validateArenaLedger(doc,{source=true}={}){
  require(doc?.format==='frosthold-arena-v2'&&doc.ledgerVersion===2&&doc.protocol===1,'requires v2 exact-wire ledger, not historical compact evidence');
  require(Array.isArray(doc.requests)&&doc.requests.length>0&&doc.final&&doc.trustedCheckpoint?.initial&&doc.trustedCheckpoint?.final,'complete terminal ledger required');
  require(doc.requests.at(-1).request?.op==='finish','finish must be last request');
  if(source){
    const now=arenaSourceMetadata();
    for(const k of ['srcTree','builtHtmlSha256','runnerSha256','dependencies','node'])assertEqual(doc.source?.[k],now[k],'source '+k);
  }
  let inputBytes=0,outputBytes=0,attempts=0,accepted=0;
  for(let i=0;i<doc.requests.length;i++){
    const e=doc.requests[i];
    try{
      require(e.seq===i+1,'sequence mismatch');
      const q=readWire(e.requestWire),r=readWire(e.responseWire);
      inputBytes+=q.length;outputBytes+=r.length;
      let parsed=null,error=null;
      const qtext=q.toString('utf8');
      if(!Buffer.from(qtext).equals(q))error='badUTF8';
      else try{parsed=JSON.parse(qtext);}catch{error='badJSON';}
      assertEqual(e.transportError??null,error,'transport error');
      assertEqual(e.request,parsed,'parsed request/wire');
      require(r.at(-1)===10&&Buffer.from(r.toString('utf8')).equals(r),'response must be one UTF-8 LF frame');
      assertEqual(e.response,JSON.parse(r.toString('utf8')),'parsed response/wire');
      require(Number.isSafeInteger(e.attemptCount)&&e.attemptCount>=attempts&&Number.isSafeInteger(e.acceptedCount)&&e.acceptedCount>=accepted&&e.acceptedCount<=e.attemptCount,'action count order');
      attempts=e.attemptCount;accepted=e.acceptedCount;
      require(e.stateSha256===null||(/^[a-f0-9]{64}$/.test(e.stateSha256)&&/^[a-f0-9]{64}$/.test(e.simulationSha256)),'state hash missing');
    }catch(error){throw Error('seq '+(i+1)+': '+error.message);}
  }
  require(inputBytes===doc.metrics.requestBytes&&outputBytes===doc.metrics.responseBytes,'aggregate wire bytes mismatch');
  require(attempts===doc.attempts.length&&accepted===doc.acceptedActions.length,'action ledger count mismatch');
  require(sha(doc.trustedCheckpoint.initial)===doc.final.verification.initialSha256&&sha(doc.trustedCheckpoint.final)===doc.final.verification.finalSha256,'trusted checkpoint hash mismatch');
  assertEqual(doc.requests.at(-1).stateSha256,doc.final.verification.finalSha256,'terminal state hash');
  return {ok:true,rows:doc.requests.length,inputBytes,outputBytes,sourceHead:doc.source.head};
}
// Only wall/engine measurement fields are non-deterministic at finish. They
// remain in the original wire and its hash, but are not simulation responses.
function stableResponse(r,op){
  const x=JSON.parse(JSON.stringify(r));
  if(op==='finish'&&x.metrics){delete x.metrics.wallSeconds;delete x.metrics.engineMs;}
  return x;
}
function firstDifference(a,b,path='$'){
  if(equal(a,b))return null;
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return {path,expected:a,actual:b};
  for(const k of [...new Set([...Object.keys(a),...Object.keys(b)])]){
    if(!Object.hasOwn(a,k)||!Object.hasOwn(b,k))return {path:path+'.'+k,expected:a[k],actual:b[k]};
    const d=firstDifference(a[k],b[k],path+'.'+k);if(d)return d;
  }
  return {path,expected:a,actual:b};
}
export function replayArenaLedger(doc){
  try{validateArenaLedger(doc);}catch(error){return {ok:false,phase:'validate',error:error.message};}
  // Fresh true world then trusted restore of the ACTUAL terminal ledger root.
  // No user-supplied root is permitted at the live JSONL entry point.
  const a=new Arena({viewMode:doc.observationMode,trustedInitialCheckpoint:doc.trustedCheckpoint.initial});
  let wireMatches=0;
  for(const e of doc.requests){
    const actual=a.acceptWire(readWire(e.requestWire)),row=a.entries.at(-1);
    const difference=firstDifference(stableResponse(e.response,e.request?.op),stableResponse(actual,e.request?.op));
    if(difference)return {ok:false,phase:'response',seq:e.seq,difference};
    if(e.stateSha256!==row.stateSha256||e.simulationSha256!==row.simulationSha256||e.attemptCount!==row.attemptCount||e.acceptedCount!==row.acceptedCount)
      return {ok:false,phase:'checkpoint',seq:e.seq,expected:e.stateSha256,actual:row.stateSha256};
    if(e.responseWire.sha256===row.responseWire.sha256)wireMatches++;
  }
  const receiptDifference=firstDifference(doc.attempts,a.attempts);
  if(receiptDifference)return {ok:false,phase:'receipt',difference:receiptDifference};
  const actionDifference=firstDifference(doc.acceptedActions,a.actions);
  if(actionDifference)return {ok:false,phase:'actions',difference:actionDifference};
  const final=a.snapshot.compare(doc.trustedCheckpoint.final,a.snapshot.capture());
  return {ok:final.equal&&a.final.verification.ok,rows:doc.requests.length,wireMatches,requestCheckpoints:doc.requests.filter(e=>e.stateSha256!==null).length,
    final,finalSha256:a.final.verification.finalSha256,sourceTree:doc.source.srcTree,
    note:'Original wire is exact; terminal timing values may legitimately vary. Same initial root, actual actions and receipts, and all non-timing public response fields reproduced; no model decisions rerun.'};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const file=process.argv.find(a=>a.startsWith('--ledger='))?.slice(9);
  if(!file){console.error('usage: node experiments/arena-replay.mjs --ledger=/path/terminal-ledger.json');process.exitCode=2;}
  else{const raw=fs.readFileSync(file),body=file.endsWith('.gz')?gunzipSync(raw):raw;const result=replayArenaLedger(JSON.parse(body.toString('utf8')));console.log(JSON.stringify(result,null,2));if(!result.ok)process.exitCode=1;}
}
