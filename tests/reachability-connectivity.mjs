// R3：reachableApproach 连通分量剪枝对拍。
// 新实现默认按四邻接分量剔除不可达候选；p2.reachability.setPruneDisabled(true)
// 可切回逐格 Dijkstra 的旧实现。所有比较都使用同一组输入、accept/extraCostOf。
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

let passed=0;
function test(name,fn){
 try{fn();passed++;console.log('PASS',name);}
 catch(e){console.error('FAIL',name,e?.stack||e);process.exitCode=1;}
}
function mulberry32(seed){
 return function(){
  let t=seed+=0x6D2B79F5;
  t=Math.imul(t^t>>>15,t|1);
  t^=t+Math.imul(t^t>>>7,t|61);
  return ((t^t>>>14)>>>0)/4294967296;
 };
}
const fresh=(seed=20270102)=>bootGame(seed,{challenge:false,tutorial:false}).sim;
const wxOf=(sim,x)=>(x-sim.HALF_W+.5);
const wzOf=(sim,z)=>(z-sim.HALF_Z+.5);
function tileCandidates(sim,tiles,extra={}){
 return tiles.map((t,i)=>({x:t.wx,z:t.wz,key:`${t.x},${t.z}`,id:i,...extra}));
}
function normalizeApproach(ap){
 if(ap==null)return null;
 return {
  x:ap.x,z:ap.z,pathCost:ap.pathCost,
  path:(ap.path||[]).map(p=>({x:p.x,z:p.z})),
  key:ap.key??null,id:ap.id??null,reject:!!ap.reject,extra:Number(ap.extra)||0,
  store:ap.store??null
 };
}
function expectedComponents(sim){
 const W=sim.GRID_W,H=sim.GRID_H,N=W*H,labels=new Int32Array(N),q=new Int32Array(N);
 let id=0,walkable=0;
 for(let seed=0;seed<N;seed++){
  if(labels[seed]!==0||sim.walkBlockReason(seed%W,Math.floor(seed/W))!=='')continue;
  id++;let head=0,tail=0;q[tail++]=seed;labels[seed]=id;
  while(head<tail){
   const k=q[head++],x=k%W,z=(k-x)/W;walkable++;
   const neighbors=[[x-1,z],[x+1,z],[x,z-1],[x,z+1]];
   for(const [nx,nz] of neighbors){
    if(nx<0||nz<0||nx>=W||nz>=H)continue;
    const nk=nz*W+nx;
    if(labels[nk]===0&&sim.walkBlockReason(nx,nz)===''){labels[nk]=id;q[tail++]=nk;}
   }
  }
 }
 return {labels,id,walkable};
}
function compareApproach(sim,args,label){
 const recordsNew=[];
 const newAccept=args.accept?ap=>{recordsNew.push(ap.key);return args.accept(ap);}:null;
 const newResult=sim.reachableApproach(args.v,args.candidates,args.site??null,newAccept,args.extraCostOf);
 const recordsOld=[];
 sim.p2.reachability.setPruneDisabled(true);
 try{
  const oldAccept=args.accept?ap=>{recordsOld.push(ap.key);return args.accept(ap);}:null;
  const oldResult=sim.reachableApproach(args.v,args.candidates,args.site??null,oldAccept,args.extraCostOf);
  assert.deepEqual(normalizeApproach(newResult),normalizeApproach(oldResult),`${label}: 返回候选/path/pathCost 不一致`);
  assert.deepEqual(recordsNew,recordsOld,`${label}: accept 访问序列不一致`);
 }finally{
  sim.p2.reachability.setPruneDisabled(false);
 }
}
function randomMap(sim,rng){
 const W=sim.GRID_W,H=sim.GRID_H;
 for(let z=0;z<H;z++)for(let x=0;x<W;x++){
  const t=sim.grid[z*W+x];if(!t)continue;
  const r=rng();
  t.build=null;
  if(r<.10){t.type='water';t.bridge=rng()<.22;}
  else if(r<.18){t.type='rock';t.bridge=false;}
  else {t.type='grass';t.bridge=false;}
 }
 sim.invalidateWalkConnectivity('test-random-map');
}
function randomCandidates(sim,rng,count=90){
 const W=sim.GRID_W,H=sim.GRID_H,out=[];
 for(let i=0;i<count;i++){
  const outside=rng()<.08;
  const x=outside?Math.floor(rng()*(W+4))-2:Math.floor(rng()*W);
  const z=outside?Math.floor(rng()*(H+4))-2:Math.floor(rng()*H);
  out.push({
   x:wxOf(sim,x),z:wzOf(sim,z),key:`${x},${z}#${i}`,
   reject:rng()<.12,extra:rng()<.25?Math.floor(rng()*6):0,
   store:rng()<.2?{kind:'lot',amount:Math.floor(rng()*10)}:null
  });
  if(rng()<.12)out.push({...out.at(-1),key:`${x},${z}#dup`});
 }
 return out;
}
function randomStart(sim,rng){
 const W=sim.GRID_W,H=sim.GRID_H;
 const x=Math.floor(rng()*(W+4))-2,z=Math.floor(rng()*(H+4))-2;
 return {x:wxOf(sim,x),z:wzOf(sim,z)};
}

