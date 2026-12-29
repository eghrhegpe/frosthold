// All villagers share one set of geometries/materials. Rendering is done with shared InstancedMeshes so the
// draw-call count stays constant regardless of population: each villager owns one slot, and a lightweight
// "pose rig" (a normal Object3D hierarchy that is NOT added to the scene) computes every part's world matrix,
// which is then copied into the shared instance buffers. The rig keeps the exact same limb/head/tool/cargo
// animation code working unchanged; only the final copy-into-InstancedMesh step is new.
const _vGeo={};function villagerGeos(){if(_vGeo.ready)return _vGeo;_vGeo.ready=true;_vGeo.body=new THREE.CapsuleGeometry(.18,.38,4,7);_vGeo.head=new THREE.SphereGeometry(.145,10,8);_vGeo.hood=new THREE.SphereGeometry(.153,8,6,0,Math.PI*2,0,Math.PI*.55);_vGeo.pack=new THREE.BoxGeometry(.24,.28,.17);_vGeo.leg=new THREE.CapsuleGeometry(.055,.38*.48,3,5);_vGeo.arm=new THREE.CapsuleGeometry(.055,.34*.48,3,5);_vGeo.handle=new THREE.CylinderGeometry(.025,.03,.48,5);_vGeo.blade=new THREE.BoxGeometry(.2,.11,.035);_vGeo.pick=new THREE.CylinderGeometry(.006,.052,.39,5);_vGeo.log=new THREE.CylinderGeometry(.07,.07,.48,6);_vGeo.sack=new THREE.SphereGeometry(.17,7,6);_vGeo.stone=new THREE.DodecahedronGeometry(.15,0);return _vGeo}
// Population only grows (housing cap); 96 slots is generous headroom. Villagers past the cap are simulated
// but not rendered (slot = -1), so a huge population can never index the instance buffers out of bounds.
const VILLAGER_CAPACITY=96;const _hideMatrix=new THREE.Matrix4().makeScale(0,0,0);
let _villagerParts=null,_nextVillagerSlot=0;
function villagerParts(){if(_villagerParts)return _villagerParts;const G=villagerGeos(),P={};
 // One InstancedMesh per part (geometry + material). Body keeps one InstancedMesh per tunic colour (an
 // InstancedMesh can only carry one material); a villager writes a real matrix only into its own colour's
 // buffer and leaves a zero-scale (hidden) matrix in the other four.
 const defs=[['body0',G.body,mats.tunic[0],1],['body1',G.body,mats.tunic[1],1],['body2',G.body,mats.tunic[2],1],['body3',G.body,mats.tunic[3],1],['body4',G.body,mats.tunic[4],1],['head',G.head,mats.skin,1],['hood',G.hood,mats.hood,1],['pack',G.pack,mats.wood,0],['legL',G.leg,mats.limb,1],['legR',G.leg,mats.limb,1],['armL',G.arm,mats.limb,1],['armR',G.arm,mats.limb,1],['handle',G.handle,mats.wood,0],['blade',G.blade,mats.stone,0],['pick',G.pick,mats.stone,0],['log',G.log,mats.wood,0],['sack',G.sack,mats.sack,0],['stone',G.stone,mats.stone,0]];
 for(const [name,geo,mat,cast] of defs){const im=new THREE.InstancedMesh(geo,mat,VILLAGER_CAPACITY);im.count=0;im.castShadow=!!cast;im.frustumCulled=false;im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);for(let i=0;i<VILLAGER_CAPACITY;i++)im.setMatrixAt(i,_hideMatrix);world.add(im);P[name]=im}
 _villagerParts=P;return P}
