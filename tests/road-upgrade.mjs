// 木路原地升级石路：施工期保留原木路通行/占用，完工换材质，取消与存档守恒。
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

let passed=0;
function test(name,fn){try{fn();passed++;console.log('PASS',name);}catch(e){console.error('FAIL',name,e.stack);process.exitCode=1;}}
const fresh=()=>bootGame(101,{challenge:true,tutorial:false});
function grassTile(sim){
 for(const t of sim.grid)if(t&&t.type==='grass'&&!t.build&&!t.road&&!t.roadSite&&sim.roadLand(t))return t;
 throw new Error('no grass road tile');
}
function advanceUntil(api,cond,max=600){
 for(let i=0;i<max&&!cond();i++)api.advance(.5);
 assert.ok(cond(),'advanceUntil timed out');
}

test('U1 新建石路对已有木路原地升级：只扣石、保留木路通行、完工替换网格并持久化',()=>{
 const {api,sim}=fresh();sim.resources.wood=10;sim.resources.stone=10;
 const t=grassTile(sim);
 assert.equal(sim.pave([t],true),true,'先建木路');
 const woodPaid=t.roadPaidWood;assert.equal(woodPaid,1);assert.equal(sim.resources.wood,9);
 const r0=api.observe().revision;
 const plan=api.execute({type:'planRoad',cells:[{x:t.x,z:t.z}],stone:true});
 assert.equal(plan.ok,true,plan.error);
 const p1=JSON.parse(JSON.stringify(plan.result));
 assert.deepEqual(p1.upgrades,[[t.x,t.z]]);
 assert.equal(p1.fresh,0);assert.equal(p1.upgradeCount,1);assert.equal(p1.stone,1);assert.equal(p1.wood,0);
 assert.equal(sim.resources.wood,9);assert.equal(sim.resources.stone,9);
 assert.equal(t.road,true);assert.equal(t.roadStone,false);assert.equal(t.roadUpgrade,true);assert.equal(t.roadSite,false);
 assert.equal(sim.roadJobs.length,1);
 const job=sim.roadJobs[0];assert.equal(job.upgrade,true);assert.equal(job.stone,true);assert.equal(job.workTime,2.5);
 assert.equal(sim.travelCost(t),.82,'施工期间仍是木路速度');
 const o=api.observe();assert.notEqual(o.revision,r0);
 assert.equal(o.roads.jobs[0].upgrade,true);assert.equal(o.roads.jobs[0].costStone,1);assert.equal(o.roads.upgrading,1);
 assert.equal(o.roads.pendingSites,0,'升级不新增普通工地');
 const la=api.legalActions({sites:false});
 const cancelRow=la.actions.find(a=>a.type==='cancelRoad'&&a.x===t.x&&a.z===t.z);
 assert.ok(cancelRow&&cancelRow.upgrade===true&&cancelRow.costStone===1,cancelRow&&JSON.stringify(cancelRow));
 const cancel=api.execute({type:'cancelRoad',x:t.x,z:t.z});
 assert.equal(cancel.ok,true,cancel.error);assert.equal(cancel.result.refund,0);assert.equal(cancel.result.refundStone,1);
 assert.equal(sim.resources.stone,10);assert.equal(t.road,true);assert.equal(t.roadStone,false);assert.equal(t.roadUpgrade,undefined);assert.equal(t.roadSite,false);
 assert.equal(sim.roadJobs.length,0);
 // 重新升级并完工
 assert.equal(api.execute({type:'planRoad',cells:[{x:t.x,z:t.z}],stone:true}).ok,true);
 advanceUntil(api,()=>sim.roadJobs.length===0);
 assert.equal(t.road,true);assert.equal(t.roadStone,true);assert.equal(t.bridge,false);assert.equal(t.roadUpgrade,undefined);
 assert.equal(t.roadMesh?.userData?.stone,true);assert.equal(t.roadPaidWood,0);
 assert.equal(sim.hasStoneRoad,true);assert.equal(sim.travelCost(t),1/1.65);
 assert.equal(sim.resources.wood,9,'新材料世界 1 木升级退 0');assert.equal(sim.resources.stone,9);
 assert.equal(sim.save(),true);const raw=JSON.parse(sim.savedRaw);
 assert.deepEqual(raw.stoneRoads,[[t.x,t.z]]);
 assert.equal(raw.roadPaidWood.find(([k])=>k===t.z*sim.GRID_W+t.x)[1],0);
 const h2=fresh();h2.sim.setSavedRawForWorkTest(sim.savedRaw);assert.equal(h2.sim.load(),true,h2.sim.persistenceLoadError);
 const t2=h2.sim.grid[t.z*h2.sim.GRID_W+t.x];
 assert.equal(t2.roadStone,true);assert.equal(t2.roadMesh?.userData?.stone,true);assert.equal(h2.sim.hasStoneRoad,true);
});

// U2 旧材料世界用例已删除：V1 材料经济移除后 game-api 拒绝 legacyMaterialFixture，
// 升级退料/读档/取消契约由 U1、U4 在 V2 世界覆盖。

