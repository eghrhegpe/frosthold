// ===== 学校/年龄模块（R4 原型，R5 起并入统一「人」实验）=====
// 本文件仍负责：年龄推进、入学/毕业、educated 产量倍率、学校建筑/工种/UI、
// resources.schoolState 年龄镜像与旧档迁移。开关与年龄真源的 R5 统一说明见下方
// “R5 统一「人」实验”注释块；旧 p2.schoolEnable()/p2.schoolDisable()/
// p2.schoolExperiment/resources.schoolExperiment 均为兼容别名。
// 关闭时：年龄不推进、不入学/毕业、产量倍率不包装、不注册建造页/总览/建造条 UI；
//   buildingDefs.school、p2.jobs.school、体块仍在加载时静态注册（无入口、placeBuilding 拦截），
//   仅为“开启后即可建”和“读档重建 school 建筑”做准备。默认路径不新增 rnd() 调用。
//
// 年龄口径：
//   v.age 为“已存活的模拟秒数”，与 gameTime 同单位；1 游戏年 = 4 季 × 90s = 360s。
//   学龄/岗位儿童判定 peopleIsChild = 开启且未毕业且 age<16*360；
//   毕业条件为在校学习累计 SCHOOL_STUDY_SECONDS（默认 24s，约 4 个默认 6s 工作周期）。
//   儿童满 16 岁仍未毕业则退学为普通成年劳力（educated 仍为 false）。
//
// 产量叠乘（p2.yieldMult 包装，仅在启用时安装）：
//   实际产出 = 基础产量 × η工具 × (educated ? 1.2 : 1)
//   η工具 来自 12-p2-tools.js 的 p2ToolMult（0.65 + 0.35×min(1, tools/需工具岗位数)）。
//   教育倍率在工具倍率“之后”乘上；乘法可交换，但实现顺序固定为先工具后教育。
//   学校教师周期不产生货物，也不计工具损耗与工具岗位分母（整合时建议把 'school'
//   加进 12-p2-tools.js 的排除名单，并删除本文件的工具函数/afterCycle 包装）。
//
// 存档：
//   60-persistence-loop.js 的 save() 不逐人序列化 villager（只存 homeHouses/readyTimes/farmPosts），
//   因此把 age/educated/enrolled/study 按村民下标镜像到 resources.schoolState（随 resources 入库），
//   load() 后经 p2.onLoad 在建筑重建之后、村民补齐之后按下标回填；缺字段时回退统一成年初始化。
//   R5 起开关规范键为 resources.peopleExperiment；旧 schoolExperiment/familyExperiment
//   读档时迁移为 true，旧档无任何开关键即视为关闭。

// ===== R5 统一「人」实验：年龄真源 + 学校 + 家庭/生育共用一个开关 =====
// R5 起，schoolExperiment/familyExperiment 不再是两份独立状态：唯一运行时开关是
// p2.people.enabled（持久化键 resources.peopleExperiment）。旧 p2.schoolEnable()/
// p2.schoolDisable()/p2.familySetEnabled(true|false) 与 resources.schoolExperiment/
// resources.familyExperiment 全部保留为兼容别名（读档迁移、旧测试与旧存档不变），
// 但模块内部的门控只允许走 peopleEnabled()/peopleIsChild() 等共享谓词。
//
// 年龄唯一真源是 v.age（存活模拟秒）；v.ageStage 只是由 age 派生的镜像字段，
// 家庭 profile 里的 ageStage 仅用于旧档读取。初始居民与新迁入者使用同一套成年
// 初始化（peopleInitialAgeYears）；家庭生育的孩子在出生时 age=0，随 age 推进成长。
const PEOPLE_AGE_YEARS=16;
const PEOPLE_YEAR_SECONDS=360;          // 1 游戏年 = 四季 × 90s
const PEOPLE_AGE_SECONDS=PEOPLE_AGE_YEARS*PEOPLE_YEAR_SECONDS;
const SCHOOL_AGE_YEARS=PEOPLE_AGE_YEARS;
const SCHOOL_YEAR_SECONDS=PEOPLE_YEAR_SECONDS;
const SCHOOL_AGE_SECONDS=PEOPLE_AGE_SECONDS;
const SCHOOL_STUDY_SECONDS=24;          // 毕业所需累计学习秒数（默认周期 6s → 4 个周期）
const SCHOOL_EDUCATED_MULT=1.2;
// 初始居民与新迁入者同一套确定性成年年龄（岁）：22 + 下标取模 9。
// R4 学校原型曾用 [30,25,14,9,6] 制造开局儿童；R5 统一后儿童由家庭生育产生，
// 初始 5 人全部成年（家庭配对/生育闭环需要），学校儿童由出生或显式赋龄产生。
function peopleInitialAgeYears(i){return 22+(Math.max(0,Number.isInteger(i)?i:0)%9);}

