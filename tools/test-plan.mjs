#!/usr/bin/env node
// Explicit conservative selection, real existing commands, shared content-addressed receipts and
// time-weighted efficiency diagnostics. No result is inferred from a plan.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {economyReceiptOK} from '../tests/economy-receipt-contract.mjs';
import {acquireFileLock,atomicWriteFile,cpuBudgetInfo,gitCommonDir as sharedGitCommonDir,sha256,sharedCacheRoot} from './shared-cache.mjs';
const cpuExec=path.join(path.dirname(fileURLToPath(import.meta.url)),'cpu-budget-exec.mjs');
const own=fileURLToPath(import.meta.url),root=path.dirname(path.dirname(own));
const manifestPath=path.join(root,'tools/test-matrix.json');
export const matrix=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
const sha=sha256;
function git(args,cwd=root){const r=spawnSync('git',args,{cwd,encoding:'utf8',maxBuffer:16*1024*1024});if(r.status!==0)throw Error('git '+args.join(' ')+': '+(r.stderr||r.error));return r.stdout;}
const paths=x=>x.split('\0').filter(Boolean);
export function diffPaths(base='HEAD~1',cwd=root){
 const head=git(['rev-parse','HEAD'],cwd).trim(),resolved=git(['rev-parse','--verify',base+'^{commit}'],cwd).trim();
 let branch=null;try{branch=git(['symbolic-ref','--short','HEAD'],cwd).trim();}catch{}
 // --no-renames deliberately preserves both old and new names; HEAD diff includes index+working tree.
 const files=[...new Set([...paths(git(['diff','--name-only','-z','--no-renames',resolved,head],cwd)),...paths(git(['diff','--name-only','-z','--no-renames','HEAD'],cwd)),...paths(git(['ls-files','--others','--exclude-standard','-z'],cwd))])].sort();
 return {head,base:resolved,tree:git(['rev-parse','HEAD^{tree}'],cwd).trim(),branch,dirty:git(['status','--porcelain','-z'],cwd)!=='',files};
}
// Only fold plain external audit commands running the very same HTML. The
// runner must attest each folded scenario in this invocation; no cached pass.
const fullAudit=['python3','tests/audit.py','frosthold-threejs.html'];
const auditScenario=/^s[1-9]\d*$/;
const requiredAuditPrefix='--require-scenarios=';
function plainAuditGroup(g){
 return g?.external===true&&g.commands?.length===1&&Object.keys(g).every(k=>['id','external','commands','coverage','seconds'].includes(k))&&Object.keys(g.coverage||{}).every(k=>k==='mode')&&fullAudit.every((v,i)=>g.commands[0]?.[i]===v);
}
function validPath(p){return typeof p==='string'&&p.length>0&&!path.isAbsolute(p)&&!p.split('/').includes('..');}
export function select(files,mode='changed',m=matrix){
 const selected=new Set(),reasons={},unknown=[],deferredReasons={};let conservative=false;
 const put=(ids,reason)=>{for(const id of ids){selected.add(id);(reasons[id]??=[]).push(reason);}};
 if(mode==='quick'||mode==='full'||mode==='release'){put(m[mode==='quick'?'quick':'full'],'explicit '+mode);if(mode==='release')put(m.release,'release-only actual long/browser gates');}
 else if(mode==='changed'){
  for(const p of files){if(!validPath(p)||(/^src\/[^/]+\.js$/.test(p)&&!m.knownTopLevelSource.includes(p))){unknown.push(String(p));continue;}
   const matches=m.rules.filter(r=>new RegExp(r.match).test(p));
   if(!matches.length){
    // Explicit impact rules take precedence. A direct registered suite entry
    // owns its script without requiring a second regex for that path.
    const owners=/^tests\/.+\.(?:mjs|js|py)$/.test(p)?m.groups.filter(g=>(m.quick.includes(g.id)||m.full.includes(g.id))&&
     g.commands?.some(([exe,entry])=>entry===p&&['node','python3'].includes(exe))):[];
    if(owners.length)put(owners.map(g=>g.id),p+': registered test entry point');
    else unknown.push(p);
    continue;
   }
   for(const r of matches){put(r.groups,p+': '+r.reason);if(r.scope==='full')put(m.full,p+': '+r.reason);if(r.conservative)conservative=true;}
  }
  if(unknown.length) {put(m.full,'unmapped/invalid paths: '+unknown.join(', '));put(['browser'],'unmapped path may impact browser');}
 }else throw Error('unknown mode '+mode);
 // economy-full is the EC3 long supplement, not a second run of the short transactions.
 if(selected.has('economy-full')&&!selected.has('economy-quick'))put(['economy-quick'],'required short partition for economy-full');
 for(const id of selected)if(!m.groups.some(g=>g.id===id))throw Error('unknown group '+id);
 // A shared test helper can affect an expensive consumer even when ordinary
 // changed mode selects a short consumer. Report the affected formal gate as
 // pending, never passed/reused. Full/release still execute their actual suites.
 for(const p of files)if(validPath(p))for(const r of m.rules.filter(r=>new RegExp(r.match).test(p))){
  for(const id of r.deferGroups||[]){
   if(!m.groups.some(g=>g.id===id)||(!m.full.includes(id)&&!(m.release||[]).includes(id)))throw Error('deferred group has no formal gate '+id);
   if(!selected.has(id))(deferredReasons[id]??=[]).push(p+': '+r.reason);
  }
 }
 // Only a full browser audit already required by this exact plan can
 // absorb narrower groups. Differently configured groups remain independent.
 const covered={},requiredScenarios=new Set();
 const all=m.groups.find(g=>g.id==='browser');
 if(selected.has('browser')&&plainAuditGroup(all)&&all.commands[0].length===fullAudit.length){
  for(const g of m.groups){
   if(!selected.has(g.id)||!g.id.startsWith('browser-')||!plainAuditGroup(g))continue;
   const names=g.commands[0].slice(fullAudit.length);
   if(!names.length||new Set(names).size!==names.length||!names.every(n=>typeof n==='string'&&auditScenario.test(n)&&!requiredScenarios.has(n)))continue;
   for(const n of names)requiredScenarios.add(n);
   covered[g.id]={id:g.id,coveredBy:'browser',scenarios:names,reasons:reasons[g.id],reason:'scheduled in the same full browser audit; no independent pass claim'};
   selected.delete(g.id);
  }
 }
 const required=[...requiredScenarios];
 const deferred=m.groups.filter(g=>deferredReasons[g.id]).map(g=>({id:g.id,status:'pending-formal-gate',requiredMode:m.full.includes(g.id)?'full':'release',estimatedSeconds:g.seconds,reasons:deferredReasons[g.id]}));
 const pending=new Map(deferred.map(g=>[g.id,g]));
 return {selected:m.groups.filter(g=>selected.has(g.id)).map(g=>({...g,...(g.id==='browser'&&required.length?{commands:[[...fullAudit,requiredAuditPrefix+required.join(',')]],covers:Object.keys(covered)}:{}),reasons:reasons[g.id]})),skipped:m.groups.filter(g=>!selected.has(g.id)).map(g=>pending.has(g.id)?{...pending.get(g.id),reason:'affected; pending formal gate; no new pass claim'}:covered[g.id]||{id:g.id,reason:'not selected; no new pass claim'}),deferred,unknown,conservative};
}
function globRegex(pattern){const esc=pattern.replace(/[.+^${}()|[\]\\]/g,'\\$&').replace(/\*\*/g,'§§').replace(/\*/g,'[^/]*').replace(/§§/g,'.*').replace(/\?/g,'[^/]');return new RegExp('^'+esc+'$');}
export function createHasher(cwd=root){
 const cache=new Map();let reads=0,rehashes=0;
 return {
  hash(p){
   const full=path.join(cwd,p);let st;
   try{st=fs.statSync(full,{bigint:true});}catch{return 'MISSING';}
   if(!st.isFile())return 'MISSING';
   const stamp=`${st.size.toString()}:${st.mtimeNs.toString()}:${st.ctimeNs.toString()}`;
   const prev=cache.get(p);if(prev&&prev.stamp===stamp)return prev.hash;
   if(prev)rehashes++;
   const h=sha(fs.readFileSync(full));reads++;cache.set(p,{stamp,hash:h});return h;
  },
  stats(){return {files:cache.size,reads,rehashes};}
 };
}
// Analysis notes/screenshots and IDE-pasted chat images are never read by runtime tests; keeping them in the
// closure made every `_analysis` edit or new screenshot invalidate all 20 unscoped quick groups.
function includeRuntime(p){return !(/^(docs\/|_analysis\/|\.qoder-input-images\/|README\.md$|REPORT\.md$|AGENTS\.md$|tests\/shots\/)/.test(p));}
// Full runtime closure: the game is one concatenated JS scope, so any tracked/unignored test, experiment,
// tool or non-doc input can affect runtime suites. Pure selector/worker/python contracts override this
// with an explicit cacheInputs scope in tools/test-matrix.json.
export function dependencies(cwd=root,hasher=createHasher(cwd)){
 const all=paths(git(['ls-files','-c','-o','--exclude-standard','-z'],cwd));
 const files=[...new Set([...all.filter(includeRuntime),'frosthold-threejs.html'])].sort();
 return Object.fromEntries(files.map(p=>[p,hasher.hash(p)]));
}
export function resolveScopeFiles(patterns,cwd=root){
 const all=paths(git(['ls-files','-c','-o','--exclude-standard','-z'],cwd));const files=new Set();
 for(const pat of patterns){
  if(!/[*?]/.test(pat)){files.add(pat);continue;}
  const re=globRegex(pat);for(const p of all)if(re.test(p))files.add(p);
 }
 return [...files].sort();
}
export function dependenciesForGroup(group,cwd=root,hasher=createHasher(cwd)){
 if(group&&Array.isArray(group.cacheInputs)){
  const files=resolveScopeFiles(group.cacheInputs,cwd);
  return Object.fromEntries(files.map(p=>[p,hasher.hash(p)]));
 }
 return dependencies(cwd,hasher);
}
function pythonVersion(){try{const r=spawnSync('python3',['--version'],{encoding:'utf8',timeout:2000});return (r.stdout||r.stderr||'').trim()||null;}catch{return null;}}
export function runtime(){return {node:process.version,platform:process.platform,arch:process.arch,os:os.release(),exec:process.execPath,python:pythonVersion(),env:sha(JSON.stringify(['NODE_OPTIONS','TZ','LANG','LC_ALL','CI'].map(k=>[k,process.env[k]??null])))};}
export function fingerprint(group,inputs,context=runtime()){
 const scope=Array.isArray(group.cacheInputs)?{cacheInputs:group.cacheInputs}:{};
 return sha(JSON.stringify({schema:1,group:{id:group.id,commands:group.commands,coverage:group.coverage,...scope},inputs,context}));
}
export function resultOK(argv,status,output){
 if(status!==0||typeof output!=='string'||!output.trim()||/^\s*(?:FAIL|SKIP|ERROR)(?:\s|:)/m.test(output))return false;
 if(argv.includes('--longrun')){const m=output.match(/^LONGRUN-SUMMARY (.+)$/m);if(!m)return false;try{const r=JSON.parse(m[1]);return r.map(x=>x.years).join(',')==='1,5,10'&&r.every(x=>x.freeClean&&x.chalClean&&x.diffs===0&&x.loadDiffs===0&&x.final.pop>0);}catch{return false;}}
 if(argv.includes('tests/core.mjs')&&argv.includes('--parallel-core')){const m=output.match(/CORE SUMMARY: (\d+)\/(\d+) passed/);return !!m&&Number(m[1])>0&&m[1]===m[2];}
 if(argv.includes('tests/audit.py')){
  const m=output.match(/SUMMARY: (\d+)\/(\d+) passed; (\d+) failed/);
  if(!m||Number(m[1])<=0||m[1]!==m[2]||m[3]!=='0')return false;
  const requirements=argv.filter(a=>a.startsWith(requiredAuditPrefix));
  if(!requirements.length)return true;
  const rows=[...output.matchAll(/^AUDIT REQUIRED (.+)$/gm)];
  if(requirements.length!==1||rows.length!==1)return false;
  const names=requirements[0].slice(requiredAuditPrefix.length).split(',');
  if(!names.every(n=>auditScenario.test(n))||new Set(names).size!==names.length)return false;
  try{return JSON.stringify(JSON.parse(rows[0][1]))===JSON.stringify(names);}catch{return false;}
 }
 if(argv.includes('tests/check_align.py'))return /ALIGN SUMMARY: [1-9]\d* ok, 0 bad, pageerrors: \[\]/.test(output);
 if(argv.includes('experiments/f3-production-parity.mjs')){
  try{const r=JSON.parse(output);return r.schema==='frosthold-f3-production-parity-v1'&&r.pass===true&&r.results.exactParityWithCalibratedF3===true&&r.results.deterministic===true&&r.results.legacy36.reloadedOriginalGridAndTrees===true&&r.results.default22.legacy22===true;}catch{return false;}
 }
 if(argv.includes('experiments/zero-start-bootstrap.mjs')){const m=output.match(/^ZERO_START (.+)$/m);try{return !!m&&JSON.parse(m[1]).success===true;}catch{return false;}}
 if(argv.includes('tests/f4-mineral-oracle.mjs')||argv.includes('tests/f4-terrain-integration.mjs')){
  const mineral=argv.includes('tests/f4-mineral-oracle.mjs');
  const labels=mineral?['F4 geology mine','F4 geology stonePit','legacy geology 1','legacy geology 2']:Array.from({length:10},(_,i)=>'F4.T'+(i+1));
  const title=mineral?'F4 MINERAL ORACLE SUMMARY:':'F4 INTEGRATION SUMMARY:';
  const lines=output.trimEnd().split(/\r?\n/),rows=lines.filter(l=>l.startsWith('PASS '));
  return lines.at(-1)===title+' '+labels.length+'/'+labels.length+' passed'&&lines.filter(l=>l.startsWith(title)).length===1&&rows.length===labels.length&&rows.every((l,i)=>l.startsWith('PASS '+labels[i]+' '));
 }
 if(argv.includes('tests/economy-conservation.mjs'))return economyReceiptOK(argv,output);
 if(argv.includes('tests/save-reliability.mjs')){
  const lines=output.trimEnd().split(/\r?\n/), rows=lines.filter(l=>/^PASS(?:\s|:)/.test(l));
  const expected=[
   "PASS SR1 normal native state roundtrip preserves world ID/seed/RNG/resources/challenge and schedules autosave",
   "PASS SR2 native roster survives temporarily reduced housing on cold and in-process reads",
   "PASS SR3 a smaller native roster is restored exactly without issuing old-runtime stock refunds",
   "PASS SR4 explicit empty native roster is not replaced with five starter villagers",
   "PASS SR5 uncorroborated legacy scalar count stays capped and absent count defaults to five",
   "PASS SR6 impossible scalar and contradictory native roster fail closed before allocation",
   "PASS SR7 storage write throws: explicit false; old bytes untouched; retry succeeds only on real write",
   "PASS SR8 invalid save preserved malformed JSON",
   "PASS SR9 invalid save preserved JSON null",
   "PASS SR10 invalid save preserved JSON array",
   "PASS SR11 invalid save preserved empty object",
   "PASS SR12 invalid save preserved invalid map width",
   "PASS SR13 invalid save preserved invalid tree identity",
   "PASS SR14 getItem SecurityError does not select fallback or create new save",
   "PASS SR15 late p2.onLoad fault after real state restoration invokes rollback, rejects in-load save and blocks failed boot; reload recovers",
   "PASS SR16 persistent late hook failure also prevents all writes when rollback itself fails",
   "PASS SR17 failed runtime load leaves original target bytes and inhibits already-installed autosave until actual successful load",
   "PASS SR18 direct new=1 with existing world stays blocked and never deletes; deliberately cleared boot works",
   "PASS SR19 explicit newWorld removes slot only on successful storage delete",
   "PASS SR20 newWorld from a challenge-attached world opens a free-mode world (no first30 in boot query)",
   "PASS SR21 legacy slot only selected if unified key absent; malformed unified never falls back"
  ];
  return lines.at(-1)==='SAVE RELIABILITY SUMMARY: 21/21 passed'&&lines.filter(l=>l.startsWith('SAVE RELIABILITY SUMMARY:')).length===1&&rows.length===expected.length&&rows.every((row,i)=>row===expected[i]);
 }
 if(argv.includes('tests/game-api-ai-contracts.mjs')){
  const expected=Array.from({length:11},(_,i)=>i+1).join(',');
  const rows=[...output.matchAll(/^PASS AC(\d+) /gm)].map(m=>Number(m[1])).sort((a,b)=>a-b);
  return [...output.matchAll(/^AI CONTRACT TESTS 11\/11 passed$/gm)].length===1&&rows.join(',')===expected;
 }
 if(argv.includes('tests/house-upgrade.mjs')){
  const rows=[...output.matchAll(/^PASS FRH(\d+) /gm)].map(m=>Number(m[1])).sort((a,b)=>a-b);
  const expected=Array.from({length:22},(_,i)=>i+1).join(',');
  return rows.join(',')===expected&&[...output.matchAll(/^FAMILY-RELOCATION-CONTRACTS 22\/22$/gm)].length===1&&
    [...output.matchAll(/^house upgrade passed$/gm)].length===1&&!/^FAIL FRH\d+ /m.test(output);
 }
 if(argv.includes('tests/demolition-rule.mjs')){
  const rows=[...output.matchAll(/^PASS DG(\d+) /gm)].map(m=>Number(m[1])).sort((a,b)=>a-b);
  return /^DEMOLITION-RULE-CONTRACTS 6\/6$/m.test(output)&&rows.join(',')==='1,2,3,4,5,6';
 }
 if(argv.includes('tests/persistence-farm-plan.mjs')){
  const rows=[...output.matchAll(/^PASS FP(\d+) /gm)].map(m=>Number(m[1])).sort((a,b)=>a-b);
  return /^FARM-PLAN-PERSISTENCE 7\/7$/m.test(output)&&rows.join(',')==='1,2,3,4,5,6,7';
 }
 if(argv.includes('tests/legal-free-contract.mjs'))return /^LEGAL FREE CONTRACTS 6\/6$/m.test(output)&&Array.from({length:6},(_,i)=>i+1).every(n=>new RegExp('^PASS LF'+n+' ', 'm').test(output));
 if(argv.includes('tests/free-reference.test.mjs'))return /^FREE REFERENCE CONTRACTS 6\/6$/m.test(output)&&Array.from({length:6},(_,i)=>i+1).every(n=>new RegExp('^PASS FR'+n+' ', 'm').test(output));
 if(argv.includes('tests/challenge-contracts.test.mjs'))return /^CHALLENGE CONTRACTS 6\/6$/m.test(output)&&Array.from({length:6},(_,i)=>i+1).every(n=>new RegExp('^PASS CC'+n+' ', 'm').test(output));
 if(argv.includes('tests/verify_frost_r5.mjs'))return /^Frost R5 verification: 52 passed, 0 failed$/m.test(output)&&[...output.matchAll(/^PASS F[0-6]\.[0-9]+ /gm)].length===52;
 if(argv.includes('tests/heating-fuel.mjs'))return /^HEATING-FUEL-CONTRACTS 10\/10 \(synthetic, 0 simulated seconds\)$/m.test(output)&&Array.from({length:10},(_,i)=>i+1).every(n=>new RegExp('^PASS H'+n+' ', 'm').test(output));
 if(argv.includes('tests/tool-wear-actions.mjs'))return /^WEAR-ACTION-CONTRACTS 12\/12$/m.test(output)&&['house','school','market','tradingPost'].every(t=>new RegExp('^PASS WA1 '+t+' ', 'm').test(output))&&[2,3,4,5,6,7,8,9].every(n=>new RegExp('^PASS WA'+n+' ', 'm').test(output));
 if(argv.includes('tests/tool-career-contracts.mjs')){
  const career=['TC1','TC2','TC4','TC5','TC6'].every(id=>new RegExp('^PASS '+id+' ', 'm').test(output));
  const rows=[...output.matchAll(/^PASS TC3 ([a-z]+) tools=([012]) /gm)];
  const keys=rows.map(m=>m[1]+':'+m[2]).sort().join(',');
  const want=['blacksmith','tailor','bakery','mill','hall','hunter'].flatMap(t=>[0,1,2].map(n=>t+':'+n)).sort().join(',');
  return /^TOOL-CAREER-CONTRACTS 23\/23$/m.test(output)&&career&&keys===want&&!/(?:FAIL|SKIP|ERROR)\s/.test(output);
 }
 if(argv.includes('tests/tool-career-economics.mjs')){
  return /^TOOL-CAREER-ECONOMICS 6\/6$/m.test(output)&&[1,2,3,4,5,6].every(n=>new RegExp('^PASS E'+n+' ', 'm').test(output))
    &&/^TOOL-CAREER-TABLE$/m.test(output)&&/^TOOL-CAREER-MODEL /m.test(output)&&/^TOOL-CAREER-CONSTRUCTION /m.test(output)
    &&!/(?:FAIL|SKIP|ERROR)\s/.test(output);
 }
 if(argv.includes('tests/forage-existence.mjs')){
  const rows=[...output.matchAll(/^PASS FE(\d+) /gm)].map(m=>Number(m[1])).sort((a,b)=>a-b);
  return /^FORAGE-EXISTENCE 5\/5$/m.test(output)&&rows.join(',')==='1,2,3,4,5';
 }
 if(argv.includes('tests/verify_fisher.mjs')){
  const ids=[...output.matchAll(/^PASS (F[1-6]\.\d+b?) /gm)].map(m=>m[1]);
  const expected=['F1.1','F1.2','F1.3','F1.4','F2.1','F2.2','F2.3','F2.4','F2.5','F2.6','F2.7','F3.1','F3.2','F3.3','F3.3b','F3.4','F3.5','F3.6','F3.7','F4.1','F4.2','F4.3','F4.4','F4.5','F4.6','F4.7b','F4.7','F5.1','F5.2','F5.3','F5.4','F5.5','F5.6','F5.7','F6.1','F6.2','F6.3','F6.4','F6.5','F6.6','F6.7','F6.8','F6.9'];
  return /^FISHER CONTRACTS 43\/43$/m.test(output)&&ids.join(',')===expected.join(',')&&!/(?:FAIL|SKIP|ERROR)\s/.test(output);
 }
 if(argv.includes('tests/material-pricing.mjs')||argv.includes('tests/material-entities.mjs')){
  const price=argv.includes('tests/material-pricing.mjs'),n=price?6:8,prefix=price?'MP':'ME',summary=price?'MATERIAL PRICING: 6/6 passed':'MATERIAL-ENTITY-CONTRACTS 8/8';
  const rows=[...output.matchAll(new RegExp('^PASS '+prefix+'(\\d+) ','gm'))].map(x=>Number(x[1]));
  return rows.join(',')===Array.from({length:n},(_,i)=>i+1).join(',')&&output.split(/\r?\n/).filter(x=>x===summary).length===1;
 }
 if(argv.includes('tests/forest-food-capacity.mjs'))return /^FOREST-FOOD-CAPACITY 7\/7$/m.test(output)&&Array.from({length:7},(_,i)=>i+1).every(n=>new RegExp('^PASS FC'+n+' ', 'm').test(output));
 if(argv.includes('tests/wildlife-herd-contract.mjs'))return /^WILDLIFE-HERD-CONTRACT 8\/8$/m.test(output)&&[8,9,10,11,12,13,14,15].every(n=>new RegExp('^PASS FC'+n+' ', 'm').test(output));
 if(argv.includes('tests/forest-food-visibility.mjs'))return /^FOREST-FOOD-VISIBILITY 4\/4$/m.test(output)&&[1,2,3,4].every(n=>new RegExp('^PASS FV'+n+' ', 'm').test(output));
 if(argv.includes('tests/gather-speed.mjs'))return /^GATHER-SPEED-CONTRACTS 11\/11$/m.test(output)&&[0,1,2].every(n=>new RegExp('^PASS GS1/'+n+'$', 'm').test(output))&&[2,3,4,5,6,7,8,9].every(n=>new RegExp('^PASS GS'+n+' ', 'm').test(output));
 if(argv.includes('tests/snapshot-feedback.mjs'))return [...output.matchAll(/^PASS SFB1 /gm)].length===1&&[...output.matchAll(/^SNAPSHOT-FEEDBACK 1\/1$/gm)].length===1;
 if(argv.includes('tests/housing-info.mjs')){const rows=[...output.matchAll(/^PASS HFI(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3,4,5'&&[...output.matchAll(/^HOUSING-INFO 5\/5$/gm)].length===1;}
 if(argv.includes('tests/depot-wide-guard.mjs')){const rows=[...output.matchAll(/^PASS DW(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3,4'&&[...output.matchAll(/^DEPOT-WIDE-GUARD 4\/4$/gm)].length===1;}
 if(argv.includes('tests/forest-space-index.mjs')){const rows=[...output.matchAll(/^PASS FSI(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3,4'&&[...output.matchAll(/^FOREST-SPACE-INDEX 4\/4$/gm)].length===1;}
 if(argv.includes('tests/production-target-projection.mjs')){const rows=[...output.matchAll(/^PASS TP(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3'&&[...output.matchAll(/^TARGET-PROJECTION 3\/3$/gm)].length===1;}
 if(argv.includes('tests/production-readiness.mjs')){const rows=[...output.matchAll(/^PASS PR(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3,4,5,6,7,8,9,10'&&[...output.matchAll(/^PRODUCTION-READINESS 10\/10$/gm)].length===1;}
 if(argv.includes('tests/path-priority.mjs')){const rows=[...output.matchAll(/^PASS PQ(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3'&&[...output.matchAll(/^PATH-PRIORITY 3\/3$/gm)].length===1;}
 if(argv.includes('tests/road-facts.mjs')){const rows=[...output.matchAll(/^PASS RFI(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3'&&[...output.matchAll(/^ROAD-FACTS 3\/3$/gm)].length===1;}
 if(argv.includes('tests/food-forecast.mjs')){const rows=[...output.matchAll(/^PASS FF(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3,4'&&[...output.matchAll(/^FOOD-FORECAST 4\/4$/gm)].length===1;}
 if(argv.includes('tests/site-spatial-facts.mjs')){const rows=[...output.matchAll(/^PASS S(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3'&&[...output.matchAll(/^SITE-SPATIAL-FACTS 3\/3$/gm)].length===1;}
 if(argv.includes('tests/lot-lifecycle-contract.mjs')||argv.includes('tests/lot-lifecycle-ui.mjs')){
  const ui=argv.includes('tests/lot-lifecycle-ui.mjs');
  const labels=ui?['LUI1.1','LUI1.2','LUI1.3','LUI1.4','LUI2','LUI3']:['LOT1','LOT2','LOT3'];
  const title=ui?'LOT-LIFECYCLE-UI':'LOT-LIFECYCLE-CONTRACT';
  const lines=output.trimEnd().split(/\r?\n/),rows=lines.filter(l=>l.startsWith('PASS '));
  const summary=title+' '+labels.length+'/'+labels.length+(ui?' passed':'');
  return lines.at(-1)===summary&&lines.filter(l=>l.startsWith(title)).length===1&&
   rows.length===labels.length&&rows.every((l,i)=>l.startsWith('PASS '+labels[i]+' '));
 }
 if(argv.includes('tests/production-facts.mjs')){const rows=[...output.matchAll(/^PASS PF(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3,4,5,6,7,8'&&[...output.matchAll(/^PRODUCTION FACTS CONTRACTS 8\/8 passed$/gm)].length===1;}
if(argv.includes('tests/building-access.mjs')){const rows=[...output.matchAll(/^PASS BA(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3,4,5,6,7,8,9,10,11'&&[...output.matchAll(/^BUILDING-ACCESS-CONTRACTS 11\/11$/gm)].length===1;}
 if(argv.includes('tests/warehouse-economy-accounting.mjs'))return [...output.matchAll(/^PASS warehouse economy oracle: deposit, withdraw\/refund, consume, cold read, demolition$/gm)].length===1;
 if(argv.includes('tests/industrial-warehouse.mjs')){
  const rows=[...output.matchAll(/^ok (\d+) /gm)].map(m=>Number(m[1]));
  return rows.join(',')==='1,2,3,4,5,6,7,8,9,10,11,12,13'&&[...output.matchAll(/^industrial warehouse V1 tests passed$/gm)].length===1;
 }
 if(argv.includes('tests/warehouse-reserved-index.mjs')){
  const rows=[...output.matchAll(/^PASS (.+)$/gm)].map(m=>m[1]);
  return rows.length===4&&new Set(rows).size===4&&[...output.matchAll(/^WAREHOUSE RESERVED INDEX OK: 4\/4 checks$/gm)].length===1;
 }
 if(argv.includes('tests/warehouse-prototype.mjs'))return /^warehouse prototype mechanism tests passed$/m.test(output);
 if(argv.includes('tests/workshop-production-utilization.mjs'))return ['mill','woodcutter','tailor','blacksmith','bakery'].every(n=>new RegExp('^'+n+' \\{','m').test(output));
 if(argv.includes('tests/arena.mjs')){const rows=[...output.matchAll(/^PASS AR(\d+) /gm)].map(x=>Number(x[1]));return rows.join(',')==='1,2,3,4,5,6,7,8,9,10'&&[...output.matchAll(/^ARENA-CONTRACTS 10\/10$/gm)].length===1;}
 if(argv.includes('tests/forestry-stump-priority.mjs')){const rows=[...output.matchAll(/^PASS FP(\d+) /gm)].map(x=>Number(x[1]));return /^FORESTRY-PRIORITY-CONTRACTS 5\/5$/m.test(output)&&rows.join(',')==='1,2,3,4,5'&&[...output.matchAll(/^FORESTRY-PRIORITY-CONTRACTS /gm)].length===1;}
 if(argv.includes('tests/forestry-managed-slots.mjs')){const rows=[...output.matchAll(/^PASS FS(\d+) /gm)].map(x=>Number(x[1]));return /^FORESTRY-SLOT-CONTRACTS 7\/7$/m.test(output)&&rows.join(',')==='1,2,3,4,5,6,7'&&[...output.matchAll(/^FORESTRY-SLOT-CONTRACTS /gm)].length===1;}
 if(argv.includes('tests/lumber-speed.mjs'))return /^LUMBER-SPEED-CONTRACTS 12\/12$/m.test(output)&&['oak','pine'].every(sp=>[0,1,2].every(n=>new RegExp('^PASS LS1 '+sp+' tools='+n+'$', 'm').test(output))&&[0,2].every(n=>new RegExp('^PASS LS4 planting '+sp+' tools='+n+'$', 'm').test(output)))&&[2,3].every(n=>new RegExp('^PASS LS'+n+' ', 'm').test(output));
 if(argv.includes('tests/mine-speed.mjs'))return /^MINE-SPEED-CONTRACTS 10\/10$/m.test(output)&&[2,3,4,5,6,7,8].every(n=>new RegExp('^PASS MS'+n+' ', 'm').test(output))&&[0,1,2].every(n=>new RegExp('^PASS MS1 constant stock '+n+' ', 'm').test(output));
 if(argv.includes('tests/woodcutter-speed.mjs'))return /^WOODCUTTER-SPEED-CONTRACTS 10\/10$/m.test(output)&&[2,3,4,5,6,7,8].every(n=>new RegExp('^PASS WS'+n+' ', 'm').test(output))&&[0,1,2].every(n=>new RegExp('^PASS WS1 constant stock '+n+' ', 'm').test(output));
 if(argv.includes('tests/tool-coverage.mjs'))return /^TOOL-COVERAGE-CONTRACTS 12\/12 \(short fixtures\)$/m.test(output)&&Array.from({length:12},(_,i)=>i+1).every(n=>new RegExp('^PASS C'+n+' ', 'm').test(output));
 if(argv.includes('tests/balance-contracts.mjs')){
  const rows=[...output.matchAll(/^PASS B(\d+) /gm)].map(m=>Number(m[1])).sort((a,b)=>a-b);
  return /^BALANCE-CONTRACTS 12\/12$/m.test(output)&&rows.join(',')==='1,2,3,4,5,6,7,8,9,10,11,12';
 }
 if(argv.includes('tests/economy-ledger-snapshot.mjs'))return /^ECONOMY-LEDGER-SNAPSHOT 3\/3$/m.test(output)&&[1,2,3].every(n=>new RegExp('^PASS EL'+n+' ', 'm').test(output));
 if(argv.includes('tests/work-progress.mjs'))return /^WORK-PROGRESS-CONTRACTS 8\/8$/m.test(output)&&[1,2,3,4,5,6,7].every(n=>new RegExp('^PASS WP'+n+' ', 'm').test(output));
 if(argv.includes('experiments/stone-road-strategy-experiment.mjs')){
  try{const j=JSON.parse(output);return j.schema===1&&j.kind==='stone-road-strategy-controlled-probe'&&j.speedProbe?.ratios?.stoneVsWood>0&&j.ignoreWarning?.depotSealedNow===true&&j.warningProtectionStone?.after?.depotSealedNow===false;}catch{return false;}
 }
 if(argv.includes('experiments/d-logistics-batch-experiment.mjs'))return /^=== 对照表 ===$/m.test(output)&&/^l0 \| 77 \| 5 \|/m.test(output);
 if(argv.includes('tests/growth-gate-quote.mjs'))return /^Growth quote: real strict blueprint \+ controlled eligibility chain, crossing cash and dated-harvest boundaries, queries read-only$/m.test(output);
 // Existing self-validating Node/Python programs retain their exit-code assertions.
 // Positive nonempty output rejects no-op commands; explicit FAIL/SKIP/ERROR above cannot be cached.
 return /(?:\bPASS\b|\bpassed\b|\bOK\b|\bRan [1-9]\d* tests?\b)/i.test(output);
}
function diffInputs(a,b){
 if(!a||!b)return [];
 const keys=[...new Set([...Object.keys(a),...Object.keys(b)])].sort();
 return keys.filter(k=>a[k]!==b[k]);
}
export function checkReuse(receipt,group,key,readLog,currentInputs=null){
 const fail=(reason,extra={})=>({ok:false,reason,...extra});
 if(!receipt)return fail('cold');
 if(group.external)return fail('not-cacheable',{detail:'external group'});
 if(group.noReuse)return fail('not-cacheable',{detail:'noReuse group'});
 if(receipt.schema!==1)return fail('receipt-schema');
 if(receipt.status!=='passed')return fail(receipt.status==='failed'?'previous-failed':'receipt-status',{receiptStatus:receipt.status});
 if(receipt.group!==group.id)return fail('group-mismatch');
 const changed=currentInputs?diffInputs(receipt.inputs,currentInputs):[];
 if(changed.length)return fail('inputs-changed',{changedInputs:changed});
 if(receipt.fingerprint!==key)return fail('fingerprint-mismatch');
 if(!Array.isArray(receipt.results)||receipt.results.length!==group.commands.length)return fail('results-shape');
 if(receipt.inputAfter!==key)return fail('inputs-changed-during-run',{changedInputs:changed});
 if(typeof receipt.origin?.head!=='string'||!receipt.inputs||!receipt.context||!Number.isFinite(receipt.elapsedMs)||!Number.isFinite(Date.parse(receipt.ended)))return fail('receipt-metadata');
 try{
  if(fingerprint(group,receipt.inputs,receipt.context)!==key)return fail('receipt-fingerprint-mismatch');
  for(let i=0;i<receipt.results.length;i++){
   const r=receipt.results[i];
   if(JSON.stringify(r.argv)!==JSON.stringify(group.commands[i]))return fail('command-mismatch',{command:r.argv});
   if(r.status!==0||r.passed!==true)return fail('previous-result-not-passed');
   if(typeof r.log!=='string'||path.basename(r.log)!==r.log)return fail('log-invalid-name');
   let text;try{text=readLog(r.log);}catch(e){return fail('log-missing',{log:r.log,detail:String(e.message)});}
   if(sha(text)!==r.logSha256)return fail('log-hash-mismatch',{log:r.log});
   if(!resultOK(r.argv,r.status,text))return fail('log-invalid',{log:r.log});
  }
  return {ok:true,reason:'reused'};
 }catch(e){return fail('receipt-unreadable',{detail:String(e.message)});}
}
export function reusable(receipt,group,key,readLog){return checkReuse(receipt,group,key,readLog).ok;}

// ---- shared cache layout and cumulative integration baseline ------------------------------------------
export function gitCommonDir(cwd=root){return sharedGitCommonDir(cwd);}
export function defaultCacheDir(cwd=root){return sharedCacheRoot(cwd);}
export function cacheLayout(cacheDir){return {root:cacheDir,receipts:path.join(cacheDir,'receipts'),logs:path.join(cacheDir,'logs'),locks:path.join(cacheDir,'locks'),stats:path.join(cacheDir,'stats')};}
// Main integration baseline is deliberately NOT stored in the shared worktree cache. It lives only in the
// main checkout and is written only by a verified clean `changed`/`full` run on branch main.
export function mainWorktreeRoot(cwd=root){try{const first=git(['worktree','list','--porcelain'],cwd).split('\n').find(l=>l.startsWith('worktree '));if(first)return path.resolve(first.slice(9).trim());}catch{}return path.resolve(cwd);}
export function defaultBaselineFile(cwd=root){if(process.env.FROSTHOLD_INTEGRATION_BASELINE)return path.resolve(process.env.FROSTHOLD_INTEGRATION_BASELINE);return path.join(mainWorktreeRoot(cwd),'.test-integration','main-baseline.json');}
const BASELINE_MODES=['changed','full'];
export function readBaseline(file){try{const o=JSON.parse(fs.readFileSync(file,'utf8'));if(!o||o.schema!==1||o.branch!=='main'||!BASELINE_MODES.includes(o.mode)||!/^[0-9a-f]{40}$/.test(o.head||'')||!/^[0-9a-f]{40}$/.test(o.base||'')||o.clean!==true||o.testsPassed!==true||!Number.isFinite(Date.parse(o.recordedAt)))return null;return o;}catch{return null;}}
export function writeBaseline(file,record){
 if(!record||record.schema!==1||record.branch!=='main'||!BASELINE_MODES.includes(record.mode)||!/^[0-9a-f]{40}$/.test(record.head||'')||!/^[0-9a-f]{40}$/.test(record.base||'')||record.clean!==true||record.testsPassed!==true||!Number.isFinite(Date.parse(record.recordedAt)))return false;
 atomicWriteFile(file,JSON.stringify(record,null,2)+'\n');return true;
}
export function baselineLockDir(file){return path.join(path.dirname(file),'locks');}
export function baselineLockKey(file){return sha('main-integration-baseline:'+path.resolve(file));}
function resolveCommit(cwd,ref){try{return git(['rev-parse','--verify',ref+'^{commit}'],cwd).trim();}catch{return null;}}
export function verifyAndAdvanceBaseline({cwd=root,file=defaultBaselineFile(cwd),mode,startDiff,baselineAtStart=null,failed=0,resetBaseline=false,lockTimeoutMs=5000}){
 const reject=reason=>({recorded:false,reason,file});
 if(mode==='quick')return reject('quick mode cannot advance main integration baseline');
 if(!BASELINE_MODES.includes(mode))return reject(`${mode} mode cannot advance main integration baseline`);
 if(resetBaseline&&mode!=='full')return reject('reset-baseline requires full mode for a trusted rebuild');
 if(failed)return reject('tests failed');
 if(!startDiff||!startDiff.head||!startDiff.base||!startDiff.tree)return reject('test run did not record a complete diff baseline');
 if(startDiff.dirty)return reject('working tree was dirty at test start');
 if(startDiff.branch!=='main')return reject(`test start branch was ${startDiff.branch||'detached'}, not main`);
 const mainRoot=mainWorktreeRoot(cwd);const canonical=p=>{try{return fs.realpathSync.native(p)}catch{return path.resolve(p)}};if(canonical(mainRoot)!==canonical(cwd))return reject('not the main worktree');
 const expectedHead=baselineAtStart?.head||null;
 const lock=acquireFlightLock(baselineLockDir(file),baselineLockKey(file),lockTimeoutMs);
 if(!lock.acquired)return reject(lock.timeout?'main integration baseline lock timeout':'main integration baseline lock busy');
 try{
  let branch;try{branch=git(['symbolic-ref','--short','HEAD'],cwd).trim();}catch{return reject('HEAD is detached');}
  if(branch!=='main')return reject(`branch is ${branch}, not main`);
  const head=git(['rev-parse','HEAD'],cwd).trim();if(head!==startDiff.head)return reject('HEAD changed during tests');
  const tree=git(['rev-parse','HEAD^{tree}'],cwd).trim();if(tree!==startDiff.tree)return reject('tree changed during tests');
  if(git(['status','--porcelain','-z'],cwd)!=='')return reject('working tree changed during tests');
  try{git(['merge-base','--is-ancestor',startDiff.base,head],cwd);}catch{return reject('base is not an ancestor of HEAD');}
  if(expectedHead&&!resetBaseline&&startDiff.base!==expectedHead)return reject(`base ${startDiff.base} does not match trusted integration baseline ${expectedHead}; refusing to skip unverified commits`);
  if(expectedHead)try{git(['merge-base','--is-ancestor',expectedHead,head],cwd);}catch{return reject('previous integration baseline is not an ancestor of HEAD');}
  const currentBaseline=readBaseline(file);
  if((currentBaseline?.head||null)!==expectedHead)return reject('main integration baseline changed concurrently');
  const record={schema:1,branch:'main',head,base:startDiff.base,mode,clean:true,testsPassed:true,recordedAt:new Date().toISOString()};
  if(!writeBaseline(file,record))return reject('baseline metadata rejected');
  return {recorded:true,file,record};
 }finally{lock.release();}
}
export function readHistory(cacheDir,limit=50){try{return fs.readFileSync(path.join(cacheDir,'stats','history.jsonl'),'utf8').split('\n').filter(Boolean).slice(-limit).map(x=>JSON.parse(x));}catch{return [];}}
export function appendHistory(cacheDir,record){fs.mkdirSync(path.join(cacheDir,'stats'),{recursive:true});fs.appendFileSync(path.join(cacheDir,'stats','history.jsonl'),JSON.stringify(record)+'\n');}
export function historyLowHit(history){
 const eligible=(history||[]).filter(r=>Number.isFinite(r.eligibleSeconds)&&r.eligibleSeconds>0);
 if(eligible.length<10)return null;
 const last=eligible.slice(-10);const totalEligibleSeconds=last.reduce((n,r)=>n+r.eligibleSeconds,0);const totalReusedSeconds=last.reduce((n,r)=>n+(r.reusedSeconds||0),0);
 if(totalEligibleSeconds<=0)return null;
 const rate=totalReusedSeconds/totalEligibleSeconds;if(rate>=0.3)return null;
 const reasons={};for(const r of last)for(const inv of (r.invalidations||[]))if(inv.reason&&inv.reason!=='cold')reasons[inv.reason]=(reasons[inv.reason]||0)+1;
 return {rounds:10,rate,totalEligibleSeconds,totalReusedSeconds,reasons};
}

// ---- singleflight lock for identical fingerprints -------------------------------------------------------
// Delegates to shared-cache's serialized-reclaim lock primitive.
export function acquireFlightLock(locksDir,key,timeoutMs=Number(process.env.FROSTHOLD_TEST_CACHE_LOCK_TIMEOUT||300000)){
 const lock=acquireFileLock(path.join(locksDir,key+'.lock'),{timeoutMs});
 return {acquired:lock.acquired,waitMs:lock.waitMs,path:lock.path,release:lock.release,timeout:!!lock.timeout,holder:lock.holder};
}

// ---- reference metrics, diagnostics and warnings --------------------------------------------------------
export function referenceGroups(m=matrix){
 const ids=Array.isArray(m.reference)?m.reference:[...new Set([...(m.full||[]),...m.groups.filter(g=>g.external&&g.id.startsWith('browser-')&&g.id!=='browser').map(g=>g.id)])];
 return ids.map(id=>m.groups.find(g=>g.id===id)).filter(Boolean);
}
export function planMetrics(selection,m=matrix){
 const ref=referenceGroups(m);const referenceSeconds=ref.reduce((n,g)=>n+g.seconds,0);
 const selectedSeconds=selection.selected.reduce((n,g)=>n+g.seconds,0);
 const eligible=selection.selected.filter(g=>!g.external&&!g.noReuse);
 const eligibleSeconds=eligible.reduce((n,g)=>n+g.seconds,0);
 return {referenceGroups:ref.length,referenceSeconds,selectedGroups:selection.selected.length,selectedSeconds,selectionSavings:referenceSeconds>0?1-selectedSeconds/referenceSeconds:0,cacheEligibleGroups:eligible.length,cacheEligibleSeconds:eligibleSeconds};
}
export function planWarnings({mode,diff={},selection,m=matrix,metrics=planMetrics(selection,m)}){
 const warnings=[];const files=diff.files||[];
 if(mode==='changed'&&selection.unknown?.length){
  warnings.push({code:'mapping-rule-missing',message:`未知路径触发 full+browser：${selection.unknown.join(', ')}；请补充 tools/test-matrix.json 规则；预计执行约 ${metrics.selectedSeconds}s`,files:selection.unknown,estimatedSeconds:metrics.selectedSeconds,suggestion:'为这些路径添加精确规则，或确认确实需要完整验证后显式跑 full/release。'});
 }
 if(mode==='changed'&&!selection.conservative&&!selection.unknown?.length&&metrics.referenceSeconds>0&&metrics.selectedSeconds>metrics.referenceSeconds*0.5){
  const reasons=selection.selected.flatMap(g=>(g.reasons||[]).slice(0,2));
  warnings.push({code:'broad-selection',message:`局部改动 ${files.join(', ')||'(working tree)'} 选测约 ${metrics.selectedSeconds}s，占参考套件 ${metrics.referenceSeconds}s 的 ${Math.round(100*metrics.selectedSeconds/metrics.referenceSeconds)}%；选测范围过宽；触发原因：${reasons.slice(0,6).join('；')}`,files,groups:selection.selected.map(g=>g.id),rules:reasons,estimatedSeconds:metrics.selectedSeconds,suggestion:'检查该文件对应规则的依赖闭包或拆分测试组，避免单个局部改动触发超过一半参考套件。'});
 }
 return warnings;
}
function summarizeInvalidation(summary){return {group:summary.id,reason:summary.cache?.reason||'unknown',changedInputs:(summary.cache?.changedInputs||[]).slice(0,20),inputScope:summary.cache?.inputScope||summary.inputScope||'runtime',estimatedSeconds:summary.estimatedSeconds||0};}
export function resultWarnings({mode,reuseAllowed,metrics,summaries,history=[],flightWaitMs=0,executedMs=0,flightTimeouts=0,cpuWaitMs=0,cpuBudget=null}){
 const warnings=[];if(!reuseAllowed||!['changed','quick'].includes(mode))return warnings;
 if(metrics.cacheEligibleGroups>0){
  const rejected=summaries.filter(s=>s.cache&&s.cache.status!=='not-cacheable'&&s.cache.status!=='reuse-disabled'&&!['cold','reused'].includes(s.cache.status));
  const sameKeyRejected=rejected.filter(s=>!['inputs-changed','fingerprint-mismatch'].includes(s.cache.reason)&&s.cache.reason!=='cold');
  const hit=metrics.cacheHitRate;
  if(hit!==null&&hit<0.9&&sameKeyRejected.length){
   warnings.push({code:'cache-abnormal',message:`可缓存部分命中率 ${Math.round(hit*100)}%（<90%）；${sameKeyRejected.map(s=>`${s.id}:${s.cache.reason}`).join(', ')} 的已有凭证未被复用；检查日志/失败凭证/配置`,groups:sameKeyRejected.map(s=>s.id),invalidations:sameKeyRejected.map(summarizeInvalidation),estimatedSeconds:Math.round((metrics.cacheEligibleSeconds||0)*(1-hit)),suggestion:'检查缓存目录权限、日志是否被截断，以及失败凭证是否未失效。'});
  }
  if(hit!==null&&hit<0.3){
   const runtimeChanged=rejected.filter(s=>s.cache?.reason==='inputs-changed'&&s.cache?.inputScope==='runtime');
   if(runtimeChanged.length){
    const changed=[...new Set(runtimeChanged.flatMap(s=>s.cache.changedInputs||[]))].slice(0,12);
    warnings.push({code:'runtime-input-changed',message:`可缓存部分命中率 ${Math.round(hit*100)}%；${runtimeChanged.length} 个组因 runtime 依赖闭包内文件变化失效：${changed.join(', ')}；若这些测试已证明独立，请为对应组声明 cacheInputs`,groups:runtimeChanged.map(s=>s.id),changedInputs:changed,estimatedSeconds:Math.round((metrics.cacheEligibleSeconds||0)*(1-hit)),suggestion:'核对变更文件是否真的影响这些测试；纯 UI/规则变更可优先拆分测试组或为独立组声明 cacheInputs。'});
   }
  }
  const hw=historyLowHit(history);
  if(hw){
   const reasons=Object.entries(hw.reasons||{}).map(([k,v])=>`${k}×${v}`).join(', ');
   warnings.push({code:'dependency-scope',message:`连续 10 轮增量测试可复用部分时间加权命中率 ${Math.round(hw.rate*100)}%（<30%，${hw.totalReusedSeconds}/${hw.totalEligibleSeconds}s）；常见失效原因：${reasons||'cold'}`,rounds:hw.rounds,rate:hw.rate,estimatedSeconds:hw.totalEligibleSeconds-hw.totalReusedSeconds,suggestion:'检查缓存依赖闭包与矩阵分组；优先为纯函数/独立脚本声明 cacheInputs，而不是减少必要覆盖。'});
  }
  if(flightWaitMs>0&&flightWaitMs>executedMs){
   warnings.push({code:'scheduling-bottleneck',message:`相同请求排队等待 ${Math.round(flightWaitMs)}ms 超过实际执行 ${Math.round(executedMs)}ms；浏览器或单测并发争用`,flightWaitMs,executedMs,estimatedSeconds:Math.round(flightWaitMs/1000),suggestion:'检查是否有多个 worktree 同时运行相同长组，或锁等待是否合理。'});
  }
  if(flightTimeouts>0)warnings.push({code:'singleflight-timeout',message:`${flightTimeouts} 个相同指纹请求等待执行权超时后改为自行执行；存在重复计算`,count:flightTimeouts,estimatedSeconds:0,suggestion:'检查残留 .lock 文件或等待中的进程是否卡住。'});
  if(cpuWaitMs>5000&&cpuWaitMs>executedMs){
   warnings.push({code:'cpu-budget-contention',message:`CPU 预算排队 ${Math.round(cpuWaitMs)}ms 超过实际执行 ${Math.round(executedMs)}ms（槽位 ${cpuBudget?.slots??'?'}）；存在资源竞争或残留槽锁`,cpuWaitMs,executedMs,slots:cpuBudget?.slots,estimatedSeconds:Math.round(cpuWaitMs/1000),suggestion:'核对是否有多余进程绕过预算直接并发运行；检查超时日志里的 holder host/pid/age，必要时调整 FROSTHOLD_CPU_WAIT_TIMEOUT_MS。'});
  }
  const cpuTimeouts=summaries.flatMap(s=>s.results||[]).filter(r=>r.cpuTimeout);
  if(cpuTimeouts.length){
   warnings.push({code:'cpu-budget-timeout',message:`${cpuTimeouts.length} 个命令在取得 CPU 槽前等待超时；实际测试未执行`,count:cpuTimeouts.length,cpuWaitMs,slots:cpuBudget?.slots,estimatedSeconds:0,suggestion:'查看日志中的 CPU WAIT FAILED holders（host/pid/age）；修复残留锁或调低并发权重。'});
  }
 }
 if(cpuBudget&&Number(cpuBudget.slots)>Number(cpuBudget.parallelism))warnings.push({code:'cpu-budget-overcommit',message:`CPU 预算槽位 ${cpuBudget.slots} 超过可用逻辑 CPU 并行度 ${cpuBudget.parallelism}（由 FROSTHOLD_CPU_BUDGET 覆盖），可能发生 CPU 超额分配`,slots:cpuBudget.slots,parallelism:cpuBudget.parallelism,estimatedSeconds:0,suggestion:'将 FROSTHOLD_CPU_BUDGET 设为不超过可用逻辑 CPU 并行度的值，或依赖默认值。'});
 return warnings;
}

// ---- execution ------------------------------------------------------------------------------------------
function execute(argv,cwd=root,env=undefined){const started=performance.now(),child=spawnSync(argv[0],argv.slice(1),{cwd,encoding:'utf8',maxBuffer:40*1024*1024,env:env||process.env});const output=(child.stdout||'')+'\n'+(child.stderr||'')+(child.error?'\n'+String(child.error):'');return {status:child.status??1,elapsedMs:Math.round(performance.now()-started),output};}
function findLatestReceipt(layout,groupId){try{const dir=layout.receipts;const candidates=fs.readdirSync(dir).filter(f=>f.startsWith(groupId+'-')&&f.endsWith('.json')).map(f=>{const rest=f.slice(groupId.length+1);return /^[0-9a-f]{64}\.json$/.test(rest)?f:null;}).filter(Boolean).map(f=>({file:f,mtime:fs.statSync(path.join(dir,f)).mtimeMs})).sort((a,b)=>b.mtime-a.mtime);for(const c of candidates){try{const receipt=JSON.parse(fs.readFileSync(path.join(dir,c.file),'utf8'));return {receipt,file:c.file,layout};}catch{}}return null;}catch{return null;}}
// Only the exact content-addressed path can authorize reuse. The latest other
// receipt explains a miss; neither it nor an older success can supersede a bad
// exact receipt. Read under the same rule before and after the flight lock.
function inspectReceipt(layout,group,key,readLog,inputs){
 const file=path.join(layout.receipts,group.id+'-'+key+'.json');
 let receipt;
 try{receipt=JSON.parse(fs.readFileSync(file,'utf8'));}
 catch(e){
  if(e.code!=='ENOENT')return {check:{ok:false,reason:'receipt-unreadable',detail:String(e.message)}};
  const latest=findLatestReceipt(layout,group.id)?.receipt;
  const diagnostic=checkReuse(latest,group,key,readLog,inputs);
  return {check:diagnostic.ok?{ok:false,reason:'exact-receipt-missing'}:diagnostic};
 }
 const check=receipt&&typeof receipt==='object'?checkReuse(receipt,group,key,readLog,inputs):{ok:false,reason:'receipt-schema'};
 return {receipt,check};
}
// Exported for temp-repository / concurrency tests: run one group through the real shared cache path.
export function executeGroupWithCache(group,opts={}){
 const cwd=opts.cwd||root,mode=opts.mode||'changed',cacheDir=opts.cacheDir||defaultCacheDir(cwd),context=opts.context||runtime(),diff=opts.diff||{head:'fixture',base:'fixture',tree:'',dirty:false,files:[]};
 const allowReuse=opts.allowReuse!==undefined?opts.allowReuse:(opts.reuse!==false&&['changed','quick'].includes(mode));
 const layout=cacheLayout(cacheDir);for(const d of [layout.receipts,layout.logs,layout.locks,layout.stats])fs.mkdirSync(d,{recursive:true});
 const hasher=opts.hasher||createHasher(cwd);
 const cacheable=!group.external&&!group.noReuse;
 const inputScope=Array.isArray(group.cacheInputs)?'isolated':'runtime';
 const h0=performance.now();let inputs=null,key=null,hashMsBefore=0;
 if(cacheable){inputs=dependenciesForGroup(group,cwd,hasher);key=fingerprint(group,inputs,context);hashMsBefore=Math.round(performance.now()-h0);}
 else key=sha(JSON.stringify({group:{id:group.id,commands:group.commands,coverage:group.coverage},nonce:Date.now()+'-'+crypto.randomBytes(6).toString('hex')}));
 const readLog=f=>{if(typeof f!=='string'||path.basename(f)!==f)throw Error('invalid log name');return fs.readFileSync(path.join(layout.logs,f),'utf8');};
 const reusedSummary=(receipt,extra={})=>({id:group.id,status:'reused',originalHead:receipt.origin.head,originalEnded:receipt.ended,originalElapsedMs:receipt.elapsedMs,fingerprint:key,receipt:path.join(layout.receipts,group.id+'-'+key+'.json'),estimatedSeconds:group.seconds,inputScope,cache:{status:'reused',reason:'reused',inputScope,...extra},flightWaitMs:extra.flightWaitMs||0,cpuWaitMs:0,cpuSlots:0,cpuWeight:0,hashMsBefore,hashMsAfter});
 let invalidation=null,flight=null,flightWaitMs=0,hashMsAfter=0;
 // Source files are not locked by the receipt flight lock. Recheck the input
 // snapshot after waiting/reading logs; refuse a stale plan instead of producing
 // or claiming evidence under the wrong key. Caller can re-plan current inputs.
 const staleInputSummary=()=>{
  const h=performance.now(),after=dependenciesForGroup(group,cwd,hasher);hashMsAfter=Math.round(performance.now()-h);
  if(fingerprint(group,after,context)===key)return null;
  return {id:group.id,status:'failed',elapsedMs:0,originHead:diff.head,fingerprint:key,results:[],estimatedSeconds:group.seconds,inputScope,cache:{status:'rejected',reason:'inputs-changed-before-reuse',inputScope,changedInputs:diffInputs(inputs,after).slice(0,20)},flightWaitMs,flightTimeout:!!flight?.timeout,cpuWaitMs:0,cpuSlots:0,cpuWeight:0,hashMsBefore,hashMsAfter,receiptFile:null};
 };
 try{
  if(cacheable&&allowReuse){
   const prior=inspectReceipt(layout,group,key,readLog,inputs);
   if(prior.check.ok)return staleInputSummary()||reusedSummary(prior.receipt);
   invalidation=prior.check;
   flight=acquireFlightLock(layout.locks,key,opts.lockTimeoutMs);
   flightWaitMs=flight?.waitMs||0;
   const again=flight?.acquired?inspectReceipt(layout,group,key,readLog,inputs):null;
   const stale=staleInputSummary();if(stale)return stale;
   if(again){if(again.check.ok)return reusedSummary(again.receipt,{flightWaitMs,singleflightReused:true});invalidation=again.check;}

  }
  // Weighted cross-worktree CPU budget: one slot per ordinary test group, two for
  // core/release-longrun (parent + background T6.4 worker). A wrapper process owns
  // the slots while the actual command runs, so killing test-plan cannot free a
  // slot while its child command is still alive. On a single-slot host, weight 2
  // degrades to serial weight 1 instead of erroring before the command starts.
  const slots=cpuBudgetInfo(cwd).slots;
  const cpuWeight=Math.min(slots,Math.max(1,Math.trunc(group.cpuWeight??(group.id==='core'||group.id==='release-longrun'?2:1))));
  let cpuWaitMs=0,cpuSlots=slots,cpuEffectiveWeight=cpuWeight;
  const started=new Date().toISOString(),results=[];console.log('RUN',group.id,group.seconds+'s estimate');
  // full/release/--no-reuse must execute the real simulation, never reuse T6.4 seed rows.
  const childEnv={...(allowReuse?process.env:{...process.env,FROSTHOLD_DISABLE_SHARED_CACHE:'1'}),FROSTHOLD_CPU_BUDGET:String(slots)};
  for(let i=0;i<group.commands.length;i++){
   const argv=group.commands[i],metaFile=path.join(layout.stats,'.cpu-'+process.pid+'-'+crypto.randomBytes(6).toString('hex')+'.json');
   const r=execute([process.execPath,cpuExec,String(cpuWeight),'--',...argv],cwd,{...childEnv,FROSTHOLD_CPU_META_FILE:metaFile});
   let meta=null;try{meta=JSON.parse(fs.readFileSync(metaFile,'utf8'));}catch{}finally{try{fs.unlinkSync(metaFile);}catch{}}
   let metaWaitMs=0,metaTimeout=false;
   if(meta){metaWaitMs=Number(meta.waitMs)||0;cpuWaitMs+=metaWaitMs;metaTimeout=!!meta.timeout;cpuSlots=meta.slots??cpuSlots;cpuEffectiveWeight=meta.weight??cpuEffectiveWeight;if(meta.waitMs>0)console.log('CPU WAIT',group.id,meta.waitMs+'ms','weight='+meta.weight+'/'+meta.slots);if(metaTimeout)console.error('CPU TIMEOUT',group.id,meta.error||'slot acquire timed out');}
   const passed=resultOK(argv,r.status,r.output),log=group.id+'-'+key+'-'+Date.now()+'-'+i+'.log';
   const execMs=Number.isFinite(meta?.execMs)?meta.execMs:(metaTimeout?0:Math.max(0,r.elapsedMs-metaWaitMs));
   fs.writeFileSync(path.join(layout.logs,log),r.output);
   results.push({argv,status:r.status,elapsedMs:execMs,passed,log,logSha256:sha(r.output),cpuWaitMs:metaWaitMs,...(metaTimeout?{cpuTimeout:true}:{}),...(Number.isFinite(meta?.execMs)?{wrapperElapsedMs:r.elapsedMs}:{})});
   console.log(passed?'PASS':'FAIL',group.id,argv.join(' '),execMs+'ms'+(metaWaitMs>0?' (cpu wait '+metaWaitMs+'ms)':''));if(!passed)console.error(r.output.slice(-5000));
  }
  let afterKey=key,ok=results.every(r=>r.passed),receiptFile=null;
  if(cacheable){
   const h1=performance.now();const after=dependenciesForGroup(group,cwd,hasher);afterKey=fingerprint(group,after,context);hashMsAfter=Math.round(performance.now()-h1);
   ok=ok&&afterKey===key;
   const elapsedMs=results.reduce((n,r)=>n+r.elapsedMs,0);receiptFile=path.join(layout.receipts,group.id+'-'+key+'.json');
   const record={schema:1,group:group.id,status:ok?'passed':'failed',fingerprint:key,inputAfter:afterKey,coverage:group.coverage,origin:diff,context,inputs,started,ended:new Date().toISOString(),elapsedMs,results,...(Array.isArray(group.cacheInputs)?{cacheInputs:group.cacheInputs}:{})};
   const serialized=JSON.stringify(record,null,2)+'\n';atomicWriteFile(receiptFile,serialized);
   if(!ok)atomicWriteFile(path.join(layout.receipts,group.id+'-'+key+'-failed-'+Date.now()+'.json'),serialized);
  }
  const elapsedMs=results.reduce((n,r)=>n+r.elapsedMs,0);
  const cacheStatus=cacheable?(allowReuse?'executed':'reuse-disabled'):'not-cacheable';
  const cacheReason=cacheable?(allowReuse?(invalidation?.reason||'cold'):'reuse-disabled'):(group.external?'external':'noReuse');
  return {id:group.id,status:ok?'passed':'failed',elapsedMs,originHead:diff.head,fingerprint:key,results,estimatedSeconds:group.seconds,inputScope,cache:{status:cacheStatus,reason:cacheReason,inputScope,changedInputs:(invalidation?.changedInputs||[]).slice(0,20),...(invalidation?.detail?{detail:invalidation.detail}:{})},flightWaitMs,flightTimeout:!!flight?.timeout,cpuWaitMs,cpuSlots,cpuWeight:cpuEffectiveWeight,hashMsBefore,hashMsAfter,receiptFile};
 }finally{if(flight?.acquired)flight.release();}
}
export function parseOptions(argv,{cwd=root}={}){
 const args=[...argv],mode=args.shift()||'changed';
 const o={mode,base:'HEAD~1',baseSource:'default',baseExplicit:false,plan:false,reuse:true,recordBase:false,resetBaseline:false,cacheDir:null,baselineFile:null,baselineAtStart:null,error:null};
 for(const a of args){
  if(a==='--plan')o.plan=true;
  else if(a==='--reuse')o.reuse=true;
  else if(a==='--no-reuse')o.reuse=false;
  else if(a==='--record-base')o.recordBase=true;
  else if(a==='--reset-baseline')o.resetBaseline=true;
  else if(a.startsWith('--base=')){o.base=a.slice(7);o.baseExplicit=true;}
  else if(a.startsWith('--cache-dir='))o.cacheDir=path.resolve(a.slice(12));
  else if(a.startsWith('--receipts='))o.cacheDir=path.resolve(a.slice(11));
  else if(a.startsWith('--baseline-file='))o.baselineFile=path.resolve(a.slice(16));
  else throw Error('unknown argument '+a);
 }
 o.cacheDir=o.cacheDir||defaultCacheDir(cwd);
 o.baselineFile=o.baselineFile||defaultBaselineFile(cwd);
 const existingBaseline=readBaseline(o.baselineFile);
 if(o.base==='last-verified'){
  if(!existingBaseline){o.base=null;o.error=`missing trusted main integration baseline at ${o.baselineFile}; refusing --base=last-verified (no implicit HEAD~1 fallback)`;}
  else{o.base=existingBaseline.head;o.baseSource='last-verified';o.baselineAtStart=existingBaseline;}
 }else if(o.baseExplicit)o.baseSource='explicit';
 if(o.recordBase){
  if(!o.baseExplicit&&o.baseSource!=='last-verified')o.error=o.error||'--record-base requires --base=last-verified or explicit --base=<commit>; refusing implicit HEAD~1';
  if(o.mode==='quick')o.error=o.error||'quick mode cannot advance main integration baseline';
  if(!BASELINE_MODES.includes(o.mode))o.error=o.error||`${o.mode} mode cannot advance main integration baseline`;
  if(o.resetBaseline){
   if(!o.recordBase)o.error=o.error||'--reset-baseline requires --record-base';
   if(o.mode!=='full')o.error=o.error||'--reset-baseline requires full mode for a trusted rebuild';
   if(o.baseSource!=='explicit')o.error=o.error||'--reset-baseline requires explicit --base=<commit>';
   if(existingBaseline)o.baselineAtStart=existingBaseline;
  }else if(o.baseSource==='explicit'&&existingBaseline){
   const resolved=resolveCommit(cwd,o.base);
   if(!resolved)o.error=o.error||`explicit base ${o.base} cannot be resolved`;
   else if(resolved!==existingBaseline.head)o.error=o.error||`explicit base ${o.base} skips trusted baseline ${existingBaseline.head}; use --base=last-verified for normal advance or --reset-baseline with full mode to rebuild`;
   else o.baselineAtStart=existingBaseline;
  }
 }
 if(o.resetBaseline&&!o.recordBase)o.error=o.error||'--reset-baseline requires --record-base';
 if(o.resetBaseline&&o.mode!=='full')o.error=o.error||'--reset-baseline requires full mode for a trusted rebuild';
 if(o.resetBaseline&&o.baseSource!=='explicit')o.error=o.error||'--reset-baseline requires explicit --base=<commit>';
 o.reuseAllowed=o.reuse&&['changed','quick'].includes(o.mode);
 return o;
}
export function main(argv=process.argv.slice(2)){
 let o;try{o=parseOptions(argv);}catch(e){console.error('ERROR [options] '+e.message);return 2;}
 if(o.error){console.error('ERROR [baseline] '+o.error);return 2;}
 let diff;try{diff=diffPaths(o.base);}catch(e){diff={base:o.base,head:null,tree:null,branch:null,dirty:true,files:['<unresolved-git-diff>'],error:String(e.message)};}
 const selection=select(diff.files,o.mode),metrics=planMetrics(selection);
 const plan={schema:1,mode:o.mode,...diff,estimatedSeconds:metrics.selectedSeconds,estimateNote:'Planning estimates in matrix seconds, not current measurements. Source is a shared JS scope; full/release still required before release.',baseSource:o.baseSource,resetBaseline:o.resetBaseline,baselineFile:o.baselineFile,baselineHead:o.baselineAtStart?.head||null,reusePolicy:o.reuseAllowed?'changed/quick reuse enabled by default; external/noReuse groups execute; explicit --no-reuse forces execute':'execute selected groups without reuse (full/release or --no-reuse)',cacheDir:o.cacheDir,cacheLayout:cacheLayout(o.cacheDir),diagnostics:{...metrics,selectionSavings:metrics.selectionSavings,cacheHitRate:null},...selection};
 const planWarns=planWarnings({mode:o.mode,diff,selection,metrics});
 if(o.plan){plan.warnings=planWarns;console.log(JSON.stringify(plan,null,2));return 0;}
 if(!selection.selected.length){
  const baseRecord=o.recordBase?{recorded:false,reason:'nothing selected; integration baseline left unchanged'}:undefined;
  console.log(JSON.stringify({...plan,status:'nothing-selected',results:[],warnings:planWarns,...(baseRecord?{baseRecord}:{})},null,2));return 0;
 }
 const wallStart=performance.now();const created=execute(['node','build.mjs']);if(created.status!==0){console.error(created.output);return 1;}
 const layout=cacheLayout(o.cacheDir);fs.mkdirSync(layout.root,{recursive:true});
 const summary=[];let failed=0;const historyBefore=readHistory(o.cacheDir,30);
 for(const group of selection.selected){
  const r=executeGroupWithCache(group,{cwd:root,mode:o.mode,allowReuse:o.reuseAllowed,context:runtime(),diff,cacheDir:o.cacheDir});
  summary.push(r);if(r.status==='failed')failed++;
 }
 const wallMs=Math.round(performance.now()-wallStart);
 const executed=summary.filter(s=>s.status!=='reused');const executedMs=executed.reduce((n,s)=>n+(s.elapsedMs||0),0);
 const executedEstimateSeconds=executed.reduce((n,s)=>n+(s.estimatedSeconds||0),0);
 const eligible=summary.filter(s=>{const g=selection.selected.find(x=>x.id===s.id);return g&&!g.external&&!g.noReuse;});
 const eligibleSeconds=eligible.reduce((n,s)=>n+s.estimatedSeconds,0),reusedSeconds=summary.filter(s=>s.status==='reused').reduce((n,s)=>n+(s.estimatedSeconds||0),0),reusedOriginalMs=summary.filter(s=>s.status==='reused').reduce((n,s)=>n+(s.originalElapsedMs||0),0);
 const cacheHitRate=o.reuseAllowed&&eligibleSeconds>0?reusedSeconds/eligibleSeconds:null;
 const flightWaitMs=summary.reduce((n,s)=>n+(s.flightWaitMs||0),0),flightTimeouts=summary.filter(s=>s.flightTimeout).length;
 const cpuWaitMs=summary.reduce((n,s)=>n+(s.cpuWaitMs||0),0);const budgetInfo=cpuBudgetInfo(root);const cpuBudget={slots:budgetInfo.slots,parallelism:budgetInfo.parallelism,maxGroupWeight:Math.max(0,...summary.map(s=>s.cpuWeight||0))};
 const hashMs={beforeTotal:summary.reduce((n,s)=>n+(s.hashMsBefore||0),0),afterTotal:summary.reduce((n,s)=>n+(s.hashMsAfter||0),0)};
 const diag={...metrics,selectionSavings:metrics.selectionSavings,cacheHitRate,reusedGroups:summary.filter(s=>s.status==='reused').length,executedGroups:executed.length,executedEstimateSeconds,executedActualMs:executedMs,comprehensiveSavings:metrics.referenceSeconds>0?1-executedEstimateSeconds/metrics.referenceSeconds:0,reusedSeconds,cacheSavedSeconds:reusedSeconds,cacheSavedOriginalMs:reusedOriginalMs,eligibleSeconds,wallMs,buildMs:created.elapsedMs,flightWaitMs,cpuWaitMs,cpuBudget,queueWaitMs:flightWaitMs+cpuWaitMs,hashMs,invalidations:summary.map(summarizeInvalidation)};
 const currentHistory={at:new Date().toISOString(),mode:o.mode,head:diff.head,base:diff.base,dirty:diff.dirty,selectedGroups:summary.length,eligibleSeconds,reusedSeconds,executedGroups:executed.length,executedEstimateSeconds,executedActualMs:executedMs,wallMs,cpuWaitMs,cpuSlots:cpuBudget.slots,invalidations:diag.invalidations.filter(x=>x.reason!=='cold')};
 appendHistory(o.cacheDir,currentHistory);const historyForWarn=[...historyBefore.slice(-9),currentHistory];
 const warnings=[...planWarns,...resultWarnings({mode:o.mode,reuseAllowed:o.reuseAllowed,metrics:diag,summaries:summary,history:historyForWarn,flightWaitMs,executedMs,flightTimeouts,cpuWaitMs,cpuBudget})];
 for(const w of warnings)console.log('WARN [efficiency]',w.code,w.message);
 console.log('TEST EFFICIENCY',JSON.stringify({referenceSeconds:diag.referenceSeconds,selectedSeconds:metrics.selectedSeconds,selectionSavings:diag.selectionSavings,cacheEligibleSeconds:eligibleSeconds,cacheHitRate,reusedGroups:diag.reusedGroups,executedGroups:diag.executedGroups,executedActualMs:executedMs,cacheSavedSeconds:reusedSeconds,cacheSavedOriginalMs:reusedOriginalMs,comprehensiveSavings:diag.comprehensiveSavings,queueWaitMs:diag.queueWaitMs,cpuWaitMs,cpuBudget,hashMs,warnings:warnings.length,invalidations:diag.invalidations.map(x=>({group:x.group,reason:x.reason,changedInputs:x.changedInputs.length}))}));
 let baseRecord=null,baseFailed=false;
 if(o.recordBase){
  baseRecord=verifyAndAdvanceBaseline({cwd:root,file:o.baselineFile,mode:o.mode,startDiff:diff,baselineAtStart:o.baselineAtStart,failed,resetBaseline:o.resetBaseline});
  if(!baseRecord.recorded){console.error('ERROR [baseline] '+baseRecord.reason);baseFailed=true;}else console.log('BASELINE RECORDED',baseRecord.record.head);
 }
 console.log('TEST PLAN RESULT',JSON.stringify({mode:o.mode,head:diff.head,base:diff.base,baseSource:o.baseSource,baselineFile:o.baselineFile,baselineHead:o.baselineAtStart?.head||null,selected:summary,skipped:selection.skipped,deferred:selection.deferred,failed,buildMs:created.elapsedMs,diagnostics:diag,warnings,...(baseRecord?{baseRecord}:{})},null,2));
 return failed||baseFailed?1:0;
}
if(process.argv[1]&&path.resolve(process.argv[1])===own){try{process.exitCode=main();}catch(e){console.error(e);process.exitCode=1;}}
