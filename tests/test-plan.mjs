// Selector and evidence-negative contracts. No long simulation and no production fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {ECONOMY_RECEIPT_CASES,economyLabel} from './economy-receipt-contract.mjs';
import {extractTests,scanTests,scanFiles} from '../tools/dedupe-scan.mjs';
import {runFrontierOracleContracts,runUnifiedFoodOracleContracts} from './zero-frontier-accounting.mjs';
import {matrix,select,diffPaths,dependencies,dependenciesForGroup,fingerprint,resultOK,reusable,checkReuse,readBaseline,writeBaseline,verifyAndAdvanceBaseline,defaultBaselineFile,defaultCacheDir,cacheLayout,executeGroupWithCache,parseOptions,planMetrics,planWarnings,resultWarnings,historyLowHit,runtime,mainWorktreeRoot,baselineLockDir,baselineLockKey,acquireFlightLock} from '../tools/test-plan.mjs';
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
 ['cada46d',['src/30-bootstrap-input.js','src/template.html','src/ui/mobile.css','tests/ui_visual_quality.py'],['budget','browser-hud','browser-pages','browser-build','browser-roads','browser-mobile','browser-visual']],
 ['ae791df',['docs/game-api-and-autonomous.md','docs/plot-batch-benchmark.md'],[]],
 ['7b4021c',['docs/game-api-and-autonomous.md','tests/snapshot.mjs'],['snapshot']]
];
for(const [sha,files,expected] of cases)test('historical '+sha,()=>{must(files,expected);if(!expected.length)assert.deepEqual(ids(files),[]);});
test('F4 terrain and mineral suites preserve focused, formal and unknown coverage',()=>{
 const id='f4-terrain-integration',entry='tests/f4-terrain-integration.mjs';
 assert.deepEqual(matrix.groups.find(g=>g.id===id).commands,[['node',entry]]);
 assert.deepEqual(ids([entry]),[id]);
 const source='src/00-f4-terrain.js';
 assert.deepEqual(select([source]).unknown,[]);
 must([source],[id,'core','browser']);
 for(const p of ['src/00-scenario.js','src/00-scene.js'])must([p],[id,'terrain-parity','persistence']);
 assert.deepEqual(ids(['experiments/F4_TERRAIN_INTEGRATION.md']),[]);
 for(const f of ['experiments/arena-observation.mjs','experiments/play-session.mjs'])assert.deepEqual(ids([f]).sort(),['arena',id].sort());
 must(['experiments/ai-view.mjs'],[id]);
 const mineral='f4-mineral-oracle',entry2='tests/'+mineral+'.mjs';
 assert.deepEqual(ids([entry2]),[mineral]);
 for(const p of [source,'src/00-scenario.js','src/00-scene.js','src/12b-stone.js','src/12-p2-tools.js','src/61-game-api.js','src/60-persistence-loop.js','experiments/economy-accounting.mjs','experiments/game-api.mjs','tests/balance-contracts.mjs'])must([p],[mineral]);
 for(const g of [id,mineral]){
  assert.ok(!ids([],'quick').includes(g));
  for(const mode of ['full','release'])assert.ok(ids([],mode).includes(g));
 }
 const manifest='tests/economy-receipt-contract.mjs';
 assert.deepEqual(ids([manifest]),['selector','economy-quick','economy-full']);
 assert.ok(matrix.groups.find(g=>g.id==='selector').cacheInputs.includes(manifest));
 for(const [command,labels,summary] of [
  [entry,Array.from({length:10},(_,i)=>'F4.T'+(i+1)),'F4 INTEGRATION SUMMARY: 10/10 passed'],
  [entry2,['F4 geology mine','F4 geology stonePit','legacy geology 1','legacy geology 2'],'F4 MINERAL ORACLE SUMMARY: 4/4 passed']
 ]){
  const rows=labels.map(k=>'PASS '+k+' case'),cmd=['node',command];
  const ok=lines=>resultOK(cmd,0,lines.join('\n'));
  assert.ok(ok([...rows,summary]));
  assert.ok(!ok([...rows.slice(1),summary]));
  if(command===entry)assert.ok(!ok([...rows.slice(0,-1),'F4 INTEGRATION SUMMARY: 9/9 passed']),'obsolete F4 receipt without T10 must fail');
  assert.ok(!ok([rows[0],...rows,summary]));
  assert.ok(!ok([summary,...rows]));
 }
 const unknown='src/00-f4-terrain-copy.js';
 assert.deepEqual(select([unknown]).unknown,[unknown]);
 must([unknown],['core','browser']);
});
test('registered test entry points and staged research avoid the unknown-path penalty',()=>{
 const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
 for(const g of matrix.groups.filter(g=>matrix.full.includes(g.id)||matrix.quick.includes(g.id)))for(const [exe,p] of g.commands){
  if(!['node','python3'].includes(exe)||!/^tests\/.+\.(?:mjs|js|py)$/.test(p))continue;
  assert.deepEqual(select([p]).unknown,[],p+' is already registered as an executable test');
 }
 for(const [test,group] of [['farm-task-binding','fields'],['world-identity','persistence'],['warehouse-economy-accounting','industrial-warehouse'],['logistics-hot-snapshot','snapshot']]){
  assert.deepEqual(ids(['tests/'+test+'.mjs']),[group]);
 }
 must(['src/00-scenario.js'],['persistence','terrain-parity']);must(['src/62-game-snapshot.js'],['snapshot','persistence']);
 must(['experiments/economy-accounting.mjs'],['economy-quick','industrial-warehouse']);
 assert.deepEqual(ids(['tests/agriculture-irrigation.mjs']),['irrigation-contract']);
 assert.deepEqual(ids(['tests/fixed-farm-option.mjs']),['api']);
 assert.deepEqual(ids(['tests/workshop-production-utilization.mjs']),['production-facts']);
 must(['src/16-irrigation.js'],['fields','irrigation-contract','economy-quick','browser-farm']);
 const irrigationEntry='tests/agriculture-irrigation.mjs';
 const irrigationRuns=plan=>plan.selected.flatMap(g=>g.commands).filter(([exe,entry])=>exe==='node'&&entry===irrigationEntry).length;
 for(const name of ['45-villager-ai','60-persistence-loop','61-game-api','62-game-snapshot']){
  const plan=select(['src/'+name+'.js']);assert.deepEqual(plan.unknown,[]);
  assert.ok(plan.selected.some(g=>g.id==='irrigation-contract'));assert.equal(irrigationRuns(plan),1);
 }
 for(const mode of ['full','release'])assert.equal(irrigationRuns(select([],mode)),1,mode);
 assert.equal(irrigationRuns(select([],'quick')),0);
 assert.equal(matrix.groups.filter(g=>matrix.reference.includes(g.id)).flatMap(g=>g.commands).filter(([exe,entry])=>exe==='node'&&entry===irrigationEntry).length,1);
 assert.deepEqual(select(['src/16-irrigation.js']).unknown,[]);
 assert.deepEqual(ids(['experiments/f3-production-parity.mjs']),['terrain-parity']);
 const f3=matrix.groups.find(g=>g.id==='terrain-parity').commands[0];
 const receipt={schema:'frosthold-f3-production-parity-v1',pass:true,results:{exactParityWithCalibratedF3:true,deterministic:true,legacy36:{reloadedOriginalGridAndTrees:true},default22:{legacy22:true}}};
 assert.ok(resultOK(f3,0,JSON.stringify(receipt)));
 assert.ok(!resultOK(f3,0,JSON.stringify({...receipt,pass:false})));
 for(const script of ['experiments/staged-growth.mjs','experiments/stage-1-5-to-8.mjs']){
  assert.deepEqual(ids([script]),['selector']);execFileSync(process.execPath,['--check',path.join(root,script)]);
 }
 const fixture='experiments/fixtures/staged-growth-seed11.json';
 assert.deepEqual(ids([fixture]),['selector']);
 const historical=JSON.parse(fs.readFileSync(path.join(root,fixture),'utf8'));
 assert.equal(historical.kind,'staged-growth-candidate');
 assert.match(historical.source,/^[0-9a-f]{40}$/);
 assert.ok(historical.stages.length&&Array.isArray(historical.actions));
 for(const p of ['tests/agriculture-irrigation-new.mjs','src/16-irrigation-new.js','experiments/f3-production-parity.mjs.bak']){
  const s=select([p]);assert.deepEqual(s.unknown,[p]);assert.ok(s.selected.some(g=>g.id==='browser'));assert.ok(s.selected.some(g=>g.id==='core'));
 }
});
test('known industry economics research selects short validation, unknown neighbours stay fail safe',()=>{
 const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
 const scripts=['experiments/industry-economics-model.mjs','experiments/industry-economics-scenarios.mjs','experiments/industry-stage-anchors.mjs','experiments/zero-frontier-research.mjs','experiments/zero-frontier-accounting.mjs','tests/zero-frontier-accounting.mjs'];
 const fixtures=[['experiments/fixtures/industry-economics/model.json','economic-design-model-not-golden','runtime'],['experiments/fixtures/industry-economics/scenarios.json','economic-design-live-scenarios-not-golden','scenarios'],['experiments/fixtures/industry-economics/stage-anchors.json','experimental-stage-anchors-not-golden','original'],['experiments/fixtures/industry-economics/zero-frontier.json','zero-resource-frontier-experiment-not-golden','infrastructure'],['experiments/fixtures/industry-economics/zero-frontier-layout.json','zero-resource-frontier-layout-study-not-golden','infrastructure'],['experiments/fixtures/industry-economics/zero-frontier-tool-chain.json','zero-resource-frontier-tool-chain-not-golden','infrastructure'],['experiments/fixtures/industry-economics/zero-frontier-tool-chain-quote-fixed.json','zero-resource-frontier-fixed-mature-quote-study-not-golden','infrastructure'],['experiments/fixtures/industry-economics/zero-frontier-checkpoint-and-forge-capital.json','zero-resource-frontier-checkpoint-and-forge-capital-study-not-golden','infrastructure'],['experiments/fixtures/industry-economics/zero-frontier-unified-food.json','zero-resource-unified-forest-fish-farm-not-golden','infrastructure'],['experiments/fixtures/industry-economics/zero-frontier-anchor-c.json','zero-resource-unified-anchor-c-not-golden','infrastructure']];
 const materialDoc='docs/material-unit-price-migration.md';
 const known=[...scripts,...fixtures.map(([p])=>p),materialDoc];
 for(const p of known){assert.deepEqual(ids([p]),['selector','budget']);assert.deepEqual(select([p]).unknown,[]);}
 assert.deepEqual(ids(known),['selector','budget']);
 for(const p of scripts)execFileSync(process.execPath,['--check',path.join(root,p)]);
 const modelInputs=dependenciesForGroup(matrix.groups.find(g=>g.id==='selector'),root);
 for(const p of ['experiments/game-api.mjs','experiments/labor-ledger.mjs','experiments/economy-accounting.mjs','frosthold-threejs.html',materialDoc]){
  assert.match(modelInputs[p],/^[0-9a-f]{64}$/,p+' must be hashed for live research validation');
 }

 for(const [p,kind,key] of fixtures){const data=JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));assert.equal(data.kind,kind);assert.ok(data[key]&&typeof data[key]==='object'&&!Array.isArray(data[key]));}
 const stage=JSON.parse(fs.readFileSync(path.join(root,'experiments/fixtures/industry-economics/stage-anchors.json'),'utf8'));
 assert.match(stage.sourceTree,/^[0-9a-f]{40}$/);assert.match(stage.designBasis,/^[0-9a-f]{40}$/);
 assert.deepEqual(stage.candidates.map(a=>a.name),['light','heavy']);assert.equal(stage.maps.length,5);
 const runs=stage.partialLive.observations;
 assert.deepEqual(runs.map(a=>a.seed+':'+a.mode).sort(),['11:current','11:heavy-gather-only','37:current','37:heavy-gather-only']);
 assert.ok(runs.every(a=>Math.abs(a.seconds-360)<1e-5&&Array.isArray(a.actions)&&a.periods.length===4));
 // Historical research schema only: do not use its recorded food/health values as goldens.
 const frontier=JSON.parse(fs.readFileSync(path.join(root,'experiments/fixtures/industry-economics/zero-frontier.json'),'utf8'));
 assert.match(frontier.base,/^[0-9a-f]{40}$/);assert.match(frontier.sourceTree,/^[0-9a-f]{40}$/);
 const arms=frontier.runs;assert.equal(arms.length,8);
 const keys=arms.map(r=>[r.seed,r.mode,r.policy,r.limit].join(':'));
 assert.equal(new Set(keys).size,8);assert.equal(arms.filter(r=>r.limit===120).length,2);assert.equal(arms.filter(r=>r.limit===360).length,6);
 assert.ok(arms.every(r=>r.initialSites.length===1&&r.initialSites[0].type==='hall'&&r.initialSites[0].progress===0&&
  r.initialSites[0].cost===0&&Object.values(r.initial).every(v=>v===0)&&Object.values(r.initialFoodTypes).every(v=>v===0)&&Array.isArray(r.actions)));
 assert.ok(frontier.stoneProbe.quantityVisible>=1&&frontier.stoneProbe.quantityVisible<=3&&frontier.stoneProbe.delivered===frontier.stoneProbe.quantityVisible);
 const layouts=JSON.parse(fs.readFileSync(path.join(root,'experiments/fixtures/industry-economics/zero-frontier-layout.json'),'utf8'));
 assert.match(layouts.productionBasis,/^[0-9a-f]{40}$/);assert.deepEqual(layouts.rounds.map(r=>r.runs.length),[4,2]);
 for(const round of layouts.rounds){assert.match(round.testedResearchHead,/^[0-9a-f]{40}$/);assert.match(round.testedSourceTree,/^[0-9a-f]{40}$/);assert.ok(round.runs.every(r=>r.limit===360&&r.periods.length===4&&Array.isArray(r.actions)&&r.actions.every(a=>typeof a.ok==='boolean')&&Object.values(r.initial).every(v=>v===0)&&Object.values(r.initialFoodTypes).every(v=>v===0)&&r.initialSites.length===1&&r.initialSites[0].type==='hall'&&r.initialSites[0].progress===0&&/^[0-9a-f]{64}$/.test(r.variantSourceSha256)&&Math.abs(r.metrics.earlyFoodShortfallSeconds+r.metrics.laterFoodShortfallSeconds-r.periods.reduce((n,p)=>n+p.foodShortfallSeconds,0))<.005));}
 for(const seed of [11,37]){const arms=layouts.rounds.flatMap(round=>round.runs.filter(r=>r.seed===seed));assert.equal(arms.length,3);assert.deepEqual(arms.map(r=>r.layout),['stock','near-60','near-60']);assert.deepEqual(arms.map(r=>r.policy),['local-floor','local-floor','field-first']);for(const k of ['trees','rockCells','rockUnits','rockHash'])assert.ok(arms.every(r=>r.initialMap[k]===arms[0].initialMap[k]));assert.equal(arms[1].variantSourceSha256,arms[2].variantSourceSha256);assert.deepEqual(arms[1].initialMap.layoutPlan,arms[2].initialMap.layoutPlan);}
 const tools=JSON.parse(fs.readFileSync(path.join(root,'experiments/fixtures/industry-economics/zero-frontier-tool-chain.json'),'utf8'));
 assert.match(tools.productionBasis,/^[0-9a-f]{40}$/);assert.match(tools.base,/^[0-9a-f]{40}$/);assert.match(tools.sourceTree,/^[0-9a-f]{40}$/);assert.deepEqual(tools.runs.map(r=>r.seed),[11,37]);
 for(const r of tools.runs){assert.equal(r.limit,720);assert.equal(r.periods.length,8);assert.deepEqual(r.periods.map(p=>p.year+':'+p.season),['1:0','1:1','1:2','1:3','2:0','2:1','2:2','2:3']);assert.ok(Object.values(r.initial).every(v=>v===0)&&Object.values(r.initialFoodTypes).every(v=>v===0)&&r.initialSites.length===1&&r.initialSites[0].type==='hall'&&r.initialSites[0].progress===0);assert.match(r.variantSourceSha256,/^[0-9a-f]{64}$/);assert.ok(r.phaseEvidence.firstYearLive&&r.phaseEvidence.end&&Array.isArray(r.phaseEvidence.treeTransitions)&&Array.isArray(r.phaseEvidence.sourceReceipts)&&r.phaseEvidence.negativeControls.every(n=>n.ok===false&&n.unchanged));assert.ok(Math.abs(r.metrics.earlyFoodShortfallSeconds+r.metrics.laterFoodShortfallSeconds-r.periods.reduce((n,p)=>n+p.foodShortfallSeconds,0))<.005);}
 assert.equal(runFrontierOracleContracts(),30); // Independent short source/recipe positive and fault controls.
 const fixed=JSON.parse(fs.readFileSync(path.join(root,'experiments/fixtures/industry-economics/zero-frontier-tool-chain-quote-fixed.json'),'utf8'));
 assert.match(fixed.productionBasis,/^[0-9a-f]{40}$/);assert.deepEqual(fixed.rounds.map(r=>r.runs.map(a=>a.seed)),[[11,37],[11]]);assert.equal(fixed.rounds[0].testedSourceTree,fixed.rounds[1].testedSourceTree);
 for(const round of fixed.rounds){assert.match(round.testedResearchHead,/^[0-9a-f]{40}$/);assert.match(round.testedSourceTree,/^[0-9a-f]{40}$/);for(const r of round.runs){assert.equal(r.limit,720);assert.equal(r.periods.length,8);assert.ok(r.initialSites.length===1&&r.initialSites[0].type==='hall'&&r.initialSites[0].progress===0&&Object.values(r.initial).every(v=>v===0)&&Object.values(r.initialFoodTypes).every(v=>v===0));assert.match(r.variantSourceSha256,/^[0-9a-f]{64}$/);assert.ok(r.phaseEvidence.firstYearLive&&r.phaseEvidence.end&&Array.isArray(r.phaseEvidence.sourceReceipts)&&r.phaseEvidence.negativeControls.every(n=>n.ok===false&&n.unchanged));assert.ok(Math.abs(r.metrics.earlyFoodShortfallSeconds+r.metrics.laterFoodShortfallSeconds-r.periods.reduce((n,p)=>n+p.foodShortfallSeconds,0))<.005);}}
 assert.equal(fixed.rounds[0].runs[0].variantSourceSha256,fixed.rounds[1].runs[0].variantSourceSha256);assert.equal(fixed.rounds[0].runs[0].phaseEvidence.strategy,'wood-first');assert.equal(fixed.rounds[1].runs[0].phaseEvidence.strategy,'stone-first');
 const checkpoint=JSON.parse(fs.readFileSync(path.join(root,'experiments/fixtures/industry-economics/zero-frontier-checkpoint-and-forge-capital.json'),'utf8'));
 assert.match(checkpoint.productionBasis,/^[0-9a-f]{40}$/);assert.equal(checkpoint.rounds.length,2);const [a,b]=checkpoint.rounds;
 assert.ok([a,b].every(r=>/^[0-9a-f]{40}$/.test(r.testedResearchHead)&&/^[0-9a-f]{40}$/.test(r.testedSourceTree)&&r.run.seed===11&&r.run.phaseEvidence.strict720.state.time===720));
 assert.equal(a.testedSourceTree,b.testedSourceTree);assert.equal(a.run.variantSourceSha256,b.run.variantSourceSha256);assert.deepEqual(a.run.phaseEvidence.firstYearLive,b.run.phaseEvidence.firstYearLive);assert.equal(a.run.phaseEvidence.strategy,'stone-first');assert.equal(b.run.phaseEvidence.strategy,'forge-reserve');
 for(const round of [a,b]){const r=round.run,c=r.phaseEvidence.checkpoint720;assert.ok(Object.values(r.initial).every(v=>v===0)&&Object.values(r.initialFoodTypes).every(v=>v===0)&&r.initialSites.length===1&&r.initialSites[0].type==='hall'&&r.initialSites[0].progress===0);for(const file of [c.native,c.snapshot]){assert.match(file.sha256,/^[0-9a-f]{64}$/);assert.ok(file.bytes>0);assert.match(file.file,/^seed-11-(stone-first|forge-reserve)-t720-(native|snapshot)\.json$/);}assert.ok(Array.isArray(r.phaseEvidence.nativeGroundLotsAt720)&&Array.isArray(r.phaseEvidence.capitalBudgets));assert.ok(typeof c.nativeCold.compare.equal==='boolean'&&typeof c.branchRestore.compare.equal==='boolean'&&typeof c.liveStillExact.equal==='boolean');}
 const resume=checkpoint.restoredContinuation.receipt;assert.equal(resume.sourceTree,a.testedSourceTree);assert.equal(resume.variantSourceSha256,a.run.variantSourceSha256);assert.ok(resume.actualElapsed>=780&&resume.actualElapsed<=810);assert.ok(typeof resume.exactRestore==='boolean'&&typeof resume.compared780.sameObservedState==='boolean'&&typeof resume.linkedLot==='boolean');if(resume.linkedLot){assert.equal(resume.drop.lotId,resume.arrival.id);assert.equal(resume.arrival.deliveryDelta.tools,1);}
 const unified=JSON.parse(fs.readFileSync(path.join(root,'experiments/fixtures/industry-economics/zero-frontier-unified-food.json'),'utf8'));
 assert.equal(runUnifiedFoodOracleContracts(),14);
 assert.match(unified.sourceTree,/^[0-9a-f]{40}$/);assert.match(unified.base,/^[0-9a-f]{40}$/);
 assert.equal(unified.study.formalRulesChanged,false);assert.deepEqual(unified.study.seasonPersonFood,[1.6,1.6,1.6,3.2]);
 assert.deepEqual(unified.runs.map(r=>[r.seed,r.policy]),[11,37].flatMap(seed=>['forest','fishing','farm'].map(route=>[seed,route])));
 for(const seed of [11,37]){
  const arms=unified.runs.filter(r=>r.seed===seed),first=arms[0];
  for(const r of arms){assert.equal(r.actualElapsed,360);assert.equal(r.variantSourceSha256,first.variantSourceSha256);assert.equal(r.foodEvidence.initialTerrainSha,first.foodEvidence.initialTerrainSha);assert.equal(r.foodEvidence.initialTreeSha,first.foodEvidence.initialTreeSha);
   assert.deepEqual(r.periods.map(p=>p.season),[0,1,2,3]);assert.ok(Object.values(r.initial).every(v=>v===0)&&Object.values(r.initialFoodTypes).every(v=>v===0)&&r.initialSites.length===1&&r.initialSites[0].progress===0);
   assert.ok(Math.abs(r.metrics.earlyFoodShortfallSeconds+r.metrics.laterFoodShortfallSeconds-r.periods.reduce((n,p)=>n+p.foodShortfallSeconds,0))<.005);
   assert.ok(typeof r.foodEvidence.oracle.failures==='number'&&Array.isArray(r.foodEvidence.seasonQuotas)&&r.foodEvidence.seasonQuotas.length===4);
   assert.ok(r.metrics.dailyConsumed<=r.metrics.dailyRequested+1e-6&&r.metrics.raidConsumed<=r.metrics.raidRequested+1e-6);
   assert.ok(['gather','fisher','farm'].every(k=>typeof r.foodEvidence.industries[k].delivered==='number'));
  }
 }
 const fishContract=unified.fishContract.receipt;assert.equal(fishContract.sourceTree,unified.sourceTree);assert.equal(fishContract.variantSourceSha256,unified.runs[0].variantSourceSha256);assert.equal(fishContract.duplicateRejectedSnapshotEqual,true);assert.equal(fishContract.save.coldLedgerEqual,true);assert.equal(fishContract.save.coldRemainingEqual,true);assert.deepEqual(fishContract.beforeRemove,fishContract.afterRemove);assert.equal(fishContract.next.key,fishContract.last.key+1);
 const anchorC=JSON.parse(fs.readFileSync(path.join(root,'experiments/fixtures/industry-economics/zero-frontier-anchor-c.json'),'utf8'));
 assert.equal(anchorC.foodAnchor,'C');assert.deepEqual(anchorC.anchorDesign,{quarterFood:[2,2,2,4],annualFood:10,barley:10,beans:8});assert.equal(anchorC.sourceTree,unified.sourceTree);
 assert.equal(anchorC.study.historicalD.receiptSha256,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,anchorC.study.historicalD.fixture))).digest('hex'));
 assert.deepEqual(anchorC.runs.map(r=>[r.seed,r.policy]),[11,37].flatMap(seed=>['forest','farm'].map(route=>[seed,route])));
 for(const r of anchorC.runs){
  const d=unified.runs.find(a=>a.seed===r.seed&&a.policy===r.policy);
  assert.equal(r.actualElapsed,360);assert.match(r.variantSourceSha256,/^[0-9a-f]{64}$/);assert.notEqual(r.variantSourceSha256,d.variantSourceSha256);
  assert.equal(r.pairComparison.historicalDSourceSha256,d.variantSourceSha256);assert.ok(Object.entries(r.pairComparison).filter(([k])=>k!=='historicalDSourceSha256').every(([,v])=>v===true));
  assert.deepEqual(r.initialMap,d.initialMap);assert.deepEqual(r.actions,d.actions);assert.deepEqual(r.totalDelivered,d.totalDelivered);
  assert.equal(r.foodEvidence.initialTerrainSha,d.foodEvidence.initialTerrainSha);assert.equal(r.foodEvidence.initialTreeSha,d.foodEvidence.initialTreeSha);
  assert.equal(r.metrics.firstActualFoodSec,d.metrics.firstActualFoodSec);assert.deepEqual(r.metrics.sowEvents,d.metrics.sowEvents);assert.deepEqual(r.metrics.harvestEvents,d.metrics.harvestEvents);
  assert.ok(r.metrics.harvestEvents.every(e=>e.crop==='beans'));assert.ok(Object.values(r.initial).every(v=>v===0)&&Object.values(r.initialFoodTypes).every(v=>v===0)&&r.initialSites.length===1&&r.initialSites[0].progress===0);
  assert.deepEqual(r.periods.map(p=>p.season),[0,1,2,3]);assert.ok(Math.abs(r.metrics.earlyFoodShortfallSeconds+r.metrics.laterFoodShortfallSeconds-r.periods.reduce((n,p)=>n+p.foodShortfallSeconds,0))<.005);
  assert.ok(Math.abs(r.metrics.dailyRequested-r.periods.reduce((n,p)=>n+p.foodRequested.daily,0))<.005);assert.ok(r.metrics.dailyConsumed<=r.metrics.dailyRequested+1e-6&&r.metrics.raidConsumed<=r.metrics.raidRequested+1e-6);
 }
 // Research evidence shape and provenance, not a requirement to reproduce historical outcomes.
 const selector=matrix.groups.find(g=>g.id==='selector');for(const p of known)assert.ok(selector.cacheInputs.includes(p));
 for(const p of ['experiments/material-price-model-extra.mjs','experiments/material-price-model.mjs.bak','experiments/industry-economics-other.mjs','experiments/fixtures/industry-economics/other.json','experiments/fixtures/industry-economics/model.json.bak','experiments/industry-stage-anchors-extra.mjs','experiments/fixtures/industry-economics/stage-anchors.json.bak','experiments/zero-frontier-other.mjs','experiments/fixtures/industry-economics/zero-frontier.json.bak','experiments/fixtures/industry-economics/zero-frontier-layout.json.bak','experiments/fixtures/industry-economics/zero-frontier-tool-chain.json.bak','experiments/fixtures/industry-economics/zero-frontier-tool-chain-quote-fixed.json.bak','experiments/fixtures/industry-economics/zero-frontier-checkpoint-and-forge-capital.json.bak','experiments/fixtures/industry-economics/zero-frontier-unified-food.json.bak','experiments/fixtures/industry-economics/zero-frontier-anchor-c.json.bak','experiments/zero-frontier-accounting-extra.mjs']){
  const mixed=select([...known,p]);assert.deepEqual(mixed.unknown,[p]);for(const id of [...matrix.full,'browser'])assert.ok(mixed.selected.some(g=>g.id===id));
 }
 // The exact research mapping cannot suppress production/shared-dependency selection.
 for(const p of ['src/49-economy.js','src/12-p2-tools.js','experiments/game-api.mjs']){
  const before=ids([p]),after=ids([...known,p]);for(const id of before)assert.ok(after.includes(id),`${p}: lost ${id}`);
 }
});
test('shared test oracle changes select real short consumers and report pending formal gates',()=>{
 const repo=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
 const allGroups=files=>select(files).selected.map(g=>g.id);
 const balance='tests/balance-contracts.mjs',accounting='experiments/economy-accounting.mjs',ledger='experiments/labor-ledger.mjs',equivalence='tests/equivalence.mjs';
 const paths=[balance,accounting,ledger,equivalence];
 const rules=matrix.groups.find(g=>g.id==='rules');
 assert.ok(rules.commands.some(a=>JSON.stringify(a)===JSON.stringify(['node','tests/house-upgrade.mjs'])));
 assert.deepEqual(allGroups(['tests/house-upgrade.mjs']),['rules']);
 assert.deepEqual(allGroups([balance]),['f4-mineral-oracle','production-readiness','production-facts','economy-quick','industry-graph','rules']);
 assert.deepEqual(allGroups([accounting]),['selector','f4-mineral-oracle','industrial-warehouse','economy-quick','labor-ledger','api']); // AC4 now observes real clearing sources through the shared ledger.
 assert.deepEqual(allGroups([ledger]),['economy-quick','labor-ledger','api']);
 assert.deepEqual(allGroups(['experiments/labor-capacity.mjs']),['economy-quick','labor-ledger']);
 assert.ok(matrix.groups.find(g=>g.id==='selector').cacheInputs.includes(accounting));
 assert.ok(allGroups([equivalence]).includes('core'),'existing actual T59 gate must not be shortened');
 const pending=(p,mode='changed')=>select([p],mode).deferred.map(g=>[g.id,g.requiredMode]);
 assert.deepEqual(pending(balance),[['core','full'],['economy-full','full']]);
 assert.deepEqual(pending(accounting),[['economy-full','full']]);
 assert.deepEqual(pending(equivalence),[['release-longrun','release']]);
 assert.deepEqual(pending(balance,'full'),[]);assert.deepEqual(pending(accounting,'full'),[]);
 assert.deepEqual(pending(equivalence,'full'),[['release-longrun','release']]);
 for(const p of paths){
  assert.deepEqual(pending(p,'release'),[]);const plan=select([p]);
  for(const d of plan.deferred){
   assert.ok(plan.skipped.some(s=>s.id===d.id&&s.status==='pending-formal-gate'&&s.reason.includes('no new pass claim')));
   assert.ok(!plan.selected.some(g=>g.id===d.id));
   const group=matrix.groups.find(g=>g.id===d.id),hash=changed=>({hash:file=>file===p?changed:'same'});
   // Actual group dependency closure, not a guessed flag: old formal receipt key
   // cannot satisfy the new helper bytes even if ordinary changed mode skips it.
   const before=dependenciesForGroup(group,repo,hash('before')),after=dependenciesForGroup(group,repo,hash('after'));
   assert.ok(Object.hasOwn(before,p));assert.notEqual(fingerprint(group,before,{}),fingerprint(group,after,{}));
   assert.ok(select([],d.requiredMode).selected.some(g=>g.id===d.id));
  }
 }
 assert.deepEqual(select([balance,'tests/core.mjs','tests/economy-conservation.mjs']).deferred,[],'selected consumer may not also be pending');
 assert.equal(parseOptions(['full','--plan'],{cwd:repo}).reuseAllowed,false);
 assert.equal(parseOptions(['release','--plan'],{cwd:repo}).reuseAllowed,false);
 // Direct reverse imports in test files must name a runnable short group or a
 // reported pending formal consumer, not disappear behind a mapped helper path.
 for(const p of paths){
  const basename=path.basename(p),s=select([p]),accounted=new Set([...s.selected,...s.deferred].map(g=>g.id));
  const files=fs.readdirSync(path.join(repo,'tests')).filter(f=>f.endsWith('.mjs')&&f!=='test-plan.mjs');
  for(const f of files){
   if(f==='ui-copy-contract.mjs')continue; // shared UI copy fixture exercised by core T12.3m, not a standalone runnable group
   const src=fs.readFileSync(path.join(repo,'tests',f),'utf8');
   if(!src.split('\n').some(line=>/^import\b/.test(line)&&line.includes(basename)))continue;
   const consumers=f==='longrun.mjs'?['release-longrun']:matrix.groups.filter(g=>g.commands.some(a=>a.includes('tests/'+f))).map(g=>g.id);
   // core.mjs also hosts special short commands which do not use every imported
   // oracle. Its actual baseline/equivalence consumer is the core group.
   const ids=f==='core.mjs'?['core']:consumers;
   assert.ok(ids.length,p+' imported by orphan '+f);assert.ok(ids.every(id=>accounted.has(id)),p+' missing consumer '+f+': '+ids.join(','));
  }
 }
 const invalid={...matrix,rules:[{match:'^target$',groups:[],deferGroups:['not-a-formal-group'],reason:'invalid'}]};
 assert.throws(()=>select(['target'],'changed',invalid),/deferred group has no formal gate/);
});
test('critical single-file causes do not need coincident test edits',()=>{must(['src/12-p2-tools.js'],['zero-start','economy-quick','challenge-contract']);must(['src/12b-stone.js'],['economy-quick']);must(['src/42-harvest.js'],['economy-quick']);must(['src/61-game-api.js'],['api']);must(['src/52-lesson-diagnostics.js'],['api']);must(['src/62-game-snapshot.js'],['snapshot','persistence','browser-save']);must(['tests/scenarios/s44_mobile_build_area_preview.py'],['browser-build-area','budget']);must(['tests/challenge_golden.json'],['challenge-contract','core']);});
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
 assert.ok(auditCmd('browser-world').includes('s48'));
 assert.ok(auditCmd('browser-panels').includes('s49'));
 assert.ok(auditCmd('browser-inspector').includes('s50'));
 assert.ok(auditCmd('browser-visual').includes('s51'));
 assert.ok(auditCmd('browser-save').includes('s52'));
 assert.ok(auditCmd('browser-geometry').includes('s53')&&!matrix.groups.find(g=>g.id==='browser-geometry').commands.flat().some(x=>x.includes('check_align')));
 assert.ok(!auditCmd('browser').includes('first30_browser')&&!auditCmd('browser').includes('check_align'));
 must(['tests/scenarios/s48_world_lifecycle.py'],['browser-world','budget']);
 must(['tests/scenarios/s49_hud_panels.py'],['browser-panels','budget']);
 must(['tests/scenarios/s50_inspector_catalog.py'],['browser-inspector','budget']);
 must(['tests/scenarios/s51_ui_visual_quality.py'],['browser-visual','budget']);
 must(['tests/scenarios/s52_first30_entry.py'],['browser-save','budget']);
 must(['tests/scenarios/s53_building_align.py'],['browser-geometry','budget']);
 must(['tests/ui_visual_quality.py'],['browser-visual','budget']);
 must(['tests/first30_browser.py'],['browser-save','budget']);
 must(['tests/world_manager.py'],['browser-world','budget']);
 must(['tests/quick_panels.py'],['browser-panels','budget']);
 must(['tests/inspect_browser.py'],['browser-inspector','budget']);
 must(['tests/check_align.py'],['browser-geometry','budget']);
});
test('granular browser groups compress hot UI changes without core or full browser',()=>{
 const cases=[
  ['src/35-hud.js',['browser-hud'],60],
  ['src/70-pages.js',['browser-pages','browser-guidance','browser-controls','browser-world','browser-hud'],240],
  ['src/31-placement.js',['browser-build','browser-build-area','api','site'],200],
  ['src/32-map-input.js',['browser-mobile','browser-roads','browser-build'],150],
  ['src/buildings/bakery.js',['browser-geometry','browser-build'],90],
  ['src/68-lesson-ui.js',['challenge-contract','architecture-isolation','browser-guidance'],90],
  ['src/60-persistence-loop.js',['persistence','snapshot','browser-save'],90],
  ['src/16-fields.js',['fields','browser-farm','browser-inspector'],140],
  ['src/12c-building-buffers.js',['browser-production'],140],
  ['src/69-mobile-tools.js',['browser-mobile','browser-hud','browser-build-area','browser-panels'],230],
  ['src/template.html',['browser-hud','browser-pages','browser-build','browser-mobile'],200]
 ];
 for(const [file,expected,max] of cases){
  const s=select([file]);const got=s.selected.map(g=>g.id);
  // Keep the historical UI/browser/regression ceiling unchanged. New
  // independently verified native information contracts have their own small
  // additive budget; do not hide them inside the old estimated seconds.
  const nativeInfo=new Set(['production-facts','site-spatial-facts','road-facts','food-forecast','housing-info']);
  let secs=s.selected.filter(g=>!nativeInfo.has(g.id)).reduce((n,g)=>n+g.seconds,0);
  // Named additive field checks retain the original budget and execute once,
  // even when a source/restore-only diff needs the small irrigation group.
  const extensions=[
   ['tests/seasonal-field-handoff.mjs',12,'fields'],
   ['tests/farm-task-binding.mjs',1,'fields'],
   ['tests/agriculture-cistern.mjs',1,'fields'],
   ['tests/agriculture-irrigation.mjs',5,'irrigation-contract']
  ];
  let extensionSeconds=0;
  for(const [entry,seconds,owner] of extensions){
   const group=s.selected.find(g=>g.id===owner);if(!group)continue;
   assert.equal(group.commands.filter(c=>c.length===2&&c[0]==='node'&&c[1]===entry).length,1,entry+' must execute exactly once');
   extensionSeconds+=seconds;
  }
  if(got.includes('fields'))assert.ok(s.selected.find(g=>g.id==='fields').seconds-14<=15,'legacy field budget');
  if(got.includes('irrigation-contract'))assert.equal(s.selected.find(g=>g.id==='irrigation-contract').seconds,5);
  assert.ok(extensionSeconds<=19);assert.ok(secs<=max+extensionSeconds,file+' total with named field extensions exceeds budget');
  secs-=extensionSeconds;
  const added=s.selected.filter(g=>nativeInfo.has(g.id)).reduce((n,g)=>n+g.seconds,0);
  assert.ok(added<=19,file+' added information checks exceed 19 estimate seconds: '+added);
  for(const x of expected)assert.ok(got.includes(x),file+' missing '+x+' got '+got.join(','));
  assert.ok(!got.includes('core'),file+' must not trigger core');
  assert.ok(!got.includes('browser'),file+' must not trigger full browser');
  assert.ok(secs<=max,file+' expected '+secs+' <= '+max);
 }
});
test('unknown source and unresolved Git enlarge, never guess safe',()=>{for(const file of ['src/999-unmapped.js','src/16-new-unknown.js','<unresolved-git-diff>','../unsafe']){const p=select([file]);assert.ok(p.unknown.length);assert.ok(p.selected.some(g=>g.id==='core'));assert.ok(p.selected.some(g=>g.id==='browser'));}});
test('full browser audit folds only matching scoped subsets and requires execution evidence',()=>{
 const paths=['src/999-unmapped.js','src/35-hud.js','src/31-placement.js'];
 const plan=select(paths),browser=plan.selected.find(g=>g.id==='browser');
 const folded=plan.skipped.filter(g=>g.coveredBy==='browser');
 assert.deepEqual(folded.map(g=>g.id),['browser-hud','browser-build','browser-build-area']);
 assert.ok(folded.every(g=>g.reasons.length&&/no independent pass claim/.test(g.reason)));
 const names=folded.flatMap(g=>g.scenarios),cmd=browser.commands[0];
 assert.deepEqual(cmd,['python3','tests/audit.py','frosthold-threejs.html','--require-scenarios='+names.join(',')]);
 assert.deepEqual(browser.covers,folded.map(g=>g.id));
 const independently=select(paths.slice(1));
 assert.ok(names.every(n=>independently.selected.some(g=>g.commands.some(c=>c.includes(n)))));
 for(const g of folded)assert.ok(!plan.selected.some(x=>x.id===g.id));
 const reference=structuredClone(matrix);
 const hud=reference.groups.find(g=>g.id==='browser-hud');
 const negative=(alter)=>{
  const custom=structuredClone(reference);alter(custom.groups.find(g=>g.id==='browser-hud'));
  assert.ok(select(paths,'changed',custom).selected.some(g=>g.id==='browser-hud'));
 };
 negative(g=>g.commands[0][2]='alternate.html');
 negative(g=>g.commands.push(['node','other.mjs']));
 negative(g=>g.commands[0].push('--different-mode'));
 negative(g=>g.commands[0].push('s13'));
 negative(g=>g.external=false);
 negative(g=>g.coverage.seeds=[37]);
 assert.deepEqual(ids([],'full').filter(id=>id.startsWith('browser')),[]);
 assert.deepEqual(select([],'release').selected.find(g=>g.id==='browser').commands,matrix.groups.find(g=>g.id==='browser').commands);
 assert.deepEqual(select(['src/35-hud.js']).selected.find(g=>g.id==='browser-hud').commands,hud.commands);
 const green='SUMMARY: 15/15 passed; 0 failed (1.0s)\n';
 const receipt='AUDIT REQUIRED '+JSON.stringify(names)+'\n';
 assert.ok(resultOK(cmd,0,green+receipt));
 assert.ok(!resultOK(cmd,0,green));
 assert.ok(!resultOK(cmd,0,green+'AUDIT REQUIRED '+JSON.stringify(names.slice(1))));
 assert.ok(!resultOK(cmd,0,green+receipt+receipt));
 assert.ok(!resultOK(cmd,0,'FAIL s13 ran without any checks\n'+green+receipt));
 assert.ok(!resultOK(cmd,1,green+receipt));
});
test('release includes unchanged full and long cases with independent axes',()=>{const full=ids([],'full'),rel=ids([],'release');assert.ok(full.every(x=>rel.includes(x)));assert.ok(['release-longrun','release-bootstrap','browser','material-full','economy-full','core'].every(x=>rel.includes(x)));const long=matrix.groups.find(g=>g.id==='release-longrun');assert.deepEqual(long.coverage.years,[1,5,10]);assert.ok(long.commands[0].includes('--years=1,5,10'));});
test('actual result guards reject exit failure, empty, skipped, audit false-green and shortened longrun',()=>{assert.ok(!resultOK(['node','x'],1,'PASS good'));assert.ok(!resultOK(['node','x'],0,''));assert.ok(!resultOK(['node','x'],0,'PASS good\nSKIP rest'));assert.ok(!resultOK(['python3','tests/audit.py'],0,'SUMMARY: 2/3 passed; 1 failed'));assert.ok(!resultOK(['python3','tests/audit.py'],0,'SUMMARY: 0/0 passed; 0 failed'));assert.ok(!resultOK(['node','tests/core.mjs','--longrun'],0,'LONGRUN-SUMMARY []'));assert.ok(!resultOK(['node','tests/core.mjs','--longrun'],0,'LONGRUN-SUMMARY [{"years":5,"freeClean":true,"chalClean":true,"diffs":0,"loadDiffs":0,"final":{"pop":5}}]'));assert.ok(resultOK(['node','tests/core.mjs','--parallel-core'],0,'CORE SUMMARY: 523/523 passed; booted 421 fresh sims'));});
test('economy long supplement selects exactly one short and one long partition, never duplicates the short fixture',()=>{
 const path='tests/economy-conservation.mjs',short=['node',path,'--quick'],long=['node',path,'--long-only'];
 for(const s of [select([],'full'),select([],'release'),select([path]),select(['src/999-unmapped.js'])]){
  const cmds=s.selected.flatMap(g=>g.commands).filter(a=>a.includes(path));
  assert.deepEqual(cmds,[short,long]);
 }
 assert.deepEqual(select([],'quick').selected.flatMap(g=>g.commands).filter(a=>a.includes(path)),[short]);
 // Even a future rule selecting only the long supplement must also select the quick group.
 const custom={...matrix,rules:[{match:'^target$',groups:['economy-full'],reason:'long only rule'}]};
 assert.deepEqual(select(['target'],'changed',custom).selected.map(g=>g.id),['economy-quick','economy-full']);
 // Same test entry and actual partition dispatcher drive the non-executing CLI plan.
 for(const [flags,wanted] of [[[],['short','long']],[['--quick'],['short']],[['--long-only'],['long']]]){
  const output=execFileSync(process.execPath,[path,...flags,'--plan'],{encoding:'utf8'});
  const p=JSON.parse(output.trim().slice('ECONOMY-CONSERVATION-PLAN '.length));
  assert.deepEqual(p.partitions,wanted);assert.deepEqual(p.expectedChecks,Object.fromEntries(wanted.map(part=>[part,ECONOMY_RECEIPT_CASES[part].length])));assert.equal(p.plannedLongTicks,wanted.includes('long')?36000:0);assert.equal(p.plannedYearLoads,wanted.includes('long')?5:0);
 }
 assert.throws(()=>execFileSync(process.execPath,[path,'--quick','--long-only','--plan'],{stdio:'pipe'}));
 const g=matrix.groups.find(g=>g.id==='economy-full'),old={...g,commands:[['node',path]]};
 assert.notEqual(fingerprint(g,{},{}),fingerprint(old,{},{}),'old full receipt must not satisfy the distinct partition');
});
test('economy partition receipts reject truncated, duplicate, substituted, shortened or incomplete runs',()=>{
 const path='tests/economy-conservation.mjs',short=['node',path,'--quick'],long=['node',path,'--long-only'];
 const {short:shortNames,long:longNames}=ECONOMY_RECEIPT_CASES;
 const shortCases=shortNames.map(name=>'PASS '+name),longCases=longNames.map(name=>'PASS '+name);
 const marker=(partition,passed,boots)=>'ECONOMY-CONSERVATION-PARTITION '+JSON.stringify({partition,passed,failed:0,boots});
 const finish=(parts,n)=>`${economyLabel(parts)}: ${n}/${n} passed`;
 const stats='ECONOMY-CONSERVATION-SUMMARY {"actualTicks":36000,"yearLoads":5}';
 const shortBody=[...shortCases,marker('short',shortCases.length,42),''].join('\n');
 const longBody=[...longCases,stats,marker('long',longCases.length,1),''].join('\n');
 const shortLog=shortBody+finish(['short'],shortCases.length),longLog=longBody+finish(['long'],longCases.length);
 assert.ok(resultOK(short,0,shortLog));assert.ok(resultOK(long,0,longLog));
 assert.ok(resultOK(['node',path],0,shortBody+longBody+finish(['short','long'],shortCases.length+longCases.length)));
 assert.ok(!resultOK(short,0,shortLog.replace(shortCases[0],shortCases[0]+' fake')),'same-prefix replacement');
 assert.ok(!resultOK(short,0,shortLog+'\n'+finish(['short'],shortCases.length)),'duplicate final');
 assert.ok(!resultOK(long,0,longLog.replace(stats,stats+'\n'+stats)),'duplicate long evidence');
 assert.ok(!resultOK(short,0,shortLog.replace(shortCases[0]+'\n','').replace(finish(['short'],shortCases.length),shortCases[0]+'\n'+finish(['short'],shortCases.length))),'late case following partition');
 for(const bad of [shortLog.replace(shortCases[0]+'\n',''),shortLog.replace(shortCases[0],shortCases[1]),shortLog.replace(shortCases[0],'PASS EC4 replaced'),shortLog.replace('"partition":"short"','"partition":"long"')])assert.ok(!resultOK(short,0,bad));
 for(const bad of [longLog.replace('36000','35999'),longLog.replace('"yearLoads":5','"yearLoads":4'),longLog.replace(longCases[0]+'\n',''),longLog.replace(longCases[0],longCases[1]),shortBody+longLog])assert.ok(!resultOK(long,0,bad));
 assert.ok(!resultOK(long,0,shortLog));assert.ok(!resultOK(short,0,longLog));assert.ok(!resultOK(long,1,longLog));
});
test('heating fuel contract selected and cannot be green with truncated result',()=>{
 must(['tests/heating-fuel.mjs'],['economy-quick']);
 const g=matrix.groups.find(g=>g.id==='economy-quick'),cmd=['node','tests/heating-fuel.mjs'];
 assert.ok(g.commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const summary='HEATING-FUEL-CONTRACTS 10/10 (synthetic, 0 simulated seconds)';
 const complete=[1,2,3,4,5,6,7,8,9,10].map(n=>'PASS H'+n+' exact').join('\n')+'\n'+summary;
 assert.ok(!resultOK(cmd,0,'PASS H1 exact'));
 assert.ok(!resultOK(cmd,0,summary));
 assert.ok(!resultOK(cmd,0,complete.replace('PASS H5 exact','')));
 assert.ok(resultOK(cmd,0,complete));
});
test('demolition authority contract covers each entry and rejects incomplete evidence',()=>{
 const cmd=['node','tests/demolition-rule.mjs'];
 for(const file of [cmd[1],'src/10-defs-buildings.js','src/30-bootstrap-input.js','src/31-placement.js','src/31-site-inspector.js','src/35-hud.js','src/61-game-api.js'])must([file],['demolition-contract']);
 for(const mode of ['quick','full','release'])assert.ok(ids([],mode).includes('demolition-contract'));
 assert.ok(matrix.groups.find(g=>g.id==='demolition-contract').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const log=Array.from({length:6},(_,i)=>'PASS DG'+(i+1)+' exact').join('\n')+'\nDEMOLITION-RULE-CONTRACTS 6/6';
 assert.ok(resultOK(cmd,0,log));assert.ok(!resultOK(cmd,0,log.replace('PASS DG6 exact','')));assert.ok(!resultOK(cmd,0,log.replace('PASS DG6 exact','PASS DG1 duplicate')));assert.ok(!resultOK(cmd,1,log));
});
test('house upgrade receipt retains all original checks and whole-household relocation coverage',()=>{
 const cmd=['node','tests/house-upgrade.mjs'];must([cmd[1]],['rules']);must(['src/22-family.js'],['rules']);
 const rows=Array.from({length:22},(_,i)=>'PASS FRH'+(i+1)+' exact').join('\n');
 const summary='FAMILY-RELOCATION-CONTRACTS 22/22',original='house upgrade passed';
 const log=rows+'\n'+summary+'\n'+original;
 assert.ok(resultOK(cmd,0,log));
 for(const bad of [rows,original,log.replace(original,''),log.replace(summary,''),log.replace('PASS FRH22 exact',''),
  log.replace('PASS FRH22 exact','PASS FRH1 duplicate'),log+'\n'+summary,log+'\n'+original,log+'\nFAIL FRH1 broken'])
  assert.ok(!resultOK(cmd,0,bad));
 assert.ok(!resultOK(cmd,1,log));
});
test('farm plan persistence is selected and incomplete, duplicate or failed native receipts are rejected',()=>{
 const cmd=['node','tests/persistence-farm-plan.mjs'];must([cmd[1]],['persistence']);
 assert.ok(matrix.groups.find(g=>g.id==='persistence').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const log=Array.from({length:7},(_,i)=>'PASS FP'+(i+1)+' exact').join('\n')+'\nFARM-PLAN-PERSISTENCE 7/7';
 assert.ok(resultOK(cmd,0,log));assert.ok(!resultOK(cmd,0,log.replace('PASS FP7 exact','')));
 assert.ok(!resultOK(cmd,0,log.replace('PASS FP7 exact','PASS FP1 duplicate')));assert.ok(!resultOK(cmd,1,log));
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
 const full=Array.from({length:12},(_,i)=>i+1).map(n=>'PASS C'+n+' exact').join('\n')+'\nTOOL-COVERAGE-CONTRACTS 12/12 (short fixtures)';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS C12 exact','')));
});
test('balance contract selected; missing bed/buffer contract rejected',()=>{
 const cmd=['node','tests/balance-contracts.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=[1,2,3,4,5,6,7,8,9,10,11,12].map(n=>'PASS B'+n+' exact').join('\n')+'\nBALANCE-CONTRACTS 12/12';
 assert.ok(!resultOK(cmd,0,full.replace('PASS B12 exact\n','').replace('12/12','11/11')));
 assert.ok(!resultOK(cmd,0,full.replace('PASS B12 exact','PASS B11 duplicate')));
 assert.ok(!resultOK(cmd,0,full+'\nPASS B12 duplicate'));
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS B7 exact','')));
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
 const slots=['node','tests/forestry-managed-slots.mjs'];must([slots[1]],['economy-quick','persistence']);assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(slots)));const sl=[1,2,3,4,5,6,7].map(n=>'PASS FS'+n+' actual').join('\n')+'\nFORESTRY-SLOT-CONTRACTS 7/7';assert.ok(resultOK(slots,0,sl));assert.ok(!resultOK(slots,0,sl.replace('PASS FS5 actual','')));assert.ok(!resultOK(slots,0,sl+'\nFORESTRY-SLOT-CONTRACTS 7/7'));
 const priority=['node','tests/forestry-stump-priority.mjs'];must([priority[1]],['economy-quick']);assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(priority)));const pr=[1,2,3,4,5].map(n=>'PASS FP'+n+' actual').join('\n')+'\nFORESTRY-PRIORITY-CONTRACTS 5/5';assert.ok(resultOK(priority,0,pr));assert.ok(!resultOK(priority,0,pr.replace('PASS FP1 actual','')));assert.ok(!resultOK(priority,0,pr+'\nFORESTRY-PRIORITY-CONTRACTS 5/5'));
});
test('gather speed contract selected; missing seasonal quota result rejected',()=>{
 const cmd=['node','tests/gather-speed.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=[0,1,2].map(n=>'PASS GS1/'+n).concat([2,3,4,5,6,7,8,9].map(n=>'PASS GS'+n+' exact')).join('\n')+'\nGATHER-SPEED-CONTRACTS 11/11';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS GS5 exact','')));
});
test('action wear contract selected; missing service-site rock result rejected',()=>{
 const cmd=['node','tests/tool-wear-actions.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=['house','school','market','tradingPost'].map(t=>'PASS WA1 '+t+' exact').concat([2,3,4,5,6,7,8,9].map(n=>'PASS WA'+n+' exact')).join('\n')+'\nWEAR-ACTION-CONTRACTS 12/12';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS WA1 school exact','')));
});
test('tool career unification selected and truncated or partial receipts rejected',()=>{
 const cmd=['node','tests/tool-career-contracts.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const jobs=['blacksmith','tailor','bakery','mill','hall','hunter'].flatMap(t=>[0,1,2].map(n=>'PASS TC3 '+t+' tools='+n+' fixed batch'));
 const full=['PASS TC1 unified','PASS TC2 construction'].concat(jobs,['PASS TC4 zero-tool','PASS TC5 education','PASS TC6 service']).join('\n')+'\nTOOL-CAREER-CONTRACTS 23/23';
 assert.ok(resultOK(cmd,0,full));
 assert.ok(!resultOK(cmd,0,full.replace('PASS TC3 mill tools=1 fixed batch','')));
 assert.ok(!resultOK(cmd,0,full.replace('PASS TC4 zero-tool\n','')));
 assert.ok(!resultOK(cmd,0,full.replace('PASS TC2 construction','PASS TC2 duplicate').replace('PASS TC6 service','PASS TC2 duplicate')));
 assert.ok(!resultOK(cmd,0,full.replace('TC6 service','TC2 duplicate')));
});
test('tool career economics model selected and incomplete receipt rejected',()=>{
 const cmd=['node','tests/tool-career-economics.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full='TOOL-CAREER-MODEL {"base":6}\nTOOL-CAREER-TABLE\n|职业|\nTOOL-CAREER-CONSTRUCTION {"base":28.57}\n'+[1,2,3,4,5,6].map(n=>'PASS E'+n+' exact').join('\n')+'\nTOOL-CAREER-ECONOMICS 6/6';
 assert.ok(resultOK(cmd,0,full));
 assert.ok(!resultOK(cmd,0,full.replace('PASS E4 exact','')));
 assert.ok(!resultOK(cmd,0,full.replace('PASS E6 exact','PASS E1 duplicate')));
 assert.ok(!resultOK(cmd,0,full.replace('TOOL-CAREER-TABLE\n','')));
 assert.ok(!resultOK(cmd,0,full.replace('6/6','5/6')));
});
test('forest food visibility selected and cannot be green with truncated results',()=>{
 const cmd=['node','tests/forest-food-visibility.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=[1,2,3,4].map(n=>'PASS FV'+n+' exact').join('\n')+'\nFOREST-FOOD-VISIBILITY 4/4';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS FV4 exact','')));
});
test('forage existence oracle selected and incomplete or duplicate evidence rejected',()=>{
 const cmd=['node','tests/forage-existence.mjs'];must([cmd[1]],['economy-quick']);must(['experiments/forage-existence-benchmark.mjs'],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const log=Array.from({length:5},(_,i)=>'PASS FE'+(i+1)+' exact').join('\n')+'\nFORAGE-EXISTENCE 5/5';
 assert.ok(resultOK(cmd,0,log));assert.ok(!resultOK(cmd,0,log.replace('PASS FE5 exact','')));assert.ok(!resultOK(cmd,0,log.replace('PASS FE5 exact','PASS FE1 duplicate')));
});
test('forest food capacity selected and cannot be green with truncated results',()=>{
 const fish=['node','tests/verify_fisher.mjs'];must([fish[1]],['economy-quick']);must(['src/14c-p2-fisher.js'],['economy-quick','api','persistence']);assert.deepEqual(select(['src/14c-p2-fisher.js']).unknown,[]);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(fish)));
 const fishIds=['F1.1','F1.2','F1.3','F1.4','F2.1','F2.2','F2.3','F2.4','F2.5','F2.6','F2.7','F3.1','F3.2','F3.3','F3.3b','F3.4','F3.5','F3.6','F3.7','F4.1','F4.2','F4.3','F4.4','F4.5','F4.6','F4.7b','F4.7','F5.1','F5.2','F5.3','F5.4','F5.5','F5.6','F5.7','F6.1','F6.2','F6.3','F6.4','F6.5','F6.6','F6.7','F6.8','F6.9'];
 const fishLog=fishIds.map(id=>'PASS '+id+' contract').join('\n')+'\nFISHER CONTRACTS 43/43';
 assert.ok(resultOK(fish,0,fishLog));assert.ok(!resultOK(fish,0,fishLog.replace('PASS F4.7b contract','')));assert.ok(!resultOK(fish,0,fishLog.replace('PASS F4.7b contract','PASS F4.7 contract')));

 const cmd=['node','tests/forest-food-capacity.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=Array.from({length:7},(_,i)=>i+1).map(n=>'PASS FC'+n+' exact').join('\n')+'\nFOREST-FOOD-CAPACITY 7/7';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS FC5 exact','')));assert.ok(!resultOK(cmd,0,full.replace('PASS FC7 exact','')));
 assert.ok(!resultOK(cmd,0,full.replace('7/7','4/4')));
});
test('wildlife herd contract selected and cannot be green with truncated results',()=>{
 const cmd=['node','tests/wildlife-herd-contract.mjs'];must([cmd[1]],['economy-quick']);
 assert.ok(matrix.groups.find(g=>g.id==='economy-quick').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=[8,9,10,11,12,13,14,15].map(n=>'PASS FC'+n+' exact').join('\n')+'\nWILDLIFE-HERD-CONTRACT 8/8';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS FC11 exact','')));assert.ok(!resultOK(cmd,0,full.replace('PASS FC15 exact','')));
 assert.ok(!resultOK(cmd,0,full.replace('8/8','4/4')));
});
test('legal free strategy short controls selected; incomplete receipts cannot pass',()=>{
 const cmd=['node','tests/legal-free-contract.mjs'];must([cmd[1]],['legal-free-contract']);must(['experiments/adaptive-village-policy.mjs'],['legal-free-contract']);must(['experiments/legal-free-strategy.mjs'],['legal-free-contract']);
 assert.ok(matrix.groups.find(g=>g.id==='legal-free-contract').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=Array.from({length:6},(_,i)=>'PASS LF'+(i+1)+' fixture').join('\n')+'\nLEGAL FREE CONTRACTS 6/6';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS LF2 fixture','')));
});
test('three-year current fixture and historical reference select contract, truncated receipt is rejected',()=>{
 const cmd=['node','tests/free-reference.test.mjs'];must([cmd[1]],['challenge-contract','core']);must(['tests/golden.meta.json'],['challenge-contract','core']);
 assert.ok(matrix.groups.find(g=>g.id==='challenge-contract').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=Array.from({length:6},(_,i)=>'PASS FR'+(i+1)+' fixture').join('\n')+'\nFREE REFERENCE CONTRACTS 6/6';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS FR3 fixture','')));
});
test('current challenge evidence and historical reference always select contract, truncated receipt is rejected',()=>{
 const cmd=['node','tests/challenge-contracts.test.mjs'];must([cmd[1]],['challenge-contract','core']);must(['tests/challenge_golden.meta.json'],['challenge-contract','core']);
 assert.ok(matrix.groups.find(g=>g.id==='challenge-contract').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=Array.from({length:6},(_,i)=>'PASS CC'+(i+1)+' fixture').join('\n')+'\nCHALLENGE CONTRACTS 6/6';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS CC4 fixture','')));
});
test('formal frost rules selected and truncated result rejected',()=>{
 const cmd=['node','tests/verify_frost_r5.mjs'];must([cmd[1]],['rules']);
 assert.ok(matrix.groups.find(g=>g.id==='rules').commands.some(a=>JSON.stringify(a)===JSON.stringify(cmd)));
 const full=Array.from({length:52},(_,i)=>'PASS F'+(i%7)+'.1 receipt '+i).join('\n')+'\nFrost R5 verification: 52 passed, 0 failed';
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,full.replace('PASS F0.1 receipt 0\n','')));
});
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-plan-'));
try{
 const git=(...a)=>execFileSync('git',a,{cwd:tmp,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim();const write=(f,s)=>{fs.mkdirSync(path.dirname(path.join(tmp,f)),{recursive:true});fs.writeFileSync(path.join(tmp,f),s);};const commit=()=>{git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture');return git('rev-parse','HEAD');};git('init');write('src/12-p2-tools.js','old');write('docs/readme.md','old');const h1=commit();const first=dependencies(tmp);
 test('actual git docs-only commit preserves exact inputs and reports provenance',()=>{write('docs/readme.md','new');const h2=commit();assert.notEqual(h1,h2);assert.deepEqual(diffPaths(h1,tmp).files,['docs/readme.md']);assert.deepEqual(dependencies(tmp),first);});
 test('actual Git rename includes old/new, plus dirty/untracked files',()=>{git('mv','src/12-p2-tools.js','src/new.js');write('src/new.js','changed');write('tests/new.mjs','untracked');const d=diffPaths('HEAD',tmp);assert.ok(d.dirty);assert.deepEqual(d.files,['src/12-p2-tools.js','src/new.js','tests/new.mjs']);assert.notDeepEqual(dependencies(tmp),first);});
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
test('five consecutive commits stay covered; main integration baseline rejects missing, dirty, failed, HEAD-changed, switched-branch and linked-worktree advances',()=>{
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-baseline-'));
 let wtPath=null;
 try{
  const git=(...a)=>execFileSync('git',a,{cwd:repo,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim();
  const write=(f,s)=>{fs.mkdirSync(path.dirname(path.join(repo,f)),{recursive:true});fs.writeFileSync(path.join(repo,f),s);};
  const commit=()=>{git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture');return git('rev-parse','HEAD');};
  git('init');git('symbolic-ref','HEAD','refs/heads/main');
  write('.gitignore','.test-integration/\n');
  write('src/35-hud.js','v1');write('src/60-persistence-loop.js','v1');write('src/16-fields.js','v1');write('src/12c-building-buffers.js','v1');write('src/31-placement.js','v1');write('docs/readme.md','v1');
  const h0=commit();const baselineFile=path.join(repo,'.test-integration','main-baseline.json');
  assert.equal(readBaseline(baselineFile),null);
  const missing=parseOptions(['changed','--base=last-verified'],{cwd:repo,baselineFile});
  assert.ok(missing.error&&/missing trusted/.test(missing.error),'missing baseline must error');assert.equal(missing.base,null);assert.ok(!fs.existsSync(baselineFile));
  const implicit=parseOptions(['changed','--record-base'],{cwd:repo,baselineFile});
  assert.ok(implicit.error&&/requires --base=last-verified or explicit/.test(implicit.error),'implicit HEAD~1 must not advance baseline');
  const quickOpts=parseOptions(['quick','--base=HEAD','--record-base'],{cwd:repo,baselineFile});
  assert.ok(quickOpts.error&&/quick mode cannot advance/.test(quickOpts.error),'quick must never advance baseline');
  const initialDiff=diffPaths(h0,repo);const initialRecord=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'full',startDiff:initialDiff,baselineAtStart:null,failed:0});
  assert.ok(initialRecord.recorded);assert.equal(readBaseline(baselineFile).head,h0);
  const saved=parseOptions(['changed','--base=last-verified','--plan'],{cwd:repo,baselineFile});assert.equal(saved.base,h0);assert.equal(saved.baseSource,'last-verified');assert.equal(saved.baselineAtStart.head,h0);
  write('src/35-hud.js','v2');const h1=commit();write('src/60-persistence-loop.js','v2');const h2=commit();write('src/16-fields.js','v2');const h3=commit();write('src/12c-building-buffers.js','v2');const h4=commit();write('src/31-placement.js','v2');const h5=commit();
  const cumulative=diffPaths(h0,repo);assert.equal(cumulative.base,h0);assert.equal(cumulative.head,h5);
  assert.deepEqual(cumulative.files,['src/12c-building-buffers.js','src/16-fields.js','src/31-placement.js','src/35-hud.js','src/60-persistence-loop.js']);
  const choices=ids(cumulative.files);for(const x of ['browser-hud','persistence','snapshot','browser-save','fields','browser-farm','browser-production','api','site','browser-build'])assert.ok(choices.includes(x),'5-commit cumulative missing '+x);
  const quick=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'quick',startDiff:cumulative,baselineAtStart:initialRecord.record,failed:0});assert.ok(!quick.recorded&&/quick/.test(quick.reason));assert.equal(readBaseline(baselineFile).head,h0);
  const failed=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'changed',startDiff:cumulative,baselineAtStart:initialRecord.record,failed:1});assert.ok(!failed.recorded&&/failed/.test(failed.reason));assert.equal(readBaseline(baselineFile).head,h0);
  write('dirty.tmp','x');const dirtyDiff=diffPaths(h0,repo);assert.ok(dirtyDiff.dirty);const dirty=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'changed',startDiff:dirtyDiff,baselineAtStart:initialRecord.record,failed:0});assert.ok(!dirty.recorded&&/dirty/.test(dirty.reason));fs.unlinkSync(path.join(repo,'dirty.tmp'));
  assert.ok(!writeBaseline(baselineFile,{schema:1,branch:'main',head:h5,base:h0,mode:'quick',clean:true,testsPassed:true,recordedAt:new Date().toISOString()}),'quick baseline metadata rejected');assert.equal(readBaseline(baselineFile).head,h0);
  const advanced=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'changed',startDiff:cumulative,baselineAtStart:initialRecord.record,failed:0});assert.ok(advanced.recorded);assert.equal(readBaseline(baselineFile).head,h5);
  write('docs/x.md','doc');const h6=commit();const stale=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'changed',startDiff:cumulative,baselineAtStart:readBaseline(baselineFile),failed:0});assert.ok(!stale.recorded&&/HEAD changed/.test(stale.reason));assert.equal(readBaseline(baselineFile).head,h5);
  write('src/35-hud.js','v3');const h7=commit();const after=diffPaths(h5,repo);assert.deepEqual(after.files,['docs/x.md','src/35-hud.js']);const afterChoices=ids(after.files);assert.ok(afterChoices.includes('browser-hud'));assert.ok(!afterChoices.includes('persistence'));assert.ok(!afterChoices.includes('browser-farm'));
  git('checkout','-b','feature/test');const switched=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'changed',startDiff:after,baselineAtStart:readBaseline(baselineFile),failed:0});assert.ok(!switched.recorded&&/branch is feature\/test/.test(switched.reason));assert.equal(readBaseline(baselineFile).head,h5);git('checkout','main');
  wtPath=path.join(os.tmpdir(),'frosthold-wt-'+process.pid+'-'+Date.now());git('worktree','add','-b','feature/wt',wtPath,h7);
  const canon=p=>{try{return fs.realpathSync.native(p)}catch{return path.resolve(p)}};
  assert.equal(canon(defaultBaselineFile(wtPath)),canon(baselineFile),'linked worktree resolves the main baseline path read-only');assert.equal(canon(mainWorktreeRoot(wtPath)),canon(repo));
  const wtStart=diffPaths(h7,wtPath);const wtRes=verifyAndAdvanceBaseline({cwd:wtPath,file:baselineFile,mode:'changed',startDiff:wtStart,baselineAtStart:readBaseline(baselineFile),failed:0});assert.ok(!wtRes.recorded);assert.equal(readBaseline(baselineFile).head,h5);
 }finally{if(wtPath){try{fs.rmSync(wtPath,{recursive:true,force:true});}catch{}}fs.rmSync(repo,{recursive:true,force:true});}
});
test('baseline refuses explicit base jump and serializes concurrent advances with lock CAS',()=>{
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-baseline-jump-')),helperDir=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-baseline-helper-'));
 try{
  const git=(...a)=>execFileSync('git',a,{cwd:repo,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim();
  const write=(f,s)=>{fs.mkdirSync(path.dirname(path.join(repo,f)),{recursive:true});fs.writeFileSync(path.join(repo,f),s);};
  const commit=()=>{git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture');return git('rev-parse','HEAD');};
  git('init');git('symbolic-ref','HEAD','refs/heads/main');write('.gitignore','.test-integration/\n');write('docs/readme.md','v1');const h0=commit();
  const baselineFile=path.join(repo,'.test-integration','main-baseline.json');
  const init=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'full',startDiff:diffPaths(h0,repo),baselineAtStart:null,failed:0});assert.ok(init.recorded);
  write('docs/readme.md','v2');const h1=commit();write('docs/readme.md','v3');const h2=commit();write('docs/readme.md','v4');const h3=commit();
  const jumpDiff=diffPaths(h3,repo);
  const jumpOpts=parseOptions(['changed','--base='+h3,'--record-base','--plan'],{cwd:repo,baselineFile});
  assert.ok(jumpOpts.error&&/skips trusted baseline/.test(jumpOpts.error),'CLI explicit base must not skip baseline commits');
  const jump=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'changed',startDiff:jumpDiff,baselineAtStart:readBaseline(baselineFile),failed:0});
  assert.ok(!jump.recorded&&/does not match trusted integration baseline/.test(jump.reason));assert.equal(readBaseline(baselineFile).head,h0);
  assert.equal(parseOptions(['changed','--base='+h3,'--plan'],{cwd:repo,baselineFile}).error,null,'explicit base remains allowed for read-only planning');
  const badReset=parseOptions(['changed','--base='+h3,'--record-base','--reset-baseline'],{cwd:repo,baselineFile});
  assert.ok(badReset.error&&/requires full mode/.test(badReset.error),'reset baseline must require full mode');
  const resetOpts=parseOptions(['full','--base='+h3,'--record-base','--reset-baseline'],{cwd:repo,baselineFile});
  assert.equal(resetOpts.error,null);assert.equal(resetOpts.baselineAtStart.head,h0);
  const reset=verifyAndAdvanceBaseline({cwd:repo,file:baselineFile,mode:'full',startDiff:jumpDiff,baselineAtStart:resetOpts.baselineAtStart,failed:0,resetBaseline:true});
  assert.ok(reset.recorded);assert.equal(readBaseline(baselineFile).head,h3);
  write('docs/readme.md','v5');const h4=commit();const nextDiff=diffPaths(h3,repo),oldBaseline=readBaseline(baselineFile);
  const childFile=path.join(helperDir,'advance.mjs'),jobFile=path.join(helperDir,'job.json'),outFile=path.join(helperDir,'out.json');
  const moduleUrl=new URL('../tools/test-plan.mjs',import.meta.url).href;
  fs.writeFileSync(childFile,`import fs from 'node:fs';\nimport {verifyAndAdvanceBaseline} from '${moduleUrl}';\nconst job=JSON.parse(fs.readFileSync(process.env.PLAN_JOB_FILE,'utf8'));\nconst r=verifyAndAdvanceBaseline(job);\nfs.writeFileSync(process.env.PLAN_OUT,JSON.stringify(r));\n`);
  fs.writeFileSync(jobFile,JSON.stringify({cwd:repo,file:baselineFile,mode:'changed',startDiff:nextDiff,baselineAtStart:oldBaseline,failed:0,lockTimeoutMs:5000}));
  const lock=acquireFlightLock(baselineLockDir(baselineFile),baselineLockKey(baselineFile),1000);assert.ok(lock.acquired);
  const child=spawn('node',[childFile],{env:{...process.env,PLAN_JOB_FILE:jobFile,PLAN_OUT:outFile},stdio:'ignore'});
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,300);
  const winner={schema:1,branch:'main',head:h4,base:h3,mode:'changed',clean:true,testsPassed:true,recordedAt:new Date().toISOString()};
  assert.ok(writeBaseline(baselineFile,winner),'concurrent writer advances baseline while verifier waits');
  lock.release();
  const waitStart=Date.now();while(!fs.existsSync(outFile)&&Date.now()-waitStart<5000)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);
  const result=JSON.parse(fs.readFileSync(outFile,'utf8'));
  assert.ok(!result.recorded&&/changed concurrently/.test(result.reason),'waiter must re-read baseline under lock and reject CAS conflict');
  assert.equal(readBaseline(baselineFile).head,h4);
  try{child.kill();}catch{}
 }finally{fs.rmSync(repo,{recursive:true,force:true});fs.rmSync(helperDir,{recursive:true,force:true});}
});
const group={id:'sample',commands:[['node','tests/sample.mjs']],coverage:{seed:[11],years:[5],mode:['challenge']}};const key=fingerprint(group,{input:'hash'},{node:'v1'}),text='PASS sample\n',digest=crypto.createHash('sha256').update(text).digest('hex');const receipt={schema:1,status:'passed',fingerprint:key,inputAfter:key,group:'sample',origin:{head:'fixture-head'},ended:new Date().toISOString(),elapsedMs:1,inputs:{input:'hash'},context:{node:'v1'},results:[{argv:group.commands[0],status:0,passed:true,log:'sample.log',logSha256:digest}]};
test('receipt exact match; changed dependency/seed/config, failure, truncation, corrupt log and external are never reusable',()=>{const read=()=>text;assert.ok(reusable(receipt,group,key,read));assert.ok(!reusable(receipt,{...group,external:true},key,read));assert.ok(!reusable({...receipt,status:'failed'},group,key,read));assert.ok(!reusable({...receipt,origin:null},group,key,read));assert.ok(!reusable({...receipt,inputs:{input:'wrong'}},group,key,read));assert.ok(!reusable({...receipt,results:[]},group,key,read));assert.ok(!reusable(receipt,group,key,()=>text+'!'));assert.ok(!reusable(receipt,group,fingerprint(group,{input:'changed'},{node:'v1'}),read));assert.notEqual(key,fingerprint({...group,coverage:{...group.coverage,years:[1]}},{input:'hash'},{node:'v1'}));assert.notEqual(key,fingerprint(group,{input:'hash'},{node:'v2'}));});
test('cache diagnostics: shared worktree cache, cold/warm timing, concurrent singleflight, isolation and corrupt/failed/context guards',()=>{
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-cache-')),helperDir=fs.mkdtempSync(path.join(os.tmpdir(),'frosthold-cache-helper-'));
 const countFile=path.join(helperDir,'count.txt'),childFile=path.join(helperDir,'child-run.mjs'),planModuleUrl=new URL('../tools/test-plan.mjs',import.meta.url).href;
 let wtPath=null,jobSeq=0;
 try{
  const git=(...a)=>execFileSync('git',a,{cwd:repo,stdio:['ignore','pipe','pipe'],encoding:'utf8'}).trim();
  const write=(f,s)=>{fs.mkdirSync(path.dirname(path.join(repo,f)),{recursive:true});fs.writeFileSync(path.join(repo,f),s);};
  const commit=()=>{git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m','fixture');return git('rev-parse','HEAD');};
  const runScript=`import fs from 'node:fs';\nconst countFile=process.env.FIXTURE_COUNT;\nlet count=0;try{count=Number(fs.readFileSync(countFile,'utf8'))||0;}catch{}\nfs.writeFileSync(countFile,String(count+1));\nif(process.env.FIXTURE_MUTATE_INPUT)fs.writeFileSync('input.txt',process.env.FIXTURE_MUTATE_INPUT);\nconst sleepMs=Number(process.env.FIXTURE_SLEEP_MS||0);\nif(sleepMs>0)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,sleepMs);\nif(process.env.FIXTURE_FAIL==='1'){console.log('FAIL fixture');process.exit(1);}\nconsole.log('PASS fixture',count+1);\n`;
  git('init');git('symbolic-ref','HEAD','refs/heads/main');write('run.mjs',runScript);write('input.txt','input-v1');write('unrelated.js','u1');write('docs/readme.md','d1');const baseHead=commit();
  process.env.FIXTURE_COUNT=countFile;
  const reset=()=>fs.writeFileSync(countFile,'0'),count=()=>Number(fs.readFileSync(countFile,'utf8')||0);
  const fixtureGroup=id=>({id,seconds:2,commands:[['node','run.mjs']],coverage:{mode:['fixture'],years:[0]},cacheInputs:['run.mjs','input.txt']});
  fs.writeFileSync(childFile,`import fs from 'node:fs';\nimport {executeGroupWithCache} from '${planModuleUrl}';\nconst job=JSON.parse(fs.readFileSync(process.env.PLAN_JOB_FILE,'utf8'));\nif(process.env.PLAN_WAIT_MARKER){const open=fs.openSync;fs.openSync=function(file,flags,...args){try{return open.call(this,file,flags,...args);}catch(e){if(file===process.env.PLAN_WATCH_LOCK&&flags==='wx'&&e.code==='EEXIST')fs.writeFileSync(process.env.PLAN_WAIT_MARKER,'waiting');throw e;}};}\nconst r=executeGroupWithCache(job.group,job.opts);\nfs.writeFileSync(process.env.PLAN_OUT,JSON.stringify(r));\n`);
  const q=p=>`'${String(p).replace(/'/g,"'\\''")}'`;
  const runJob=(cwd,group,opts={},env={})=>{
   const n=++jobSeq,jobFile=path.join(helperDir,'job-'+n+'.json'),outFile=path.join(helperDir,'out-'+n+'.json');
   fs.writeFileSync(jobFile,JSON.stringify({group,opts:{cwd,...opts}}));
   execFileSync('node',[childFile],{cwd:helperDir,env:{...process.env,FIXTURE_COUNT:countFile,PLAN_JOB_FILE:jobFile,PLAN_OUT:outFile,...env},stdio:['ignore','pipe','pipe'],encoding:'utf8'});
   return JSON.parse(fs.readFileSync(outFile,'utf8'));
  };
  const runConcurrent=(jobs,env={})=>{
   const prepared=jobs.map(({cwd,group,opts={}})=>{const n=++jobSeq,jobFile=path.join(helperDir,'job-'+n+'.json'),outFile=path.join(helperDir,'out-'+n+'.json');fs.writeFileSync(jobFile,JSON.stringify({group,opts:{cwd,...opts}}));return {jobFile,outFile};});
   const cmd=prepared.map(p=>`PLAN_JOB_FILE=${q(p.jobFile)} PLAN_OUT=${q(p.outFile)} node ${q(childFile)} >/dev/null 2>&1`).join(' & ')+' & wait';
   execFileSync('bash',['-c',cmd],{cwd:helperDir,env:{...process.env,FIXTURE_COUNT:countFile,...env},stdio:['ignore','pipe','pipe'],encoding:'utf8'});
   return prepared.map(p=>JSON.parse(fs.readFileSync(p.outFile,'utf8')));
  };
  const canon=p=>{let d=path.resolve(p),tail='';while(!fs.existsSync(d)){tail=path.join(path.basename(d),tail);d=path.dirname(d);}return path.join(fs.realpathSync.native(d),tail)};
  test('shared cache is in Git common dir, baseline is outside shared cache',()=>{
   wtPath=path.join(helperDir,'worktree');git('worktree','add','-b','cache-wt',wtPath,baseHead);
   assert.equal(canon(defaultCacheDir(wtPath)),canon(defaultCacheDir(repo)));assert.equal(canon(defaultCacheDir(repo)),canon(path.join(repo,'.git','frosthold-test-cache')));
   assert.equal(canon(defaultBaselineFile(wtPath)),canon(defaultBaselineFile(repo)));assert.ok(!canon(defaultBaselineFile(repo)).startsWith(canon(defaultCacheDir(repo))));
   const g=fixtureGroup('cross-wt');reset();const c0=Date.now();const cold=runJob(repo,g);const coldWall=Date.now()-c0;assert.equal(cold.status,'passed');assert.equal(count(),1);
   const c1=Date.now();const hot=runJob(wtPath,g);const hotWall=Date.now()-c1;assert.equal(hot.status,'reused');assert.equal(count(),1);assert.equal(hot.originalHead,'fixture');
   reset();const timingGroup=fixtureGroup('timing');const d0=Date.now();const dc=executeGroupWithCache(timingGroup,{cwd:repo});const dcMs=Date.now()-d0;const d1=Date.now();const dh=executeGroupWithCache(timingGroup,{cwd:repo});const dhMs=Date.now()-d1;assert.equal(dc.status,'passed');assert.equal(dh.status,'reused');assert.equal(count(),1);assert.ok(dhMs<dcMs,`warm ${dhMs}ms should beat cold ${dcMs}ms`);
   console.log(`TIMING cross-worktree child cold=${coldWall}ms warm=${hotWall}ms; same-fixture direct cold=${dcMs}ms warm=${dhMs}ms`);
  });
  test('identical concurrent requests execute once via shared flight lock',()=>{
   reset();const cg=fixtureGroup('concurrent');const started=Date.now();const rs=runConcurrent([{cwd:repo,group:cg},{cwd:repo,group:cg}],{FIXTURE_SLEEP_MS:'450'});const wall=Date.now()-started;
   assert.deepEqual(rs.map(r=>r.status).sort(),['passed','reused']);assert.equal(count(),1);assert.equal(rs[0].fingerprint,rs[1].fingerprint);assert.ok(Math.max(...rs.map(r=>r.flightWaitMs||0))>0);
   console.log(`TIMING singleflight two-process wall=${wall}ms statuses=${rs.map(r=>r.status).join('+')} waitMs=${rs.map(r=>r.flightWaitMs||0).join(',')}`);
  });
  test('exact receipt A→B→A beats newer other key; invalid or missing exact never falls back',()=>{
   reset();const g=fixtureGroup('exact-key');const a=runJob(repo,g);assert.equal(a.status,'passed');
   const bInput='input-exact-B';write('input.txt',bInput);commit();const b=runJob(repo,g);assert.equal(b.status,'passed');assert.notEqual(a.fingerprint,b.fingerprint);
   // Explicit distinct mtimes remove file timestamp granularity ambiguity.
   fs.utimesSync(a.receiptFile,new Date(1000),new Date(1000));fs.utimesSync(b.receiptFile,new Date(2000),new Date(2000));
   const aData=fs.readFileSync(a.receiptFile,'utf8');write('input.txt','input-v1');commit();
   const hot=runJob(repo,g);assert.equal(hot.status,'reused');assert.equal(hot.fingerprint,a.fingerprint);assert.equal(count(),2);assert.equal(hot.receipt,a.receiptFile);
   // Both distinct keys are genuine across worktrees while the other key is newer.
   fs.writeFileSync(path.join(wtPath,'input.txt'),bInput);const pair=runConcurrent([{cwd:repo,group:g},{cwd:wtPath,group:g}]);
   assert.deepEqual(pair.map(r=>r.status),['reused','reused']);assert.deepEqual(pair.map(r=>r.fingerprint),[a.fingerprint,b.fingerprint]);assert.equal(count(),2);
   fs.writeFileSync(path.join(wtPath,'input.txt'),'input-v1');
   // A valid-looking but misnamed receipt must never rescue malformed/failed/missing exact evidence.
   fs.writeFileSync(b.receiptFile,aData);fs.utimesSync(b.receiptFile,new Date(5000000000000),new Date(5000000000000));
   fs.writeFileSync(a.receiptFile,'{bad json');let r=runJob(repo,g);assert.equal(r.status,'passed');assert.equal(r.cache.reason,'receipt-unreadable');assert.equal(count(),3);
   let bad=JSON.parse(fs.readFileSync(a.receiptFile,'utf8'));bad.status='failed';fs.writeFileSync(a.receiptFile,JSON.stringify(bad));r=runJob(repo,g);assert.equal(r.status,'passed');assert.equal(r.cache.reason,'previous-failed');assert.equal(count(),4);
   fs.unlinkSync(a.receiptFile);r=runJob(repo,g);assert.equal(r.status,'passed');assert.equal(r.cache.reason,'exact-receipt-missing');assert.equal(count(),5);
   // Two processes must repair the same invalid key once, even with another newer key.
   bad=JSON.parse(fs.readFileSync(a.receiptFile,'utf8'));fs.appendFileSync(path.join(cacheLayout(defaultCacheDir(repo)).logs,bad.results[0].log),'\nTAMPER');
   const repaired=runConcurrent([{cwd:repo,group:g},{cwd:wtPath,group:g}],{FIXTURE_SLEEP_MS:'450'});
   assert.deepEqual(repaired.map(x=>x.status).sort(),['passed','reused']);assert.equal(count(),6);assert.ok(repaired.some(x=>x.cache.reason==='log-hash-mismatch'));assert.ok(repaired.some(x=>x.cache.singleflightReused));
   console.log('TIMING exact-key A→B→A reused actual original '+hot.originalElapsedMs+'ms; 2 commands executed across 3 requests');
  });
  test('source changed during real flight wait rejects stale receipt and does not publish under old key',()=>{
   reset();const g=fixtureGroup('wait-input-change'),a=runJob(repo,g);assert.equal(a.status,'passed');
   const layout=cacheLayout(defaultCacheDir(repo)),old=fs.readFileSync(a.receiptFile,'utf8');fs.unlinkSync(a.receiptFile);
   const lock=acquireFlightLock(layout.locks,a.fingerprint,1000);assert.ok(lock.acquired);
   const n=++jobSeq,jobFile=path.join(helperDir,'job-'+n+'.json'),outFile=path.join(helperDir,'out-'+n+'.json'),marker=path.join(helperDir,'wait-'+n);
   fs.writeFileSync(jobFile,JSON.stringify({group:g,opts:{cwd:repo,lockTimeoutMs:10000}}));
   const child=spawn('node',[childFile],{cwd:helperDir,env:{...process.env,FIXTURE_COUNT:countFile,PLAN_JOB_FILE:jobFile,PLAN_OUT:outFile,PLAN_WAIT_MARKER:marker,PLAN_WATCH_LOCK:lock.path},stdio:'ignore'});
   const waitFor=file=>{const t=Date.now();while(!fs.existsSync(file)&&Date.now()-t<8000)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);assert.ok(fs.existsSync(file),'missing synchronization '+file);};
   try{
    waitFor(marker);write('input.txt','wait-changed'); // Actual lock open returned EEXIST; waiter already captured A.
    fs.writeFileSync(a.receiptFile,old);lock.release();waitFor(outFile);
    const r=JSON.parse(fs.readFileSync(outFile,'utf8'));assert.equal(r.status,'failed');assert.equal(r.cache.reason,'inputs-changed-before-reuse');assert.ok(r.cache.changedInputs.includes('input.txt'));assert.ok(r.flightWaitMs>0);assert.equal(r.receiptFile,null);assert.equal(count(),1);assert.equal(fs.readFileSync(a.receiptFile,'utf8'),old);
   }finally{lock.release();try{child.kill();}catch{}write('input.txt','input-v1');}
   assert.equal(runJob(repo,g).status,'reused');assert.equal(count(),1);
   // The existing post-run guard also rejects a real command that changes its input.
   reset();const m=fixtureGroup('during-execution-change'),changed=runJob(repo,m,{}, {FIXTURE_MUTATE_INPUT:'execution-changed'});
   assert.equal(changed.status,'failed');assert.equal(changed.results[0].passed,true);assert.equal(count(),1);
   const receipt=JSON.parse(fs.readFileSync(changed.receiptFile,'utf8'));assert.equal(receipt.status,'failed');assert.notEqual(receipt.inputAfter,receipt.fingerprint);
   write('input.txt','input-v1');const retried=runJob(repo,m);assert.equal(retried.status,'passed');assert.equal(retried.cache.reason,'previous-failed');assert.equal(count(),2);
  });
  test('isolated cacheInputs ignores unrelated files, re-executes on real dependencies; runtime closure stays conservative',()=>{
   reset();const iso=fixtureGroup('isolation');let r=runJob(repo,iso);assert.equal(r.status,'passed');assert.equal(count(),1);
   write('unrelated.js','u2');commit();r=runJob(repo,iso);assert.equal(r.status,'reused');assert.equal(count(),1);
   write('input.txt','input-v2');commit();r=runJob(repo,iso);assert.equal(r.status,'passed');assert.equal(count(),2);assert.equal(r.cache.reason,'inputs-changed');assert.ok((r.cache.changedInputs||[]).includes('input.txt'));
   write('run.mjs',fs.readFileSync(path.join(repo,'run.mjs'),'utf8')+'\n// changed\n');commit();r=runJob(repo,iso);assert.equal(r.status,'passed');assert.equal(count(),3);assert.equal(r.cache.reason,'inputs-changed');assert.ok((r.cache.changedInputs||[]).includes('run.mjs'));
   const rt={id:'runtime-fixture',seconds:2,commands:[['node','run.mjs']],coverage:{}};reset();r=runJob(repo,rt);assert.equal(r.status,'passed');assert.equal(count(),1);
   write('docs/readme.md','d2');commit();r=runJob(repo,rt);assert.equal(r.status,'reused');assert.equal(count(),1);
   write('unrelated.js','u3');commit();r=runJob(repo,rt);assert.equal(r.status,'passed');assert.equal(count(),2);assert.equal(r.cache.reason,'inputs-changed');assert.ok((r.cache.changedInputs||[]).includes('unrelated.js'));
   write('_analysis/note.md','n1');write('.qoder-input-images/shot.png','png');r=runJob(repo,rt);assert.equal(r.status,'reused');assert.equal(count(),2);
   write('_analysis/note.md','n2');commit();r=runJob(repo,rt);assert.equal(r.status,'reused');assert.equal(count(),2);
  });
  test('tampered log, failed receipt and changed environment/context never create false reuse',()=>{
   reset();const g=fixtureGroup('guards');let r=runJob(repo,g);assert.equal(r.status,'passed');assert.equal(count(),1);
   const receipt=JSON.parse(fs.readFileSync(r.receiptFile,'utf8')),logName=receipt.results[0].log,layout=cacheLayout(defaultCacheDir(repo));fs.appendFileSync(path.join(layout.logs,logName),'\nTAMPER\n');
   r=runJob(repo,g);assert.equal(r.status,'passed');assert.equal(count(),2);assert.equal(r.cache.reason,'log-hash-mismatch');
   const fg=fixtureGroup('guard-fail');reset();r=runJob(repo,fg,{}, {FIXTURE_FAIL:'1'});assert.equal(r.status,'failed');assert.equal(count(),1);
   r=runJob(repo,fg);assert.equal(r.status,'passed');assert.equal(count(),2);assert.equal(r.cache.reason,'previous-failed');
   const cg=fixtureGroup('guard-context'),ctx1={node:'v1',python:'p1',env:'e1'};reset();r=runJob(repo,cg,{context:ctx1});assert.equal(r.status,'passed');assert.equal(count(),1);
   r=runJob(repo,cg,{context:ctx1});assert.equal(r.status,'reused');assert.equal(count(),1);
   r=runJob(repo,cg,{context:{...ctx1,node:'v2'}});assert.equal(r.status,'passed');assert.equal(count(),2);assert.equal(r.cache.reason,'fingerprint-mismatch');
  });
 }finally{
  if(wtPath){try{fs.rmSync(wtPath,{recursive:true,force:true});}catch{}}
  fs.rmSync(repo,{recursive:true,force:true});fs.rmSync(helperDir,{recursive:true,force:true});
 }
});
test('efficiency diagnostics report selection savings, invalidation warnings and actionable files/rules; no test hard-fail on low skip',()=>{
 const hud=select(['src/35-hud.js']),hm=planMetrics(hud);assert.ok(hm.referenceSeconds>hm.selectedSeconds*10);assert.ok(hm.selectionSavings>0.9);
 assert.equal(planWarnings({mode:'changed',diff:{files:['src/35-hud.js']},selection:hud,metrics:hm}).filter(w=>w.code==='broad-selection').length,0);
 for(const id of ['selector','python-contracts','worker']){const g=matrix.groups.find(x=>x.id===id);assert.ok(Array.isArray(g.cacheInputs)&&g.cacheInputs.length,id+' must declare proven cacheInputs');assert.ok(!g.external,id+' must be cacheable');}
 const unkSel=select(['src/999-unmapped.js']),unk=planWarnings({mode:'changed',diff:{files:['src/999-unmapped.js']},selection:unkSel});const unkMsg=unk.find(w=>w.code==='mapping-rule-missing');assert.ok(unkMsg&&unkMsg.files.includes('src/999-unmapped.js')&&unkMsg.message.includes('tools/test-matrix.json'));
 const custom={groups:[{id:'ref-group',seconds:100},{id:'a',seconds:60},{id:'b',seconds:40}],rules:[{match:'^src/a\\.js$',groups:['a'],reason:'rule-a'}],knownTopLevelSource:['src/a.js'],full:['a','b'],quick:[],reference:['ref-group']};
 const sel=select(['src/a.js'],'changed',custom),met=planMetrics(sel,custom),broad=planWarnings({mode:'changed',diff:{files:['src/a.js']},selection:sel,metrics:met}).find(w=>w.code==='broad-selection');assert.ok(broad&&broad.files.includes('src/a.js')&&broad.rules.join(' ').includes('rule-a')&&broad.estimatedSeconds===60);
 const low=Array.from({length:10},()=>({eligibleSeconds:100,reusedSeconds:10,invalidations:[{reason:'inputs-changed'}]}));const lw=historyLowHit(low);assert.ok(lw&&lw.rate<0.3&&lw.rounds===10);assert.equal(historyLowHit(low.slice(0,9)),null);assert.equal(historyLowHit(Array.from({length:10},()=>({eligibleSeconds:100,reusedSeconds:50}))),null);
 const summaries=[{id:'guard-log',status:'passed',estimatedSeconds:50,inputScope:'runtime',cache:{status:'executed',reason:'log-hash-mismatch',inputScope:'runtime',changedInputs:[]}},{id:'guard-runtime',status:'passed',estimatedSeconds:50,inputScope:'runtime',cache:{status:'executed',reason:'inputs-changed',inputScope:'runtime',changedInputs:['src/35-hud.js']}}];
 const rw=resultWarnings({mode:'changed',reuseAllowed:true,metrics:{cacheEligibleGroups:2,cacheEligibleSeconds:100,cacheHitRate:0.1},summaries,history:low,flightWaitMs:500,executedMs:100,flightTimeouts:0});const codes=rw.map(w=>w.code);for(const c of ['cache-abnormal','runtime-input-changed','dependency-scope','scheduling-bottleneck'])assert.ok(codes.includes(c),'missing warning '+c);assert.ok(rw.find(w=>w.code==='runtime-input-changed').changedInputs.includes('src/35-hud.js'));
 const ci=checkReuse(receipt,group,key,()=>text,{input:'new'});assert.ok(!ci.ok);assert.equal(ci.reason,'inputs-changed');assert.deepEqual(ci.changedInputs,['input']);
 console.log(`EFFICIENCY hudSelectionSavings=${Math.round(hm.selectionSavings*100)}% referenceSeconds=${hm.referenceSeconds} selectedSeconds=${hm.selectedSeconds}`);
});
test('worker group covers T6.4 cache and CPU budget contracts; CPU diagnostics warn on contention/overcommit',()=>{
 const w=matrix.groups.find(g=>g.id==='worker');
 const commands=w.commands.map(c=>c[c.length-1]);
 for(const f of ['tests/t64-worker.test.mjs','tests/t64-cache.test.mjs','tests/cpu-budget.test.mjs'])assert.ok(commands.includes(f),'worker missing '+f);
 for(const f of ['tests/t64-cache.mjs','tests/cpu-budget.test.mjs','tools/shared-cache.mjs','tools/test-matrix.json','tools/cpu-budget-exec.mjs'])assert.ok(w.cacheInputs.includes(f),'worker cacheInputs missing '+f);
 const warns=resultWarnings({mode:'changed',reuseAllowed:true,metrics:{cacheEligibleGroups:1,cacheEligibleSeconds:1,cacheHitRate:1},summaries:[],history:[],flightWaitMs:0,executedMs:100,flightTimeouts:0,cpuWaitMs:6000,cpuBudget:{slots:8,parallelism:4}});
 const codes=warns.map(x=>x.code);
 assert.ok(codes.includes('cpu-budget-contention'));assert.ok(codes.includes('cpu-budget-overcommit'));
 assert.ok(!resultWarnings({mode:'changed',reuseAllowed:true,metrics:{cacheEligibleGroups:1,cacheEligibleSeconds:1,cacheHitRate:1},summaries:[],history:[],cpuWaitMs:10,cpuBudget:{slots:4,parallelism:4}}).some(x=>x.code.startsWith('cpu-budget')));
});