function makeVillager(i){
 const G=villagerGeos(),g=new THREE.Group();
 const body=new THREE.Mesh(G.body,mats.tunic[i%5]);body.position.y=.62;g.add(body);
 const head=new THREE.Mesh(G.head,mats.skin);head.position.y=.99;g.add(head);
 const hood=new THREE.Mesh(G.hood,mats.hood);hood.position.y=1.04;g.add(hood);
 const pack=new THREE.Mesh(G.pack,mats.wood);pack.position.set(0,.64,-.18);g.add(pack);
 function limb(px,py,pz,len,geo){const pivot=new THREE.Group();pivot.position.set(px,py,pz);const mesh=new THREE.Mesh(geo,mats.limb);mesh.position.y=-len*.43;pivot.add(mesh);g.add(pivot);return{pivot,mesh}}
 const lL=limb(-.095,.43,0,.38,G.leg),lR=limb(.095,.43,0,.38,G.leg),aL=limb(-.235,.78,0,.34,G.arm),aR=limb(.235,.78,0,.34,G.arm);
 const tool=new THREE.Group();const handle=new THREE.Mesh(G.handle,mats.wood);handle.rotation.z=-.45;tool.add(handle);const blade=new THREE.Mesh(G.blade,mats.stone);blade.position.set(.12,.18,0);blade.rotation.z=-.5;tool.add(blade);tool.position.set(.28,-.2,.02);aR.pivot.add(tool);
 const cargo=new THREE.Group();const log=new THREE.Mesh(G.log,mats.wood);log.rotation.z=Math.PI/2;log.position.y=.86;cargo.add(log);const sack=new THREE.Mesh(G.sack,mats.sack);sack.position.y=.86;cargo.add(sack);const stoneCargo=new THREE.Mesh(G.stone,mats.stone);stoneCargo.position.set(0,.86,.12);cargo.add(stoneCargo);cargo.visible=false;g.add(cargo);
 g.position.set(0,heightAt(0,0),0);
 return {mesh:g,body,head,legL:lL.pivot,legR:lR.pivot,armL:aL.pivot,armR:aR.pivot,tool,cargo,
  _parts:{body,head,hood,pack,legL:lL.mesh,legR:lR.mesh,armL:aL.mesh,armR:aR.mesh,handle,blade,log,sack,stoneCargo},
  colorIndex:i%5,slot:-1,
  x:0,z:0,tx:0,tz:0,state:'idle',job:null,stride:0,phase:rnd()*6.28,carry:0,wait:rnd()*3,homeX:0,homeZ:0}
}
function workTool(v){
 if(v.state==='building')return 'hammer';
 if(v.state==='workingRock')return 'pick';
 if(v.state==='clearingSite')return v.job.obstacles[v.job.obstacleIndex]?.kind==='rock'?'pick':'axe';
 if(v.state!=='working')return null;
 switch(v.job.type){
  case 'plot':case 'farm':return 'hoe';
  case 'mine':return 'pick';
  case 'lumber':return 'axe';
  case 'blacksmith':return 'hammer';
  default:return null;
 }
}
// Reuse the head transform for the tapered pick or a rectangular blade.
function poseTool(v,kind){
 const {blade,handle}=v._parts;
 const length=kind==='hoe'?(v.hoePose?.length??1.55):kind==='pick'?1.3:kind==='hammer'?.8:1;
 handle.scale.y=length;
 blade.position.set(.12*length,.18*length,0);
 blade.rotation.z=kind==='pick'?Math.PI/2-.45:-.5;
 if(kind==='hoe')blade.scale.set(.55,1.1,7);
 else if(kind==='hammer')blade.scale.set(.95,1.1,3.4);
 else blade.scale.set(1,1,1);
}
// Copy a villager's current pose (computed by the unchanged rig/limb animation) into the shared instance buffers.
function syncVillagerInstance(v){if(v.slot<0)return;const P=villagerParts(),p=v._parts,s=v.slot;const kind=workTool(v);
 if(kind)poseTool(v,kind);
 v.mesh.updateMatrixWorld(true);
 P.head.setMatrixAt(s,p.head.matrixWorld);P.hood.setMatrixAt(s,p.hood.matrixWorld);P.pack.setMatrixAt(s,p.pack.matrixWorld);
 P.legL.setMatrixAt(s,p.legL.matrixWorld);P.legR.setMatrixAt(s,p.legR.matrixWorld);
 P.armL.setMatrixAt(s,p.armL.matrixWorld);P.armR.setMatrixAt(s,p.armR.matrixWorld);
 P.handle.setMatrixAt(s,kind?p.handle.matrixWorld:_hideMatrix);
 P.blade.setMatrixAt(s,kind&&kind!=='pick'?p.blade.matrixWorld:_hideMatrix);
 P.pick.setMatrixAt(s,kind==='pick'?p.blade.matrixWorld:_hideMatrix);
 for(let c=0;c<5;c++)P['body'+c].setMatrixAt(s,c===v.colorIndex?p.body.matrixWorld:_hideMatrix);
 const on=v.cargo.visible;P.log.setMatrixAt(s,on&&p.log.visible?p.log.matrixWorld:_hideMatrix);P.sack.setMatrixAt(s,on&&p.sack.visible?p.sack.matrixWorld:_hideMatrix);P.stone.setMatrixAt(s,on&&p.stoneCargo.visible?p.stoneCargo.matrixWorld:_hideMatrix)}
