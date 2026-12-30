// Optional five-year scenario. Its state and save slot are independent of free play.
const first30=/(?:^|[?&])first30(?:=1)?(?:&|$)/.test(location.search||'');
const saveSlot=first30?'frosthold-first30-v1':'frosthold-three-save';
const depotCenter={x:1.8,z:1.8};
const fieldSurface={half:1.42,top:.14};
const buildingDefs={mill:{label:"水磨",cost:{wood:20,stone:8},w:2,d:2,desc:"邻水建造。安排一名磨工，将原粮加工为口粮。",jobs:1},granary:{label:'粮仓',cost:{wood:20},w:2,d:2,desc:'本仓可储存合计 120 原粮与口粮。搬运者会就近选择有空位的粮仓或中央堆场。',jobs:0},plot:{walkCost:1.6,label:'单格耕地',cost:{},w:1,d:1,desc:'四邻连片，每 5 格增设一岗。春季逐格播种，成熟后收割。',jobs:1},house:{label:'民居',cost:{wood:25},w:2,d:2,desc:'人口上限 +3，并吸引新居民入住',jobs:0},farm:{walkCost:1.6,label:'农田',cost:{},w:3,d:3,desc:'全田种植，行间可抄近路。先清障再整地，春播秋收',jobs:2},lumber:{label:'伐木场',cost:{wood:15},w:2,d:2,desc:'可采伐成树、补种树桩或轮伐',jobs:2},woodcutter:{label:'劈柴场',cost:{wood:15},w:2,d:2,desc:'把木材劈成木柴，冬季取暖用',jobs:1},gather:{label:'采集小屋',cost:{wood:10},w:2,d:2,desc:'在森林旁采集食物，不受季节影响',jobs:1},watch:{label:'哨塔',cost:{wood:35,stone:10},w:2,d:2,desc:'自动射击靠近聚落的狼群（无需守卫）',jobs:0},hall:{label:'议事厅',cost:{},w:3,d:3,desc:'聚落中心，可手磨原粮。',jobs:1},barn:{label:'仓库',cost:{wood:30,stone:10},w:3,d:3,desc:'3×3 仓库，无需岗位。每座完工后食物上限与中央堆场可用空间 +30。',jobs:0},market:{label:'市集',cost:{wood:25,stone:5},w:3,d:3,desc:'3×3 市集，安排 1 名小贩。在岗时覆盖半径 8 格内居民，使其采集/生产效率 +5%；覆盖人数见总览。',jobs:1},tradingPost:{label:'贸易站',cost:{wood:35,stone:15},w:3,d:3,desc:'3×3 贸易站，安排 1 名商人。商队驻留时可按固定报价批量交换木、石、食物、皮革、衣物与工具；未建成时旅商仍按原规则到访。',jobs:1}};
if(first30){
 buildingDefs.house.desc='提供 3 张床，夏末按名额和余粮入住。';
 buildingDefs.gather.desc='首夏起按活树采集，每季每树 1.5 粮，每屋最多 9 粮。';
}
let roleCaps={};
let resources={food:86,wood:28,woodReserve:0,stone:28,firewood:12,rawGrain:0},deliveries={food:0,wood:0,stone:0,firewood:0},seasonIndex=0,year=1,seasonTime=0,gameSpeed=1,mode='select',rotation=0,preview=null,selected=null,buildings=[],villagers=[],elapsed=0,raidTimer=150,raid=null,gameTime=0,popTimer=12,effects=[];
function meshOffset(type,rot=0){const def=buildingDefs[type],w=rot%2?def.d:def.w,d=rot%2?def.w:def.d;return [w%2?-.5:0,d%2?-.5:0]/* world-space offset: tiles are centred on half-integers, so an odd-sized footprint (hall/farm 3x3) ends up centred half a cell toward -x/-z of the integer placement point; shift the mesh by the same amount so walls line up with the tiles they occupy */}
// Shared geometry caches: every building/villager/road reuses the same BufferGeometry + material objects instead of allocating a new one per mesh (fewer GPU buffers, fewer shader state switches).
const _boxGeoCache=new Map(),_coneGeoCache=new Map(),_edgesGeoCache=new Map(),_siteGeoCache=new Map();
function boxGeo(w,h,d){const k=w+'|'+h+'|'+d;let g=_boxGeoCache.get(k);if(!g){g=new THREE.BoxGeometry(w,h,d);_boxGeoCache.set(k,g)}return g}
function coneGeo(r,h){const k=r+'|'+h;let g=_coneGeoCache.get(k);if(!g){g=new THREE.ConeGeometry(r,h,4);g.rotateY(Math.PI/4);_coneGeoCache.set(k,g)}return g}
function addRoadMesh(t){const m=new THREE.Mesh(boxGeo(.92,.035,.92),mats.road);m.position.set(t.wx,t.y+.025,t.wz);m.receiveShadow=true;world.add(m);return m}
const _plainConeCache=new Map();function plainConeGeo(r,h){const k='p'+r+'|'+h;let g=_plainConeCache.get(k);if(!g){g=new THREE.ConeGeometry(r,h,4);_plainConeCache.set(k,g)}return g}
function makeBuilding(type,x,z,rot=0,progress=1){const def=buildingDefs[type],g=new THREE.Group(),[ox,oz]=meshOffset(type,rot);g.position.set(x+ox,heightAt(x+ox,z+oz),z+oz);g.rotation.y=rot*Math.PI/2;g.userData={type,x,z,rot,progress,ox,oz};const wood=mats.wood,roof=type==='hall'?mats.roofBlue:mats.roof;function box(w,h,d,mat,px,py,pz){let m=new THREE.Mesh(boxGeo(w,h,d),mat);m.position.set(px,py,pz);m.castShadow=true;m.receiveShadow=true;g.add(m);return m}function roofMesh(w,h,d,mat,px,py,pz){let geo=coneGeo(Math.max(w,d)*.76,h);let m=new THREE.Mesh(geo,mat);m.scale.z=d/w;m.position.set(px,py,pz);m.castShadow=true;m.userData.stage='roof';g.add(m)}
if(p2.meshes[type]){p2.meshes[type](g,{box,roofMesh,wood,roof,mats})}
else if(type==='farm'||type==='plot')makeBeds(g,box,type==='plot');
else if(type==='mill'){
 box(1.5,1.15,1.65,wood,-.14,.65,0);
 box(1.58,.22,1.72,mats.stone,-.14,.14,0);
 roofMesh(1.7,.8,1.8,roof,-.14,1.55,0);
 box(.18,.18,.18,mats.stone,.76,.62,0);
 for(let i=0;i<8;i++){const wheelSpoke=box(.14,.1,1.05,mats.dark,.86,.62,0);wheelSpoke.rotation.x=i*Math.PI/8;wheelSpoke.userData.wheel=true;}
}
else if(type==='granary'){
 /* 粮仓：石墩架空 + 竖向板肋 + 前靠木梯，墙体就能认出「储粮」，不靠屋顶 */
 for(const x of[-.7,.7])for(const z of[-.7,.7])box(.26,.34,.26,mats.stone,x,.17,z);
 box(1.8,.9,1.8,wood,0,.79,0);
 for(const rx of[-.55,0,.55])box(.1,.9,.06,mats.dark,rx,.79,.9);
 box(1.9,.12,1.9,mats.gold,0,1.3,0);
 roofMesh(1.9,.6,1.9,roof,0,1.68,0);
 const lad=box(.44,.06,.72,mats.wood,0,.42,.92);lad.rotation.x=-.62;
 box(.34,.24,.34,mats.sack,.55,.2,1.02);box(.3,.2,.3,mats.sack,.55,.42,1.02);
}
else if(type==='watch'){box(1.25,2,1.25,wood,0,1,0);box(1.65,.18,1.65,mats.wood,0,2.05,0);roofMesh(1.9,.9,1.9,roof,0,2.55,0);box(.28,.8,.12,mats.dark,0,1.2,.64);/* 顶上一杆金旗：远距也能认出防御塔 */const wp=box(.05,.6,.05,mats.dark,0,3.2,0);wp.userData.stage='roof';const wf=box(.3,.2,.04,mats.gold,.17,3.35,0);wf.userData.stage='roof'}
else if(type==='lumber'){/* 伐木场：露天木料场——斜顶棚屋 + 三层整木垛 + 锯木架 + 新锯树桩，轮廓一眼区别于封闭民居 */box(1.86,.08,1.86,mats.soil,0,.05,0);box(.14,1.05,.14,wood,-.6,.55,-.5);box(.14,1.05,.14,wood,.6,.55,-.5);box(1.5,.55,.1,wood,0,.5,-.78);const shed=box(1.72,.1,1.25,roof,0,1.18,-.3);shed.rotation.x=.34;shed.userData.stage='roof';for(let i=0;i<3;i++)box(1,.16,.16,wood,-.42,.13,.3+i*.19);for(let i=0;i<2;i++)box(1,.16,.16,wood,-.42,.29,.395+i*.19);box(1,.16,.16,wood,-.42,.45,.49);box(.1,.44,.1,wood,.3,.22,.45);box(.1,.44,.1,wood,.7,.22,.45);box(.85,.16,.16,wood,.5,.55,.45);box(.28,.36,.28,wood,.72,.18,-.15);box(.18,.06,.18,mats.pileFood,.72,.37,-.15)}
else if(type==='woodcutter'){box(1.7,.08,1.5,mats.soil,0,.05,0);/* chopping block + axe（斧头加大、劈口塞楔，道具可读） */box(.42,.34,.42,wood,0,.24,.18);box(.06,.52,.06,wood,.11,.58,.2).rotation.z=-.35;box(.26,.12,.12,mats.stone,.21,.8,.2);box(.07,.12,.07,mats.stone,.14,.44,.18);/* stacked logs */for(let i=0;i<3;i++)box(.95,.11,.14,wood,-.32,.14+i*.11,-.42);/* split firewood pile */for(let i=0;i<2;i++)box(.5,.1,.12,wood,.45,.13+i*.1,-.36);/* small shed post + roof */box(.14,1.05,.14,wood,-.6,.55,.45);box(.14,1.05,.14,wood,.6,.55,.45);box(1.5,.1,.85,roof,0,1.1,.45)}
else if(type==='gather'){box(1.7,.08,1.5,mats.soil,0,.05,0);/* thatched lean-to shelter */box(.13,1.05,.13,wood,-.55,.55,.3);box(.13,1.05,.13,wood,.55,.55,.3);box(.13,.6,.13,wood,0,.3,-.55);roofMesh(1.55,.7,1.2,mats.sack,0,1.25,.28);/* drying rack with hanging basket */box(.95,.08,.08,wood,0,1.05,-.62);box(.05,.62,.05,wood,-.45,.55,-.62);box(.05,.62,.05,wood,.45,.55,-.62);box(.22,.2,.18,mats.sack,0,.9,-.62);/* berry bushes + 红浆果点，近看也读得出「采果」 */for(let i=0;i<3;i++){box(.3,.26,.3,mats.leaf,-.55+i*.3,.18,-.28);box(.1,.1,.1,mats.berry,-.55+i*.3,.34,-.28);}box(.1,.1,.1,mats.berry,-.4,.3,.22);/* gathered berry baskets */box(.32,.22,.32,mats.sack,-.38,.18,.45);box(.32,.22,.32,mats.sack,-.02,.18,.45);box(.08,.08,.08,mats.berry,-.2,.3,.45)}
else if(type==='hall'){/* 主据点：石台基 + 双层楼身 + 脊上金旗，轮廓全图唯一 */
 box(2.9,.16,2.7,mats.stone,0,.08,0);box(1.5,.08,.44,mats.stone,0,.06,1.4);
 box(2.5,1.06,2.3,wood,0,.69,0);box(2.62,.13,2.42,mats.gold,0,1.16,0);
 box(.78,.92,.1,mats.dark,0,.62,1.16);box(.08,.92,.12,mats.gold,0,.62,1.17);box(.95,.13,.16,mats.gold,0,1.24,1.17);
 for(const sx of[-.75,.75])box(.26,.24,.05,mats.gold,sx,.66,1.16);
 box(1.62,.78,1.5,wood,0,1.61,0);
 for(const sx of[-.45,.45])box(.24,.22,.05,mats.gold,sx,1.82,.76);
 roofMesh(1.95,.9,1.8,roof,0,2.45,0);
 box(.32,1.15,.32,mats.stone,-.5,2.5,-.3);
 const hp=box(.06,.95,.06,mats.dark,0,3.15,0);hp.userData.stage='roof';const hf=box(.46,.28,.05,mats.gold,.26,3.4,0);hf.userData.stage='roof';
 for(const sx of[-1.3,1.3]){box(.15,.66,.15,mats.stone,sx,.49,1.28);box(.19,.1,.19,mats.gold,sx,.85,1.28)}
}
else {let w=1.75,d=1.7,h=1.15;box(w,h,d,wood,0,h/2,0);box(w+.15,.16,d+.15,mats.gold,0,h*.72,0);roofMesh(w+.25,.95,d+.25,roof,0,h+.4,0);box(.42,.8,.12,mats.dark,0,.4,d/2+.015);
 /* 民居：深色角柱 + 门侧露梁（半木墙）+ 亮窗 + 石阶 + 水桶，认「住人」看墙不看房顶 */
 for(const sx of[-.82,.82])for(const sz of[-.78,.78])box(.12,.98,.12,mats.dark,sx,.49,sz);
 for(const sx of[-.33,.33])box(.09,.86,.05,mats.dark,sx,.5,.86);
 for(const sx of[-.58,.58])box(.26,.24,.05,mats.gold,sx,.66,.86);
 box(.5,.07,.18,mats.stone,0,.04,.95);box(.22,.3,.22,mats.hood,-.74,.15,.4);
 box(.25,.8,.25,mats.stone,-.48,1.65,-.35);}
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
function placeBuilding(type,x,z,rot,free=false,batch=false){let def=buildingDefs[type];if(!canPlace(type,x,z,rot)){message('这里无法建造：'+placeBlockReason(type,x,z,rot)+'。');return false}
 // 学校放置拦截统一走 people 开关。
 if(type==='school'&&!(typeof p2!=='undefined'&&p2&&typeof p2.peopleEnabled==='function'&&p2.peopleEnabled())){message('学校是实验功能，当前默认关闭；可在控制台执行 p2.peopleEnable() 开启。');return false}
 const cost=def.cost||{};const shortage=!free&&buildingShortage(cost);if(shortage){message(shortage+'。');return false}if(!free){resources.stone-=(cost.stone||0);p2.food.consume(cost.food||0)}const cells=footprintCells(type,x,z,rot);const cellIds=new Set(cells.map(t=>t.z*SIZE+t.x));clearRegrowth(cellIds);const treeIds=treePositions.map((p,i)=>({p,i})).filter(o=>cellIds.has(o.p.cell)&&!removedForest.has(o.i)).map(o=>o.i);const rockTiles=cells.filter(t=>t.type==='rock');const obstacles=[...treeIds.map(i=>({kind:'tree',id:i,progress:0})),...rockTiles.map(t=>({kind:'rock',id:t.z*SIZE+t.x,t,progress:0}))];const requiredWood=def.cost.wood||0;let b={id:Date.now()+Math.random(),type,x,z,rot,progress:0,occupants:(type==='house'||type==='hall'||type==='dorm')?0:undefined,stage:'clearing',obstacles,obstacleIndex:0,clearProgress:0,mesh:makeBuilding(type,x,z,rot,0),site:makeConstructionSite(type,x,z,rot),workers:[],deliveryWorkers:[],materialsRequired:requiredWood,materialsDelivered:0,materialsInTransit:0,active:true,priority:1,staffLimit:def.jobs||0};world.add(b.mesh);world.add(b.site);shadowDirty=true;buildings.push(b);cells.forEach(t=>t.build=b);if(batch)return true;clearDropFootprint();message(`${def.label}施工场已划定。劳动力将先清理占地内的树木和岩石，再配送材料并逐步建造。`);refreshHUD();return true}
function clearRegrowth(cellIds){
for(const id of stumps)if(cellIds.has(treePositions[id].cell))stumps.delete(id);
for(const id of saplings.keys())if(cellIds.has(treePositions[id].cell)){
 saplings.delete(id);removedForest.delete(id);removeTreeInstance(id);
}
}
