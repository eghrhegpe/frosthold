// Surface work and underground extraction share tool coverage, never a yield multiplier.
function stoneSeconds(){
 const coverage=Math.min(1,(resources.tools||0)/Math.max(1,p2ToolPosts()));
 return +(24/(1+coverage)).toFixed(1);
}

// Depletion belongs to map cells, so moving a pit one tile only opens the new strip.
const PIT_PER_CELL=15;
function pitStock(cells){
 return cells.reduce((n,t)=>n+(resources.pitLeft?.[t.z*SIZE+t.x]??PIT_PER_CELL),0);
}
const pitDesc='每批 1 石，工具齐备 12 秒，徒手 24 秒。地下每格限采 15 石，拆建不恢复。';
buildingDefs.stonePit={label:'采石场',cost:{wood:25},w:2,d:2,jobs:1,desc:pitDesc};
p2.placeRules.stonePit=(x,z,rot,cells)=>pitStock(cells)>0;
p2.jobs.stonePit={
 canAssign(b){return pitStock(footprintCells(b.type,b.x,b.z,b.rot))>0},
 work(v,b){
  const left=resources.pitLeft??={};
  for(const t of footprintCells(b.type,b.x,b.z,b.rot)){
   const key=t.z*SIZE+t.x,remaining=left[key]??PIT_PER_CELL;
   if(remaining<=0)continue;
   left[key]=remaining-1;
   dropGoods(v,b,'stone',1);
   if(!this.canAssign(b))message('采石场已采尽，工人送回最后一批后将转岗。');
   return true;
  }
  releaseVillager(v);
  return false;
 }
};
p2.meshes.stonePit=(g,{box,mats,wood})=>{
 box(1.86,.09,1.86,mats.dark,0,.05,0);
 for(let i=0;i<3;i++){
  box(1.75,.22,1.66-i*.44,mats.rock,0,.18+i*.21,-i*.22);
  box(.48,.22,.33,mats.stone,.58-i*.53,.2,.65);
 }
 box(.12,1.5,.12,wood,-.68,.75,.18);
 box(1.2,.12,.12,wood,-.18,1.45,.18);
 box(.04,.6,.04,mats.dark,.3,1.15,.18);
 box(.38,.26,.36,mats.stone,.3,.8,.18);
};
p2.addBuildButton('stonePit','采石场 · 25木');
p2.pages.newBuild.push(['stonePit','采石场','25 木材',pitDesc]);
p2.pages.productionTypes.push('stonePit');
p2.pages.productionDesc.stonePit=pitDesc;
