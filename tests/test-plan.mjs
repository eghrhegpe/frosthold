// Selector and evidence-negative contracts. No long simulation and no production fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {matrix,select,diffPaths,dependencies,fingerprint,resultOK,reusable,readBaseline,writeBaseline} from '../tools/test-plan.mjs';
let passed=0;const test=(label,fn)=>{fn();console.log('PASS',label);passed++;};
const ids=(files,mode)=>select(files,mode).selected.map(g=>g.id),must=(files,expected)=>{const chosen=ids(files);for(const x of expected)assert.ok(chosen.includes(x),`${files}: missing ${x}`);};
// Paths from actual historical main commits (do not require a full Git history for routine execution).
const cases=[
 ['5e9d6eb',['src/10-defs-buildings.js','src/12-p2-tools.js'],['zero-start','economy-quick','persistence','challenge-contract','core']],
 ['0e70b0d',['docs/economy-conservation-oracle.md','package.json','tests/economy-conservation.mjs'],['selector','economy-quick','economy-full']],
 ['72e0904',['src/31-placement.js','src/61-game-api.js','experiments/play-cli.mjs','tests/game-api.mjs','tests/scenarios/s42_build_area_placement.py'],['api','site','snapshot','browser-build','browser-build-area','browser-management','browser-controls']],
 ['ba47c5a',['src/61-game-api.js','tests/game-api.mjs','tests/scenarios/s43_build_area_partial_preview.py'],['api','browser-management','browser-controls','browser-build-area']],
 ['49dbcee',['src/31-placement.js','src/62-game-snapshot.js','experiments/game-api.mjs','tests/snapshot.mjs','tests/audit.py'],['api','site','snapshot','persistence','browser-build','browser-build-area','browser-save','browser-management','browser-smoke']],
 ['3f12665',['src/60-persistence-loop.js','tests/snapshot.mjs','experiments/beam-search.mjs'],['snapshot','persistence','api','browser-save']],
 ['cada46d',['src/30-bootstrap-input.js','src/template.html','src/ui/mobile.css','tests/ui_visual_quality.py'],['budget','browser-hud','browser-pages','browser-build','browser-roads','browser-mobile']],
 ['ae791df',['docs/game-api-and-autonomous.md','docs/plot-batch-benchmark.md'],[]],
 ['7b4021c',['docs/game-api-and-autonomous.md','tests/snapshot.mjs'],['snapshot']]
];
for(const [sha,files,expected] of cases)test('historical '+sha,()=>{must(files,expected);if(!expected.length)assert.deepEqual(ids(files),[]);});
test('critical single-file causes do not need coincident test edits',()=>{must(['src/12-p2-tools.js'],['zero-start','economy-quick','challenge-contract']);must(['src/12b-stone.js'],['economy-quick']);must(['src/42-harvest.js'],['economy-quick']);must(['src/61-game-api.js'],['api']);must(['src/62-game-snapshot.js'],['snapshot','persistence','browser-save']);must(['tests/scenarios/s44_mobile_build_area_preview.py'],['browser-build-area','budget']);must(['tests/challenge_golden.json'],['challenge-contract','core']);});
test('changed-domain selector covers unified demolish, mobile planning and snapshot changes',()=>{
 must(['src/31-placement.js','tests/scenarios/s45_unified_demolish.py'],['browser-build','browser-build-area','site','api','budget']);
 must(['src/32-map-input.js','tests/scenarios/s46_interaction_contracts.py'],['browser-mobile','browser-build','browser-roads','budget','site']);
 const snap=ids(['src/62-game-snapshot.js']);assert.ok(snap.includes('snapshot')&&snap.includes('persistence')&&snap.includes('browser-save'));assert.ok(!snap.includes('browser')&&!snap.includes('core'));
 const browser=matrix.groups.find(g=>g.id==='browser');
 assert.ok(!browser.commands.flat().some(x=>x.includes('touch_browser')),'browser group must not keep retired touch_browser entry');
 const auditCmd=id=>matrix.groups.find(g=>g.id===id).commands.find(c=>c.includes('tests/audit.py'));
 assert.ok(auditCmd('browser-build').includes('s45')&&!auditCmd('browser-build').includes('s46'));
 assert.ok(auditCmd('browser-mobile').includes('s46'));
 assert.ok(['s42','s43','s44'].every(x=>auditCmd('browser-build-area').includes(x)));
 assert.ok(['s37','s38'].every(x=>auditCmd('browser-management').includes(x))&&auditCmd('browser-controls').includes('s40'));
});
test('granular browser groups compress hot UI changes without core or full browser',()=>{
 const cases=[
  ['src/35-hud.js',['browser-hud'],60],
  ['src/70-pages.js',['browser-pages','browser-guidance','browser-controls'],180],
  ['src/31-placement.js',['browser-build','browser-build-area','api','site'],200],
  ['src/32-map-input.js',['browser-mobile','browser-roads','browser-build'],150],
  ['src/buildings/bakery.js',['browser-geometry','browser-build'],90],
  ['src/68-lesson-ui.js',['challenge-contract','architecture-isolation','browser-guidance'],90],
  ['src/60-persistence-loop.js',['persistence','snapshot','browser-save'],90],
  ['src/16-fields.js',['fields','browser-farm'],110],
  ['src/12c-building-buffers.js',['browser-production'],140],
  ['src/69-mobile-tools.js',['browser-mobile','browser-hud','browser-build-area'],160],
  ['src/template.html',['browser-hud','browser-pages','browser-build','browser-mobile'],200]
 ];
 for(const [file,expected,max] of cases){
  const s=select([file]);const got=s.selected.map(g=>g.id);const secs=s.selected.reduce((n,g)=>n+g.seconds,0);
  for(const x of expected)assert.ok(got.includes(x),file+' missing '+x+' got '+got.join(','));
  assert.ok(!got.includes('core'),file+' must not trigger core');
  assert.ok(!got.includes('browser'),file+' must not trigger full browser');
  assert.ok(secs<=max,file+' expected '+secs+' <= '+max);
 }
});
test('unknown source and unresolved Git enlarge, never guess safe',()=>{for(const file of ['src/999-unmapped.js','src/16-new-unknown.js','<unresolved-git-diff>','../unsafe']){const p=select([file]);assert.ok(p.unknown.length);assert.ok(p.selected.some(g=>g.id==='core'));assert.ok(p.selected.some(g=>g.id==='browser'));}});
test('release includes unchanged full and long cases with independent axes',()=>{const full=ids([],'full'),rel=ids([],'release');assert.ok(full.every(x=>rel.includes(x)));assert.ok(['release-longrun','release-bootstrap','browser','material-full','economy-full','core'].every(x=>rel.includes(x)));const long=matrix.groups.find(g=>g.id==='release-longrun');assert.deepEqual(long.coverage.years,[1,5,10]);assert.ok(long.commands[0].includes('--years=1,5,10'));});
test('actual result guards reject exit failure, empty, skipped, audit false-green and shortened longrun',()=>{assert.ok(!resultOK(['node','x'],1,'PASS good'));assert.ok(!resultOK(['node','x'],0,''));assert.ok(!resultOK(['node','x'],0,'PASS good\nSKIP rest'));assert.ok(!resultOK(['python3','tests/audit.py'],0,'SUMMARY: 2/3 passed; 1 failed'));assert.ok(!resultOK(['python3','tests/audit.py'],0,'SUMMARY: 0/0 passed; 0 failed'));assert.ok(!resultOK(['node','tests/core.mjs','--longrun'],0,'LONGRUN-SUMMARY []'));assert.ok(!resultOK(['node','tests/core.mjs','--longrun'],0,'LONGRUN-SUMMARY [{"years":5,"freeClean":true,"chalClean":true,"diffs":0,"loadDiffs":0,"final":{"pop":5}}]'));assert.ok(resultOK(['node','tests/core.mjs','--parallel-core'],0,'CORE SUMMARY: 523/523 passed; booted 421 fresh sims'));});
test('heating fuel contract selected and cannot be green with truncated result',()=>{
 must(['tests/heating-fuel.mjs'],['economy-quick']);
 const g=matrix.groups.find(g=>g.id==='economy-quick'),cmd=['node','tests/heating-fuel.mjs'];
 assert.ok(g.commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const summary='HEATING-FUEL-CONTRACTS 5/5 (synthetic, 0 simulated seconds)';
 const complete=[1,2,3,4,5].map(n=>'PASS H'+n+' exact').join('\n')+'\n'+summary;
 assert.ok(!resultOK(cmd,0,'PASS H1 exact'));
 assert.ok(!resultOK(cmd,0,summary));
 assert.ok(!resultOK(cmd,0,complete.replace('PASS H5 exact','')));
 assert.ok(resultOK(cmd,0,complete));
});
test('historical economy sample replay selected; truncated result rejected',()=>{
 const cmd=['node','tests/economy-ledger-snapshot.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=[1,2,3].map(n=>'PASS EL'+n+' exact').join('\n')+'\nECONOMY-LEDGER-SNAPSHOT 3/3';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS EL3 exact','')));
});
test('actual tool coverage contract selected; shortened result rejected',()=>{
 const cmd=['node','tests/tool-coverage.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=[1,2,3,4,5,6,7].map(n=>'PASS C'+n+' exact').join('\n')+'\nTOOL-COVERAGE-CONTRACTS 7/7 (short fixtures)';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS C7 exact','')));
});
test('woodcutter speed contract selected; missing half-coverage result rejected',()=>{
 const cmd=['node','tests/woodcutter-speed.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=[0,1,2].map(n=>'PASS WS1 constant stock '+n+' exact').concat([2,3,4,5,6,7,8].map(n=>'PASS WS'+n+' exact')).join('\n')+'\nWOODCUTTER-SPEED-CONTRACTS 10/10';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS WS1 constant stock 1 exact','')));
});
test('mine speed contract selected; missing legal bootstrap rejected',()=>{
 const cmd=['node','tests/mine-speed.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=[0,1,2].map(n=>'PASS MS1 constant stock '+n+' exact').concat([2,3,4,5,6,7,8].map(n=>'PASS MS'+n+' exact')).join('\n')+'\nMINE-SPEED-CONTRACTS 10/10';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS MS8 exact','')));
});
test('lumber speed contract selected; missing planting result rejected',()=>{
 const cmd=['node','tests/lumber-speed.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=['oak','pine'].flatMap(sp=>[0,1,2].map(n=>'PASS LS1 '+sp+' tools='+n).concat([0,2].map(n=>'PASS LS4 planting '+sp+' tools='+n))).concat(['PASS LS2 exact','PASS LS3 exact']).join('\n')+'\nLUMBER-SPEED-CONTRACTS 12/12';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS LS4 planting oak tools=0','')));
});
test('gather speed contract selected; missing seasonal quota result rejected',()=>{
 const cmd=['node','tests/gather-speed.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=[0,1,2].map(n=>'PASS GS1/'+n).concat([2,3,4,5,6,7,8,9].map(n=>'PASS GS'+n+' exact')).join('\n')+'\nGATHER-SPEED-CONTRACTS 11/11';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS GS5 exact','')));
});
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-plan-'));
try{
 const git=(...a)=>execFileSync('git',a,{cwd:tmp,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim();const write=(f,s)=>{fs.mkdirSync(path.dirname(path.join(tmp,f)),{recursive:true});fs.writeFileSync(path.join(tmp,f),s);};const commit=()=>{git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture');return git('rev-parse','HEAD');};git('init');write('src/12-p2-tools.js','old');write('docs/readme.md','old');const h1=commit();const first=dependencies(tmp);
 test('actual git docs-only commit preserves exact inputs and reports provenance',()=>{write('docs/readme.md','new');const h2=commit();assert.notEqual(h1,h2);assert.deepEqual(diffPaths(h1,tmp).files,['docs/readme.md']);assert.deepEqual(dependencies(tmp),first);});
 test('actual Git rename includes old/new, plus dirty/untracked files',()=>{git('mv','src/12-p2-tools.js','src/new.js');write('src/new.js','changed');write('tests/new.mjs','untracked');const d=diffPaths('HEAD',tmp);assert.ok(d.dirty);assert.deepEqual(d.files,['src/12-p2-tools.js','src/new.js','tests/new.mjs']);assert.notDeepEqual(dependencies(tmp),first);});
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
test('cumulative merge base keeps earlier commit domains and baseline only advances after clean pass',()=>{
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-merge-base-'));
 try{
  const git=(...a)=>execFileSync('git',a,{cwd:repo,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim();
  const write=(f,s)=>{fs.mkdirSync(path.dirname(path.join(repo,f)),{recursive:true});fs.writeFileSync(path.join(repo,f),s);};
  const commit=()=>{git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture');return git('rev-parse','HEAD');};
  git('init');write('src/35-hud.js','v1');write('src/60-persistence-loop.js','v1');const h1=commit();
  write('src/35-hud.js','v2');const h2=commit();
  write('src/60-persistence-loop.js','v2');const h3=commit();
  const merged=diffPaths(h1,repo);assert.equal(merged.base,h1);assert.equal(merged.head,h3);
  assert.deepEqual(merged.files,['src/35-hud.js','src/60-persistence-loop.js']);
  const choices=ids(merged.files);for(const x of ['browser-hud','browser-save','persistence','snapshot'])assert.ok(choices.includes(x),'cumulative merge missing '+x);
  const receipts=path.join(repo,'.test-receipts');assert.equal(readBaseline(receipts),null);
  assert.ok(writeBaseline(receipts,h1,false,true));assert.equal(readBaseline(receipts),h1);
  assert.ok(!writeBaseline(receipts,h2,true,true),'dirty tree must not advance baseline');
  assert.ok(!writeBaseline(receipts,h2,false,false),'failed tests must not advance baseline');
  assert.equal(readBaseline(receipts),h1);assert.ok(writeBaseline(receipts,h2,false,true));assert.equal(readBaseline(receipts),h2);
 }finally{fs.rmSync(repo,{recursive:true,force:true});}
});
const group={id:'sample',commands:[['node','tests/sample.mjs']],coverage:{seed:[11],years:[5],mode:['challenge']}};const key=fingerprint(group,{input:'hash'},{node:'v1'}),text='PASS sample\n',digest=crypto.createHash('sha256').update(text).digest('hex');const receipt={schema:1,status:'passed',fingerprint:key,inputAfter:key,group:'sample',origin:{head:'fixture-head'},ended:new Date().toISOString(),elapsedMs:1,inputs:{input:'hash'},context:{node:'v1'},results:[{argv:group.commands[0],status:0,passed:true,log:'sample.log',logSha256:digest}]};
test('receipt exact match; changed dependency/seed/config, failure, truncation, corrupt log and external are never reusable',()=>{const read=()=>text;assert.ok(reusable(receipt,group,key,read));assert.ok(!reusable(receipt,{...group,external:true},key,read));assert.ok(!reusable({...receipt,status:'failed'},group,key,read));assert.ok(!reusable({...receipt,origin:null},group,key,read));assert.ok(!reusable({...receipt,inputs:{input:'wrong'}},group,key,read));assert.ok(!reusable({...receipt,results:[]},group,key,read));assert.ok(!reusable(receipt,group,key,()=>text+'!'));assert.ok(!reusable(receipt,group,fingerprint(group,{input:'changed'},{node:'v1'}),read));assert.notEqual(key,fingerprint({...group,coverage:{...group.coverage,years:[1]}},{input:'hash'},{node:'v1'}));assert.notEqual(key,fingerprint(group,{input:'hash'},{node:'v2'}));});
console.log(`TEST PLAN CONTRACTS ${passed}/${passed} passed`);
