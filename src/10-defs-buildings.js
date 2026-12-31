// Optional five-year scenario. Its state and save slot are independent of free play.
const first30=/(?:^|[?&])first30(?:=1)?(?:&|$)/.test(location.search||'');
const saveSlot=first30?'frosthold-first30-v1':'frosthold-three-save';
const depotCenter={x:1.8,z:1.8};
const fieldSurface={half:1.42,top:.14};
const buildingDefs={mill:{label:"水磨",cost:{wood:20,stone:8},w:2,d:2,desc:"邻水建造。安排一名磨工，将原粮加工为口粮。",jobs:1},granary:{label:'粮仓',cost:{wood:20},w:2,d:2,desc:'本仓可储存合计 120 原粮与口粮。搬运者会就近选择有空位的粮仓或中央堆场。',jobs:0},plot:{walkCost:1.6,label:'单格耕地',cost:{},w:1,d:1,desc:'四邻连片；春季整季播种，入秋成熟后需在窗口内抢收。用工按当季播种/抢收量动态估算，工具越好用时越短。',jobs:1},house:{label:'民居',cost:{wood:25},w:2,d:2,desc:'人口上限 +3，并吸引新居民入住',jobs:0,heatBase:0.036,insulation:1},
 stoneHouse:{label:'石基住宅',cost:{wood:25,stone:20},w:2,d:2,desc:'人口上限 +3。石基保温；无柴时仍会受冻，不免疫断柴。',jobs:0,insulation:0.6},farm:{walkCost:1.6,label:'农田',cost:{},w:3,d:3,desc:'全田种植，行间可抄近路。先清障再整地，春播秋收',jobs:2},lumber:{label:'伐木场',cost:{wood:15},w:2,d:2,desc:'可采伐成树、补种树桩或轮伐',jobs:2},woodcutter:{label:'劈柴场',cost:{wood:15},w:2,d:2,desc:'把木材劈成木柴，冬季取暖用',jobs:1},gather:{label:'采集小屋',cost:{wood:10},w:2,d:2,desc:'在森林旁采集食物，不受季节影响',jobs:1},watch:{label:'哨塔',cost:{wood:35,stone:10},w:2,d:2,desc:'自动射击靠近聚落的狼群（无需守卫）',jobs:0},hall:{label:'议事厅',cost:{},w:3,d:3,desc:'聚落中心，可手磨原粮。',jobs:1,heatBase:0.06,insulation:1},barn:{label:'仓库',cost:{wood:30,stone:10},w:3,d:3,desc:'3×3 仓库，无需岗位。每座完工后食物上限与中央堆场可用空间 +30。',jobs:0},market:{label:'市集',cost:{wood:25,stone:5},w:3,d:3,desc:'3×3 市集，安排 1 名小贩。在岗时覆盖半径 8 格内居民，使其采集/生产效率 +5%；覆盖人数见总览。',jobs:1},tradingPost:{label:'贸易站',cost:{wood:35,stone:15},w:3,d:3,desc:'3×3 贸易站，安排 1 名商人。商队驻留时可按固定报价批量交换木、石、食物、皮革、衣物与工具；未建成时旅商仍按原规则到访。',jobs:1}};
