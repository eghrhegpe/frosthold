// Touch owns the canvas from pointerdown through release. Mouse orbit, wheel and
// right-drag still go to OrbitControls. A second finger always wins over editing.
const mapCanvas=renderer.domElement,contacts=new Map();
// Suppress native fling detection, which otherwise eats the next quick toolbar tap.
mapCanvas.addEventListener('touchstart',ev=>{if(ev.cancelable)ev.preventDefault()},{passive:false});
let gesture=null,mousePress=null;
function aim(ev){
 const r=mapCanvas.getBoundingClientRect();
 pointer.set((ev.clientX-r.left)/r.width*2-1,1-(ev.clientY-r.top)/r.height*2);
 camera.updateMatrixWorld();
 raycaster.setFromCamera(pointer,camera);
 return raycaster.ray;
}
function flatPoint(ev){
 return aim(ev).intersectPlane(groundPlane,hitPoint)?hitPoint.clone():null;
}
function pointerWorld(ev){
 // The four terrain batches are horizontal tiles. Pick the nearest visible top,
 // including the thin seams; the infinite plane is only a fallback off the island.
 const ray=aim(ev),o=ray.origin,d=ray.direction;
 if(d.y>=-1e-5)return null;
 let nearest=Infinity;
 for(const t of grid){
  const k=(t.y-.08-o.y)/d.y;
  if(k>=0&&k<nearest&&Math.abs(o.x+d.x*k-t.wx)<=.5&&Math.abs(o.z+d.z*k-t.wz)<=.5)nearest=k;
 }
 if(nearest<Infinity)return ray.at(nearest,new THREE.Vector3());
 return ray.intersectPlane(groundPlane,hitPoint)?hitPoint.clone():null;
}
function viewAt(x,z){
 x=clamp(x,-HALF_W,HALF_W);z=clamp(z,-HALF_H,HALF_H);
 camera.position.sub(controls.target);
 controls.target.set(x,0,z);
 camera.position.add(controls.target);
 controls.update();
}
function cameraGesture(before,after){
 const centre=points=>points.length===1?points[0]:{
  clientX:(points[0].clientX+points[1].clientX)/2,
  clientY:(points[0].clientY+points[1].clientY)/2
 };
 const anchor=flatPoint(centre(before));
 if(before.length===2){
  const ratio=Math.max(1,pixelDistance(...before))/Math.max(1,pixelDistance(...after));
  const offset=camera.position.clone().sub(controls.target);
  offset.setLength(clamp(offset.length()*ratio,controls.minDistance,controls.maxDistance));
  camera.position.copy(controls.target).add(offset);
  controls.update();
 }
 const now=flatPoint(centre(after));
 if(anchor&&now)viewAt(controls.target.x+anchor.x-now.x,controls.target.z+anchor.z-now.z);
}
const TURN_STEP=Math.PI/4;
function turnMap(){
 const dx=camera.position.x-controls.target.x,dz=camera.position.z-controls.target.z;
 const r=Math.hypot(dx,dz),a=(Math.floor(Math.atan2(dx,dz)/TURN_STEP+1e-6)+1)*TURN_STEP;
 camera.position.x=controls.target.x+Math.sin(a)*r;
 camera.position.z=controls.target.z+Math.cos(a)*r;
 controls.update();
}
$('turnMap').onclick=turnMap;
$('resetMap').onclick=()=>{controls.target.set(0,0,0);camera.position.set(...CAMERA_HOME);controls.update()};
// Ignore hidden construction stages and footprint lines. A line's default
// raycast tolerance would grab touches up to a whole tile outside the model.
function hitModel(models){
 for(const {object} of raycaster.intersectObjects(models,true)){
  if(!object.isMesh)continue;
  let root=object;
  while(root.visible&&root.parent&&root.parent!==world&&root.parent!==scene)root=root.parent;
  if(root.visible)return root;
 }
 return null;
}
function mapTap(p){
 if(mode==='select'){
  // F4 land-management click on an unowned territory: unlock when four-neighbour
  // adjacent, otherwise explain; owned tiles keep the normal inspect/close flow.
  if(TERRAIN_VERSION===TERRAIN_VERSION_F4&&typeof activePage!=='undefined'&&activePage==='land'&&typeof pagePanel!=='undefined'&&pagePanel.classList.contains('open')){
   const t=cellAt(p.x,p.z);
   if(t&&!tileInOwnedTerritory(t)){
    const c=territoryCoordAtWorld(t.wx,t.wz);
    if(typeof setTerritoryPreview==='function')setTerritoryPreview(c.tx,c.tz);
    else territoryPreviewKey=c.tx+','+c.tz;
    if(activePage==='land')renderPage();
    const s=typeof gameApiSurveyTerritory==='function'?gameApiSurveyTerritory(c.tx,c.tz):null;
    message(s&&s.ok?`已预览领土 (${c.tx}, ${c.tz}) · ${s.territory.unlockable?'可在土地面板查看资源并确认解锁':'需先解锁相邻领土'}`:`已选择领土 (${c.tx}, ${c.tz})`);
    return;
   }
  }
  // A roof may project well outside its footprint at a low viewing angle.
  const obj=hitModel(buildings.flatMap(b=>b.site?[b.mesh,b.site]:[b.mesh]));
  const b=(obj&&buildings.find(b=>b.mesh===obj||b.site===obj))||cellAt(p.x,p.z)?.build;
  if(b)inspect(b);
  else{
   closeInspect();
   if(typeof pagePanel!=='undefined'&&pagePanel.classList.contains('open'))closePage();
  }
 }else stagePlacement(p);
}
function editGrip(p,plan){
 if(!p||!plan)return null;
 const t=cellAt(p.x,p.z);
 if(preview){
  preview.updateMatrixWorld(true);
  if(hitModel([preview])||
    t&&footprintCells(mode,plan.end.x,plan.end.z,rotation).includes(t))return {move:true};
 }else{
  const {start:a,end:b}=plan;
  const corner=planCorners(plan).find(c=>t&&planCell(c)===t);
  if(corner)return {corner,fixed:{x:a.x+b.x-corner.x,z:a.z+b.z-corner.z}};
  if(isRectangleTool()&&t){
   const q=snapPoint(p);
   if((q.x-a.x)*(q.x-b.x)>0||(q.z-a.z)*(q.z-b.z)>0)return null;
   // Narrow strips have no interior. Leave their middle cells available to move the strip.
   if(Math.abs(b.x-a.x)>1&&Math.abs(b.z-a.z)>1){
    for(const axis of ['x','z']){
     if(q[axis]===a[axis])return {axis,side:'start'};
     if(q[axis]===b[axis])return {axis,side:'end'};
    }
   }
   return {move:true};
  }
 }
 return null;
}
function dragPreview(g,p){
 const {plan,grip,origin}=g;
 if(!p)return;
 const dx=Math.round(p.x-origin.x),dz=Math.round(p.z-origin.z);
 function shift(q){
  return {x:clamp(q.x+dx,1-HALF_W,HALF_W),z:clamp(q.z+dz,1-HALF_H,HALF_H)};
 }
 let start,end;
 if(grip.corner){
  start=grip.fixed;end=shift(grip.corner);
 }else if(grip.axis){
  const side=plan[grip.side];
  const adjusted={...side,[grip.axis]:shift(side)[grip.axis]};
  start=grip.side==='start'?adjusted:plan.start;
  end=grip.side==='end'?adjusted:plan.end;
 }else{
  start=shift(plan.start);end=shift(plan.end);
  if(isRectangleTool()&&(end.x-start.x!==plan.end.x-plan.start.x||end.z-start.z!==plan.end.z-plan.start.z))return;
 }
 if(samePoint(start,pendingPlacement.start)&&samePoint(end,pendingPlacement.end))return;
 displayPlacement({start,end,rot:rotation});
}
function rollbackGesture(){
 if(gesture?.grip&&gesture.dragged)displayPlacement(gesture.plan);
 gesture=null;
}
function stopGestures(){
 rollbackGesture();
 contacts.clear();
 mousePress=null;
}
function pixelDistance(a,b){return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)}
function touchDown(ev){
 ev.stopImmediatePropagation();
 mapCanvas.setPointerCapture(ev.pointerId);
 contacts.set(ev.pointerId,ev);
 if(contacts.size>1){rollbackGesture();return}
 const origin=pointerWorld(ev);
 const panel=mobileHUD.matches&&pagePanel.classList.contains('open');
 gesture={down:ev,origin,panel,plan:pendingPlacement,grip:panel?null:editGrip(origin,pendingPlacement)};
}
function touchMove(ev){
 ev.stopImmediatePropagation();
 const before=[...contacts.values()];
 contacts.set(ev.pointerId,ev);
 if(contacts.size>2)return;
 if(gesture){
  if(!gesture.dragged&&pixelDistance(gesture.down,ev)<8)return;
  if(!gesture.dragged)before[0]=gesture.down;
  gesture.dragged=true;
  if(gesture.grip){dragPreview(gesture,pointerWorld(ev));return}
 }
 cameraGesture(before,[...contacts.values()]);
}
function touchEnd(ev){
 ev.stopImmediatePropagation();
 contacts.delete(ev.pointerId);
 const g=gesture;
 if(!g)return;
 if(ev.type!=='pointerup'||document.elementFromPoint(ev.clientX,ev.clientY)!==mapCanvas){
  rollbackGesture();return;
 }
 gesture=null;
 if(g.dragged||pixelDistance(g.down,ev)>=8){
  if(g.grip){
   dragPreview(g,pointerWorld(ev));
   if(pendingPlacement!==g.plan)remember(g.plan);
  }
 }else if(g.panel)closePage();
 else if(!g.grip||isRectangleTool()&&!g.grip.corner){
  const p=pointerWorld(ev);
  if(p)mapTap(p);
 }
}