let _peopleRuntimeOn=false;
function peopleResourceOn(){
  try{
    return !!(typeof resources!=='undefined'&&resources&&(
      resources.peopleExperiment===true||
      resources.schoolExperiment===true||
      resources.familyExperiment===true));
  }catch(e){return false;}
}
// 运行时开关：enable 后置 _peopleRuntimeOn；读档迁移窗口（resources 已替换、
// onLoad 尚未跑）里旧资源键为 true 也视为开启，保证 load() 内 popCap 等包装正确。
function peopleEnabled(){return _peopleRuntimeOn||peopleResourceOn();}

p2.schoolStats={enrolled:0,graduated:0,dropout:0};

// ---- 建筑定义（静态；关闭时无 UI 入口且 placeBuilding 拦截）----
Object.assign(buildingDefs,{
  school:{label:'学校',cost:{wood:30,stone:10},w:3,d:3,
    desc:'3×3，1 个教师岗位。16 岁以下儿童入学，累计学习后毕业；受教育工人产量 +20%（实验原型，默认关闭）。',
    jobs:1},
});

// 简易学校体块：校舍 + 钟楼（复用现有材质，无新依赖）。
p2.meshes.school=(g,{box,roofMesh,wood,roof,mats})=>{
  box(2.32,.1,2.02,mats.soil,0,.05,0);
  box(2.12,1.12,1.82,wood,0,.61,0);
  box(2.28,.14,1.98,mats.gold,0,1.16,0);
  roofMesh(2.38,.82,2.06,roof,0,1.52,0);
  box(.42,.8,.12,mats.dark,0,.42,.92);
  for(const sx of [-.62,.62])box(.34,.34,.06,mats.dark,sx,.72,.91);
  box(.34,.86,.34,wood,0,1.72,0);
  box(.52,.12,.52,mats.gold,0,2.18,0);
  box(.15,.15,.15,mats.gold,0,2.31,0);
};

// ---- 年龄 / 学龄判定（v.age 为唯一真源；ageStage 为派生镜像）----
function schoolAgeYears(v){return Number.isFinite(v?.age)?v.age/SCHOOL_YEAR_SECONDS:null}
function peopleAgeYears(v){return schoolAgeYears(v);}
// 纯年龄口径：未满 16 岁即为未成年（与是否毕业无关；毕业是岗位/学制口径）。
function peopleIsMinor(v){
  return !!v&&Number.isFinite(v.age)&&v.age<PEOPLE_AGE_SECONDS;
}
// 成年判定：年龄缺失时按成年兜底（旧档/未初始化村民不被误判为儿童）。
function peopleIsAdult(v){
  return !!v&&(!Number.isFinite(v.age)||v.age>=PEOPLE_AGE_SECONDS);
}
// 学龄/岗位儿童：实验开启、未毕业且未满 16 岁。educated 的未成年人可上岗
// （R4 既有语义：提前毕业即按工人对待）。家庭旧的 ageStage==='child' 门控
// 已收敛到本谓词（见 45-villager-ai.js）。
function peopleIsChild(v){
  if(!peopleEnabled()||!v||v.educated)return false;
  return peopleIsMinor(v);
}
function schoolIsChild(v){return peopleIsChild(v);}
// 派生 ageStage：仅在 age 有限时写入；关闭/未初始化时返回 undefined，
// 避免默认关闭路径凭空新增 v.ageStage 字段。
function peopleAgeStage(v){
  if(!v||!Number.isFinite(v.age))return undefined;
  return v.age<PEOPLE_AGE_SECONDS?'child':'adult';
}
function peopleSyncStage(v){
  if(!v||!Number.isFinite(v.age))return v;
  v.ageStage=peopleAgeStage(v);
  return v;
}
function peopleInitAge(v,idx,opts={}){
  if(!v)return v;
  if(!Number.isFinite(v.age)){
    if(opts.child)v.age=0;
    else {
      const i=Number.isInteger(idx)?idx:villagers.indexOf(v);
      v.age=peopleInitialAgeYears(i)*SCHOOL_YEAR_SECONDS;
    }
  }
  if(typeof v.educated!=='boolean')v.educated=false;
  if(typeof v.enrolled!=='boolean')v.enrolled=false;
  if(!Number.isFinite(v.study))v.study=0;
  peopleSyncStage(v);
  return v;
}
function schoolInitAge(v,idx,adult=false){
  // R5：adult 参数保留兼容，但初始与迁入使用同一套成年公式；
  // 家庭出生的孩子由 familySpawnVillager 显式置 age=0（{child:true}）。
  return peopleInitAge(v,idx,{adult});
}
function schoolBackfill(){villagers.forEach((v,i)=>schoolInitAge(v,i))}

