// 石制道路契约：材料/施工/取消/存档/移速，以及“围死预警 → 保留入口通道”的策略探针。
// 只读取既有世界/受控夹具，不写 golden，不改生产规则。
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const SEAL_MARK='围死';
let passed=0;
function test(name,fn){try{fn();passed++;console.log('PASS',name);}catch(e){console.error('FAIL',name,e.stack);process.exitCode=1;}}
const fresh=()=>bootGame(101,{challenge:true,tutorial:false});
function nearlySealed(){
 const h=fresh();
 for(const [type,x,z] of [['house',0,2],['gather',2,3],['woodcutter',3,1],['plot',2,1]])h.sim.seedBuild(type,x,z);
 return h;
}
function grassTile(sim){
 for(const t of sim.grid)if(t&&t.type==='grass'&&!t.build&&!t.road&&!t.roadSite&&sim.roadLand(t))return t;
 throw new Error('no grass road tile');
}
function criticalPlots(sim){
 const out=[];
 for(let x=-10;x<=10;x++)for(let z=-10;z<=10;z++){
  const why=sim.placeBlockReason('plot',x,z,0);
  if(why&&why.includes(SEAL_MARK))out.push({x,z,cells:sim.footprintCells('plot',x,z,0)});
 }
 return out;
}

test('R1 报价：新材料世界木路 1 木/桥 2 木，石路 1 石；只扣石料，可全额取消',()=>{
 const {api,sim}=fresh();
 const row=api.legalActions({types:['planRoad']}).actions[0];
 assert.equal(row.woodPerTile,1);assert.equal(row.bridgeWood,2);assert.equal(row.stonePerTile,1);
 sim.resources.wood=10;sim.resources.stone=10;
 const t=grassTile(sim), r0=api.observe().revision;
 const bad=api.execute({type:'planRoad',cells:[{x:t.x,z:t.z}],stone:'yes'});
 assert.equal(bad.ok,false);assert.equal(bad.code,'badArguments');assert.equal(api.observe().revision,r0,'错误参数零副作用');
 const plan=api.execute({type:'planRoad',cells:[{x:t.x,z:t.z}],stone:true});
 assert.equal(plan.ok,true,plan.error);
 assert.equal(plan.result.surface,'stone');assert.equal(plan.result.wood,0);assert.equal(plan.result.stone,1);
 assert.equal(sim.resources.wood,10);assert.equal(sim.resources.stone,9);
 assert.equal(t.roadSite,true);assert.equal(sim.roadJobs.length,1);
 const job=sim.roadJobs[0];assert.equal(job.stone,true);assert.equal(job.workTime,2.5);assert.equal(job.paidWood,0);
 const o=api.observe();assert.equal(o.roads.jobs[0].stone,true);assert.equal(o.roads.jobs[0].costStone,1);
 assert.notEqual(o.revision,r0);
 const cancel=api.execute({type:'cancelRoad',x:t.x,z:t.z});
 assert.equal(cancel.ok,true,cancel.error);assert.equal(cancel.result.refund,0);assert.equal(cancel.result.refundStone,1);
 assert.equal(sim.resources.wood,10);assert.equal(sim.resources.stone,10);assert.equal(t.roadSite,false);assert.equal(sim.roadJobs.length,0);
});

