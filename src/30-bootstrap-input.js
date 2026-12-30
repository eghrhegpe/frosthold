// Starter buildings placed in the central clearing.
function seedBuild(type,x,z){let b={id:Math.random(),type,x,z,rot:0,progress:1,mesh:makeBuilding(type,x,z,0,1),workers:[],deliveryWorkers:[],materialsRequired:0,materialsDelivered:0,materialsInTransit:0,active:true,priority:1,staffLimit:buildingDefs[type].jobs||0};world.add(b.mesh);buildings.push(b);footprintCells(type,x,z,0).forEach(t=>{if(t)t.build=b})}
// Clear the central starter area of decorative trees visually by leaving forest edge outside the plaza.
seedBuild('hall',0,0);
for(let z=1;z<=3;z++)for(let x=-4;x<=-2;x++)seedBuild('plot',x,z);
rebuildPlots();
seedBuild('lumber',3,-2);
// Villagers are created after the starter buildings so their spawn spots can avoid footprints.
for(let i=0;i<5;i++)spawnVillager();
function makePreview(){if(preview)scene.remove(preview);preview=makeBuilding(mode,0,0,rotation,1);preview.traverse(o=>{if(o.isMesh){o.material=o.material.clone();o.material.transparent=true;o.material.opacity=.48;o.material.depthWrite=false}});scene.add(preview)}
let statusTimer;
function message(s){const el=$('status');el.textContent=s;el.classList.add('recent');clearTimeout(statusTimer);statusTimer=setTimeout(()=>el.classList.remove('recent'),3200);}
function setMode(m){cancelPlots();clearPlacement();mode=m;document.body.dataset.buildMode=m;$('siteInfo').hidePopover?.();selected=null;$('inspect').style.display='none';document.querySelectorAll('[data-build]').forEach(b=>b.classList.toggle('active',b.dataset.build===m));if(buildingDefs[m]){makePreview();preview.visible=false;}else if(preview){scene.remove(preview);preview=null}
 message(buildingDefs[m]?.label||({road:'道路',quarry:'采石',select:''})[m]);
}