// 新居民（增长/教程迁入）在开启后获得成年年龄；家庭生育的孩子由 22-family.js
// 的 spawn 包装在更内层先置 age=0，这里的 peopleInitAge 见 age 已有限即跳过。
// 包装随开关安装/卸载，默认关闭时 spawnVillager 与原函数完全一致。
let _schoolOrigSpawnVillager=null;
function schoolInstallSpawnWrap(){
  if(_schoolOrigSpawnVillager)return;
  _schoolOrigSpawnVillager=spawnVillager;
  spawnVillager=function(...args){
    const v=_schoolOrigSpawnVillager.apply(this,args);
    if(peopleEnabled())schoolInitAge(v,undefined,true);
    return v;
  };
}
function schoolUninstallSpawnWrap(){
  if(!_schoolOrigSpawnVillager)return;
  spawnVillager=_schoolOrigSpawnVillager;
  _schoolOrigSpawnVillager=null;
}

// 最年长的可入学儿童（确定性：年龄降序，同龄按村民下标）。
function schoolEligibleChild(){
  let pick=null;
  for(let i=0;i<villagers.length;i++){
    const v=villagers[i];
    if(v.educated||v.enrolled||!schoolIsChild(v))continue;
    if(!pick||v.age>pick.age)pick=v;
  }
  return pick;
}

// ---- 教师工种：每周期招收/培养一名儿童 ----
// canAssign：教师必须是成年人（学龄儿童不能当老师）；初期没有毕业生也允许普通成人任教。
p2.jobs.school={
  canAssign(b,v){
    if(!peopleEnabled())return false;
    if(!v||schoolIsChild(v))return false;
    return true;
  },
  work(v,b){
    if(!peopleEnabled())return false;
    // 优先推进已在校、且仍未满 16 岁的学生。
    let student=villagers.find(w=>w.enrolled&&!w.educated&&schoolIsChild(w));
    if(!student){
      student=schoolEligibleChild();
      if(student){
        // 兜底：儿童理论上不持有生产岗；若开启前已在施工/搬运，先释放。
        if(student.job&&typeof releaseVillager==='function')releaseVillager(student);
        student.enrolled=true;
        student.study=0;
        if(b)b.schoolStudent=student;
        p2.schoolStats.enrolled++;
      }
    }
    if(!student)return false; // 没有可教的孩子：本周期空转（不耗工具、不产生货物）。
    const interval=typeof p2.workInterval==='function'?p2.workInterval(v):6;
    student.study=(student.study||0)+interval;
    if(student.study>=SCHOOL_STUDY_SECONDS){
      student.educated=true;
      student.enrolled=false;
      student.study=0;
      if(b)b.schoolStudent=null;
      p2.schoolStats.graduated++;
    }
    // 教师不随周期释放（无货物运输），手动重置工作计时，避免下一 tick 重复结算。
    v.wait=0;
    return true;
  },
};