test('R2 在建石路存档/读档保持石路标记，完工后石路、寻路成本、读档、拆除一致',()=>{
 const {api,sim}=fresh();sim.resources.wood=10;sim.resources.stone=10;
 const t=grassTile(sim);
 assert.equal(api.execute({type:'planRoad',cells:[{x:t.x,z:t.z}],stone:true}).ok,true);
 for(let i=0;i<6&&sim.roadJobs.length;i++)api.advance(.5);
 assert.equal(sim.save(),true);
 const raw=sim.savedRaw,parsed=JSON.parse(raw);
 assert.equal(parsed.roadJobs.length,1);assert.equal(parsed.roadJobs[0].stone,true);assert.equal(parsed.roadJobs[0].paidWood,0);
 const h2=fresh();h2.sim.setSavedRawForWorkTest(raw);
 assert.equal(h2.sim.load(),true,h2.sim.persistenceLoadError);
 assert.equal(h2.sim.roadJobs.length,1);assert.equal(h2.sim.roadJobs[0].stone,true);
 for(let i=0;i<400&&h2.sim.roadJobs.length;i++)h2.api.advance(.5);
 let built;for(const c of h2.sim.grid)if(c.x===t.x&&c.z===t.z)built=c;
 assert.equal(h2.sim.roadJobs.length,0);assert.equal(built.road,true);assert.equal(built.roadStone,true);assert.equal(built.bridge,false);
 assert.equal(built.roadMesh?.userData?.stone,true);assert.equal(h2.sim.travelCost(built),1/1.65);
 assert.equal(h2.sim.hasStoneRoad,true);assert.equal(h2.sim.resources.wood,10,'石路不扣木材');assert.equal(h2.sim.resources.stone,9);
 assert.equal(h2.api.observe().roads.stone,1);
 assert.equal(h2.sim.save(),true);const raw2=h2.sim.savedRaw,parsed2=JSON.parse(raw2);
 assert.deepEqual(parsed2.stoneRoads,[[t.x,t.z]]);assert.equal(parsed2.roadPaidWood.find(([k])=>k===t.z*h2.sim.GRID_W+t.x)[1],0);
 const h3=fresh();h3.sim.setSavedRawForWorkTest(raw2);
 assert.equal(h3.sim.load(),true,h3.sim.persistenceLoadError);
 let reloaded;for(const c of h3.sim.grid)if(c.x===t.x&&c.z===t.z)reloaded=c;
 assert.equal(reloaded.roadStone,true);assert.equal(reloaded.roadMesh?.userData?.stone,true);
 assert.equal(h3.sim.travelCost(reloaded),1/1.65);assert.equal(h3.sim.hasStoneRoad,true);
 const q=h3.sim.demolishTilesQuote([reloaded]);
 assert.equal(q.doneRoads.length,1);assert.equal(q.doneRoadRefund,0);assert.equal(q.doneRoadRefundStone,0);
 const s0=h3.sim.resources.stone,w0=h3.sim.resources.wood;
 assert.equal(h3.sim.applyDemolishTiles([reloaded]),true);
 assert.equal(h3.sim.resources.stone,s0);assert.equal(h3.sim.resources.wood,w0);
 assert.equal(reloaded.road,false);assert.equal(!!reloaded.roadStone,false);assert.equal(h3.sim.hasStoneRoad,false);
});

test('R3 旧材料世界：石路 2 石/格、移除退 1 石，且与木路/桥规则不串',()=>{
 const {sim}=bootGame(11,{legacyMaterialFixture:true});
 assert.equal(sim.roadPriceWood(false),2);assert.equal(sim.roadPriceWood(true),6);assert.equal(sim.roadPriceStone(false),2);
 sim.resources.stone=10;sim.resources.wood=5;
 const t=grassTile(sim);
 assert.equal(sim.pave([t],true,{stone:true}),true);
 assert.equal(sim.resources.stone,8);assert.equal(sim.resources.wood,5);
 assert.equal(t.roadStone,true);assert.equal(t.roadMesh?.userData?.stone,true);assert.equal(sim.travelCost(t),1/1.65);
 const q=sim.demolishTilesQuote([t]);assert.equal(q.doneRoadRefund,0);assert.equal(q.doneRoadRefundStone,1);
 assert.equal(sim.applyDemolishTiles([t]),true);
 assert.equal(sim.resources.stone,9);assert.equal(sim.resources.wood,5);
 assert.equal(sim.roadQuote([t],{stone:true}).why.includes('石路'),false,'拆除后恢复为可铺地');
 // 石路不能新建石桥：水面横穿报价必须拒绝且不把水格算进 fresh。
 const water=sim.grid.find(x=>x.type==='water');
 assert.equal(sim.roadQuote([t,water],{stone:true}).fresh.length,0);
 assert.match(sim.roadQuote([t,water],{stone:true}).why,/石路需在陆地/);
});

