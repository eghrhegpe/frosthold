// ===== P2-0：Phase 2 扩展钩子（共享接线层，空钩子时行为与 Phase 1 完全一致） =====
// Phase 2 的每个切片（2.1 工具 / 2.2 食物品类 / 2.4 狩猎小屋）只新增自己的 src/1N-p2-*.js，
// 在下面的空表上注册建筑、工种、页面与界面，不改 10/30/45/50/60/70 这些共享文件。
// 文件按名拼接、同一作用域：src/11-p2-hooks.js 先于 12/13/14 执行，也先于 20~70 的顶层代码执行。
//
// ── 在 10-defs-buildings.js 生效的钩子 ────────────────────────────────────────────────
// p2.placeRules[type] = (x,z,rot,cells) => boolean
//      canPlace 完成基础检查（领土/水域/坡度等）后追加的放置条件；返回 false 即不能放。
// p2.meshes[type] = (g, api) => void
//      makeBuilding 的新体块分支（替代默认的通用小屋体块）。api = { box, roofMesh, wood, roof, mats }：
//        box(w,h,d,mat,px,py,pz)       往建筑组 g 里加一个 Box（自动 cast/receive shadow）
//        roofMesh(w,h,d,mat,px,py,pz)  加一个四坡尖顶（userData.stage='roof'，施工进度 <62% 时隐藏）
//        wood / roof                    常用材质（= mats.wood / mats.roof；其他材质都在 api.mats 里）
//      建筑占地轮廓线、工地占位由 makeBuilding / makeConstructionSite 统一处理，这里只搭主体。
// buildingDefs[type] / SEASON_YIELD 等常量直接在自己的文件里 Object.assign / push 即可。
//
// ── 在 45-villager-ai.js 生效的钩子 ──────────────────────────────────────────────────
// p2.jobs[type] = { canAssign(b,v) => boolean, work(v,b) => boolean }
//      注册后该 type 自动成为生产工种：nearestJob 会考虑它（canAssign 返回 false 的岗位不招人），
//      working 状态里 v.wait>=6 时调用 work(v,b)。work 返回 true 表示完成了一个生产周期，
//      共享层随后自动调用 p2.afterCycle(v,b)；条件不足返回 false，村民留在原地下一 tick 重试。
//      开工条件不满足（如森林/岩石被采光）由 work 自己 releaseVillager(v)（或做等价清理）+ message 提示。
// p2.deliver[carry] = (v) => void
//      v.state==='return' 且 v.carry 命中该键时，优先于内置的 food/wood/firewood/stone 处理。
//      记账后调用 p2.finishReturn(v)（共享层在其后还会再调一次，幂等）；额外携带字段（如 v.carryLeather）自行清零。
// p2.finishReturn(v)   清空 v.carry/v.carryAmount、隐藏 v.cargo、从岗位名册移除并回到 idle。
// p2.yieldMult(v,b)    生产周期产量倍率。默认 (v,b)=>1。2.1 覆盖为按工具覆盖率连续计算：
//      0.65 + 0.35 × min(1, tools / 需工具岗位数)（无此类岗位时为 1）。
//      内置 farm/lumber/woodcutter/gather 与新增工种都从这里取倍率（输入消耗不打折，只乘产出）。
// p2.afterCycle(v,b)   每个完成的生产周期后的副作用，默认空函数。2.1 覆盖为工具损耗。
//      内置 4 种只在真正产出并返程时调用；p2.jobs 注册的工种在 work 返回 true 时由共享层调用。
// p2.workInterval(v)   完成一个生产周期需要的工作秒数，默认 ()=>6：45 的 working 分支用 v.wait>=p2.workInterval(v) 判定。
//      2.3 覆盖为：幸福 <30 时 9 秒（摸鱼），否则 6 秒。
// p2.wellbeingStep(dt) 每 tick 的世界推进钩子，默认空函数：50 在耗粮、耗柴之后调用。2.3 用它让 health/happiness 向目标漂移。
// p2.isJobType(type)   true = 内置 4 种生产建筑之一，或已注册在 p2.jobs 里的工种。
//
// ── 食物统一入口 p2.food（覆盖全部食物加减） ─────────────────────────────────────────
// p2.food.add(kind,amt) => 实际入库量 gain   上限是 foodCap()，超出上限的部分不入库。
// p2.food.consume(amt)  => 实际扣除量 took   最多扣到 0。
// p2.food.clamp()       => 超出食物的损耗量  超上限时扣到上限并返回损耗量，否则 0。
// p2.food.kindFor(v)    => 品类键           返程 'food' 携带物入账时调用：默认 'food'（不分品类）。
//      2.2 整体替换 p2.food = { add, consume, clamp, kindFor }：resources.food 仍是总量，
//      另维护 resources.foodTypes={grain,vegetable,protein,fruit}，每次操作后 sum(foodTypes)===resources.food。
//      默认实现只加减 resources.food 总量、忽略 kind。
// 已接线的调用点：45 返程食物、50 日常耗粮/新居民 10/狼袭 12、30 扩张 15 与拆除后钳制、10 建筑食物成本、
//      （60 的离线结算已于 2026-12-29 移除，读档不再补发任何食物。）
//
// ── 在 70-pages.js / 30-bootstrap-input.js 生效的钩子 ────────────────────────────────
// p2.addBuildButton(type,label)   在 #buildbar 的「↻ 旋转」前插入 <button data-build="type">label</button>；
//      30-bootstrap-input 随后会给所有 [data-build] 统一绑定点击（进入对应放置模式）。
// p2.pages.newBuild               建造页「新建建筑」行：数组，每项 [type, 名称, 成本文案, 说明]。
//      修改已有行：const row=p2.pages.newBuild.find(r=>r[0]==='farm'); row[3]=…；
//      新增一行：p2.pages.newBuild.push([type, 名称, 成本文案, 说明])。
// p2.pages.productionTypes        追加的非基础生产 type（并入建造页「生产建筑管理」与居民页岗位白名单/在岗统计）。
// p2.pages.productionDesc[type]   建造页生产行里的说明文案（不填则沿用内置文案）。
// p2.pages.overviewLines          函数数组，每个返回一行文本；总览页在「中央堆场」行之后逐行追加
//      <div class="pageSection">…</div>（不改「中央堆场」行本身）。
// p2.isProductive(type)           true = 内置 4 种生产建筑之一，或已加入 p2.pages.productionTypes。
//
// ── 在 60-persistence-loop.js 生效的钩子 ────────────────────────────────────────────
// p2.afterLoad = [fn, …]           load() 读完存档（含建筑恢复与离线结算）后依次调用：旧存档缺省字段回填。
//      注意：resources 对象在 load() 里会被存档对象整体替换，所以「新开局初始值」要在自己文件顶部直接写
//      resources.xxx / deliveries.xxx；p2.afterLoad 只负责读档后的回填与迁移。save() 原样保存 resources/deliveries。
const p2={
  placeRules:{},
  jobs:{},
  deliver:{},
  yieldMult:(v,b)=>1,
  afterCycle:(v,b)=>{},
  workInterval:(v)=>6,
  wellbeingStep:(dt)=>{},
  food:{
    add(kind,amt){const gain=Math.min(amt,Math.max(0,foodCap()-resources.food));resources.food+=gain;return gain},
    consume(amt){const took=Math.min(resources.food,Math.max(0,amt));resources.food-=took;return took},
    clamp(){const cap=foodCap();if(resources.food>cap){const spoiled=resources.food-cap;resources.food=cap;return spoiled}return 0},
    kindFor(v){return 'food'},
  },
  pages:{
    newBuild:[
      ['house','民居','25 木材','提高人口上限并吸引新居民'],
      ['farm','农田','20 木材','安排居民生产食物并提高食物储备上限'],
      ['lumber','伐木场','30 木材','靠近森林布置'],
      ['woodcutter','劈柴场','15 木材','把木材劈成木柴，冬季取暖用'],
      ['gather','采集小屋','10 木材','需靠近森林，不受季节影响地生产食物'],
      ['watch','哨塔','35 木材 + 10 石料','自动射击靠近聚落的狼群'],
    ],
    productionTypes:[],
    productionDesc:{},
    overviewLines:[],
  },
  meshes:{},
  afterLoad:[],
  baseProductive:['farm','lumber','woodcutter','gather'],
};
p2.finishReturn=function(v){v.carry=null;v.carryAmount=0;v.cargo.visible=false;if(v.job){v.job.workers=v.job.workers.filter(w=>w!==v);v.job=null}v.state='idle'};
p2.isProductive=type=>p2.baseProductive.includes(type)||p2.pages.productionTypes.includes(type);
p2.isJobType=type=>p2.baseProductive.includes(type)||!!p2.jobs[type];
p2.addBuildButton=(type,label)=>{$('buildbar').querySelector('#rotate').insertAdjacentHTML('beforebegin',`<button data-build="${type}">${label}</button>`)};
p2.overviewExtraHtml=()=>p2.pages.overviewLines.map(fn=>`<div class="pageSection">${fn()}</div>`).join('');