// R10 住宅热负荷：heatBase 是“有人入住时整栋”的每秒柴耗（90s 冬季口径；木屋 0.036/s = 3.24/冬，
// 即旧口径 3 床×0.012），insulation 是保温系数。石基与木屋同体量，基础热负荷相同，差异只在
// insulation=0.6（约省 40%，候选数值未标定）。是否供暖只看入住状态，不再按床位数线性乘算。
buildingDefs.stoneHouse.heatBase=buildingDefs.house.heatBase;
buildingDefs.stoneHouse.desc=`人口上限 +3。石基保温，冬季柴耗约降 ${Math.round((1-buildingDefs.stoneHouse.insulation)*100)}%（候选数值，未标定）；无柴时仍会受冻，不免疫断柴。`;
// 住宅变体：石基住宅 type 仍是 house，变体是建筑自身持久字段 b.variant（兼容旧内存态 b.stone）。
function houseVariant(b){if(!b)return undefined;return b.variant||(b.stone===true?'stone':undefined)}
function residentialHeatSpec(b){
 if(!b)return null;
 const def=buildingDefs[b.type];
 if(!def||typeof def.heatBase!=='number')return null;
 let heatBase=def.heatBase,insulation=typeof def.insulation==='number'?def.insulation:1;
 if(houseVariant(b)==='stone'){
  const stone=buildingDefs.stoneHouse;
  if(stone){
   if(typeof stone.heatBase==='number')heatBase=stone.heatBase;
   if(typeof stone.insulation==='number')insulation=stone.insulation;
  }
 }
 return {heatBase,insulation};
}
// 由保温系数派生 UI 文案，避免“约降 40%”在定义/探针/面板各写一份。
function insulationText(b){
 const spec=residentialHeatSpec(b);
 if(!spec||spec.insulation>=1)return '';
 return `冬季柴耗约降 ${Math.round((1-spec.insulation)*100)}%`;
}
if(first30){
 buildingDefs.house.desc='提供 3 张床，夏末按名额和余粮入住。';
 buildingDefs.gather.desc='首夏起按活树采集，每季每树 1.5 粮，每屋最多 9 粮。';
}
let roleCaps={};
let resources={food:86,wood:28,woodReserve:0,stone:28,firewood:12,rawGrain:0},deliveries={food:0,wood:0,stone:0,firewood:0},builderTarget=2,seasonIndex=0,year=1,seasonTime=0,gameSpeed=1,mode='select',rotation=0,preview=null,selected=null,buildings=[],villagers=[],elapsed=0,raidTimer=150,raid=null,gameTime=0,popTimer=12,effects=[];
function meshOffset(type,rot=0){const def=buildingDefs[type],w=rot%2?def.d:def.w,d=rot%2?def.w:def.d;return [w%2?-.5:0,d%2?-.5:0]/* world-space offset: tiles are centred on half-integers, so an odd-sized footprint (hall/farm 3x3) ends up centred half a cell toward -x/-z of the integer placement point; shift the mesh by the same amount so walls line up with the tiles they occupy */}
// Shared geometry caches: every building/villager/road reuses the same BufferGeometry + material objects instead of allocating a new one per mesh (fewer GPU buffers, fewer shader state switches).
const _boxGeoCache=new Map(),_coneGeoCache=new Map(),_edgesGeoCache=new Map(),_siteGeoCache=new Map();
function boxGeo(w,h,d){const k=w+'|'+h+'|'+d;let g=_boxGeoCache.get(k);if(!g){g=new THREE.BoxGeometry(w,h,d);_boxGeoCache.set(k,g)}return g}
function coneGeo(r,h){const k=r+'|'+h;let g=_coneGeoCache.get(k);if(!g){g=new THREE.ConeGeometry(r,h,4);g.rotateY(Math.PI/4);_coneGeoCache.set(k,g)}return g}
function addRoadMesh(t){const m=new THREE.Mesh(boxGeo(.92,.035,.92),mats.road);m.position.set(t.wx,t.y+.025,t.wz);m.receiveShadow=true;world.add(m);t.roadMesh=m;return m}
const _plainConeCache=new Map();function plainConeGeo(r,h){const k='p'+r+'|'+h;let g=_plainConeCache.get(k);if(!g){g=new THREE.ConeGeometry(r,h,4);_plainConeCache.set(k,g)}return g}
// Wall, roof, door, eaves, rise, chimney side. Plot coordinates survive save/load.
const cottageStyles=[
 [0xf2dfb6,0xb95134,0x3f7468,1.43,.68,-1],
 [0xf0cf94,0xc98b42,0x815032,1.36,.78,1],
 [0xe7dfc5,0x728054,0x436875,1.49,.58,1],
 [0xe3d7bd,0x536e7a,0x904e34,1.48,.72,-1]
];
const cottagePaints=new Map();
function cottagePaint(color){
 if(!cottagePaints.has(color))cottagePaints.set(color,new THREE.MeshStandardMaterial({color,roughness:.95}));
 return cottagePaints.get(color);
}
// One shared, vertex-coloured mesh for all the small yard props.
let cottageYardGeo,cottageYardMat;
function cottageYard(){
 if(!cottageYardGeo){
  const unit=new THREE.BoxGeometry().toNonIndexed(),vertices=[],colors=[];
  const timber=0x99643e,linen=0xf1e3c3;
  function part(w,h,d,hex,x,y,z,tilt=0){
   const shape=unit.clone().scale(w,h,d).rotateZ(tilt).translate(x,y,z);
   vertices.push(...shape.attributes.position.array);
   const color=new THREE.Color(hex);
   for(let i=0;i<shape.attributes.position.count;i++)colors.push(color.r,color.g,color.b);
  }
  // Keep the entrance clear between the two low fence sections.
  for(const side of [-1,1]){
   for(const x of [.36,.91])part(.06,.29,.06,timber,side*x,.145,.94);
   for(const y of [.11,.22])part(.56,.045,.038,0xc28b54,side*.635,y,.94);
  }
  for(let i=0;i<3;i++)part(.42-i*.02,.065,.135,0xbcb19b,i%2?.027:-.017,.036,.58+i*.157);
  part(.54,.09,.45,0x75482d,-.625,.056,.648);
  for(const x of [-.78,-.62,-.46])for(const z of [.54,.737]){
   for(const side of [-1,1])part(.078,.138,.115,side<0?0x557e39:0x91b44f,x+side*.029,.151,z,-side*.48);
  }
  for(const x of [.34,.92])part(.043,.79,.043,timber,x,.395,.615);
  part(.6,.018,.018,0x68462c,.63,.728,.615);
  part(.204,.28,.038,linen,.49,.6,.615,-.04);
  part(.178,.202,.035,0x548ba0,.74,.64,.615,.05);
  part(.18,.038,.04,linen,.745,.573,.615,.05);
  cottageYardGeo=new THREE.BufferGeometry();
  cottageYardGeo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  cottageYardGeo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  cottageYardGeo.computeVertexNormals();
  cottageYardMat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1});
 }
 const yard=new THREE.Mesh(cottageYardGeo,cottageYardMat);
 yard.receiveShadow=true;yard.userData.stage='roof';return yard;
}
function makeBuilding(type,x,z,rot=0,progress=1,variant){const def=buildingDefs[type],g=new THREE.Group(),[ox,oz]=meshOffset(type,rot);g.position.set(x+ox,heightAt(x+ox,z+oz),z+oz);g.rotation.y=rot*Math.PI/2;g.userData={type,x,z,rot,progress,ox,oz,variant};const wood=mats.wood,roof=type==='hall'?mats.roofBlue:mats.roof;function box(w,h,d,mat,px,py,pz){let m=new THREE.Mesh(boxGeo(w,h,d),mat);m.position.set(px,py,pz);m.castShadow=true;m.receiveShadow=true;g.add(m);return m}function roofMesh(w,h,d,mat,px,py,pz){let geo=coneGeo(Math.max(w,d)*.76,h);let m=new THREE.Mesh(geo,mat);m.scale.z=d/w;m.position.set(px,py,pz);m.castShadow=true;m.userData.stage='roof';g.add(m)}
function roofPart(m){m.userData.stage='roof';return m}
// 双坡顶：山墙与墙身齐平，坡面沿同一斜率伸出挑檐。
function gable(w,d,y,rise,overhang,plaster=wood,tiles=roof,trim=mats.dark){
 const key=`gable:${w}:${d}:${rise}`;
 let geo=_boxGeoCache.get(key);
 if(!geo){
  const shape=new THREE.Shape();
  shape.moveTo(-w/2,0);shape.lineTo(w/2,0);shape.lineTo(0,rise);shape.closePath();
  geo=new THREE.ExtrudeGeometry(shape,{depth:d,bevelEnabled:false});
  _boxGeoCache.set(key,geo);
 }
 const wall=roofPart(new THREE.Mesh(geo,plaster));
 wall.position.set(0,y,-d/2);wall.castShadow=wall.receiveShadow=true;g.add(wall);
 const run=w/2+overhang,drop=rise*run/(w/2),depth=d+2*overhang;
 for(const side of[-1,1]){
  const slope=roofPart(box(Math.hypot(run,drop),.12,depth,tiles,side*run/2,y+rise-drop/2+.055,0));
  slope.rotation.z=-side*Math.atan2(drop,run);
  roofPart(box(.09,.12,depth,trim,side*(run-.04),y+rise-drop,0));
 }
 roofPart(box(.16,.14,depth+.04,trim,0,y+rise+.1,0));
 roofPart(box(w+.04,.11,d+.05,trim,0,y,0));
}
if(p2.meshes[type]){p2.meshes[type](g,{box,roofMesh,gable,roofPart,wood,roof,mats})}
else if(type==='farm'||type==='plot')makeBeds(g,box,type==='plot');
else if(type==='mill'){
 box(1.5,1.15,1.65,wood,-.14,.65,0);
 box(1.58,.22,1.72,mats.stone,-.14,.14,0);
 roofMesh(1.7,.8,1.8,roof,-.14,1.55,0);
 box(.34,.66,.06,mats.dark,-.14,.45,.85);
 box(.2,.2,.05,mats.gold,.42,.78,.85);
 /* 引水槽 + 水闸：木轮旁一条明确的水路 */
 box(.28,.045,1.95,mats.water,.94,.035,0);
 box(.07,.26,1.95,mats.wood,.80,.13,0);
 box(.07,.26,1.95,mats.wood,1.08,.13,0);
 box(.09,.7,.09,mats.wood,.80,.4,.95);box(.09,.7,.09,mats.wood,1.08,.4,.95);
 box(.42,.09,.14,mats.wood,.94,.74,.95);
 /* 水轮 + 轮轴 */
 box(.18,.18,.18,mats.stone,.76,.62,0);
 for(let i=0;i<8;i++){const wheelSpoke=box(.14,.1,1.05,mats.dark,.86,.62,0);wheelSpoke.rotation.x=i*Math.PI/8;wheelSpoke.userData.wheel=true;}
 /* 门前粉袋、原粮袋与磨盘 */
 box(.34,.32,.3,mats.flour,.35,.16,.78);
 box(.3,.24,.28,mats.sack,-.55,.15,.8);
 box(.38,.08,.38,mats.stone,.58,.07,.7);
}
else if(type==='granary'){
 /* 粮仓：高脚石墩 + 仓身 + 正面金色麦穗 + 粮袋 + 屋脊通风楼，不靠屋顶认 */
 for(const x of[-.68,.68])for(const z of[-.68,.68])box(.28,.42,.28,mats.stone,x,.21,z);
 box(1.6,1.0,1.6,wood,0,.92,0);
 for(const x of[-.76,.76])for(const z of[-.76,.76])box(.12,1.0,.12,mats.dark,x,.92,z);
 /* 正面仓门 */
 box(.38,.62,.06,mats.dark,0,.7,.83);
 /* 麦穗徽记：茎 + 穗粒 */
 for(const sx of[-.42,.42]){
  box(.06,.58,.05,mats.gold,sx,.76,.84);
  box(.2,.09,.06,mats.gold,sx,.8,.85);
  box(.17,.08,.06,mats.gold,sx,.94,.85);
  box(.17,.08,.06,mats.gold,sx,1.06,.85);
  box(.1,.1,.06,mats.gold,sx,1.2,.85);
 }
 /* 金色箍带 + 大坡顶 + 屋脊通风楼 */
 box(1.74,.12,1.74,mats.gold,0,1.46,0);
 gable(1.6,1.6,1.54,1.08,.15);
 roofPart(box(.54,.54,.54,wood,0,2.65,0));
 for(const y of[2.78,2.88])roofPart(box(.56,.055,.56,mats.dark,0,y,0));
 roofMesh(.65,.32,.65,roof,0,3.08,0);
 /* 侧面真梯子 */
 for(const lz of[-.14,.24])box(.05,1.45,.05,mats.wood,-.84,.74,lz);
 for(let i=0;i<5;i++)box(.04,.05,.42,mats.wood,-.86,.3+i*.24,.05);
 /* 门外粮袋堆 + 撒出的粮 */
 box(.36,.26,.28,mats.sack,.42,.13,.92);box(.3,.22,.24,mats.sack,.42,.38,.92);
 box(.28,.2,.24,mats.flour,-.4,.1,.93);box(.2,.07,.18,mats.pileFood,-.4,.25,.93);
}
else if(type==='watch'){
 /* 瞭望塔：四柱脚手架 + 斜撑 + 平台护栏 + 顶棚 + 梯子 + 火盆 + 旗，剪影就是塔 */
 for(const sx of[-.5,.5])for(const sz of[-.5,.5])box(.14,2.1,.14,wood,sx,1.05,sz);
 for(const sz of[-.5,.5])for(const sg of[-1,1]){const br=box(.1,1.5,.08,wood,0,1.02,sz);br.rotation.z=sg*.68;}
 for(const sx of[-.5,.5])for(const sg of[-1,1]){const br=box(.08,1.5,.1,wood,sx,1.02,0);br.rotation.x=sg*.68;}
 box(1.45,.16,1.45,wood,0,2.1,0);
 /* 护栏 */
 for(const sx of[-.65,.65])box(.07,.5,.07,wood,sx,2.4,.65);
 box(1.36,.07,.07,wood,0,2.6,.65);
 for(const sx of[-.65,.65])box(.07,.07,.07,wood,sx,2.56,.65);
 roofMesh(1.85,.85,1.85,roof,0,2.95,0);
 /* 正面的梯子 */
 for(const sx of[-.16,.16])box(.05,1.9,.06,wood,sx,1.0,.72);
 for(let i=0;i<5;i++)box(.32,.05,.05,wood,0,.4+i*.35,.76);
 /* 火盆 + 旗 */
 box(.3,.12,.3,mats.dark,.42,2.24,.42);box(.2,.12,.2,mats.fire,.42,2.35,.42);
 const wp=box(.05,.7,.05,mats.dark,0,3.45,0);wp.userData.stage='roof';
 const wf=box(.34,.22,.04,mats.gold,.19,3.65,0);wf.userData.stage='roof';
}
else if(type==='lumber'){
 box(1.86,.08,1.86,mats.soil,0,.05,0);
 /* 敞棚 + 横梁 */
 box(.14,1.08,.14,wood,-.6,.56,-.5);box(.14,1.08,.14,wood,.6,.56,-.5);
 box(1.5,.14,.1,wood,0,.5,-.78);
 const lshed=box(1.74,.1,1.25,roof,0,1.19,-.1);lshed.rotation.x=.34;lshed.userData.stage='roof';
 for(const sx of[-.6,.6])box(.1,1.0,.1,wood,sx,.52,.55);
 /* 整木垛：三层原木 */
 for(let i=0;i<3;i++)box(1.05,.16,.16,wood,-.38,.13,.25+i*.19);
 for(let i=0;i<2;i++)box(1.05,.16,.16,wood,-.38,.29,.345+i*.19);
 box(1.05,.16,.16,wood,-.38,.45,.44);
 /* 锯坑：暗槽 + 架上原木 + 大锯 */
 box(.7,.05,.9,mats.dark,.48,.03,.2);
 box(1.0,.18,.18,wood,.48,.22,.2);
 const lblad=box(.04,.5,.16,mats.stone,.48,.48,.42);lblad.rotation.z=.12;
 box(.14,.08,.22,mats.dark,.48,.7,.42);
 /* 新伐树桩与放倒的带枝原木 */
 box(.28,.36,.28,wood,.72,.18,-.5);box(.18,.06,.18,mats.pileFood,.72,.37,-.5);
 box(.9,.16,.16,wood,.1,.12,.74);
}
else if(type==='woodcutter'){
 box(1.7,.08,1.5,mats.soil,0,.05,0);
 /* 劈柴墩 + 大斧 + 木楔 */
 box(.42,.34,.42,wood,0,.24,.18);
 const wcaxe=box(.06,.55,.06,wood,.11,.6,.2);wcaxe.rotation.z=-.35;
 box(.26,.12,.12,mats.stone,.21,.82,.2);
 box(.07,.12,.07,mats.stone,.14,.44,.18);
 /* 劈好的柴垛两堆 */
 for(let i=0;i<3;i++)box(.95,.11,.14,wood,-.32,.14+i*.11,-.42);
 for(let i=0;i<2;i++)box(.5,.1,.12,wood,.45,.13+i*.1,-.36);
 /* 单坡柴棚 + 棚下新劈的柴 */
 box(.14,1.1,.14,wood,-.6,.55,.45);box(.14,1.1,.14,wood,.6,.55,.45);
 const wcs=box(1.55,.1,.95,roof,0,1.14,.45);wcs.rotation.x=.1;wcs.userData.stage='roof';
 box(.85,.12,.12,wood,0,.12,.48);box(.6,.1,.12,wood,0,.24,.48);
}
else if(type==='gather'){
 box(1.7,.08,1.5,mats.soil,0,.05,0);
 /* 草顶敞棚 */
 box(.13,1.05,.13,wood,-.55,.55,.3);box(.13,1.05,.13,wood,.55,.55,.3);box(.13,.6,.13,wood,0,.3,-.55);
 roofMesh(1.55,.7,1.2,mats.sack,0,1.25,.28);
 /* 晾晒架 + 挂篮 */
 box(.95,.08,.08,wood,0,1.05,-.62);
 box(.05,.62,.05,wood,-.45,.55,-.62);box(.05,.62,.05,wood,.45,.55,-.62);
 box(.22,.2,.18,mats.sack,0,.9,-.62);
 /* 浆果丛：四丛，红点更大更多 */
 for(let i=0;i<4;i++){
  const bx=-.62+i*.34;
  box(.3,.28,.3,mats.leaf,bx,.19,-.28);
  for(const d of[[-.06,.1],[.07,.08],[0,.18]])box(.11,.11,.11,mats.berry,bx+d[0],.33+d[1],-.28);
 }
 /* 两只满篮红浆果 */
 for(const bx of[-.42,.05]){
  box(.34,.22,.32,mats.sack,bx,.18,.5);
  for(let j=0;j<3;j++)box(.1,.1,.1,mats.berry,bx-.1+j*.1,.32,.46);
 }
 /* 晾着的香草束 */
 for(const hx of[-.2,.2])box(.08,.22,.08,mats.leaf,hx,.85,-.66);
}
else if(type==='hall'){/* 主据点：石台基 + 双层楼身 + 脊上金旗，轮廓全图唯一 */
 box(2.9,.16,2.7,mats.stone,0,.08,0);box(1.5,.08,.44,mats.stone,0,.06,1.4);
 box(2.5,1.06,2.3,wood,0,.69,0);box(2.62,.13,2.42,mats.gold,0,1.16,0);
 box(.78,.92,.1,mats.dark,0,.62,1.16);box(.08,.92,.12,mats.gold,0,.62,1.17);box(.95,.13,.16,mats.gold,0,1.24,1.17);
 for(const sx of[-.75,.75])box(.26,.24,.05,mats.gold,sx,.66,1.16);
 box(2.5,.72,2.3,wood,0,1.58,0);
 for(const x of[-1.2,1.2])for(const z of[-1.1,1.1])box(.14,1.78,.14,mats.dark,x,1.05,z);
 for(const x of[-.75,0,.75])box(.28,.31,.07,mats.gold,x,1.58,1.16);
 gable(2.5,2.3,1.94,1.12,.18);
 roofPart(box(.32,.99,.32,mats.stone,-.5,2.64,-.3));
 // 镂空钟楼，金钟悬在四柱之间。
 roofPart(box(.82,.58,.82,wood,0,2.98,0));
 roofPart(box(.94,.1,.94,mats.dark,0,3.29,0));
 for(const x of[-.34,.34])for(const z of[-.34,.34])roofPart(box(.1,.68,.1,mats.dark,x,3.65,z));
 roofPart(box(.29,.37,.29,mats.gold,0,3.79,0));
 roofPart(box(.44,.1,.44,mats.gold,0,3.58,0));
 roofMesh(1.04,.64,1.04,roof,0,4.28,0);
 roofPart(box(.06,.8,.06,mats.dark,0,4.8,0));
 roofPart(box(.56,.31,.05,mats.gold,.3,5,0));
 for(const sx of[-1.3,1.3]){box(.15,.66,.15,mats.stone,sx,.49,1.28);box(.19,.1,.19,mats.gold,sx,.85,1.28)}
}
else if(type==='house'||type==='stoneHouse'){
 const stone=variant==='stone'||type==='stoneHouse';
 const style=stone?3:((Math.floor(x/2)-Math.floor(z/2))%3+3)%3;
 const [wallColor,tileColor,doorColor,eaves,rise,side]=cottageStyles[style];
 const plaster=cottagePaint(wallColor),timber=cottagePaint(0x65402d),door=cottagePaint(doorColor);
 const base=stone?.34:.15,w=1.72,d=1.68;
 box(1.84,base,1.8,mats.stone,0,base/2,0);
 box(w,eaves-base,d,plaster,0,(eaves+base)/2,0);
 gable(w,d,eaves,rise,.14,plaster,cottagePaint(tileColor),timber);
 for(const s of [-1,1]){
  for(const end of [-1,1])box(.105,eaves-base,.105,timber,s*.834,(eaves+base)/2,end*.817);
  box(.085,eaves-base,.07,timber,s*.315,(eaves+base)/2,.86);
  box(.34,.43,.08,timber,s*.574,.83,.865);
  box(.255,.33,.04,mats.gold,s*.574,.83,.92);
  box(.4,.056,.15,wood,s*.574,.603,.905);
  const brace=box(.068,.91,.105,timber,s*.872,.83,0);
  if(style!==2)brace.rotation.x=s*.68;
 }
 box(.54,1,.1,timber,0,.65,.865);box(.438,.914,.06,door,0,.615,.938);
 box(.052,.052,.045,mats.gold,.145,.585,.982);
 box(.61,.16,.25,mats.stone,0,.08,1.02);
 if(style===1||style===3){
  for(const s of [-1,1]){
   const strut=roofPart(box(.075,.52,.06,timber,s*.28,eaves+.223,.87));
   strut.rotation.z=s*.8;
  }
 }else{
  roofPart(box(.32,.262,.075,timber,0,eaves+.214,.868));
  roofPart(box(.226,.177,.04,door,0,eaves+.214,.925));
 }
 const top=eaves+rise+.215;
 roofPart(box(.235,top-eaves,.29,stone?mats.stone:cottagePaint(0xa75b40),side*.47,(top+eaves)/2,-.37));
 roofPart(box(.32,.084,.39,timber,side*.47,top,-.37));
}
else {let w=1.75,d=1.7,h=1.55;const baseY=.16;box(w+.12,baseY,d+.12,mats.stone,0,baseY/2,0);box(w,h,d,wood,0,baseY+h/2,0);
 gable(w,d,baseY+h,1.26,.12);
 roofPart(box(.46,.48,.08,mats.dark,0,2.11,.87));
 roofPart(box(.3,.32,.06,mats.gold,0,2.11,.92));
 roofPart(box(.05,.34,.05,mats.dark,0,2.11,.96));
 /* 民居：加高到接近两层的小屋（石基 + 高墙 + 陡顶 + 高烟囱），深色角柱、门侧露梁（半木墙）、亮窗、石门阶与水桶 */
 box(.5,.98,.12,mats.dark,0,baseY+.49,d/2+.015);box(.62,.1,.14,mats.gold,0,baseY+1.03,d/2+.015);
 for(const sx of[-.82,.82])for(const sz of[-.78,.78])box(.12,h,.12,mats.dark,sx,baseY+h/2,sz);
 for(const sx of[-.33,.33])box(.09,1.02,.05,mats.dark,sx,baseY+.51,d/2+.02);
 for(const sx of[-.58,.58]){box(.34,.32,.05,mats.dark,sx,baseY+h*.6,d/2+.02);box(.25,.23,.05,mats.gold,sx,baseY+h*.6,d/2+.045);}
 box(.62,.08,.2,mats.stone,0,.04,d/2+.22);box(.5,.2,.18,mats.stone,0,baseY/2+.2,d/2+.2);
 /* 高出屋脊的石烟囱 + 烟囱帽 */
 box(.28,1.05,.28,mats.stone,-.5,2.5,-.32);const hcap=box(.36,.09,.36,mats.dark,-.5,3.06,-.32);hcap.userData.stage='roof';}
if(type==='house'||type==='stoneHouse'){
 // Recess the cottage, not the footprint or the construction scaffold.
 for(const part of g.children){
  part.position.z=part.position.z*.68-.295;
  part.scale.z*=.68;
  part.position.x*=.94;part.scale.x*=.94;
 }
 const yard=cottageYard();
 if((Math.floor(x/2)+Math.floor(z/2))%2)yard.scale.x=-1;
 g.add(yard);
}
// footprint outline / entrance marker (cached EdgesGeometry + shared line material)
const _ek=def.w+'|'+def.d;let _eg=_edgesGeoCache.get(_ek);if(!_eg){_eg=new THREE.EdgesGeometry(boxGeo(def.w,.025,def.d));_edgesGeoCache.set(_ek,_eg)}const outline=new THREE.LineSegments(_eg,mats.outline);outline.position.y=.035;g.add(outline);return g}
function cellAt(x,z){let gx=Math.floor(x+HALF),gz=Math.floor(z+HALF);return grid.find(t=>t.x===gx&&t.z===gz)}
function footprintCells(type,x,z,rot){const d=buildingDefs[type],w=rot%2?d.d:d.w,dep=rot%2?d.w:d.d;let arr=[];for(let ix=0;ix<w;ix++)for(let iz=0;iz<dep;iz++){let wx=Math.floor(x+HALF-w/2)+ix,wz=Math.floor(z+HALF-dep/2)+iz;arr.push(wx<0||wx>=SIZE?undefined:grid[wz*SIZE+wx])}return arr}
function placeBlockReason(type,x,z,rot){const cells=footprintCells(type,x,z,rot);if(!cells.length||cells.some(t=>!t))return '超出地图边界';if(cells.some(t=>t.type==='water'))return '不能建在水域上';if(cells.some(t=>t.build))return '与已有建筑或工地重叠';if(cells.some(t=>t.x===Math.floor(depotCenter.x+HALF)&&t.z===Math.floor(depotCenter.z+HALF)))return '这里被中央堆场占用';if(excavations.some(q=>cells.includes(q.t)))return '请等待采石完成';if(type==='mill'&&!cells.some(c=>grid.some(t=>t.type==='water'&&Math.abs(t.x-c.x)+Math.abs(t.z-c.z)===1)))return '水磨需要紧邻水域';if(type==='plot'&&cells.some(t=>t.road))return '道路上不能种植';if(type==='lumber'&&!cells.some(c=>grid.some(t=>t.type==='forest'&&Math.hypot(t.wx-c.wx,t.wz-c.wz)<2.8)))return '伐木场需要紧邻森林（2.8 格内有树）';if(type==='gather'&&grid.filter(t=>t.type==='forest'&&!t.build&&Math.hypot(t.wx-x,t.wz-z)<=4.5).length<3)return '采集小屋需要附近有至少 3 片森林';let heights=cells.map(c=>c.y);if(Math.max(...heights)-Math.min(...heights)>.42)return '地面坡度过大（高差超过 0.42）';if(p2.placeRules[type]&&!p2.placeRules[type](x,z,rot,cells))return type==='mine'?'需要靠近岩石或已清理的岩格':type==='stonePit'?'此处地下石料已耗尽':'选址不满足该建筑的条件';return ''}
function canPlace(type,x,z,rot){return !placeBlockReason(type,x,z,rot)}
function makeConstructionSite(type,x,z,rot){const def=buildingDefs[type],g=new THREE.Group(),[ox,oz]=meshOffset(type,rot);g.position.set(x+ox,heightAt(x+ox,z+oz)+.035,z+oz);g.rotation.y=rot*Math.PI/2;const w=def.w,d=def.d;const k=w+'|'+d;let c=_siteGeoCache.get(k);if(!c){const padGeo=new THREE.PlaneGeometry(w,d);const pts=[[-w/2,0,-d/2],[w/2,0,-d/2],[w/2,0,d/2],[-w/2,0,d/2],[-w/2,0,-d/2]].map(v=>new THREE.Vector3(...v));c={padGeo,lineGeo:new THREE.BufferGeometry().setFromPoints(pts),stakeGeo:new THREE.CylinderGeometry(.035,.045,.55,5)};_siteGeoCache.set(k,c)}const pad=new THREE.Mesh(c.padGeo,mats.sitePad);pad.rotation.x=-Math.PI/2;g.add(pad);g.add(new THREE.Line(c.lineGeo,mats.siteLine));for(const [sx,sz] of [[-1,-1],[1,-1],[1,1],[-1,1]]){const stake=new THREE.Mesh(c.stakeGeo,mats.wood);stake.position.set(sx*w*.46,.27,sz*d*.46);g.add(stake)}
 // The group already rotates the local footprint. Rails sit on its four edges.
 for(const sign of [-1,1]){
  const front=new THREE.Mesh(boxGeo(w,.13,.1),mats.wood);
  front.position.set(0,.43,sign*d/2);g.add(front);
  const side=new THREE.Mesh(boxGeo(.1,.13,d),mats.wood);
  side.position.set(sign*w/2,.43,0);g.add(side);
 }
 return g}
