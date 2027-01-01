// All villagers share one set of geometries/materials. Rendering is done with shared InstancedMeshes so the
// draw-call count stays constant regardless of population: each villager owns one slot, and a lightweight
// "pose rig" (a normal Object3D hierarchy that is NOT added to the scene) computes every part's world matrix,
// which is then copied into the shared instance buffers. The rig keeps the exact same limb/head/tool/cargo
// animation code working unchanged; only the final copy-into-InstancedMesh step is new.
// Bake rigid details into their animated parent once, rather than adding draw calls per accessory.
function villagerShape(...pieces){
 const positions=[],normals=[],colors=[];
 for(const [geometry,hex,x,y,z] of pieces){
  const geo=geometry.toNonIndexed(),color=new THREE.Color(hex);
  geo.translate(x,y,z);
  positions.push(...geo.attributes.position.array);normals.push(...geo.attributes.normal.array);
  for(let i=0;i<geo.attributes.position.count;i++)colors.push(color.r,color.g,color.b);
 }
 const result=new THREE.BufferGeometry();
 for(const [name,data] of Object.entries({position:positions,normal:normals,color:colors}))
  result.setAttribute(name,new THREE.Float32BufferAttribute(data,3));
 return result;
}
const _vGeo={};function villagerGeos(){
 if(_vGeo.ready)return _vGeo;
 const box=(w,h,d)=>new THREE.BoxGeometry(w,h,d);
 const band=(top,bottom,h)=>new THREE.CylinderGeometry(top,bottom,h,8).scale(1,1,.86);
 const fur=0xead6ac,boot=0x392b28,hide=0x855038,brass=0xe4af55;
 _vGeo.cloth=new THREE.MeshStandardMaterial({roughness:.95,flatShading:true,vertexColors:true});
 _vGeo.body=villagerShape([band(.19,.155,.24),0xffffff,0,.07,0],
  [band(.155,.205,.18),0xe6e6e6,0,-.14,0]);
 _vGeo.head=villagerShape([new THREE.SphereGeometry(.163,10,7),0xeab18a,0,0,0],
  ...[-1,1].map(side=>[box(.028,.04,.025),0x322322,side*.061,0,.145]),
  [box(.043,.043,.036),0xce8263,0,-.033,.159]);
 _vGeo.hood=villagerShape([band(.096,.174,.102),0x613d2a,0,.062,-.012],
  [band(.167,.144,.115),0x503326,0,-.035,-.066],
  [box(.118,.042,.074).rotateZ(-.22),0x71462f,-.055,.026,.107]);
 _vGeo.winterHood=villagerShape([band(.114,.183,.125),0x633f33,0,.081,-.024],
  [band(.19,.192,.061),fur,0,.018,0],
  ...[-1,1].map(side=>[box(.055,.138,.15),hide,side*.153,-.066,-.025]));
 // Keep the torso slot; carrying frames belong to porters, not every resident.
 const belt=[[band(.168,.173,.056),boot,0,-.052,0],[box(.063,.044,.022),brass,0,-.052,.147]];
 _vGeo.pack=villagerShape(...belt,[band(.111,.154,.039),0xf1e3c3,0,.192,0]);
 _vGeo.winterPack=villagerShape(...belt,[band(.167,.222,.083),fur,0,.205,0]);
 _vGeo.leg=villagerShape([band(.074,.062,.205),0x49434a,0,.064,0],
  [band(.079,.069,.135),boot,0,-.088,0],[box(.134,.089,.191),boot,0,-.158,.027]);
 _vGeo.arm=villagerShape([band(.082,.068,.157),0xf1e3c3,0,.064,0],
  [band(.079,.077,.038),0xdac399,0,-.021,0],
  [band(.054,.046,.093),0xeab18a,0,-.081,0],
  [new THREE.SphereGeometry(.059,7,5),0xeab18a,0,-.137,0]);
 _vGeo.winterArm=villagerShape([band(.084,.068,.225),0x654739,0,.03,0],
  [band(.078,.076,.047),fur,0,-.08,0],[new THREE.SphereGeometry(.067,7,5),boot,0,-.137,0]);
 // Head and torso bob together. Bake each outfit around the hat pivot.
 const iron=0x53616a,straw=0xe3b958,pine=0x365643;
 _vGeo.outfits={
  hood:_vGeo.hood,
  farmer:villagerShape([band(.09,.171,.134),straw,0,.093,0],
   [band(.162,.318,.063),straw,0,.002,0],[band(.154,.17,.035),hide,0,.045,0]),
  miner:villagerShape([band(.106,.195,.145),iron,0,.086,0],
   [band(.207,.211,.04),0x87979c,0,.017,0],[box(.09,.084,.05),brass,0,.059,.166],
   [box(.057,.052,.015),0xffeba3,0,.059,.196]),
  logger:villagerShape([band(.104,.18,.112),0xb65537,0,.073,0],
   [band(.185,.185,.047),0x893d29,0,.022,0],
   [box(.076,.126,.054).rotateZ(.38),0xb65537,.067,-.047,-.157]),
  builder:villagerShape([band(.105,.18,.115),0xcd762f,0,.08,0],
   [band(.189,.19,.043),boot,0,.024,0],[box(.29,.03,.108),hide,0,.016,.159],
   [box(.212,.32,.029),hide,0,-.411,.165],[box(.154,.088,.029),0xb27546,0,-.461,.19]),
  hunter:villagerShape([band(.023,.192,.208),pine,0,.127,-.037],
   [band(.19,.2,.053),0x658158,0,.034,-.014],[band(.139,.242,.32),pine,0,-.094,-.105],
   [box(.095,.314,.087),hide,.145,-.293,-.249],
   ...[0,1,2].map(i=>[box(.016,.181,.016),straw,.115+i*.03,-.09+i*.023,-.249]),
   [new THREE.TorusGeometry(.277,.016,4,12,Math.PI).rotateZ(Math.PI/2),hide,.044,-.29,-.307],
   [box(.009,.554,.009),fur,.044,-.29,-.307]),
  porter:villagerShape([band(.103,.178,.119),0x357b80,0,.088,0],
   [band(.194,.191,.061),0x62aaa3,0,.022,0],
   ...[-1,1].map(s=>[box(.034,.472,.039),hide,s*.156,-.334,-.269]),
   [box(.38,.045,.195),hide,0,-.552,-.25],
   [new THREE.CylinderGeometry(.074,.074,.39,8).rotateZ(Math.PI/2),straw,0,-.176,-.246],
   ...[-1,1].map(s=>[box(.031,.16,.15),boot,s*.1,-.176,-.246]))
 };
 // 搬运工的小推车：木斗、斜扶手、前轮与后支脚全部烘成一个几何体；车轮单独一片以随步幅滚动。
 _vGeo.cartBed=villagerShape(
  [box(.38,.05,.42),0x6c4630,0,.27,.56],
  [box(.04,.13,.42),0x855038,-.18,.345,.56],[box(.04,.13,.42),0x855038,.18,.345,.56],
  [box(.38,.13,.04),0x855038,0,.345,.77],[box(.38,.11,.04),0x855038,0,.335,.35],
  ...[-1,1].flatMap(side=>[
   [box(.034,.034,.52).rotateX(.48),0x855038,side*.16,.47,.40],
   [box(.034,.25,.034),0x6c4630,side*.14,.125,.37],
   [box(.11,.03,.03),0x3a3028,side*.09,.14,.76]]));
 _vGeo.cartWheel=villagerShape(
  [new THREE.CylinderGeometry(.115,.115,.055,10).rotateZ(Math.PI/2),0x3a3028,0,0,0],
  [new THREE.CylinderGeometry(.04,.04,.062,6).rotateZ(Math.PI/2),0xb08a55,0,0,0]);
 _vGeo.handle=new THREE.CylinderGeometry(.025,.03,.48,5);_vGeo.blade=new THREE.BoxGeometry(.2,.11,.035);_vGeo.pick=new THREE.CylinderGeometry(.006,.052,.39,5);_vGeo.log=new THREE.CylinderGeometry(.07,.07,.48,6);_vGeo.sack=new THREE.SphereGeometry(.17,7,6);_vGeo.stone=new THREE.DodecahedronGeometry(.15,0);_vGeo.ready=true;return _vGeo}