test('R4 真实 moveAlongPath：石路比木路快、木路比裸地快，接近理论倍率',()=>{
 const {sim}=fresh();sim.resources.wood=100;sim.resources.stone=100;
 const W=sim.GRID_W,H=sim.GRID_H,treeCells=new Set(sim.treeRecords.map(r=>r.cell));
 let line=null;
 for(let z=2;z<H-2&&!line;z++)for(let x=2;x<W-6&&!line;x++){
  const cells=[];let ok=true;
  for(let k=0;k<5;k++){
   const c=sim.grid[z*W+x+k];
   if(!c||c.type!=='grass'||c.build||c.road||!sim.roadLand(c)||treeCells.has(z*W+x+k)){ok=false;break}
   if(sim.villagers.some(v=>Math.abs(v.x-c.wx)<2&&Math.abs(v.z-c.wz)<2)){ok=false;break}
   cells.push(c);
  }
  if(ok)line=cells;
 }
 assert.ok(line,'需要 5 格空草地');
 const walk=()=>{
  const first=line[0];
  const v={x:first.wx,z:first.wz,tx:first.wx,tz:first.wz,path:line.map(c=>({x:c.wx,z:c.wz})),pathIndex:0,state:'toWork',job:null};
  let t=0,g=0;while(g++<10000&&!sim.moveAlongPath(v,0.02,1.6))t+=0.02;return t;
 };
 const bare=walk();
 assert.equal(sim.pave(line,true),true);const wood=walk();
 for(const c of line)sim.removeRoadTile(c,{refund:false});
 assert.equal(sim.pave(line,true,{stone:true}),true);const stone=walk();
 assert.ok(wood<bare*0.82,`木路应明显快于裸地 (${wood} vs ${bare})`);
 assert.ok(stone<wood*0.9,`石路应明显快于木路 (${stone} vs ${wood})`);
 assert.ok(Math.abs(stone/bare-1/1.65)<0.08,`石路实测比 ${stone/bare} 接近 1/1.65`);
});

test('R5 预警→先铺路保留入口：把会围死堆场的 1 格入口铺成道路，仍可走且不能再建堵口',()=>{
 for(const material of ['wood','stone']){
  const {api,sim}=nearlySealed();
  const before=criticalPlots(sim);
  assert.equal(before.length,1);assert.equal(JSON.stringify(before[0].cells.map(t=>[t.x,t.z])),'[[12,10]]');
  assert.equal(sim.placeBlockReason('plot',2,0,0).includes(SEAL_MARK),true);
  assert.equal(api.explain().issues.some(i=>i.code==='depot_sealed'),false);
  assert.ok(sim.stockpileApproach(sim.villagers[0]));
  sim.resources[material]=10;
  assert.equal(sim.pave([before[0].cells[0]],true,{stone:material==='stone'}),true);
  assert.equal(sim.resources[material],9);
  const tile=before[0].cells[0];assert.equal(tile.road,true);assert.equal(!!tile.roadStone,material==='stone');
  assert.equal(sim.placeBlockReason('plot',2,0,0),'道路上不能建造');
  assert.equal(criticalPlots(sim).length,0);
  assert.equal(api.explain().issues.some(i=>i.code==='depot_sealed'),false);
  assert.ok(sim.stockpileApproach(sim.villagers[0]),'入口道路仍可交付');
  assert.equal(sim.placeBlockReason('plot',2,-1,0),'','道路保护只占关键入口，不扩大成处处禁建');
 }
});

test('R6 反事实：忽略预警在入口格落成 1 格建筑，堆场真的进入 depot_sealed 高危且无法交付',()=>{
 const {api,sim}=nearlySealed();
 sim.seedBuild('plot',2,0);sim.buildings.at(-1).progress=0;
 const hit=api.explain().issues.find(i=>i.code==='depot_sealed');
 assert.ok(hit);assert.equal(hit.severity,'high');assert.match(hit.text,/中央堆场被围死/);
 assert.equal(!!sim.stockpileApproach(sim.villagers[0]),false);
});

console.log(`stone-road: ${passed}/6 passed`);
