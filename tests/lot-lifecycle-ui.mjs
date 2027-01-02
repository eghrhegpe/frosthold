import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

// 阶段 2 第一切片：生产摘要与建筑检查面板只读消费 lotLifecycleSummary。
// 只验证展示投影的批次数/数量双维度、三阶段互斥和部分入库守恒；不改生产规则或存档。
const probe=`globalThis.__experimentProbe={productionObjectModel,siteOverviewModel,siteStatTiles,siteFacts,dropGoods,reserveLot,collectLot,finishLot,fieldLots,lotLifecycleSummary};`;
const boot=()=>bootGame(11,{tutorial:false,experimentPatch:probe});
const close=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-6,`${msg||''} ${a} != ${b}`);
const firstSpot=(sim,type,rot=0)=>{
 for(const centralOnly of [true,false])for(const t of sim.grid){
  if(type!=='mill'&&centralOnly&&(Math.abs(t.wx)>4||Math.abs(t.wz)>4))continue;
  if(t.type==='water'||t.build)continue;
  const x=Math.round(t.wx),z=Math.round(t.wz);
  if(sim.canPlace(type,x,z,rot))return [x,z];
 }
 return null;
};
const findLot=(h,plot,worker=null)=>{
 const lots=h.sim.experimentProbe.fieldLots(plot);
 return worker?lots.find(l=>l.worker===worker):lots.find(l=>!l.worker);
};
let passed=0,total=0;
function check(name,fn){total++;try{fn();passed++;console.log('PASS '+name)}catch(e){console.error('FAIL '+name+' '+e.message);process.exitCode=1}}

// LUI1: 同一农田批次在 waitingPickup → toPickup → carrying 三阶段只计一次，
// 批次数与数量分别展示，搬运中数量不会从生产摘要或检查面板消失。
{
 const h=boot(),{sim}=h,p=sim.experimentProbe,snapshot=h.snapshot;
 const spot=firstSpot(sim,'plot');assert.ok(spot,'fixture plot spot');
 sim.seedBuild('plot',spot[0],spot[1]);
 const plot=sim.buildings.at(-1),v=sim.villagers[0];
 p.dropGoods(v,plot,'rawGrain',8,0,false,true);
 const lot=findLot(h,plot);assert.ok(lot,'waiting lot');
 const read=()=>{
  const before=snapshot.capture();
  const model=p.productionObjectModel(plot);
  const overview=p.siteOverviewModel(plot);
  const tile=p.siteStatTiles(plot)[2];
  assert.ok(snapshot.compare(before,snapshot.capture()).equal,'UI projections must be read-only');
  return {model,overview,tile};
 };
 check('LUI1.1 waitingPickup shows batch/amount and inspector detail',()=>{
  let r=read();
  assert.equal(r.model.transit.value,'1');
  assert.match(r.model.transit.sub,/待运 8 份 \/ 1 批/);
  assert.match(r.model.transit.sub,/待领取 1 批 \/ 8 份/);
  assert.equal(r.tile.sub,'待运 8 份 / 1 批');
  assert.match(r.overview.detail,/待运 8 份 \/ 1 批（待领取 1 批 \/ 8 份）/);
  assert.ok(!r.overview.detail.includes('搬运中 1 批'));
 });
 check('LUI1.2 claimed toPickup keeps quantity and stage name',()=>{
  assert.ok(p.reserveLot(v,lot,[{x:lot.x,z:lot.z}]));
  const r=read();
  assert.equal(r.model.transit.value,'1');
  assert.match(r.model.transit.sub,/待运 8 份 \/ 1 批/);
  assert.match(r.model.transit.sub,/前往拾取 1 批 \/ 8 份/);
  assert.equal(r.tile.sub,'待运 8 份 / 1 批');
  assert.match(r.overview.detail,/前往拾取 1 批 \/ 8 份/);
 });
 check('LUI1.3 carrying shows quantity instead of disappearing',()=>{
  lot.since-=1;p.collectLot(v);assert.equal(v.carry,'rawGrain');
  const r=read();
  assert.equal(r.model.transit.value,'1');
  assert.match(r.model.transit.sub,/待运 8 份 \/ 1 批/);
  assert.match(r.model.transit.sub,/搬运中 1 批 \/ 8 份/);
  assert.ok(!/\b0(?:\.0)? 份/.test(r.model.transit.sub),r.model.transit.sub);
  assert.equal(r.tile.sub,'待运 8 份 / 1 批');
  assert.match(r.overview.detail,/搬运中 1 批 \/ 8 份/);
 });
 check('LUI1.4 partial delivery leaves exact residual visible in summary and inspector',()=>{
  const before=sim.totalGrain();
  lot.reserved=3;
  p.finishLot(v);
  close(sim.totalGrain()-before,3,'partial delivery inventory');
  close(lot.amount,5,'residual amount');
  assert.ok(sim.groundLots.includes(lot),'residual lot must remain');
  const r=read();
  assert.equal(r.model.transit.value,'1');
  assert.match(r.model.transit.sub,/待运 5 份 \/ 1 批/);
  assert.match(r.model.transit.sub,/待领取 1 批 \/ 5 份/);
  assert.equal(r.tile.sub,'待运 5 份 / 1 批');
  assert.match(r.overview.detail,/待运 5 份 \/ 1 批（待领取 1 批 \/ 5 份）/);
  assert.ok(!r.model.transit.sub.includes('8 份'));
  assert.ok(!r.overview.detail.includes('8 份'));
 });
}

