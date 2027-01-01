#!/usr/bin/env node
// Explicit conservative selection, real existing commands, and exact local receipts. No result is inferred from a plan.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const own=fileURLToPath(import.meta.url),root=path.dirname(path.dirname(own));
const manifestPath=path.join(root,'tools/test-matrix.json');
export const matrix=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const byId=new Map(matrix.groups.map(g=>[g.id,g]));
function git(args,cwd=root){const r=spawnSync('git',args,{cwd,encoding:'utf8',maxBuffer:16*1024*1024});if(r.status!==0)throw Error('git '+args.join(' ')+': '+(r.stderr||r.error));return r.stdout;}
const paths=x=>x.split('\0').filter(Boolean);
export function diffPaths(base='HEAD~1',cwd=root){
 const head=git(['rev-parse','HEAD'],cwd).trim(),resolved=git(['rev-parse','--verify',base+'^{commit}'],cwd).trim();
 // --no-renames deliberately preserves both old and new names; HEAD diff includes index+working tree.
 const files=[...new Set([...paths(git(['diff','--name-only','-z','--no-renames',resolved,head],cwd)),...paths(git(['diff','--name-only','-z','--no-renames','HEAD'],cwd)),...paths(git(['ls-files','--others','--exclude-standard','-z'],cwd))])].sort();
 return {head,base:resolved,tree:git(['rev-parse','HEAD^{tree}'],cwd).trim(),dirty:git(['status','--porcelain','-z'],cwd)!=='',files};
}
function validPath(p){return typeof p==='string'&&p.length>0&&!path.isAbsolute(p)&&!p.split('/').includes('..');}
export function select(files,mode='changed',m=matrix){
 const selected=new Set(),reasons={},unknown=[];const put=(ids,reason)=>{for(const id of ids){selected.add(id);(reasons[id]??=[]).push(reason);}};
 if(mode==='quick'||mode==='full'||mode==='release'){put(m[mode==='quick'?'quick':'full'],'explicit '+mode);if(mode==='release')put(m.release,'release-only actual long/browser gates');}
 else if(mode==='changed'){
  for(const p of files){if(!validPath(p)||(/^src\/[^/]+\.js$/.test(p)&&!m.knownTopLevelSource.includes(p))){unknown.push(String(p));continue;}
   const matches=m.rules.filter(r=>new RegExp(r.match).test(p));if(!matches.length){unknown.push(p);continue;}
   for(const r of matches){put(r.groups,p+': '+r.reason);if(r.scope==='full')put(m.full,p+': '+r.reason);}
  }
  if(unknown.length) {put(m.full,'unmapped/invalid paths: '+unknown.join(', '));put(['browser'],'unmapped path may impact browser');}
 }else throw Error('unknown mode '+mode);
 for(const id of selected)if(!m.groups.some(g=>g.id===id))throw Error('unknown group '+id);
 return {selected:m.groups.filter(g=>selected.has(g.id)).map(g=>({...g,reasons:reasons[g.id]})),skipped:m.groups.filter(g=>!selected.has(g.id)).map(g=>({id:g.id,reason:'not selected; no new pass claim'})),unknown};
}
// Coarse but deliberate content closure: the runtime is one concatenated JS scope;
// all tracked/unignored tests, experiments, tools and non-prose inputs can affect it.
// A source-related change cannot reuse a receipt merely because the semantic selector omits a suite.
function bytesHash(p,cwd=root){const full=path.join(cwd,p);return fs.existsSync(full)&&fs.statSync(full).isFile()?sha(fs.readFileSync(full)):'MISSING';}
export function dependencies(cwd=root){
 const all=paths(git(['ls-files','-c','-o','--exclude-standard','-z'],cwd));
 const include=p=>!(/^(docs\/|README\.md$|REPORT\.md$|AGENTS\.md$|tests\/shots\/)/.test(p));
 return Object.fromEntries([...new Set([...all.filter(include),'frosthold-threejs.html'])].sort().map(p=>[p,bytesHash(p,cwd)]));
}
function runtime(){return {node:process.version,platform:process.platform,arch:process.arch,os:os.release(),exec:process.execPath,env:sha(JSON.stringify(['NODE_OPTIONS','TZ','LANG','LC_ALL','CI'].map(k=>[k,process.env[k]??null])))};}
export function fingerprint(group,inputs,context=runtime()){return sha(JSON.stringify({schema:1,group:{id:group.id,commands:group.commands,coverage:group.coverage},inputs,context}));}
export function resultOK(argv,status,output){
 if(status!==0||typeof output!=='string'||!output.trim()||/^\s*(?:FAIL|SKIP|ERROR)(?:\s|:)/m.test(output))return false;
 if(argv.includes('--longrun')){const m=output.match(/^LONGRUN-SUMMARY (.+)$/m);if(!m)return false;try{const r=JSON.parse(m[1]);return r.map(x=>x.years).join(',')==='1,5,10'&&r.every(x=>x.freeClean&&x.chalClean&&x.diffs===0&&x.loadDiffs===0&&x.final.pop>0);}catch{return false;}}
 if(argv.includes('tests/core.mjs')&&argv.includes('--parallel-core')){const m=output.match(/CORE SUMMARY: (\d+)\/(\d+) passed/);return !!m&&Number(m[1])>0&&m[1]===m[2];}
 if(argv.includes('tests/audit.py')){const m=output.match(/SUMMARY: (\d+)\/(\d+) passed; (\d+) failed/);return !!m&&Number(m[1])>0&&m[1]===m[2]&&m[3]==='0';}
 if(argv.includes('tests/check_align.py'))return /ALIGN SUMMARY: [1-9]\d* ok, 0 bad, pageerrors: \[\]/.test(output);
 if(argv.includes('experiments/zero-start-bootstrap.mjs')){const m=output.match(/^ZERO_START (.+)$/m);try{return !!m&&JSON.parse(m[1]).success===true;}catch{return false;}}
 if(argv.includes('tests/heating-fuel.mjs'))return /^HEATING-FUEL-CONTRACTS 5\/5 \(synthetic, 0 simulated seconds\)$/m.test(output)&&[1,2,3,4,5].every(n=>new RegExp('^PASS H'+n+' ', 'm').test(output));
 if(argv.includes('tests/gather-speed.mjs'))return /^GATHER-SPEED-CONTRACTS 11\/11$/m.test(output)&&[0,1,2].every(n=>new RegExp('^PASS GS1/'+n+'$', 'm').test(output))&&[2,3,4,5,6,7,8,9].every(n=>new RegExp('^PASS GS'+n+' ', 'm').test(output));
 if(argv.includes('tests/lumber-speed.mjs'))return /^LUMBER-SPEED-CONTRACTS 12\/12$/m.test(output)&&['oak','pine'].every(sp=>[0,1,2].every(n=>new RegExp('^PASS LS1 '+sp+' tools='+n+'$', 'm').test(output))&&[0,2].every(n=>new RegExp('^PASS LS4 planting '+sp+' tools='+n+'$', 'm').test(output)))&&[2,3].every(n=>new RegExp('^PASS LS'+n+' ', 'm').test(output));
 if(argv.includes('tests/mine-speed.mjs'))return /^MINE-SPEED-CONTRACTS 10\/10$/m.test(output)&&[2,3,4,5,6,7,8].every(n=>new RegExp('^PASS MS'+n+' ', 'm').test(output))&&[0,1,2].every(n=>new RegExp('^PASS MS1 constant stock '+n+' ', 'm').test(output));
 if(argv.includes('tests/woodcutter-speed.mjs'))return /^WOODCUTTER-SPEED-CONTRACTS 10\/10$/m.test(output)&&[2,3,4,5,6,7,8].every(n=>new RegExp('^PASS WS'+n+' ', 'm').test(output))&&[0,1,2].every(n=>new RegExp('^PASS WS1 constant stock '+n+' ', 'm').test(output));
 if(argv.includes('tests/tool-coverage.mjs'))return /^TOOL-COVERAGE-CONTRACTS 7\/7 \(short fixtures\)$/m.test(output)&&[1,2,3,4,5,6,7].every(n=>new RegExp('^PASS C'+n+' ', 'm').test(output));
 if(argv.includes('tests/economy-ledger-snapshot.mjs'))return /^ECONOMY-LEDGER-SNAPSHOT 3\/3$/m.test(output)&&[1,2,3].every(n=>new RegExp('^PASS EL'+n+' ', 'm').test(output));
 if(argv.includes('tests/work-progress.mjs'))return /^WORK-PROGRESS-CONTRACTS 8\/8$/m.test(output)&&[1,2,3,4,5,6,7].every(n=>new RegExp('^PASS WP'+n+' ', 'm').test(output));
 // Existing self-validating Node/Python programs retain their exit-code assertions.
 // Positive nonempty output rejects no-op commands; explicit FAIL/SKIP/ERROR above cannot be cached.
 return /(?:\bPASS\b|\bpassed\b|\bOK\b|\bRan [1-9]\d* tests?\b)/i.test(output);
}
export function reusable(receipt,group,key,readLog){
 if(!receipt||receipt.schema!==1||receipt.status!=='passed'||receipt.fingerprint!==key||receipt.group!==group.id||group.external||group.noReuse||!Array.isArray(receipt.results)||receipt.results.length!==group.commands.length||receipt.inputAfter!==key||typeof receipt.origin?.head!=='string'||!receipt.inputs||!receipt.context||!Number.isFinite(receipt.elapsedMs)||!Number.isFinite(Date.parse(receipt.ended)))return false;
 try{if(fingerprint(group,receipt.inputs,receipt.context)!==key)return false;return receipt.results.every((r,i)=>JSON.stringify(r.argv)===JSON.stringify(group.commands[i])&&r.status===0&&r.passed===true&&sha(readLog(r.log))===r.logSha256&&resultOK(r.argv,r.status,readLog(r.log)));}catch{return false;}
}
function execute(argv,cwd=root){const started=performance.now(),child=spawnSync(argv[0],argv.slice(1),{cwd,encoding:'utf8',maxBuffer:40*1024*1024});const output=(child.stdout||'')+'\n'+(child.stderr||'')+(child.error?'\n'+String(child.error):'');return {status:child.status??1,elapsedMs:Math.round(performance.now()-started),output};}
export function readBaseline(receipts){try{const v=fs.readFileSync(path.join(receipts,'integrated-base'),'utf8').trim();return /^[0-9a-f]{40}$/.test(v)?v:null;}catch{return null;}}
export function writeBaseline(receipts,head,dirty,passed){if(dirty||!passed||!/^[0-9a-f]{40}$/.test(String(head||'')))return false;fs.mkdirSync(receipts,{recursive:true});fs.writeFileSync(path.join(receipts,'integrated-base'),head+'\n');return true;}
function options(argv){const mode=argv.shift()||'changed';const o={mode,base:'HEAD~1',plan:false,reuse:false,recordBase:false,receipts:path.join(root,'.test-receipts')};for(const a of argv){if(a==='--plan')o.plan=true;else if(a==='--reuse')o.reuse=true;else if(a==='--record-base')o.recordBase=true;else if(a.startsWith('--base='))o.base=a.slice(7);else if(a.startsWith('--receipts='))o.receipts=path.resolve(a.slice(11));else throw Error('unknown argument '+a);}if(o.base==='last-verified'){const saved=readBaseline(o.receipts);if(saved)o.base=saved;else{o.base='HEAD~1';o.baseFallback='no .test-receipts/integrated-base; falling back to HEAD~1; pass --base=<commit> or run once with --record-base';}}return o;}
export function main(argv=process.argv.slice(2)){
 const o=options([...argv]);let diff;try{diff=diffPaths(o.base);}catch(e){diff={base:o.base,head:null,tree:null,dirty:true,files:['<unresolved-git-diff>'],error:String(e.message)};}
 const selection=select(diff.files,o.mode),plan={schema:1,mode:o.mode,...diff,estimatedSeconds:selection.selected.reduce((n,g)=>n+g.seconds,0),estimateNote:'Planning estimates, not current measurements. Source is a shared JS scope; full/release still required before release.',reusePolicy:o.reuse&&['changed','quick'].includes(o.mode)?'exact local success receipts after build; external suites always run':'execute selected groups, no reuse',...(o.baseFallback?{baseFallback:o.baseFallback}:{}),...selection};
 if(o.plan){console.log(JSON.stringify(plan,null,2));return 0;}
 if(!selection.selected.length){console.log(JSON.stringify({...plan,status:'nothing-selected',results:[]},null,2));return 0;}
 const created=execute(['node','build.mjs']);if(created.status!==0){console.error(created.output);return 1;}
 fs.mkdirSync(o.receipts,{recursive:true});const inputs=dependencies(),context=runtime();let failed=0;const summary=[];
 for(const group of selection.selected){
  const key=fingerprint(group,inputs,context),file=path.join(o.receipts,group.id+'-'+key+'.json');let prior=null;try{prior=JSON.parse(fs.readFileSync(file,'utf8'));}catch{}
  const readLog=f=>{if(typeof f!=='string'||path.basename(f)!==f)throw Error('invalid log name');return fs.readFileSync(path.join(o.receipts,f),'utf8');};
  if(o.reuse&&['changed','quick'].includes(o.mode)&&reusable(prior,group,key,readLog)){summary.push({id:group.id,status:'reused',originalHead:prior.origin.head,originalEnded:prior.ended,originalElapsedMs:prior.elapsedMs,fingerprint:key,receipt:file});console.log('REUSED',group.id,prior.origin.head,prior.elapsedMs+'ms original');continue;}
  const started=new Date().toISOString(),results=[];console.log('RUN',group.id,group.seconds+'s estimate');
  for(let i=0;i<group.commands.length;i++){const argv=group.commands[i],r=execute(argv),passed=resultOK(argv,r.status,r.output),log=group.id+'-'+key+'-'+Date.now()+'-'+i+'.log';fs.writeFileSync(path.join(o.receipts,log),r.output);results.push({argv,status:r.status,elapsedMs:r.elapsedMs,passed,log,logSha256:sha(r.output)});console.log(passed?'PASS':'FAIL',group.id,argv.join(' '),r.elapsedMs+'ms');if(!passed){console.error(r.output.slice(-5000));}}
  const after=fingerprint(group,dependencies(),context),ok=results.every(r=>r.passed)&&after===key,record={schema:1,group:group.id,status:ok?'passed':'failed',fingerprint:key,inputAfter:after,coverage:group.coverage,origin:diff,context,inputs,started,ended:new Date().toISOString(),elapsedMs:results.reduce((n,r)=>n+r.elapsedMs,0),results};
  // A newer failure at the same fingerprint invalidates any older successful receipt.
  const serialized=JSON.stringify(record,null,2)+'\n',temporary=file+'.tmp';fs.writeFileSync(temporary,serialized);fs.renameSync(temporary,file);
  if(!ok){failed++;fs.writeFileSync(path.join(o.receipts,group.id+'-'+key+'-failed-'+Date.now()+'.json'),serialized);}
  summary.push({id:group.id,status:record.status,elapsedMs:record.elapsedMs,originHead:diff.head,fingerprint:key,results});
 }
 const recordedBase=o.recordBase?writeBaseline(o.receipts,diff.head,diff.dirty,failed===0):null;const baseRecord=o.recordBase?{recordedBase,skippedReason:diff.dirty?'dirty working tree':failed?'tests failed':null}:undefined;console.log('TEST PLAN RESULT',JSON.stringify({mode:o.mode,head:diff.head,base:diff.base,selected:summary,skipped:selection.skipped,failed,buildMs:created.elapsedMs,...(baseRecord?{baseRecord}:{})},null,2));return failed?1:0;
}
if(process.argv[1]&&path.resolve(process.argv[1])===own){try{process.exitCode=main();}catch(e){console.error(e);process.exitCode=1;}}