// Population only grows (housing cap); 96 slots is generous headroom. Villagers past the cap are simulated
// but not rendered (slot = -1), so a huge population can never index the instance buffers out of bounds.
const VILLAGER_CAPACITY=96;const _hideMatrix=new THREE.Matrix4().makeScale(0,0,0);
let _villagerParts=null,_nextVillagerSlot=0;
function villagerParts(){if(_villagerParts)return _villagerParts;const G=villagerGeos(),P={};
 // Per-instance dye lets all five coat colours share a single batch.
 const defs=[['body',G.body,G.cloth,1],['head',G.head,G.cloth,1],
  ...Object.entries(G.outfits).map(([name,geo])=>[name,geo,G.cloth,1]),
  ['pack',G.pack,G.cloth,0],['legL',G.leg,G.cloth,1],['legR',G.leg,G.cloth,1],
  ['armL',G.arm,G.cloth,1],['armR',G.arm,G.cloth,1],['handle',G.handle,mats.wood,0],['blade',G.blade,mats.stone,0],['pick',G.pick,mats.stone,0],['log',G.log,mats.wood,0],['sack',G.sack,mats.sack,0],['stone',G.stone,mats.stone,0],['cartBed',G.cartBed,G.cloth,1],['cartWheel',G.cartWheel,G.cloth,0]];
 for(const [name,geo,mat,cast] of defs){const im=new THREE.InstancedMesh(geo,mat,VILLAGER_CAPACITY);if(name==='body')for(let i=0;i<VILLAGER_CAPACITY;i++)im.setColorAt(i,mats.tunic[i%5].color);im.count=0;im.castShadow=!!cast;im.frustumCulled=false;im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);for(let i=0;i<VILLAGER_CAPACITY;i++)im.setMatrixAt(i,_hideMatrix);world.add(im);P[name]=im}
 _villagerParts=P;return P}