function commitVillagerInstances(){const P=villagerParts();for(const k in P){P[k].count=_nextVillagerSlot;P[k].instanceMatrix.needsUpdate=true}}
// Spawn / idle spots: walkable tiles around the central stockpile, never inside a building footprint.
let _homeSpotsCache=null,_homeSpotsKey='',_spotsVersion=0;function getHomeSpots(){const key=_spotsVersion+':'+buildings.length+':'+buildings.reduce((n,b)=>n+(b.progress<1?1:0),0)+':'+clearedRock.size;if(_homeSpotsCache&&key===_homeSpotsKey)return _homeSpotsCache;const out=[],cx=Math.floor(1.8+HALF),cz=Math.floor(1.8+HALF);for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){const x=cx+dx,z=cz+dz;if(x<0||z<0||x>=SIZE||z>=SIZE)continue;const t=grid[z*SIZE+x];if(t&&t.type!=='water'&&t.type!=='rock'&&!t.build&&Math.hypot(t.wx-1.8,t.wz-1.8)>.9)out.push({x:t.wx,z:t.wz})}out.sort((a,b)=>Math.hypot(a.x-1.8,a.z-1.8)-Math.hypot(b.x-1.8,b.z-1.8));_homeSpotsCache=out;_homeSpotsKey=key;return out}
let homeSpotCursor=0;
function spawnVillager(){const spots=getHomeSpots().filter(s=>{const t=grid[Math.floor(s.z+HALF)*SIZE+Math.floor(s.x+HALF)];return t&&!t.build});const spot=spots.length?spots[homeSpotCursor++%spots.length]:{x:1.5,z:1.5};const v=makeVillager(villagers.length);v.slot=_nextVillagerSlot<VILLAGER_CAPACITY?_nextVillagerSlot++:-1;v.x=spot.x;v.z=spot.z;v.homeX=spot.x;v.homeZ=spot.z;v.tx=spot.x;v.tz=spot.z;v.mesh.position.set(v.x,heightAt(v.x,v.z),v.z);villagers.push(v);syncVillagerInstance(v);commitVillagerInstances();return v}
// 移除最后一名居民（健康恶化时的流失，不调用 rnd，保持确定性）。
// 只弹出数组末尾：末尾村民持有最近分配的实例槽位（若有），收缩 _nextVillagerSlot 即可安全隐藏其渲染。
function removeLastVillager(){if(!villagers.length)return null;const v=villagers[villagers.length-1];releaseVillager(v);if(v.slot>=0){_nextVillagerSlot=Math.max(0,Math.min(_nextVillagerSlot,v.slot));v.slot=-1}villagers.pop();commitVillagerInstances();return v}
