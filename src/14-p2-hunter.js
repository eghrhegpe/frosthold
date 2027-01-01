// ===== P2 2.4：狩猎小屋（hunter）— 森林旁产出 protein + leather，砍光停产 =====
// 新开局初始值与旧存档回填：p2.ensureResource/ensureDelivery 同时覆盖当前会话与读档后重填。
p2.ensureResource('leather',0,Number.isFinite);
p2.ensureDelivery('leather',0,Number.isFinite);

buildingDefs.hunter={label:'狩猎小屋',cost:{wood:15},w:2,d:2,desc:'在森林旁狩猎，获得肉类与皮革',jobs:1,recipe:{outputs:{food:2.5,leather:1}}};

p2.placeRules.hunter=(x,z,rot,cells)=>wildlifeEnabled()?herdSiteAvailable(x,z,cells):forestHabitatCount(x,z)>=3;

p2.jobs.hunter={
  stockKey:'food',
  canAssign(b,v){if(SCENARIO.features&&SCENARIO.features.wildlife)return herdAvailable(b);return gatherForestOk(b)&&forageLeft(b)},
  // 与采集小屋共用公共林食账本：每季从附近活树扣 2.5*倍率 的额度，每 2.5 粮折 1 皮革。
  work(v,b){
    if(SCENARIO.features&&SCENARIO.features.wildlife){
      const got=harvestWildlife(b,2.5*p2.yieldMult(v,b));
      if(!(got.amount>1e-7)){releaseVillager(v);return false}
      dropGoods(v,b,'hunter',got.amount,got.leather);
      return true;
    }
    if(!gatherForestOk(b)){releaseVillager(v);message('狩猎小屋附近的森林已被砍光，请保留森林或迁建。');return false}
    const recipe=buildingDefs.hunter.recipe.outputs;
    const amount=forageConsume(v,b,recipe.food*p2.yieldMult(v,b));
    if(amount<=1e-7){releaseVillager(v);return false}
    dropGoods(v,b,'hunter',amount,amount/recipe.food*recipe.leather);
    return true;
  }
};

p2.pages.newBuild.push(['hunter','狩猎小屋','15 木材','需靠近森林，不受季节影响地获得肉类与皮革']);
p2.pages.productionTypes.push('hunter');
p2.pages.productionDesc.hunter='每 6 秒获得 2.5 肉类与 1 皮革，需靠近森林，不受季节影响';
p2.pages.overviewLines.push(()=>`狩猎与皮革 · 皮革 ${(resources.leather??0).toFixed(1)}`);
p2.addBuildButton('hunter','🏹 狩猎小屋 · 15木');
// leather 的缺省/有限性回填已由文件顶部 p2.ensureResource/ensureDelivery 注册的 afterLoad 完成。
