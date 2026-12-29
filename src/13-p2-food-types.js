// ===== 切片 2.2：食物四品类（foodTypes） =====
// 契约见 docs/banished-remake-plan.md「2.2 任务卡：食物分品类（foodTypes）」。
// resources.food 仍是总库存（受 foodCap() 约束）；resources.foodTypes 固定四键
// {grain,vegetable,protein,fruit}，任意时刻四项有限、非负，且 sum(foodTypes)===resources.food。
// 新开局初始值直接写在这里：load() 会用存档里的 resources 对象整体替换，所以旧存档迁移放在 p2.afterLoad。
const FOOD_KINDS=['grain','vegetable','protein','fruit'];
const FOOD_KIND_LABELS={grain:'谷物',vegetable:'蔬菜',protein:'蛋白',fruit:'水果'};
const FOOD_TYPES_INITIAL={grain:36,vegetable:30,protein:20,fruit:0};
// foodTypes 作为 resources 上的非枚举属性维护：直接读取 resources.foodTypes 不变，
// 但 `{...resources}` 快照仍保持原有扁平数值结构（已有审计脚本/日志依赖这一点）；save() 通过 toJSON 正常落盘。
function installFoodTypes(fallback){
  const obj=resources;
  let t=Object.prototype.hasOwnProperty.call(obj,'foodTypes')&&obj.foodTypes&&typeof obj.foodTypes==='object'?obj.foodTypes:{...fallback};
  Object.defineProperty(obj,'foodTypes',{enumerable:false,configurable:true,get(){return t},set(v){t=v}});
  if(!Object.prototype.hasOwnProperty.call(obj,'toJSON')){
    Object.defineProperty(obj,'toJSON',{enumerable:false,configurable:true,value(){return {...obj,foodTypes:t}}});
  }
  return t;
}
installFoodTypes(FOOD_TYPES_INITIAL);
resources.food=86;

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
// 保证 foodTypes 结构完整、数值合法且与 resources.food 守恒；返回当前的 foodTypes 引用。
function syncFoodTypes(){
  // load() 会用存档对象整体替换 resources：每次操作先确保当前对象上的属性形态正确。
  // 新对象若缺少 foodTypes（旧存档），先把现有 resources.food 全部记入 vegetable（其余三项 0）。
  if(!Object.getOwnPropertyDescriptor(resources,'foodTypes')?.get){
    installFoodTypes({grain:0,vegetable:Math.max(0,Number(resources.food)||0),protein:0,fruit:0});
  }
  let t=resources.foodTypes;
  if(!foodTypesComplete(t)){
    // 旧存档/残缺对象：现有食物全部记入 vegetable，其余三项 0（不凭空多出品类的食物）。
    const f=Math.max(0,Number(resources.food)||0);
    resources.foodTypes=t={grain:0,vegetable:f,protein:0,fruit:0};
    resources.food=f;
  }
  for(const k of FOOD_KINDS){const v=t[k];t[k]=Number.isFinite(v)&&v>0?v:0}
  // 外部直接改写 resources.food（测试/旧数据）时，把差额并入或按优先规则扣自品类，恢复守恒。
  const target=Number.isFinite(resources.food)?Math.max(0,resources.food):0;
  const diff=target-foodTypesSum(t);
  if(diff>1e-9)t.vegetable+=diff;
  else if(diff<-1e-9)deductFoodTypes(t,-diff);
  resources.food=foodTypesSum(t);
  return t;
}

// 整体替换 P2-0 的默认 p2.food：已有调用点（45 返程、50 耗粮/新居民/狼袭、30 拆除钳制、10 成本、60 离线）全部走这里。
p2.food={
  add(kind,amt,store,lot){
    const t=syncFoodTypes();
    const amount=Number(amt);
    if(!Number.isFinite(amount)||amount<=0)return 0;
    let gain=0;
    for(const dest of store===undefined?[null,...granaries()]:[store]){
      // R5：lot（田间批次）分支的单仓账面容量统一走 storageCapacity()，
      // barn=30、granary=120；此前非空 dest 一律按 granaryCapacity=120 计算，
      // barn 在大批量直送时账面 room 偏松（全局 foodCap 仍兜底，不会超总上限）。
      const room=lot ? (dest?storageCapacity(dest):depotFoodCapacity)-storedFood(dest)-grainStock(dest) : storageRoom(dest);
      const placed=Math.min(amount-gain,Math.max(0,room),Math.max(0,foodCap()-resources.food-gain));
      if(dest&&placed>0)dest.foodStock=(dest.foodStock||0)+placed;
      gain+=placed;
      if(gain>=amount)break;
    }
    if(!(gain>0))return 0;
    const k=FOOD_KINDS.includes(kind)?kind:'vegetable';
    t[k]+=gain;
    resources.food=foodTypesSum(t);
    return gain;
  },
  consume(amt){
    const t=syncFoodTypes();
    const amount=Number(amt);
    if(!Number.isFinite(amount)||amount<=0)return 0;
    const need=Math.min(amount,resources.food);
    let fromStores=need;
    for(const store of granaries()){
      if(fromStores<=0)break;
      const take=Math.min(storedFood(store),fromStores);
      store.foodStock=storedFood(store)-take;
      fromStores-=take;
    }
    const took=deductFoodTypes(t,need);
    resources.food=foodTypesSum(t);
    return took;
  },
  kindFor(v){
    const job=v&&v.job;
    if(isField(job)||job?.type==='mill'||job?.type==='hall')return 'grain';
    if(job&&job.type==='gather')return seasonIndex===2?'fruit':'vegetable';
    return 'vegetable';
  },
};

// 读档后回填：缺 foodTypes 的旧存档全部记入 vegetable。超仓旧库存保留，消耗至上限以下才能继续入库。
p2.afterLoad.push(function(){
  syncFoodTypes();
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
  const t=foodTypesComplete(resources.foodTypes)?resources.foodTypes:{grain:0,vegetable:Math.max(0,Number(resources.food)||0),protein:0,fruit:0};
  const show=k=>Number.isFinite(t[k])?Math.max(0,t[k]).toFixed(1):'0.0';
  return `食物构成 · 谷物 ${show('grain')} / 蔬菜 ${show('vegetable')} / 蛋白 ${show('protein')} / 水果 ${show('fruit')}`;
});

// 建造页农田/采集小屋说明补品类。
const _gatherRow=p2.pages.newBuild.find(r=>r[0]==='gather');
if(_gatherRow)_gatherRow[3]='需靠近森林，不受季节影响地生产食物（春/夏/冬产蔬菜，秋季产水果）';
p2.pages.productionDesc.farm='春播秋收，谷物收割后暂放地面等待搬运';
p2.pages.productionDesc.gather='每 6 秒采集 3 食物并运回堆场（春/夏/冬为蔬菜，秋季为水果）';
