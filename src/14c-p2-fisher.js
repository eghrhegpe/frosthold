// ===== 水域生产建筑：渔夫小屋（fisher）— 需紧邻水域，产出按锚定范围内的有效水域格计算 =====
// 与采集小屋同一套形态：锚定半径计数 + 地形产出显示 + 共享的 GameAPI/检视/放置预览读数。
const FISHERY_RADIUS=4.5;
const FISHERY_MIN_WATER=3;
const FISHERY_BASE_YIELD=0.5;
const FISHERY_WATER_BONUS=0.12;
const FISHERY_MAX_YIELD=2.5;

buildingDefs.fisher={
  label:'渔夫小屋',cost:{wood:12},w:2,d:2,
  desc:'紧邻水域建造，2 个岗位。按附近有效水域格计算每批渔获，产出蛋白类食物。',
  jobs:2,recipe:{outputs:{food:FISHERY_MAX_YIELD}},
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
// 渔场的有效水域：以小屋为锚点、半径 4.5 格内的真实 water 格；占地本身不是水域。
function fisheryWaterTiles(b, footprint=null){
  const fp=footprint instanceof Set?footprint:new Set(footprint||[]);
  const out=[];
  for(const t of grid){
    if(!t||t.type!=='water'||fp.has(t))continue;
    if(Math.hypot(t.wx-b.x,t.wz-b.z)<=FISHERY_RADIUS+1e-9)out.push(t);
  }
  return out;
}
function fisheryBatchYield(waterCells){
  if(!(waterCells>=FISHERY_MIN_WATER))return 0;
  return +Math.min(FISHERY_MAX_YIELD,FISHERY_BASE_YIELD+FISHERY_WATER_BONUS*waterCells).toFixed(2);
}
function fisheryStats(b, footprint=null){
  const cells=footprint?[...footprint]:footprintCells('fisher',b.x,b.z,b.rot||0);
  const adjacent=fisherWaterCount(cells);
  const waterCells=fisheryWaterTiles(b,footprint).length;
  const ready=adjacent>0&&waterCells>=FISHERY_MIN_WATER;
  const batchYield=ready?fisheryBatchYield(waterCells):0;
  const reason=!adjacent?'需要紧邻水域':waterCells<FISHERY_MIN_WATER?`附近有效水域不足（${waterCells}/${FISHERY_MIN_WATER} 格）`:'';
  return {radius:FISHERY_RADIUS,waterCells,adjacentWater:adjacent,minWater:FISHERY_MIN_WATER,batchYield,ready,reason};
}
function fisheryRangeText(q){
  if(!q)return '无水域数据';
  const n=x=>Number((Number(x)||0).toFixed(2));
  return `有效水域 ${q.waterCells} 格 · 邻水 ${q.adjacentWater} 格 · 每批 ${n(q.batchYield)} 蛋白/人（2 岗满员 ${n(q.batchYield*2)}） · 半径 ${q.radius} 格${q.reason?' · '+q.reason:''}`;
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
  canAssign(b){return fisheryStats(b).ready},
  work(v,b){
    const q=fisheryStats(b);
    if(!q.ready||!(q.batchYield>0)){
      releaseVillager(v);message('渔夫小屋附近有效水域不足，无法捕鱼。');return false;
    }
    const amount=q.batchYield*p2.nonToolYieldMult(v,b);
    dropGoods(v,b,'food',amount,0,false,false,'protein');
    return true;
  },
};

p2.pages.newBuild.push(['fisher','渔夫小屋','12 木材','紧邻水域建造，2 个岗位；每批渔获按附近有效水域格计算（0.86~2.5 蛋白/人），不需要鹿群或耕地']);
p2.pages.productionTypes.push('fisher');
p2.pages.productionDesc.fisher='每批按有效水域 0.86~2.5 蛋白/人（半径 4.5 格内有效水域格计数）；2 个岗位；工具只缩短工时（正常幸福时满工具6秒、零工具约9.23秒），不改变单批产量';
p2.pages.overviewLines.push(()=>{
  const done=buildings.filter(b=>b.type==='fisher'&&b.progress>=1);
  const cells=done.reduce((n,b)=>n+fisheryStats(b).waterCells,0);
  return `渔夫小屋 · 已完工 ${done.length} 座 · 有效水域 ${cells} 格 · 蛋白 ${(resources.foodTypes?.protein??0).toFixed(1)}`;
});
p2.addBuildButton('fisher','🎣 渔夫小屋 · 12木');