function pointerWorld(ev){const r=renderer.domElement.getBoundingClientRect();pointer.x=(ev.clientX-r.left)/r.width*2-1;pointer.y=-(ev.clientY-r.top)/r.height*2+1;raycaster.setFromCamera(pointer,camera);return raycaster.ray.intersectPlane(groundPlane,hitPoint)?hitPoint.clone():null}
const plotHint='单格耕地：左键拖出矩形，松开铺设绿格，跳过红格。Esc 取消。';
let plotDrag=null,plotOverlay=null;
function plotRectangle(a,b){
 const cells=[];
 for(let z=Math.max(1-HALF,Math.min(a.z,b.z));z<=Math.min(HALF,Math.max(a.z,b.z));z++)
  for(let x=Math.max(1-HALF,Math.min(a.x,b.x));x<=Math.min(HALF,Math.max(a.x,b.x));x++)
   cells.push({x,z,ok:canPlace('plot',x,z,rotation)});
 return cells;
}
function plantRectangle(a,b,limit=Infinity){
 const cells=plotRectangle(a,b);
 let count=0;
 for(const t of cells)if(count<limit&&t.ok&&placeBuilding('plot',t.x,t.z,rotation,false,true))count++;
 if(count){clearDropFootprint();refreshHUD()}
 message('已划定 '+count+' 格耕地，跳过 '+(cells.length-count)+' 格。');
 return count;
}
function dragTile(ev){
 const p=pointerWorld(ev);
 return p&&{x:Math.floor(p.x)+1,z:Math.floor(p.z)+1};
}
function showRectangle(end){
 if(!end||end.x===plotDrag.end?.x&&end.z===plotDrag.end?.z)return;
 plotDrag.end=end;
 if(!plotOverlay){
  plotOverlay=new THREE.InstancedMesh(boxGeo(.92,.04,.92),new THREE.MeshBasicMaterial({transparent:true,opacity:.63,depthWrite:false}),SIZE*SIZE);
  plotOverlay.frustumCulled=false;
  scene.add(plotOverlay);
 }
 const cells=plotRectangle(plotDrag.start,end),matrix=new THREE.Matrix4(),color=new THREE.Color();
 let valid=0;
 cells.forEach(({x,z,ok},i)=>{
  if(ok)valid++;
  plotOverlay.setMatrixAt(i,matrix.makeTranslation(x-.5,heightAt(x-.5,z-.5)+.2,z-.5));
  plotOverlay.setColorAt(i,color.set(ok?0x72ef89:0xff5353));
 });
 plotOverlay.count=cells.length;
 plotOverlay.instanceMatrix.needsUpdate=true;
 if(plotOverlay.instanceColor)plotOverlay.instanceColor.needsUpdate=true;
 plotOverlay.visible=true;
 const outlook=plotOutlook(cells);
 plotDrag.outlook=outlook;
 message('可建 '+valid+' 格，跳过 '+(cells.length-valid)+' 格。'+(valid?plotOutlookText(outlook)+'。':'')+'松开确认，Esc 取消。');
}
function cancelPlots(){
 if(!plotDrag)return;
 plotDrag=null;
 plotOverlay.visible=false;
 if(preview)preview.visible=false;
 message(plotHint);
}
const plotCanvas=renderer.domElement;
// Capture the planting gesture before OrbitControls starts rotating.
plotCanvas.addEventListener('pointerdown',ev=>{
 if(mode!=='plot'||mobileHUD.matches||ev.pointerType==='touch'||ev.button!==0||!ev.isPrimary)return;
 ev.stopImmediatePropagation();
 const start=dragTile(ev);
 if(!start)return;
 pressStart=null;
 plotCanvas.setPointerCapture(ev.pointerId);
 plotDrag={id:ev.pointerId,start};
 preview.visible=false;
 showRectangle(start);
},true);
plotCanvas.addEventListener('pointermove',ev=>{
 if(plotDrag?.id==null)return;
 ev.stopImmediatePropagation();
 if(ev.pointerId===plotDrag.id)showRectangle(dragTile(ev));
},true);
plotCanvas.addEventListener('pointerup',ev=>{
 if(mode!=='plot'&&!plotDrag)return;
 if(ev.pointerId===plotDrag?.id){
  const {start}=plotDrag,end=dragTile(ev);
  cancelPlots();
  if(end&&document.elementFromPoint(ev.clientX,ev.clientY)===plotCanvas)plantRectangle(start,end);
 }
},true);
for(const name of ['pointercancel','lostpointercapture'])plotCanvas.addEventListener(name,ev=>{
 if(ev.pointerId===plotDrag?.id)cancelPlots();
});
window.addEventListener('blur',cancelPlots);
window.addEventListener('keydown',ev=>{if(ev.key==='Escape'){if(mode!=='select')exitPlacement()}});
const mobileHUD=matchMedia('(max-width: 600px), (pointer: coarse) and (max-width: 1024px)');
let pressStart=null,pendingPlacement=null;
const mapPointers=new Set();
function exitPlacement(){
 setMode('select');
 if(activePage==='build')renderPage();
}
plotCanvas.addEventListener('contextmenu',ev=>{
 if(mode==='select')return;
 ev.preventDefault();exitPlacement();
});
const rangeOverlay=new THREE.Group();
const rangeStyle={transparent:true,depthTest:false,depthWrite:false};
const boundary=new THREE.LineLoop(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({...rangeStyle,color:0xffdb88}));
const markers=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({...rangeStyle,color:0xffef99,size:6,sizeAttenuation:false}));
rangeOverlay.add(boundary,markers);
rangeOverlay.visible=false;
rangeOverlay.renderOrder=20;
scene.add(rangeOverlay);
function showWorkRange(x,z){
 const mine=mode==='mine',lumber=mode==='lumber';
 const radius=mine?P2_MINE_ROCK_RADIUS:lumber?4.8:['gather','hunter'].includes(mode)?4.5:0;
 if(!radius)return '';
 const footprint=new Set(footprintCells(mode,x,z,rotation).filter(Boolean));
 const points=[];
 function add(px,pz,t){
  if(!t||t.build||footprint.has(t))return;
  const d=Math.hypot(px-x,pz-z);
  if(lumber?d<radius:d<=radius)points.push(new THREE.Vector3(px,heightAt(px,pz)+.2,pz));
 }
 if(mine)grid.forEach(t=>{if(t.type==='rock')add(t.wx,t.wz,t)});
 else treePositions.forEach((p,i)=>{
  if(!removedForest.has(i)&&!(lumber&&lesson&&lessonProtected(i)))add(p.x,p.z,grid[p.cell]);
 });
 boundary.geometry.setFromPoints(Array.from({length:96},(_,i)=>{
  const a=i*Math.PI/48,px=x+radius*Math.cos(a),pz=z+radius*Math.sin(a);
  return new THREE.Vector3(px,heightAt(px,pz)+.08,pz);
 }));
 boundary.geometry.computeBoundingSphere();
 const geometry=markers.geometry;
 if(!geometry.attributes.position)geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(3*Math.max(grid.length,treePositions.length)),3));
 points.forEach((p,i)=>geometry.attributes.position.setXYZ(i,p.x,p.y,p.z));
 geometry.attributes.position.needsUpdate=true;
 geometry.setDrawRange(0,points.length);
 markers.frustumCulled=false;
 rangeOverlay.visible=true;
 return `${mine?'🪨':'🌲'} ${points.length} · 半径 ${radius} 格`;
}
function clearPlacement(){
 rangeOverlay.visible=false;
 if(first30)lessonMark(null);
 delete document.body.dataset.stagedPlacement;
 pendingPlacement=null;
 $('mobileConfirm').disabled=true;
 if(preview)preview.visible=false;
}
function updatePreview(p){
 const x=Math.round(p.x),z=Math.round(p.z),[ox,oz]=meshOffset(mode,rotation);
 preview.visible=true;
 preview.position.set(x+ox,heightAt(x+ox,z+oz)+.02,z+oz);
 preview.rotation.y=rotation*Math.PI/2;
 const cost=buildingDefs[mode].cost||{};
 const why=placeBlockReason(mode,x,z,rotation)||buildingShortage(cost);
 preview.traverse(o=>{if(o.isMesh&&o.material.color)o.material.color.set(why?0xff7777:0x8dff9a)});
 const range=showWorkRange(x,z);
 message([range,why].filter(Boolean).join(' · ')||buildingDefs[mode].label);
 return why;
}
function stagePlacement(p){
 document.body.dataset.stagedPlacement="1";
 if(mode==='plot'){
  const end={x:Math.floor(p.x)+1,z:Math.floor(p.z)+1};
  if(!pendingPlacement||pendingPlacement.complete){cancelPlots();plotDrag={start:end};}
  const complete=!!pendingPlacement&&!pendingPlacement.complete;
  showRectangle(end);
  const f=plotDrag.outlook,valid=f.added;
  pendingPlacement={end,complete};
  $('mobileConfirm').disabled=!valid;
  message('可建 '+valid+' 格'+(complete?'。':' · 再点另一角。')+(valid?plotOutlookText(f):'请避开红格。'));
  return;
 }
 pendingPlacement={p};
 const t=cellAt(p.x,p.z);
 const why=preview?updatePreview(p):mode==='road'
  ?(!t||t.type==='water'||t.build||t.road||resources.wood<2?'这里不能铺路或木材不足。':'')
  :(!t||t.build||t.type!=='rock'||excavations.some(q=>q.key===t.z*SIZE+t.x)?'请选择尚未开凿且未被占用的岩石。':'');
 $('mobileConfirm').disabled=!!why;
 if(first30&&mode==='mill'){message(lessonRoutePreview(p,why));return}
 if(preview)return;
 message(why||`${buildingDefs[mode]?.label||(mode==='road'?'道路 · 2 木材':'采石')}：已选址，等待确认。`);
}
plotCanvas.addEventListener('pointerdown',ev=>{
 mapPointers.add(ev.pointerId);
 pressStart=mapPointers.size===1&&ev.isPrimary&&ev.button===0?{id:ev.pointerId,x:ev.clientX,y:ev.clientY}:null;
});
plotCanvas.addEventListener('pointermove',ev=>{
 if(pressStart?.id===ev.pointerId&&Math.hypot(ev.clientX-pressStart.x,ev.clientY-pressStart.y)>9)pressStart=null;
 if(mobileHUD.matches||ev.pointerType==='touch'||mode==='plot'||!preview)return;
 const p=pointerWorld(ev);
 if(!p){clearPlacement();return}
 const why=updatePreview(p);
 if(first30&&mode==='mill')message(lessonRoutePreview(p,why));

});
window.addEventListener('pointerup',ev=>{
 mapPointers.delete(ev.pointerId);
 if(pressStart?.id!==ev.pointerId)return;
 const start=pressStart;pressStart=null;
 if(Math.hypot(ev.clientX-start.x,ev.clientY-start.y)>9||document.elementFromPoint(ev.clientX,ev.clientY)!==plotCanvas)return;
 const p=pointerWorld(ev);if(!p)return;
 if((mobileHUD.matches||ev.pointerType==='touch')&&mode!=='select')stagePlacement(p);
 else if(mode!=='plot'){
  const placed=applyMapPoint(p);
  if(placed)clearPlacement();
  if(first30&&mode==='mill'&&placed)lessonMark(null);
 }
});
window.addEventListener('pointercancel',ev=>{mapPointers.delete(ev.pointerId);if(pressStart?.id===ev.pointerId)pressStart=null;});
window.addEventListener('blur',()=>{mapPointers.clear();pressStart=null;if(pendingPlacement)setMode('select');});
$('mobileCancel').onclick=exitPlacement;
$('mobileRotate').onclick=()=>{rotation=(rotation+1)%4;if(pendingPlacement?.p)stagePlacement(pendingPlacement.p);};
$('mobileConfirm').onclick=()=>{
 if(!pendingPlacement)return;
 if(mode==='plot'){if(plotDrag)plantRectangle(plotDrag.start,pendingPlacement.end);}
 else if(applyMapPoint(pendingPlacement.p)===false)return;
 cancelPlots();clearPlacement();
};
mobileHUD.addEventListener('change',()=>{if(!selected)setMode('select')});
function applyMapPoint(p){let x=mode==='plot'?Math.floor(p.x)+1:Math.round(p.x),z=mode==='plot'?Math.floor(p.z)+1:Math.round(p.z);if(buildingDefs[mode])return placeBuilding(mode,x,z,rotation);let t=cellAt(p.x,p.z);if(!t)return;if(mode==='road'){if(t.type!=='water'&&!t.build&&!t.road&&resources.wood>=2){resources.wood-=2;t.road=true;addRoadMesh(t);shadowDirty=true;message('道路已铺设，经过它的村民移动速度提高 35%。');refreshHUD()}else message('这里不能铺路或木材不足。');return}if(mode==='quarry'){if(t.build){message('这里已被建筑占用，无法开凿。');return}if(t.type!=='rock'){message('请点击岩石露头（灰色碎石地块）。');return}const key=t.z*SIZE+t.x;if(excavations.some(q=>q.key===key)){message('这里已经在开凿中了。');return}excavations.push({key,t,progress:0,workTime:0,worker:null,stone:5});message('已安排空闲居民开凿岩石，完工后运回 5 石料。');refreshHUD();return}const found=t.build;if(found)inspect(found);else{$('inspect').style.display='none';selected=null}}
function siteStatus(b){
 if(b.progress<1){
  const stage=b.stage==='clearing'?'清障 '+(b.obstacleIndex||0)+'/'+(b.obstacles?.length||0):'木材 '+Math.floor(b.materialsDelivered||0)+'/'+(b.materialsRequired||0);
  return stage+' · 施工 '+Math.floor(b.progress*100)+'%';
 }
 return '在岗 '+groupWorkers(b).filter(onProduction).length+'/'+(b.staffLimit??maxJobs(b))+(b.region?' · '+b.region.length+' 格':'');
}
for(const id of ['siteToggle','sitePriority']){
 $(id).onclick=()=>{
  const b=selected?.region?.[0]??selected;
  if(!b||b.removed)return;
  if(id==='siteToggle'){
   if(b.type==='house'&&b.progress>=1&&b.active!==false&&popCap()-3<villagers.length)return;
   b.active=b.active===false;
  }
  else b.priority=(b.priority||1)%3+1;
  sharePlan(b);
  refreshSiteStaff();save();
 };
}
for(const [id,delta] of [['siteMinus',-1],['sitePlus',1],['siteAuto',0]]){
 $(id).onclick=()=>{
  const b=selected?.region?.[0]??selected;
  if(!b)return;
  if(delta)adjustStaff(b,delta);else setFieldAuto(b);
  refreshSiteStaff();save();
 };
}
function inspect(b){closePage();$('siteInfo').hidePopover?.();selected=b;refreshHUD();$('inspect').style.display='block';$('inspectTitle').textContent=b.region?'田区 · '+b.region.length+' 格':buildingDefs[b.type].label}
$('closeInspect').onclick=()=>{ $('siteInfo').hidePopover?.();selected=null;$('inspect').style.display='none' };$('rotateInspect').onclick=()=>{if(!selected)return;const b=selected,newRot=(b.rot+1)%4,cells=footprintCells(b.type,b.x,b.z,newRot);if(cells.some(t=>!t||t.type==='water'||(t.build&&t.build!==b))||Math.max(...cells.map(t=>t.y))-Math.min(...cells.map(t=>t.y))>.42){message('无法旋转：新朝向会占用其他地块、进入水域或坡度过大。');return}grid.forEach(t=>{if(t.build===b)t.build=null});b.rot=newRot;cells.forEach(t=>{t.build=b});clearDropFootprint();b.mesh.rotation.y=b.rot*Math.PI/2;b.mesh.userData.rot=b.rot;{const [ox,oz]=meshOffset(b.type,b.rot),hy=heightAt(b.x+ox,b.z+oz);b.mesh.position.set(b.x+ox,hy,b.z+oz);b.mesh.userData.ox=ox;b.mesh.userData.oz=oz;if(b.site){b.site.rotation.y=b.rot*Math.PI/2;b.site.position.set(b.x+ox,hy+.035,b.z+oz)}}save()};$('demolish').onclick=()=>{if(!selected||selected.type==='hall')return;const b=selected;/* a finished house that still shelters settlers cannot be removed while it would leave population above the cap */if(b.type==='house'&&b.active!==false&&b.progress>=1&&popCap()-3<villagers.length){message('剩余床位不足');return}
 if(b.type==='granary'&&b.progress===1){
  if(storedFood(b)+grainStock(b)>1e-6){message('粮仓仍有库存');return}
  for(const v of villagers)if(v.lot?.store===b){
   delete v.lot.store;
   delete v.lot.reserved;
   if(v.state==='return'){v.path=[];v.routeRetryAt=0}
  }
 }
 if(b.type==='mill'&&b.millGrain>0){
  const l={x:b.x,z:b.z,kind:'rawGrain',foodKind:'grain',amount:b.millGrain,since:gameTime};
  groundLots.push(l);
 }
 // Release every villager bound to this building: builders, haulers and producers, and return wood still on their backs.
 for(const v of villagers){if(v.job===b){if(v.carry==='wood'&&v.carryAmount>0)resources.wood+=v.carryAmount;else if(v.carry==='firewood'&&v.carryAmount>0)resources.firewood+=v.carryAmount;v.carry=null;v.carryAmount=0;if(v.cargo)v.cargo.visible=false;v.job=null;v.state='idle';v.path=[];v.wait=0}}
 if(b.progress<1)resources.wood+=(b.materialsDelivered||0); // wood delivered to an unfinished site has not been built into anything yet
 else resources.wood+=Math.floor((buildingDefs[b.type].cost.wood||0)*.35);
 if(b.site){world.remove(b.site);b.site=null}
 world.remove(b.mesh);b.removed=true;b.active=false;shadowDirty=true;
 buildings=buildings.filter(q=>q!==b);grid.forEach(t=>{if(t.build===b)t.build=null});if(isField(b)){
  for(const v of villagers)if(v.farmPost===b)v.farmPost=b.region?.find(t=>t!==b)||null;
  if(b.type==='plot')rebuildPlots();
 }
 syncDrops();
 $('siteInfo').hidePopover?.();$('inspect').style.display='none';selected=null;refreshHUD();save();message('建筑已拆除，回收了部分材料。')};
document.querySelectorAll('[data-build]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.build)));$('rotate').onclick=()=>{rotation=(rotation+1)%4;if(preview)preview.rotation.y=rotation*Math.PI/2;message('预览建筑旋转90°。')};$('speed').onclick=()=>{gameSpeed=gameSpeed===1?2:gameSpeed===2?3:1;$('speed').textContent=`▶ ×${gameSpeed}`};$('reset').onclick=()=>{if(confirm(first30?'只清除五年挑战存档并重开？':'确定清除本机存档并重新开始？')){resettingSave=true;localStorage.removeItem(saveSlot);location.reload()}};
