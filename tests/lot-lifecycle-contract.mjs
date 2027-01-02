import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

// 阶段 1 契约回归：冻结 groundLots 的 waitingPickup / toPickup / carrying / pending 口径。
// 不测试 UI、预测或 CLI/AI 投影；这些属于后续阶段。
const probe=`globalThis.__experimentProbe={lotLifecycleStage,lotLifecycleSummary,fieldLots,fieldGroup,dropGoods,releaseVillager,finishLot,reserveLot,loadOnce};`;
const boot=()=>bootGame(11,{tutorial:false,experimentPatch:probe});
const close=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-6,`${msg||''} ${a} != ${b}`);
const buckets=['pending','waitingPickup','toPickup','carrying'];
function assertSummary(sum, expected, label){
 for(const k of buckets){
  assert.equal(sum[k].lots,expected[k].lots,`${label||''} ${k}.lots`);
  close(sum[k].amount,expected[k].amount,`${label||''} ${k}.amount`);
 }
 assert.equal(sum.pending.lots,sum.waitingPickup.lots+sum.toPickup.lots+sum.carrying.lots,`${label||''} pending lots sum`);
 close(sum.pending.amount,sum.waitingPickup.amount+sum.toPickup.amount+sum.carrying.amount,`${label||''} pending amount sum`);
}
const only=(stage,lots=1,amount=0)=>({
 pending:{lots,amount},
 waitingPickup:stage==='waitingPickup'?{lots,amount}:{lots:0,amount:0},
 toPickup:stage==='toPickup'?{lots,amount}:{lots:0,amount:0},
 carrying:stage==='carrying'?{lots,amount}:{lots:0,amount:0},
});
const firstSpot=(s,type,rot=0)=>{
 for(const centralOnly of [true,false])for(const t of s.grid){
  if(type!=='mill'&&centralOnly&&(Math.abs(t.wx)>4||Math.abs(t.wz)>4))continue;
  if(t.type==='water'||t.build)continue;
  const x=Math.round(t.wx),z=Math.round(t.wz);
  if(s.canPlace(type,x,z,rot))return [x,z];
 }
 return null;
};
const advanceUntil=(h,fn,maxSteps,message)=>{
 for(let i=0;i<maxSteps;i++){
  if(fn())return;
  const r=h.api.advance(0.05);
  assert.ok(r.ok,'advance failed: '+JSON.stringify(r));
 }
 assert.fail(message);
};

// LOT1: 互斥分类，批次数与物资数量分别聚合，pending 恒等于三阶段之和。
{
 const h=boot(),p=h.sim.experimentProbe;
 const waiting={amount:8},toPickup={amount:3,worker:{status:'toPickup'}},carrying={amount:2.5,worker:{status:'return',carry:'rawGrain'}};
 assert.equal(p.lotLifecycleStage(waiting),'waitingPickup');
 assert.equal(p.lotLifecycleStage(toPickup),'toPickup');
 assert.equal(p.lotLifecycleStage(carrying),'carrying');
 assert.equal(p.lotLifecycleStage(null),null);
 const sum=p.lotLifecycleSummary([waiting,toPickup,carrying]);
 assertSummary(sum,{
  pending:{lots:3,amount:13.5},
  waitingPickup:{lots:1,amount:8},
  toPickup:{lots:1,amount:3},
  carrying:{lots:1,amount:2.5},
 },'LOT1 mixed');
 // 一个批次可以是多个单位；批次数不能替代数量。
 assertSummary(p.lotLifecycleSummary([{amount:8}]),only('waitingPickup',1,8),'LOT1 one lot');
 console.log('PASS LOT1 exclusive stages and independent lot/amount totals');
}