// ---- 年龄推进 + 超龄退学（有序 tick 订阅，默认关闭时立即返回）----
p2.onStep(function schoolAgeStep(dt){
  if(!peopleEnabled())return;
  // 没有已完工且未暂停的学校时（拆除/停工），在校儿童退回空闲；学习进度清零，
  // 避免学校消失后仍永久挂着 enrolled。
  const hasActiveSchool=buildings.some(b=>b.type==='school'&&b.progress>=1&&b.active!==false);
  for(const v of villagers){
    if(Number.isFinite(v.age)){
      v.age+=dt;
      peopleSyncStage(v); // age 是唯一真源，跨 16 岁时同步派生 ageStage
    }
    if(v.enrolled&&!v.educated){
      // 满 16 岁仍未毕业：退学，转为普通成年劳力（educated 保持 false）。
      if(!schoolIsChild(v)){
        v.enrolled=false;v.study=0;p2.schoolStats.dropout++;
      }else if(!hasActiveSchool){
        v.enrolled=false;v.study=0;
      }
    }
  }
  schoolSyncState();
});

// ---- 存档镜像：resources.schoolState（save 整对象序列化；load 后按下标回填）----
function schoolSyncState(){
  if(!peopleEnabled())return; // 默认关闭/已关闭时不写镜像，保证默认存档无新字段
  if(typeof resources==='undefined'||!resources)return;
  resources.schoolState={
    ages:villagers.map(v=>Number.isFinite(v.age)?+v.age.toFixed(3):null),
    educated:villagers.map(v=>!!v.educated),
    enrolled:villagers.map(v=>!!v.enrolled),
    study:villagers.map(v=>+(v.study||0).toFixed(3)),
  };
}
function schoolRestoreState(){
  const st=resources&&resources.schoolState;
  if(st&&Array.isArray(st.ages)){
    villagers.forEach((v,i)=>{
      if(Number.isFinite(st.ages[i]))v.age=st.ages[i];
      v.educated=!!st.educated?.[i];
      v.enrolled=!!st.enrolled?.[i];
      v.study=Number.isFinite(st.study?.[i])?st.study[i]:0;
      peopleSyncStage(v);
    });
  }else{
    // 无 schoolState（典型：旧 R4 家庭档）：先按成年回填；家庭儿童的真实年龄
    // 由 22-family.js 的 familyRestore 依据 familyState/出生时间修正。
    schoolBackfill();
  }
}

// ---- 工具倍率/损耗/岗位分母包装（仅启用时安装，关闭时完全还原）----
let _schoolYieldBase=null,_schoolAfterBase=null,_schoolToolPostsBase=null;
let _schoolToolsPostsApi=null,_schoolHooksInstalled=false;
function schoolInstallHooks(){
  if(_schoolHooksInstalled)return;
  _schoolHooksInstalled=true;
  schoolInstallSpawnWrap();
  _schoolYieldBase=p2.yieldMult;
  p2.yieldMult=function(v,b){
    const m=_schoolYieldBase(v,b);
    if(peopleEnabled()&&v&&v.educated)return m*SCHOOL_EDUCATED_MULT;
    return m;
  };
  _schoolAfterBase=p2.afterCycle;
  p2.afterCycle=function(v,b){
    if(b&&b.type==='school')return; // 教师授课不消耗工具
    return _schoolAfterBase(v,b);
  };
  if(typeof p2ToolPosts==='function'){
    _schoolToolPostsBase=p2ToolPosts;
    p2ToolPosts=function(){
      let n=_schoolToolPostsBase();
      for(const b of buildings){
        if(b&&b.type==='school'&&b.progress>=1&&b.active!==false){
          const cap=Math.min(maxJobs(b)??0,b.staffLimit??buildingDefs.school.jobs??0);
          n-=cap;
        }
      }
      return Math.max(0,n);
    };
    if(p2.tools&&typeof p2.tools.posts==='function'){
      _schoolToolsPostsApi=p2.tools.posts;
      p2.tools.posts=function(){return p2ToolPosts();};
    }
  }
}
function schoolUninstallHooks(){
  if(!_schoolHooksInstalled)return;
  _schoolHooksInstalled=false;
  schoolUninstallSpawnWrap();
  if(_schoolYieldBase)p2.yieldMult=_schoolYieldBase;
  if(_schoolAfterBase)p2.afterCycle=_schoolAfterBase;
  if(_schoolToolPostsBase&&typeof p2ToolPosts==='function')p2ToolPosts=_schoolToolPostsBase;
  if(_schoolToolsPostsApi&&p2.tools)p2.tools.posts=_schoolToolsPostsApi;
  _schoolYieldBase=_schoolAfterBase=_schoolToolPostsBase=_schoolToolsPostsApi=null;
}