test('U3 混合路径：新铺石路+升级木路+穿过木桥，不升级木桥',()=>{
 const {sim}=fresh();sim.resources.wood=20;sim.resources.stone=20;
 // 找一块水面及其两侧陆地，先铺木桥
 let tri=null;
 for(const w of sim.grid){
  if(w.type!=='water'||w.road)continue;
  const ns=[[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dz])=>{const x=w.x+dx,z=w.z+dz;return x>=0&&z>=0&&x<sim.GRID_W&&z<sim.GRID_H?sim.grid[z*sim.GRID_W+x]:null}).filter(t=>t&&t.type!=='water'&&!t.build&&!t.road&&sim.roadLand(t));
  if(ns.length>=2){tri={w,a:ns[0],b:ns[1]};break}
 }
 assert.ok(tri,'需要水岸三点');
 assert.equal(sim.pave([tri.a,tri.w,tri.b],true),true);
 assert.equal(tri.w.bridge,true);assert.equal(tri.a.road,true);assert.equal(tri.b.road,true);
 // 石路路径穿过整段：两侧木路升级，水上的木桥仅穿过不升级、不扣石
 const q=sim.roadQuote([tri.a,tri.w,tri.b],{stone:true});
 assert.equal(q.why,'');assert.equal(q.upgrades.length,2);assert.ok(!q.upgrades.includes(tri.w));
 assert.equal(q.fresh.length,0);assert.equal(q.stone,q.upgrades.length*sim.roadPriceStone(false));
 const stoneBefore=sim.resources.stone,woodBefore=sim.resources.wood;
 assert.equal(sim.pave([tri.a,tri.w,tri.b],true,{stone:true}),true);
 assert.equal(tri.a.roadStone,true);assert.equal(tri.b.roadStone,true);assert.equal(tri.w.roadStone,false);assert.equal(tri.w.bridge,true);
 assert.equal(sim.resources.stone,stoneBefore-q.stone);assert.equal(sim.resources.wood,woodBefore,'升级不退正木（新材料世界 1 木退 0）');
});

test('U4 施工期间工人可走到并继续升级；取消升级释放工人并保留木路',()=>{
 const {api,sim}=fresh();sim.resources.wood=20;sim.resources.stone=20;
 const t=grassTile(sim);
 assert.equal(sim.pave([t],true),true);
 const ok=api.execute({type:'planRoad',cells:[{x:t.x,z:t.z}],stone:true});assert.equal(ok.ok,true,ok.error);
 advanceUntil(api,()=>sim.roadJobs.some(j=>j.worker),400);
 const job=sim.roadJobs[0];assert.ok(job.worker);assert.ok(['toRoad','workingRoad'].includes(job.worker.state));
 // 升级期间格子仍然可走、是木路，不是 roadSite
 assert.equal(sim.travelCost(t),.82,'升级期间仍按木路寻路/通行');assert.equal(t.road,true);assert.equal(t.roadSite,false);
 advanceUntil(api,()=>sim.roadJobs.some(j=>j.worker&&j.worker.state==='workingRoad'),400);
 assert.equal(sim.roadJobs[0].upgrade,true,'工人能走到升级木路并进入施工状态');
 const stone=sim.resources.stone;
 assert.equal(api.execute({type:'cancelRoad',x:t.x,z:t.z}).ok,true);
 assert.equal(sim.roadJobs.length,0);assert.equal(sim.resources.stone,stone+sim.roadPriceStone(false));
 assert.equal(t.road,true);assert.equal(t.roadStone,false);assert.equal(t.roadUpgrade,undefined);
 const v=sim.villagers.find(v=>v.state==='toRoad'||v.state==='workingRoad');
 assert.equal(v,undefined,'取消后不应留下道路工人状态');
});

// U5 旧材料世界拆除用例已删除：同上，V1 拆除退半契约不再存在。

test('U6 GameAPI roadPath 在木路上返回升级目标，planRoad from/to 与 summary 一致',()=>{
 const {api,sim}=fresh();sim.resources.wood=20;sim.resources.stone=20;
 // 找两格相邻草地，先建一格木路，再查询 stone 路径从木路端点到旁边新草地
 const W=sim.GRID_W;let a=null,b=null;
 for(const t of sim.grid){
  if(t.type!=='grass'||t.build||t.road||!sim.roadLand(t))continue;
  for(const [dx,dz] of [[1,0],[0,1]]){
   const n=sim.grid[(t.z+dz)*W+t.x+dx];
   if(n&&n.type==='grass'&&!n.build&&!n.road&&sim.roadLand(n)&&!sim.treeRecords.some(r=>r.cell===n.z*W+n.x)){a=t;b=n;break}
  }
  if(a)break;
 }
 assert.ok(a&&b,'需要相邻两格草地');
 assert.equal(sim.pave([a],true),true);
 sim.resources.stone=10;
 const path=api.roadPath({x:a.x,z:a.z},{x:b.x,z:b.z},{stone:true});
 assert.equal(path.ok,true,path.why);
 assert.deepEqual(JSON.parse(JSON.stringify(path.upgrades)),[[a.x,a.z]]);
 assert.equal(path.fresh.length,1);assert.equal(path.stone,2);
 const plan=api.execute({type:'planRoad',from:{x:a.x,z:a.z},to:{x:b.x,z:b.z},stone:true});
 assert.equal(plan.ok,true,plan.error);
 const pr=JSON.parse(JSON.stringify(plan.result));
 assert.deepEqual(pr.upgrades,[[a.x,a.z]]);assert.equal(pr.fresh,1);assert.equal(pr.stone,2);
 assert.equal(sim.resources.stone,8);
 const o=api.observe();
 assert.equal(o.roads.jobs.filter(j=>j.upgrade).length,1);
 assert.equal(o.roads.jobs.filter(j=>!j.upgrade).length,1);
 const pu=o.roads.pendingSites;assert.equal(pu,1,'pendingSites 只统计新铺道路工地');
});

console.log(`road-upgrade: ${passed}/4 passed`);
