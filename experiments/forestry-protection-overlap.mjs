// A deliberately constructed mature-overlap fixture (not a true zero-start).
// Both branches clone the identical native state, including finite explicitly
// seeded food and wood zero. Real GameAPI ticks/transport; no stock grants after t0.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {armBoot,runBranch,sharedFood,forestSample} from './forestry-protection-checkpoint.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex'),clone=x=>JSON.parse(JSON.stringify(x));
const seed=37;
const h=armBoot(seed,'current',{historicalFrontierFixture:true}),{sim,api,snapshot}=h;
assert.equal(sim.frontierVersion,0);assert.equal(sim.materialVersion,2);
const yard=sim.buildings.find(b=>b.type==='lumber'),hall=sim.buildings.find(b=>b.type==='hall');
const L=new Set(sim.treeRecords.filter(p=>!sim.removedTrees.has(p.id)&&Math.hypot(p.x-yard.x,p.z-yard.z)<4.8&&!sim.grid[p.cell].build&&!sim.grid[p.cell].road).map(p=>p.id));
const rows=api.sites('gather',600).filter(p=>sim.footprintCells('gather',...p).every(t=>t?.type==='grass')).map(p=>{const ids=sim.forestTrees({x:p[0],z:p[1],type:'gather',rot:p[2]});const cells=new Map();for(const id of ids){const t=sim.treeRecords[id];cells.set(t.cell,(cells.get(t.cell)||0)+1);}return {p,cap:[...cells.values()].reduce((n,c)=>n+Math.min(1,c*.5),0),overlap:ids.filter(i=>L.has(i)).length};}).filter(q=>q.overlap>=6&&q.cap>=4&&q.cap<=16&&L.size-q.overlap>=3).sort((a,b)=>b.overlap-a.overlap||b.cap-a.cap);
const chosen=rows[0];assert.ok(chosen,'no legal mature overlapping site');
sim.seedBuild('gather',...chosen.p);const camp=sim.buildings.at(-1);
for(const b of sim.buildings){b.active=b===yard||b===hall||b===camp;b.workers=[];}
for(const v of sim.villagers)sim.releaseVillager(v);
yard.staffLimit=2;yard.forestCut=true;yard.forestPlant=true;yard.plantSpecies='pine';camp.staffLimit=2;yard.stopAt=null;camp.stopAt=null;
sim.resources.foodTypes={grain:60,vegetable:0,protein:0,fruit:0,bread:0};sim.resources.firewood=16;sim.resources.wood=0;sim.resources.stone=0;sim.resources.tools=0;sim.resources.ore=0;
assert.ok(sim.save());const raw=sim.savedRaw,saved=snapshot.capture(),initial=forestSample(sim);
assert.ok(initial.overlap>=6&&initial.woodOnly>=3&&initial.foodCapacity<16);
const branches=[];
for(const arm of process.argv.includes('--contracts-only')?[]:['current','current-protected']){
 const result=runBranch({seed,arm,raw,saved,duration:180,short:180});branches.push(result);
 console.error(JSON.stringify({arm,initial:result.initial,end:result.end,min:result.min,peakDebt:result.peakDebt,peakStumps:result.peakStumps,cut:result.cut,plant:result.plant,woodDelivery:result.woodDelivery,foodDelivery:result.foodDelivery,rejected:result.rejected}));
}
// Independent source-level gates on the same real overlapping fixture.
// Direct controlled setup only for negative/positive witnesses, not a campaign.
const expose=`globalThis.__forestProbe.fixture={forestFoodProtection,forestFoodCutAllowed,forestTreeAllowed,forestPlantDebt,forestOptions,forestRange,forageQuotaParts};`;
const c=armBoot(seed,'current-protected',{nativeRaw:raw,experimentPatch:expose}),s=c.sim,f=s.forestProbe.fixture;
assert.ok(c.snapshot.restore(saved).ok);const before=c.snapshot.capture();
const actual=sharedFood(s),protected0=f.forestFoodProtection(),l=s.buildings.find(b=>b.type==='lumber'&&b.active!==false),g=s.buildings.find(b=>b.type==='gather'&&b.active!==false);
assert.equal(protected0.C,actual.capacity);assert.equal(protected0.R,actual.remaining);
const timber=s.treeRecords.filter(p=>f.forestRange(l,p.id)&&!s.removedTrees.has(p.id)),nonOverlap=timber.find(p=>!protected0.ids.has(p.id)),harmful=timber.find(p=>protected0.ids.has(p.id)&&!f.forestFoodCutAllowed(p.id,protected0)),safeThird=timber.find(p=>protected0.ids.has(p.id)&&f.forestFoodCutAllowed(p.id,protected0));
assert.ok(nonOverlap&&harmful&&safeThird);assert.equal(f.forestFoodCutAllowed(nonOverlap.id,protected0),true);assert.equal(f.forestFoodCutAllowed(harmful.id,protected0),false);assert.equal(f.forestFoodCutAllowed(safeThird.id,protected0),true);
const sameCell=timber.find(p=>p.id!==safeThird.id&&protected0.ids.has(p.id)&&p.cell===safeThird.cell);assert.ok(sameCell);
assert.equal(f.forestFoodCutAllowed(safeThird.id,f.forestFoodProtection(new Set([sameCell.id]))),false);
assert.ok(c.snapshot.compare(before,c.snapshot.capture()).equal);
const quota=s.forageSeasonState(),cellIds=[...protected0.ids].filter(id=>s.treeRecords[id].cell===harmful.cell),tickets=()=>f.forageQuotaParts(cellIds,quota.used,10).map(p=>({...p,hut:'controlled-overlap',season:quota.key}));
const eaten=s.forageDebit(tickets(),10);assert.ok(eaten>0);assert.equal(s.forageDebit(tickets(),10),0);assert.equal(f.forestFoodCutAllowed(harmful.id,f.forestFoodProtection()),false);
const usedBefore=JSON.stringify(quota.used);
// Position a deliberately pre-claimed worker at harmful actual mature target.
// Existing claim expenditure is unchanged; completion emits no wood.
for(const b of s.buildings)b.workers=[];
for(const v of s.villagers)Object.assign(v,{job:null,state:'idle',wait:1e9,retryAt:1e9,readyAt:0,path:[],wandering:false});
const v=s.villagers[0];l.workers=[v];Object.assign(v,{job:l,state:'working',treeId:harmful.id,planting:false,wait:0,x:harmful.x,z:harmful.z,tx:harmful.x,tz:harmful.z,readyAt:0,retryAt:0,path:[]});delete v.workCycleBasis;
const priorWood=s.resources.wood,priorLots=s.groundLots.filter(l=>l.kind==='wood').length;
let steps=0;while(v.job===l&&steps<240){s.stepVillagers(.05);s.setTimeForWorkTest(s.gameTime+.05);steps++;}
assert.ok(v.job!==l);assert.equal(s.removedTrees.has(harmful.id),false);assert.equal(s.resources.wood,priorWood);assert.equal(s.groundLots.filter(l=>l.kind==='wood').length,priorLots);
assert.equal(JSON.stringify(quota.used),usedBefore);assert.ok(s.forestProbe.events.some(e=>e.kind==='cut-rejected'&&e.id===harmful.id&&e.reason==='food-protection'));
l.staffLimit=1;const debtTree=timber.find(p=>p.id!==nonOverlap.id&&!s.removedTrees.has(p.id)&&!protected0.ids.has(p.id));assert.ok(debtTree);
assert.ok(s.removeTreeInstance(debtTree.id));s.stumps.add(debtTree.id);debtTree.state='stump';
assert.equal(f.forestPlantDebt(l),1);assert.equal(f.forestTreeAllowed(nonOverlap.id,null,new Set()),false);
l.forestPlant=false;assert.equal(f.forestTreeAllowed(nonOverlap.id,null,new Set()),true);
// Add a second actual legal grass-site gather in this local negative-control
// fixture. Separate station estimates must not create duplicate forest food.
const firstIds=new Set(s.forestTrees(g));const secondSites=c.api.sites('gather',600).filter(p=>s.footprintCells('gather',...p).every(t=>t?.type==='grass')).map(p=>({p,n:s.forestTrees({x:p[0],z:p[1],type:'gather',rot:p[2]}).filter(id=>firstIds.has(id)).length})).filter(q=>q.n>=2).sort((a,b)=>b.n-a.n);
assert.ok(secondSites.length);s.seedBuild('gather',...secondSites[0].p);const g2=s.buildings.at(-1);g2.staffLimit=2;
const union=f.forestFoodProtection(),separate=s.forageRangeStats(g).seasonCapacity+s.forageRangeStats(g2).seasonCapacity;
assert.ok(union.C<separate);assert.equal(union.C,sharedFood(s).capacity);assert.equal(union.R,sharedFood(s).remaining);
const unionState=c.snapshot.capture();f.forestFoodProtection();assert.ok(c.snapshot.compare(unionState,c.snapshot.capture()).equal);
const contracts={overlapHutUnion:union.C,separateCapacityWrong:separate,twoHutReadOnly:true,sameSharedQuota:actual.capacity===protected0.C,nonOverlapAllowed:nonOverlap.id,capacityReducingCutRejected:harmful.id,thirdTreeAllowed:safeThird.id,anotherPendingClaimBlocks:sameCell.id,readOnlyExact:true,consumedWholeCell:eaten,duplicateQuotaZero:true,futureCapacityProtectedAfterUse:true,completionRejectedWithoutWood:true,completionTicks:steps,preservedQuota:true,debtCapBlocked:true,playerDisabledReplantNotDebtBlocked:true};
console.log(JSON.stringify({kind:'forestry-protection-controlled-overlap-not-campaign',sourceCommit:execFileSync('git',['rev-parse','HEAD'],{cwd:new URL('../',import.meta.url),encoding:'utf8'}).trim(),seed,fixture:{historicalFrontier:true,finiteFood:60,finiteFirewood:16,wood:0,actualTerrain:true,syntheticCompleteGather:chosen.p,lumber:[yard.x,yard.z],snapshotSHA:hash(JSON.stringify(saved)),nativeSHA:hash(raw),initial},branches,contracts},null,2));