// ---- UI 注册（仅启用时；关闭时建造页/生产管理/总览/建造条均无学校）----
function schoolRegisterUI(){
  if(!p2.pages.newBuild.some(r=>r[0]==='school')){
    p2.pages.newBuild.push(['school','学校','30 木材 + 10 石料',
      '3×3，1 个教师岗位。16 岁以下儿童入学，累计学习约 24 秒后毕业；受教育工人产量 +20%（实验功能，默认关闭）。']);
  }
  if(!p2.pages.productionTypes.includes('school'))p2.pages.productionTypes.push('school');
  p2.pages.productionDesc.school='学校：教师每周期招收或培养一名儿童，累计约 24 秒毕业；毕业工人产量 ×1.2（与工具倍率叠乘）。';
  if(!p2.pages.overviewLines.some(fn=>fn.__schoolLine)){
    const line=function schoolOverviewLine(){
      const kids=villagers.filter(v=>schoolIsChild(v)).length;
      const enrolled=villagers.filter(v=>v.enrolled).length;
      const grad=villagers.filter(v=>v.educated).length;
      return `学校（实验）· 在校 ${enrolled} / 学龄儿童 ${kids} / 已毕业 ${grad}（受教育产量 ×1.2）`;
    };
    line.__schoolLine=true;
    p2.pages.overviewLines.push(line);
  }
  // 桌面建造条：30-bootstrap-input 在加载时已绑定既有按钮，这里补插并手动绑定。
  try{
    if(typeof document!=='undefined'&&document.querySelector){
      if(!document.querySelector('#buildbar [data-build="school"]')&&typeof p2.addBuildButton==='function'){
        p2.addBuildButton('school','🏫 学校 · 30木10石');
        const btn=document.querySelector('#buildbar [data-build="school"]');
        if(btn&&!btn.__schoolBound){
          btn.__schoolBound=true;
          btn.addEventListener('click',()=>{if(typeof setMode==='function')setMode('school');});
        }
      }
    }
  }catch(e){/* 无头环境无 DOM，忽略 */}
}
function schoolUnregisterUI(){
  p2.pages.newBuild=p2.pages.newBuild.filter(r=>r[0]!=='school');
  p2.pages.productionTypes=p2.pages.productionTypes.filter(t=>t!=='school');
  delete p2.pages.productionDesc.school;
  p2.pages.overviewLines=p2.pages.overviewLines.filter(fn=>!fn.__schoolLine);
}

// ---- 统一「人」实验开关（R5）----
// 唯一运行时状态：_peopleRuntimeOn + resources.peopleExperiment（旧键仅作镜像/迁移）。
// 开启时学校与家庭两套机制同时可用（家庭无民居时自然空转）；关闭时全部还原。
function peopleEnable(opts={}){
  if(peopleEnabled())return true;
  _peopleRuntimeOn=true;
  if(typeof resources!=='undefined'&&resources){
    resources.peopleExperiment=true;
    // 兼容旧脚本/旧测试：两个旧资源键同步为 true（它们不再是独立开关）。
    resources.schoolExperiment=true;
    resources.familyExperiment=true;
  }
  schoolInstallHooks();
  schoolRegisterUI();
  // 家庭侧的运行时接线（profile 初始化、宿舍建造按钮）；22 号文件加载后才有定义。
  if(typeof familyRuntimeEnable==='function'){
    try{familyRuntimeEnable();}catch(e){if(typeof console!=='undefined')console.error('[people] family enable failed:',e);}
  }
  if(!opts.fromLoad){
    schoolBackfill(); // 运行时开启：为已存在居民补成年年龄
  }
  schoolSyncState();
  return true;
}
function peopleDisable(){
  _peopleRuntimeOn=false;
  if(typeof resources!=='undefined'&&resources){
    // 关闭即删除三个开关键；schoolState/familyState 作为惰性存档数据保留，
    // 再次开启或读旧档时可恢复（与 R4 行为一致）。
    delete resources.peopleExperiment;
    delete resources.schoolExperiment;
    delete resources.familyExperiment;
  }
  schoolUninstallHooks();
  schoolUnregisterUI();
  return false;
}
function peopleSetEnabled(on){
  if(on===true)return peopleEnable();
  if(on===false)return peopleDisable();
  return peopleEnabled();
}
// 旧学校 API：保留为别名（继续可用，语义=统一 people 开关）。
function schoolEnable(opts={}){return peopleEnable(opts);}
function schoolDisable(){return peopleDisable();}