// LOT2: 真实秋收批次：toPickup → carrying → delivered 数量守恒；释放认领回到 waitingPickup。
{
 const h=boot(),{sim,api}=h,p=sim.experimentProbe;
 const spot=firstSpot(sim,'plot');assert.ok(spot,'fixture plot spot');
 sim.seedBuild('plot',spot[0],spot[1]);
 const plot=sim.buildings.at(-1);plot.staffLimit=1;sim.rebuildPlots();
 sim.setSeasonForWorkTest(2);sim.setSeasonTimeForWorkTest(0);sim.setTimeForWorkTest(361);
 plot.sown=[{id:'barley',batchId:1,start:0,heat:108}];sim.rebuildPlots();
 const grainBefore=sim.totalGrain(),deliveredBefore=Number(sim.deliveries.rawGrain)||0;
 let lot=null;
 advanceUntil(h,()=>{const lots=p.fieldLots(plot);if(lots.length&&lots[0].worker){lot=lots[0];return true}return false},2000,'harvest lot was not claimed');
 assertSummary(p.lotLifecycleSummary(p.fieldLots(plot)),only('toPickup',1,8),'LOT2 claimed');
 assert.equal(lot.worker.lot,lot,'claim must bind both sides');
 // 取消认领只清 worker，数量不变，回到 waitingPickup。
 p.releaseVillager(lot.worker);
 assertSummary(p.lotLifecycleSummary(p.fieldLots(plot)),only('waitingPickup',1,8),'LOT2 released');
 advanceUntil(h,()=>lot.worker?.carry,2000,'harvest lot was not picked up');
 assertSummary(p.lotLifecycleSummary(p.fieldLots(plot)),only('carrying',1,8),'LOT2 carrying');
 close(sim.totalGrain(),grainBefore,'carrying must not credit inventory');
 // 只读 helper 不得改变分支快照。
 const before=h.snapshot.capture();
 p.lotLifecycleSummary(sim.groundLots);
 assert.ok(h.snapshot.compare(before,h.snapshot.capture()).equal,'summary must be read-only');
 advanceUntil(h,()=>!sim.groundLots.includes(lot),2000,'harvest lot was not delivered');
 assertSummary(p.lotLifecycleSummary(p.fieldLots(plot)),{
  pending:{lots:0,amount:0},waitingPickup:{lots:0,amount:0},toPickup:{lots:0,amount:0},carrying:{lots:0,amount:0},
 },'LOT2 delivered');
 close(sim.totalGrain()-grainBefore,8,'delivered grain');
 close((Number(sim.deliveries.rawGrain)||0)-deliveredBefore,8,'rawGrain delivery ledger');
 console.log('PASS LOT2 real harvest toPickup -> released -> carrying -> delivered conserves 8 units');
}

// LOT3: 部分入库：本次入库量 + 剩余待运量 = 交付前批次量；剩余批次回到 waitingPickup。
{
 const h=boot(),{sim}=h,p=sim.experimentProbe;
 const v=sim.villagers[0];
 p.dropGoods(v,null,'rawGrain',8,0,false,true);
 const lot=sim.groundLots.at(-1);
 assertSummary(p.lotLifecycleSummary(),only('waitingPickup',1,8),'LOT3 dropped');
 assert.ok(p.reserveLot(v,lot,[{x:lot.x,z:lot.z}]),'reserveLot failed');
 assertSummary(p.lotLifecycleSummary(),only('toPickup',1,8),'LOT3 claimed');
 advanceUntil(h,()=>lot.worker?.carry,200,'partial lot was not picked up');
 assertSummary(p.lotLifecycleSummary(),only('carrying',1,8),'LOT3 carrying');
 lot.reserved=3; // 受控仓容夹具：本次最多入库 3
 const grainBefore=sim.totalGrain(),deliveredBefore=Number(sim.deliveries.rawGrain)||0;
 p.finishLot(v);
 const gain=sim.totalGrain()-grainBefore;
 close(gain,3,'partial receipt');
 close((Number(sim.deliveries.rawGrain)||0)-deliveredBefore,3,'partial delivery ledger');
 assert.ok(sim.groundLots.includes(lot),'partial residual lot must remain');
 close(lot.amount,5,'partial residual amount');
 close(gain+lot.amount,8,'partial conservation');
 assertSummary(p.lotLifecycleSummary(),only('waitingPickup',1,5),'LOT3 residual');
 // Invalid persisted quantities must not become live, counted lots. Validate
 // the input boundary, not the summary (which remains a transparent read).
 sim.save();const raw=JSON.parse(sim.savedRaw);
 const before=h.snapshot.capture();
 for(const invalid of [0,-3,null,'5']){
  const bad=JSON.parse(JSON.stringify(raw));
  bad.groundLots.find(x=>x.id===lot.id).amount=invalid;
  assert.equal(p.loadOnce(JSON.stringify(bad)),false,'invalid lot amount '+invalid);
  assert.ok(h.snapshot.compare(before,h.snapshot.capture()).equal,'failed load must preserve world');
 }
 assert.ok(p.loadOnce(JSON.stringify(raw)));
 assertSummary(p.lotLifecycleSummary(),only('waitingPickup',1,5),'native valid positive lot');
 const legacy=JSON.parse(JSON.stringify(raw));
 const oldLot=legacy.groundLots.find(x=>x.id===lot.id);
 delete legacy.groundLots;legacy.grainLots=[{x:oldLot.x,z:oldLot.z,amount:2.5,since:oldLot.since}];
 assert.ok(p.loadOnce(JSON.stringify(legacy)));
 assertSummary(p.lotLifecycleSummary(),only('waitingPickup',1,2.5),'legacy grainLots positive amount');
 console.log('PASS LOT3 partial delivery conserves 8 = 3 delivered + 5 waitingPickup');
}
console.log('LOT-LIFECYCLE-CONTRACT 3/3');
