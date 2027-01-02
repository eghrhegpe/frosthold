// ===== 水域生产建筑：渔夫小屋（fisher）— 需紧邻水域，产出按锚定范围内的有效水域格计算 =====
// 与采集小屋同一套形态：锚定半径计数 + 地形产出显示 + 共享的 GameAPI/检视/放置预览读数。
const FISHERY_RADIUS=4.5;
const FISHERY_MIN_WATER=3;
const FISHERY_BATCH_YIELD=1;

buildingDefs.fisher={
  label:'渔夫小屋',cost:{wood:3},w:2,d:2,
  desc:'紧邻水域建造，2 个岗位。每个有效水域格每季1粮，每批1蛋白。',
  jobs:2,recipe:{outputs:{food:FISHERY_BATCH_YIELD}},
};

function fisherWaterCount(cells){
  let n=0;
  for(const c of cells||[]){
    if(!c)continue;
    for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const gx=c.x+dx,gz=c.z+dz;
      if(gx<0||gz<0||gx>=GRID_W||gz>=GRID_H)continue;
      const t=grid[gz*GRID_W+gx];
      if(t&&t.type==='water')n++;
    }
  }
  return n;
}
// 渔场的原始水域：以小屋为锚点、半径 4.5 格内的真实 water 格；占地本身不是水域。
function fisheryRawWaterTiles(b, footprint=null){
  const fp=footprint instanceof Set?footprint:new Set(footprint||[]);
  const out=[];
  for(const t of grid){
    if(!t||t.type!=='water'||fp.has(t))continue;
    if(Math.hypot(t.wx-b.x,t.wz-b.z)<=FISHERY_RADIUS+1e-9)out.push(t);
  }
  return out;
}
function fisherySortedHuts(){
  return buildings.filter(h=>h&&!h.removed&&h.type==='fisher').sort((a,b)=>(Number.isFinite(a.id)?a.id:0)-(Number.isFinite(b.id)?b.id:0));
}
// 同一片水域格只计入先下单（含施工工地）的渔夫小屋：先下单者的原始范围先占用水域格，后来的小屋只统计未被占用的剩余水域格。
// 建筑归属依稳定 ID；已消费水格另走全世界同季账本，拆建/暂停不刷新。水磨不参与排他。
function fisheryClaimSets(b, footprint=null){
  const target=buildings.includes(b)?b
    :buildings.find(h=>h&&!h.removed&&h.type==='fisher'&&h.x===b.x&&h.z===b.z)||null;
  const claimed=new Set();
  if(!target){
    for(const h of fisherySortedHuts())for(const t of fisheryRawWaterTiles(h))claimed.add(t);
    const raw=fisheryRawWaterTiles(b,footprint);
    return {raw,effective:raw.filter(t=>!claimed.has(t))};
  }
  for(const h of fisherySortedHuts()){
    const raw=fisheryRawWaterTiles(h,h===target?footprint:null);
    const effective=raw.filter(t=>!claimed.has(t));
    for(const t of raw)claimed.add(t);
    if(h===target)return {raw,effective};
  }
  const raw=fisheryRawWaterTiles(b,footprint);
  return {raw,effective:raw.filter(t=>!claimed.has(t))};
}
// 对外展示的有效水域：只返回未被先下单渔夫小屋（含施工工地）占用的水域格。
function fisheryWaterTiles(b, footprint=null){
  return fisheryClaimSets(b,footprint).effective;
}
function fisheryBatchYield(waterCells){
  if(!(waterCells>=FISHERY_MIN_WATER))return 0;
  return FISHERY_BATCH_YIELD;
}
// 全世界一份按实际地格的季节账；只读查询不建账、不退款。
function fisherySeasonKey(){return year*4+seasonIndex}
function fisheryCurrentUsed(){const st=resources.fisheryForage;return st?.key===fisherySeasonKey()&&st.used&&typeof st.used==='object'?st.used:{}}
function fisheryCellKey(t){return t.z*GRID_W+t.x}
function fisheryAvailableCell(b){const used=fisheryCurrentUsed();return fisheryWaterTiles(b).find(t=>!used[fisheryCellKey(t)])}
function fisheryDebit(b){
 const q=fisheryStats(b);if(!q.ready||!q.seasonRemaining)return false;
 const t=fisheryAvailableCell(b);if(!t||grid[fisheryCellKey(t)]!==t||t.type!=='water')return false;
 const key=fisherySeasonKey();if(resources.fisheryForage?.key!==key||!resources.fisheryForage.used||typeof resources.fisheryForage.used!=='object')resources.fisheryForage={key,used:{}};
 if(resources.fisheryForage.used[fisheryCellKey(t)])return false;
 resources.fisheryForage.used[fisheryCellKey(t)]=1;return true;
}
function fisheryStats(b, footprint=null){
  const cells=footprint?[...footprint]:footprintCells('fisher',b.x,b.z,b.rot||0);
  const adjacent=fisherWaterCount(cells);
  const {raw,effective}=fisheryClaimSets(b,footprint);
  const rawWaterCells=raw.length;
  const waterCells=effective.length;
  const sharedWaterCells=Math.max(0,rawWaterCells-waterCells);
  const ready=adjacent>0&&waterCells>=FISHERY_MIN_WATER;
  const batchYield=ready?fisheryBatchYield(waterCells):0;
  const reason=!adjacent?'需要紧邻水域':waterCells<FISHERY_MIN_WATER
    ?(rawWaterCells>=FISHERY_MIN_WATER&&sharedWaterCells>0
      ?`附近有效水域已被其他渔夫小屋占用（可用 ${waterCells}/${FISHERY_MIN_WATER} 格）`
      :`附近有效水域不足（${waterCells}/${FISHERY_MIN_WATER} 格）`)
    :'';
  const used=fisheryCurrentUsed(),seasonRemaining=effective.filter(t=>!used[fisheryCellKey(t)]).length;
  return {radius:FISHERY_RADIUS,waterCells,rawWaterCells,sharedWaterCells,adjacentWater:adjacent,minWater:FISHERY_MIN_WATER,batchYield,ready,reason,seasonCapacity:waterCells,seasonRemaining};
}
function fisheryRangeText(q){
  if(!q)return '无水域数据';
  const n=x=>Number((Number(x)||0).toFixed(2));
  const shared=q.sharedWaterCells>0?` · 与先下单小屋重叠 ${q.sharedWaterCells} 格未重复计入`:'';
  return `有效水域 ${q.waterCells} 格${shared} · 邻水 ${q.adjacentWater} 格 · 每批 ${n(q.batchYield)} 蛋白/人（2 岗满员 ${n(Math.min(q.batchYield*2,q.seasonRemaining))}） · 本季剩余 ${q.seasonRemaining}/${q.seasonCapacity} · 半径 ${q.radius} 格${q.reason?' · '+q.reason:''}`;
}