p2.people={
  get enabled(){return peopleEnabled();},
  enable:peopleEnable,
  setEnabled:peopleSetEnabled,
  disable:peopleDisable,
  isChild:peopleIsChild,
  isMinor:peopleIsMinor,
  isAdult:peopleIsAdult,
  ageYears:peopleAgeYears,
  ageStage:peopleAgeStage,
  initAge:peopleInitAge,
  syncStage:peopleSyncStage,
  sync:schoolSyncState,
  initialAgeYears:peopleInitialAgeYears,
  constants:{
    AGE_YEARS:PEOPLE_AGE_YEARS,
    YEAR_SECONDS:PEOPLE_YEAR_SECONDS,
    AGE_SECONDS:PEOPLE_AGE_SECONDS,
    STUDY_SECONDS:SCHOOL_STUDY_SECONDS,
    EDUCATED_MULT:SCHOOL_EDUCATED_MULT,
  },
};
// 任务指定的等价单入口（顶层函数式 API）。
p2.peopleEnabled=peopleEnabled;
p2.peopleEnable=peopleEnable;
p2.peopleSetEnabled=peopleSetEnabled;
p2.peopleDisable=peopleDisable;
p2.peopleSync=schoolSyncState;
p2.peopleIsChild=peopleIsChild;
// 旧 p2.schoolExperiment 改为只读/可写别名（setter 走统一开关），避免两份状态。
Object.defineProperty(p2,'schoolExperiment',{
  configurable:true,enumerable:true,
  get(){return peopleEnabled();},
  set(v){peopleSetEnabled(v===true);},
});
p2.schoolEnable=schoolEnable;
p2.schoolDisable=schoolDisable;
p2.schoolSync=schoolSyncState;
p2.schoolBackfill=schoolBackfill;
p2.schoolInitAge=schoolInitAge;
p2.schoolAgeYears=schoolAgeYears;
p2.schoolIsChild=peopleIsChild;
p2.schoolConstants={
  AGE_YEARS:SCHOOL_AGE_YEARS,
  YEAR_SECONDS:SCHOOL_YEAR_SECONDS,
  STUDY_SECONDS:SCHOOL_STUDY_SECONDS,
  EDUCATED_MULT:SCHOOL_EDUCATED_MULT,
  // R5：初始与迁入同一套成年公式；保留旧键名但值为函数生成的确定性表。
  get INITIAL_AGES_YEARS(){return Array.from({length:5},(_,i)=>peopleInitialAgeYears(i));},
};

// ---- 读档迁移：旧 school/family 键 → people；回填年龄镜像。
// 家庭儿童年龄的二次修正（旧 family 档无 age）在 22-family.js familyRestore 内完成。
p2.onLoad(function peopleAfterLoad(){
  const legacySchool=resources&&resources.schoolExperiment===true;
  const legacyFamily=resources&&resources.familyExperiment===true;
  if(resources&&(resources.peopleExperiment===true||legacySchool||legacyFamily)){
    if(resources.peopleExperiment!==true)resources.peopleExperiment=true; // 迁移标记
    peopleEnable({fromLoad:true});
    schoolRestoreState();
    schoolSyncState();
  }else{
    _peopleRuntimeOn=false;
    schoolUninstallHooks();
  }
});