test('分量标签与 walkBlockReason 四邻接图完全一致',()=>{
 const sim=fresh(31);
 const rng=mulberry32(3101);
 for(let round=0;round<20;round++){
  randomMap(sim,rng);
  const actual=sim.ensureWalkConnectivity();
  const expected=expectedComponents(sim);
  assert.equal(actual.componentCount,expected.id);
  assert.equal(actual.walkableCells,expected.walkable);
  assert.equal(actual.labels.length,expected.labels.length);
  for(let i=0;i<actual.labels.length;i++)assert.equal(actual.labels[i],expected.labels[i],`label ${i}`);
 }
});

test('随机水/岩/桥/建筑/越界候选：默认剪枝与旧 Dijkstra 完全一致',()=>{
 const sim=fresh(32);
 const rng=mulberry32(3202);
 for(let round=0;round<24;round++){
  randomMap(sim,rng);
  const candidates=randomCandidates(sim,rng);
  for(const withAccept of [false,true]){
   for(const withExtra of [false,true]){
    const v=randomStart(sim,rng);
    compareApproach(sim,{
     v,candidates,
     accept:withAccept?ap=>!ap.reject:null,
     extraCostOf:withExtra?ap=>Number(ap.extra)||0:null
    },`random-${round}-${withAccept}-${withExtra}`);
   }
  }
 }
});

test('全不可达候选提前 null、剪枝统计和剩余候选顺序语义',()=>{
 const sim=fresh(33);
 const W=sim.GRID_W,H=sim.GRID_H;
 const wallX=Math.floor(W/2);
 for(let z=0;z<H;z++){
  const t=sim.grid[z*W+wallX];
  t.type='water';t.bridge=false;t.build=null;
 }
 const zcWall=H>>1;
 for(const dx of [-1,1]){
  const side=sim.grid[zcWall*W+wallX+dx];
  side.type='grass';side.bridge=false;side.build=null;
 }
 sim.invalidateWalkConnectivity('test-wall');
 const left=sim.grid[zcWall*W+wallX-1];
 const right=sim.grid[zcWall*W+wallX+1];
 const v={x:left.wx,z:left.wz};
 const candidates=tileCandidates(sim,[right,left,right]);
 sim.p2.reachability.resetStats();
 const result=sim.reachableApproach(v,candidates);
 assert.ok(result,'左侧可达候选仍应返回');
 assert.equal(result.key,`${left.x},${left.z}`);
 const stats=sim.p2.reachability.stats();
 assert.ok(stats.prunedGoals>=1,'右侧不可达候选应被计数');
 assert.equal(stats.earlyNullAfterPrune,0,'仍有可达候选时不能提前 null');

 const onlyRight=tileCandidates(sim,[right]);
 sim.p2.reachability.resetStats();
 assert.equal(sim.reachableApproach(v,onlyRight),null);
 const nullStats=sim.p2.reachability.stats();
 assert.ok(nullStats.prunedGoals>=1);
 assert.equal(nullStats.earlyNullAfterPrune,1);
});

