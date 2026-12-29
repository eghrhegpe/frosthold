// ===== R4 Phase 3.1 实验原型：年龄阶段与学校（默认关闭）=====
// 开关：
//   p2.schoolExperiment            运行时布尔，默认 false（p2.schoolEnable()/schoolDisable()）。
//   resources.schoolExperiment     随 save() 整体序列化的持久化开关；读档为 true 时自动启用并回填。
// 关闭时：年龄不推进、不入学/毕业、产量倍率不包装、不注册建造页/总览/建造条 UI；
//   buildingDefs.school、p2.jobs.school、体块仍在加载时静态注册（无入口、placeBuilding 拦截），
//   仅为“开启后即可建”和“读档重建 school 建筑”做准备。默认路径不新增 rnd() 调用，
//   初始年龄为确定性常量表（见 SCHOOL_INITIAL_AGES_YEARS）。
//
// 年龄口径：
//   v.age 为“已存活的模拟秒数”，与 gameTime 同单位；1 游戏年 = 4 季 × 90s = 360s。
//   学龄判定 age < 16*360；毕业条件为在校学习累计 SCHOOL_STUDY_SECONDS（默认 24s，
//   约 4 个默认 6s 工作周期；幸福<30 时 workInterval=9s，周期数相应减少）。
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
//   load() 后经 p2.onLoad 在建筑重建之后、村民补齐之后按下标回填；缺字段时回退确定性初始年龄。
//   开关本身存 resources.schoolExperiment，旧档无此键即视为关闭。

const SCHOOL_AGE_YEARS=16;
const SCHOOL_YEAR_SECONDS=360;          // 1 游戏年 = 四季 × 90s
const SCHOOL_AGE_SECONDS=SCHOOL_AGE_YEARS*SCHOOL_YEAR_SECONDS;
const SCHOOL_STUDY_SECONDS=24;          // 毕业所需累计学习秒数（默认周期 6s → 4 个周期）
const SCHOOL_EDUCATED_MULT=1.2;
// 开启时为开局 5 名居民分配的确定性年龄（岁）：3 名儿童（14/9/6）、2 名成人（30/25）。
const SCHOOL_INITIAL_AGES_YEARS=[30,25,14,9,6];

p2.schoolExperiment=false;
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

// ---- 年龄 / 学龄判定 ----
function schoolAgeYears(v){return Number.isFinite(v?.age)?v.age/SCHOOL_YEAR_SECONDS:null}
// 未毕业且年龄<16 岁才算“在校学龄儿童”；educated 者即使未成年也可作为工人（已完成学业）。
function schoolIsChild(v){
  if(!p2.schoolExperiment||!v||v.educated)return false;
  return Number.isFinite(v.age)&&v.age<SCHOOL_AGE_SECONDS;
}
p2.schoolIsChild=schoolIsChild;

function schoolInitAge(v,idx,adult=false){
  if(!v)return v;
  if(!Number.isFinite(v.age)){
    const i=Number.isInteger(idx)?idx:villagers.indexOf(v);
    // adult=true：增长/教程新迁入者一律成年（出生年龄属于 3.2 家庭切片，本卡不做生育）。
    // 否则仅开局回填按确定性年龄表；表外下标用 22+ 岁兜底。
    const y=adult?22+(Math.max(0,i)%9):(SCHOOL_INITIAL_AGES_YEARS[i]??(22+(Math.max(0,i)%9)));
    v.age=y*SCHOOL_YEAR_SECONDS;
  }
  if(typeof v.educated!=='boolean')v.educated=false;
  if(typeof v.enrolled!=='boolean')v.enrolled=false;
  if(!Number.isFinite(v.study))v.study=0;
  return v;
}
function schoolBackfill(){villagers.forEach((v,i)=>schoolInitAge(v,i))}

// 新居民（增长/教程出生）在开启后直接给成年年龄；出生年龄属于 3.2 家庭切片，本卡不做生育。
// 包装随开关安装/卸载，默认关闭时 spawnVillager 与原函数完全一致。
let _schoolOrigSpawnVillager=null;
function schoolInstallSpawnWrap(){
  if(_schoolOrigSpawnVillager)return;
  _schoolOrigSpawnVillager=spawnVillager;
  spawnVillager=function(...args){
    const v=_schoolOrigSpawnVillager.apply(this,args);
    if(p2.schoolExperiment)schoolInitAge(v,undefined,true);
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
    if(!p2.schoolExperiment)return false;
    if(!v||schoolIsChild(v))return false;
    return true;
  },
  work(v,b){
    if(!p2.schoolExperiment)return false;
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
  if(!p2.schoolExperiment)return;
  // 没有已完工且未暂停的学校时（拆除/停工），在校儿童退回空闲；学习进度清零，
  // 避免学校消失后仍永久挂着 enrolled。
  const hasActiveSchool=buildings.some(b=>b.type==='school'&&b.progress>=1&&b.active!==false);
  for(const v of villagers){
    if(Number.isFinite(v.age))v.age+=dt;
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
    });
  }else{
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
    if(p2.schoolExperiment&&v&&v.educated)return m*SCHOOL_EDUCATED_MULT;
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

// ---- 开关 API ----
function schoolEnable(opts={}){
  if(p2.schoolExperiment)return p2.schoolExperiment;
  p2.schoolExperiment=true;
  if(typeof resources!=='undefined'&&resources)resources.schoolExperiment=true;
  schoolInstallHooks();
  schoolRegisterUI();
  if(opts.fromLoad){
    // 读档：由 schoolAfterLoad 紧接着 restore + sync；此处不能先 sync，否则会用未恢复的
    // 内存值覆盖 resources.schoolState 里的存档数组。
    return true;
  }
  schoolBackfill(); // 运行时开启：为已存在居民补年龄
  schoolSyncState();
  return true;
}
function schoolDisable(){
  if(!p2.schoolExperiment)return;
  p2.schoolExperiment=false;
  if(typeof resources!=='undefined'&&resources)delete resources.schoolExperiment;
  schoolUninstallHooks();
  schoolUnregisterUI();
}
p2.schoolEnable=schoolEnable;
p2.schoolDisable=schoolDisable;
p2.schoolSync=schoolSyncState;
p2.schoolBackfill=schoolBackfill;
p2.schoolInitAge=schoolInitAge;
p2.schoolAgeYears=schoolAgeYears;
p2.schoolConstants={
  AGE_YEARS:SCHOOL_AGE_YEARS,
  YEAR_SECONDS:SCHOOL_YEAR_SECONDS,
  STUDY_SECONDS:SCHOOL_STUDY_SECONDS,
  EDUCATED_MULT:SCHOOL_EDUCATED_MULT,
  INITIAL_AGES_YEARS:SCHOOL_INITIAL_AGES_YEARS,
};

// ---- 读档：持久开关为 true 时自动启用并按下标回填；否则确保包装未安装 ----
p2.onLoad(function schoolAfterLoad(){
  if(resources&&resources.schoolExperiment===true){
    schoolEnable({fromLoad:true});
    schoolRestoreState();
    schoolSyncState();
  }else{
    p2.schoolExperiment=false;
    schoolUninstallHooks();
  }
});
