// ===== 水域生产建筑：渔夫小屋（fisher）— 需紧邻水域，产出蛋白类食物 =====
// 新开局不需要新增资源；旧存档由通用 building 存档恢复，模型走 src/buildings 注册表。
buildingDefs.fisher={
  label:'渔夫小屋',cost:{wood:12},w:2,d:2,
  desc:'紧邻水域建造。安排一名渔夫捕鱼，获得蛋白类食物。',
  jobs:1,recipe:{outputs:{food:2}},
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
function fisherAdjacentWater(cells){return fisherWaterCount(cells)>0}

p2.placeRules.fisher=(x,z,rot,cells)=>fisherAdjacentWater(cells);

// 渔获仍走统一即食蛋白账本；不占用鹿群/森林配额。
const fisherPrevKindFor=p2.food.kindFor;
p2.food.kindFor=function(v){
  if(v&&v.job&&v.job.type==='fisher')return 'protein';
  return fisherPrevKindFor.call(p2.food,v);
};

p2.jobs.fisher={
  stockKey:'food',cycle:toolSpeedWorkInterval,
  canAssign(b){return fisherWaterCount(footprintCells(b.type,b.x,b.z,b.rot))>0},
  work(v,b){
    if(!fisherWaterCount(footprintCells(b.type,b.x,b.z,b.rot))){
      releaseVillager(v);message('渔夫小屋不再紧邻水域，无法捕鱼。');return false;
    }
    const recipe=buildingDefs.fisher.recipe.outputs;
    const amount=recipe.food*p2.nonToolYieldMult(v,b);
    dropGoods(v,b,'food',amount,0,false,false,'protein');
    return true;
  },
};

p2.pages.newBuild.push(['fisher','渔夫小屋','12 木材','紧邻水域建造；每批基础产出 2 蛋白，不需要鹿群或耕地']);
p2.pages.productionTypes.push('fisher');
p2.pages.productionDesc.fisher='每批基础 2 蛋白；工具只缩短工时（正常幸福时满工具6秒、零工具约9.23秒），不改变单批产量；需紧邻水域';
p2.pages.overviewLines.push(()=>`渔夫小屋 · 已完工 ${buildings.filter(b=>b.type==='fisher'&&b.progress>=1).length} 座 · 蛋白 ${(resources.foodTypes?.protein??0).toFixed(1)}`);
p2.addBuildButton('fisher','🎣 渔夫小屋 · 12木');
