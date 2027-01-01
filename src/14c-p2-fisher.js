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
// 不新增持久账本，按稳定建筑 ID 排序即可在存读档、暂停施工/停产、拆除与完工切换后得到同一结果；水磨不参与水域格排他计数。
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
  return +Math.min(FISHERY_MAX_YIELD,FISHERY_BASE_YIELD+FISHERY_WATER_BONUS*waterCells).toFixed(2);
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
  return {radius:FISHERY_RADIUS,waterCells,rawWaterCells,sharedWaterCells,adjacentWater:adjacent,minWater:FISHERY_MIN_WATER,batchYield,ready,reason};
}
function fisheryRangeText(q){
  if(!q)return '无水域数据';
  const n=x=>Number((Number(x)||0).toFixed(2));
  const shared=q.sharedWaterCells>0?` · 与先下单小屋重叠 ${q.sharedWaterCells} 格未重复计入`:'';
  return `有效水域 ${q.waterCells} 格${shared} · 邻水 ${q.adjacentWater} 格 · 每批 ${n(q.batchYield)} 蛋白/人（2 岗满员 ${n(q.batchYield*2)}） · 半径 ${q.radius} 格${q.reason?' · '+q.reason:''}`;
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

p2.pages.newBuild.push(['fisher','渔夫小屋','12 木材','紧邻水域建造，2 个岗位；每批按附近未占用有效水域格计算（0.86~2.5 蛋白/人），同一水域格先下单优先（含施工工地）、不重复计数，不需要鹿群或耕地']);
p2.pages.productionTypes.push('fisher');
p2.pages.productionDesc.fisher='每批按未占用有效水域 0.86~2.5 蛋白/人（半径 4.5 格；已计入先下单渔夫小屋（含施工工地）的水域格不重复计数）；2 个岗位；工具只缩短工时（正常幸福时满工具6秒、零工具约9.23秒），不改变单批产量';
p2.pages.overviewLines.push(()=>{
  const done=buildings.filter(b=>b.type==='fisher'&&b.progress>=1);
  const cells=done.reduce((n,b)=>n+fisheryStats(b).waterCells,0);
  return `渔夫小屋 · 已完工 ${done.length} 座 · 有效水域 ${cells} 格 · 蛋白 ${(resources.foodTypes?.protein??0).toFixed(1)}`;
});
p2.addBuildButton('fisher','🎣 渔夫小屋 · 12木');
