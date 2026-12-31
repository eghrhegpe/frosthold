// 场景配置（Scenario）：一套统一模拟引擎 + 每局一份场景参数。
// 原则见 docs/scenario-config.md：场景只声明 起始条件 / 目标 / 接纳居民的事件调度 / 事件开关 / 引导与账本，
// 不复制人口、粮食、林业、建造等模拟公式。?first30 是五年挑战教学场景，其余入口是自由经营。
// SCENARIO.rules 里每一项都对应一个尚未（或不能）统一为公共规则的行为开关；新增开关前先问它是不是规则分叉。
const SCENARIO_DEFS={
 free:{
  id:'free',label:'自由经营',saveSlot:'frosthold-three-save',
  starting:{challengeLayout:false,defaultAutoFarm:false},
  immigration:{mode:'growth'},        // 自然增长：住房/口粮(≥20 且够撑到下茬收获)/健康 达标后按 20 s 定时接纳 1 人
  events:{raids:true},
  rules:{
   buildSequence:true,                // 阶段解锁与建议 HUD
   yearbook:true,                     // 年度回顾模态
   family:true,                       // 家庭/people 实验（还要求 peopleEnabled()）
   fixedPosts:true,                   // 固定伐木岗（workOptions.posts）
   forageQuota:false,                 // 采集/狩猎用公共林食规则（1.5/树/季）；五年挑战用 48-first-30 的票据账本
   protectForageTrees:false,          // 采集/狩猎屋旁 6 棵树禁止采伐
   challengeDispatch:false,           // 五年挑战计划式派工（lessonJobOpen：按工具订单/柴火目标开关岗位）
   autoFarmHarvest:true,              // 固定农职在秋收窗口可中断去抢收
   depotRawGrainBuffer:false,         // 中央堆场为原粮交付预留 12 容量
   challengeCatalogText:false,        // 建筑说明按五年挑战口径改写
  },
 },
 'five-year':{
  id:'five-year',label:'五年挑战',saveSlot:'frosthold-first30-v1',
  starting:{challengeLayout:true,defaultAutoFarm:true},
  immigration:{mode:'scheduled'},     // 夏末按配额接人（仍是同一个 spawnVillager、同一份 10 口粮 + 日常消耗公式）
  events:{raids:false},
  rules:{
   buildSequence:false,yearbook:false,family:false,fixedPosts:false,
   forageQuota:true,protectForageTrees:true,challengeDispatch:true,autoFarmHarvest:false,
   depotRawGrainBuffer:true,challengeCatalogText:true,
  },
 },
};
const SCENARIO_ID=/(?:^|[?&])first30(?:=1)?(?:&|$)/.test(typeof location!=='undefined'&&location.search||'')?'five-year':'free';
const SCENARIO=SCENARIO_DEFS[SCENARIO_ID];
// 兼容旧代码里的布尔量：只在没有进入具体规则分支的地方继续使用。
const first30=SCENARIO_ID==='five-year';
const saveSlot=SCENARIO.saveSlot;
