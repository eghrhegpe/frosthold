// 中央堆场交付可达性守卫（D1–D6）：放置校验 placeBlockReason 是唯一权威；
// GameAPI 的选址扫描（sites）与建造执行（build）都复用 canPlace / placeBlockReason，不另写第二套判定。
import assert from 'node:assert/strict';
import {bootGame} from '../experiments/game-api.mjs';

const SEAL_WHY='会把中央堆场围死：施工期间堆场周围没有任何可走的交付格（至少留一条能走到堆场的通道）';
const PROBE=`var __refSeal=function(type,x,z,rot){
 const cells=footprintCells(type,x,z,rot);
 if(!cells.length||cells.some(t=>!t))return '';
 const W=GRID_W,H=GRID_H,N=W*H,mask=new Uint8Array(N);
 for(let k=0;k<N;k++){const cx=k%W;mask[k]=walkable(cx,(k-cx)/W)?1:0}
 const q=new Int32Array(N);
 const label=blk=>{const comp=new Int32Array(N).fill(-1),sizes=[];for(let k0=0;k0<N;k0++){if(comp[k0]>=0||!mask[k0]||blk.has(k0))continue;const id=sizes.length;let hd=0,tl=0;q[tl++]=k0;comp[k0]=id;while(hd<tl){const k=q[hd++],cx=k%W;if(cx>0){const nk=k-1;if(comp[nk]<0&&mask[nk]&&!blk.has(nk)){comp[nk]=id;q[tl++]=nk}}if(cx<W-1){const nk=k+1;if(comp[nk]<0&&mask[nk]&&!blk.has(nk)){comp[nk]=id;q[tl++]=nk}}if(k>=W){const nk=k-W;if(comp[nk]<0&&mask[nk]&&!blk.has(nk)){comp[nk]=id;q[tl++]=nk}}if(k<N-W){const nk=k+W;if(comp[nk]<0&&mask[nk]&&!blk.has(nk)){comp[nk]=id;q[tl++]=nk}}}sizes.push(tl)}return {comp,sizes}};
 const villageOf=(comp,sizes)=>{const hall=buildings.find(b=>b&&!b.removed&&b.type==='hall');if(!hall)return -1;let v=-1;for(const c of footprintCells(hall.type,hall.x,hall.z,hall.rot||0)){if(!c)continue;for(const [dx,dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]){const xx=c.x+dx,zz=c.z+dz;if(xx<0||zz<0||xx>=W||zz>=H)continue;const id=comp[zz*W+xx];if(id<0)continue;if(v<0||sizes[id]>sizes[v])v=id}}return v};
 const depot=[];for(const t of grid){const d=Math.hypot(t.wx-depotCenter.x,t.wz-depotCenter.z);if(d<=1.65)depot.push(t.z*W+t.x)}
 const b=label(new Set()),v0=villageOf(b.comp,b.sizes);if(v0<0)return {skip:true};
 let ok0=false;for(const k of depot)if(b.comp[k]===v0){ok0=true;break}
 if(!ok0)return {skip:true};
 const blk=new Set();for(const c of cells)blk.add(c.z*W+c.x);
 const a=label(blk),v1=villageOf(a.comp,a.sizes);if(v1<0)return {skip:true};
 for(const k of depot)if(a.comp[k]===v1)return {sealed:false};
 return {sealed:true};
};
Object.assign(GameAPI,{__depotProbe:{stockpileApproach,foodDeliveryApproach,walkable,depotCenter,depotSealedNow,diagnoseWorldSpatialConflicts,spatial:()=>worldSpatialDiagnostics,grid,depotGuardSignature,refSeal:(...a)=>{const r=__refSeal(...a);return r.skip?null:r.sealed}}});
`;
const boot=()=>bootGame(101,{challenge:true,tutorial:false,experimentPatch:PROBE});
const depotTiles=sim=>Array.from(sim.grid).filter(t=>Math.hypot(t.wx-1.8,t.wz-1.8)<=1.65);
// 22×22 基准图上的中心区坐标 → 当前世界尺寸的网格坐标（网格中心随 GRID_W/GRID_H 居中）。
const shiftCells=(sim,list)=>{const dx=(sim.GRID_W-22)/2,dz=(sim.GRID_H-22)/2;return list.map(([x,z])=>`${x+dx},${z+dz}`).sort();};
// 真实 free 放置并立即按竣工态记账，模拟玩家先建好的建筑。
function add(h,type,x,z){
 assert.equal(h.sim.placeBuilding(type,x,z,0,true,true),true,`fixture placement ${type}@${x},${z}`);
 const b=h.sim.buildings.at(-1);b.progress=1;b.obstacles=[];b.obstacleIndex=0;return b;
}
// seed 101 试玩复现：回字形占掉 7 个交付格里 6 个，只剩 (12,11) 这一条通道（耕地完工后可走）。
// 夹具用 seedBuild 直接落成竣工建筑（绕过放置守卫），代表“玩家已经这样建好”的现状。
function nearlySealed(){
 const h=boot();
 for(const [type,x,z] of [['house',0,2],['gather',2,3],['woodcutter',3,1],['plot',2,1]])h.sim.seedBuild(type,x,z);
 return h;
}
let passed=0;function test(name,fn){try{fn();passed++;console.log('PASS',name);}catch(e){console.error('FAIL',name,e.stack);process.exitCode=1;}}

