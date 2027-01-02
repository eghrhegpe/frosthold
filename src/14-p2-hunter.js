// ===== P2 2.4：狩猎小屋（hunter）— 森林旁产出 protein + leather，砍光停产 =====
// 新开局初始值与旧存档回填：p2.ensureResource/ensureDelivery 同时覆盖当前会话与读档后重填。
p2.ensureResource('leather',0,Number.isFinite);
p2.ensureDelivery('leather',0,Number.isFinite);

buildingDefs.hunter={label:'狩猎小屋',cost:{wood:4},w:2,d:2,desc:'在鹿群活动范围内狩猎，获得肉类与皮革',jobs:1,recipe:{outputs:{food:2.5,leather:1}}};

// 历史世界原规则只读兼容，新世界统一从实际鹿群取样/扣减。
function huntingStatus(b,footprint=null){
 if(wildlifeEnabled())return herdHuntStatus(b,footprint);
 const forage=forageRangeStats(b,footprint),placeable=forestHabitatCount(b.x,b.z,'hunter')>=3,ready=forage.seasonRemaining>1e-7;
 return {mode:'legacy-forest',radius:4.5,forage,placeable,ready,reason:ready?'':forage.matureTrees?'等待换季':'缺少森林',
  liveCellKeys:[...new Set(forestTrees(b).map(i=>treePositions[i].cell).filter(k=>!footprint?.has(grid[k])))].sort((a,b)=>a-b)};
}
function huntingRangeText(q){
 if(q.mode==='legacy-forest')return '历史世界 · 林食共享狩猎 · '+forageRangeText(q.forage)+(q.reason?' · '+q.reason:'');
 if(!q.groups.length)return q.reason;
 const text=q.groups.map(g=>`鹿群 #${g.id}：${g.population}/${g.capacity} 头（可猎 ${g.harvestable}，保护线 ${g.floor}）`).join(' · ');
 return text+' · 跨猎屋共享，非本屋专属'+(q.reason?' · '+q.reason:'');
}
p2.placeRules.hunter=(x,z,rot,cells)=>huntingStatus({x,z},new Set(cells||[])).placeable;

p2.jobs.hunter={
 stockKey:'food',cycle:toolSpeedWorkInterval,
 canAssign(b,v){return huntingStatus(b).ready},
 work(v,b){
  const recipe=buildingDefs.hunter.recipe.outputs,requested=recipe.food*p2.nonToolYieldMult(v,b);
  let amount,leather;
  if(wildlifeEnabled())({amount,leather}=harvestWildlife(b,requested));
  else {amount=forageConsume(v,b,requested);leather=amount/recipe.food*recipe.leather;}
  if(!(amount>1e-7)){releaseVillager(v);return false}
  if(b.variant===hunterUpgrade.variant){
   const threshold=hunterUpgrade.leatherPerBonus,total=(b.hideRecovery||0)+leather;
   const bonus=Math.floor((total+1e-9)/threshold);
   b.hideRecovery=Math.max(0,total-bonus*threshold);
   leather+=bonus;
  }
  dropGoods(v,b,'hunter',amount,leather);return true;
 }
};

p2.pages.newBuild.push(['hunter','狩猎小屋','15 木材','在鹿群活动范围内狩猎，保护低存量鹿群']);
p2.pages.productionTypes.push('hunter');
p2.pages.productionDesc.hunter='每批基础 2.5 肉类与 1 皮革；工具只缩短狩猎工时（正常幸福时满工具6秒、零工具约' + toolBareDuration(6) + '秒），不改变单批产量；鹿群按季恢复，保护线以下停猎';
p2.pages.overviewLines.push(()=>`狩猎与皮革 · 皮革 ${(resources.leather??0).toFixed(1)} · ${wildlifeEnabled()?'鹿群 '+herds.reduce((n,h)=>n+h.population,0)+' 头':'历史林食规则'}`);
p2.addBuildButton('hunter','🏹 狩猎小屋 · 15木');
// leather 的缺省/有限性回填已由文件顶部 p2.ensureResource/ensureDelivery 注册的 afterLoad 完成。