// LUI2: 混合三阶段聚合：每批只进入一个阶段，批次数和数量各自相加；
// 生产摘要与检查面板使用同一套三阶段文本。
{
 const h=boot(),{sim}=h,p=sim.experimentProbe;
 const spot=firstSpot(sim,'plot');assert.ok(spot,'fixture plot spot');
 sim.seedBuild('plot',spot[0],spot[1]);
 const plot=sim.buildings.at(-1),workers=sim.villagers.slice(0,3);
 assert.equal(workers.length,3,'fixture workers');
 p.dropGoods(workers[0],plot,'rawGrain',4,0,false,true);
 const waiting=findLot(h,plot);assert.ok(waiting);
 p.dropGoods(workers[1],plot,'rawGrain',3,0,false,true);
 const claimed=sim.groundLots.at(-1);
 assert.ok(p.reserveLot(workers[1],claimed,[{x:claimed.x,z:claimed.z}]));
 p.dropGoods(workers[2],plot,'rawGrain',2,0,false,true);
 const carried=sim.groundLots.at(-1);
 assert.ok(p.reserveLot(workers[2],carried,[{x:carried.x,z:carried.z}]));
 carried.since-=1;p.collectLot(workers[2]);assert.equal(workers[2].carry,'rawGrain');
 check('LUI2 mixed stages count each batch once with separate batch/amount totals',()=>{
  const sum=p.lotLifecycleSummary(p.fieldLots(plot));
  assert.equal(sum.pending.lots,3);close(sum.pending.amount,9,'pending amount');
  assert.equal(sum.waitingPickup.lots,1);close(sum.waitingPickup.amount,4,'waiting amount');
  assert.equal(sum.toPickup.lots,1);close(sum.toPickup.amount,3,'toPickup amount');
  assert.equal(sum.carrying.lots,1);close(sum.carrying.amount,2,'carrying amount');
  assert.equal(sum.pending.lots,sum.waitingPickup.lots+sum.toPickup.lots+sum.carrying.lots,'stages counted once');
  const m=p.productionObjectModel(plot),o=p.siteOverviewModel(plot),tile=p.siteStatTiles(plot)[2];
  assert.equal(m.transit.value,'3');
  assert.match(m.transit.sub,/待运 9 份 \/ 3 批/);
  assert.match(m.transit.sub,/待领取 1 批 \/ 4 份/);
  assert.match(m.transit.sub,/前往拾取 1 批 \/ 3 份/);
  assert.match(m.transit.sub,/搬运中 1 批 \/ 2 份/);
  assert.equal(tile.sub,'待运 9 份 / 3 批');
  assert.match(o.detail,/待运 9 份 \/ 3 批（待领取 1 批 \/ 4 份 · 前往拾取 1 批 \/ 3 份 · 搬运中 1 批 \/ 2 份）/);
 });
}

// LUI3: 非农田建筑的检查面板同样追加本建筑外出的批次生命周期摘要。
{
 const h=boot(),{sim}=h,p=sim.experimentProbe;
 const spot=firstSpot(sim,'bakery');assert.ok(spot,'fixture bakery spot');
 sim.seedBuild('bakery',spot[0],spot[1]);
 const b=sim.buildings.find(q=>q.type==='bakery'),v=sim.villagers[0];
 p.dropGoods(v,b,'food',3,0,false,true,'bread');
 check('LUI3 bakery inspector detail exposes pending batch and amount',()=>{
  const lot=findLot(h,b);assert.ok(lot);
  const o=p.siteOverviewModel(b),m=p.productionObjectModel(b);
  assert.match(o.detail,/待运 3 份 \/ 1 批（待领取 1 批 \/ 3 份）/);
  assert.match(m.transit.sub,/待运 3 份 \/ 1 批（待领取 1 批 \/ 3 份）/);
  p.reserveLot(v,lot,[{x:lot.x,z:lot.z}]);
  lot.since-=1;p.collectLot(v);assert.equal(v.carry,'food');
  const carried=p.siteOverviewModel(b);
  assert.match(carried.detail,/待运 3 份 \/ 1 批（搬运中 1 批 \/ 3 份）/);
 });
}
console.log(`LOT-LIFECYCLE-UI ${passed}/${total} passed`);