test('D1 fresh world: 堆场 8 个交付格全可走，常见首建不受影响',()=>{
 const h=boot(),sim=h.sim,p=h.api.__depotProbe;
 const tiles=depotTiles(sim);
 assert.equal(tiles.length,8);
 assert.deepEqual(tiles.map(t=>`${t.x},${t.z}`).sort(),shiftCells(sim,[[11,12],[11,13],[12,11],[12,12],[12,13],[13,11],[13,12],[13,13]]));
 assert.ok(tiles.every(t=>p.walkable(t.x,t.z)),'all 8 depot tiles walkable at start');
 assert.ok(p.stockpileApproach(sim.villagers[0]),'approach exists at start');
 for(const type of ['gather','house','woodcutter','plot','lumber','hunter']){
  const first=h.api.sites(type,1)[0];
  assert.ok(first,'sites has a suggestion for '+type);
  assert.equal(sim.placeBlockReason(type,first[0],first[1],first[2]),'','common first build still legal: '+type);
 }
});

test('D2 只剩一格且只连一条施工中的入口格：堵入口的放置被拒绝（seed 101 复现）',()=>{
 const h=nearlySealed(),sim=h.sim;
 const freeTiles=depotTiles(sim).filter(t=>h.api.__depotProbe.walkable(t.x,t.z));
 assert.deepEqual(freeTiles.map(t=>`${t.x},${t.z}`).sort(),shiftCells(sim,[[12,11],[12,12]]),'only plot tile and depot center remain walkable');
 // (2,0) 的 1 格耕地占 (12,10)：它不在 1.65 半径内，却正是通往堆场的唯一入口。
 assert.equal(Math.hypot(1.5-1.8,-0.5-1.8)<=1.65,false);
 const why=sim.placeBlockReason('plot',2,0,0);
 assert.equal(why,SEAL_WHY);
 assert.equal(sim.canPlace('plot',2,0,0),false);
 assert.equal(sim.placeBuilding('plot',2,0,0,true,true),false,'direct placeBuilding is rejected too');
});

test('D3 GameAPI build 拒绝且零副作用，sites 不再推荐封死位',()=>{
 const h=nearlySealed(),sim=h.sim,api=h.api;
 sim.resources.wood=100; // 排除缺料分支，确认拦截来自放置守卫
 const before=h.snapshot.capture();
 const r=api.execute({type:'build',building:'plot',x:2,z:0,rot:0});
 assert.equal(r.ok,false);assert.equal(r.code,'blocked');assert.equal(r.error,SEAL_WHY);
 const d=h.snapshot.compare(before,h.snapshot.capture());assert.ok(d.equal,'rejected build leaves state untouched: '+JSON.stringify(d.differences));
 const sites=api.sites('plot',100000);
 assert.ok(sites.length>0,'still has legal plot sites');
 assert.ok(!sites.some(([x,z])=>x===2&&z===0),'sealing cell is not offered as an auto site');
 // 仍然合法的替代位可以直接建
 const [x,z,rot]=sites[0];
 assert.equal(sim.placeBlockReason('plot',x,z,rot),'');
 assert.equal(sim.placeBuilding('plot',x,z,rot,true,true),true);
});

test('D4 施工期也拦截：占掉最后一格可走交付格（即使完工后是耕地）同样被拒绝',()=>{
 const h=boot();
 for(const [type,x,z] of [['house',0,2],['gather',2,3],['woodcutter',3,1]])h.sim.seedBuild(type,x,z);
 assert.equal(h.sim.placeBlockReason('plot',2,1,0),SEAL_WHY,'ring tile that would seal while under construction');
 assert.equal(h.sim.canPlace('plot',2,1,0),false);
 assert.equal(h.sim.placeBlockReason('plot',2,0,0),SEAL_WHY,'entrance tile with ring already closed');
 // 旁边不封死的 1 格耕地依旧合法（对照，防止守卫过宽）
 assert.equal(h.sim.canPlace('plot',2,-1,0),true);
});

