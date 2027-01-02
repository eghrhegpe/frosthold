import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {bootGame} from '../experiments/game-api.mjs';

const data=x=>JSON.parse(JSON.stringify(x));
const coords=({x,z})=>({x,z});
const request=[
 {op:'init',seed:11},
 {op:'execute',action:{type:'build',building:'gather',x:2,z:3,rot:0}},
 {op:'advance',seconds:19.75},
 {op:'clearingSites',tool:'fell',limit:8},
 {op:'clearingSites',tool:'fell',limit:8,forageImpact:true},
 {op:'clearingQuote',tool:'fell',cells:[{x:15,z:11},{x:15,z:11},{x:12,z:15}]}
];
const run=spawnSync(process.execPath,['experiments/arena.mjs'],{cwd:new URL('../',import.meta.url),
 input:request.map((r,id)=>JSON.stringify({id,...r})).join('\n')+'\n',encoding:'utf8'});
assert.equal(run.status,0,run.stderr);
const wire=run.stdout.trim().split('\n').map(line=>JSON.parse(line));
assert.equal(wire.length,request.length);
assert.ok(wire.every(r=>r.ok));
const [,,,legacy,opt,batch]=wire;
const labor=batch.laborImpact;
assert.equal(labor.basis,'currentSnapshotNotDispatchForecast');
assert.deepEqual(labor.additional,{cells:2,units:5,remainingWorkUnits:5,claimedCells:0,minimumWorkPersonSeconds:30,atCurrentSpeedPersonSeconds:50});
assert.deepEqual(labor.workers,{ready:5,idleNow:1,clearing:0,foodProductionOrTravel:2,foodLogistics:1,other:1});
assert.equal(labor.queueExceedsIdleNow,true);
assert.equal(labor.displacedFoodWorkers,null);assert.equal(labor.projectedFoodLoss,null);
assert.deepEqual(labor.stockOnly,{horizonSeconds:30,food:1,consumption:2.67,balance:-1.67,status:'shortIfNoDeliveries'});
const untouched=JSON.parse(JSON.stringify(request));
untouched.at(-1).cells=[{x:10,z:5},{x:11,z:5},{x:12,z:5},{x:13,z:5},{x:5,z:8}];
const noEcology=spawnSync(process.execPath,['experiments/arena.mjs'],{cwd:new URL('../',import.meta.url),
 input:untouched.map((r,id)=>JSON.stringify({id,...r})).join('\n')+'\n',encoding:'utf8'});
assert.equal(noEcology.status,0,noEcology.stderr);
const sol=JSON.parse(noEcology.stdout.trim().split('\n').at(-1));
assert.equal(sol.forageImpact.seasonCapacityLoss,0);
assert.equal(sol.laborImpact.additional.minimumWorkPersonSeconds,54);
assert.equal(sol.laborImpact.additional.atCurrentSpeedPersonSeconds,90);
assert.equal(sol.laborImpact.queueExceedsIdleNow,true);
assert.deepEqual(opt.sites.map(({treeCount,forageImpact,...s})=>s),legacy.sites);
assert.equal(batch.requestedCells,3);assert.equal(batch.quotedCells,2);
assert.equal(batch.wood,5);assert.equal(batch.forageImpact.seasonCapacityLoss,2);
assert.equal(batch.forageImpact.seasonRemainingLoss,1);
assert.ok(batch.cells.some(c=>c.wood===2&&c.forageImpact.seasonCapacityLoss===1&&c.forageImpact.seasonRemainingLoss===0),'already eaten quota does not count as foregone food');
console.log('Arena actual stdio: pre-felling seed 11 / t19.75 legal reconstruction, duplicate-safe batch returns 5 wood / −2 nominal / −1 remaining food.');

const {api,sim,snapshot}=bootGame(11,{tutorial:false});
assert.ok(api.execute(request[1].action).ok);
assert.ok(api.advance(19.75).ok);
const before=snapshot.capture();
assert.equal(api.clearingQuote('fell',[{x:-1,z:0}]).code,'badArguments');
const q=data(api.clearingQuote('fell',request.at(-1).cells));
assert.ok(snapshot.compare(before,snapshot.capture()).equal,'public quotes are observational only');
const confirmed=data(api.execute({type:'clearCells',tool:'fell',cells:request.at(-1).cells}));
assert.ok(confirmed.ok);
assert.deepEqual(confirmed.result.cells,q.cells.map(({treeCount,forageImpact,...c})=>c));
const enqueued=data(api.clearingQuote('fell',request.at(-1).cells));
assert.equal(enqueued.quotedCells,0);assert.equal(enqueued.wood,0);
assert.equal(enqueued.laborImpact.additional.units,0);
assert.equal(enqueued.laborImpact.queued.units,5);
assert.equal(enqueued.laborImpact.queued.claimedCells,0);
assert.equal(enqueued.laborImpact.queued.minimumWorkPersonSeconds,30);
assert.equal(enqueued.laborImpact.queueExceedsIdleNow,true);
assert.ok(api.advance(60).ok);
assert.equal(sim.groundLots.filter(l=>l.kind==='wood').reduce((sum,l)=>sum+l.amount,0)+(sim.deliveries.wood||0),5);

const fixture=bootGame(11,{tutorial:false});
const {api:fa,sim:fs,snapshot:fx}=fixture;
// Two active test huts in placed sites. This is only a mechanism fixture
// for a true shared range; zero-material live play was exercised above.
const first=fa.sites('gather',1)[0];assert.ok(first);fs.seedBuild('gather',...first);
const second=fa.sites('gather',1)[0];assert.ok(second);fs.seedBuild('gather',...second);
const dual=fa.clearingSites('fell',64,{forageImpact:true}).find(s=>s.forageImpact.buildingIds.length===2);
assert.ok(dual,'fixture must have at least one cell shared by both real huts');
const two=dual.forageImpact;
assert.ok(two.seasonCapacityLoss>0&&two.seasonCapacityLoss<=1,'one forest cell cannot debit its quota once per hut');
const snap=fx.capture();
const duplicate=fa.clearingQuote('fell',[coords(dual),coords(dual)]);
assert.equal(duplicate.quotedCells,1);assert.equal(duplicate.wood,dual.wood);
assert.deepEqual(data(duplicate.forageImpact),data(two));
assert.ok(fx.compare(snap,fx.capture()).equal);
console.log('Native contract: quote/receipt match, actual wood delivered/ground conservation, two covered huts share a single cell debit, snapshots unchanged.');
const open=fs.grid.find(t=>t.type==='grass'&&!t.road&&!t.roadSite&&!t.build&&!t.clearing&&
 fs.treeRecords.every(p=>p.cell!==t.z*22+t.x)&&
 Math.hypot(t.wx,t.wz)>1.5);
assert.ok(open);
assert.ok(fs.plantedTreeSlot(open.z*22+open.x)>=0);
const sapling=fa.clearingQuote('fell',[coords(open)]);
assert.equal(sapling.quotedCells,1);
assert.equal(sapling.cells[0].treeCount,1);
assert.equal(sapling.wood,0);
assert.equal(sapling.forageImpact.seasonCapacityLoss,0);