function makeVillager(i){
 const G=villagerGeos(),g=new THREE.Group();
 const body=new THREE.Mesh(G.body,mats.tunic[i%5]);body.position.y=.62;g.add(body);
 const head=new THREE.Mesh(G.head,mats.skin);head.position.y=.99;g.add(head);
 const hood=new THREE.Mesh(G.hood,mats.hood);hood.position.y=.05;head.add(hood);
 const pack=new THREE.Mesh(G.pack,mats.wood);body.add(pack);
 function limb(px,py,pz,len,geo){const pivot=new THREE.Group();pivot.position.set(px,py,pz);const mesh=new THREE.Mesh(geo,mats.limb);mesh.position.y=-len*.43;pivot.add(mesh);g.add(pivot);return{pivot,mesh}}
 const lL=limb(-.095,.43,0,.38,G.leg),lR=limb(.095,.43,0,.38,G.leg),aL=limb(-.235,.78,0,.34,G.arm),aR=limb(.235,.78,0,.34,G.arm);
 const tool=new THREE.Group();const handle=new THREE.Mesh(G.handle,mats.wood);handle.rotation.z=-.45;tool.add(handle);const blade=new THREE.Mesh(G.blade,mats.stone);blade.position.set(.12,.18,0);blade.rotation.z=-.5;tool.add(blade);tool.position.set(.28,-.2,.02);aR.pivot.add(tool);
 const cargo=new THREE.Group();const log=new THREE.Mesh(G.log,mats.wood);log.rotation.z=Math.PI/2;log.position.y=.86;cargo.add(log);const sack=new THREE.Mesh(G.sack,mats.sack);sack.position.y=.86;cargo.add(sack);const stoneCargo=new THREE.Mesh(G.stone,mats.stone);stoneCargo.position.set(0,.86,.12);cargo.add(stoneCargo);cargo.visible=false;g.add(cargo);
 const cart=new THREE.Group();cart.visible=false;
 const cartBed=new THREE.Mesh(G.cartBed,G.cloth);cart.add(cartBed);
 const cartWheel=new THREE.Mesh(G.cartWheel,G.cloth);cartWheel.position.set(0,.115,.78);cart.add(cartWheel);
 g.add(cart);
 g.position.set(0,heightAt(0,0),0);
 return {mesh:g,body,head,legL:lL.pivot,legR:lR.pivot,armL:aL.pivot,armR:aR.pivot,tool,cargo,cart,cartWheel,
  _parts:{body,head,hood,pack,legL:lL.mesh,legR:lR.mesh,armL:aL.mesh,armR:aR.mesh,handle,blade,log,sack,stoneCargo,cartBed,cartWheel},
  colorIndex:i%5,slot:-1,
  x:0,z:0,tx:0,tz:0,state:'idle',job:null,stride:0,phase:rnd()*6.28,carry:0,wait:rnd()*3,readyAt:0,homeX:0,homeZ:0,homeHouseKey:null}
}
function workTool(v){
 if(v.state==='building')return 'hammer';
 if(v.state==='workingRock')return v.job?.trees?'axe':'pick';
 if(v.state==='workingRoad')return 'hammer';
 if(v.state==='clearingSite')return v.job.obstacles[v.job.obstacleIndex]?.kind==='rock'?'pick':'axe';
 if(v.state!=='working')return null;
 switch(v.job.type){
  case 'plot':case 'farm':return 'hoe';
  case 'stonePit':case 'mine':return 'pick';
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
 P.head.setMatrixAt(s,p.head.matrixWorld);P.pack.setMatrixAt(s,p.pack.matrixWorld);
 P.legL.setMatrixAt(s,p.legL.matrixWorld);P.legR.setMatrixAt(s,p.legR.matrixWorld);
 P.armL.setMatrixAt(s,p.armL.matrixWorld);P.armR.setMatrixAt(s,p.armR.matrixWorld);
 P.handle.setMatrixAt(s,kind?p.handle.matrixWorld:_hideMatrix);
 P.blade.setMatrixAt(s,kind&&kind!=='pick'?p.blade.matrixWorld:_hideMatrix);
 P.pick.setMatrixAt(s,kind==='pick'?p.blade.matrixWorld:_hideMatrix);
 P.body.setMatrixAt(s,p.body.matrixWorld);
 const on=v.cargo.visible;P.log.setMatrixAt(s,on&&p.log.visible?p.log.matrixWorld:_hideMatrix);P.sack.setMatrixAt(s,on&&p.sack.visible?p.sack.matrixWorld:_hideMatrix);P.stone.setMatrixAt(s,on&&p.stoneCargo.visible?p.stoneCargo.matrixWorld:_hideMatrix);
 const cartOn=v.cart?.visible;P.cartBed.setMatrixAt(s,cartOn?p.cartBed.matrixWorld:_hideMatrix);P.cartWheel.setMatrixAt(s,cartOn?p.cartWheel.matrixWorld:_hideMatrix)}
// 物流专业运输（市集专职搬运／双轮货车）目前尚未立项与实现：默认所有人保持徒手搬运。
// 小推车模型与推行动画保留在骨架中，待专业搬运机制有独立实验和明确规则后，再在这里按
// 搬运者等级/岗位返回 true，并补齐装车/卸车过渡、按货物类型区分的装载形态与车轮承重姿态。
function villagerUsesCart(v){return false}
function villagerOutfit(v){
 switch(v.state){
  case 'toPickup':case 'toSupply':case 'toSite':return 'porter';
  case 'building':case 'toBuild':case 'clearingSite':case 'toRoad':case 'workingRoad':return 'builder';
  case 'workingRock':case 'toRock':return v.job?.trees?'logger':'miner';
 }
 switch(v.job?.type??v.post?.type){
  case 'plot':case 'farm':return 'farmer';
  case 'lumber':return 'logger';
  case 'stonePit':case 'mine':return 'miner';
  case 'hunter':return 'hunter';
  case 'blacksmith':return 'builder';
 }
 return v.cargo.visible?'porter':v.farmPost?'farmer':'hood';
}
function commitVillagerInstances(){
 const P=villagerParts(),G=villagerGeos(),outfits=G.outfits;
 const winter=seasonIndex===3;
 if(G.winter!==winter){
  G.winter=winter;
  P.hood.geometry=winter?G.winterHood:G.hood;
  P.pack.geometry=winter?G.winterPack:G.pack;
  P.armL.geometry=P.armR.geometry=winter?G.winterArm:G.arm;
 }
 // Compact only the active outfits; no invisible copies of every hat per villager.
 for(const k in P)P[k].count=Object.hasOwn(outfits,k)?0:_nextVillagerSlot;
 for(const v of villagers){
  if(v.slot<0)continue;
  const batch=P[villagerOutfit(v)];
  batch.setMatrixAt(batch.count++,v._parts.hood.matrixWorld);
 }
 for(const k in P)if(P[k].count)P[k].instanceMatrix.needsUpdate=true;
}
// Spawn / idle spots: walkable tiles around the central stockpile, never inside a building footprint.
let _homeSpotsCache=null,_homeSpotsKey='',_spotsVersion=0;function getHomeSpots(){const key=_spotsVersion+':'+buildings.length+':'+buildings.reduce((n,b)=>n+(b.progress<1?1:0),0)+':'+clearedRock.size;if(_homeSpotsCache&&key===_homeSpotsKey)return _homeSpotsCache;const out=[],cx=Math.floor(1.8+HALF_W),cz=Math.floor(1.8+HALF_H);for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){const x=cx+dx,z=cz+dz;if(x<0||z<0||x>=GRID_W||z>=GRID_H)continue;const t=grid[z*GRID_W+x];if(t&&t.type!=='water'&&t.type!=='rock'&&!t.build&&Math.hypot(t.wx-1.8,t.wz-1.8)>.9)out.push({x:t.wx,z:t.wz})}out.sort((a,b)=>Math.hypot(a.x-1.8,a.z-1.8)-Math.hypot(b.x-1.8,b.z-1.8));_homeSpotsCache=out;_homeSpotsKey=key;return out}
let homeSpotCursor=0;
function spawnVillager(){const spots=getHomeSpots().filter(s=>{const t=grid[Math.floor(s.z+HALF_H)*GRID_W+Math.floor(s.x+HALF_W)];return t&&!t.build});const spot=spots.length?spots[homeSpotCursor++%spots.length]:{x:1.5,z:1.5};const v=makeVillager(villagers.length);v.slot=_nextVillagerSlot<VILLAGER_CAPACITY?_nextVillagerSlot++:-1;v.x=spot.x;v.z=spot.z;v.homeX=spot.x;v.homeZ=spot.z;v.tx=spot.x;v.tz=spot.z;v.mesh.position.set(v.x,heightAt(v.x,v.z),v.z);villagers.push(v);assignHome(v);noteVillagerMoved(v);syncVillagerInstance(v);commitVillagerInstances();return v}
// The last villager owns the last occupied instance slot (or no render slot).
// Save restoration discards the old-world render slot without settling its old
// jobs or cargo into the newly restored inventory.
function discardLastVillagerSlot(){if(!villagers.length)return null;const v=villagers.pop();if(v.slot>=0){_nextVillagerSlot=Math.max(0,Math.min(_nextVillagerSlot,v.slot));v.slot=-1}commitVillagerInstances();return v}
// Health-driven departures still release their real housing and work claims.
function removeLastVillager(){if(!villagers.length)return null;const v=villagers[villagers.length-1];releaseHome(v);releaseVillager(v);return discardLastVillagerSlot()}