test('D5 旧存档已围死：读档后放置不再加码拦截，其他位置照常可建',()=>{
 const h=nearlySealed(),sim=h.sim;
 assert.equal(sim.placeBlockReason('plot',2,0,0),SEAL_WHY);
 sim.seedBuild('plot',2,0);sim.buildings.at(-1).progress=0; // 绕过守卫，还原“旧版本：入口格上是耕地工地”的已围死存档
 assert.equal(!!h.api.__depotProbe.stockpileApproach(sim.villagers[0]),false,'fixture is really sealed');
 const [x,z,rot]=h.api.sites('house',1)[0];
 assert.equal(sim.placeBlockReason('house',x,z,rot),'','already-sealed legacy world is not further locked');
 assert.equal(sim.placeBuilding('house',x,z,rot,true,true),true,'legacy sealed world can still build elsewhere');
});

test('D6 守卫只说一次原因、不改写已有规则：中心格/重叠原因保持原样',()=>{
 const h=boot(),sim=h.sim;
 assert.equal(sim.placeBlockReason('house',0,0,0),'与已有建筑或工地重叠');
 assert.equal(sim.placeBlockReason('house',2,2,0),'这里被中央堆场占用');
 assert.equal(sim.placeBlockReason('house',99,99,0),'超出地图边界');
});

test('D7 旧存档已围死：explain 报 depot_sealed（高危）、空间诊断进 HUD 列表；拆掉堵口后消失',()=>{
 const h=nearlySealed(),sim=h.sim,p=h.api.__depotProbe;
 assert.equal(p.depotSealedNow(),false,'nearly sealed but still reachable by the walkable plot tile');
 assert.ok(!h.api.explain().issues.some(i=>i.code==='depot_sealed'),'healthy world has no depot_sealed issue');
 sim.seedBuild('plot',2,0);const blocker=sim.buildings.at(-1);blocker.progress=0;
 assert.equal(p.depotSealedNow(),true);
 const ex=h.api.explain();
 const hit=ex.issues.find(i=>i.code==='depot_sealed');
 assert.ok(hit,'explain surfaces depot_sealed');assert.equal(hit.severity,'high');assert.match(hit.text,/中央堆场被围死/);
 assert.ok(ex.summary.includes(hit.text));
 const diag=p.diagnoseWorldSpatialConflicts();
 assert.equal(diag.items.filter(i=>i.kind==='depot-sealed').length,1,'spatial diagnostics lists the sealed depot for HUD/总览');
 assert.equal(diag.count,1);
 assert.equal(sim.demolishBuildingCore(blocker,{}).ok,true,'demolish the blocking plot site');
 assert.equal(p.depotSealedNow(),false);
 assert.ok(!h.api.explain().issues.some(i=>i.code==='depot_sealed'),'issue clears after unsealing');
 assert.equal(p.diagnoseWorldSpatialConflicts().count,0);
});

test('D9 拆除刷新 HUD 空间诊断：拆掉堵口建筑后世界自带的“空间冲突”计数随之清零',()=>{
 const h=nearlySealed(),sim=h.sim,p=h.api.__depotProbe;
 sim.seedBuild('plot',2,0);const blocker=sim.buildings.at(-1);blocker.progress=0;
 assert.equal(p.diagnoseWorldSpatialConflicts().count,1);
 assert.equal(sim.demolishBuildingCore(blocker,{}).ok,true);
 assert.equal(p.spatial().count,0,'demolish refreshes the stored diagnostics the HUD reads');
});

test('D8 守卫与诊断不改变正常世界的 explain 与空间诊断',()=>{
 const h=boot();
 const ex=h.api.explain();
 assert.ok(!ex.issues.some(i=>i.code==='depot_sealed'));
 assert.equal(h.api.__depotProbe.diagnoseWorldSpatialConflicts().count,0);
 assert.equal(h.api.__depotProbe.depotSealedNow(),false);
});