test('桥梁、拆桥、清石、建造/完工/拆除、读档后逐格对拍',()=>{
 const sim=fresh(34);
 const W=sim.GRID_W,H=sim.GRID_H;
 // 找一列没有初始建筑的空地作为水墙；测试直接构造拓扑，不依赖世界生成是否恰好有河。
 let wallX=-1;
 for(let x=2;x<W-2;x++){
  if([...Array(H)].every((_,z)=>!sim.grid[z*W+x]?.build)){wallX=x;break;}
 }
 assert.ok(wallX>=0,'需要一条可构造水墙的列');
 for(let z=0;z<H;z++){
  const t=sim.grid[z*W+wallX];t.type='water';t.bridge=false;t.build=null;
 }
 sim.invalidateWalkConnectivity('test-water-wall');
 const zc=Math.floor(H/2);
 const left=sim.grid[zc*W+wallX-1],right=sim.grid[zc*W+wallX+1];
 const v={x:left.wx,z:left.wz};
 const candidates=tileCandidates(sim,[right,left,right],{});
 const parity=label=>{
  compareApproach(sim,{v,candidates,accept:ap=>!ap.reject,extraCostOf:ap=>Number(ap.extra)||0},label);
 };
 parity('water-wall');

 // 真实完工路径：finishRoadTile 写 bridge 并使水格可走。
 const bridge=sim.grid[zc*W+wallX];
 sim.finishRoadTile(bridge);
 assert.equal(bridge.bridge,true);
 assert.equal(sim.walkBlockReason(bridge.x,bridge.z),'');
 parity('bridge-complete');

 // 真实拆路路径：removeRoadTile 清除 bridge。
 sim.removeRoadTile(bridge,{refund:false});
 assert.equal(bridge.bridge,false);
 assert.equal(sim.walkBlockReason(bridge.x,bridge.z),'water');
 parity('bridge-removed');

 // 存档/读档：水墙、桥拆除和普通地形应完整恢复；load 自身必须失效并重建分量。
 sim.save();
 assert.equal(sim.load(),true);
 const reloadedLeft=sim.grid[zc*W+wallX-1],reloadedRight=sim.grid[zc*W+wallX+1];
 const reloadedCandidates=tileCandidates(sim,[reloadedRight,reloadedLeft]);
 compareApproach(sim,{v:{x:reloadedLeft.wx,z:reloadedLeft.wz},candidates:reloadedCandidates},'after-load');
 const loadedLabels=sim.ensureWalkConnectivity().labels;
 assert.equal(loadedLabels[zc*W+wallX],0,'水墙读档后仍不可走');
 assert.notEqual(loadedLabels[zc*W+wallX-1],loadedLabels[zc*W+wallX+1],'水墙两侧读档后仍不连通');

 // 岩石墙与清石。
 const rockX=wallX+2;
 for(let z=0;z<H;z++){const t=sim.grid[z*W+rockX];t.type='rock';t.bridge=false;t.build=null;}
 sim.invalidateWalkConnectivity('test-rock-wall');
 const rockLeft=sim.grid[zc*W+rockX-1],rockRight=sim.grid[zc*W+rockX+1];
 const rockCandidates=tileCandidates(sim,[rockRight,rockLeft]);
 compareApproach(sim,{v:{x:rockLeft.wx,z:rockLeft.wz},candidates:rockCandidates},'rock-wall');
 for(let z=0;z<H;z++)sim.removeBoulder(sim.grid[z*W+rockX]);
 assert.equal(sim.walkBlockReason(rockX,zc),'');
 compareApproach(sim,{v:{x:rockLeft.wx,z:rockLeft.wz},candidates:rockCandidates},'rocks-cleared');

 // 建造：未完工 footprint 是障碍；完工后按 buildingLane 决定。
 let placed=null;
 for(let z=2;z<H-4&&!placed;z++)for(let x=2;x<W-4&&!placed;x++){
  if(sim.canPlace('house',x,z,0)){
   assert.equal(sim.placeBuilding('house',x,z,0,true),true);
   placed=sim.buildings.at(-1);
  }
 }
 assert.ok(placed,'应能放置测试房屋');
 const footprint=sim.footprintCells(placed.type,placed.x,placed.z,placed.rot).filter(Boolean);
 const insideCandidates=tileCandidates(sim,footprint);
 compareApproach(sim,{v:{x:footprint[0].wx,z:footprint[0].wz},candidates:insideCandidates},'construction-site');

 // 驱动真实施工完成分支（progress>=1 -> invalidateWalkConnectivity）。
 placed.obstacles=[];
 for(let i=sim.excavations.length-1;i>=0;i--)if(sim.excavations[i].t?.build===placed)sim.excavations.splice(i,1);
 placed.materialsDelivered=placed.materialsRequired||0;
 placed.materialsInTransit=0;
 placed.progress=.999;placed.stage='building';
 const worker=sim.spawnVillager();
 worker.job=placed;worker.state='building';worker.x=footprint[0].wx;worker.z=footprint[0].wz;
 const beforeInvalidations=sim.p2.reachability.stats().invalidations;
 sim.stepWorld(.1);
 assert.equal(placed.progress>=1,true,'施工 tick 应完成房屋');
 assert.ok(sim.p2.reachability.stats().invalidations>beforeInvalidations,'完工分支应失效连通缓存');
 compareApproach(sim,{v:{x:footprint[0].wx,z:footprint[0].wz},candidates:insideCandidates},'building-complete');

 // 拆除真实核心；测试只验证寻路拓扑，不验证家庭搬迁容量守卫。
 sim.villagers.length=0;
 const demolishResult=sim.demolishBuildingCore(placed);
 assert.equal(demolishResult.ok,true,demolishResult.reason);
 assert.equal(sim.grid[footprint[0].z*W+footprint[0].x].build,null);
 compareApproach(sim,{v:{x:footprint[0].wx,z:footprint[0].wz},candidates:insideCandidates},'demolished');
});