// ===== R3 P1-1 住房入住语义（最小床位账，2026-12-29 实验分支）=====
// 议事厅床位与民居床位在建筑定义/床位账单点维护；民居按建筑定义（含石基变体）提供床位。
// homeHouseKey 只做床位归属与对账，不驱动回家行为、不代表家庭/生育。
const HALL_BEDS=5, HOUSE_BEDS=buildingDefs.house.beds;
function houseKey(b){return `${b.x},${b.z}`}
function hallBuilding(){return buildings.find(b=>b.type==='hall')}
function completedHouses(){return buildings.filter(b=>b.type==='house'&&b.progress===1&&b.active!==false)}
function houseBeds(){return completedHouses().reduce((n,b)=>n+houseCapacity(b),0)}
function houseOccupants(){return completedHouses().reduce((n,b)=>n+(b.occupants||0),0)}
function hallOccupants(){const h=hallBuilding();return h?(h.occupants||0):0}
function hallBeds(){return hallBuilding()?.progress>=1?HALL_BEDS:0}
function totalBeds(){return hallBeds()+houseBeds()}
// Potential beds, current usable beds and actual occupants are separate.
// The family wrapper still controls the village's dorm capacity.
function housingBuildingFacts(b){
 if(!b||!['hall','house','dorm'].includes(b.type))return null;
 const nominalBeds=b.type==='hall'?HALL_BEDS:b.type==='house'?houseCapacity(b):FAMILY_DORM_CAP;
 const usableBeds=b.progress>=1&&(b.type==='hall'||b.active!==false)&&(b.type!=='dorm'||familyEnabled())?nominalBeds:0;
 const occupants=b.occupants||0;
 return {nominalBeds,usableBeds,occupants,freeBeds:Math.max(0,usableBeds-occupants),complete:b.progress>=1};
}
function housingSummary(){
 const beds=totalBeds(),occupied=totalOccupied();
 return {beds,occupied,unhoused:Math.max(0,villagers.length-occupied),freeBeds:Math.max(0,beds-occupied),hall:housingBuildingFacts(hallBuilding())};
}
function totalOccupied(){return hallOccupants()+houseOccupants()}
// 选床：已入住最少优先；同负载时距村民出生点近者优先；再按 x/z 稳定排序。
// 无空床（理论上被 popCap 拦截，旧档超员时可能发生）则 key=null，保留村民、不删人。
function assignHome(v){
 const cands=[];
 const hall=hallBuilding();
 if(hall&&hall.progress===1)cands.push({b:hall,cap:HALL_BEDS});
 for(const b of completedHouses())cands.push({b,cap:houseCapacity(b)});
 const free=cands.filter(c=>(c.b.occupants||0)<c.cap);
 if(!free.length){v.homeHouseKey=null;return null}
 free.sort((a,c)=>{
  const oa=a.b.occupants||0,oc=c.b.occupants||0;
  if(oa!==oc)return oa-oc;
  const da=Math.hypot((v.x||0)-a.b.x,(v.z||0)-a.b.z),dc=Math.hypot((v.x||0)-c.b.x,(v.z||0)-c.b.z);
  if(da!==dc)return da-dc;
  if(a.b.x!==c.b.x)return a.b.x-c.b.x;
  return a.b.z-c.b.z;
 });
 const b=free[0].b;
 b.occupants=(b.occupants||0)+1;
 v.homeHouseKey=houseKey(b);
 return v.homeHouseKey;
}
// 减员释放：只在 removeLastVillager 调用；releaseVillager 仅释放岗位，换工作不应退宿。
function releaseHome(v){
 if(!v||!v.homeHouseKey)return;
 const b=buildings.find(x=>houseKey(x)===v.homeHouseKey);
 if(b)b.occupants=Math.max(0,(b.occupants||0)-1);
 v.homeHouseKey=null;
}
// 拆房后改派：调用时被拆建筑已从 buildings 移除，传入的是 key 已清空的村民。
function reassignDisplacedHomes(vs){
 for(const v of vs)if(!v.homeHouseKey)assignHome(v);
}
// 读档对账：有 homeHouses 时按村民下标恢复；旧档缺字段或长度不符时，
// 按“议事厅 5 床 → 民居按 buildings 存档顺序按各栋床位”推断（标注 resources.homeHousesInferred）。
// 只重建床位账，不增删人口、不改 popCap；无法解析或超床位的 key 置空，绝不抛异常中断读档。
function migrateHousingOccupancy(savedKeys){
 for(const b of buildings)if(b.type==='hall'||b.type==='house')b.occupants=0;
 const hall=hallBuilding()?.progress>=1?hallBuilding():null;
 const houses=completedHouses();
 const validKeys=new Set();
 if(hall)validKeys.add(houseKey(hall));
 for(const h of houses)validKeys.add(houseKey(h));
 let inferred=false;
 if(Array.isArray(savedKeys)&&savedKeys.length===villagers.length){
  villagers.forEach((v,i)=>{v.homeHouseKey=validKeys.has(savedKeys[i])?savedKeys[i]:null});
 }else{
  inferred=true;
  villagers.forEach(v=>{v.homeHouseKey=null});
  let cursor=0;
  const fill=(b,cap)=>{if(!b)return;const k=houseKey(b);let n=0;while(n<cap&&cursor<villagers.length){villagers[cursor++].homeHouseKey=k;n++}};
  fill(hall,HALL_BEDS);
  for(const h of houses)fill(h,houseCapacity(h));
 }
 let assigned=0;
 for(const v of villagers){
  const b=v.homeHouseKey?buildings.find(x=>houseKey(x)===v.homeHouseKey):null;
  if(!b){v.homeHouseKey=null;continue}
  const cap=b.type==='hall'?HALL_BEDS:houseCapacity(b);
  if((b.occupants||0)>=cap){v.homeHouseKey=null;continue}
  b.occupants=(b.occupants||0)+1;
  assigned++;
 }
 if(resources){
  if(inferred)resources.homeHousesInferred=true;
  else delete resources.homeHousesInferred;
 }
 return {inferred,assigned,unassigned:villagers.length-assigned};
}
// 存档解析出的 homeHouses 由 60-persistence-loop 写入 pendingHomeHouses；
// p2.afterLoad（15-p2-wellbeing 之后注册）在人口补齐与 farmPosts 恢复后执行迁移。
let pendingHomeHouses=null;
p2.afterLoad.push(()=>migrateHousingOccupancy(pendingHomeHouses));
