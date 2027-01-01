// ===== 切片 2.2 + 三层食品经济：原粮 grain / 面粉 flour / 面包 bread =====
// 语义（2026-12-31 批准）：
//   即食口粮 = 原粮 grain + 面包 bread + 蔬菜/蛋白/水果；面粉 flour 不可直接食用，不参与 resources.food。
//   原粮由农田收获后直接入口（也可送水磨/手磨加工）；水磨/手磨消耗原粮产出面粉；面包房消耗面粉+木柴产出面包。
// 唯一可食账本是 resources.foodTypes={grain,vegetable,protein,fruit,bread}；resources.food 是派生总量视图。
// 面粉是独立物理库存 resources.flour（每仓 flourStock），占仓容但不能吃。
// 旧存档（food 标量、旧 foodTypes 无 bread、旧 rawGrain 库存、旧 breadStock 标记）只在 load() 边界迁移。
const FOOD_KINDS=['grain','vegetable','protein','fruit','bread'];
const FOOD_KIND_LABELS={grain:'原粮',vegetable:'蔬菜',protein:'肉类',fruit:'水果',bread:'面包'};
const FOOD_TYPES_INITIAL={grain:36,vegetable:30,protein:20,fruit:0,bread:0};

function foodTypesComplete(t){
  return !!t&&typeof t==='object'&&FOOD_KINDS.every(k=>typeof t[k]==='number'&&Number.isFinite(t[k]));
}
function foodTypesSum(t){let s=0;for(const k of FOOD_KINDS)s+=Number(t?.[k])||0;return s}
// 即食谷物口粮：原粮 + 面包（面粉不参与）。供面包房/水磨目标与诊断共用。
function readyGrainFood(){
  const t=resources.foodTypes||{};
  return Math.max(0,(Number(t.grain)||0)+(Number(t.bread)||0));
}
// 优先消耗：每次从当前存量最多的可食品类扣，并列按 grain→vegetable→protein→fruit→bread 选前者。
function deductFoodTypes(t,amount){
  let need=Math.max(0,Number(amount)||0),took=0;
  while(need>0){
    let bi=0,bv=Number(t[FOOD_KINDS[0]])||0;
    for(let i=1;i<FOOD_KINDS.length;i++){const v=Number(t[FOOD_KINDS[i]])||0;if(v>bv){bv=v;bi=i}}
    if(!(bv>0))break;
    const take=Math.min(bv,need);
    t[FOOD_KINDS[bi]]=bv-take;
    took+=take;need-=take;
  }
  return took;
}
function setFoodTotal(obj,target){
  const t=obj.foodTypes;
  const n=Number.isFinite(Number(target))?Math.max(0,Number(target)):0;
  const diff=n-foodTypesSum(t);
  if(diff>1e-9)t.vegetable+=diff;
  else if(diff<-1e-9)deductFoodTypes(t,-diff);
}
// 只在开局与 load() 边界调用：把旧档标量 food / 旧双账本 / 旧 rawGrain+breadStock 规整为唯一账本。
function foodLedgerNormalize(obj){
  let t=obj.foodTypes;
  const hasRawGrain=Object.prototype.hasOwnProperty.call(obj,'rawGrain');
  const hasOldBread=Object.prototype.hasOwnProperty.call(obj,'breadStock');
  const missingBread=!!t&&typeof t==='object'&&!Object.prototype.hasOwnProperty.call(t,'bread');
  const legacy=hasRawGrain||hasOldBread||missingBread;
  // 旧 4 键 foodTypes（缺 bread）仍有真实的原粮/蔬菜/蛋白拆分，不能退回到标量 food：
  // 只有完全没有可用 foodTypes 对象时才按旧标量 food(+rawGrain/breadStock) 推导。
  const hasTypes=!!t&&typeof t==='object'&&FOOD_KINDS.some(k=>Object.prototype.hasOwnProperty.call(t,k));
  if(!hasTypes){
    const oldFood=Math.max(0,Number(obj.food)||0);
    const raw=Math.max(0,Number(obj.rawGrain)||0);
    const legacyBread=Math.max(0,Number(obj.breadStock)||0);
    t={grain:raw,vegetable:oldFood,protein:0,fruit:0,bread:0};
    if(legacyBread>0){
      // 旧档标量 food 时代没有来源标记；只有显式 breadStock 时才按标记迁移，且不制造额外食物。
      const bread=Math.min(oldFood,legacyBread);
      t.bread=bread;t.vegetable=Math.max(0,oldFood-bread);
    }
  }else{
    t={grain:t.grain,vegetable:t.vegetable,protein:t.protein,fruit:t.fruit,bread:Number.isFinite(t.bread)?t.bread:0};
    for(const k of FOOD_KINDS)t[k]=Number.isFinite(t[k])&&t[k]>0?t[k]:0;
    if(legacy){
      const oldGrain=Math.max(0,Number(t.grain)||0);
      const oldBread=Math.min(oldGrain,Math.max(0,Number(obj.breadStock)||0));
      const raw=Math.max(0,Number(obj.rawGrain)||0);
      // 旧 breadStock 是旧 grain 的子集：移到独立 bread；旧仓储 rawGrain 现在可直接吃，并入 grain。
      t.bread=Math.max(0,Number(t.bread)||0)+oldBread;
      t.grain=Math.max(0,oldGrain-oldBread)+raw;
    }
  }
  obj.foodTypes=t;
  obj.flour=Number.isFinite(Number(obj.flour))&&Number(obj.flour)>0?Number(obj.flour):0;
  if(legacy){delete obj.rawGrain;delete obj.breadStock;}
  const d=Object.getOwnPropertyDescriptor(obj,'food');
  if(!d||!d.get){
    delete obj.food;
    Object.defineProperty(obj,'food',{enumerable:true,configurable:true,
      get(){return foodTypesSum(this.foodTypes)},
      set(v){setFoodTotal(this,v)}
    });
  }
  return t;
}
resources.foodTypes={...FOOD_TYPES_INITIAL};
if(typeof resources.flour!=='number')resources.flour=0;
foodLedgerNormalize(resources);
p2.ensureResource('flour',0,Number.isFinite);
p2.ensureDelivery('flour',0);