test('site!==null 穿自家工地特例绕过分量剪枝',()=>{
 const sim=fresh(35);
 let b=null;
 for(let z=2;z<sim.GRID_H-4&&!b;z++)for(let x=2;x<sim.GRID_W-4&&!b;x++){
  if(sim.canPlace('house',x,z,0)){sim.placeBuilding('house',x,z,0,true);b=sim.buildings.at(-1);}
 }
 assert.ok(b);
 const cells=sim.footprintCells(b.type,b.x,b.z,b.rot).filter(Boolean);
 const candidates=tileCandidates(sim,cells);
 const v={x:cells[0].wx,z:cells[0].wz};
 sim.p2.reachability.resetStats();
 const result=sim.reachableApproach(v,candidates,b);
 const stats=sim.p2.reachability.stats();
 assert.ok(result,'site 特例应允许在未完工 footprint 内寻找目标');
 assert.equal(stats.siteCalls>=1,true);
 assert.equal(stats.prunedGoals,0,'site 调用不得做全局分量剪枝');
 // 与关闭剪枝的旧实现逐点一致。
 sim.p2.reachability.setPruneDisabled(true);
 const old=sim.reachableApproach(v,candidates,b);
 sim.p2.reachability.setPruneDisabled(false);
 assert.deepEqual(normalizeApproach(result),normalizeApproach(old));
});

test('默认开关与统计可切换',()=>{
 const sim=fresh(36);
 assert.equal(sim.p2.reachability.isDisabled(),false);
 assert.equal(sim.p2.reachability.setPruneDisabled(true),true);
 assert.equal(sim.p2.reachability.isDisabled(),true);
 assert.equal(sim.p2.reachability.setPruneDisabled(false),false);
 const s=sim.p2.reachability.stats();
 for(const key of ['calls','siteCalls','candidateInputs','candidateGoals','prunedGoals','earlyNullAfterPrune','componentBuilds','invalidations'])assert.ok(key in s,key);
});

console.log(`\nreachability connectivity: ${passed} tests passed`);