function remainingWood(b){return Math.max(0,(b.materialsRequired||0)-(b.materialsDelivered||0)-(b.materialsInTransit||0))}
function reservedWood(except=null){return buildings.reduce((n,b)=>n+(b!==except&&b.progress<1?remainingWood(b):0),0)}
// Preview, blueprint and placement all subtract wood promised to other sites.
function buildingShortage(cost){
 const needs=[];
 const wood=(cost.wood||0)-woodPolicy.available();
 if(wood>0)needs.push('可用木材还差 '+Math.ceil(wood));
 if(cost.stone>resources.stone)needs.push('石料还差 '+Math.ceil(cost.stone-resources.stone));
 if(cost.food>resources.food)needs.push('口粮还差 '+Math.ceil(cost.food-resources.food));
 return needs.join('，');
}
function placeBuilding(type,x,z,rot,free=false,batch=false){let def=buildingDefs[type];
 // R10-E：石基住宅是民居的保温变体（type 仍为 house，b.variant='stone'），
 // 这样床位/家庭/入住/拆除等所有按 type==='house' 的判定无需分叉；变体随建筑自身存档。
 const stoneVariant=type==='stoneHouse';
 const buildType=stoneVariant?'house':type;
 if(!canPlace(type,x,z,rot)){message('这里无法建造：'+placeBlockReason(type,x,z,rot)+'。');return false}
 // 学校放置拦截统一走 people 开关。
 if(type==='school'&&!(typeof p2!=='undefined'&&p2&&typeof p2.peopleEnabled==='function'&&p2.peopleEnabled())){message('学校是实验功能，当前默认关闭；可在控制台执行 p2.peopleEnable() 开启。');return false}
 const cost=def.cost||{};const shortage=!free&&buildingShortage(cost);if(shortage){message(shortage+'。');return false}if(!free){resources.stone-=(cost.stone||0);p2.food.consume(cost.food||0)}const cells=footprintCells(type,x,z,rot);const cellIds=new Set(cells.map(t=>t.z*SIZE+t.x));clearRegrowth(cellIds);const treeIds=treePositions.map((p,i)=>({p,i})).filter(o=>cellIds.has(o.p.cell)&&!removedForest.has(o.i)).map(o=>o.i);const rockTiles=cells.filter(t=>t.type==='rock');const obstacles=[...treeIds.map(i=>({kind:'tree',id:i,progress:0})),...rockTiles.map(t=>({kind:'rock',id:t.z*SIZE+t.x,t,progress:0}))];const requiredWood=def.cost.wood||0;let b={id:Date.now()+Math.random(),type:buildType,x,z,rot,progress:0,occupants:(buildType==='house'||buildType==='hall'||buildType==='dorm')?0:undefined,variant:stoneVariant?'stone':undefined,stage:'clearing',obstacles,obstacleIndex:0,clearProgress:0,mesh:makeBuilding(buildType,x,z,rot,0,stoneVariant?'stone':undefined),site:makeConstructionSite(buildType,x,z,rot),workers:[],deliveryWorkers:[],materialsRequired:requiredWood,materialsDelivered:0,materialsInTransit:0,active:true,priority:1,staffLimit:def.jobs||0};world.add(b.mesh);world.add(b.site);shadowDirty=true;buildings.push(b);
 cells.forEach(t=>t.build=b);if(batch)return true;clearDropFootprint();message(`${def.label}施工场已划定。劳动力将先清理占地内的树木和岩石，再配送材料并逐步建造。`);refreshHUD();return true}
function clearRegrowth(cellIds){
for(const id of stumps)if(cellIds.has(treePositions[id].cell))stumps.delete(id);
for(const id of saplings.keys())if(cellIds.has(treePositions[id].cell)){
 saplings.delete(id);removedForest.delete(id);removeTreeInstance(id);
}
}