p2.placeRules.fisher=(x,z,rot,cells)=>fisheryStats({type:'fisher',x,z,rot},cells).ready;

// 渔获仍走统一即食蛋白账本；不占用鹿群/森林配额。
const fisherPrevKindFor=p2.food.kindFor;
p2.food.kindFor=function(v){
  if(v&&v.job&&v.job.type==='fisher')return 'protein';
  return fisherPrevKindFor.call(p2.food,v);
};

p2.jobs.fisher={
  stockKey:'food',cycle:toolSpeedWorkInterval,
  canAssign(b){const q=fisheryStats(b);return q.ready&&q.seasonRemaining>0},
  work(v,b){
    const q=fisheryStats(b);
    if(!q.ready||!(q.batchYield>0)){
      releaseVillager(v);message('渔夫小屋附近有效水域不足，无法捕鱼。');return false;
    }
    if(!fisheryDebit(b)){releaseVillager(v);return false;}
    dropGoods(v,b,'food',FISHERY_BATCH_YIELD,0,false,false,'protein');
    return true;
  },
};

p2.pages.newBuild.push(['fisher','渔夫小屋','12 木材','紧邻水域建造，2 个岗位；每有效水域格每季 1 粮、每批 1 蛋白/人，同一水域格先下单优先（含施工工地）、不重复计数，不需要鹿群或耕地']);
p2.pages.productionTypes.push('fisher');
function fisheryProductionDesc(b){
  const duration=6*buildingCycleMultiplier(b);
  return '每有效水域格每季1粮、每批1蛋白/人（半径 4.5 格；已计入先下单渔夫小屋（含施工工地）的水域格不重复计数）；2 个岗位；工具只缩短工时（正常幸福时满工具'+Number(duration.toFixed(2))+'秒、零工具约'+toolBareDuration(duration)+'秒），不改变单批产量';
}
p2.pages.productionDesc.fisher=fisheryProductionDesc();
p2.pages.overviewLines.push(()=>{
  const done=buildings.filter(b=>b.type==='fisher'&&b.progress>=1);
  const cells=done.reduce((n,b)=>n+fisheryStats(b).waterCells,0);
  return `渔夫小屋 · 已完工 ${done.length} 座 · 有效水域 ${cells} 格 · 本季剩余 ${done.reduce((n,b)=>n+fisheryStats(b).seasonRemaining,0)} · 蛋白 ${(resources.foodTypes?.protein??0).toFixed(1)}`;
});
p2.addBuildButton('fisher','🎣 渔夫小屋 · 12木');
