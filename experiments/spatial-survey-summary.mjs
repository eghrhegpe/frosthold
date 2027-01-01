// Validate full generated scenes and store only small, provenance-bound
// receipts/key locations. Native spot checks are done only under the matching
// source tree; a historical static dataset is never relabeled as current.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {bootGame} from './game-api.mjs';
const args=process.argv.slice(2),out=args.find(x=>x.startsWith('--out='))?.slice(6),files=args.filter(x=>!x.startsWith('--'));
assert.ok(files.length);
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const currentTree=execFileSync('git',['rev-parse','HEAD:src'],{encoding:'utf8'}).trim();
const results=[];
for(const file of files){
 const raw=fs.readFileSync(file,'utf8'),d=JSON.parse(raw),n=d.world.width*d.world.height;
 assert.equal(d.schema,'frosthold-spatial-survey-v1');assert.equal(d.grid.length,n);assert.equal(d.evidence.exactSnapshotUnchanged,true);
 assert.ok(d.grid.every((t,i)=>t.cell===i&&t.x===i%d.world.width&&t.z===Math.floor(i/d.world.width)));
 const byTree=new Map(d.treeRecords.map(t=>[t.id,t]));assert.equal(byTree.size,d.treeRecords.length);
 const summary={file:file.split('/').at(-1),sha256:sha(raw),bytes:Buffer.byteLength(raw),source:d.source,world:{seed:d.world.seed,width:d.world.width,height:d.world.height,time:d.world.time,materialVersion:d.world.materialVersion,experimentalSize:d.world.experimentalSize??false,routeMode:d.world.routeMode??null},layers:{},pairs:d.pairs.map(p=>({...p})),highlights:[]};
 for(const [name,layer] of Object.entries(d.layers)){
  const seen=new Set();
  for(const s of layer.sites){
   assert.ok(s.legalRotations.includes(s.rot));assert.ok(s.footprint.every(i=>Number.isInteger(i)&&i>=0&&i<n));assert.equal(new Set(s.footprint).size,s.footprint.length);
   for(const r of s.legalRotations){const key=[s.x,s.z,r].join(',');assert.ok(!seen.has(key),'duplicate candidate rotation '+key);seen.add(key);}
   assert.equal(s.netBenefit,null);
   if(name==='lumber'||name==='gather'){
    const f=s.forest;assert.equal(f.eligibleCuts,null);assert.equal(f.sustainableWoodPerYear,null);
    assert.equal(f.workableAfter,f.workableTreeIds.length);assert.equal(new Set(f.workableTreeIds).size,f.workableAfter);
    for(const id of f.workableTreeIds){const t=byTree.get(id);assert.ok(t);assert.equal(t.state,'mature');assert.ok(!s.footprint.includes(t.cell));}
    if(name==='lumber'){assert.equal(f.oneTimeWood,f.workableTreeIds.reduce((n,id)=>n+byTree.get(id).woodPerMatureTree,0));assert.ok(f.cutStockUpper<=f.oneTimeWood);}
    else assert.ok(f.seasonRemaining<=f.seasonCapacity+1e-7);
   }
  }
  summary.layers[name]={status:layer.status,coverage:layer.coverage,rowCount:layer.sites.length,legalRotationCount:seen.size,anchorCount:layer.spatialAnchorCount??null,accessDeclared:layer.accessDeclared??null};
  for(const h of d.highlights.filter(h=>layer.sites.some(s=>s.id===h.siteId))){
   const row=layer.sites.find(s=>s.id===h.siteId);
   // Preserve actual raw values at the named key points, not a ranking.
   summary.highlights.push({...h,site:row});
  }
 }
 if(d.source.sourceTree===currentTree&&d.layers.lumber.status==='native'&&!d.world.experimentalSize){
  // Verify public GameAPI facts at the key positions in the very same native
  // source. Complete candidate ordering/coverage already came from api.sites.
  const {sim,api,snapshot}=bootGame(d.world.seed,{search:'?new=1&seed='+d.world.seed+'&size='+d.world.width+'&tutorial=0'});
  const before=snapshot.capture();
  for(const l of ['lumber','gather']){
   const layer=d.layers[l],actual=api.sites(l,n*4);
   assert.equal(actual.length,layer.spatialAnchorCount);
   const key=row=>row.slice(0,2).join(','),expected=[...new Set(layer.sites.map(s=>[s.x,s.z].join(',')))];
   assert.equal(JSON.stringify(actual.map(key)),JSON.stringify(expected));
   for(const h of summary.highlights.filter(h=>h.site.type===l)){
    const row=h.site,b=api.explain({building:l,x:row.x,z:row.z,rot:row.rot}).building;
    assert.equal(b.placementBlockReason,'');
    if(l==='lumber'){assert.equal(row.forest.workableAfter,b.forestry.matureTrees);assert.equal(row.forest.workableAfter,b.forestry.cutCandidates);assert.equal(row.forest.openPlantTasks+row.forest.stumpTasks,b.forestry.plantCandidates);assert.equal(b.forestry.eligibleCuts,null);}
    else{assert.equal(row.forest.seasonCapacity,b.forage.seasonCapacity);assert.equal(row.forest.seasonRemaining,b.forage.seasonRemaining);}
   }
  }
  assert.ok(snapshot.compare(before,snapshot.capture()).equal);
  summary.nativeKeySpotCheck=true;
  if(d.world.width===22&&d.world.seed===37){
   const ab=d.pairs.find(p=>p.type==='lumber');assert.deepEqual([ab.firstTreeCount,ab.secondTreeCount,ab.intersectionCount,ab.unionCount,ab.secondUniqueCount],[32,34,32,34,2]);
   // Explicit completed-building fixture, not a funded settlement. It only
   // tests that stock/disable gates and physical tree resources are distinct.
   sim.seedBuild('lumber',2,3);sim.seedBuild('lumber',4,2);
   const [a,b]=sim.buildings.filter(x=>x.type==='lumber');
   const p1=sim.forestryPlan(a,null,true),p2=sim.forestryPlan(b,null,true);
   assert.equal(sim.forestMatureIn(a),32);assert.equal(sim.forestMatureIn(b),34);
   const union=new Set([...p1.allowedCuts,...p2.allowedCuts]);assert.equal(union.size,34);
   a.stopAt=0;b.stopAt=0;
   const stopped=sim.forestryPlan(a,null,true);assert.equal(stopped.mature,0);assert.equal(stopped.allowedCuts.size,0);assert.equal(sim.forestMatureIn(a),32);
   summary.mechanismFixture={kind:'controlled complete buildings, no payment/time',trees:[32,34],eligibleUnion:union.size,stockStop:{rawPlanMature:stopped.mature,eligible:stopped.allowedCuts.size,physicalMature:sim.forestMatureIn(a)}};
   assert.ok(snapshot.restore(before).ok);assert.ok(snapshot.compare(before,snapshot.capture()).equal);
  }
 }else summary.nativeKeySpotCheck=false;
 results.push(summary);console.error('PASS spatial scene',summary.file,JSON.stringify(summary.layers));
}
const data={schema:'frosthold-spatial-survey-receipt-v1',scenes:results};
if(out)fs.writeFileSync(out,JSON.stringify(data,null,0)+'\n');else console.log(JSON.stringify(data));
