// All villagers share one set of geometries/materials; only the group transform and limb pivots are per-instance.
const _vGeo={};function villagerGeos(){if(_vGeo.ready)return _vGeo;_vGeo.ready=true;_vGeo.body=new THREE.CapsuleGeometry(.18,.38,4,7);_vGeo.head=new THREE.SphereGeometry(.145,10,8);_vGeo.hood=new THREE.SphereGeometry(.153,8,6,0,Math.PI*2,0,Math.PI*.55);_vGeo.pack=new THREE.BoxGeometry(.24,.28,.17);_vGeo.leg=new THREE.CapsuleGeometry(.055,.38*.48,3,5);_vGeo.arm=new THREE.CapsuleGeometry(.055,.34*.48,3,5);_vGeo.handle=new THREE.CylinderGeometry(.025,.03,.48,5);_vGeo.blade=new THREE.BoxGeometry(.2,.11,.035);_vGeo.log=new THREE.CylinderGeometry(.07,.07,.48,6);_vGeo.sack=new THREE.SphereGeometry(.17,7,6);_vGeo.stone=new THREE.DodecahedronGeometry(.15,0);return _vGeo}
function makeVillager(i){
 const G=villagerGeos(),g=new THREE.Group();
 const body=new THREE.Mesh(G.body,mats.tunic[i%5]);body.position.y=.62;body.castShadow=true;g.add(body);
 const head=new THREE.Mesh(G.head,mats.skin);head.position.y=.99;head.castShadow=true;g.add(head);
 const hood=new THREE.Mesh(G.hood,mats.hood);hood.position.y=1.04;hood.castShadow=true;g.add(hood);
 const pack=new THREE.Mesh(G.pack,mats.wood);pack.position.set(0,.64,-.18);g.add(pack);
 function limb(px,py,pz,len,geo){const pivot=new THREE.Group();pivot.position.set(px,py,pz);const mesh=new THREE.Mesh(geo,mats.limb);mesh.position.y=-len*.43;mesh.castShadow=true;pivot.add(mesh);g.add(pivot);return pivot}
 const legL=limb(-.095,.43,0,.38,G.leg),legR=limb(.095,.43,0,.38,G.leg),armL=limb(-.235,.78,0,.34,G.arm),armR=limb(.235,.78,0,.34,G.arm);
 const tool=new THREE.Group();const handle=new THREE.Mesh(G.handle,mats.wood);handle.rotation.z=-.45;tool.add(handle);const blade=new THREE.Mesh(G.blade,mats.stone);blade.position.set(.12,.18,0);blade.rotation.z=-.5;tool.add(blade);tool.position.set(.28,-.2,.02);armR.add(tool);
 const cargo=new THREE.Group();const log=new THREE.Mesh(G.log,mats.wood);log.rotation.z=Math.PI/2;log.position.y=.86;cargo.add(log);const sack=new THREE.Mesh(G.sack,mats.sack);sack.position.y=.86;cargo.add(sack);const stoneCargo=new THREE.Mesh(G.stone,mats.stone);stoneCargo.position.set(0,.86,.12);cargo.add(stoneCargo);cargo.visible=false;g.add(cargo);
 g.position.set(0,heightAt(0,0),0);world.add(g);
 return {mesh:g,body,head,legL,legR,armL,armR,tool,cargo,x:0,z:0,tx:0,tz:0,state:'idle',job:null,phase:rnd()*6.28,carry:0,wait:rnd()*3,homeX:0,homeZ:0}
}
// Spawn / idle spots: walkable tiles around the central stockpile, never inside a building footprint.
let _homeSpotsCache=null,_homeSpotsKey='',_spotsVersion=0;function getHomeSpots(){const key=_spotsVersion+':'+buildings.length+':'+buildings.reduce((n,b)=>n+(b.progress<1?1:0),0)+':'+clearedRock.size;if(_homeSpotsCache&&key===_homeSpotsKey)return _homeSpotsCache;const out=[],cx=Math.floor(1.8+HALF),cz=Math.floor(1.8+HALF);for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){const x=cx+dx,z=cz+dz;if(x<0||z<0||x>=SIZE||z>=SIZE)continue;const t=grid[z*SIZE+x];if(t&&t.type!=='water'&&t.type!=='rock'&&!t.build&&Math.hypot(t.wx-1.8,t.wz-1.8)>.9)out.push({x:t.wx,z:t.wz})}out.sort((a,b)=>Math.hypot(a.x-1.8,a.z-1.8)-Math.hypot(b.x-1.8,b.z-1.8));_homeSpotsCache=out;_homeSpotsKey=key;return out}
let homeSpotCursor=0;
function spawnVillager(){const spots=getHomeSpots().filter(s=>{const t=grid[Math.floor(s.z+HALF)*SIZE+Math.floor(s.x+HALF)];return t&&!t.build});const spot=spots.length?spots[homeSpotCursor++%spots.length]:{x:1.5,z:1.5};const v=makeVillager(villagers.length);v.x=spot.x;v.z=spot.z;v.homeX=spot.x;v.homeZ=spot.z;v.tx=spot.x;v.tz=spot.z;v.mesh.position.set(v.x,heightAt(v.x,v.z),v.z);villagers.push(v);return v}