test('dedupe scan preserves string bytes, narrows ID stripping, and reports same-file and cross-file bodies as review',()=>{
 const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
 const sameName=[...extractTests("check('FC8 same contract',()=>{assert.ok(1)});",'tests/a.mjs'),...extractTests("check('FC8 same contract',()=>{assert.ok(1)});",'tests/b.mjs')];
 assert.ok(scanTests(sameName).blocking.some(x=>x.code==='DUP-NAME'));
 const strA=extractTests("check('space',()=>{assert.equal(result, \"a b\")});",'tests/a.mjs')[0];
 const strB=extractTests("check('nospace',()=>{assert.equal(result, \"ab\")});",'tests/a.mjs')[0];
 assert.notEqual(strA.h,strB.h);
 const spA=extractTests("check('spacing',()=>{assert.equal(1+1,2)});",'tests/a.mjs')[0];
 const spB=extractTests("check('spacing2',()=>{assert.equal(1 + 1, 2)});",'tests/a.mjs')[0];
 assert.equal(spA.h,spB.h);
 for(const [name,core] of [['MS7 produces ore','produces ore'],['WS7 produces ore','produces ore'],['Mining produces ore','mining produces ore'],['Forestry produces ore','forestry produces ore']])assert.equal(extractTests(`check('${name}',()=>{})`,'tests/x.mjs')[0].core,core);
 const combined=[
  ...extractTests("check('first',()=>{assert.equal(1+1,2)});",'tests/a.mjs'),
  ...extractTests("check('second',()=>{assert.equal(1 + 1, 2)});",'tests/a.mjs'),
  ...extractTests("check('third',()=>{assert.equal(1+1,2)});",'tests/b.mjs')
 ];
 const r=scanTests(combined);assert.equal(r.blocking.length,0);
 assert.ok(r.review.some(x=>x.code==='REVIEW-BODY-SAME-FILE'));assert.ok(r.review.some(x=>x.code==='REVIEW-BODY-CROSS-FILE'));
 const live=scanFiles(repoRoot);assert.equal(live.blocking.length,0,JSON.stringify(live.blocking));
});
test('AI receipt requires all eleven unique contracts, including dorm construction',()=>{
 const cmd=['node','tests/game-api-ai-contracts.mjs'];
 const rows=Array.from({length:11},(_,i)=>'PASS AC'+(i+1)+' fixture');
 const summary='AI CONTRACT TESTS 11/11 passed';
 const full=[...rows,summary].join('\n');
 assert.ok(resultOK(cmd,0,full));
 assert.ok(!resultOK(cmd,0,[...rows.slice(0,10),summary].join('\n')));
 assert.ok(!resultOK(cmd,0,full.replace('PASS AC11 fixture','PASS AC10 duplicate')));
 assert.ok(!resultOK(cmd,0,full.replace('11/11','10/10')));
});
test('Arena selects its short native protocol and requires all ten exact receipts',()=>{
 const cmd=['node','tests/arena.mjs'],rows=Array.from({length:10},(_,i)=>'PASS AR'+(i+1)+' fixture'),summary='ARENA-CONTRACTS 10/10',full=[...rows,summary].join('\n');
 for(const f of ['experiments/arena.mjs','experiments/arena-replay.mjs','experiments/arena-observation-evidence.mjs','experiments/fixtures/arena-v1.json','experiments/fixtures/arena-observation-v2.json','experiments/fixtures/arena-observation-v2-legacy.json.gz','experiments/fixtures/arena-observation-v2-compact.json.gz','tests/arena.mjs','tests/snapshot-feedback.mjs'])assert.deepEqual(ids([f]),['arena']);
 for(const f of ['experiments/game-api.mjs','src/61-game-api.js','src/62-game-snapshot.js','experiments/play-cli.mjs'])must([f],['arena']);
 assert.ok(resultOK(cmd,0,full));assert.ok(!resultOK(cmd,0,[...rows.slice(0,9),summary].join('\n')));assert.ok(!resultOK(cmd,0,full.replace('PASS AR10 fixture','PASS AR9 duplicate')));assert.ok(!resultOK(cmd,0,full+'\n'+summary));
 const fb=['node','tests/snapshot-feedback.mjs'],receipt='PASS SFB1 fixture\nSNAPSHOT-FEEDBACK 1/1';assert.ok(resultOK(fb,0,receipt));assert.ok(!resultOK(fb,0,'SNAPSHOT-FEEDBACK 1/1'));assert.ok(!resultOK(fb,0,receipt+'\n'+receipt));
});
test('information facts select precise native groups and reject incomplete receipts',()=>{
 const groups=[
  ['production-facts','PF',8,'PRODUCTION FACTS CONTRACTS 8/8 passed'],
  ['site-spatial-facts','S',3,'SITE-SPATIAL-FACTS 3/3'],
  ['road-facts','RFI',3,'ROAD-FACTS 3/3'],
  ['food-forecast','FF',4,'FOOD-FORECAST 4/4'],
  ['housing-info','HFI',5,'HOUSING-INFO 5/5']
 ];
 for(const [id,prefix,n,summary] of groups){
  const file='tests/'+id+'.mjs',cmd=['node',file],rows=Array.from({length:n},(_,i)=>'PASS '+prefix+(i+1)+' fixture'),full=[...rows,summary].join('\n');
  assert.deepEqual(ids([file]),[id]);assert.ok(select([],'quick').selected.some(g=>g.id===id));
  assert.ok(select([],'full').selected.some(g=>g.id===id));assert.ok(resultOK(cmd,0,full));
  assert.ok(!resultOK(cmd,0,[...rows.slice(0,-1),summary].join('\n')));
  assert.ok(!resultOK(cmd,0,full+'\n'+summary));
  assert.ok(!resultOK(cmd,0,full.replace('PASS '+prefix+n+' fixture','PASS '+prefix+1+' duplicate')));
 }
 must(['src/61-game-api.js'],groups.map(g=>g[0]));
 // Actual production-facts companions require their complete ordered
 // lifecycle identities, not merely a zero exit status or plausible summary.
 for(const [entry,labels,summary] of [
  ['tests/lot-lifecycle-contract.mjs',['LOT1','LOT2','LOT3'],'LOT-LIFECYCLE-CONTRACT 3/3'],
  ['tests/lot-lifecycle-ui.mjs',['LUI1.1','LUI1.2','LUI1.3','LUI1.4','LUI2','LUI3'],'LOT-LIFECYCLE-UI 6/6 passed']
 ]){
  assert.deepEqual(ids([entry]),['production-facts']);
  const rows=labels.map(x=>'PASS '+x+' contract'),cmd=['node',entry];
  const ok=lines=>resultOK(cmd,0,lines.join('\n'));
  assert.ok(ok([...rows,summary]));
  assert.ok(!ok([rows[0],...rows.slice(2),summary]));
  assert.ok(!ok([rows[0],rows[0],...rows.slice(2),summary]));
  assert.ok(!ok([summary,...rows]));
  assert.ok(!ok([...rows,summary,'PASS unexpected']));
  assert.ok(!ok([summary.replace(/\d+\/\d+/,'0/0')]));
 }
 assert.deepEqual(ids(['tests/workshop-batch-fixture.mjs']).sort(),['production-facts','rules']);
 for(const f of ['tests/dense-building-upgrades.mjs','tests/bakery-upgrade.mjs','tests/smithy-upgrade.mjs'])assert.deepEqual(ids([f]),['rules']);
 must(['src/70-pages.js'],['production-facts']);must(['src/31-placement.js'],['site-spatial-facts','road-facts']);
});
test('formal warehouse suites are selected, not replaced by prototype receipts',()=>{
 const id='industrial-warehouse';
 const paths=['tests/industrial-warehouse.mjs','tests/warehouse-reserved-index.mjs','src/26-industrial-warehouse.js'];
 for(const p of paths){const plan=select([p]);assert.deepEqual(plan.selected.map(g=>g.id),[id]);assert.deepEqual(plan.unknown,[]);}
 assert.ok(select([],'full').selected.some(g=>g.id===id));
 assert.ok(select([],'release').selected.some(g=>g.id===id));
 assert.ok(select(['src/42-harvest.js']).deferred.some(g=>g.id===id));
 const group=matrix.groups.find(g=>g.id===id);
 const physical=['node','tests/warehouse-economy-accounting.mjs'],warehouse=['node','tests/industrial-warehouse.mjs'],index=['node','tests/warehouse-reserved-index.mjs'];
 assert.deepEqual(group.commands,[physical,warehouse,index]);
 assert.deepEqual(ids([physical[1]]),[id]);
 const physicalSummary='PASS warehouse economy oracle: deposit, withdraw/refund, consume, cold read, demolition';
 assert.ok(resultOK(physical,0,physicalSummary));assert.ok(!resultOK(physical,0,'PASS partial fixture'));assert.ok(!resultOK(physical,0,physicalSummary+'\n'+physicalSummary));
 const rows=Array.from({length:13},(_,i)=>'ok '+(i+1)+' fixture'),summary='industrial warehouse V1 tests passed';
 assert.ok(resultOK(warehouse,0,[...rows,summary].join('\n')));
 assert.ok(!resultOK(warehouse,0,[...rows.slice(1),summary].join('\n')));
 assert.ok(!resultOK(warehouse,0,summary));assert.ok(!resultOK(warehouse,0,'warehouse prototype mechanism tests passed'));
 const checks=Array.from({length:4},(_,i)=>'PASS fixture '+i),end='WAREHOUSE RESERVED INDEX OK: 4/4 checks';
 assert.ok(resultOK(index,0,[...checks,end].join('\n')));
 assert.ok(!resultOK(index,0,[...checks.slice(1),end].join('\n')));
 assert.ok(!resultOK(index,0,[...checks.slice(0,3),checks[0],end].join('\n')));
});
test('wide depot guard selects native oracle and requires complete receipts',()=>{
 const id='depot-wide-guard',cmd=['node','tests/depot-wide-guard.mjs'],rows=[1,2,3,4].map(n=>'PASS DW'+n+' fixture'),summary='DEPOT-WIDE-GUARD 4/4',valid=[...rows,summary].join('\n');
 assert.deepEqual(ids([cmd[1]]),[id]);must(['src/40-pathfinding.js'],[id]);
 assert.ok(select([],'quick').selected.some(g=>g.id===id));assert.ok(select([],'full').selected.some(g=>g.id===id));
 assert.ok(resultOK(cmd,0,valid));assert.ok(!resultOK(cmd,0,[...rows.slice(1),summary].join('\n')));assert.ok(!resultOK(cmd,0,valid+'\n'+summary));
});
test('forest spatial index selects exact native group and requires a complete receipt',()=>{
 const id='forest-space-index',cmd=['node','tests/forest-space-index.mjs'],rows=[1,2,3,4].map(n=>'PASS FSI'+n+' fixture'),summary='FOREST-SPACE-INDEX 4/4',valid=[...rows,summary].join('\n');
 assert.deepEqual(ids([cmd[1]]),[id]);must(['src/48-first-30.js'],[id]);must(['src/00-scene.js'],[id]);
 assert.ok(select([],'quick').selected.some(g=>g.id===id));assert.ok(select([],'full').selected.some(g=>g.id===id));
 assert.ok(resultOK(cmd,0,valid));assert.ok(!resultOK(cmd,0,[...rows.slice(1),summary].join('\n')));assert.ok(!resultOK(cmd,0,valid+'\n'+summary));
});
test('production target projections select a native group and require exact receipts',()=>{
 const id='target-projection',cmd=['node','tests/production-target-projection.mjs'],rows=[1,2,3].map(n=>'PASS TP'+n+' fixture'),summary='TARGET-PROJECTION 3/3',valid=[...rows,summary].join('\n');
 assert.deepEqual(ids([cmd[1]]),[id]);must(['src/47-production-targets.js'],[id]);
 assert.ok(select([],'quick').selected.some(g=>g.id===id));assert.ok(select([],'full').selected.some(g=>g.id===id));
 assert.ok(resultOK(cmd,0,valid));assert.ok(!resultOK(cmd,0,[...rows.slice(1),summary].join('\n')));assert.ok(!resultOK(cmd,0,valid+'\n'+summary));
});
test('production readiness selects a native group and requires complete ordered receipts',()=>{
 const id='production-readiness',cmd=['node','tests/production-readiness.mjs'],rows=Array.from({length:10},(_,i)=>'PASS PR'+(i+1)+' fixture'),summary='PRODUCTION-READINESS 10/10',valid=[...rows,summary].join('\n');
 assert.deepEqual(ids([cmd[1]]),[id]);must(['src/45-villager-ai.js'],[id]);
 assert.ok(select([],'quick').selected.some(g=>g.id===id));assert.ok(select([],'full').selected.some(g=>g.id===id));
 assert.ok(resultOK(cmd,0,valid));assert.ok(!resultOK(cmd,0,[...rows.slice(1),summary].join('\n')));
 assert.ok(!resultOK(cmd,0,valid+'\n'+summary));
});
test('path priority selects precise group and rejects partial or duplicate receipts',()=>{
 const id='path-priority',cmd=['node','tests/path-priority.mjs'],rows=[1,2,3].map(n=>'PASS PQ'+n+' exact'),summary='PATH-PRIORITY 3/3',valid=[...rows,summary].join('\n');
 assert.deepEqual(ids([cmd[1]]),[id]);must(['src/40-pathfinding.js'],[id]);
 assert.ok(select([],'quick').selected.some(g=>g.id===id));assert.ok(select([],'full').selected.some(g=>g.id===id));
 assert.ok(resultOK(cmd,0,valid));assert.ok(!resultOK(cmd,0,[...rows.slice(1),summary].join('\n')));assert.ok(!resultOK(cmd,0,valid+'\n'+summary));
});
test('save reliability receipt requires exactly the ordered 21 named contracts and final summary',()=>{
 const cmd=['node','tests/save-reliability.mjs'], rows=[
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
 const summary='SAVE RELIABILITY SUMMARY: 21/21 passed', join=rs=>[...rs,summary].join('\n'), full=join(rows);
 assert.ok(resultOK(cmd,0,full));
 for(const bad of [join(rows.slice(0,-1)),join([...rows.slice(0,-1),rows[0]]),join([rows[1],rows[0],...rows.slice(2)]),join([...rows.slice(0,-1),'PASS SR21 forged']),full.replace('21/21','17/21'),'PASS any','SAVE RELIABILITY SUMMARY: 1/1 passed',full+'\n'+summary, full+'\nFAIL trailing',full+'\nPASS stray'])assert.ok(!resultOK(cmd,0,bad),bad);
 assert.ok(!resultOK(cmd,1,full));
});
test('material receipts require every unique physical contract and select only bounded groups',()=>{
 for(const [file,prefix,n,summary] of [['tests/material-pricing.mjs','MP',6,'MATERIAL PRICING: 6/6 passed'],['tests/material-entities.mjs','ME',8,'MATERIAL-ENTITY-CONTRACTS 8/8']]){
  const cmd=['node',file],rows=Array.from({length:n},(_,i)=>'PASS '+prefix+(i+1)+' actual');
  const text=[...rows,summary].join('\n');assert.ok(resultOK(cmd,0,text));assert.ok(!resultOK(cmd,0,[...rows.slice(0,-1),summary].join('\n')));assert.ok(!resultOK(cmd,0,text+'\n'+summary));assert.ok(!resultOK(cmd,0,text.replace(rows[n-1],rows[0])));
  assert.ok(ids([file]).includes('economy-quick'));assert.deepEqual(select([file]).unknown,[]);
 }
 for(const p of ['experiments/material-entity-campaign.mjs','experiments/fixtures/industry-economics/material-entity-native-first-winter.json','experiments/strict-frontier-first-winter.mjs','experiments/fixtures/industry-economics/strict-frontier-first-winter.json','docs/strict-frontier-opening.md','experiments/forestry-frontier-experiment.mjs','experiments/forestry-frontier-patches.mjs','experiments/forestry-frontier-checkpoint.mjs','experiments/forestry-frontier-contracts.mjs','experiments/fixtures/industry-economics/forestry-frontier-competition.json','docs/forestry-frontier-competition.md','experiments/forestry-protection-patches.mjs','experiments/forestry-protection-checkpoint.mjs','experiments/forestry-protection-overlap.mjs','experiments/fixtures/industry-economics/forestry-protection-competition.json','docs/forestry-protection-competition.md']){assert.deepEqual(select([p]).unknown,[]);assert.deepEqual(ids([p]),['selector']);}

 const frontierOpening=JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../experiments/fixtures/industry-economics/strict-frontier-first-winter.json'),'utf8'));
 assert.equal(frontierOpening.kind,'formal-strict-frontier-first-winter-not-golden');assert.match(frontierOpening.sourceTree,/^[0-9a-f]{40}$/);assert.match(frontierOpening.builtHtmlSha256,/^[0-9a-f]{64}$/);assert.equal(frontierOpening.runs.length,4);
 for(const r of frontierOpening.runs){assert.ok(Object.values(r.initial.resources).every(n=>n===0));assert.equal(r.initial.population,5);assert.equal(r.initial.hallProgress,0);assert.equal(r.initial.roads,0);assert.equal(r.end.population,5);assert.equal(r.end.time,360);assert.equal(r.recipeFailures,0);assert.equal(r.sourceMismatches,0);assert.equal(r.materialBalance.wood.residual,0);assert.equal(r.materialBalance.stone.residual,0);assert.equal(r.coldBalanceEqual,true);}
 assert.ok(frontierOpening.runs.filter(r=>r.policy==='fuel-first').every(r=>r.periods[3].heatBurn===5.4&&r.periods[3].heatShortfallSeconds===0&&r.laterFoodShortfallApprox===0));
 assert.ok(frontierOpening.runs.find(r=>r.policy==='lumber-first'&&r.seed===11).periods[3].heatShortfallSeconds>0);
 assert.deepEqual(select(['src/00-frontier-layout.js']).unknown,[]);
 const woodland=JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../experiments/fixtures/industry-economics/forestry-frontier-competition.json'),'utf8'));
 assert.equal(woodland.kind,'forestry-frontier-real-compared-not-golden');assert.match(woodland.sourceTree,/^[0-9a-f]{40}$/);assert.match(woodland.sourcePatchSha256,/^[0-9a-f]{64}$/);assert.equal(woodland.runs.length,6);assert.equal(woodland.sourcePatchSha256,crypto.createHash('sha256').update(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../experiments/forestry-frontier-patches.mjs'))).digest('hex'));
 const variants=['current','slots6','established-token'];for(const seed of [11,37]){const rows=woodland.runs.filter(r=>r.seed===seed);assert.deepEqual(rows.map(r=>r.arm),variants);assert.equal(new Set(rows.map(r=>r.initialTreesHash)).size,1);for(const r of rows){assert.ok(Object.values(r.initial.resources).every(n=>n===0));assert.equal(r.initial.population,5);assert.equal(r.initial.hallProgress,0);assert.equal(r.end.population,5);assert.equal(r.recipeFailures,0);assert.equal(r.sourceMismatches,0);assert.equal(r.materialBalance.wood.residual,0);assert.equal(r.materialBalance.stone.residual,0);assert.equal(r.coldBalanceEqual,true);assert.equal(r.forestry.recut,0);assert.ok(r.end.time<=720);}}
 assert.deepEqual(woodland.runs.filter(r=>r.seed===37).map(r=>r.first.tools.time),[694,681,622]);assert.ok(woodland.runs.filter(r=>r.seed===11).every(r=>!r.first.tools&&r.end.time===720));assert.deepEqual(woodland.commonCheckpoint.branches.map(r=>r.arm),variants);assert.ok(woodland.commonCheckpoint.branches.every(r=>r.exactRestore&&r.minPop===5&&r.minMature>=6));assert.equal(new Set(woodland.commonCheckpoint.branches.map(r=>JSON.stringify(r.from))).size,1);assert.ok(woodland.controlledContracts.checks.every(r=>r.slots===6&&r.seventhRejected&&r.noWood&&r.nativeIdentityEqual&&r.forageCap===1&&r.repeatQuota===0));assert.ok(woodland.controlledContracts.tokenChecks.every(r=>r.reserveProtected&&r.readOnly&&r.preview===r.expected));

 const protection=JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../experiments/fixtures/industry-economics/forestry-protection-competition.json'),'utf8'));
 assert.equal(protection.kind,'forestry-protection-research-not-golden');assert.match(protection.sourceTree,/^[0-9a-f]{40}$/);assert.match(protection.realCheckpoint.snapshotSHA,/^[0-9a-f]{64}$/);assert.equal(protection.sourcePatchSha256,crypto.createHash('sha256').update(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../experiments/forestry-protection-patches.mjs'))).digest('hex'));assert.equal(protection.reusedPatchSha256,woodland.sourcePatchSha256);
 const arms=protection.realCheckpoint.runs;assert.deepEqual(arms.map(r=>r.arm),['current','slots6','current-protected','slots6-protected','token-protected']);assert.ok(arms.every(r=>r.exactRestore&&r.coldEqual&&r.initial.pop===5&&r.initial.overlap===0&&r.min.pop===5&&r.periods.every(p=>p.recipeFailures===0)));
 assert.deepEqual(arms.slice(0,2).map(r=>r.endTime),[900,900]);assert.deepEqual(arms.slice(0,2).map(r=>r.newAppendedSlotsReCut),[4,5]);assert.ok(arms.slice(0,2).every(r=>r.cycles.every(c=>c.planted<c.mature&&c.mature<c.cut)));
 assert.deepEqual(arms.map(r=>r.shortOutcome.cut),[4,4,4,4,6]);assert.deepEqual(arms.map(r=>r.shortOutcome.state.foodCapacity),[16.5,16.5,16.5,16.5,16.5]);
 const overlap=protection.controlledOverlap;assert.equal(overlap.fixture.initial.overlap,15);assert.equal(overlap.fixture.initial.foodCapacity,6.5);assert.deepEqual(overlap.branches.map(r=>r.woodDelivery),[6,6]);assert.deepEqual(overlap.branches.map(r=>r.end.foodCapacity),[4.5,6.5]);assert.deepEqual(overlap.branches.map(r=>r.foodDelivery),[10.5,13]);assert.ok(overlap.contracts.twoHutReadOnly&&overlap.contracts.overlapHutUnion<overlap.contracts.separateCapacityWrong&&overlap.contracts.completionRejectedWithoutWood&&overlap.contracts.preservedQuota&&overlap.contracts.debtCapBlocked&&overlap.contracts.playerDisabledReplantNotDebtBlocked);
 const data=JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),'../experiments/fixtures/industry-economics/material-entity-native-first-winter.json'),'utf8'));
 assert.equal(data.kind,'new-material-version-normal-start-not-golden');assert.match(data.sourceTree,/^[0-9a-f]{40}$/);assert.match(data.builtHtmlSha256,/^[0-9a-f]{64}$/);assert.deepEqual(data.runs.map(r=>r.seed),[11,37]);
 for(const r of data.runs){assert.equal(r.initial.wood,7);assert.equal(r.initial.stone,0);assert.equal(r.initial.tools,0);assert.equal(r.initial.food,86);assert.equal(r.yearOne.t,360);assert.equal(r.yearOne.pop,5);assert.ok(r.firstTool>0&&r.firstTool<=360);assert.equal(r.periods.length,4);assert.ok(r.periods.every(p=>p.foodShortfallSeconds===0&&p.heatShortfallSeconds===0&&p.recipeFailures===0));assert.ok(r.recipeSummary.blacksmith.matched>0);}
});
console.log(`TEST PLAN CONTRACTS ${passed}/${passed} passed`);
