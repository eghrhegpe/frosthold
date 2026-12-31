// ===== 切片 2.2：食物四品类（foodTypes） =====
// 契约见 docs/banished-remake-plan.md「2.2 任务卡：食物分品类（foodTypes）」。
// 唯一可变账本是 resources.foodTypes={grain,vegetable,protein,fruit}；resources.food 是派生总量视图
// （enumerable getter 求和；旧代码/测试直接写总量时按原口径分配到品类，但不再保存第二份库存）。
// 旧存档（food 标量，或 food 标量 + foodTypes）只在 load() 边界由 foodLedgerNormalize() 迁移。
const FOOD_KINDS=['grain','vegetable','protein','fruit'];
const FOOD_KIND_LABELS={grain:'谷物',vegetable:'蔬菜',protein:'肉类',fruit:'水果'};
const FOOD_TYPES_INITIAL={grain:36,vegetable:30,protein:20,fruit:0};

function foodTypesComplete(t){
  return !!t&&typeof t==='object'&&FOOD_KINDS.every(k=>typeof t[k]==='number'&&Number.isFinite(t[k]));
}
function foodTypesSum(t){let s=0;for(const k of FOOD_KINDS)s+=t[k];return s}
// 优先消耗：每次从当前存量最多的品类扣，并列按 grain→vegetable→protein→fruit 选前者，扣完再选下一个。
function deductFoodTypes(t,amount){
  let need=Math.max(0,Number(amount)||0),took=0;
  while(need>0){
    let bi=0,bv=t[FOOD_KINDS[0]];
    for(let i=1;i<FOOD_KINDS.length;i++){const v=t[FOOD_KINDS[i]];if(v>bv){bv=v;bi=i}}
    if(!(bv>0))break;
    const take=Math.min(bv,need);
    t[FOOD_KINDS[bi]]-=take;
    if(!(t[FOOD_KINDS[bi]]>0))t[FOOD_KINDS[bi]]=0;
    took+=take;need-=take;
  }
  return took;
}
function setFoodTotal(obj,target){
  const t=obj.foodTypes;
  const n=Number.isFinite(Number(target))?Math.max(0,Number(target)):0;
  const diff=n-foodTypesSum(t);
  if(diff>1e-9)t.vegetable+=diff;
  else if(diff<-1e-9){
    const beforeGrain=t.grain;
    deductFoodTypes(t,-diff);
    const grainUsed=Math.max(0,beforeGrain-t.grain);
    if(grainUsed>0&&(resources.breadStock||0)>0)resources.breadStock=Math.max(0,resources.breadStock-grainUsed);
  }
}
// 只在开局与 load() 边界调用：把旧档标量 food / 旧双账本规整为唯一 foodTypes 账本，并装上派生总量视图。
function foodLedgerNormalize(obj){
  let t=obj.foodTypes;
  if(!foodTypesComplete(t)){
    const f=Math.max(0,Number(obj.food)||0);
    t={grain:0,vegetable:f,protein:0,fruit:0};
  }else{
    t={grain:t.grain,vegetable:t.vegetable,protein:t.protein,fruit:t.fruit};
    for(const k of FOOD_KINDS)t[k]=Number.isFinite(t[k])&&t[k]>0?t[k]:0;
  }
  obj.foodTypes=t;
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
foodLedgerNormalize(resources);

// 整体替换 P2-0 的默认 p2.food：已有调用点（45 返程、50 耗粮/新居民/狼袭、30 拆除钳制、10 成本、60 离线）全部走这里。
p2.food={
  add(kind,amt,store,lot){
    const t=resources.foodTypes,amount=Number(amt);
    if(!Number.isFinite(amount)||amount<=0)return 0;
    let gain=0;
    for(const dest of store===undefined?[null,...granaries()]:[store]){
      // R5：lot（田间批次）分支的单仓账面容量统一走 storageCapacity()，
      // barn=30、granary=120；此前非空 dest 一律按 granaryCapacity=120 计算，
      // barn 在大批量直送时账面 room 偏松（全局 foodCap 仍兜底，不会超总上限）。
      const room=lot ? (dest?storageCapacity(dest):depotFoodCapacity)-storedFood(dest)-grainStock(dest) : storageRoom(dest);
      // 共享容量必须把其他成品/原粮/机内/在途预留与本次已入账的 gain 一并扣除；
      // 多仓循环里不能每个仓都拿到同一份未扣 gain 的 globalRoom。
      const globalLeft=Math.max(0,foodCap()-foodTypesSum(t)-totalGrain()-millGrainTotal()-reservedFood(undefined,lot)-gain);
      const placed=Math.min(amount-gain,Math.max(0,room),globalLeft);
      if(dest&&placed>0)dest.foodStock=(dest.foodStock||0)+placed;
      gain+=placed;
      if(gain>=amount)break;
    }
    if(!(gain>0))return 0;
    const k=FOOD_KINDS.includes(kind)?kind:'vegetable';
    t[k]+=gain;
    return gain;
  },
  // 可作面粉/口粮原料的谷物量 = 谷物总量 - 面包存量（面包不能反向当面粉再烘焙，避免自循环）。
  flourAvailable(){
    const grain=Math.max(0,resources.foodTypes?.grain||0);
    return Math.max(0,grain-Math.min(resources.breadStock||0,grain));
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
    const beforeGrain=t.grain;
    const took=deductFoodTypes(t,need);
    const grainUsed=Math.max(0,beforeGrain-t.grain);
    if(grainUsed>0&&(resources.breadStock||0)>0)resources.breadStock=Math.max(0,resources.breadStock-grainUsed);
    return took;
  },
  // 指定品类扣除（如面包房消耗面粉/谷物）；与 consume 一样同步扣减粮仓物理存量，保持账实一致。
  // 扣 grain 时只允许扣“非面包”的谷物部分（flourAvailable），不消耗 breadStock。
  consumeKind(kind,amt){
    const t=resources.foodTypes,k=FOOD_KINDS.includes(kind)?kind:null,amount=Number(amt);
    if(!k||!Number.isFinite(amount)||amount<=0)return 0;
    const raw=Math.max(0,t[k]||0);
    const avail=k==='grain'?Math.max(0,raw-Math.min(resources.breadStock||0,raw)):raw;
    const need=Math.min(amount,avail);
    if(!(need>0))return 0;
    let fromStores=need;
    for(const store of granaries()){
      if(fromStores<=0)break;
      const take=Math.min(storedFood(store),fromStores);
      store.foodStock=storedFood(store)-take;
      fromStores-=take;
    }
    t[k]-=need;
    if(!(t[k]>0))t[k]=0;
    return need;
  },
  kindFor(v){
    const job=v&&v.job;
    if(isField(job)||job?.type==='mill'||job?.type==='hall'||job?.type==='bakery')return 'grain';
    if(job&&job.type==='gather')return seasonIndex===2?'fruit':'vegetable';
    return 'vegetable';
  },
};

// 读档后回填：缺 foodTypes 的旧存档全部记入 vegetable。超仓旧库存保留，消耗至上限以下才能继续入库。
p2.afterLoad.push(function(){
  let surplus=Math.max(0,storedFood(null)-depotFoodCapacity);
  for(const store of granaries()){
    if(store.foodStock!==undefined)continue;
    // R5：按仓型取容量（barn 30 / granary 120），旧逻辑对 barn 也用 120 上限。
    store.foodStock=Math.min(storageCapacity(store),surplus);
    surplus-=store.foodStock;
  }
});

// 总览页「食物构成」独立行（在「中央堆场」之后）。
p2.pages.overviewLines.push(function(){
  const t=resources.foodTypes;
  const show=k=>Number.isFinite(t[k])?Math.max(0,t[k]).toFixed(1):'0.0';
  return `食物构成 · ${FOOD_KINDS.map(k=>`${FOOD_KIND_LABELS[k]} ${show(k)}`).join(' / ')}`;
});
p2.pages.overviewLines[p2.pages.overviewLines.length-1].overviewRow='food-types';

// 建造页农田/采集小屋说明补品类。
const _gatherRow=p2.pages.newBuild.find(r=>r[0]==='gather');
if(_gatherRow)_gatherRow[3]='需靠近森林，不受季节影响地生产食物（春/夏/冬产蔬菜，秋季产水果）';
p2.pages.productionDesc.farm='春播秋收，谷物收割后暂放地面等待搬运';
p2.pages.productionDesc.gather='每 6 秒采集 3 食物并运回堆场（春/夏/冬为蔬菜，秋季为水果）';