// 面粉在途/地面批次汇总（不含资源账本本身）。
function pendingFlourAmount(){
  let n=0;
  for(const l of groundLots||[])if(l.kind==='flour'||l.foodKind==='flour')n+=Number(l.amount)||0;
  return n;
}

// 整体替换 P2-0 的默认 p2.food：已有调用点（45 返程、50 耗粮/新居民/狼袭、30 拆除钳制、10 成本、60 离线）全部走这里。
p2.food={
  add(kind,amt,store,lot){
    const t=resources.foodTypes,amount=Number(amt);
    if(!Number.isFinite(amount)||amount<=0)return 0;
    let gain=0;
    for(const dest of store===undefined?[null,...granaries()]:[store]){
      // 共享容量必须把其他成品/面粉/机内/在途预留与本次已入账的 gain 一并扣除；
      // 多仓循环里不能每个仓都拿到同一份未扣 gain 的 globalLeft。
      const cap=dest?storageCapacity(dest):depotFoodCapacity;
      const room=lot
        ? cap-storedFood(dest)-storedFlour(dest)-reservedFood(dest,lot)
        : storageRoom(dest);
      const globalLeft=Math.max(0,foodCap()-resources.food-(resources.flour||0)-buildingInputTotal('flour')-millGrainTotal()-reservedFood(undefined,lot)-gain);
      const placed=Math.min(amount-gain,Math.max(0,room),globalLeft);
      if(dest&&placed>0)dest.foodStock=(dest.foodStock||0)+placed;
      gain+=placed;
      if(gain>=amount-1e-12)break;
    }
    if(!(gain>0))return 0;
    const k=FOOD_KINDS.includes(kind)?kind:'vegetable';
    t[k]=(Number(t[k])||0)+gain;
    return gain;
  },
  consume(amt){
    const t=resources.foodTypes,amount=Number(amt);
    if(!Number.isFinite(amount)||amount<=0)return 0;
    const need=Math.min(amount,foodTypesSum(t));
    let fromStores=need;
    for(const store of granaries()){
      if(fromStores<=0)break;
      const take=Math.min(storedFood(store),fromStores);
      store.foodStock=storedFood(store)-take;
      fromStores-=take;
    }
    return deductFoodTypes(t,need);
  },
  // 指定可食品类扣除；store 传入时精确从该仓（或中央堆场）的物理库存扣，保持账实一致。
  consumeKind(kind,amt,store){
    const t=resources.foodTypes,k=FOOD_KINDS.includes(kind)?kind:null,amount=Number(amt);
    if(!k||!Number.isFinite(amount)||amount<=0)return 0;
    const raw=Math.max(0,t[k]||0);
    if(!(raw>0))return 0;
    let need=Math.min(amount,raw),took=0;
    if(store!==undefined){
      const avail=storedFood(store);
      const take=Math.min(need,avail);
      if(take>1e-12){
        if(store)store.foodStock=storedFood(store)-take;
        took=take;
      }
    }else{
      let fromStores=need;
      for(const s of granaries()){
        if(fromStores<=0)break;
        const take=Math.min(storedFood(s),fromStores);
        s.foodStock=storedFood(s)-take;
        fromStores-=take;
        took+=take;
      }
      if(fromStores>1e-12)took+=fromStores; // 中央堆场部分由 resources.food 派生自动扣减
    }
    if(!(took>0))return 0;
    t[k]=Math.max(0,t[k]-took);
    return took;
  },
  kindFor(v){
    const job=v&&v.job;
    if(isField(job))return 'grain';
    if(job?.type==='mill'||job?.type==='hall')return 'flour';
    if(job?.type==='bakery')return 'bread';
    if(job&&job.type==='gather')return seasonIndex===2?'fruit':'vegetable';
    return 'vegetable';
  },
  readyGrain:readyGrainFood,
};