// Desktop retains click-to-build and drag-to-commit. Share the same quotes and
// cell checks as the explicit touch confirmation.
function mouseRange(ev){
 const p=pointerWorld(ev);
 if(!p)return;
 const end=snapPoint(p);
 if(mousePress.plan&&samePoint(end,mousePress.plan.end))return;
 mousePress.plan={start:mousePress.start,end};
 describePlan(mousePress.plan,false);
}
mapCanvas.addEventListener('pointerdown',ev=>{
 if(ev.pointerType==='touch'||mobileHUD.matches&&ev.button===0){touchDown(ev);return}
 if(!ev.isPrimary||ev.button!==0||contacts.size)return;
 mousePress={down:ev};
 if(isAreaTool()){
  ev.stopImmediatePropagation();
  const p=pointerWorld(ev);
  if(!p){mousePress=null;return}
  mapCanvas.setPointerCapture(ev.pointerId);
  mousePress.start=snapPoint(p);mouseRange(ev);
 }
},true);
mapCanvas.addEventListener('pointermove',ev=>{
 if(contacts.has(ev.pointerId)){touchMove(ev);return}
 if(ev.pointerType==='touch'||mobileHUD.matches||contacts.size||pendingPlacement)return;
 if(mousePress?.start){ev.stopImmediatePropagation();mouseRange(ev);return}
 if(mousePress&&pixelDistance(ev,mousePress.down)>9)mousePress=null;
 if(!preview||ev.buttons)return;
 const p=pointerWorld(ev);
 if(!p)return;
 const end=snapPoint(p);
 if(!preview.visible||!samePoint(preview.userData,end))describePlan({end},false);
},true);
for(const name of ['pointerup','pointercancel','lostpointercapture']){
 mapCanvas.addEventListener(name,ev=>{
  if(contacts.has(ev.pointerId)){touchEnd(ev);return}
  if(mousePress?.down.pointerId!==ev.pointerId)return;
  const down=mousePress;
  const commit=name==='pointerup'&&document.elementFromPoint(ev.clientX,ev.clientY)===mapCanvas;
  if(down.start){
   ev.stopImmediatePropagation();
   if(commit){mouseRange(ev);if(down.plan)applyPlan(down.plan)}
   hideCells();
  }else if(commit&&pixelDistance(ev,down.down)<=9){
   const p=pointerWorld(ev);
   if(p){
    if(mode==='select'||pendingPlacement)mapTap(p);
    else if(applyPlan({end:snapPoint(p)})){
     if(first30&&mode==='mill')lessonMark(null);
     if(preview)preview.visible=false;
     hideCells();
    }
   }
  }
  mousePress=null;
 },true);
}
window.addEventListener('blur',()=>{
 if(mousePress?.start)hideCells();
 stopGestures();
});
window.addEventListener('keydown',ev=>{
 if(persistenceLoadBlocked)return;
 if(ev.key!=='Escape')return;
 if(demolitionTarget)cancelDemolition();
 else if(mode!=='select')exitPlacement();
 else if(mousePress?.start){stopGestures();hideCells();message(toolHint())}
});
mobileHUD.addEventListener('change',()=>{if(mode!=='select')setMode('select')});