test('D10 远端咽喉反例：不碰交付格四邻、但掐断唯一长走廊的放置同样被拒（旧快速放行会漏判）',()=>{
 const h=boot(),sim=h.sim,p=h.api.__depotProbe,grid=p.grid,W=sim.GRID_W,H=sim.GRID_H,d=(W-22)/2,dz=(H-22)/2;
 // 测试夹具：用不可走隔断把堆场口袋接到一条 4 格长、单格宽的走廊，咽喉距堆场中心约 4.7 格，不在 1.65 环带也不邻接任何交付格。
 const wall=(x,z)=>{const t=grid[(z+dz)*W+(x+d)];assert.ok(t&&!t.build,'fixture wall cell must be empty');t.build={type:'woodcutter',progress:1,rot:0,x:x+d,z:z+dz};};
 for(const [x,z] of [[11,12],[12,11],[12,12],[12,13],[11,13],[13,12],[13,13],[13,10],[14,10],[14,12],[15,10],[15,12],[16,10],[16,12],[17,10],[17,12]])wall(x,z);
 assert.equal(p.walkable(13+d,11+dz),true,'single walkable depot tile');
 for(const x of [14,15,16,17,18])assert.equal(p.walkable(x+d,11+dz),true,'corridor open '+x);
 assert.equal(p.depotSealedNow(),false,'world is deliverable before the choke is blocked');
 const zone=grid[(11+dz)*W+17+d];assert.equal(Math.hypot(zone.wx-1.8,zone.wz-1.8)>1.65,true,'choke lies outside the depot ring');
 const lx=(17+d)-(W/2-.5),lz=(11+dz)-(H/2-.5);
 assert.equal(sim.placeBlockReason('plot',lx,lz,0),SEAL_WHY);
 assert.equal(sim.canPlace('plot',lx,lz,0),false);
 assert.equal(p.refSeal('plot',lx,lz,0),true,'independent full-label oracle agrees');
 // 对照：不掐咽喉的无关空地放置依旧合法，守卫没有扩大成“处处禁建”。
 assert.equal(sim.placeBlockReason('plot',2,-1,0),'');
});

test('D11 守卫与独立全图参考判据对拍：多种世界/全部 1x1 与 2x2 候选逐格一致',()=>{
 const fixtures=[];
 {const h=boot();fixtures.push(['fresh-101',h]);}
 {const h=boot();for(const [type,x,z] of [['house',0,2],['gather',2,3],['woodcutter',3,1]])h.sim.seedBuild(type,x,z);fixtures.push(['pocket',h]);}
 {const h=boot();for(const [type,x,z] of [['house',0,2],['gather',2,3],['woodcutter',3,1],['plot',2,1]])h.sim.seedBuild(type,x,z);fixtures.push(['nearly-sealed',h]);}
 {const h=boot();for(const [type,x,z] of [['house',0,2],['gather',2,3],['woodcutter',3,1],['plot',2,1],['plot',2,0]])h.sim.seedBuild(type,x,z);h.sim.buildings.at(-1).progress=0;fixtures.push(['legacy-sealed',h]);}
 {const h=bootGame(11,{challenge:true,tutorial:false,experimentPatch:PROBE});fixtures.push(['fresh-11',h]);}
 let compared=0;
 for(const [name,h] of fixtures){
  const sim=h.sim,p=h.api.__depotProbe;
  for(let z=0;z<sim.GRID_H;z++)for(let x=0;x<sim.GRID_W;x++){
   const t=p.grid[z*sim.GRID_W+x];
   for(const [type,wx,wz] of [['plot',t.wx,t.wz],['house',t.wx+0.5,t.wz+0.5]]){
    const ref=p.refSeal(type,wx,wz,0);if(ref===null)continue;
    const why=sim.placeBlockReason(type,wx,wz,0);
    if(why!==''&&why!==SEAL_WHY)continue; // 被更早的规则（重叠/水域/坡度…）拦下，守卫没参与判定，不参与对拍
    assert.equal(why===SEAL_WHY,ref,`${name} ${type}@${wx},${wz} fast=${why||'ok'} ref=${ref?'sealed':'ok'}`);
    compared++;
   }
  }
 }
 assert.ok(compared>2500,'differential coverage '+compared);
});

test('D12 缓存签名按位置失效：栈桥同数换位也会重算连通块（旧的“只计数量”会复用过期状态）',()=>{
 const h=boot(),p=h.api.__depotProbe,grid=p.grid;
 const water=[];for(const t of grid)if(t.type==='water')water.push(t);
 assert.ok(water.length>=2,'fixture needs two water tiles');
 p.depotGuardSignature(); // 预热缓存
 const a=water[0],b=water[water.length-1];
 a.road=true;a.bridge=true;
 const s1=p.depotGuardSignature();
 a.road=false;a.bridge=false;
 b.road=true;b.bridge=true;
 const s2=p.depotGuardSignature();
 assert.notEqual(s1,s2,'moving a bridge to another water tile with the same count must change the signature');
 // 反向对照：没有桥而只是把木头道路修在陆地上不该让签名抖动（walkable 没变、建筑也没变）
 b.road=false;b.bridge=false;
 const s0=p.depotGuardSignature();
 assert.equal(p.depotGuardSignature(),s0);
});

console.log(`depot-ring: ${passed}/12 passed`);