// 面粉独立物理库存（不可直接食用）。占仓容，由水磨/手磨产出，只供面包房消耗。
p2.flour={
  total(){return Math.max(0,Number(resources.flour)||0)+buildingInputTotal('flour')+buildingInputIncomingTotal('flour')},
  pending(){return pendingFlourAmount()},
  add(amt,store,lot){
    const amount=Number(amt);
    if(!Number.isFinite(amount)||amount<=0)return 0;
    let gain=0;
    for(const dest of store===undefined?[null,...granaries()]:[store]){
      const cap=dest?storageCapacity(dest):depotFoodCapacity;
      const room=lot
        ? cap-storedFood(dest)-storedFlour(dest)-reservedFood(dest,lot)
        : storageRoom(dest);
      const globalRoom=foodCap()-resources.food-(resources.flour||0)-buildingInputTotal('flour')-millGrainTotal()-reservedFood(undefined,lot)-gain;
      const placed=Math.min(amount-gain,Math.max(0,room),Math.max(0,globalRoom));
      if(placed<=1e-12)continue;
      if(dest)dest.flourStock=(dest.flourStock||0)+placed;
      gain+=placed;
      if(gain>=amount-1e-12)break;
    }
    if(!(gain>0))return 0;
    resources.flour=(resources.flour||0)+gain;
    return gain;
  },
  consume(amt,store){
    const need=Math.min(Number(amt)||0,Math.max(0,Number(resources.flour)||0));
    if(!(need>0))return 0;
    let took=0;
    if(store!==undefined){
      const avail=storedFlour(store);
      took=Math.min(need,avail);
      if(store&&took>0)store.flourStock=Math.max(0,storedFlour(store)-took);
    }else{
      let rem=need;
      for(const s of granaries()){
        if(rem<=1e-12)break;
        const take=Math.min(storedFlour(s),rem);
        if(take>1e-12){s.flourStock=Math.max(0,storedFlour(s)-take);rem-=take;took+=take;}
      }
      if(rem>1e-12)took+=rem;
    }
    if(!(took>0))return 0;
    resources.flour=Math.max(0,(resources.flour||0)-took);
    return took;
  },
};

// 读档后迁移：旧粮仓的 rawGrain 物理库存并入该仓 foodStock；旧来源批次语义校正。
p2.afterLoad.push(function(){
  for(const store of granaries()){
    if(Object.prototype.hasOwnProperty.call(store,'rawGrain')){
      const raw=Math.max(0,Number(store.rawGrain)||0);
      if(raw>0){
        // 旧粮仓原粮是独立于 foodTypes 的另一本库存：现在原粮可直接食用，
        // 物理上并入该仓 foodStock，账本上并入唯一的 foodTypes.grain（只迁一次）。
        store.foodStock=(store.foodStock||0)+raw;
        resources.foodTypes.grain=(Number(resources.foodTypes.grain)||0)+raw;
      }
      delete store.rawGrain;
    }
  }
  for(const l of groundLots){
    if(l.source==='bakery'&&l.kind==='food'&&l.foodKind==='grain'){
      l.foodKind='bread';
      delete l.bread;
    }
  }
});

// 总览页「食物构成」独立行（在「中央堆场」之后）。
p2.pages.overviewLines.push(function(){
  const t=resources.foodTypes;
  const show=k=>Number.isFinite(t[k])?Math.max(0,t[k]).toFixed(1):'0.0';
  const flour=Math.max(0,Number(resources.flour)||0).toFixed(1);
  return `食物构成 · ${FOOD_KINDS.map(k=>`${FOOD_KIND_LABELS[k]} ${show(k)}`).join(' / ')} · 面粉 ${flour}（非即食）`;
});
p2.pages.overviewLines[p2.pages.overviewLines.length-1].overviewRow='food-types';

// 建造页农田/采集小屋说明补品类。
const _gatherRow=p2.pages.newBuild.find(r=>r[0]==='gather');
if(_gatherRow)_gatherRow[3]='需靠近森林，不受季节影响地生产食物（春/夏/冬产蔬菜，秋季产水果）';
p2.pages.productionDesc.farm='春播秋收，原粮收割后可直接食用或送入水磨/手磨磨成面粉';
p2.pages.productionDesc.gather='每批基础采集 3 食物，受共享林食季额度限制；工具仅缩短工时（满6秒、徒手约9.23秒；正常幸福），运回堆场（春/夏/冬为蔬菜，秋季为水果）';
